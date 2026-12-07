import nextTickImpl = require('./next-tick');
export let nextTick: any;
export let inherits: any;
export {doNothing};
function doNothing() {}

export function hasKeys(object) {
  for (var key in object) return true;
  return false;
}

export const hasOwn = (Object as any).hasOwn || function(obj, prop) {
  return Object.prototype.hasOwnProperty.call(obj, prop);
};

// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/isInteger#Polyfill
export const isInteger = Number.isInteger || function(value) {
  return typeof value === 'number' &&
    isFinite(value) &&
    Math.floor(value) === value;
};

export function isValidVersion(version) {
  if (version === null) return true;
  return exports.isInteger(version) && version >= 0;
}

export function isValidTimestamp(timestamp) {
  return exports.isValidVersion(timestamp);
}

export const MAX_SAFE_INTEGER = 9007199254740991;

export function dig(...args: any[]): any;
export function dig() {
  var obj = arguments[0];
  for (var i = 1; i < arguments.length; i++) {
    var key = arguments[i];
    obj = hasOwn(obj, key) ? obj[key] : (i === arguments.length - 1 ? undefined : Object.create(null));
  }
  return obj;
}

export function digOrCreate(...args: any[]): any;
export function digOrCreate() {
  var obj = arguments[0];
  var createCallback = arguments[arguments.length - 1];
  for (var i = 1; i < arguments.length - 1; i++) {
    var key = arguments[i];
    obj = hasOwn(obj, key) ? obj[key] :
      (obj[key] = i === arguments.length - 2 ? createCallback() : Object.create(null));
  }
  return obj;
}

export function digAndRemove(...args: any[]): any;
export function digAndRemove() {
  var obj = arguments[0];
  var objects = [obj];
  for (var i = 1; i < arguments.length - 1; i++) {
    var key = arguments[i];
    if (!hasOwn(obj, key)) break;
    obj = obj[key];
    objects.push(obj);
  };

  for (var i = objects.length - 1; i >= 0; i--) {
    var parent = objects[i];
    var key = arguments[i + 1];
    var child = parent[key];
    if (i === objects.length - 1 || !exports.hasKeys(child)) delete parent[key];
  }
}

export function supportsPresence(type) {
  return type && typeof type.transformPresence === 'function';
}

export function callEach(callbacks, error?) {
  var called = false;
  callbacks.forEach(function(callback) {
    if (callback) {
      callback(error);
      called = true;
    }
  });
  return called;
}

export function callbackOrEmit(emitter, error, callback?) {
  if (callback) return callback(error);
  if (error) emitter.emit('error', error);
}

export function truthy(arg) {
  return !!arg;
}

if (typeof process !== 'undefined' && typeof process.nextTick === 'function') {
  nextTick = process.nextTick;
} else if (typeof MessageChannel !== 'undefined') {
  nextTick = nextTickImpl.messageChannel;
} else {
  nextTick = nextTickImpl.setTimeout;
}

export function clone(obj) {
  return (obj === undefined) ? undefined : JSON.parse(JSON.stringify(obj));
}

export function shallowCopy(object) {
  var out: any = {};
  for (var key in object) {
    if (exports.hasOwn(object, key)) {
      out[key] = object[key];
    }
  }
  return out;
}

// A null prototype makes '__proto__' an ordinary own key, so it can be in the map
var objectProtoPropNames = Object.create(null);
Object.getOwnPropertyNames(Object.prototype).forEach(function(prop) {
  objectProtoPropNames[prop] = true;
});

export function isDangerousProperty(propName) {
  return objectProtoPropNames[propName] === true;
}

try {
  var util = require('util');
  if (typeof util.inherits !== 'function') throw new Error('Could not find util.inherits()');
  inherits = util.inherits;
} catch (e) {
  try {
    inherits = require('inherits');
  } catch (e) {
    throw new Error('If running sharedb in a browser, please install the "inherits" or "util" package');
  }
}
