import emitter = require('../../emitter');
import LocalPresence = require('./local-presence');
import RemotePresence = require('./remote-presence');
import util = require('../../util');
import async = require('async');
import hat = require('hat');
import {ACTIONS} from '../../message-actions';
import type ShareDBError = require('../../error');
import type Connection = require('../connection');
import type {RemotePresenceRequest} from '../../message-actions';
import type {Callback, PresenceEventMap, PresenceMessage, PromiseIfEnabled, TypedEmitter} from '../../sharedb';

export = Presence;

class Presence<T = any> {
  connection: Connection;
  channel: string;
  wantSubscribe: boolean;
  subscribed: boolean;
  remotePresences: Record<string, T>;
  localPresences: Record<string, LocalPresence<T>>;
  _remotePresenceInstances: Record<string, RemotePresence>;
  _subscriptionCallbacksBySeq: Record<string, Callback | undefined>;
  _wantsDestroy: boolean;

  constructor(connection: Connection, channel: string) {
    emitter.EventEmitter.call(this);

    if (!channel || typeof channel !== 'string') {
      throw new Error('Presence channel must be provided');
    }

    this.connection = connection;
    this.channel = channel;

    this.wantSubscribe = false;
    this.subscribed = false;
    this.remotePresences = Object.create(null);
    this.localPresences = Object.create(null);

    this._remotePresenceInstances = Object.create(null);
    this._subscriptionCallbacksBySeq = Object.create(null);
    this._wantsDestroy = false;
  }

