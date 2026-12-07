import ShareDB, {Backend, MemoryDB} from 'sharedb/lib/index.js';
import {Connection, Doc, Error as ShareDBError, Query, logger, types} from 'sharedb/lib/client/index.js';

type Data = {x: number};
declare const doc: Doc<Data>;
const rootDoc: ShareDB.Doc<Data> = doc;

const backend: ShareDB = new Backend({db: new MemoryDB()});
const connection: Connection = backend.connect();
const query: Query<Data> = connection.createFetchQuery<Data>('things', {});
const error: ShareDBError = new ShareDBError('ERR_TEST');
logger.setMethods({});
types.register;
