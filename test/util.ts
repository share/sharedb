import sinon = require('sinon');
import {expect} from 'chai';

export function sortById(docs) {
  return docs.slice().sort(function(a, b) {
    if (a.id > b.id) return 1;
    if (b.id > a.id) return -1;
    return 0;
  });
}

export function pluck(docs, key) {
  var values: any[] = [];
  for (var i = 0; i < docs.length; i++) {
    values.push(docs[i][key]);
  }
  return values;
}

/**
 * @param {Parameters<typeof sinon.useFakeTimers>[0]} config
 * @see {@link sinon.useFakeTimers}
 * @see {@link https://github.com/sinonjs/fake-timers#clocksettickmodemode}
 */
export function useFakeTimers(config?) {
  if (config == null) {
    config = {};
  } else if (typeof config !== 'object') {
    // Number or Date
    config = {now: config};
  }
  if (config.toFake == null) {
    config.toFake = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'];
  }
  var clock = sinon.useFakeTimers(config);
  return clock;
}

// Wrap a done function to call back only after a specified number of calls.
// For example, `var callbackAfter = callAfter(1, callback)` means that if
// `callbackAfter` is called once, it won't call back. If it is called twice
// or more, it won't call back for the first time, but it will call back for
// each following time. Calls back immediately if called with an error.
//
// Return argument is a function with the property `called`. This property
// starts at zero and increments for each call.
export function callAfter(calls, callback) {
  if (typeof calls !== 'number') {
    throw new Error('Required `calls` argument must be a number');
  }
  if (typeof callback !== 'function') {
    throw new Error('Required `callback` argument must be a function');
  }
  function callbackAfter(err?) {
    callbackAfter.called++;
    if (err) return callback(err);
    if (callbackAfter.called <= calls) return;
    callback();
  }
  callbackAfter.called = 0;
  return callbackAfter;
}

export function errorHandler(callback) {
  return function(error) {
    if (error) callback(error);
  };
}

export function closeConnection(connection, callback) {
  connection.agent.stream.once('end', callback);
  connection.close();
}

/**
 * Close a connection, and check that it didn't broadcast a leave. Presence submitted afterwards by
 * another client shows that a leave would have arrived by then.
 */
export function expectNoLeaveOnClose(backend, connection, otherLocalPresence, callback) {
  var receivedIds: string[] = [];
  backend.use(backend.MIDDLEWARE_ACTIONS.receivePresence, function(context, next) {
    receivedIds.push(context.presence.id);
    next();
  });
  closeConnection(connection, function() {
    otherLocalPresence.submit({index: 1}, function(error) {
      if (error) return callback(error);
      expect(receivedIds).to.eql([otherLocalPresence.presenceId]);
      callback();
    });
  });
}

/** Wrap an async step to check how many pub/sub streams it opens, or closes if `change` is negative */
export function changesStreamsCount(backend, change, step) {
  return function(next) {
    var streamsCount = backend.pubsub.streamsCount;
    step(function(error) {
      if (error) return next(error);
      expect(backend.pubsub.streamsCount - streamsCount).to.equal(change);
      next();
    });
  };
}