  subscribe(callback: Callback): void;
  subscribe(): PromiseIfEnabled;
  subscribe(callback?: Callback): PromiseIfEnabled | void;
  subscribe(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.subscribe(callback));
    this._sendSubscriptionAction(true, callback);
  }

  unsubscribe(callback: Callback): void;
  unsubscribe(): PromiseIfEnabled;
  unsubscribe(callback?: Callback): PromiseIfEnabled | void;
  unsubscribe(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.unsubscribe(callback));
    this._sendSubscriptionAction(false, callback);
  }

  create(id?: string): LocalPresence<T> {
    if (this._wantsDestroy) {
      throw new Error('Presence is being destroyed');
    }
    id = id || hat() as string;
    var localPresence = this._createLocalPresence(id);
    this.localPresences[id] = localPresence;
    return localPresence;
  }

  destroy(callback: Callback): void;
  destroy(): PromiseIfEnabled;
  destroy(callback?: Callback): PromiseIfEnabled | void;
  destroy(callback?: Callback) {
    if (util.shouldReturnPromise(callback)) return util.toPromise((callback) => this.destroy(callback));
    this._wantsDestroy = true;
    var presence = this;
    // Store these at the time of destruction: any LocalPresence on this
    // instance at this time will be destroyed, but if the destroy is
    // cancelled, any future LocalPresence objects will be kept.
    // See: https://github.com/share/sharedb/pull/579
    var localIds = Object.keys(presence.localPresences);
    this.unsubscribe(function(error) {
      if (error) return presence._callbackOrEmit(error, callback);
      var remoteIds = Object.keys(presence._remotePresenceInstances);
      async.parallel(
        [
          function(next) {
            async.each(localIds, function(presenceId, next) {
              var localPresence = presence.localPresences[presenceId];
              if (!localPresence) return next();
              localPresence.destroy(next);
            }, next);
          },
          function(next) {
            // We don't bother stashing the RemotePresence instances because
            // they're not really bound to our local state: if we want to
            // destroy, we destroy them all, but if we cancel the destroy,
            // we'll want to keep them all
            if (!presence._wantsDestroy) return next();
            async.each(remoteIds, function(presenceId, next) {
              presence._remotePresenceInstances[presenceId].destroy(next);
            }, next);
          }
        ],
        function(error?: ShareDBError | null) {
          if (presence._wantsDestroy) delete presence.connection._presences[presence.channel];
          presence._callbackOrEmit(error, callback);
        }
      );
    });
  }

  _sendSubscriptionAction(wantSubscribe: boolean, callback: Callback | undefined) {
    wantSubscribe = !!wantSubscribe;
    if (wantSubscribe === this.wantSubscribe) {
      if (!callback) return;
      if (wantSubscribe === this.subscribed) return util.nextTick(callback);
      if (Object.keys(this._subscriptionCallbacksBySeq).length) {
        return this._combineSubscribeCallbackWithLastAdded(callback);
      }
    }
    this.wantSubscribe = wantSubscribe;
    var action = this.wantSubscribe ? ACTIONS.presenceSubscribe : ACTIONS.presenceUnsubscribe;
    var seq = this.connection._presenceSeq++;
    this._subscriptionCallbacksBySeq[seq] = callback;
    if (this.connection.canSend) {
      this.connection._sendPresenceAction(action, seq, this);
    }
  }

  _requestRemotePresence() {
    this.connection._requestRemotePresence(this.channel);
  }

  _handleSubscribe(error: ShareDBError | null, seq: number) {
    if (this.wantSubscribe) this.subscribed = true;
    var callback = this._subscriptionCallback(seq);
    this._callbackOrEmit(error, callback);
  }

  _handleUnsubscribe(error: ShareDBError | null, seq: number) {
    this.subscribed = false;
    var callback = this._subscriptionCallback(seq);
    this._callbackOrEmit(error, callback);
  }

  _receiveUpdate(error: ShareDBError | null, message: PresenceMessage) {
    var isErrorForOwnRequest = !!error && message.pv != null;
    var isFromThisConnection = message.src === this.connection.id;
    var localPresence: LocalPresence<T> | undefined = util.dig(this.localPresences, message.id);
    if (localPresence && (isErrorForOwnRequest || isFromThisConnection)) return localPresence._ack(error, message.pv);

    if (error) return this.emit('error', error);
    if (localPresence) return;
    var presence = this;
    var remotePresence: RemotePresence = util.digOrCreate(this._remotePresenceInstances, message.id, function() {
      return presence._createRemotePresence(message.id);
    });

    remotePresence.receiveUpdate(message);
  }

  _updateRemotePresence(remotePresence: RemotePresence) {
    this.remotePresences[remotePresence.presenceId] = remotePresence.value;
    if (remotePresence.value === null) this._removeRemotePresence(remotePresence.presenceId);
    this.emit('receive', remotePresence.presenceId, remotePresence.value);
  }

  _broadcastAllLocalPresence(error: ShareDBError | null, request?: RemotePresenceRequest): void;
  _broadcastAllLocalPresence(error: ShareDBError | null) {
    if (error) return this.emit('error', error);
    for (var id in this.localPresences) {
      var localPresence = this.localPresences[id];
      if (localPresence.value !== null) localPresence._send(undefined);
    }
  }

  _removeRemotePresence(id: string) {
    this._remotePresenceInstances[id].destroy();
    delete this._remotePresenceInstances[id];
    delete this.remotePresences[id];
  }

  _onConnectionStateChanged() {
    if (!this.connection.canSend) {
      this.subscribed = false;
      return;
    }
    this._resubscribe();
    for (var id in this.localPresences) {
      this.localPresences[id]._sendPending();
    }
  }

  _resubscribe() {
    var callbacks: Array<Callback | undefined> = [];
    for (var seq in this._subscriptionCallbacksBySeq) {
      var callback = this._subscriptionCallback(seq);
      callbacks.push(callback);
    }

    if (!this.wantSubscribe) return this._callEachOrEmit(callbacks);

    var presence = this;
    this.subscribe(function(error) {
      presence._callEachOrEmit(callbacks, error);
    });
  }

  _subscriptionCallback(seq: number | string) {
    var callback = this._subscriptionCallbacksBySeq[seq];
    delete this._subscriptionCallbacksBySeq[seq];
    return callback;
  }

  _callbackOrEmit(error: ShareDBError | null | undefined, callback: Callback | undefined) {
    if (callback) return util.nextTick(callback, error);
    if (error) this.emit('error', error);
  }

  _createLocalPresence(id: string): LocalPresence<T> {
    return new LocalPresence(this, id);
  }

  _createRemotePresence(id: string): RemotePresence {
    return new RemotePresence(this, id);
  }

  _callEachOrEmit(callbacks: Array<Callback | undefined>, error?: ShareDBError | null) {
    var called = util.callEach(callbacks, error);
    if (!called && error) this.emit('error', error);
  }

  _combineSubscribeCallbackWithLastAdded(callback: Callback) {
    var seqs = Object.keys(this._subscriptionCallbacksBySeq);
    var lastSeq = seqs[seqs.length - 1];
    var originalCallback = this._subscriptionCallbacksBySeq[lastSeq];
    if (!originalCallback) return this._subscriptionCallbacksBySeq[lastSeq] = callback;
    this._subscriptionCallbacksBySeq[lastSeq] = function(error?: ShareDBError | null) {
      originalCallback!(error);
      callback(error);
    };
  }
}

interface Presence<T = any> extends TypedEmitter<PresenceEventMap<T>> {}

emitter.mixin(Presence);
