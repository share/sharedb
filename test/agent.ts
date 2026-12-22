import Backend = require('../lib/backend');
import MemoryDb = require('../lib/db/memory');
import logger = require('../lib/logger');
import sinon = require('sinon');
import StreamSocket = require('../lib/stream-socket');
import {expect} from 'chai';
import {ACTIONS} from '../lib/message-actions';
import Connection = require('../lib/client/connection');
import protocol = require('../lib/protocol');
import {Connection as LegacyConnection} from 'sharedb-legacy/lib/client';
import async = require('async');
import types = require('../lib/types');
import presenceTestType = require('./client/presence/presence-test-type');
import util = require('./util');
types.register(presenceTestType.type);

describe('Agent', function() {
  var backend;

  beforeEach(function() {
    backend = new Backend();
  });

  afterEach(function(done) {
    backend.close(done);
  });

  describe('request validation', function() {
    var socket;
    var connection;

    beforeEach(function(done) {
      socket = new StreamSocket();
      backend.listen(socket.stream);
      connection = new Connection(socket);
      socket._open();
      connection.once('connected', function() {
        done();
      });
    });

    function expectRejected(message, expectedError, done) {
      var dbReads = ['getSnapshot', 'getSnapshotBulk', 'getOps', 'getOpsBulk', 'query'].map(function(method) {
        return sinon.spy(MemoryDb.prototype, method as keyof MemoryDb);
      });
      connection.on('receive', function(request) {
        var reply = request.data;
        if (!reply || !reply.error) return;
        request.data = null;
        expect(reply.error).to.include({code: 'ERR_MESSAGE_BADLY_FORMED', message: expectedError});
        dbReads.forEach(function(dbRead) {
          expect(dbRead).not.to.have.been.called;
        });
        done();
      });
      socket.send(JSON.stringify(message));
    }

    var unconvertible = {toString: 1};
    var badIds = [unconvertible, 42, null, '__proto__'];
    var badVersions = [unconvertible, '1', -1];

    [ACTIONS.fetch, ACTIONS.subscribe, ACTIONS.snapshotFetch].forEach(function(action) {
      badVersions.forEach(function(badVersion) {
        it('rejects a ' + action + ' with version ' + JSON.stringify(badVersion), function(done) {
          expectRejected({a: action, c: 'dogs', d: 'fido', v: badVersion}, 'Invalid version', done);
        });
      });
    });

    [unconvertible, '1'].forEach(function(badTimestamp) {
      it('rejects a snapshot fetch with timestamp ' + JSON.stringify(badTimestamp), function(done) {
        var message = {a: ACTIONS.snapshotFetchByTimestamp, c: 'dogs', d: 'fido', ts: badTimestamp};
        expectRejected(message, 'Invalid timestamp', done);
      });
    });

    [ACTIONS.bulkFetch, ACTIONS.bulkSubscribe, ACTIONS.bulkUnsubscribe].forEach(function(action) {
      it('rejects a ' + action + ' without bulk data', function(done) {
        expectRejected({a: action, c: 'dogs', b: null}, 'Invalid bulk subscribe data', done);
      });

      badIds.forEach(function(badId) {
        it('rejects a ' + action + ' with id ' + JSON.stringify(badId), function(done) {
          expectRejected({a: action, c: 'dogs', b: ['fido', badId]}, 'Invalid id', done);
        });
      });

      badVersions.forEach(function(badVersion) {
        it('rejects a ' + action + ' with version ' + JSON.stringify(badVersion), function(done) {
          expectRejected({a: action, c: 'dogs', b: {fido: badVersion}}, 'Invalid version', done);
        });
      });

      it('rejects a ' + action + ' with a __proto__ key in its version map', function(done) {
        expectRejected({a: action, c: 'dogs', b: JSON.parse('{"__proto__": 0}')}, 'Invalid id', done);
      });
    });

    [ACTIONS.queryFetch, ACTIONS.querySubscribe].forEach(function(action) {
      [unconvertible, ['dogs'], '__proto__'].forEach(function(badCollection) {
        it('rejects a ' + action + ' with collection ' + JSON.stringify(badCollection), function(done) {
          expectRejected({a: action, id: 1, c: badCollection, q: {}}, 'Invalid collection', done);
        });
      });

      badIds.forEach(function(badId) {
        it('rejects a ' + action + ' with result id ' + JSON.stringify(badId), function(done) {
          expectRejected({a: action, id: 1, c: 'dogs', q: {}, r: [[badId]]}, 'Invalid id', done);
        });
      });

      badVersions.forEach(function(badVersion) {
        it('rejects a ' + action + ' with result version ' + JSON.stringify(badVersion), function(done) {
          expectRejected({a: action, id: 1, c: 'dogs', q: {}, r: [['fido', badVersion]]}, 'Invalid version', done);
        });
      });

      [{fido: 0}, ['fido']].forEach(function(badResults) {
        it('rejects a ' + action + ' with results ' + JSON.stringify(badResults), function(done) {
          expectRejected({a: action, id: 1, c: 'dogs', q: {}, r: badResults}, 'Invalid query results', done);
        });
      });
    });

    it('rejects an op without op, create, or del', function(done) {
      expectRejected({a: ACTIONS.op, c: 'dogs', d: 'fido', v: 0, seq: 1}, 'Invalid op message', done);
    });

    it('accepts a query unsubscribe without a collection', function(done) {
      connection.on('receive', function(request) {
        var reply = request.data;
        if (!reply || reply.a !== ACTIONS.queryUnsubscribe) return;
        request.data = null;
        expect(reply).not.to.have.property('error');
        done();
      });
      socket.send(JSON.stringify({a: ACTIONS.queryUnsubscribe, id: 1}));
    });

    [ACTIONS.presenceSubscribe, ACTIONS.presenceUnsubscribe].forEach(function(action) {
      [unconvertible, '1'].forEach(function(badSeq) {
        it('rejects a ' + action + ' with seq ' + JSON.stringify(badSeq), function(done) {
          expectRejected({a: action, ch: 'dogs.fido', seq: badSeq}, 'Invalid seq', done);
        });
      });
    });

    badVersions.forEach(function(badVersion) {
      it('rejects presence with presence version ' + JSON.stringify(badVersion), function(done) {
        var message = {a: ACTIONS.presence, ch: 'dogs.fido', id: 'rex', p: null, pv: badVersion};
        expectRejected(message, 'Invalid presence version', done);
      });
    });

    [unconvertible, ['dogs'], '__proto__'].forEach(function(badCollection) {
      it('rejects doc presence with collection ' + JSON.stringify(badCollection), function(done) {
        var message = {a: ACTIONS.presence, ch: 'dogs.fido', c: badCollection, d: 'fido', id: 'rex', pv: 0, v: 0};
        expectRejected(message, 'Invalid collection', done);
      });
    });

    [unconvertible, '__proto__'].forEach(function(badChannel) {
      it('rejects doc presence with channel ' + JSON.stringify(badChannel), function(done) {
        var message = {a: ACTIONS.presence, ch: badChannel, c: 'dogs', d: 'fido', id: 'rex', pv: 0, v: 0};
        expectRejected(message, 'Invalid presence channel', done);
      });
    });

    [unconvertible, true].forEach(function(badProtocol) {
      it('rejects a handshake with protocol ' + JSON.stringify(badProtocol), function(done) {
        expectRejected({a: ACTIONS.handshake, protocol: badProtocol, protocolMinor: 2}, 'Invalid protocol', done);
      });

      it('rejects a handshake with minor protocol ' + JSON.stringify(badProtocol), function(done) {
        expectRejected({a: ACTIONS.handshake, protocol: 1, protocolMinor: badProtocol}, 'Invalid protocol', done);
      });
    });
  });

  it('replies with an error if handling a message throws synchronously', function(done) {
    backend.use('submit', function() {
      throw new Error('Bad dog!');
    });
    backend.connect().get('dogs', 'fido').create({}, function(error) {
      expect(error).to.have.property('message', 'Bad dog!');
      done();
    });
  });

  describe('handshake', function() {
    it('warns when messages are sent before the handshake', function(done) {
      var socket = new StreamSocket();
      var stream = socket.stream;
      backend.listen(stream);
      sinon.spy(logger, 'warn');
      socket.send(JSON.stringify({a: ACTIONS.subscribe, c: 'dogs', d: 'fido'}));
      var connection = new Connection(socket);
      socket._open();
      connection.once('connected', function() {
        expect(logger.warn).to.have.been.calledOnceWithExactly(
          'Unexpected message received before handshake',
          {a: ACTIONS.subscribe, c: 'dogs', d: 'fido'}
        );
        done();
      });
    });

    it('does not warn when messages are sent after the handshake', function(done) {
      var socket = new StreamSocket();
      var stream = socket.stream;
      var agent = backend.listen(stream);
      sinon.spy(logger, 'warn');
      var connection = new Connection(socket);
      socket._open();
      connection.once('connected', function() {
        socket.send(JSON.stringify({a: ACTIONS.subscribe, c: 'dogs', d: 'fido'}));
        expect(logger.warn).not.to.have.been.called;
        expect(agent._firstReceivedMessage).to.be.null;
        done();
      });
    });

    it('does not warn for clients on protocol v1.0', function(done) {
      backend.use('receive', function(request, next) {
        var error: Error | null = null;
        if (request.data.a === ACTIONS.handshake) error = new Error('Unexpected handshake');
        next(error);
      });
      var socket = new StreamSocket();
      var stream = socket.stream;
      backend.listen(stream);
      sinon.spy(logger, 'warn');
      socket.send(JSON.stringify({a: ACTIONS.subscribe, c: 'dogs', d: 'fido'}));
      var connection = new LegacyConnection(socket);
      socket._open();
      connection.get('dogs', 'fido').fetch(function(error) {
        if (error) return done(error);
        expect(logger.warn).not.to.have.been.called;
        done();
      });
    });

    it('records the client protocol on the agent', function(done) {
      var connection = backend.connect();
      connection.once('connected', function() {
        expect(connection.agent.protocol).to.eql({
          major: protocol.major,
          minor: protocol.minor
        });
        done();
      });
    });
  });

  describe('pub/sub channel collisions', function() {
    var writer;
    var subscriber;

    beforeEach(function() {
      writer = backend.connect();
      subscriber = backend.connect();
    });

    it('does not deliver ops for a doc whose collection and id join to the same channel', function(done) {
      var doc = subscriber.get('notes', 'private.alice');
      doc.subscribe(function(error) {
        if (error) return done(error);
        doc.once('create', function() {
          expect(doc.data).to.eql({text: 'Hello'});
          done();
        });
        writer.get('notes.private', 'alice').create({diary: 'Dear diary'}, function(error) {
          if (error) return done(error);
          writer.get('notes', 'private.alice').create({text: 'Hello'}, function(error) {
            if (error) done(error);
          });
        });
      });
    });

    it('does not deliver ops from a collection whose channel matches the doc channel', function(done) {
      var doc = subscriber.get('notes', 'private');
      doc.subscribe(function(error) {
        if (error) return done(error);
        doc.once('create', function() {
          expect(doc.data).to.eql({text: 'Hello'});
          done();
        });
        writer.get('notes.private', 'alice').create({diary: 'Dear diary'}, function(error) {
          if (error) return done(error);
          writer.get('notes', 'private').create({text: 'Hello'}, function(error) {
            if (error) done(error);
          });
        });
      });
    });

    it('does not deliver ops to a query on a collection whose channel matches the doc channel', function(done) {
      var opMessages: any[] = [];
      var diaryEdit = {p: ['diary'], od: 'Dear diary', oi: 'Dear diary, again'};
      subscriber.on('receive', function(request) {
        if (request.data.a === ACTIONS.op) opMessages.push(request.data);
      });
      var privateDoc = writer.get('notes.private', 'private');
      privateDoc.create({diary: 'Dear diary'}, function(error) {
        if (error) return done(error);
        subscriber.createSubscribeQuery('notes.private', {}, null, function(error, results) {
          if (error) return done(error);
          results[0].once('op', function() {
            expect(opMessages).to.have.length(1);
            expect(opMessages[0].op).to.eql([diaryEdit]);
            done();
          });
          writer.get('notes', 'private').create({text: 'Hello'}, function(error) {
            if (error) return done(error);
            privateDoc.submitOp(diaryEdit, function(error) {
              if (error) done(error);
            });
          });
        });
      });
    });

    it('does not deliver ops to a query from another collection sharing its custom channel', function(done) {
      backend.use('commit', function(context, next) {
        context.channels.push('shared');
        next();
      });
      backend.use('query', function(context, next) {
        context.channels = ['shared'];
        next();
      });
      var opMessages: any[] = [];
      var rename = {p: ['name'], od: 'Fido', oi: 'Rex'};
      subscriber.on('receive', function(request) {
        if (request.data.a === ACTIONS.op) opMessages.push(request.data);
      });
      var dog = writer.get('dogs', 'fido');
      dog.create({name: 'Fido'}, function(error) {
        if (error) return done(error);
        subscriber.createSubscribeQuery('dogs', {}, null, function(error, results) {
          if (error) return done(error);
          results[0].once('op', function() {
            expect(opMessages).to.have.length(1);
            expect(opMessages[0].op).to.eql([rename]);
            done();
          });
          writer.get('cats', 'fido').create({name: 'Tom'}, function(error) {
            if (error) return done(error);
            dog.submitOp(rename, function(error) {
              if (error) done(error);
            });
          });
        });
      });
    });

    describe('with presence', function() {
      beforeEach(function(done) {
        backend.close(function(error) {
          if (error) return done(error);
          backend = new Backend({presence: true});
          writer = backend.connect();
          subscriber = backend.connect();
          done();
        });
      });

      function expectOnlyPresence(presence, callback) {
        var messages: any[] = [];
        subscriber.on('receive', function(request) {
          messages.push(request.data);
        });
        presence.once('receive', function() {
          expect(messages).to.have.length(1);
          expect(messages[0].a).to.equal(ACTIONS.presence);
          callback();
        });
      }

      it('does not deliver ops from a collection whose channel matches the presence channel', function(done) {
        var presence = subscriber.getPresence('secrets');
        presence.subscribe(function(error) {
          if (error) return done(error);
          expectOnlyPresence(presence, done);
          writer.get('$presence.secrets', 'alice').create({pin: '1234'}, function(error) {
            if (error) return done(error);
            writer.getPresence('secrets').create('writer').submit({name: 'Writer'}, function(error) {
              if (error) done(error);
            });
          });
        });
      });

      it('does not deliver ops from a doc whose channel matches the doc presence channel', function(done) {
        var writerDoc = writer.get('notes', 'alice');
        var subscriberDoc = subscriber.get('notes', 'alice');
        var presence = subscriber.getDocPresence('notes', 'alice');
        async.series([
          writerDoc.create.bind(writerDoc, 'Hello', presenceTestType.type.name),
          subscriberDoc.fetch.bind(subscriberDoc),
          presence.subscribe.bind(presence),
          function(next) {
            expectOnlyPresence(presence, next);
            writer.get('$presence', 'notes.alice').create({pin: '1234'}, function(error) {
              if (error) return next(error);
              writer.getDocPresence('notes', 'alice').create('writer').submit({index: 1}, function(error) {
                if (error) next(error);
              });
            });
          }
        ], done);
      });
    });
  });

  describe('cleanup', function() {
    var connection;

    beforeEach(function(done) {
      backend.close(function(error) {
        if (error) return done(error);
        backend = new Backend({presence: true});
        connection = backend.connect();
        connection.get('books', 'northern-lights').create('North Lights', presenceTestType.type.name, done);
      });
    });

    function closeConnection(callback) {
      connection.agent.stream.once('end', callback);
      connection.close();
    }

    function opensStreams(count, step) {
      return function(next) {
        var streamsCount = backend.pubsub.streamsCount;
        step(function(error) {
          if (error) return next(error);
          expect(backend.pubsub.streamsCount - streamsCount).to.equal(count);
          next();
        });
      };
    }

    it('destroys a stream that is missing from its subscription map', function(done) {
      connection.get('dogs', 'fido').subscribe(function(error) {
        if (error) return done(error);
        delete connection.agent.subscribedDocs.dogs;
        closeConnection(function() {
          expect(backend.pubsub.streamsCount).to.equal(0);
          done();
        });
      });
    });

    it('stops tracking streams once they close', function(done) {
      var doc = connection.get('dogs', 'fido');
      var presence = connection.getDocPresence('books', 'northern-lights');
      var localPresence = presence.create('presence-1');
      async.series([
        doc.subscribe.bind(doc),
        doc.unsubscribe.bind(doc),
        presence.subscribe.bind(presence),
        presence.unsubscribe.bind(presence),
        localPresence.submit.bind(localPresence, {index: 0}),
        localPresence.destroy.bind(localPresence),
        function(next) {
          expect(connection.agent._streams).to.be.empty;
          next();
        }
      ], done);
    });

    it('empties its stream maps as soon as the connection closes', function(done) {
      var presence = connection.getDocPresence('books', 'northern-lights');
      var agent = connection.agent;
      async.series([
        function(next) {
          connection.get('dogs', 'fido').subscribe(next);
        },
        presence.subscribe.bind(presence),
        function(next) {
          presence.create('presence-1').submit({index: 0}, next);
        },
        function(next) {
          agent.stream.once('end', function() {
            expect(agent.subscribedDocs).to.be.empty;
            expect(agent.subscribedPresences).to.be.empty;
            expect(agent.latestDocVersionStreams).to.be.empty;
            next();
          });
          connection.close();
        }
      ], done);
    });

    it('does not track a stream that closed before reaching the agent', function(done) {
      backend.use(backend.MIDDLEWARE_ACTIONS.readSnapshots, function(context, next) {
        backend.pubsub.close();
        next();
      });
      connection.get('dogs', 'fido').subscribe(function(error) {
        if (error) return done(error);
        expect(connection.agent._streams).to.be.empty;
        done();
      });
    });

    it('destroys every pub/sub stream when the connection closes', function(done) {
      var presence = connection.getDocPresence('books', 'northern-lights');
      async.series([
        opensStreams(1, function(next) {
          connection.get('dogs', 'fido').subscribe(next);
        }),
        opensStreams(2, function(next) {
          connection.startBulk();
          connection.get('dogs', 'rex').subscribe();
          connection.get('dogs', 'spot').subscribe(next);
          connection.endBulk();
        }),
        opensStreams(1, presence.subscribe.bind(presence)),
        opensStreams(1, function(next) {
          presence.create('presence-1').submit({index: 0}, next);
        }),
        opensStreams(1, function(next) {
          connection.createSubscribeQuery('dogs', {}, null, next);
        }),
        closeConnection,
        function(next) {
          expect(backend.pubsub.streamsCount).to.equal(0);
          next();
        }
      ], done);
    });
  });

  describe('query options', function() {
    var connection;

    beforeEach(function() {
      connection = backend.connect();
    });

    [ACTIONS.queryFetch, ACTIONS.querySubscribe].forEach(function(action) {
      it('does not pass a client\'s fields to ' + action + ' middleware', function(done) {
        var queryOptions;
        backend.use('query', function(context, next) {
          queryOptions = context.options;
          next();
        });
        connection.on('receive', function(request) {
          if (request.data.a !== action) return;
          expect(request.data).not.to.have.property('error');
          expect(queryOptions).not.to.have.property('fields');
          done();
        });
        connection.send({a: action, id: 1, c: 'dogs', q: {}, o: {fields: {secret: true}}});
      });
    });
  });

  describe('query teardown', function() {
    var connection;

    beforeEach(function(done) {
      connection = backend.connect();
      connection.get('dogs', 'fido').create({name: 'Fido'}, done);
    });

    function onReply(action, callback) {
      connection.on('receive', function(request) {
        if (request.data.a === action) callback(request.data);
      });
    }

    [
      {description: 'running middleware', middleware: 'query', knownResults: undefined},
      {description: 'fetching known results', middleware: 'op', knownResults: [['fido', 0]]}
    ].forEach(function(test) {
      it('does not subscribe a query that is unsubscribed while ' + test.description, function(done) {
        backend.use(test.middleware, function(context, next) {
          onReply(ACTIONS.queryUnsubscribe, function() {
            next();
          });
          connection.send({a: ACTIONS.queryUnsubscribe, id: 1});
        });
        onReply(ACTIONS.querySubscribe, function(reply) {
          expect(reply).not.to.have.property('error');
          expect(connection.agent.subscribedQueries).to.be.empty;
          expect(backend.pubsub.streamsCount).to.equal(0);
          done();
        });
        connection.send({a: ACTIONS.querySubscribe, id: 1, c: 'dogs', q: {}, r: test.knownResults});
      });
    });

    it('keeps a newer subscription with the same id if an unsubscribed one finishes later', function(done) {
      var finishFirstSubscribe;
      backend.use('query', function(context, next) {
        if (finishFirstSubscribe) return next();
        finishFirstSubscribe = next;
        connection.send({a: ACTIONS.queryUnsubscribe, id: 1});
        connection.send({a: ACTIONS.querySubscribe, id: 1, c: 'dogs', q: {}});
      });
      var newerEmitter;
      onReply(ACTIONS.querySubscribe, function() {
        if (!newerEmitter) {
          newerEmitter = connection.agent.subscribedQueries[1];
          return finishFirstSubscribe();
        }
        expect(connection.agent.subscribedQueries[1]).to.equal(newerEmitter);
        expect(backend.pubsub.streamsCount).to.equal(1);
        done();
      });
      connection.send({a: ACTIONS.querySubscribe, id: 1, c: 'dogs', q: {}});
    });

    it('stops tracking a subscribe request once it fails', function(done) {
      backend.use('query', function(context, next) {
        next(new Error('Forbidden'));
      });
      onReply(ACTIONS.querySubscribe, function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        expect(connection.agent._pendingQuerySubscribes).to.be.empty;
        done();
      });
      connection.send({a: ACTIONS.querySubscribe, id: 1, c: 'dogs', q: {}});
    });

    describe('while polling', function() {
      var clock;
      var finishPoll;

      beforeEach(function(done) {
        clock = util.useFakeTimers();
        backend.db.pollInterval = 50;
        sinon.stub(backend.db, 'queryPoll').callsFake(function(collection, query, options, callback) {
          finishPoll = callback;
        });
        connection.createSubscribeQuery('dogs', {}, null, done);
      });

      function finishPollAndExpectNoMore() {
        finishPoll(null, ['fido']);
        clock.tick(1000);
        expect(backend.db.queryPoll).to.have.been.calledOnce;
      }

      it('stops polling a query that is unsubscribed', function(done) {
        onReply(ACTIONS.queryUnsubscribe, function() {
          finishPollAndExpectNoMore();
          done();
        });
        clock.tick(50);
        connection.send({a: ACTIONS.queryUnsubscribe, id: 1});
      });

      it('stops polling when the connection closes', function(done) {
        connection.agent.stream.once('end', function() {
          finishPollAndExpectNoMore();
          done();
        });
        clock.tick(50);
        connection.close();
      });
    });
  });

  describe('query subscribe with known results', function() {
    var connection;

    beforeEach(function(done) {
      connection = backend.connect();
      connection.get('dogs', 'fido').create({name: 'Fido'}, done);
    });

    function resubscribe(knownResults, callback) {
      connection.on('receive', function(request) {
        if (request.data.a === ACTIONS.querySubscribe) callback(request.data);
      });
      connection.send({
        a: ACTIONS.querySubscribe,
        id: 1,
        c: 'dogs',
        q: {},
        r: knownResults
      });
    }

    it('does not read known results when the query middleware rejects it', function(done) {
      backend.use('query', function(context, next) {
        next(new Error('Forbidden'));
      });
      sinon.spy(backend.db, 'getOpsBulk');
      sinon.spy(backend.db, 'getSnapshotBulk');
      resubscribe([['fido', 0], ['spot', null]], function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        expect(backend.db.getOpsBulk).not.to.have.been.called;
        expect(backend.db.getSnapshotBulk).not.to.have.been.called;
        done();
      });
    });

    it('does not stay subscribed if fetching known results fails', function(done) {
      backend.use('op', function(context, next) {
        next(new Error('Forbidden'));
      });
      resubscribe([['fido', 0], ['spot', null]], function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        expect(connection.agent.subscribedQueries).to.be.empty;
        expect(backend.pubsub.streamsCount).to.equal(0);
        done();
      });
    });

    it('does not stay subscribed if one of its known snapshots is rejected', function(done) {
      backend.use('readSnapshots', function(context, next) {
        context.snapshots.forEach(function(snapshot) {
          if (snapshot.id === 'spot') context.rejectSnapshotRead(snapshot, new Error('Forbidden'));
        });
        next();
      });
      resubscribe([['fido', null], ['spot', null]], function(reply) {
        expect(reply.error).to.have.property('code', 'ERR_SNAPSHOT_READS_REJECTED');
        expect(connection.agent.subscribedQueries).to.be.empty;
        expect(backend.pubsub.streamsCount).to.equal(0);
        done();
      });
    });

    it('does not send known results\' ops if reading their snapshots fails', function(done) {
      backend.use('readSnapshots', function(context, next) {
        next(new Error('Forbidden'));
      });
      var sentOps: any[] = [];
      backend.on('send', function(agent, message) {
        if (message.a === ACTIONS.op) sentOps.push(message);
      });
      var getOpsBulk = backend.getOpsBulk;
      var finishGettingOps;
      sinon.stub(backend, 'getOpsBulk').callsFake(function(agent, collection, fromMap, toMap, callback: any) {
        finishGettingOps = function() {
          getOpsBulk.call(backend, agent, collection, fromMap, toMap, function(error, opsMap) {
            callback(error, opsMap);
            expect(sentOps).to.be.empty;
            done();
          });
        };
      });
      resubscribe([['fido', 0], ['spot', null]], function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        finishGettingOps();
      });
    });

    it('does not stay subscribed if re-polling the query fails', function(done) {
      var clock = util.useFakeTimers();
      backend.db.pollInterval = 50;
      sinon.stub(backend.db, 'queryPoll').yieldsAsync(new Error('Forbidden'));
      resubscribe([['fido', 0], ['spot', null]], function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        expect(connection.agent.subscribedQueries).to.be.empty;
        expect(backend.pubsub.streamsCount).to.equal(0);
        clock.tick(1000);
        expect(backend.db.queryPoll).to.have.been.calledOnce;
        done();
      });
    });

    it('does not run a poll queued while re-polling the query if the re-poll fails', function(done) {
      sinon.stub(backend.db, 'queryPoll').onFirstCall().callsFake(function(collection, query, options, callback: any) {
        backend.connect().get('dogs', 'spot').create({name: 'Spot'}, function(error) {
          if (error) return done(error);
          expect(connection.agent.subscribedQueries[1]._pendingPoll).to.have.length(1);
          callback(new Error('Forbidden'));
        });
      });
      resubscribe([['fido', 0]], function(reply) {
        expect(reply.error).to.have.property('message', 'Forbidden');
        expect(backend.db.queryPoll).to.have.been.calledOnce;
        done();
      });
    });

    [
      {collection: 'dog_names', fields: {name: true}},
      {collection: 'dogs', fields: undefined}
    ].forEach(function(test) {
      it('re-polls ' + test.collection + ' with its projection\'s fields, not the client\'s', function(done) {
        backend.addProjection('dog_names', 'dogs', {name: true});
        sinon.spy(backend.db, 'queryPoll');
        connection.on('receive', function(request) {
          if (request.data.a !== ACTIONS.querySubscribe) return;
          expect(request.data).not.to.have.property('error');
          var pollOptions = backend.db.queryPoll.firstCall.args[2];
          expect(pollOptions.fields).to.eql(test.fields);
          done();
        });
        connection.send({
          a: ACTIONS.querySubscribe,
          id: 1,
          c: test.collection,
          q: {},
          o: {fields: {secret: true}},
          r: [['fido', 0]]
        });
      });
    });

    it('re-polls each query with its own fields without writing them to shared options', function(done) {
      backend.addProjection('dog_names', 'dogs', {name: true});
      sinon.spy(backend.db, 'queryPoll');
      var options = {ids: ['fido']};
      async.eachSeries(['dog_names', 'dogs'], function(index, next) {
        backend.querySubscribe(connection.agent, index, {}, options, function(err, emitter) {
          if (err) return next(err);
          emitter.queryPoll(function(err) {
            emitter.destroy();
            next(err);
          });
        });
      }, function(err) {
        if (err) return done(err);
        var pollFields = backend.db.queryPoll.args.map(function(args) {
          return args[2].fields;
        });
        expect(pollFields).to.eql([{name: true}, undefined]);
        expect(options).not.to.have.property('fields');
        done();
      });
    });

    it('keeps a newer subscription with the same id if re-polling the query fails', function(done) {
      var failRepoll;
      sinon.stub(backend.db, 'queryPoll').callsFake(function(collection, query, options, callback: any) {
        failRepoll = callback.bind(null, new Error('Forbidden'));
        connection.send({a: ACTIONS.querySubscribe, id: 1, c: 'dogs', q: {}});
      });
      var replies: any[] = [];
      resubscribe([['fido', 0]], function(reply) {
        replies.push(reply);
        if (replies.length === 1) return failRepoll();
        expect(replies[0]).not.to.have.property('error');
        expect(replies[1].error).to.have.property('message', 'Forbidden');
        expect(connection.agent.subscribedQueries).to.have.property('1');
        done();
      });
    });

    it('delivers an op committed while fetching known results', function(done) {
      var writer = backend.connect().get('dogs', 'fido');
      connection.createSubscribeQuery('dogs', {}, null, function(error, results) {
        if (error) return done(error);
        var fido = results[0];
        fido.on('op', function() {
          expect(fido.data).to.eql({name: 'Rex'});
          done();
        });
        var getOpsBulk = backend.db.getOpsBulk;
        sinon.stub(backend.db, 'getOpsBulk').callsFake(function(collection, fromMap, toMap, options, callback: any) {
          backend.db.getOpsBulk.restore();
          getOpsBulk.call(backend.db, collection, fromMap, toMap, options, function(error, opsMap) {
            writer.fetch(function(error) {
              if (error) return done(error);
              writer.submitOp({p: ['name'], od: 'Fido', oi: 'Rex'}, function(error) {
                callback(error, opsMap);
              });
            });
          });
        });
        connection.close();
        backend.connect(connection);
      });
    });
  });
});
