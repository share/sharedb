import emitter = require('../emitter');
import {ACTIONS} from '../message-actions';
import util = require('../util');
import type ShareDBError = require('../error');
import type Connection = require('./connection');
import type Doc = require('./doc');
import type {
  QueryDiff,
  QueryReply,
  QueryRequest,
  QueryRequestOptions,
  QueryResultData,
  QueryUnsubscribeRequest
} from '../message-actions';
import type {
  Callback,
  IngestibleSnapshot,
  PromiseIfEnabled,
  QueryEventMap,
  RequestQuery,
  TypedEmitter
} from '../sharedb';

type QueryCallback<T> = (err: ShareDBError | null, results: Array<Doc<T>>, extra?: any) => void;

// Queries are live requests to the database for particular sets of fields.
//
// The server actively tells the client when there's new data that matches
// a set of conditions.
export = Query;

class Query<T = any> {
  /** 'qf' or 'qs' */
  action: 'qf' | 'qs';

  connection: Connection;
  id: number;
  collection: string;

  /** The query itself. For mongo, this should look something like {"data.x":5} */
  query: RequestQuery;

  /**
   * A list of resulting documents. These are actual documents, complete with
   * data and all the rest. It is possible to pass in an initial results set,
   * so that a query can be serialized and then re-established
   */
  results: Array<Doc<T>>;

  extra: any;

  /** Options to pass through with the query */
  options: QueryRequestOptions | null | undefined;

  callback: QueryCallback<T> | null | undefined;
  ready: boolean;
  sent: boolean;

  constructor(
    action: Query['action'],
    connection: Connection,
    id: number,
    collection: string,
    query: RequestQuery,
    options: (QueryRequestOptions & {results?: Array<Doc<T>>}) | null | undefined,
    callback: Query<T>['callback']
  ) {
    emitter.EventEmitter.call(this);

    this.action = action;

    this.connection = connection;
    this.id = id;
    this.collection = collection;

    this.query = query;

    this.results = null as any;
    if (options && options.results) {
      this.results = options.results;
      delete options.results;
    }
    this.extra = undefined;

    this.options = options;

    this.callback = callback;
    this.ready = false;
    this.sent = false;
  }

  hasPending() {
    return !this.ready;
  }

  /**
   * Helper for subscribe & fetch, since they share the same message format.
   *
   * This function actually issues the query.
   */
  send() {
    if (!this.connection.canSend) return;

    var message: QueryRequest = {
      a: this.action,
      id: this.id,
      c: this.collection,
      q: this.query
    };
    if (this.options) {
      message.o = this.options;
    }
    if (this.results) {
      // Collect the version of all the documents in the current result set so we
      // don't need to be sent their snapshots again.
      var results: Array<[string, number | null]> = [];
      for (var i = 0; i < this.results.length; i++) {
        var doc = this.results[i];
        results.push([doc.id, doc.version]);
      }
      message.r = results;
    }

    this.connection.send(message);
    this.sent = true;
  }

  /**
   * Destroy the query object. Any subsequent messages for the query will be
   * ignored by the connection.
   */
  destroy(callback: Callback): void;
  destroy(): PromiseIfEnabled;
  destroy(callback?: Callback): PromiseIfEnabled | void;
  destroy(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.destroy(callback));
    if (this.connection.canSend && this.action === ACTIONS.querySubscribe) {
      this.connection.send({a: ACTIONS.queryUnsubscribe, id: this.id} satisfies QueryUnsubscribeRequest);
    }
    this.connection._destroyQuery(this);
    // There is a callback for consistency, but we don't actually wait for the
    // server's unsubscribe message currently
    if (callback) util.nextTick(callback);
  }

  _onConnectionStateChanged() {
    if (this.connection.canSend && !this.sent) {
      this.send();
    } else {
      this.sent = false;
    }
  }

  _handleFetch(err: ShareDBError | null, data: QueryReply['data'], extra: any) {
    // Once a fetch query gets its data, it is destroyed.
    this.connection._destroyQuery(this);
    this._handleResponse(err, data, extra);
  }

  _handleSubscribe(err: ShareDBError | null, data: QueryReply['data'], extra: any) {
    this._handleResponse(err, data, extra);
  }

  _handleResponse(err: ShareDBError | null, data: QueryReply['data'], extra: any) {
    var callback = this.callback;
    this.callback = null;
    if (err) return this._finishResponse(err, callback);
    if (!data) return this._finishResponse(null, callback);

    var query = this;
    var wait = 1;
    var finish = function(err?: ShareDBError | null) {
      if (err) return query._finishResponse(err, callback);
      if (--wait) return;
      query._finishResponse(null, callback);
    };

    if (Array.isArray(data)) {
      wait += data.length;
      this.results = this._ingestSnapshots(data, finish);
      this.extra = extra;
    } else {
      for (var id in data) {
        wait++;
        var snapshot = data[id];
        var doc = this.connection.get(snapshot.c || this.collection, id);
        doc._ingestSnapshot(snapshot as IngestibleSnapshot, finish);
      }
    }

    finish();
  }

  _ingestSnapshots(snapshots: QueryResultData[], finish?: Callback) {
    var results: Array<Doc<T>> = [];
    for (var i = 0; i < snapshots.length; i++) {
      var snapshot = snapshots[i];
      var doc = this.connection.get(snapshot.c || this.collection, snapshot.d);
      doc._ingestSnapshot(snapshot as IngestibleSnapshot, finish);
      results.push(doc);
    }
    return results;
  }

  _finishResponse(err: ShareDBError | null, callback: Query<T>['callback']) {
    this.emit('ready');
    this.ready = true;
    if (err) {
      this.connection._destroyQuery(this);
      return util.callbackOrEmit(this, err, callback as ((err: ShareDBError) => void) | undefined);
    }
    if (callback) callback(null, this.results, this.extra);
  }

  _handleError(err: ShareDBError) {
    this.emit('error', err);
  }

  _handleDiff(diff: Array<QueryDiff<QueryResultData | Doc<T>>>) {
    // We need to go through the list twice. First, we'll ingest all the new
    // documents. After that we'll emit events and actually update our list.
    // This avoids race conditions around setting documents to be subscribed &
    // unsubscribing documents in event callbacks.
    for (var i = 0; i < diff.length; i++) {
      var d = diff[i];
      if (d.type === 'insert') d.values = this._ingestSnapshots(d.values as QueryResultData[]);
    }

    for (var i = 0; i < diff.length; i++) {
      var d = diff[i];
      switch (d.type) {
        case 'insert':
          var newDocs = d.values as Array<Doc<T>>;
          Array.prototype.splice.apply(
            this.results,
            ([d.index, 0] as unknown[]).concat(newDocs) as [number, number, ...any[]]
          );
          this.emit('insert', newDocs, d.index);
          break;
        case 'remove':
          var howMany = d.howMany || 1;
          var removed = this.results.splice(d.index, howMany);
          this.emit('remove', removed, d.index);
          break;
        case 'move':
          var howMany = d.howMany || 1;
          var docs = this.results.splice(d.from, howMany);
          Array.prototype.splice.apply(
            this.results,
            ([d.to, 0] as unknown[]).concat(docs) as [number, number, ...any[]]
          );
          this.emit('move', docs, d.from, d.to);
          break;
      }
    }

    this.emit('changed', this.results);
  }

  _handleExtra(extra: any) {
    this.extra = extra;
    this.emit('extra', extra);
  }
}

interface Query<T = any> extends TypedEmitter<QueryEventMap<T>> {}

emitter.mixin(Query);
