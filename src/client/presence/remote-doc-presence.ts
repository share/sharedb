import RemotePresence = require('./remote-presence');
import ot = require('../../ot');
import type Doc = require('../doc');
import type DocPresence = require('./doc-presence');
import type DocPresenceEmitter = require('./doc-presence-emitter');
import type {AnyOp} from '../../ot';
import type {Callback, DocEventMap, PresenceMessage} from '../../sharedb';

type DocPresenceMessage = PresenceMessage & {v: number};

interface CachedOp {
  op: AnyOp | null;
  isOwnOp: boolean | undefined;
}

export = RemoteDocPresence;

class RemoteDocPresence extends RemotePresence {
  declare presence: DocPresence;
  collection: string;
  id: string;
  src: string | null;
  presenceVersion: number | null;
  _doc: Doc;
  _emitter: DocPresenceEmitter;
  _pending: DocPresenceMessage | null;
  _opCache: CachedOp[] | null;
  _pendingSetPending: boolean;
  _opHandler: DocEventMap<any>['op'];
  _createDelHandler: () => void;
  _loadHandler: () => void;

  constructor(presence: DocPresence, presenceId: string) {
    super(presence, presenceId);

    this.collection = this.presence.collection;
    this.id = this.presence.id;
    this.src = null;
    this.presenceVersion = null;

    this._doc = this.connection.get(this.collection, this.id);
    this._emitter = this.connection._docPresenceEmitter;
    this._pending = null;
    this._opCache = null;
    this._pendingSetPending = false;

    this._opHandler = this._handleOp.bind(this);
    this._createDelHandler = this._handleCreateDel.bind(this);
    this._loadHandler = this._handleLoad.bind(this);
    this._registerWithDoc();
  }

  receiveUpdate(message: DocPresenceMessage) {
    if (this._pending && message.pv < this._pending.pv) return;
    this.src = message.src;
    this._pending = message;
    this._setPendingPresence();
  }

  destroy(callback?: Callback) {
    this._emitter.removeEventListener(this._doc, 'op', this._opHandler);
    this._emitter.removeEventListener(this._doc, 'create', this._createDelHandler);
    this._emitter.removeEventListener(this._doc, 'del', this._createDelHandler);
    this._emitter.removeEventListener(this._doc, 'load', this._loadHandler);

    RemotePresence.prototype.destroy.call(this, callback);
  }

  _registerWithDoc() {
    this._emitter.addEventListener(this._doc, 'op', this._opHandler);
    this._emitter.addEventListener(this._doc, 'create', this._createDelHandler);
    this._emitter.addEventListener(this._doc, 'del', this._createDelHandler);
    this._emitter.addEventListener(this._doc, 'load', this._loadHandler);
  }

  _setPendingPresence() {
    if (this._pendingSetPending) return;
    this._pendingSetPending = true;
    var presence = this;
    this._doc.whenNothingPending(function() {
      presence._pendingSetPending = false;
      if (!presence._pending) return;
      if (presence._pending.pv < presence.presenceVersion!) return presence._pending = null;

      if (presence._pending.v > presence._doc.version!) {
        return presence._doc.fetch();
      }

      if (!presence._catchUpStalePresence()) return;

      presence.value = presence._pending.p;
      presence.presenceVersion = presence._pending.pv;
      presence._pending = null;
      presence.presence._updateRemotePresence(presence);
    });
  }

  _handleOp(op: any, source: any, connectionId: string | undefined) {
    var isOwnOp = connectionId === this.src;
    this._transformAgainstOp(op, isOwnOp);
    this._cacheOp(op, isOwnOp);
    this._setPendingPresence();
  }

  _handleCreateDel() {
    this._cacheOp(null);
    this._setPendingPresence();
  }

  _handleLoad() {
    this.value = null;
    this._pending = null;
    this._opCache = null;
    this.presence._updateRemotePresence(this);
  }

  _transformAgainstOp(op: any, isOwnOp: boolean) {
    if (!this.value) return;

    try {
      this.value = this._doc.type!.transformPresence!(this.value, op, isOwnOp);
    } catch (error: any) {
      return this.presence.emit('error', error);
    }
    this.presence._updateRemotePresence(this);
  }

  _catchUpStalePresence() {
    if (this._pending!.v >= this._doc.version!) return true;

    // A leave is still a leave after any op, and nobody resends one, so
    // there's nothing to catch up
    if (this._pending!.p === null) {
      this._stopCachingOps();
      return true;
    }

    if (!this._opCache) {
      this._startCachingOps();
      this._doc.fetch();
      this.presence._requestRemotePresence();
      return false;
    }

    while (this._opCache[this._pending!.v]) {
      var item = this._opCache[this._pending!.v];
      var op = item.op;
      var isOwnOp = item.isOwnOp;
      // We use a null op to signify a create or a delete operation. In both
      // cases we just want to reset the presence (which doesn't make sense
      // in a new document), so just set the presence to null.
      if (op === null) {
        this._pending!.p = null;
        this._pending!.v++;
      } else {
        var error = ot.transformPresence(this._pending!, op, isOwnOp);
        if (error) {
          this._pending = null;
          this._stopCachingOps();
          this.presence.emit('error', error);
          return false;
        }
      }
    }

    var hasCaughtUp = this._pending!.v >= this._doc.version!;
    if (hasCaughtUp) {
      this._stopCachingOps();
    }

    return hasCaughtUp;
  }

  _startCachingOps() {
    this._opCache = [];
  }

  _stopCachingOps() {
    this._opCache = null;
  }

  _cacheOp(op: any, isOwnOp?: boolean) {
    if (this._opCache) {
      op = op ? {op: op} : null;
      // Subtract 1 from the current doc version, because an op with v3
      // should be read as the op that takes a doc from v3 -> v4
      this._opCache[this._doc.version! - 1] = {op: op, isOwnOp: isOwnOp};
    }
  }
}
