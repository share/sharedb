import type Connection = require('./client/connection');
import type Doc = require('./client/doc');
import type Query = require('./client/query');
import type Presence = require('./client/presence/presence');
import type LocalPresence = require('./client/presence/local-presence');
import type Logger = require('./logger/logger');
import type ShareDBError = require('./error');
import type {ACTIONS} from './message-actions';

export type {Connection, Doc, Query, Presence, LocalPresence, Logger, ShareDBError as Error};

export type JSONValue = string | number | boolean | null | JSONObject | JSONArray;
export interface JSONObject {
  [name: string]: JSONValue;
}
export interface JSONArray extends Array<JSONValue> {}

export type IDString = string;
export type VersionNumber = number;
export type CollectionName = string;
export type DocumentID = string;
export type RequestQuery = any;
export type BulkRequestData = IDString[] | Record<IDString, any>;

export type Path = ReadonlyArray<string | number>;
export interface Snapshot<T = any> {
  id: IDString;
  v: VersionNumber;
  type: string | null;
  data?: T;
  m: SnapshotMeta | null;
}
export type IngestibleSnapshot<T = any> = Pick<Snapshot<T>, 'v' | 'type' | 'data'>;

export interface SnapshotMeta {
  ctime: number;
  mtime: number;
  [key: string]: any;
}

export interface AddNumOp {
  p: Path;
  na: number;
}

export interface ListInsertOp {
  p: Path;
  li: any;
}
export interface ListDeleteOp {
  p: Path;
  ld: any;
}
export interface ListReplaceOp {
  p: Path;
  li: any;
  ld: any;
}
export interface ListMoveOp {
  p: Path;
  lm: any;
}

export interface ObjectInsertOp {
  p: Path;
  oi: any;
}
export interface ObjectDeleteOp {
  p: Path;
  od: any;
}
export interface ObjectReplaceOp {
  p: Path;
  oi: any;
  od: any;
}

export interface StringInsertOp {
  p: Path;
  si: string;
}
export interface StringDeleteOp {
  p: Path;
  sd: string;
}

export interface SubtypeOp {
  p: Path;
  t: string;
  o: any;
}

export type Op =
  | AddNumOp
  | ListInsertOp
  | ListDeleteOp
  | ListReplaceOp
  | ListMoveOp
  | ObjectInsertOp
  | ObjectDeleteOp
  | ObjectReplaceOp
  | StringInsertOp
  | StringDeleteOp
  | SubtypeOp;

export interface RawOp {
  src: string;
  seq: number;
  v: VersionNumber;
  m: any;
  c: CollectionName;
  d: DocumentID;
}

export type CreateOp = Partial<RawOp> & {create: {type: string; data: any}};
export type DeleteOp = Partial<RawOp> & {del: boolean};
export type EditOp = Partial<RawOp> & {op: any};

export type OTType = 'ot-text' | 'ot-json0' | 'ot-json1' | 'ot-text-tp2' | 'rich-text';

export interface Type {
  name?: string;
  uri?: string;
  create(initialData?: any): any;
  apply(snapshot: any, op: any): any;
  transform(op1: any, op2: any, side: 'left' | 'right'): any;
  compose?(op1: any, op2: any): any;
  invert?(op: any): any;
  normalize?(op: any): any;
  transformCursor?(cursor: any, op: any, isOwnOp: boolean): any;
  transformPresence?(presence: any, op: any, isOwnOp: boolean): any;
  serialize?(snapshot: any): any;
  deserialize?(data: any): any;
  [key: string]: any;
}
export interface Types {
  defaultType: Type;
  register: (type: Type) => void;
  map: {[key: string]: Type};
}

export type LoggerFunction = typeof console.log;
export interface LoggerOverrides {
  info?: LoggerFunction;
  warn?: LoggerFunction;
  error?: LoggerFunction;
}

export interface ShareDBSourceOptions {
  source?: any;
}
export interface BackendFetchOptions {
  snapshotOptions?: Record<string, unknown>;
}
export interface BackendSubmitOptions {
  [key: string]: unknown;
}

/** Augmented by importing `sharedb/lib/promises` */
export interface OptIns {}
type IfPromisesEnabled<Enabled, Disabled> = OptIns extends {promises: true} ? Enabled : Disabled;
export type PromiseIfEnabled<T = void> = IfPromisesEnabled<Promise<T>, void>;
export type RequiresPromises<T> = IfPromisesEnabled<T, never>;

export type Callback = (err?: ShareDBError | null) => any;
export type BasicCallback = (err?: globalThis.Error | null) => void;

export interface ErrorObject {
  code?: string | number;
  message: string;
}
export type Rejection = string | ErrorObject;

export type DocEvent = keyof DocEventMap<any>;

