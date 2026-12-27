import async = require('async');
import hat = require('hat');
import ShareDBError = require('./error');
import logger = require('./logger');
import {ACTIONS} from './message-actions';
import types = require('./types');
import util = require('./util');
import protocol = require('./protocol');
import DocPresence = require('./client/presence/doc-presence');
import type {Duplex} from 'stream';
import type Backend = require('./backend');
import type OpStream = require('./op-stream');
import type QueryEmitter = require('./query-emitter');
import type SubmitRequest = require('./submit-request');
import type {
  BulkRequest,
  BulkResultData,
  ClientMessage,
  HandshakeRequest,
  InitMessage,
  OpMessage,
  OpRequest,
  PresenceSubmitRequest,
  QueryDiff,
  QueryRequest,
  QueryRequestOptions,
  QueryResultData,
  QueryUpdate,
  RemotePresenceRequest,
  ServerMessage,
  SnapshotData
} from './message-actions';
import type {CommittedOp} from './ot';
import type {
  BasicCallback,
  ClientRequest,
  ErrorObject,
  JSONObject,
  PresenceMessage,
  Rejection,
  Snapshot
} from './sharedb';
import type {RejectionCallback, ResultCallback, SnapshotMap} from './util';

var ERROR_CODE = ShareDBError.CODES;

type Reply = Backend.middleware.ReplyContext['reply'];
type ReplyCallback = ResultCallback<Reply>;
type StreamMap = {[collection: string]: {[id: string]: OpStream}};
type StreamData = CommittedOp & {error?: Error};
type AgentQueryOptions = QueryRequestOptions & {ids?: string[]; fetch?: string[]; fetchOps?: {[id: string]: number}};
type PresenceRequestData = {ch: string; r: true; src: string};
type PresenceChannelData = (PresenceMessage & {r?: undefined}) | PresenceRequestData;
type OpAck = {src: string; seq: number; v: number | null; fixup?: SubmitRequest['_fixupOps']};
type ClientOp = CreateOp | EditOp | DeleteOp;

interface PendingPresenceBroadcast {
  channel: string;
  id: string;
  pv: number;
  retracted: boolean;
  superseded: boolean;
  presence: PresenceMessage;
}

/**
 * Agent deserializes the wire protocol messages received from the stream and
 * calls the corresponding functions on its Agent. It uses the return values
 * to send responses back. Agent also handles piping the operation streams
 * provided by a Agent.
 *
 * @param {Backend} backend
 * @param {Duplex} stream connection to a client
 */
class Agent<TCustom = any> {
  backend: Backend;
  stream: Duplex & {isServer?: boolean};
  clientId: string;

  /**
   * src is a client-configurable "id" which the client will set in its handshake,
   * and attach to its ops. This should take precedence over clientId if set.
   * Only legacy clients, or new clients connecting for the first time will use the
   * Agent-provided clientId.
   */
  src: string | null;

  connectTime: number;

  /**
   * We need to track which documents are subscribed by the client. This is a
   * map of collection -> id -> stream
   */
  subscribedDocs: StreamMap;

  /** Map from queryId -> emitter */
  subscribedQueries: {[queryId: string]: QueryEmitter};

  /**
   * Track which documents are subscribed to presence by the client. This is a
   * map of channel -> stream
   */
  subscribedPresences: {[channel: string]: OpStream};

  /**
   * Highest seq received for a subscription request. Any seq lower than this
   * value is stale, and should be ignored. Used for keeping the subscription
   * state in sync with the client's desired state. Map of channel -> seq
   */
  presenceSubscriptionSeq: {[channel: string]: number};

  /**
   * Keep track of the last request that has been sent by each local presence
   * belonging to this agent. This is used to generate a new disconnection
   * request if the client disconnects ungracefully, and a presence that's
   * been replaced here by the time it would be published isn't sent. This
   * is a map of channel -> id -> request
   */
  presenceRequests: {[channel: string]: {[presenceId: string]: PresenceMessage}};

  /**
   * Keep track of the latest known Doc version, so that we can avoid fetching
   * ops to transform presence if not needed
   */
  latestDocVersionStreams: StreamMap;

  latestDocVersions: {[collection: string]: {[id: string]: number}};

  /**
   * Every doc, doc version and presence stream this agent holds, so that
   * _cleanup() destroys them even if they've gone missing from their own map.
   * Map of key -> stream
   */
  _streams: {[key: string]: OpStream};

  _nextStreamKey: number;

  /**
   * Presence broadcasts still in their doc version lookup or receivePresence
   * middleware. _retractPresences() flags them to go out as a leave, and a
   * leave from the client that gets through middleware flags its own older
   * ones to be dropped
   */
  _pendingPresenceBroadcasts: PendingPresenceBroadcast[];

  /**
   * We need to track this manually to make sure we don't reply to messages
   * after the stream was closed.
   */
  closed: boolean;

  /**
   * For custom use in middleware. The agent is a convenient place to cache
   * session state in memory. It is in memory only as long as the session is
   * active, and it is passed to each middleware call
   */
  custom: TCustom;

  protocol: {major: number; minor: number};

  /**
   * The first message received over the connection. Stored to warn if messages
   * are being sent before the handshake.
   */
  _firstReceivedMessage: ClientMessage | null;

  _handshakeReceived: boolean;

  constructor(backend: Backend, stream: Duplex) {
    this.backend = backend;
    this.stream = stream;

    this.clientId = hat();
    this.src = null;
    this.connectTime = Date.now();

    this.subscribedDocs = Object.create(null);

    this.subscribedQueries = Object.create(null);

    this.subscribedPresences = Object.create(null);
    this.presenceSubscriptionSeq = Object.create(null);
    this.presenceRequests = Object.create(null);
    this.latestDocVersionStreams = Object.create(null);
    this.latestDocVersions = Object.create(null);

    this._streams = Object.create(null);
    this._nextStreamKey = 1;
    this._pendingPresenceBroadcasts = [];

    this.closed = false;

    this.custom = Object.create(null);

    this.protocol = Object.create(null);

    this._firstReceivedMessage = null;
    this._handshakeReceived = false;

    // Send the legacy message to initialize old clients with the random agent Id
    this.send(this._initMessage(ACTIONS.initLegacy));
  }

