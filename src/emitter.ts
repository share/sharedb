import {EventEmitter} from 'events';
export {EventEmitter};
export {mixin};

function mixin(Constructor: {prototype: object}) {
  for (var key in EventEmitter.prototype) {
    (Constructor.prototype as Record<string, unknown>)[key] = EventEmitter.prototype[key as keyof EventEmitter];
  }
}
