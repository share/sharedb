import MilestoneDB = require('./index');
import util = require('../util');
import type {BasicCallback, Snapshot} from '../sharedb';

export = NoOpMilestoneDB;

/**
 * A no-op implementation of the MilestoneDB class.
 *
 * This class exists as a simple, silent default drop-in for ShareDB, which allows the backend to call its methods with
 * no effect.
 */
class NoOpMilestoneDB extends MilestoneDB {
  constructor(options?: ConstructorParameters<typeof MilestoneDB>[0]) {
    super(options);
  }

  getMilestoneSnapshot(
    collection: string,
    id: string,
    version: number | null,
    callback: (error: Error | null, snapshot?: Snapshot) => void
  ) {
    var snapshot = undefined;
    util.nextTick(callback, null, snapshot);
  }

  saveMilestoneSnapshot(collection: string, snapshot: Snapshot, callback?: BasicCallback) {
    if (callback) return util.nextTick(callback, null);
    this.emit('save', collection, snapshot);
  }

  getMilestoneSnapshotAtOrBeforeTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback: (error: Error | null, snapshot?: Snapshot) => void
  ) {
    var snapshot = undefined;
    util.nextTick(callback, null, snapshot);
  }

  getMilestoneSnapshotAtOrAfterTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback: (error: Error | null, snapshot?: Snapshot) => void
  ) {
    var snapshot = undefined;
    util.nextTick(callback, null, snapshot);
  }
}