  /** Close the agent with the client. */
  close(err?: Rejection) {
    if (err) {
      logger.warn('Agent closed due to error', this._src(), (err as Error).stack || err);
    }
    if (this.closed) return;
    // This will end the writable stream and emit 'finish'
    this.stream.end();
  }

  _cleanup() {
    // Only clean up once if the stream emits both 'end' and 'close'.
    if (this.closed) return;

    this.closed = true;

    this.backend.agentsCount--;
    if (!this.stream.isServer) this.backend.remoteAgentsCount--;

    for (var channel in this.presenceRequests) {
      this._retractPresences(channel);
    }

    for (var key in this._streams) {
      this._streams[key].destroy();
    }
    this.subscribedDocs = Object.create(null);
    this.subscribedPresences = Object.create(null);
    this.latestDocVersionStreams = Object.create(null);

    // Clean up query subscription streams
    for (var id in this.subscribedQueries) {
      var emitter = this.subscribedQueries[id];
      emitter.destroy();
    }
    this.subscribedQueries = Object.create(null);
  }

  _trackStream(stream: OpStream) {
    if (stream.open === false) return;
    var streams = this._streams;
    var key = this._nextStreamKey++;
    streams[key] = stream;
    stream.once('close', function() {
      delete streams[key];
    });
  }

  /**
   * Passes operation data received on stream to the agent stream via
   * _sendOp()
   */
  _subscribeToStream(collection: string, id: string, stream: OpStream) {
    var agent = this;
    this._subscribeMapToStream(this.subscribedDocs, collection, id, stream, function(data) {
      if (data.error) {
        // Log then silently ignore errors in a subscription stream, since these
        // may not be the client's fault, and they were not the result of a
        // direct request by the client
        logger.error('Doc subscription stream error', collection, id, data.error);
        return;
      }
      agent._onOp(collection, id, data);
    });
  }

  _subscribeMapToStream(
    map: StreamMap,
    collection: string,
    id: string,
    stream: OpStream,
    dataHandler: (data: StreamData) => void
  ) {
    if (this.closed) return stream.destroy();
    this._trackStream(stream);

    var streams = map[collection] || (map[collection] = Object.create(null));

    // If already subscribed to this document, destroy the previously subscribed stream
    var previous = streams[id];
    if (previous) previous.destroy();
    streams[id] = stream;

    stream.on('data', dataHandler);
    stream.on('end', function() {
      // The op stream is done sending, so release its reference
      var streams = map[collection];
      if (!streams || streams[id] !== stream) return;
      delete streams[id];
      if (util.hasKeys(streams)) return;
      delete map[collection];
    });
  }

  _subscribeToPresenceStream(channel: string, stream: OpStream) {
    if (this.closed) return stream.destroy();
    this._trackStream(stream);
    var agent = this;

    var previous = this.subscribedPresences[channel];
    if (previous) previous.destroy();
    this.subscribedPresences[channel] = stream;

    stream.on('data', function(data: PresenceChannelData & {error?: Error}) {
      if (data.error) {
        logger.error('Presence subscription stream error', channel, data.error);
        return;
      }
      if (!isPresenceOrRequestFor(channel, data)) return;
      agent._handlePresenceData(data);
    });

    stream.on('end', function() {
      if (agent.subscribedPresences[channel] === stream) {
        delete agent.subscribedPresences[channel];
      }
    });
  }

  _retractPresences(channel: string) {
    var pendingBroadcasts = this._pendingPresenceBroadcasts;
    for (var i = 0; i < pendingBroadcasts.length; i++) {
      if (pendingBroadcasts[i].channel === channel) pendingBroadcasts[i].retracted = true;
    }

    var requests = this.presenceRequests[channel];
    for (var id in requests) {
      var request = requests[id];
      var alreadyLeft = request.p === null;
      if (alreadyLeft) this._releaseDocVersion(request, function() {});
      else this._broadcastLeave(request);
    }
    delete this.presenceRequests[channel];
  }

  _broadcastLeave(presence: PresenceMessage, callback?: ResultCallback<PresenceMessage>) {
    var agent = this;
    presence.p = null;
    this._broadcastPresence(presence, [], function(error, result) {
      if (error) logger.error('Error broadcasting disconnect presence', presence.ch, presence.id, agent._src(), error);
      if (callback) callback(error, result);
    });
  }

  _subscribeToQuery(emitter: QueryEmitter, queryId: number, collection: string, query: any) {
    var previous = this.subscribedQueries[queryId];
    if (previous) previous.destroy();
    this.subscribedQueries[queryId] = emitter;

    var agent = this;
    emitter.onExtra = function(extra) {
      agent.send({a: ACTIONS.queryUpdate, id: queryId, extra: extra} satisfies QueryUpdate);
    };

    emitter.onDiff = function(diff: Array<QueryDiff<Snapshot | QueryResultData>>) {
      for (var i = 0; i < diff.length; i++) {
        var item = diff[i];
        if (item.type === 'insert') {
          item.values = getResultsData(item.values as Snapshot[]);
        }
      }
      // Consider stripping the collection out of the data we send here
      // if it matches the query's collection.
      agent.send(
        {a: ACTIONS.queryUpdate, id: queryId, diff: diff as Array<QueryDiff<QueryResultData>>} satisfies QueryUpdate
      );
    };

    emitter.onError = function(err) {
      // Log then silently ignore errors in a subscription stream, since these
      // may not be the client's fault, and they were not the result of a
      // direct request by the client
      logger.error('Query subscription stream error', collection, query, err);
    };

    emitter.onOp = function(op) {
      var id = op.d!;
      agent._onOp(collection, id, op);
    };

    emitter._open();
  }

