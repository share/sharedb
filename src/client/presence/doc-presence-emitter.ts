import util = require('../../util');
import {EventEmitter} from 'events';
import type Doc = require('../doc');
import type {DocEventMap} from '../../sharedb';

var EVENTS = [
  'create',
  'del',
  'destroy',
  'load',
  'op'
] as const;

type ForwardedEvent = typeof EVENTS[number];
type Forwarder = (...args: any[]) => boolean;
type DocEmitter = EventEmitter & {_eventsCount: number};

export = DocPresenceEmitter;

class DocPresenceEmitter {
  _docs: Record<string, Record<string, Doc>>;
  _forwarders: Record<string, Record<string, Record<ForwardedEvent, Forwarder>>>;
  _emitters: Record<string, Record<string, DocEmitter>>;

  constructor() {
    this._docs = Object.create(null);
    this._forwarders = Object.create(null);
    this._emitters = Object.create(null);
  }

  addEventListener<E extends ForwardedEvent>(doc: Doc, event: E, listener: DocEventMap<any>[E]) {
    this._registerDoc(doc);
    var emitter: DocEmitter = util.dig(this._emitters, doc.collection, doc.id);
    emitter.on(event, listener);
  }

  removeEventListener<E extends ForwardedEvent>(doc: Doc, event: E, listener: DocEventMap<any>[E]) {
    var emitter: DocEmitter | undefined = util.dig(this._emitters, doc.collection, doc.id);
    if (!emitter) return;
    emitter.off(event, listener);
    // We'll always have at least one, because of the destroy listener
    if (emitter._eventsCount === 1) this._unregisterDoc(doc);
  }

  _registerDoc(doc: Doc) {
    var alreadyRegistered = true;
    util.digOrCreate(this._docs, doc.collection, doc.id, function() {
      alreadyRegistered = false;
      return doc;
    });

    if (alreadyRegistered) return;

    var emitter: DocEmitter = util.digOrCreate(this._emitters, doc.collection, doc.id, function() {
      var e = new EventEmitter();
      // Set a high limit to avoid unnecessary warnings, but still
      // retain some degree of memory leak detection
      e.setMaxListeners(1000);
      return e;
    });

    var self = this;
    EVENTS.forEach(function(event) {
      var forwarder: Forwarder = util.digOrCreate(self._forwarders, doc.collection, doc.id, event, function() {
        return emitter.emit.bind(emitter, event);
      });

      doc.on(event, forwarder);
    });

    this.addEventListener(doc, 'destroy', this._unregisterDoc.bind(this, doc));
  }

  _unregisterDoc(doc: Doc) {
    var forwarders: Record<ForwardedEvent, Forwarder> = util.dig(this._forwarders, doc.collection, doc.id);
    for (var event in forwarders) {
      doc.off(event as ForwardedEvent, forwarders[event as ForwardedEvent]);
    }

    var emitter: DocEmitter = util.dig(this._emitters, doc.collection, doc.id);
    emitter.removeAllListeners();

    util.digAndRemove(this._forwarders, doc.collection, doc.id);
    util.digAndRemove(this._emitters, doc.collection, doc.id);
    util.digAndRemove(this._docs, doc.collection, doc.id);
  }
}
