import arraydiff = require('arraydiff');
import deepEqual = require('fast-deep-equal');
import ShareDBError = require('./error');
import util = require('./util');
import type Agent = require('./agent');
import type Backend = require('./backend');
import type OpStream = require('./op-stream');
import type {QueryDiff} from './message-actions';
import type {CommittedOp} from './ot';
import type {ProjectionFields, ReadonlyProjection, Rejection, Snapshot} from './sharedb';

var ERROR_CODE = ShareDBError.CODES;
var POLL_DOC_DB_METHODS = ['queryPollDoc', 'getSnapshot'] as const;

type PollCallback = (err?: Rejection | null) => void;
type IdsDiff = Array<arraydiff.InsertDiff<string> | arraydiff.RemoveDiff | arraydiff.MoveDiff>;

class QueryEmitter {
  backend: Backend;
  agent: Agent;
  db: Backend.SubscribableDB;
  index: string;
  query: any;
  collection: string;
  fields: Readonly<ProjectionFields> | undefined;
  options: {[key: string]: any};
  snapshotProjection: ReadonlyProjection | null;
  streams: OpStream[];
  ids: string[];
  extra: unknown;
  skipPoll: (collection: string, id: string, op: CommittedOp, query: any) => boolean;
  canPollDoc: boolean;
  pollDebounce: number;
  pollInterval: number;
  _polling: boolean;
  _pendingPoll: Array<PollCallback | undefined> | null;
  _pollDebounceId: ReturnType<typeof setTimeout> | null;
  _pollIntervalId: ReturnType<typeof setTimeout> | null;
  _defaultCallback: PollCallback | undefined;
  _pendingDiffs: Array<{send: (() => void) | null}>;

  constructor(
    request: Backend.middleware.QueryContext & {db: Backend.SubscribableDB},
    streams: OpStream[],
    ids: string[],
    extra?: unknown
  ) {
    this.backend = request.backend;
    this.agent = request.agent;
    this.db = request.db;
    this.index = request.index;
    this.query = request.query;
    this.collection = request.collection;
    this.fields = request.fields;
    this.options = request.options!;
    this.snapshotProjection = request.snapshotProjection;
    this.streams = streams;
    this.ids = ids;
    this.extra = extra;

    this.skipPoll = this.options.skipPoll || util.doNothing;
    this.canPollDoc = util.hasMethods(this.db, POLL_DOC_DB_METHODS) &&
      this.db.canPollDoc(this.collection, this.query);
    this.pollDebounce =
      (typeof this.options.pollDebounce === 'number') ? this.options.pollDebounce :
        (typeof this.db.pollDebounce === 'number') ? this.db.pollDebounce :
          streams.length > 1 ? 1000 : 0;
    this.pollInterval =
      (typeof this.options.pollInterval === 'number') ? this.options.pollInterval :
        (typeof this.db.pollInterval === 'number') ? this.db.pollInterval : 0;

    this._polling = false;
    this._pendingPoll = null;
    this._pollDebounceId = null;
    this._pollIntervalId = null;
    this._pendingDiffs = [];
  }

  /** Start processing events from the stream */
  _open() {
    var emitter = this;
    this._defaultCallback = function(err) {
      if (err) emitter.onError(err);
    };

    emitter.streams.forEach(function(stream) {
      stream.on('data', function(data: CommittedOp & {error?: Error}) {
        if (data.error) {
          return emitter.onError(data.error);
        }
        emitter._update(data);
      });
      stream.on('end', function() {
        emitter.destroy();
      });
    });

    // Make sure we start polling if pollInterval is being used
    this._flushPoll();
  }

  destroy() {
    clearTimeout(this._pollDebounceId!);
    clearTimeout(this._pollIntervalId!);

    var stream: OpStream | undefined;

    while (stream = this.streams.pop()) {
      stream.destroy();
    }
  }