  _onOp(collection: string, id: string, op: CommittedOp) {
    if (this._isOwnOp(collection, op)) return;
    if (this._isOpFromCollidingChannel(collection, id, op)) return;

    // Ops emitted here are coming directly from pubsub, which emits the same op
    // object to listeners without making a copy. The pattern in middleware is to
    // manipulate the passed in object, and projections are implemented the same
    // way currently.
    //
    // Deep copying the op would be safest, but deep copies are very expensive,
    // especially over arbitrary objects. This function makes a shallow copy of an
    // op, and it requires that projections and any user middleware copy deep
    // properties as needed when they modify the op.
    //
    // Polling of query subscriptions is determined by the same op objects. As a
    // precaution against op middleware breaking query subscriptions, we delay
    // before calling into projection and middleware code
    var agent = this;
    util.nextTick(function() {
      var copy = util.shallowCopy(op);
      agent.backend.sanitizeOp(agent, collection, id, copy, function(err) {
        if (err) {
          logger.error('Error sanitizing op emitted from subscription', collection, id, copy, err);
          return;
        }
        agent._sendOp(collection, id, copy);
      });
    });
  }

  _isOwnOp(collection: string, op: CommittedOp) {
    // Detect ops from this client on the same projection. Since the client sent
    // these in, the submit reply will be sufficient and we can silently ignore
    // them in the streams for subscribed documents or queries
    return (this._src() === op.src) && (collection === (op.i || op.c));
  }

  _isOpFromCollidingChannel(collection: string, id: string, op: CommittedOp) {
    var projection = this.backend.projections[collection];
    var target = (projection) ? projection.target : collection;
    return op.c !== target || op.d !== id;
  }

  send(message: JSONObject | ServerMessage): void {
    // Quietly drop replies if the stream was closed
    if (this.closed) return;

    this.backend.emit('send', this, message);
    this.stream.write(message);
  }

  _sendOp(collection: string, id: string, op: CommittedOp) {
    var message: OpMessage = {
      a: ACTIONS.op,
      c: collection,
      d: id,
      v: op.v,
      src: op.src,
      seq: op.seq
    };
    if ('op' in op) message.op = op.op;
    if (op.create) message.create = op.create;
    if (op.del) message.del = true;

    this.send(message);
  }

  _sendOps(collection: string, id: string, ops: CommittedOp[]) {
    for (var i = 0; i < ops.length; i++) {
      this._sendOp(collection, id, ops[i]);
    }
  }

  _sendOpsBulk(collection: string, opsMap: {[id: string]: CommittedOp[]}) {
    for (var id in opsMap) {
      var ops = opsMap[id];
      this._sendOps(collection, id, ops);
    }
  }

  _reply(request: ClientRequest, err: Rejection | null | undefined, message?: Reply) {
    var agent = this;
    var backend = agent.backend;
    if (err) {
      request.error = getReplyErrorObject(err);
      agent.send(request);
      return;
    }
    if (!message) message = {};

    message.a = request.a;
    if (request.id) {
      message.id = request.id;
    } else {
      if (request.c) message.c = request.c;
      if (request.d) message.d = request.d;
      if (request.b && !message.data) message.b = request.b;
    }

    var middlewareContext = {request: request, reply: message};
    backend.trigger(backend.MIDDLEWARE_ACTIONS.reply, agent, middlewareContext, function(err) {
      if (err) {
        request.error = getReplyErrorObject(err);
        agent.send(request);
      } else {
        agent.send(middlewareContext.reply);
      }
    });
  }

  /** Start processing events from the stream */
  _open() {
    if (this.closed) return;
    this.backend.agentsCount++;
    if (!this.stream.isServer) this.backend.remoteAgentsCount++;

    var agent = this;
    this.stream.on('data', function(chunk: ClientRequest) {
      if (agent.closed) return;

      if (typeof chunk !== 'object') {
        var err = new ShareDBError(ERROR_CODE.ERR_MESSAGE_BADLY_FORMED, 'Received non-object message');
        return agent.close(err);
      }

      var request = {data: chunk};
      agent.backend.trigger(agent.backend.MIDDLEWARE_ACTIONS.receive, agent, request, function(err) {
        var callback = function(err?: Rejection | null, message?: Reply) {
          agent._reply(request.data, err, message);
        };
        if (err) return callback(err);
        agent._handleMessage(request.data as ClientMessage, callback);
      });
    });

    var cleanup = agent._cleanup.bind(agent);
    this.stream.on('end', cleanup);
    this.stream.on('close', cleanup);
  }

  /** Check a request to see if its valid. Returns an error if there's a problem. */
  _checkRequest(request: ClientRequest) {
    if (
      request.a === ACTIONS.queryFetch ||
      request.a === ACTIONS.querySubscribe ||
      request.a === ACTIONS.queryUnsubscribe
    ) {
      // Query messages need an ID property.
      if (typeof request.id !== 'number') return 'Missing query ID';
      if (request.r != null) {
        var resultsError = checkQueryResults(request.r);
        if (resultsError) return resultsError;
      }
    } else if (request.a === ACTIONS.op ||
        request.a === ACTIONS.fetch ||
        request.a === ACTIONS.subscribe ||
        request.a === ACTIONS.unsubscribe ||
        request.a === ACTIONS.snapshotFetch ||
        request.a === ACTIONS.snapshotFetchByTimestamp ||
        request.a === ACTIONS.presence) {
      // Doc-based request.
      if (request.d != null && isInvalidName(request.d)) return 'Invalid id';

      if (request.a === ACTIONS.snapshotFetch || request.a === ACTIONS.snapshotFetchByTimestamp) {
        if (request.c == null) return 'Invalid collection';
        if (request.d == null) return 'Invalid id';
      }

      if (isInvalidVersion(request.v)) return 'Invalid version';
      if (request.ts != null && typeof request.ts !== 'number') return 'Invalid timestamp';

      if (request.a === ACTIONS.presence) {
        if (isInvalidName(request.id)) return 'Invalid presence ID';
        if (isInvalidVersion(request.pv)) return 'Invalid presence version';
        if (isDocPresence(request) && !util.isInteger(request.v)) return 'Invalid version';
      }
    } else if (
      request.a === ACTIONS.bulkFetch ||
      request.a === ACTIONS.bulkSubscribe ||
      request.a === ACTIONS.bulkUnsubscribe
    ) {
      // Bulk request
      var bulkError = checkBulkData(request.b);
      if (bulkError) return bulkError;
    } else if (request.a === ACTIONS.handshake) {
      if (isInvalidProtocol(request.protocol) || isInvalidProtocol(request.protocolMinor)) return 'Invalid protocol';
    }
    if (request.c != null && isInvalidName(request.c)) return 'Invalid collection';
    if (request.ch != null && isInvalidName(request.ch)) return 'Invalid presence channel';
    if (request.seq != null && typeof request.seq !== 'number') return 'Invalid seq';
    if (request.a === ACTIONS.presence && isDocPresence(request) && !matchesDocPresenceChannel(request)) {
      return 'Presence collection and doc ID do not match channel';
    }
  }

