import emitter = require('../../emitter');
import {ACTIONS} from '../../message-actions';
import util = require('../../util');
import type ShareDBError = require('../../error');
import type Connection = require('../connection');
import type Presence = require('./presence');
import type {PresenceSubmitRequest} from '../../message-actions';
import type {Callback, LocalPresenceEventMap, PromiseIfEnabled, TypedEmitter} from '../../sharedb';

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

  submit(value: T | null, callback: Callback): void;
  submit(value: T | null): PromiseIfEnabled;
  submit(value: T | null, callback?: Callback): PromiseIfEnabled | void;
  submit(value: T | null, callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.submit(value, callback));
    this._submit(value, callback);
  }

  _submit(value: T | null, callback: Callback | undefined) {
    this.value = value;
    this._send(callback);
  }

  send(callback: Callback): void;
  send(): PromiseIfEnabled;
  send(callback?: Callback): PromiseIfEnabled | void;
  send(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.send(callback));
    this._send(callback);
  }

  _send(callback: Callback | undefined) {
    var message = this._message();
    this._pendingMessages.push(message);
    this._callbacksByPresenceVersion[message.pv] = callback;
    this._sendPending();
  }

  destroy(callback: Callback): void;
  destroy(): PromiseIfEnabled;
  destroy(callback?: Callback): PromiseIfEnabled | void;
  destroy(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.destroy(callback));
    this._destroy(callback);
  }

  _destroy(callback: Callback | undefined) {
    var presence = this;
    this.submit(null, function(error) {
      if (error) return presence._callbackOrEmit(error, callback);
      delete presence.presence.localPresences[presence.presenceId];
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
