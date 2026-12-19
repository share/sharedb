import Snapshot = require('../../snapshot');
import emitter = require('../../emitter');
import type ShareDBError = require('../../error');
import type Connection = require('../connection');
import type {SnapshotFetchByTimestampRequest, SnapshotFetchRequest, SnapshotReply} from '../../message-actions';

export = SnapshotRequest;

abstract class SnapshotRequest {
  requestId: number;
  connection: Connection;
  id: string;
  collection: string;
  callback: (error: ShareDBError | null, snapshot: Snapshot) => void;
  sent: boolean;

  constructor(
    connection: Connection,
    requestId: number,
    collection: string,
    id: string,
    callback?: SnapshotRequest['callback']
  ) {
    emitter.EventEmitter.call(this);

    if (typeof callback !== 'function') {
      throw new Error('Callback is required for SnapshotRequest');
    }

    this.requestId = requestId;
    this.connection = connection;
    this.id = id;
    this.collection = collection;
    this.callback = callback;

    this.sent = false;
  }

  abstract _message(): SnapshotFetchRequest | SnapshotFetchByTimestampRequest;

  send() {
    if (!this.connection.canSend) {
      return;
    }

    this.connection.send(this._message());
    this.sent = true;
  }

  _onConnectionStateChanged() {
    if (this.connection.canSend) {
      if (!this.sent) this.send();
    } else {
      // If the connection can't send, then we've had a disconnection, and even if we've already sent
      // the request previously, we need to re-send it over this reconnected client, so reset the
      // sent flag to false.
      this.sent = false;
    }
  }

  _handleResponse(error: ShareDBError | null, message: SnapshotReply & {meta?: undefined}) {
    this.emit('ready');

    if (error) {
      return (this.callback as (error: ShareDBError) => void)(error);
    }

    // Replayed snapshots can still carry an earlier milestone's metadata.
    var snapshot = new Snapshot(this.id, message.v, message.type, message.data, null);

    this.callback(null, snapshot);
  }
}

interface SnapshotRequest extends emitter.EventEmitter {}

emitter.mixin(SnapshotRequest);
