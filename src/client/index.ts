import Connection = require('./connection');
import Doc = require('./doc');
import ShareDBError = require('../error');
import Query = require('./query');
import types = require('../types');
import logger = require('../logger');
import type * as ShareDB from '../sharedb';

const client = {Connection, Doc, Error: ShareDBError, Query, types, logger};

namespace client {
  export type Connection = ShareDB.Connection;
  export type Doc<T = any> = ShareDB.Doc<T>;
  export type Query<T = any> = ShareDB.Query<T>;
  export type Error = ShareDB.Error;
  export type Presence<T = any> = ShareDB.Presence<T>;
  export type LocalPresence<T = any> = ShareDB.LocalPresence<T>;
  export type Snapshot<T = any> = ShareDB.Snapshot<T>;
  export type ShareDBSourceOptions = ShareDB.ShareDBSourceOptions;
  export type Op = ShareDB.Op;
  export type Path = ShareDB.Path;
  export type AddNumOp = ShareDB.AddNumOp;
  export type ListDeleteOp = ShareDB.ListDeleteOp;
  export type ListInsertOp = ShareDB.ListInsertOp;
  export type ListMoveOp = ShareDB.ListMoveOp;
  export type ListReplaceOp = ShareDB.ListReplaceOp;
  export type ObjectDeleteOp = ShareDB.ObjectDeleteOp;
  export type ObjectInsertOp = ShareDB.ObjectInsertOp;
  export type ObjectReplaceOp = ShareDB.ObjectReplaceOp;
  export type StringDeleteOp = ShareDB.StringDeleteOp;
  export type StringInsertOp = ShareDB.StringInsertOp;
  export type SubtypeOp = ShareDB.SubtypeOp;
}

export = client;

// Node's ESM loader finds CommonJS named exports with cjs-module-lexer, which only reads literals
0 && (module.exports = {Connection, Doc, Error: ShareDBError, Query, types, logger} satisfies typeof client);
