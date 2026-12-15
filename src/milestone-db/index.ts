import emitter = require('../emitter');
import ShareDBError = require('../error');
import util = require('../util');
import type {BasicCallback, MilestoneDBEventMap, Snapshot, TypedEmitter} from '../sharedb';

var ERROR_CODE = ShareDBError.CODES;

export = MilestoneDB;

class MilestoneDB {
  /** The interval at which milestone snapshots should be saved */
  interval: number | undefined;

  constructor(options?: {interval?: number; [option: string]: unknown}) {
    emitter.EventEmitter.call(this);

    this.interval = options && options.interval;
  }

  close(callback?: BasicCallback): void {
    if (callback) util.nextTick(callback);
  }

  /**
   * Fetch a milestone snapshot from the database
   * @param {string} collection - name of the snapshot's collection
   * @param {string} id - ID of the snapshot to fetch
   * @param {number} version - the desired version of the milestone snapshot. The database will return
   *   the most recent milestone snapshot whose version is equal to or less than the provided value
   * @param {Function} callback - a callback to invoke once the snapshot has been fetched. Should have
   *   the signature (error, snapshot) => void;
   */
  getMilestoneSnapshot(
    collection: string,
    id: string,
    version: number | null,
    callback?: (error: Error | null, snapshot?: Snapshot) => void
  ): void {
    var error = new ShareDBError(
      ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
      'getMilestoneSnapshot MilestoneDB method unimplemented'
    );
    this._callBackOrEmitError(error, callback);
  }

  /**
   * @param {string} collection - name of the snapshot's collection
   * @param {Snapshot} snapshot - the milestone snapshot to save
   * @param {Function} callback (optional) - a callback to invoke after the snapshot has been saved.
   *   Should have the signature (error) => void;
   */
  saveMilestoneSnapshot(collection: string, snapshot: Snapshot, callback?: BasicCallback): void {
    var error = new ShareDBError(
      ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
      'saveMilestoneSnapshot MilestoneDB method unimplemented'
    );
    this._callBackOrEmitError(error, callback);
  }

  getMilestoneSnapshotAtOrBeforeTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback?: (error: Error | null, snapshot?: Snapshot) => void
  ): void {
    var error = new ShareDBError(
      ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
      'getMilestoneSnapshotAtOrBeforeTime MilestoneDB method unimplemented'
    );
    this._callBackOrEmitError(error, callback);
  }

  getMilestoneSnapshotAtOrAfterTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback?: (error: Error | null, snapshot?: Snapshot) => void
  ): void {
    var error = new ShareDBError(
      ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
      'getMilestoneSnapshotAtOrAfterTime MilestoneDB method unimplemented'
    );
    this._callBackOrEmitError(error, callback);
  }

  _isValidVersion(version: number | null) {
    return util.isValidVersion(version);
  }

  _isValidTimestamp(timestamp: number | null) {
    return util.isValidTimestamp(timestamp);
  }

  _callBackOrEmitError(error: Error, callback: ((error: Error) => void) | undefined) {
    if (callback) return util.nextTick(callback, error);
    this.emit('error', error);
  }
}

interface MilestoneDB extends TypedEmitter<MilestoneDBEventMap> {}

emitter.mixin(MilestoneDB);
