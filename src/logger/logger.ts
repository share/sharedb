import type {LoggerFunction, LoggerOverrides} from '../sharedb';

var SUPPORTED_METHODS = [
  'info',
  'warn',
  'error'
] as const;

class Logger {
  declare info: LoggerFunction;
  declare warn: LoggerFunction;
  declare error: LoggerFunction;

  constructor() {
    var defaultMethods: LoggerOverrides = Object.create(null);
    SUPPORTED_METHODS.forEach(function(method) {
      // Deal with Chrome issue: https://bugs.chromium.org/p/chromium/issues/detail?id=179628
      defaultMethods[method] = console[method].bind(console);
    });
    this.setMethods(defaultMethods);
  }

  setMethods(overrides: LoggerOverrides): void {
    overrides = overrides || {};
    var logger = this;

    SUPPORTED_METHODS.forEach(function(method) {
      if (typeof overrides[method] === 'function') {
        logger[method] = overrides[method]!;
      }
    });
  }
}

export = Logger;
