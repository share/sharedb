import util = require('./util');

declare module './sharedb' {
  interface OptIns {
    promises: true;
  }
}

util.setPromisesEnabled(true);
