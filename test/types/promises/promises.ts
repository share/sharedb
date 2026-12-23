import 'sharedb/lib/promises';
import ShareDB = require('sharedb');

type Data = {x: number};
declare const backend: ShareDB;
declare const agent: ShareDB.Agent;
declare const connection: ShareDB.Connection;
declare const doc: ShareDB.Doc<Data>;
declare const query: ShareDB.Query<Data>;
declare const callback: () => void;
declare const optionalCallback: (() => void) | undefined;

const clientPromises: Array<Promise<void>> = [
  doc.create({x: 1}),
  doc.create({x: 1}, 'json0', {source: 'test'}),
  doc.submitOp([]),
  doc.submitOp([], {source: 'test'}),
  doc.del(),
  doc.del({source: 'test'}),
  doc.fetch(),
  doc.subscribe(),
  doc.unsubscribe(),
  doc.ingestSnapshot({v: 1, type: null, data: {x: 1}}),
  doc.whenNothingPending(),
  doc.destroy(),
  query.destroy(),
  connection.whenNothingPending(),
  connection.getPresence('channel').subscribe(),
  connection.getPresence('channel').unsubscribe(),
  connection.getPresence('channel').destroy(),
  connection.getPresence('channel').create().submit({}),
  connection.getPresence('channel').create().send(),
  connection.getPresence('channel').create().destroy(),
  backend.close()
];

const snapshots: Array<Promise<ShareDB.Snapshot>> = [
  connection.fetchSnapshot('things', 'a'),
  connection.fetchSnapshotByTimestamp('things', 'a', 1),
  backend.fetchSnapshot(agent, 'things', 'a'),
  backend.fetchSnapshotByTimestamp(agent, 'things', 'a', 1)
];
const snapshot: Promise<ShareDB.Snapshot<Data>> = backend.fetch<Data>(agent, 'things', 'a');
const ops: Promise<any[]> = backend.getOps(agent, 'things', 'a', 0, null);
const committed: Promise<any[]> = backend.submit(agent, 'things', 'a', {del: true});
const opsMap: Promise<Record<string, any[]>> = backend.getOpsBulk(agent, 'things', {a: 0}, null);
const snapshotError = backend.fetchBulk(agent, 'things', ['a']).then((snapshotMap) => snapshotMap.a.error);
const results: Promise<{snapshots: ShareDB.Snapshot[]; extra: any}> = backend.queryFetch(agent, 'things', {});
const newQuery: ShareDB.Query<Data> = connection.createFetchQuery<Data>('things', {});

// @ts-expect-error A call with a callback doesn't return a promise
doc.fetch(callback).then();
// @ts-expect-error A call with a callback doesn't return a promise
doc.submitOp([], {}, callback).then();
// @ts-expect-error A call that may have a callback may not return a promise
doc.fetch(optionalCallback).then();
