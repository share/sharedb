import ShareDB = require('sharedb');

declare const backend: ShareDB;
declare const agent: ShareDB.Agent;

backend.submit(agent, 'books', '1984', {op: []}, null, (error, ops, request) => {
  // @ts-expect-error A failed submission can omit the operations.
  console.log(ops.length);
  if (ops) console.log(ops.length);
  console.log(request.collection);
});

declare const callback: ShareDB.DBQueryCallback;
callback(new Error('query failed'));
callback(new Error('query failed'), undefined);
callback(null, [], {count: 0});
// @ts-expect-error Successful queries must supply snapshots.
callback(null);
// @ts-expect-error An explicit undefined is not a successful result either.
callback(null, undefined);

declare const queryError: Error | null;
callback(queryError, []);
// @ts-expect-error The error may be null, so snapshots are required here.
callback(queryError);

backend.use('query', (context, next) => {
  // An index without a projection can leave this undefined.
  const projection: typeof context.snapshotProjection = undefined;
  if (context.snapshotProjection) console.log(context.snapshotProjection.fields);
  next();
});
