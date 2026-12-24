import emitter = require('../../emitter');
import {ACTIONS} from '../../message-actions';
import util = require('../../util');
import ShareDBError = require('../../error');
import type Connection = require('../connection');
import type Presence = require('./presence');
import type {PresenceSubmitRequest} from '../../message-actions';
import type {Callback, LocalPresenceEventMap, TypedEmitter} from '../../sharedb';

export = LocalPresence;

class LocalPresence<T = any> {
  presence: Presence<T>;
  presenceId: string;
  connection: Connection;
  presenceVersion: number;
  value: T | null;
  _pendingMessages: LocalPresence.PendingMessage[];
  _callbacksByPresenceVersion: Record<number, Callback | undefined>;

  constructor(presence: Presence<T>, presenceId: string) {
    emitter.EventEmitter.call(this);

    if (!presenceId || typeof presenceId !== 'string') {
      throw new Error('LocalPresence presenceId must be a string');
    }

    this.presence = presence;
    this.presenceId = presenceId;
    this.connection = presence.connection;
    this.presenceVersion = 0;

    this.value = null;

    this._pendingMessages = [];
    this._callbacksByPresenceVersion = Object.create(null);
  }

  submit(value: T | null, callback?: Callback): void {
    this.value = value;
    this.send(callback);
  }

  send(callback?: Callback): void {
    // A destroyed LocalPresence can't receive acknowledgements, so answer now
    if (this.presence.localPresences[this.presenceId] !== this) {
      if (this.value === null) return this._callbackOrEmit(null, callback);
      var error = new ShareDBError(
        ShareDBError.CODES.ERR_PRESENCE_DESTROYED,
        'Cannot submit presence. LocalPresence has been destroyed'
      );
      return this._callbackOrEmit(error, callback);
    }
    var message = this._message();
    this._pendingMessages.push(message);
    this._callbacksByPresenceVersion[message.pv] = callback;
    this._sendPending();
  }

  destroy(callback?: Callback): void {
    var presence = this;
    this.submit(null, function(error) {
      if (error) return presence._callbackOrEmit(error, callback);
      // Stay registered while other messages still await an acknowledgement, so
      // that their callbacks can be found
      var isAwaitingAck = Object.keys(presence._callbacksByPresenceVersion).length > 0;
      if (!isAwaitingAck && presence.presence.localPresences[presence.presenceId] === presence) {
        delete presence.presence.localPresences[presence.presenceId];
      }
      if (callback) callback();
    });
  }

  _sendPending() {
    if (!this.connection.canSend) return;
    var presence = this;
    this._pendingMessages.forEach(function(message) {
      presence.connection.send(message);
    });

    this._pendingMessages = [];
  }

  _ack(error: ShareDBError | null, presenceVersion: number) {
    var callback = this._getCallback(presenceVersion);
    this._callbackOrEmit(error, callback);
  }

  _message(): LocalPresence.PendingMessage {
    return {
      a: ACTIONS.presence,
      ch: this.presence.channel,
      id: this.presenceId,
      p: this.value,
      pv: this.presenceVersion++
    };
  }

  _getCallback(presenceVersion: number) {
    var callback = this._callbacksByPresenceVersion[presenceVersion];
    delete this._callbacksByPresenceVersion[presenceVersion];
    return callback;
  }

  _callbackOrEmit(error: ShareDBError | null | undefined, callback: Callback | undefined) {
    if (callback) return util.nextTick(callback, error);
    if (error) this.emit('error', error);
  }
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- merging requires the class's type parameters
interface LocalPresence<T = any> extends TypedEmitter<LocalPresenceEventMap> {}

namespace LocalPresence {
  export type PendingMessage = Omit<PresenceSubmitRequest, 'v' | 't'> & {v?: number | null; t?: string | null};
}

emitter.mixin(LocalPresence);