  /** Handle an incoming message from the client */
  _handleMessage(request: ClientMessage, callback: ReplyCallback) {
    try {
      var errMessage = this._checkRequest(request);
      if (errMessage) return callback(new ShareDBError(ERROR_CODE.ERR_MESSAGE_BADLY_FORMED, errMessage));
      this._checkFirstMessage(request);

      switch (request.a) {
        case ACTIONS.handshake:
          if (request.id) this.src = request.id;
          this._setProtocol(request);
          return callback(null, this._initMessage(ACTIONS.handshake));
        case ACTIONS.queryFetch:
          return this._queryFetch(request.id, request.c, request.q, getQueryOptions(request), callback);
        case ACTIONS.querySubscribe:
          return this._querySubscribe(request.id, request.c, request.q, getQueryOptions(request), callback);
        case ACTIONS.queryUnsubscribe:
          return this._queryUnsubscribe(request.id, callback);
        case ACTIONS.bulkFetch:
          return this._fetchBulk(request.c, request.b, callback);
        case ACTIONS.bulkSubscribe:
          return this._subscribeBulk(request.c, request.b, callback);
        case ACTIONS.bulkUnsubscribe:
          return this._unsubscribeBulk(request.c, request.b as string[], callback);
        case ACTIONS.fetch:
          return this._fetch(request.c, request.d, request.v, callback);
        case ACTIONS.subscribe:
          return this._subscribe(request.c, request.d, request.v, callback);
        case ACTIONS.unsubscribe:
          return this._unsubscribe(request.c, request.d, callback);
        case ACTIONS.op:
          // Normalize the properties submitted
          var op = createClientOp(request, this._src());
          if (!op) return callback(new ShareDBError(ERROR_CODE.ERR_MESSAGE_BADLY_FORMED, 'Invalid op message'));
          if (op.seq >= util.MAX_SAFE_INTEGER) {
            return callback(new ShareDBError(
              ERROR_CODE.ERR_CONNECTION_SEQ_INTEGER_OVERFLOW,
              'Connection seq has exceeded the max safe integer, maybe from being open for too long'
            ));
          }
          return this._submit(request.c, request.d, op, callback);
        case ACTIONS.snapshotFetch:
          return this._fetchSnapshot(request.c, request.d, request.v, callback);
        case ACTIONS.snapshotFetchByTimestamp:
          return this._fetchSnapshotByTimestamp(request.c, request.d, request.ts, callback);
        case ACTIONS.presence:
          if (!this.backend.presenceEnabled) return;
          var presence = this._createPresence(request);
          if (presence.t && !util.supportsPresence(types.map[presence.t])) {
            return callback({
              code: ERROR_CODE.ERR_TYPE_DOES_NOT_SUPPORT_PRESENCE,
              message: 'Type does not support presence: ' + presence.t
            });
          }
          var olderBroadcasts = presence.p === null ? this._olderPendingPresenceBroadcasts(presence) : [];
          return this._broadcastPresence(presence, olderBroadcasts, callback);
        case ACTIONS.presenceSubscribe:
          if (!this.backend.presenceEnabled) return;
          return this._subscribePresence(request.ch, request.seq, callback);
        case ACTIONS.presenceUnsubscribe:
          return this._unsubscribePresence(request.ch, request.seq, callback);
        case ACTIONS.presenceRequest:
          return this._requestPresence(request.ch, callback);
        case ACTIONS.pingPong:
          return this._pingPong(callback);
        default:
          callback(new ShareDBError(ERROR_CODE.ERR_MESSAGE_BADLY_FORMED, 'Invalid or unknown message'));
      }
    } catch (err) {
      callback(err as Error);
    }
  }

  _queryFetch(queryId: number, collection: string, query: any, options: AgentQueryOptions, callback: ReplyCallback) {
    // Fetch the results of a query once
    this.backend.queryFetch(this, collection, query, options, function(err, results, extra) {
      if (err) return callback(err);
      var message = {
        data: getResultsData(results!),
        extra: extra
      };
      callback(null, message);
    });
  }

  _querySubscribe(
    queryId: number,
    collection: string,
    query: any,
    options: AgentQueryOptions,
    callback: ReplyCallback
  ) {
    // Subscribe to a query. The client is sent the query results and its
    // notified whenever there's a change
    var agent = this;
    this.backend.querySubscribe(this, collection, query, options, function(err, emitter, results, extra) {
      if (err) return callback(err);
      agent._fetchKnownResults(collection, options, function(err, message) {
        if (err) {
          emitter!.destroy();
          return callback(err);
        }
        if (agent.closed) return emitter!.destroy();

        agent._subscribeToQuery(emitter!, queryId, collection, query);
        if (results) return callback(null, {data: getResultsData(results), extra: extra});
        // No results are returned when ids are passed in as an option. Instead,
        // want to re-poll the entire query once we've established listeners to
        // emit any diff in results
        emitter!.queryPoll(function(err) {
          if (err) {
            emitter!.destroy();
            if (agent.subscribedQueries[queryId] === emitter) delete agent.subscribedQueries[queryId];
          }
          callback(err, message);
        });
      });
    });
  }

