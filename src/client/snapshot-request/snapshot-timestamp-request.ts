import SnapshotRequest = require('./snapshot-request');
import util = require('../../util');
import {ACTIONS} from '../../message-actions';
import type Connection = require('../connection');
import type {SnapshotFetchByTimestampRequest} from '../../message-actions';

export = SnapshotTimestampRequest;

class SnapshotTimestampRequest extends SnapshotRequest {
  timestamp: number | null;

  constructor(
    connection: Connection,
    requestId: number,
    collection: string,
    id: string,
    timestamp: number | null,
    callback?: SnapshotRequest['callback']
  ) {
    super(connection, requestId, collection, id, callback);

    if (!util.isValidTimestamp(timestamp)) {
      throw new Error('Snapshot timestamp must be a positive integer or null');
    }

    this.timestamp = timestamp;
  }

  _message(): SnapshotFetchByTimestampRequest {
    return {
      a: ACTIONS.snapshotFetchByTimestamp,
      id: this.requestId,
      c: this.collection,
      d: this.id,
      ts: this.timestamp
    };
  }
}
