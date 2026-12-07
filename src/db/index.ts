import async = require('async');
import ShareDBError = require('../error');
import type {AnyOp} from '../ot';
import type {BasicCallback, DBQueryCallback, ProjectionFields, Snapshot} from '../sharedb';

var ERROR_CODE = ShareDBError.CODES;

class DB {
  /** pollDebounce is the minimum time in ms between query polls */
  pollDebounce: number | undefined;
  pollInterval?: number;

  constructor(options?: {pollDebounce?: number; [option: string]: unknown}) {
    this.pollDebounce = options && options.pollDebounce;
  }

  /** When false, Backend will handle projections instead of DB */
  declare projectsSnapshots: boolean;

  static {
    DB.prototype.projectsSnapshots = false;
  }

  declare disableSubscribe: boolean;

  static {
    DB.prototype.disableSubscribe = false;
  }

  close(callback?: BasicCallback): void {
    if (callback) callback();
  }

  commit(
    collection: string,
    id: string,
    op: any,
    snapshot: any,
    options: any,
    callback: (...args: any[]) => any
  ): void {
    callback(new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, 'commit DB method unimplemented'));
  }

  getSnapshot(collection: string, id: string, fields: any, options: any, callback: (...args: any[]) => any): void {
    callback(new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, 'getSnapshot DB method unimplemented'));
  }

  getSnapshotBulk(
    collection: string,
    ids: string[],
    fields: any,
    options: any,
    callback: (...args: any[]) => any
  ): void {
    var results: {[id: string]: Snapshot} = Object.create(null);
    var db = this;
    async.each(ids, function(id, eachCb) {
      db.getSnapshot(collection, id, fields, options, function(err, snapshot) {
        if (err) return eachCb(err);
        results[id] = snapshot;
        eachCb();
      });
    }, function(err) {
      if (err) return callback(err);
      callback(null, results);
    });
  }

  getOps(
    collection: string,
    id: string,
    from: number | null,
    to: number | null,
    options: any,
    callback: (...args: any[]) => any
  ): void {
    callback(new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, 'getOps DB method unimplemented'));
  }

  getOpsToSnapshot(
    collection: string,
    id: string,
    from: number | null,
    snapshot: Snapshot,
    options: any,
    callback: (...args: any[]) => any
  ): void {
    var to = snapshot.v;
    this.getOps(collection, id, from, to, options, callback);
  }

  getOpsBulk(collection: string, fromMap: any, toMap: any, options: any, callback: (...args: any[]) => any): void {
    var results: {[id: string]: AnyOp[]} = Object.create(null);
    var db = this;
    async.forEachOf(fromMap as {[id: string]: number | null}, function(from, id, eachCb) {
      var to = toMap && toMap[id];
      db.getOps(collection, id as string, from, to, options, function(err, ops) {
        if (err) return eachCb(err);
        results[id] = ops;
        eachCb();
      });
    }, function(err) {
      if (err) return callback(err);
      callback(null, results);
    });
  }

  getCommittedOpVersion(
    collection: string,
    id: string,
    snapshot: any,
    op: any,
    options: any,
    callback: (...args: any[]) => any
  ): void {
    this.getOpsToSnapshot(collection, id, 0, snapshot, options, function(err, ops) {
      if (err) return callback(err);
      for (var i = ops.length; i--;) {
        var item = ops[i];
        if (op.src === item.src && op.seq === item.seq) {
          return callback(null, item.v);
        }
      }
      callback();
    });
  }

  query(
    collection: string,
    query: any,
    fields: Readonly<ProjectionFields> | undefined,
    options: any,
    callback: DBQueryCallback
  ): void;
  query(
    collection: string,
    query: any,
    fields: Readonly<ProjectionFields> | undefined,
    options: any,
    callback: (err: Error | null, ...results: any[]) => void
  ) {
    callback(new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, 'query DB method unimplemented'));
  }

  queryPoll(collection: string, query: any, options: any, callback: (...args: any[]) => any): void {
    var fields = Object.create(null);
    this.query(collection, query, fields, options, function(err, snapshots, extra) {
      if (err) return callback(err);
      var ids: string[] = [];
      for (var i = 0; i < snapshots.length; i++) {
        ids.push(snapshots[i].id);
      }
      callback(null, ids, extra);
    });
  }

  queryPollDoc(collection: string, id: string, query: any, options: any, callback: (...args: any[]) => any): void {
    callback(new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, 'queryPollDoc DB method unimplemented'));
  }

  canPollDoc(collection: string, query: any): boolean;
  canPollDoc() {
    return false;
  }

  skipPoll(collection: string, id: string, op: any, query: any): boolean;
  skipPoll() {
    return false;
  }
}

export = DB;