  _fetchKnownResults(collection: string, options: AgentQueryOptions, callback: ResultCallback<Reply>) {
    var agent = this;
    async.parallel<Reply, Rejection>({
      snapshots: function(cb) {
        if (!options.fetch) return cb();
        agent.backend.fetchBulk(agent, collection, options.fetch, function(err, snapshotMap) {
          if (err) return cb(err);
          if (hasRejectedSnapshot(snapshotMap!)) return cb(new ShareDBError(ERROR_CODE.ERR_SNAPSHOT_READS_REJECTED));
          cb(null, getMapResult(snapshotMap!));
        });
      },
      ops: function(cb) {
        if (!options.fetchOps) return cb();
        agent.backend.getOpsBulk(agent, collection, options.fetchOps, null, cb);
      }
    }, function(err, results) {
      if (err) return callback(err);
      if (results.ops) agent._sendOpsBulk(collection, results.ops);
      callback(null, results.snapshots);
    });
  }

  _pingPong(callback: ReplyCallback) {
    var error = null;
    var message = {
      a: ACTIONS.pingPong
    };
    callback(error, message);
  }

  _queryUnsubscribe(queryId: number, callback: ReplyCallback) {
    var emitter = this.subscribedQueries[queryId];
    if (emitter) {
      emitter.destroy();
      delete this.subscribedQueries[queryId];
    }
    util.nextTick(callback);
  }

  _fetch(collection: string, id: string, version: number | null | undefined, callback: ReplyCallback) {
    if (version == null) {
      // Fetch a snapshot
      this.backend.fetch(this, collection, id, function(err, snapshot) {
        if (err) return callback(err);
        callback(null, {data: getSnapshotData(snapshot!)});
      });
    } else {
      // It says fetch on the tin, but if a version is specified the client
      // actually wants me to fetch some ops
      this._fetchOps(collection, id, version, callback);
    }
  }

  _fetchOps(collection: string, id: string, version: number, callback: ReplyCallback) {
    var agent = this;
    this.backend.getOps(this, collection, id, version, null, function(err, ops) {
      if (err) return callback(err);
      agent._sendOps(collection, id, ops);
      callback();
    });
  }

  _fetchBulk(collection: string, versions: BulkRequest['b'], callback: ReplyCallback) {
    if (Array.isArray(versions)) {
      this.backend.fetchBulk(this, collection, versions, function(err, snapshotMap) {
        if (err) {
          return callback(err);
        }
        if (snapshotMap) {
          var result = getMapResult(snapshotMap);
          callback(null, result);
        } else {
          callback();
        }
      });
    } else {
      this._fetchBulkOps(collection, versions, callback);
    }
  }

  _fetchBulkOps(collection: string, versions: {[id: string]: number}, callback: ReplyCallback) {
    var agent = this;
    this.backend.getOpsBulk(this, collection, versions, null, function(err, opsMap) {
      if (err) return callback(err);
      agent._sendOpsBulk(collection, opsMap);
      callback();
    });
  }

  _subscribe(collection: string, id: string, version: number | null | undefined, callback: ReplyCallback) {
    // If the version is specified, catch the client up by sending all ops
    // since the specified version
    var agent = this;
    this.backend.subscribe(this, collection, id, version, function(err, stream, snapshot, ops) {
      if (err) return callback(err);
      // If we're subscribing from a known version, send any ops committed since
      // the requested version to bring the client's doc up to date
      if (ops) {
        agent._sendOps(collection, id, ops);
      }
      // In addition, ops may already be queued on the stream by pubsub.
      // Subscribe is called before the ops or snapshot are fetched, so it is
      // possible that some ops may be duplicates. Clients should ignore any
      // duplicate ops they may receive. This will flush ops already queued and
      // subscribe to ongoing ops from the stream
      agent._subscribeToStream(collection, id, stream!);
      // Snapshot is returned only when subscribing from a null version.
      // Otherwise, ops will have been pushed into the stream
      if (snapshot) {
        callback(null, {data: getSnapshotData(snapshot)});
      } else {
        callback();
      }
    });
  }

  _subscribeBulk(collection: string, versions: BulkRequest['b'], callback: ReplyCallback) {
    // See _subscribe() above. This function's logic should match but in bulk
    var agent = this;
    this.backend.subscribeBulk(this, collection, versions, function(err, streams, snapshotMap, opsMap) {
      if (err) {
        return callback(err);
      }
      if (opsMap) {
        agent._sendOpsBulk(collection, opsMap);
      }
      for (var id in streams) {
        agent._subscribeToStream(collection, id, streams![id]);
      }
      if (snapshotMap) {
        var result = getMapResult(snapshotMap);
        callback(null, result);
      } else {
        callback();
      }
    });
  }

  _unsubscribe(collection: string, id: string, callback: ReplyCallback) {
    // Unsubscribe from the specified document. This cancels the active
    // stream or an inflight subscribing state
    var docs = this.subscribedDocs[collection];
    var stream = docs && docs[id];
    if (stream) stream.destroy();
    util.nextTick(callback);
  }

