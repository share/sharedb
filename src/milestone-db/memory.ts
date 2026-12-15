import MilestoneDB = require('./index');
import ShareDBError = require('../error');
import util = require('../util');
import type {BasicCallback, Snapshot} from '../sharedb';

var ERROR_CODE = ShareDBError.CODES;

type SnapshotCallback = (error: Error | null, snapshot?: Snapshot) => void;
type BreakCondition = (currentSnapshot: Snapshot | undefined, nextSnapshot: Snapshot) => boolean;

export = MemoryMilestoneDB;

/**
 * In-memory ShareDB milestone database
 *
 * Milestone snapshots exist to speed up Backend.fetchSnapshot by providing milestones
 * on top of which fewer ops can be applied to reach a desired version of the document.
 * This very concept relies on persistence, which means that an in-memory database like
 * this is in no way appropriate for production use.
 *
 * The main purpose of this class is to provide a simple example of implementation,
 * and for use in tests.
 */
class MemoryMilestoneDB extends MilestoneDB {
  /** Map from collection name -> doc id -> array of milestone snapshots */
  _milestoneSnapshots: {[collection: string]: {[id: string]: Snapshot[]}};

  constructor(options?: ConstructorParameters<typeof MilestoneDB>[0]) {
    super(options);

    this._milestoneSnapshots = Object.create(null);
  }

  getMilestoneSnapshot(collection: string, id: string, version: number | null, callback: SnapshotCallback) {
    if (!this._isValidVersion(version)) {
      return util.nextTick(callback, new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Invalid version'));
    }

    var predicate = versionLessThanOrEqualTo(version);
    this._findMilestoneSnapshot(collection, id, predicate, callback);
  }

  saveMilestoneSnapshot(collection: string, snapshot: Snapshot, callback?: BasicCallback) {
    callback = callback || function(this: MemoryMilestoneDB, error?: Error | null) {
      if (error) return this.emit('error', error);
      this.emit('save', collection, snapshot);
    }.bind(this);

    if (!collection) return callback(new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Missing collection'));
    if (!snapshot) return callback(new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Missing snapshot'));

    var milestoneSnapshots = this._getMilestoneSnapshotsSync(collection, snapshot.id);
    milestoneSnapshots.push(snapshot);
    milestoneSnapshots.sort(function(a, b) {
      return a.v - b.v;
    });

    util.nextTick(callback, null);
  }

  getMilestoneSnapshotAtOrBeforeTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback: SnapshotCallback
  ) {
    if (!this._isValidTimestamp(timestamp)) {
      return util.nextTick(callback, new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Invalid timestamp'));
    }

    var filter = timestampLessThanOrEqualTo(timestamp);
    this._findMilestoneSnapshot(collection, id, filter, callback);
  }

  getMilestoneSnapshotAtOrAfterTime(
    collection: string,
    id: string,
    timestamp: number | null,
    callback: SnapshotCallback
  ) {
    if (!this._isValidTimestamp(timestamp)) {
      return util.nextTick(callback, new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Invalid timestamp'));
    }

    var filter = timestampGreaterThanOrEqualTo(timestamp);
    this._findMilestoneSnapshot(collection, id, filter, function(error, snapshot) {
      if (error) return util.nextTick(callback, error);

      var mtime = snapshot && snapshot.m && snapshot.m.mtime;
      if (timestamp !== null && mtime! < timestamp) {
        snapshot = undefined;
      }

      util.nextTick(callback, null, snapshot);
    });
  }

  _findMilestoneSnapshot(collection: string, id: string, breakCondition: BreakCondition, callback: SnapshotCallback) {
    if (!collection) {
      return util.nextTick(
        callback, new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Missing collection')
      );
    }
    if (!id) return util.nextTick(callback, new ShareDBError(ERROR_CODE.ERR_MILESTONE_ARGUMENT_INVALID, 'Missing ID'));

    var milestoneSnapshots = this._getMilestoneSnapshotsSync(collection, id);

    var milestoneSnapshot;
    for (var i = 0; i < milestoneSnapshots.length; i++) {
      var nextMilestoneSnapshot = milestoneSnapshots[i];
      if (breakCondition(milestoneSnapshot, nextMilestoneSnapshot)) {
        break;
      } else {
        milestoneSnapshot = nextMilestoneSnapshot;
      }
    }

    util.nextTick(callback, null, milestoneSnapshot);
  }

  _getMilestoneSnapshotsSync(collection: string, id: string) {
    var collectionSnapshots = this._milestoneSnapshots[collection] ||
      (this._milestoneSnapshots[collection] = Object.create(null));
    return collectionSnapshots[id] || (collectionSnapshots[id] = []);
  }
}

function versionLessThanOrEqualTo(version: number | null): BreakCondition {
  return function(currentSnapshot, nextSnapshot) {
    if (version === null) {
      return false;
    }

    return nextSnapshot.v > version;
  };
}

function timestampGreaterThanOrEqualTo(timestamp: number | null): BreakCondition {
  return function(currentSnapshot) {
    if (timestamp === null) {
      return false;
    }

    var mtime = currentSnapshot && currentSnapshot.m && currentSnapshot.m.mtime;
    return mtime! >= timestamp;
  };
}

function timestampLessThanOrEqualTo(timestamp: number | null): BreakCondition {
  return function(currentSnapshot, nextSnapshot) {
    if (timestamp === null) {
      return !!currentSnapshot;
    }

    var mtime = nextSnapshot && nextSnapshot.m && nextSnapshot.m.mtime;
    return mtime! > timestamp;
  };
}
