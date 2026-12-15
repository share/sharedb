import emitter = require('../emitter');
import OpStream = require('../op-stream');
import ShareDBError = require('../error');
import util = require('../util');
import type {BasicCallback} from '../sharedb';

var ERROR_CODE = ShareDBError.CODES;

type SubscribeCallback = (err: Error | null, stream: OpStream) => void;

class PubSub {
  prefix!: string | undefined;
  nextStreamId!: number;
  streamsCount!: number;

  /** Maps channel -> id -> stream */
  streams!: {[channel: string]: {[id: string]: OpStream}};

  /** Maps channel -> true */
  subscribed!: {[channel: string]: true};

  /** Maps channel -> callbacks waiting on _subscribe */
  _subscribing!: {[channel: string]: SubscribeCallback[]};

  /** Maps channel -> true while _unsubscribe is in flight */
  _unsubscribing!: {[channel: string]: true};

  _defaultCallback!: (err?: Error | null) => void;

  constructor(options?: {prefix?: string}) {
    if (!(this instanceof PubSub)) return new PubSub(options);
    emitter.EventEmitter.call(this);

    this.prefix = options && options.prefix;
    this.nextStreamId = 1;
    this.streamsCount = 0;
    this.streams = Object.create(null);
    this.subscribed = Object.create(null);
    this._subscribing = Object.create(null);
    this._unsubscribing = Object.create(null);

    var pubsub = this;
    this._defaultCallback = function(err?: Error | null) {
      if (err) return pubsub.emit('error', err);
    };
  }

  close(callback?: BasicCallback): void {
    for (var channel in this.streams) {
      var map = this.streams[channel];
      for (var id in map) {
        map[id].destroy();
      }
    }
    if (callback) util.nextTick(callback);
  }

  protected _subscribe(channel: string, callback: BasicCallback): void {
    util.nextTick(function() {
      callback(new ShareDBError(
        ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
        '_subscribe PubSub method unimplemented'
      ));
    });
  }

  protected _unsubscribe(channel: string, callback: BasicCallback): void {
    util.nextTick(function() {
      callback(new ShareDBError(
        ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED,
        '_unsubscribe PubSub method unimplemented'
      ));
    });
  }

  protected _publish(channels: string[], data: any, callback: BasicCallback): void {
    util.nextTick(function() {
      callback(
        new ShareDBError(ERROR_CODE.ERR_DATABASE_METHOD_NOT_IMPLEMENTED, '_publish PubSub method unimplemented')
      );
    });
  }

  subscribe(channel: string, callback?: SubscribeCallback): void {
    if (!callback) callback = this._defaultCallback;
    if (this.prefix) {
      channel = this.prefix + ' ' + channel;
    }

    if (this.subscribed[channel]) {
      var stream = this._createStream(channel);
      util.nextTick(function() {
        callback(null, stream);
      });
      return;
    }
    if (this._subscribing[channel]) {
      this._subscribing[channel].push(callback);
      return;
    }
    this._subscribing[channel] = [callback];
    if (this._unsubscribing[channel]) return;
    this._startSubscribe(channel);
  }

  _startSubscribe(channel: string) {
    var pubsub = this;
    var callbacks = this._subscribing[channel];
    this._subscribe(channel, function(err) {
      delete pubsub._subscribing[channel];
      if (err) return util.callEach(callbacks, err);
      pubsub.subscribed[channel] = true;
      var streams = callbacks.map(function() {
        return pubsub._createStream(channel);
      });
      callbacks.forEach(function(callback, i) {
        callback(null, streams[i]);
      });
    });
  }

  publish(channels: string[], data: {[k: string]: any}, callback?: BasicCallback): void {
    if (!callback) callback = this._defaultCallback;
    if (this.prefix) {
      for (var i = 0; i < channels.length; i++) {
        channels[i] = this.prefix + ' ' + channels[i];
      }
    }
    this._publish(channels, data, callback);
  }

  protected _emit(channel: string, data: {[k: string]: any}): void {
    var channelStreams = this.streams[channel];
    if (channelStreams) {
      for (var id in channelStreams) {
        channelStreams[id].pushData(data);
      }
    }
  }

  _createStream(channel: string) {
    var stream = new (OpStream as unknown as new () => OpStream)();
    var pubsub = this;
    stream.once('close', function() {
      pubsub._removeStream(channel, stream);
    });

    this.streamsCount++;
    var map = this.streams[channel] || (this.streams[channel] = Object.create(null));
    stream.id = this.nextStreamId++;
    map[stream.id] = stream;

    return stream;
  }

  _removeStream(channel: string, stream: OpStream) {
    var map = this.streams[channel];
    if (!map) return;

    this.streamsCount--;
    delete map[stream.id!];

    // Cleanup if this was the last subscribed stream for the channel
    if (util.hasKeys(map)) return;
    delete this.streams[channel];
    // Synchronously clear subscribed state. We won't actually be unsubscribed
    // until some unknown time in the future. If subscribe is called in this
    // period, it waits for the unsubscribe to complete before calling
    // _subscribe, since an adapter may drop a subscription made while an
    // unsubscribe from the same channel is still pending
    delete this.subscribed[channel];

    var pubsub = this;
    this._unsubscribing[channel] = true;
    this._unsubscribe(channel, function(err) {
      delete pubsub._unsubscribing[channel];
      if (pubsub._subscribing[channel]) pubsub._startSubscribe(channel);
      pubsub._defaultCallback(err);
    });
  }
}

export = PubSub;
interface PubSub extends emitter.EventEmitter {}

emitter.mixin(PubSub);