  _unsubscribeBulk(collection: string, ids: string[], callback: ReplyCallback) {
    var docs = this.subscribedDocs[collection];
    if (!docs) return util.nextTick(callback);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var stream = docs[id];
      if (stream) stream.destroy();
    }
    util.nextTick(callback);
  }

  _submit(collection: string, id: string, op: ClientOp, callback: ReplyCallback) {
    var agent = this;
    this.backend.submit(this, collection, id, op as SubmitRequest['op'], null, function(err, ops, request) {
      // Message to acknowledge the op was successfully submitted
      var ack: OpAck = {src: op.src, seq: op.seq, v: op.v};
      if (request._fixupOps.length) ack[ACTIONS.fixup] = request._fixupOps;
      if (err) {
        // Occasional 'Op already submitted' errors are expected to happen as
        // part of normal operation, since inflight ops need to be resent after
        // disconnect. In this case, ack the op so the client can proceed
        if ((err as ShareDBError).code === ERROR_CODE.ERR_OP_ALREADY_SUBMITTED) return callback(null, ack);
        return callback(err);
      }

      // Reply with any operations that the client is missing.
      agent._sendOps(collection, id, ops);
      callback(null, ack);
    });
  }

  _fetchSnapshot(collection: string, id: string, version: number | null, callback: ReplyCallback) {
    this.backend.fetchSnapshot(this, collection, id, version, callback);
  }

  _fetchSnapshotByTimestamp(collection: string, id: string, timestamp: number | null, callback: ReplyCallback) {
    this.backend.fetchSnapshotByTimestamp(this, collection, id, timestamp, callback);
  }

  _initMessage(action: InitMessage['a']) {
    return {
      a: action,
      protocol: protocol.major,
      protocolMinor: protocol.minor,
      id: this._src(),
      type: types.defaultType.uri
    };
  }

  _src() {
    return this.src || this.clientId;
  }

  _broadcastPresence(
    presence: PresenceMessage,
    supersededBroadcasts: PendingPresenceBroadcast[],
    callback: ResultCallback<PresenceMessage>
  ) {
    var agent = this;
    var backend = this.backend;
    var leaving = presence.p === null;
    var pendingBroadcast = this._addPendingPresenceBroadcast(presence);
    var context = {
      presence: presence,
      collection: presence.c
    };
    var start = Date.now();

    // A leave releases the doc version only once it has settled, and only if no
    // other presence on the doc still needs it
    var subscribed: RejectionCallback = function(error) {
      if (error) {
        agent._removePendingPresenceBroadcast(pendingBroadcast);
        return callback(error);
      }
      backend.trigger(backend.MIDDLEWARE_ACTIONS.receivePresence, agent, context, function(error) {
        agent._removePendingPresenceBroadcast(pendingBroadcast);
        if (error) {
          if (!leaving) return callback(error);
          return agent._releaseDocVersion(presence, function() {
            callback(error);
          });
        }
        for (var i = 0; i < supersededBroadcasts.length; i++) {
          supersededBroadcasts[i].superseded = true;
        }
        if (pendingBroadcast.superseded && !leaving) {
          return agent._releaseDocVersion(presence, function() {
            callback(null, presence);
          });
        }
        var clientHasLeft = agent.closed || pendingBroadcast.retracted;
        if (clientHasLeft && !leaving) return agent._broadcastLeave(presence, callback);
        var requests = agent.presenceRequests[presence.ch] ||
          (agent.presenceRequests[presence.ch] = Object.create(null));
        var previousRequest = requests[presence.id];
        if (!previousRequest || previousRequest.p === null || previousRequest.pv < presence.pv) {
          requests[presence.id] = presence;
        }

        var trackedVersion = util.dig(agent.latestDocVersions, presence.c, presence.d);
        backend._transformPresenceToLatestVersion(
          agent,
          presence,
          trackedVersion,
          function(error, transformedPresence) {
            if (error) {
              agent._withdrawPresenceRequest(requests, presence, previousRequest);
              if (!leaving) return callback(error);
              return agent._releaseDocVersion(presence, function() {
                callback(error);
              });
            }
            var replaced = util.dig(agent.presenceRequests, presence.ch, presence.id) !== presence;
            if (replaced && !leaving) return callback(null, transformedPresence);
            var channel = agent._getPresenceChannel(transformedPresence!.ch);
            agent.backend.pubsub.publish([channel], transformedPresence!, function(error) {
              if (!leaving) {
                if (error) return callback(error);
                backend.emit('timing', 'presence.broadcast', Date.now() - start, context);
                return callback(null, transformedPresence);
              }
              agent._releaseDocVersion(presence, function() {
                if (error) return callback(error);
                backend.emit('timing', 'presence.broadcast', Date.now() - start, context);
                callback(null, transformedPresence);
              });
            });
          });
      });
    };

    if (leaving) subscribed();
    else this._subscribeDocVersion(presence.c, presence.d, subscribed);
  }

  _withdrawPresenceRequest(
    requests: {[presenceId: string]: PresenceMessage},
    presence: PresenceMessage,
    previousRequest: PresenceMessage | undefined
  ) {
    if (requests[presence.id] !== presence) return;
    if (previousRequest) requests[presence.id] = previousRequest;
    else presence.p = null;
  }

  _addPendingPresenceBroadcast(presence: PresenceMessage) {
    var broadcast = {
      channel: presence.ch,
      id: presence.id,
      pv: presence.pv,
      retracted: false,
      superseded: false,
      presence: presence
    };
    this._pendingPresenceBroadcasts.push(broadcast);
    return broadcast;
  }

  _removePendingPresenceBroadcast(broadcast: PendingPresenceBroadcast) {
    var index = this._pendingPresenceBroadcasts.indexOf(broadcast);
    if (index !== -1) this._pendingPresenceBroadcasts.splice(index, 1);
  }

  _olderPendingPresenceBroadcasts(presence: PresenceMessage) {
    var olderBroadcasts: PendingPresenceBroadcast[] = [];
    var pendingBroadcasts = this._pendingPresenceBroadcasts;
    for (var i = 0; i < pendingBroadcasts.length; i++) {
      var broadcast = pendingBroadcasts[i];
      var isOlder = broadcast.channel === presence.ch && broadcast.id === presence.id && broadcast.pv < presence.pv;
      if (isOlder) olderBroadcasts.push(broadcast);
    }
    return olderBroadcasts;
  }

  _subscribeDocVersion(collection: string | undefined, id: string | undefined, callback: RejectionCallback) {
    if (!collection || !id) return callback();

    var latestDocVersions = this.latestDocVersions;
    var isSubscribed = util.dig(latestDocVersions, collection, id) !== undefined;
    if (isSubscribed) return callback();

    var agent = this;
    this.backend.subscribe(this, collection, id, null, function(error, stream, snapshot) {
      if (error) return callback(error);

      var versions = latestDocVersions[collection] || (latestDocVersions[collection] = Object.create(null));
      versions[id] = snapshot!.v;

      agent._subscribeMapToStream(agent.latestDocVersionStreams, collection, id, stream!, function(op) {
        if (agent._isOpFromCollidingChannel(collection, id, op)) return;
        // op.v behind snapshot.v by 1
        latestDocVersions[collection][id] = op.v + 1;
      });

      callback();
    });
  }

  _unsubscribeDocVersion(collection: string | undefined, id: string | undefined, callback: RejectionCallback) {
    var stream = util.dig(this.latestDocVersionStreams, collection, id);
    if (stream) stream.destroy();
    util.digAndRemove(this.latestDocVersions, collection, id);
    util.nextTick(callback);
  }

  _releaseDocVersion(presence: PresenceMessage, callback: RejectionCallback) {
    if (util.dig(this.latestDocVersions, presence.c, presence.d) === undefined) return callback();

    var pendingBroadcasts = this._pendingPresenceBroadcasts;
    for (var i = 0; i < pendingBroadcasts.length; i++) {
      var pending = pendingBroadcasts[i].presence;
      if (pending.p !== null && pending.c === presence.c && pending.d === presence.d) return callback();
    }

    for (var channel in this.presenceRequests) {
      var requests = this.presenceRequests[channel];
      for (var id in requests) {
        var other = requests[id];
        if (other.p !== null && other.c === presence.c && other.d === presence.d) return callback();
      }
    }

    this._unsubscribeDocVersion(presence.c, presence.d, callback);
  }

  _createPresence(request: PresenceSubmitRequest): PresenceMessage {
    return {
      a: ACTIONS.presence,
      ch: request.ch,
      src: this._src(),
      id: request.id, // Presence ID, not Doc ID (which is 'd')
      p: request.p,
      pv: request.pv,
      // The c,d,v,t fields are only set for DocPresence
      c: request.c,
      d: request.d,
      v: request.v,
      t: request.t
    };
  }

  _subscribePresence(channel: string, seq: number, cb: ReplyCallback) {
    var agent = this;

    function callback(error?: Rejection | null) {
      cb(error, {ch: channel, seq: seq});
    }

    var existingStream = agent.subscribedPresences[channel];
    if (existingStream) {
      agent.presenceSubscriptionSeq[channel] = seq;
      return callback();
    }

    var presenceChannel = this._getPresenceChannel(channel);
    this.backend.pubsub.subscribe(presenceChannel, function(error, stream) {
      if (error) return callback(error);
      if (seq < agent.presenceSubscriptionSeq[channel]) {
        stream.destroy();
        return callback();
      }
      agent.presenceSubscriptionSeq[channel] = seq;
      agent._subscribeToPresenceStream(channel, stream);
      agent._requestPresence(channel, function(error) {
        callback(error);
      });
    });
  }

  _unsubscribePresence(channel: string, seq: number, callback: ReplyCallback) {
    this.presenceSubscriptionSeq[channel] = seq;
    var stream = this.subscribedPresences[channel];
    if (stream) stream.destroy();
    delete this.subscribedPresences[channel];
    this._retractPresences(channel);
    callback(null, {ch: channel, seq: seq});
  }

  _getPresenceChannel(channel: string) {
    return '$presence.' + channel;
  }

  _requestPresence(channel: string, callback: BasicCallback) {
    var presenceChannel = this._getPresenceChannel(channel);
    this.backend.pubsub.publish([presenceChannel], {ch: channel, r: true, src: this.clientId}, callback);
  }

  _handlePresenceData(presence: PresenceChannelData) {
    if (presence.src === this._src()) return;

    if (presence.r) return this.send({a: ACTIONS.presenceRequest, ch: presence.ch} satisfies RemotePresenceRequest);

    var backend = this.backend;
    var context = {
      collection: presence.c,
      presence: presence
    };
    var agent = this;
    backend.trigger(backend.MIDDLEWARE_ACTIONS.sendPresence, this, context, function(error) {
      if (error) {
        if (backend.doNotForwardSendPresenceErrorsToClient) backend.errorHandler(error, {agent: agent});
        else agent.send({a: ACTIONS.presence, ch: presence.ch, id: presence.id, error: getReplyErrorObject(error)});
        return;
      }
      agent.send(presence);
    });
  }

  _checkFirstMessage(request: ClientMessage) {
    if (this._handshakeReceived) return;
    if (!this._firstReceivedMessage) this._firstReceivedMessage = request;

    if (request.a === ACTIONS.handshake) {
      this._handshakeReceived = true;
      if (this._firstReceivedMessage.a !== ACTIONS.handshake) {
        logger.warn('Unexpected message received before handshake', this._firstReceivedMessage);
      }
      // Release memory
      this._firstReceivedMessage = null;
    }
  }

  _setProtocol(request: HandshakeRequest) {
    this.protocol.major = request.protocol;
    this.protocol.minor = request.protocolMinor;
  }
}

