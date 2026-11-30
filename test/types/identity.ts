import ShareDB = require('sharedb');
import client = require('sharedb/lib/client');
import clientIndex = require('sharedb/lib/client/index.js');
import * as shared from 'sharedb/lib/sharedb';
import * as sharedJs from 'sharedb/lib/sharedb.js';
import Agent = require('sharedb/lib/agent');

type Data = {x: number};
declare const fromRoot: ShareDB.Doc<Data>;
declare const fromClient: client.Doc<Data>;
declare const fromClientIndex: clientIndex.Doc<Data>;
declare const fromShared: shared.Doc<Data>;
declare const fromSharedJs: sharedJs.Doc<Data>;

const asClient: Array<client.Doc<Data>> = [fromRoot, fromClientIndex, fromShared, fromSharedJs];
const asRoot: Array<ShareDB.Doc<Data>> = [fromClient, fromClientIndex, fromShared, fromSharedJs];
const asShared: Array<shared.Doc<Data>> = [fromRoot, fromClient, fromClientIndex, fromSharedJs];

const backend = new ShareDB();
const connection: client.Connection = backend.connect();
const rootConnection: ShareDB.Connection = connection;
const agent: Agent | null = connection.agent;
const rootAgent: ShareDB.Agent | null = agent;
