import ShareDB = require('sharedb');

declare const backend: ShareDB;
declare const agent: ShareDB.Agent;
declare const connection: ShareDB.Connection;
declare const doc: ShareDB.Doc;
declare const optionalCallback: (() => void) | undefined;

doc.fetch(optionalCallback);
doc.submitOp([], null, optionalCallback);
// @ts-expect-error Promises need an import of sharedb/lib/promises
doc.fetch().then();
// @ts-expect-error Promises need an import of sharedb/lib/promises
doc.submitOp([]).then();
// @ts-expect-error The callback is required without promises
doc.whenNothingPending();
// @ts-expect-error The callback is required without promises
connection.fetchSnapshot('things', 'a', 1);
// @ts-expect-error The callback is required without promises
backend.fetch(agent, 'things', 'a');
// @ts-expect-error The callback is required without promises
backend.submit(agent, 'things', 'a', {del: true}, null);