export = Agent;

function isPresenceOrRequestFor(channel: string, data: {a?: unknown; r?: unknown; ch?: unknown}) {
  var isPresence = data.a === ACTIONS.presence;
  var isPresenceRequest = !!data.r;
  return (isPresence || isPresenceRequest) && data.ch === channel;
}

function getReplyErrorObject(err: string | (ErrorObject & {stack?: string})): ErrorObject {
  if (typeof err === 'string') {
    return {
      code: ERROR_CODE.ERR_UNKNOWN_ERROR,
      message: err
    };
  } else {
    if (err.stack) {
      logger.info(err.stack);
    }
    return {
      code: err.code,
      message: err.message
    };
  }
}

function isInvalidName(name: unknown) {
  return typeof name !== 'string' || util.isDangerousProperty(name);
}

function isInvalidVersion(version: unknown) {
  return version != null && (typeof version !== 'number' || version < 0);
}

function isInvalidProtocol(value: unknown) {
  return value != null && typeof value !== 'number' && typeof value !== 'string';
}

function checkBulkData(data: unknown) {
  if (!data || typeof data !== 'object') return 'Invalid bulk subscribe data';
  if (Array.isArray(data)) {
    if (data.some(isInvalidName)) return 'Invalid id';
    return;
  }
  for (var id in data) {
    if (isInvalidName(id)) return 'Invalid id';
    if (isInvalidVersion((data as {[id: string]: unknown})[id])) return 'Invalid version';
  }
}