  /**
   * Reserve the next place in the order that diffs are sent. This must be called
   * synchronously with updating `ids`, because each diff's indexes only make
   * sense once the client has applied every earlier diff. The returned function
   * must always be called, even on error, or later diffs will never be sent.
   */
  _reserveDiff() {
    var emitter = this;
    var pendingDiff: {send: (() => void) | null} = {send: null};
    this._pendingDiffs.push(pendingDiff);

    return function(send: () => void) {
      pendingDiff.send = send;
      while (emitter._pendingDiffs.length && emitter._pendingDiffs[0].send) {
        emitter._pendingDiffs.shift()!.send!();
      }
    };
  }

  _emitTiming(action: string, start: number) {
    this.backend.emit('timing', action, Date.now() - start, this);
  }

  _update(op: CommittedOp) {
    // Note that `op` should not be projected or sanitized yet. It's possible for
    // a query to filter on a field that's not in the projection. skipPoll checks
    // to see if an op could possibly affect a query, so it should get passed the
    // full op. The onOp listener function must call backend.sanitizeOp()
    var id = op.d!;
    var pollCallback = this._defaultCallback!;

    // Check if the op's id matches the query before updating the query results
    // and send it through immediately if it does. The current snapshot
    // (including the op) for a newly matched document will get sent in the
    // insert diff, so we don't need to send the op that caused the doc to
    // match. If the doc already exists in the client and isn't otherwise
    // subscribed, the client will need to request the op when it receives the
    // snapshot from the query to bring itself up to date.
    //
    // The client may see the result of the op get reflected before the query
    // results update. This might prove janky in some cases, since a doc could
    // get deleted before it is removed from the results, for example. However,
    // it will mean that ops which don't end up changing the results are
    // received sooner even if query polling takes a while.
    //
    // Alternatively, we could send the op message only after the query has
    // updated, and it would perhaps be ideal to send in the same message to
    // avoid the user seeing transitional states where the doc is updated but
    // the results order is not.
    //
    // We should send the op even if it is the op that causes the document to no
    // longer match the query. If client-side filters are applied to the model
    // to figure out which documents to render in a list, we will want the op
    // that removed the doc from the query to cause the client-side computed
    // list to update.
    if (this.ids.indexOf(id) !== -1) {
      var emitter = this;
      pollCallback = function(err) {
        // Send op regardless of polling error. Clients handle subscription to ops
        // on the documents that currently match query results independently from
        // updating which docs match the query
        emitter.onOp(op);
        if (err) emitter.onError(err);
      };
    }

    // Ignore if the database or user function says we don't need to poll
    try {
      if (
        this.db.skipPoll(this.collection, id, op, this.query) ||
        this.skipPoll(this.collection, id, op, this.query)
      ) {
        return pollCallback();
      }
    } catch (err) {
      return pollCallback(err as Error);
    }
    if (this.canPollDoc) {
      // We can query against only the document that was modified to see if the
      // op has changed whether or not it matches the results
      this.queryPollDoc(id, pollCallback);
    } else {
      // We need to do a full poll of the query, because the query uses limits,
      // sorts, or something special
      this.queryPoll(pollCallback);
    }
  }

  _flushPoll() {
    // Don't send another polling query at the same time or within the debounce
    // timeout. This function will be called again once the poll that is
    // currently in progress or the pollDebounce timeout completes
    if (this._polling || this._pollDebounceId) return;

    // If another polling event happened while we were polling, call poll again,
    // as the results may have changed
    if (this._pendingPoll) {
      this.queryPoll();

      // If a pollInterval is specified, poll if the query doesn't get polled in
      // the time of the interval
    } else if (this.pollInterval) {
      var emitter = this;
      this._pollIntervalId = setTimeout(function() {
        emitter._pollIntervalId = null;
        emitter.queryPoll(emitter._defaultCallback);
      }, this.pollInterval);
    }
  }

