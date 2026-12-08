import ShareDB = require('sharedb');

const backend = new ShareDB();
const agent = backend.connect().agent!;

backend.on('submitRequestEnd', (error, request) => {
  const start: number = request.start;
  // @ts-expect-error
  const collection: number = request.collection;
  if ('create' in request.op) console.log(request.op.create.type);
});

backend.submit(agent, 'books', '1984', {op: []}, null, (error, ops, request) => {
  const snapshot: ShareDB.Snapshot | null = request.snapshot;
  // @ts-expect-error
  const version: number = request.snapshot.v;
  // @ts-expect-error
  console.log(request.extra.source);
});

backend.use('submit', (context, next) => {
  // @ts-expect-error
  console.log(context.op.create);
  if ('create' in context.op) console.log(context.op.create.type);
  // @ts-expect-error
  console.log(context.extra.source);
  next();
});

type DataKeys<T> = {[K in keyof T]-?: T[K] extends (...args: any[]) => any ? never : K}[keyof T];
declare const fieldHiddenFromMiddleware: Exclude<
  DataKeys<InstanceType<typeof ShareDB.SubmitRequest>>,
  keyof ShareDB.middleware.SubmitContext | `_${string}`
>;
const everySubmitRequestFieldReachesMiddleware: never = fieldHiddenFromMiddleware;
