import type {ErrorObject, PresenceMessage, SnapshotMeta} from './sharedb';

export const ACTIONS = {
  initLegacy: 'init',
  handshake: 'hs',
  queryFetch: 'qf',
  querySubscribe: 'qs',
  queryUnsubscribe: 'qu',
  queryUpdate: 'q',
  bulkFetch: 'bf',
  bulkSubscribe: 'bs',
  bulkUnsubscribe: 'bu',
  fetch: 'f',
  fixup: 'fixup',
  subscribe: 's',
  unsubscribe: 'u',
  op: 'op',
  snapshotFetch: 'nf',
  snapshotFetchByTimestamp: 'nt',
  pingPong: 'pp',
  presence: 'p',
  presenceSubscribe: 'ps',
  presenceUnsubscribe: 'pu',
  presenceRequest: 'pr'
} as const;

type Actions = typeof ACTIONS;

export interface SnapshotData {
  v: number;
  data: any;
  /** Omitted when it's the default type */
  type?: string | null;
}

export interface QueryResultData extends SnapshotData {
  d: string;
  c?: string;
}

export type BulkResultData = (SnapshotData & {error?: undefined}) | {error: ErrorObject};

export type QueryDiff<V> =
  | {type: 'insert'; index: number; values: V[]}
  | {type: 'remove'; index: number; howMany: number}
  | {type: 'move'; from: number; to: number; howMany: number};

export interface QueryRequestOptions {
  db?: string;
  [option: string]: any;
}

export interface HandshakeRequest {
  a: Actions['handshake'];
  id: string | null;
  protocol: number;
  protocolMinor: number;
}

export interface QueryRequest {
  a: Actions['queryFetch'] | Actions['querySubscribe'];
  id: number;
  c: string;
  q: any;
  o?: QueryRequestOptions;
  /** The id and version of each doc the client already has in the results */
  r?: Array<[string, number | null]>;
}

export interface QueryUnsubscribeRequest {
  a: Actions['queryUnsubscribe'];
  id: number;
}

export interface BulkRequest {
  a: Actions['bulkFetch'] | Actions['bulkSubscribe'] | Actions['bulkUnsubscribe'];
  c: string;
  /** Either ids, or a map of id to the version the client has */
  b: string[] | Record<string, number>;
}

export interface DocRequest {
  a: Actions['fetch'] | Actions['subscribe'] | Actions['unsubscribe'];
  c: string;
  d: string;
  v?: number | null;
}

export interface OpRequest {
  a: Actions['op'];
  c: string;
  d: string;
  v: number | null;
  src?: string;
  seq: number;
  x?: {source?: any};
  op?: any;
  create?: {type: string; data?: any};
  del?: boolean;
}

export interface SnapshotFetchRequest {
  a: Actions['snapshotFetch'];
  id: number;
  c: string;
  d: string;
  v: number | null;
}

export interface SnapshotFetchByTimestampRequest {
  a: Actions['snapshotFetchByTimestamp'];
  id: number;
  c: string;
  d: string;
  ts: number | null;
}

export type PresenceSubmitRequest = Omit<PresenceMessage, 'src'>;

export interface PresenceSubscriptionMessage {
  a: Actions['presenceSubscribe'] | Actions['presenceUnsubscribe'];
  ch: string;
  seq: number;
}

export interface RemotePresenceRequest {
  a: Actions['presenceRequest'];
  ch: string;
}

export interface PingPong {
  a: Actions['pingPong'];
}

export type ClientMessage =
  | HandshakeRequest
  | QueryRequest
  | QueryUnsubscribeRequest
  | BulkRequest
  | DocRequest
  | OpRequest
  | SnapshotFetchRequest
  | SnapshotFetchByTimestampRequest
  | PresenceSubmitRequest
  | PresenceSubscriptionMessage
  | RemotePresenceRequest
  | PingPong;

export interface InitMessage {
  a: Actions['initLegacy'] | Actions['handshake'];
  protocol: number;
  protocolMinor: number;
  id: string;
  type: string;
}

export interface QueryReply {
  a: Actions['queryFetch'] | Actions['querySubscribe'] | Actions['queryUnsubscribe'];
  id: number;
  /** A map of id to snapshot when a subscribe passes `fetch` (see `Agent#_fetchKnownResults`) */
  data?: QueryResultData[] | Record<string, Omit<QueryResultData, 'd'>>;
  extra?: any;
}

export interface QueryUpdate {
  a: Actions['queryUpdate'];
  id: number;
  diff?: Array<QueryDiff<QueryResultData>>;
  extra?: any;
}

export interface BulkReply {
  a: BulkRequest['a'];
  c: string;
  data?: Record<string, BulkResultData>;
  b?: BulkRequest['b'];
}

export interface DocReply {
  a: DocRequest['a'];
  c: string;
  d: string;
  data?: SnapshotData;
}

/** Both an op from another client, and the acknowledgement of one this client submitted */
export interface OpMessage {
  a: Actions['op'];
  c: string;
  d: string;
  v: number;
  src?: string;
  seq?: number;
  op?: any;
  create?: {type: string; data?: any};
  del?: boolean;
  fixup?: any[];
}

export interface SnapshotReply {
  a: Actions['snapshotFetch'] | Actions['snapshotFetchByTimestamp'];
  id: number;
  v: number;
  type: string | null;
  data?: any;
  m?: SnapshotMeta | null;
}

export interface PresenceError {
  a: Actions['presence'];
  ch: string;
  id: string;
}

export type ServerMessage = (
  | InitMessage
  | QueryReply
  | QueryUpdate
  | BulkReply
  | DocReply
  | OpMessage
  | SnapshotReply
  | PresenceMessage
  | PresenceError
  | PresenceSubscriptionMessage
  | RemotePresenceRequest
  | PingPong
) & {error?: ErrorObject};
