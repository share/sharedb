import Backend = require('./backend');
import Agent = require('./agent');
import DB = require('./db');
import ShareDBError = require('./error');
import logger = require('./logger');
import MemoryDB = require('./db/memory');
import MemoryMilestoneDB = require('./milestone-db/memory');
import MemoryPubSub = require('./pubsub/memory');
import messageActions = require('./message-actions');
import MilestoneDB = require('./milestone-db');
import ot = require('./ot');
import projections = require('./projections');
import PubSub = require('./pubsub');
import QueryEmitter = require('./query-emitter');
import SubmitRequest = require('./submit-request');
import types = require('./types');
export = Backend;

const MESSAGE_ACTIONS = messageActions.ACTIONS;

Backend.Agent = Agent;
Backend.Backend = Backend;
Backend.DB = DB;
Backend.Error = ShareDBError;
Backend.logger = logger;
Backend.MemoryDB = MemoryDB;
Backend.MemoryMilestoneDB = MemoryMilestoneDB;
Backend.MemoryPubSub = MemoryPubSub;
Backend.MESSAGE_ACTIONS = MESSAGE_ACTIONS;
Backend.MilestoneDB = MilestoneDB;
Backend.ot = ot;
Backend.projections = projections;
Backend.PubSub = PubSub;
Backend.QueryEmitter = QueryEmitter;
Backend.SubmitRequest = SubmitRequest;
Backend.types = types;

// Node's ESM loader finds CommonJS named exports with cjs-module-lexer, which only reads literals
0 && (module.exports = {
  Agent, Backend, DB, Error: ShareDBError, logger, MemoryDB, MemoryMilestoneDB, MemoryPubSub, MESSAGE_ACTIONS,
  MilestoneDB, ot, projections, PubSub, QueryEmitter, SubmitRequest, types
} satisfies Omit<typeof Backend, 'prototype'>);
