import nextTickImpl = require('./next-tick');
import type {Rejection, Snapshot, Type} from './sharedb';

export type RejectionCallback = (err?: Rejection | null) => void;
export type ResultCallback<R> = (err?: Rejection | null, result?: R) => void;
export type SnapshotMap = {[id: string]: (Snapshot & {error?: undefined}) | {error: string | Error}};

export let nextTick: <A extends unknown[]>(callback: (...args: A) => void, ...args: A) => void;
export let inherits: (constructor: Function, superConstructor: Function) => void;
export {doNothing};
function doNothing() {}

export function hasKeys(object: object): boolean {
  for (var key in object) return true;
  return false;
}

export const hasOwn: (obj: object, prop: PropertyKey) => boolean = (Object as any).hasOwn || function(obj, prop) {
  return Object.prototype.hasOwnProperty.call(obj, prop);
};

export function hasMethods<T extends object, K extends keyof T>(
  object: T,
  names: ReadonlyArray<K>
): object is T & Required<Pick<T, K>> {
  return names.every(function(name) {
    return typeof object[name] === 'function';
  });
}

// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/isInteger#Polyfill
export const isInteger = Number.isInteger || function(value) {
  return typeof value === 'number' &&
    isFinite(value) &&
    Math.floor(value) === value;
};

export function isValidVersion(version: number | null): boolean {
  if (version === null) return true;
  return exports.isInteger(version) && version >= 0;
}

export function isValidTimestamp(timestamp: number | null): boolean {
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

export function supportsPresence(type: Type | null | undefined): type is PresenceType;
export function supportsPresence(type: Type | null | undefined) {
  return type && typeof type.transformPresence === 'function';
}

export interface PresenceType extends Type {
  transformPresence(presence: any, op: any, isOwnOp: boolean): any;
}

export function callEach<E>(
  callbacks: Array<((error: E, ...results: never[]) => void) | null | undefined>,
  error?: E
): boolean {
  var called = false;
  callbacks.forEach(function(callback) {
    if (callback) {
      callback(error as E);
      called = true;
    }
  });
  return called;
}

export function callbackOrEmit<E>(
  emitter: {emit(event: 'error', error: E): unknown},
  error: E,
  callback?: (error: E) => void
): void {
  if (callback) return callback(error);
  if (error) emitter.emit('error', error);
}

var promisesEnabled = false;

export function setPromisesEnabled(enabled: boolean): void {
  promisesEnabled = enabled;
}

export function shouldReturnPromise(callback: unknown): boolean {
  return promisesEnabled && !callback;
}

export function toPromise<R = void>(run: (callback: (error?: any, result?: any) => void) => void): Promise<R> {
  return new Promise(function(resolve, reject) {
    run(function(error, result) {
      if (error) return reject(error);
      resolve(result);
    });
  });
}

export function truthy(arg: unknown): boolean {
  return !!arg;
}

if (typeof process !== 'undefined' && typeof process.nextTick === 'function') {
  nextTick = process.nextTick;
} else if (typeof MessageChannel !== 'undefined') {
  nextTick = nextTickImpl.messageChannel;
} else {
  nextTick = nextTickImpl.setTimeout;
}

export function clone<T>(obj: T): T;
export function clone(obj: unknown) {
  return (obj === undefined) ? undefined : JSON.parse(JSON.stringify(obj));
}

export function shallowCopy<T extends object>(object: T): T {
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

export function isDangerousProperty(propName: string): boolean {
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