function checkQueryResults(results: unknown) {
  if (!Array.isArray(results)) return 'Invalid query results';
  for (var i = 0; i < results.length; i++) {
    var result = results[i];
    if (!Array.isArray(result)) return 'Invalid query results';
    var id = result[0];
    var version = result[1];
    if (isInvalidName(id)) return 'Invalid id';
    if (isInvalidVersion(version)) return 'Invalid version';
  }
}

function isDocPresence(request: ClientRequest) {
  return request.c != null || request.d != null;
}

function matchesDocPresenceChannel(request: ClientRequest) {
  return !!request.c && !!request.d && request.ch === DocPresence.channel(request.c, request.d);
}

function getQueryOptions(request: QueryRequest) {
  var results = request.r;
  var ids: string[] | undefined;
  var fetch: string[] | undefined;
  var fetchOps: {[id: string]: number} | undefined;
  if (results) {
    ids = [];
    for (var i = 0; i < results.length; i++) {
      var result = results[i];
      var id = result[0];
      var version = result[1];
      ids.push(id);
      if (version == null) {
        if (fetch) {
          fetch.push(id);
        } else {
          fetch = [id];
        }
      } else {
        if (!fetchOps) fetchOps = Object.create(null) as {[id: string]: number};
        fetchOps[id] = version;
      }
    }
  }
  var options: AgentQueryOptions = request.o || {};
  delete options.fields;
  delete options.pollInterval;
  delete options.pollDebounce;
  options.ids = ids;
  options.fetch = fetch;
  options.fetchOps = fetchOps;
  return options;
}

function getResultsData(results: Snapshot[]) {
  var items: QueryResultData[] = [];
  for (var i = 0; i < results.length; i++) {
    var result = results[i];
    var item = getSnapshotData(result) as QueryResultData;
    item.d = result.id;
    items.push(item);
  }
  return items;
}

function getMapResult(snapshotMap: SnapshotMap) {
  var data: {[id: string]: BulkResultData} = Object.create(null);
  for (var id in snapshotMap) {
    var mapValue = snapshotMap[id];
    // fetchBulk / subscribeBulk map data can have either a Snapshot or an object
    // `{error: Error | string}` as a value.
    if (mapValue.error) {
      // Transform errors to serialization-friendly objects.
      data[id] = {error: getReplyErrorObject(mapValue.error)};
    } else {
      data[id] = getSnapshotData(mapValue as Snapshot);
    }
  }
  return {data: data};
}

function hasRejectedSnapshot(snapshotMap: SnapshotMap) {
  for (var id in snapshotMap) {
    if (snapshotMap[id].error) return true;
  }
  return false;
}

function getSnapshotData(snapshot: Snapshot) {
  var data: SnapshotData = {
    v: snapshot.v,
    data: snapshot.data
  };
  if (types.defaultType !== types.map[snapshot.type!]) {
    data.type = snapshot.type;
  }
  return data;
}

function createClientOp(request: OpRequest, clientId: string) {
  // src can be provided if it is not the same as the current agent,
  // such as a resubmission after a reconnect, but it usually isn't needed
  var src = request.src || clientId;
  // c, d, and m arguments are intentionally undefined. These are set later
  return ('op' in request) ? new EditOp(src, request.seq, request.v, request.op, request.x) :
    (request.create) ? new CreateOp(src, request.seq, request.v, request.create, request.x) :
      (request.del) ? new DeleteOp(src, request.seq, request.v, request.del, request.x) :
        undefined;
}

class CreateOp {
  src: string;
  seq: number;
  v: number | null;
  create: NonNullable<OpRequest['create']>;
  c: string | undefined;
  d: string | undefined;
  m: unknown;
  x: OpRequest['x'];

  constructor(
    src: string,
    seq: number,
    v: number | null,
    create: NonNullable<OpRequest['create']>,
    x: OpRequest['x'],
    c?: string,
    d?: string,
    m?: unknown
  ) {
    this.src = src;
    this.seq = seq;
    this.v = v;
    this.create = create;
    this.c = c;
    this.d = d;
    this.m = m;
    this.x = x;
  }
}

class EditOp {
  src: string;
  seq: number;
  v: number | null;
  op: any;
  c: string | undefined;
  d: string | undefined;
  m: unknown;
  x: OpRequest['x'];

  constructor(
    src: string,
    seq: number,
    v: number | null,
    op: any,
    x: OpRequest['x'],
    c?: string,
    d?: string,
    m?: unknown
  ) {
    this.src = src;
    this.seq = seq;
    this.v = v;
    this.op = op;
    this.c = c;
    this.d = d;
    this.m = m;
    this.x = x;
  }
}

class DeleteOp {
  src: string;
  seq: number;
  v: number | null;
  del: true;
  c: string | undefined;
  d: string | undefined;
  m: unknown;
  x: OpRequest['x'];

  constructor(
    src: string,
    seq: number,
    v: number | null,
    del: true,
    x: OpRequest['x'],
    c?: string,
    d?: string,
    m?: unknown
  ) {
    this.src = src;
    this.seq = seq;
    this.v = v;
    this.del = del;
    this.c = c;
    this.d = d;
    this.m = m;
    this.x = x;
  }
}
