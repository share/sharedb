import SnapshotRequest = require('./snapshot-request');
import util = require('../../util');
import {ACTIONS} from '../../message-actions';
import type Connection = require('../connection');
import type {SnapshotFetchRequest} from '../../message-actions';

export = SnapshotVersionRequest;

class SnapshotVersionRequest extends SnapshotRequest {
  version: number | null;

  constructor(
    connection: Connection,
    requestId: number,
    collection: string,
    id: string,
    version: number | null,
    callback?: SnapshotRequest['callback']
  ) {
    super(connection, requestId, collection, id, callback);

    if (!util.isValidVersion(version)) {
      throw new Error('Snapshot version must be a positive integer or null');
    }

    this.version = version;
  }

  _message(): SnapshotFetchRequest {
    return {
      a: ACTIONS.snapshotFetch,
      id: this.requestId,
      c: this.collection,
      d: this.id,
      v: this.version
    };
  }
}