export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'stopped' | 'closed';
export type ConnectionStateEventMap = {
  [state in ConnectionState]: (reason: any) => void;
};
export interface ConnectionReceiveRequest {
  data: any;
}
export type ConnectionEventMap = ConnectionStateEventMap & {
  'connection error': (error: any) => void;
  'doc': (doc: Doc) => void;
  'error': (error: ShareDBError) => void;
  'pong': () => void;
  'receive': (request: ConnectionReceiveRequest) => void;
  'send': (message: any) => void;
  'state': (newState: ConnectionState, reason: any) => void;
};

export interface DocEventMap<T> {
  'load': () => void;
  'no write pending': () => void;
  'nothing pending': () => void;
  'create': (source: any) => void;
  'op': (op: any, source: any, clientId: string | undefined) => void;
  'op batch': (op: any, source: any) => void;
  'before op': (op: any, source: any, clientId: string | undefined) => void;
  'before op batch': (op: any, source: any) => void;
  'del': (data: T, source: any) => void;
  'error': (error: ShareDBError) => void;
  'destroy': () => void;
}

export type QueryEvent = keyof QueryEventMap<any>;
export interface QueryEventMap<T> {
  'ready': () => void;
  'error': (error: ShareDBError) => void;
  'insert': (inserted: Array<Doc<T>>, index: number) => void;
  'remove': (removed: Array<Doc<T>>, index: number) => void;
  'move': (moved: Array<Doc<T>>, from: number, to: number) => void;
  'changed': (docs: Array<Doc<T>>) => void;
  'extra': (extra: any) => void;
}

export type ReceivePresenceListener<T> = (id: string, value: T | null) => void;
export interface PresenceEventMap<T> {
  'receive': ReceivePresenceListener<T>;
  'error': (error: ShareDBError) => void;
}

export interface LocalPresenceEventMap {
  'error': (error: ShareDBError) => void;
}

export type RequestActions = typeof ACTIONS;
export type RequestAction = RequestActions[keyof RequestActions];

export interface ClientRequest {
  a: RequestAction;
  [propertyName: string]: any;
}

export interface AnyDataObject {
  [key: string]: any;
}

export interface ServerResponseSuccess {
  a?: RequestAction;
  c?: CollectionName;
  d?: DocumentID;
  extra?: any;
  v?: VersionNumber;
  id?: any;
  protocol?: number;
  protocolMinor?: number;
  type?: string;
  data?: AnyDataObject | AnyDataObject[];
}

export interface ServerResponseError extends ServerResponseSuccess {
  error: ErrorObject;
  b?: BulkRequestData;
  o?: AnyDataObject;
  q?: RequestQuery;
  r?: Array<[IDString, VersionNumber]>;
}

export interface Socket {
  readyState: number;

  close(reason?: number | string): void;
  send(data: any): void;

  onmessage: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onopen: ((event: any) => void) | null;
}

export interface PresenceMessage {
  a: 'p';
  ch: string;
  src: string;
  id: string;
  p: any;
  pv: number;
  c?: string;
  d?: string;
  v?: number;
  t?: string;
}

export interface ProjectionFields {
  [propertyName: string]: true;
}

export type DBQueryMethod = (
  collection: string,
  query: any,
  fields: Readonly<ProjectionFields> | undefined,
  options: any,
  callback: DBQueryCallback
) => void;
export type DBQueryCallback = (err: globalThis.Error | null, snapshots: Snapshot[], extra?: any) => void;

export interface MilestoneDBEventMap {
  'error': (error: globalThis.Error) => void;
  'save': (collection: string, snapshot: Snapshot) => void;
}

export interface ReadonlyProjection {
  readonly target: string;
  readonly fields: Readonly<ProjectionFields>;
}

// Typed Emitter from https://github.com/binier/tiny-typed-emitter/
// MIT License, Copyright (c) 2020 Zurab Benashvili (binier) <zura.bena@gmail.com>
export interface TypedEmitter<L extends ListenerSignature<L>> {
  addListener<U extends keyof L>(event: U, listener: L[U]): this;
  prependListener<U extends keyof L>(event: U, listener: L[U]): this;
  prependOnceListener<U extends keyof L>(event: U, listener: L[U]): this;
  removeListener<U extends keyof L>(event: U, listener: L[U]): this;
  removeAllListeners(event?: keyof L): this;
  once<U extends keyof L>(event: U, listener: L[U]): this;
  on<U extends keyof L>(event: U, listener: L[U]): this;
  off<U extends keyof L>(event: U, listener: L[U]): this;
  emit<U extends keyof L>(event: U, ...args: Parameters<L[U]>): boolean;
  eventNames(): Array<keyof L>;
  listenerCount(type: keyof L): number;
  listeners<U extends keyof L>(type: U): Array<L[U]>;
  rawListeners<U extends keyof L>(type: U): Array<L[U]>;
  getMaxListeners(): number;
  setMaxListeners(n: number): this;
}

export type ListenerSignature<L> = {
  [E in keyof L]: (...args: any[]) => any;
};