  queryPoll(callback?: PollCallback) {
    var emitter = this;

    // Only run a single polling check against mongo at a time per emitter. This
    // matters for two reasons: First, one callback could return before the
    // other. Thus, our result diffs could get out of order, and the clients
    // could end up with results in a funky order and the wrong results being
    // mutated in the query. Second, only having one query executed
    // simultaneously per emitter will act as a natural adaptive rate limiting
    // in case the db is under load.
    //
    // This isn't necessary for the document polling case, since they operate
    // on a given id and won't accidentally modify the wrong doc. Also, those
    // queries should be faster and are less likely to be the same, so there is
    // less benefit to possible load reduction.
    if (this._polling || this._pollDebounceId) {
      if (this._pendingPoll) {
        this._pendingPoll.push(callback);
      } else {
        this._pendingPoll = [callback];
      }
      return;
    }
    this._polling = true;
    var pending = this._pendingPoll;
    this._pendingPoll = null;
    if (this.pollDebounce) {
      this._pollDebounceId = setTimeout(function() {
        emitter._pollDebounceId = null;
        emitter._flushPoll();
      }, this.pollDebounce);
    }
    clearTimeout(this._pollIntervalId!);

    var start = Date.now();
    var pollOptions = util.shallowCopy(this.options);
    pollOptions.fields = this.fields;
    this.db.queryPoll(this.collection, this.query, pollOptions, function(err, ids, extra) {
      if (err) return emitter._finishPoll(err, callback, pending);
      emitter._emitTiming('queryEmitter.poll', start);

      // Be nice to not have to do this in such a brute force way
      if (!deepEqual(emitter.extra, extra)) {
        emitter.extra = extra;
        emitter.onExtra(extra);
      }

      var idsDiff = arraydiff(emitter.ids, ids);
      if (idsDiff.length) {
        emitter.ids = ids;
        var sendDiff = emitter._reserveDiff();
        var finishPoll = function(err?: Rejection | null) {
          emitter._finishPoll(err, callback, pending);
        };
        var inserted = getInserted(idsDiff);
        if (inserted.length) {
          var snapshotOptions: any = {};
          snapshotOptions.agentCustom = emitter.agent.custom;

          var _getSnapshotBulkCb = function(err: Error | null, snapshotMap: {[id: string]: Snapshot}) {
            if (err) return sendDiff(finishPoll.bind(null, err));
            var snapshots = emitter.backend._getSnapshotsFromMap(inserted, snapshotMap);
            var snapshotType = emitter.backend.SNAPSHOT_TYPES.current;
            emitter.backend._sanitizeSnapshots(
              emitter.agent,
              emitter.snapshotProjection,
              emitter.collection,
              snapshots,
              snapshotType,
              function(err) {
                if (err) return sendDiff(finishPoll.bind(null, err));
                emitter._emitTiming('queryEmitter.pollGetSnapshotBulk', start);
                var diff = mapDiff(idsDiff, snapshotMap);
                sendDiff(function() {
                  emitter.onDiff(diff);
                  finishPoll();
                });
              });
          };
          emitter.db.getSnapshotBulk(emitter.collection, inserted, emitter.fields, snapshotOptions, _getSnapshotBulkCb);
        } else {
          sendDiff(function() {
            emitter.onDiff(idsDiff as Array<QueryDiff<never>>);
            finishPoll();
          });
        }
      } else {
        emitter._finishPoll(err, callback, pending);
      }
    });
  }

  _finishPoll(
    err: Rejection | null | undefined,
    callback: PollCallback | undefined,
    pending: Array<PollCallback | undefined> | null
  ) {
    this._polling = false;
    if (callback) callback(err);
    if (pending) {
      for (var i = 0; i < pending.length; i++) {
        callback = pending[i];
        if (callback) callback(err);
      }
    }
    this._flushPoll();
  }

