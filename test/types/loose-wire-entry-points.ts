import ShareDB = require('sharedb');

declare const rawSocketData: unknown;

const connection = new ShareDB().connect();
connection.send({a: 'nonExistentAction', some: 'data'});
const handled: boolean | void = connection.handleMessage(rawSocketData);
connection.agent!.send({a: 'nonExistentAction', some: 'data'});