  queryPollDoc(id: string, callback: PollCallback) {
    var emitter = this;
    var start = Date.now();
    if (!util.hasMethods(this.db, POLL_DOC_DB_METHODS)) {
      return callback(new ShareDBError(
        ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
        'DB does not implement queryPollDoc and getSnapshot'
      ));
    }
    var db = this.db;
    db.queryPollDoc(this.collection, id, this.query, this.options, function(err, matches) {
      if (err) return callback(err);
      emitter._emitTiming('queryEmitter.pollDoc', start);

      // Check if the document was in the previous results set
      var i = emitter.ids.indexOf(id);

      if (i === -1 && matches) {
        // Add doc to the collection. Order isn't important, so we'll just whack
        // it at the end
        var index = emitter.ids.push(id) - 1;
        var sendInsert = emitter._reserveDiff();

        var snapshotOptions: any = {};
        snapshotOptions.agentCustom = emitter.agent.custom;

        // We can get the result to send to the client async, since there is a
        // delay in sending to the client anyway
        db.getSnapshot(emitter.collection, id, emitter.fields, snapshotOptions, function(err, snapshot) {
          if (err) return sendInsert(callback.bind(null, err));
          var snapshots = [snapshot];
          var snapshotType = emitter.backend.SNAPSHOT_TYPES.current;
          emitter.backend._sanitizeSnapshots(
            emitter.agent,
            emitter.snapshotProjection,
            emitter.collection,
            snapshots,
            snapshotType,
            function(err) {
              if (err) return sendInsert(callback.bind(null, err));
              sendInsert(function() {
                emitter.onDiff([new arraydiff.InsertDiff(index, snapshots)]);
                emitter._emitTiming('queryEmitter.pollDocGetSnapshot', start);
                callback();
              });
            });
        });
        return;
      }

      if (i !== -1 && !matches) {
        emitter.ids.splice(i, 1);
        return emitter._reserveDiff()(function() {
          emitter.onDiff([new arraydiff.RemoveDiff(i, 1)]);
          callback();
        });
      }

      callback();
    });
  }

  /**
   * Clients must assign each of these functions before calling _open(). The op
   * streams buffer emitted events until then. Diff events assume all messages
   * are received and applied in order, so it is critical that none are dropped.
   */
  declare onError: (err: Rejection) => void;
  declare onDiff: (diff: Array<QueryDiff<Snapshot>>) => void;
  declare onExtra: (extra: unknown) => void;
  declare onOp: (op: CommittedOp) => void;

  static {
    QueryEmitter.prototype.onError =
      QueryEmitter.prototype.onDiff =
      QueryEmitter.prototype.onExtra =
      QueryEmitter.prototype.onOp = function() {
        throw new ShareDBError(
          ERROR_CODE.ERR_QUERY_EMITTER_LISTENER_NOT_ASSIGNED,
          'Required QueryEmitter listener not assigned'
        );
      };
  }
}

export = QueryEmitter;

function getInserted(diff: IdsDiff) {
  var inserted: string[] = [];
  for (var i = 0; i < diff.length; i++) {
    var item = diff[i];
    if (item instanceof arraydiff.InsertDiff) {
      for (var j = 0; j < item.values.length; j++) {
        inserted.push(item.values[j]);
      }
    }
  }
  return inserted;
}

function mapDiff(idsDiff: IdsDiff, snapshotMap: {[id: string]: Snapshot}) {
  var diff: Array<QueryDiff<Snapshot>> = [];
  for (var i = 0; i < idsDiff.length; i++) {
    var item = idsDiff[i];
    if (item instanceof arraydiff.InsertDiff) {
      var values: Snapshot[] = [];
      for (var j = 0; j < item.values.length; j++) {
        var id = item.values[j];
        values.push(snapshotMap[id]);
      }
      diff.push(new arraydiff.InsertDiff(item.index, values));
    } else {
      diff.push(item);
    }
  }
  return diff;
}
