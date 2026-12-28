import async = require('async');
import Backend = require('../lib/backend');
import {expect} from 'chai';
import util = require('./util');
import types = require('../lib/types');
var errorHandler = util.errorHandler;
import ShareDBError = require('../lib/error');
import sinon = require('sinon');
import crypto = require('crypto');
import {ACTIONS} from '../lib/message-actions';

var ERROR_CODE = ShareDBError.CODES;

describe('middleware', function() {
  beforeEach(function() {
    this.backend = new Backend();
  });

  var expectedError = new Error('Bad dog!');
  function passError(_request, next) {
    return next(expectedError);
  }
  function getErrorTest(done) {
    return function(err) {
      expect(err).to.eql(expectedError);
      done();
    };
  }

  describe('use', function() {
    it('returns itself to allow chaining', function() {
      var response = this.backend.use('submit', function() {});
      expect(response).equal(this.backend);
    });

    it('accepts an array of action names', function() {
      var response = this.backend.use(['submit', 'connect'], function() {});
      expect(response).equal(this.backend);
    });
  });

  describe('connect', function() {
    it('passes the agent on connect', function(done) {
      var clientId;
      this.backend.use('connect', function(request, next) {
        clientId = request.agent.clientId;
        next();
      });

      var connection = this.backend.connect();
      expect(connection.id).equal(null);
      connection.on('connected', function() {
        expect(connection.id).equal(clientId);
        done();
      });
    });

    it('passing an error on connect stops the client', function(done) {
      this.backend.use('connect', function(request, next) {
        next({message: 'No good'});
      });

      var connection = this.backend.connect();
      connection.on('stopped', function() {
        done();
      });
    });

    it('uses a clientId set on connect as the connection id and op src', function(done) {
      var backend = this.backend;
      backend.use('connect', function(request, next) {
        request.agent.clientId = 'alice:1';
        next();
      });

      var srcs: any[] = [];
      backend.use('submit', function(request, next) {
        srcs.push(request.op.src);
        next();
      });

      backend.connect(null, null, function(connection) {
        expect(connection.id).to.equal('alice:1');
        connection.get('dogs', 'fido').create({age: 3}, function(error) {
          if (error) return done(error);
          expect(srcs).to.eql(['alice:1']);
          done();
        });
      });
    });
  });

  describe('restricting op sources', function() {
    beforeEach(function() {
      function srcFor(userId) {
        return userId + ':' + crypto.randomUUID();
      }

      function isSrcOf(userId, src) {
        if (typeof src !== 'string') return false;
        var separator = src.lastIndexOf(':');
        return separator !== -1 && src.slice(0, separator) === String(userId);
      }

      this.backend.use('connect', function(context, next) {
        var userId = context.req.userId;
        context.agent.custom.userId = userId;
        context.agent.clientId = srcFor(userId);
        next();
      });

      this.backend.use('receive', function(context, next) {
        var message = context.data;
        var userId = context.agent.custom.userId;
        if (message.a === ACTIONS.handshake && message.id != null && !isSrcOf(userId, message.id)) {
          delete message.id;
        }
        if (message.a === ACTIONS.op && message.src != null && !isSrcOf(userId, message.src)) {
          return next(new Error('Op src belongs to another user'));
        }
        next();
      });
    });

    it('keeps a reclaimed id that names the same user', function(done) {
      var backend = this.backend;
      backend.connect(null, {userId: 42}, function(connection) {
        var id = connection.id;
        expect(id).to.match(/^42:/);
        connection.close();
        backend.connect(connection, {userId: 42}, function() {
          expect(connection.id).to.equal(id);
          done();
        });
      });
    });

    it('replaces a reclaimed id that names another user', function(done) {
      var backend = this.backend;
      backend.connect(null, {userId: 42}, function(connection) {
        connection.close();
        connection.id = '7:stale';
        backend.connect(connection, {userId: 42}, function() {
          expect(connection.id).to.match(/^42:/);
          expect(connection.id).to.equal(connection.agent.clientId);
          done();
        });
      });
    });

    it('rejects an op whose src names another user', function(done) {
      this.backend.connect(null, {userId: 42}, function(connection) {
        connection.get('dogs', 'fido').on('error', function(error) {
          expect(error.message).to.equal('Op src belongs to another user');
          done();
        });
        connection.send({
          a: ACTIONS.op, c: 'dogs', d: 'fido', v: 0, src: '7:1', seq: 1,
          create: {type: 'json0', data: {}}
        });
      });
    });
  });

  describe('readSnapshots', function() {
    function expectFido(request) {
      expect(request.collection).to.equal('dogs');
      expect(request.snapshots[0]).to.have.property('id', 'fido');
      expect(request.snapshots[0]).to.have.property('data').eql({age: 3});
    }
    function expectSpot(request) {
      expect(request.collection).to.equal('dogs');
      expect(request.snapshots[1]).to.have.property('id', 'spot');
      expect(request.snapshots[1]).to.have.property('type').equal(null);
    }

    function expectFidoOnly(backend, done) {
      var doneAfter = util.callAfter(1, done);
      backend.use('readSnapshots', function(request, next) {
        expect(request.snapshots).to.have.length(1);
        expectFido(request);
        doneAfter();
        next();
      });
      return doneAfter;
    }

    function expectFidoAndSpot(backend, done) {
      var doneAfter = util.callAfter(1, done);
      backend.use('readSnapshots', function(request, next) {
        expect(request.snapshots).to.have.length(2);
        expectFido(request);
        expectSpot(request);
        doneAfter();
        next();
      });
      return doneAfter;
    }

    beforeEach('Add fido to db', function(done) {
      this.snapshot = {v: 1, type: 'json0', data: {age: 3}};
      this.backend.db.commit('dogs', 'fido', {v: 0, create: {}}, this.snapshot, null, done);
    });

    it('is triggered when a document is retrieved with fetch', function(done) {
      var doneAfter = expectFidoOnly(this.backend, done);
      this.backend.fetch({}, 'dogs', 'fido', doneAfter);
    });

    it('calls back with an error that is yielded by fetch', function(done) {
      this.backend.use('readSnapshots', passError);
      this.backend.fetch({}, 'dogs', 'fido', getErrorTest(done));
    });

    it('is triggered when a document is retrieved with subscribe', function(done) {
      var doneAfter = expectFidoOnly(this.backend, done);
      this.backend.subscribe({}, 'dogs', 'fido', null, doneAfter);
    });

    it('calls back with an error that is yielded by subscribe', function(done) {
      this.backend.use('readSnapshots', passError);
      this.backend.subscribe({}, 'dogs', 'fido', null, getErrorTest(done));
    });

    ['queryFetch', 'querySubscribe'].forEach(function(queryMethod) {
      it('is triggered when multiple documents are retrieved with ' + queryMethod, function(done) {
        var doneAfter = expectFidoOnly(this.backend, done);
        this.backend[queryMethod]({}, 'dogs', {age: 3}, {}, doneAfter);
      });

      it('calls back with an error that is yielded by ' + queryMethod, function(done) {
        this.backend.use('readSnapshots', passError);
        this.backend[queryMethod]({}, 'dogs', {age: 3}, {}, getErrorTest(done));
      });
    });

    ['fetchBulk', 'subscribeBulk'].forEach(function(bulkMethod) {
      it('is triggered when a document is retrieved with ' + bulkMethod, function(done) {
        var doneAfter = expectFidoAndSpot(this.backend, done);
        this.backend[bulkMethod]({}, 'dogs', ['fido', 'spot'], doneAfter);
      });

      it('calls back with an error that is yielded by ' + bulkMethod, function(done) {
        this.backend.use('readSnapshots', passError);
        this.backend[bulkMethod]({}, 'dogs', ['fido', 'spot'], getErrorTest(done));
      });
    });
  });

  describe('reading through a projection', function() {
    beforeEach('Add fido to db', function(done) {
      var backend = this.backend;
      backend.addProjection('dog_names', 'dogs', {name: true});
      var reads: string[][] = this.reads = [];
      ['readSnapshots', 'op'].forEach(function(action) {
        backend.use(action, function(request, next) {
          reads.push([request.action, request.index, request.collection]);
          next();
        });
      });
      var doc = backend.connect().get('dogs', 'fido');
      async.series([
        doc.create.bind(doc, {name: 'fido', age: 3}),
        function(next) {
          reads.length = 0;
          next();
        }
      ], done);
    });

    ['dogs', 'dog_names'].forEach(function(index) {
      var readSnapshot = ['readSnapshots', index, 'dogs'];
      var readOp = ['op', index, 'dogs'];

      function expectReads(name, expected, read) {
        it(name + ' on ' + index + ' passes index and collection', function(done) {
          var reads = this.reads;
          read(this.backend, this.backend.connect(), function(err) {
            if (err) return done(err);
            expect(reads).to.eql(expected);
            done();
          });
        });
      }

      expectReads('fetch', [readSnapshot], function(_backend, connection, callback) {
        connection.get(index, 'fido').fetch(callback);
      });

      expectReads('bulk fetch', [readSnapshot], function(_backend, connection, callback) {
        connection.startBulk();
        connection.get(index, 'fido').fetch(callback);
        connection.endBulk();
      });

      expectReads('query', [readSnapshot], function(_backend, connection, callback) {
        connection.createFetchQuery(index, {}, null, callback);
      });

      expectReads('fetchSnapshot', [readSnapshot], function(_backend, connection, callback) {
        connection.fetchSnapshot(index, 'fido', 1, callback);
      });

      expectReads('fetchSnapshotByTimestamp', [readSnapshot], function(_backend, connection, callback) {
        connection.fetchSnapshotByTimestamp(index, 'fido', Date.now() + 1000, callback);
      });

      expectReads('getOps', [readOp], function(backend, connection, callback) {
        backend.getOps(connection.agent, index, 'fido', 0, null, callback);
      });

      expectReads('getOpsBulk', [readOp], function(backend, connection, callback) {
        backend.getOpsBulk(connection.agent, index, {fido: 0}, null, callback);
      });

      expectReads('a published op', [readSnapshot, readOp], function(backend, connection, callback) {
        var doc = connection.get(index, 'fido');
        doc.subscribe(function(err) {
          if (err) return callback(err);
          doc.once('op', function() {
            callback();
          });
          // Bypass the backend's submit so that only the subscriber reads the op
          var op = {src: 'other', seq: 1, v: 1, c: 'dogs', d: 'fido', op: [{p: ['name'], od: 'fido', oi: 'rex'}]};
          backend.pubsub.publish([backend.getDocChannel('dogs', 'fido')], op);
        });
      });

      it('a subscribed query on ' + index + ' passes index and collection for an added doc', function(done) {
        var reads = this.reads;
        var writer = this.backend.connect().get('dogs', 'spot');
        var query = this.backend.connect().createSubscribeQuery(index, {}, null, function(err) {
          if (err) return done(err);
          reads.length = 0;
          query.once('insert', function() {
            expect(reads).to.deep.include(readSnapshot);
            done();
          });
          writer.create({name: 'spot'}, util.errorHandler(done));
        });
      });
    });
  });

  describe('reply', function() {
    beforeEach(function(done) {
      this.snapshot = {v: 1, type: 'json0', data: {age: 3}};
      this.backend.db.commit('dogs', 'fido', {v: 0, create: {}}, this.snapshot, null, done);
    });

    it('context has request and reply objects', function(done) {
      var snapshot = this.snapshot;
      this.backend.use('reply', function(replyContext, next) {
        if (replyContext.request.a !== 'qf') return next();
        expect(replyContext).to.have.property('action', 'reply');
        expect(replyContext.request).to.eql({a: 'qf', id: 1, c: 'dogs', q: {age: 3}});
        expect(replyContext.reply).to.eql({
          data: [{v: 1, data: snapshot.data, d: 'fido'}],
          extra: undefined,
          a: 'qf',
          id: 1
        });
        expect(replyContext).to.have.property('agent');
        expect(replyContext).to.have.property('backend');
        next();
      });

      var connection = this.backend.connect();
      connection.createFetchQuery('dogs', {age: 3}, null, function(err, results) {
        if (err) {
          return done(err);
        }
        expect(results).to.have.length(1);
        expect(results[0].data).to.eql(snapshot.data);
        done();
      });
    });

    it('can produce errors that get sent back to client', function(done) {
      var errorMessage = 'This is an error from reply middleware';
      this.backend.use('reply', function(replyContext, next) {
        if (replyContext.request.a !== 'f') return next();
        next(errorMessage);
      });
      var connection = this.backend.connect();
      var doc = connection.get('dogs', 'fido');
      doc.fetch(function(err) {
        expect(err).to.have.property('message', errorMessage);
        done();
      });
    });

    it('can make raw additions to query reply extra', function(done) {
      var snapshot = this.snapshot;
      this.backend.use('reply', function(replyContext, next) {
        expect(replyContext.request.a === 'qf');
        replyContext.reply.extra = replyContext.reply.extra || {};
        replyContext.reply.extra.replyMiddlewareValue = 'some value';
        next();
      });

      var connection = this.backend.connect();
      connection.createFetchQuery('dogs', {age: 3}, null, function(err, results, extra) {
        if (err) {
          return done(err);
        }
        expect(results).to.have.length(1);
        expect(results[0].data).to.eql(snapshot.data);
        expect(extra).to.eql({replyMiddlewareValue: 'some value'});
        done();
      });
    });
  });

  describe('submit lifecycle', function() {
    ['submit', 'apply', 'commit', 'afterWrite'].forEach(function(action) {
      it(action + ' gets options passed to backend.submit', function(done) {
        var doneAfter = util.callAfter(1, done);
        this.backend.use(action, function(request, next) {
          expect(request.options).eql({testOption: true});
          doneAfter();
          next();
        });
        var op = {create: {type: types.defaultType.uri}};
        var options = {testOption: true};
        var connection = this.backend.connect();
        var agent = connection.agent;
        this.backend.submit(agent, 'dogs', 'fido', op, options, doneAfter);
      });
    });
  });

  describe('access control', function() {
    function setupOpMiddleware(backend) {
      backend.use('apply', function(request, next) {
        request.priorAccountId = request.snapshot.data && request.snapshot.data.accountId;
        next();
      });
      backend.use('commit', function(request, next) {
        var accountId = (request.snapshot.data) ?
          // For created documents, get the accountId from the document data
          request.snapshot.data.accountId :
          // For deleted documents, get the accountId from before
          request.priorAccountId;
        // Store the accountId for the document on the op for efficient access control
        request.op.accountId = accountId;
        next();
      });
      backend.use('op', function(request, next) {
        if (request.op.accountId === request.agent.accountId) {
          return next();
        }
        var err = {message: 'op accountId does not match', code: 'ERR_OP_READ_FORBIDDEN'};
        return next(err);
      });
    }

    it('is possible to cache add additional top-level fields on ops for access control', function(done) {
      setupOpMiddleware(this.backend);
      var connection1 = this.backend.connect();
      var connection2 = this.backend.connect();
      connection2.agent.accountId = 'foo';

      // Fetching the snapshot here will cause subsequent fetches to get ops
      connection2.get('dogs', 'fido').fetch(function(err) {
        if (err) return done(err);
        var data = {accountId: 'foo', age: 2};
        connection1.get('dogs', 'fido').create(data, function(err) {
          if (err) return done(err);
          // This will go through the 'op' middleware and should pass
          connection2.get('dogs', 'fido').fetch(done);
        });
      });
    });

    it('op middleware can reject ops', function(done) {
      setupOpMiddleware(this.backend);
      var connection1 = this.backend.connect();
      var connection2 = this.backend.connect();
      connection2.agent.accountId = 'baz';

      // Fetching the snapshot here will cause subsequent fetches to get ops
      connection2.get('dogs', 'fido').fetch(function(err) {
        if (err) return done(err);
        var data = {accountId: 'foo', age: 2};
        connection1.get('dogs', 'fido').create(data, function(err) {
          if (err) return done(err);
          // This will go through the 'op' middleware and fail;
          connection2.get('dogs', 'fido').fetch(function(err) {
            expect(err.code).equal('ERR_OP_READ_FORBIDDEN');
            done();
          });
        });
      });
    });

    it('pubsub subscribe can check top-level fields for access control', function(done) {
      setupOpMiddleware(this.backend);
      var connection1 = this.backend.connect();
      var connection2 = this.backend.connect();
      connection2.agent.accountId = 'foo';

      // Fetching the snapshot here will cause subsequent fetches to get ops
      connection2.get('dogs', 'fido').subscribe(function(err) {
        if (err) return done(err);
        var data = {accountId: 'foo', age: 2};
        connection1.get('dogs', 'fido').create(data, function(err) {
          if (err) return done(err);
          // The subscribed op will go through the 'op' middleware and should pass
          connection2.get('dogs', 'fido').on('create', function() {
            done();
          });
        });
      });
    });
  });

  describe('extra information (x)', function() {
    var connection;
    var db;
    var doc;

    beforeEach(function(done) {
      connection = this.backend.connect();
      db = this.backend.db;
      doc = connection.get('dogs', 'fido');

      doc.create({name: 'fido'}, done);
      // Need to actively enable this feature
      doc.submitSource = true;
    });

    it('has the source in commit middleware', function(done) {
      this.backend.use('commit', function(request) {
        expect(request.extra).to.eql({source: 'trainer'});
        done();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], {source: 'trainer'}, errorHandler(done));
    });

    it('has the source in afterWrite middleware', function(done) {
      this.backend.use('afterWrite', function(request) {
        expect(request.extra).to.eql({source: 'trainer'});
        done();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], {source: 'trainer'}, errorHandler(done));
    });

    it('does not commit extra information to the database', function(done) {
      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], {source: 'trainer'}, function(error) {
        if (error) return done(error);
        var ops = db.ops.dogs.fido;
        ops.forEach(function(op) {
          expect('x' in op).to.be.false;
        });
        done();
      });
    });

    it('does not submit the source if it is disabled', function(done) {
      doc.submitSource = false;

      this.backend.use('commit', function(request) {
        expect('source' in request.extra).to.be.false;
        done();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], {source: 'trainer'}, errorHandler(done));
    });

    it('composes ops with the same source', function(done) {
      doc.submitSource = true;

      this.backend.use('commit', function(request) {
        expect(request.op.op).to.have.length(3);
        expect(request.extra).to.eql({source: {type: 'trainer'}});
        done();
      });

      var source = {type: 'trainer'};
      doc.submitOp([{p: ['tricks'], oi: []}], {source: source}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 0], li: 'fetch'}], {source: source}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 1], li: 'stay'}], {source: source}, errorHandler(done));
    });

    it('does not compose ops with the different sources', function(done) {
      doc.submitSource = true;

      this.backend.use('commit', function(request) {
        expect(request.op.op).to.have.length(2);
        expect(request.extra).to.eql({source: {type: 'trainer'}});
        done();
      });

      var source1 = {type: 'trainer'};
      var source2 = {type: 'owner'};
      doc.submitOp([{p: ['tricks'], oi: []}], {source: source1}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 0], li: 'fetch'}], {source: source1}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 1], li: 'stay'}], {source: source2}, errorHandler(done));
    });

    it('composes ops with different sources when disabled', function(done) {
      doc.submitSource = false;

      this.backend.use('commit', function(request) {
        expect(request.op.op).to.have.length(3);
        done();
      });

      doc.submitOp([{p: ['tricks'], oi: []}], {source: 'a'}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 0], li: 'fetch'}], {source: 'b'}, errorHandler(done));
      doc.submitOp([{p: ['tricks', 1], li: 'stay'}], {source: 'c'}, errorHandler(done));
    });
  });

  describe('retry', function() {
    var backend;
    var doc;
    var remoteDoc;

    beforeEach(function(done) {
      backend = this.backend;
      doc = backend.connect().get('dogs', 'fido');
      remoteDoc = backend.connect().get('dogs', 'fido');
      doc.create({age: 3}, function(error) {
        if (error) return done(error);
        remoteDoc.fetch(done);
      });
    });

    // Holds both ops in 'commit' until they've been applied to the same snapshot,
    // then commits the remote op first, so the local op loses the race and retries
    function forceRetry(callback) {
      var commitDoc;
      var commitRemoteDoc;
      backend.use('commit', function(request, next) {
        if (commitDoc && commitRemoteDoc) return next();
        if (request.op.src === doc.connection.id) commitDoc = next;
        else commitRemoteDoc = next;
        if (commitDoc && commitRemoteDoc) commitRemoteDoc();
      });

      remoteDoc.submitOp([{p: ['age'], na: 7}], function(error) {
        if (error) return callback(error);
        commitDoc();
      });
      doc.submitOp([{p: ['age'], na: 2}], callback);
    }

    it('is triggered between a lost commit and the next attempt', function(done) {
      var actions: string[] = [];
      ['submit', 'apply', 'commit', 'retry', 'afterWrite'].forEach(function(action) {
        backend.use(action, function(request, next) {
          if (request.op.src === doc.connection.id) actions.push(action);
          next();
        });
      });

      forceRetry(function(error) {
        if (error) return done(error);
        expect(actions).to.eql(['submit', 'apply', 'commit', 'retry', 'apply', 'commit', 'afterWrite']);
        expect(doc.data).to.eql({age: 12});
        done();
      });
    });

    it('has the number of retries so far', function(done) {
      var retries: any[] = [];
      backend.use('retry', function(request, next) {
        retries.push(request.retries);
        next();
      });

      forceRetry(function(error) {
        if (error) return done(error);
        expect(retries).to.eql([1]);
        done();
      });
    });

    it('is triggered after the failed attempt is reset', function(done) {
      backend.use('apply', function(request, next) {
        if (request.op.src === doc.connection.id && !request.retries) {
          request.$fixup([{p: ['age'], na: 1}]);
        }
        next();
      });
      var retryRequest;
      backend.use('retry', function(request, next) {
        retryRequest = {
          op: request.op.op,
          fixup: request.op.m.fixup,
          snapshot: request.snapshot,
          channels: request.channels
        };
        next();
      });

      forceRetry(function(error) {
        if (error) return done(error);
        expect(retryRequest).to.eql({
          op: [{p: ['age'], na: 2}],
          fixup: undefined,
          snapshot: null,
          channels: null
        });
        done();
      });
    });

    it('lets middleware reset state before the next attempt', function(done) {
      var snapshotsBeforeApply: any[] = [];
      backend.use('apply', function(request, next) {
        if (request.op.src !== doc.connection.id) return next();
        if (!request.snapshotBeforeApply) {
          request.snapshotBeforeApply = JSON.parse(JSON.stringify(request.snapshot.data));
        }
        snapshotsBeforeApply.push(request.snapshotBeforeApply);
        next();
      });
      backend.use('retry', function(request, next) {
        delete request.snapshotBeforeApply;
        next();
      });

      forceRetry(function(error) {
        if (error) return done(error);
        expect(snapshotsBeforeApply).to.eql([{age: 3}, {age: 10}]);
        done();
      });
    });

    it('is not triggered if the op commits first time', function(done) {
      var retry = sinon.spy(function(_request, next) {
        next();
      });
      backend.use('retry', retry);

      doc.submitOp([{p: ['age'], na: 2}], function(error) {
        if (error) return done(error);
        expect(retry).not.to.have.been.called;
        done();
      });
    });

    it('is not triggered once the op has used up its retries', function(done) {
      backend.maxSubmitRetries = 0;
      var retry = sinon.spy(function(_request, next) {
        next();
      });
      backend.use('retry', retry);

      forceRetry(function(error) {
        expect(error.code).to.equal(ERROR_CODE.ERR_MAX_SUBMIT_RETRIES_EXCEEDED);
        expect(retry).not.to.have.been.called;
        done();
      });
    });

    it('rejects the op with an error passed to next', function(done) {
      backend.use('retry', passError);
      forceRetry(getErrorTest(done));
    });
  });

  describe('$fixup', function() {
    var connection;
    var backend;
    var doc;

    beforeEach(function(done) {
      backend = this.backend;
      connection = backend.connect();
      doc = connection.get('dogs', 'fido');

      doc.create({name: 'fido'}, done);
    });

    it('applies a fixup op to the client that submitted it', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 1], li: 'stay'}]);
        next();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], function(error) {
        if (error) return done(error);
        expect(doc.data.tricks).to.eql(['fetch', 'stay']);
        expect(doc.version).to.equal(2);
        done();
      });
    });

    it('emits an op event for the fixup', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 1], li: 'stay'}]);
        next();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], errorHandler(done));

      doc.on('op', function() {
        expect(doc.data.tricks).to.eql(['fetch', 'stay']);
        done();
      });
    });

    it('passes the fixed up op to future middleware', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 1], li: 'stay'}]);
        next();
      });

      backend.use('apply', function(request, next) {
        expect(request.op.op).to.eql([
          {p: ['tricks'], oi: ['fetch']},
          {p: ['tricks', 1], li: 'stay'}
        ]);
        next();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], done);
    });

    it('applies the composed op to a remote client', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 1], li: 'stay'}]);
        next();
      });

      var remoteConnection = backend.connect();
      var remoteDoc = remoteConnection.get('dogs', 'fido');

      remoteDoc.subscribe(function(error) {
        if (error) return done(error);

        expect(remoteDoc.data).to.eql({name: 'fido'});

        remoteDoc.on('op batch', function() {
          expect(remoteDoc.data.tricks).to.eql(['fetch', 'stay']);
          expect(doc.version).to.equal(remoteDoc.version);
          done();
        });

        doc.submitOp([{p: ['tricks'], oi: ['fetch']}], errorHandler(done));
      });
    });

    it('transforms pending ops by the fixup for remote clients', function(done) {
      var applied = false;
      backend.use('apply', function(request, next) {
        if (applied) return next();
        applied = true;
        request.$fixup([{p: ['tricks', 0], li: 'stay'}]);
        next();
      });

      var remoteConnection = backend.connect();
      var remoteDoc = remoteConnection.get('dogs', 'fido');

      remoteDoc.subscribe(function(error) {
        if (error) return done(error);

        expect(remoteDoc.data).to.eql({name: 'fido'});

        remoteDoc.on('op batch', function() {
          if (remoteDoc.version !== 3) return;
          expect(remoteDoc.data.tricks).to.eql(['stay', 'fetch', 'sit']);
          expect(remoteDoc.data).to.eql(doc.data);
          done();
        });

        doc.preventCompose = true;
        doc.submitOp([{p: ['tricks'], oi: ['fetch']}], errorHandler(done));
        doc.submitOp([{p: ['tricks', 1], li: 'sit'}], errorHandler(done));
      });
    });

    it('transforms pending ops by the fixup for the local doc', function(done) {
      var applied = false;
      backend.use('apply', function(request, next) {
        if (applied) return next();
        applied = true;
        request.$fixup([{p: ['tricks', 0, 0], si: 'go '}]);
        next();
      });

      var remoteConnection = backend.connect();
      var remoteDoc = remoteConnection.get('dogs', 'fido');

      remoteDoc.subscribe(function(error) {
        if (error) return done(error);

        expect(remoteDoc.data).to.eql({name: 'fido'});

        remoteDoc.on('op batch', function() {
          if (remoteDoc.version !== 3) return;
          expect(remoteDoc.data.tricks).to.eql(['stay', 'go fetch']);
          expect(remoteDoc.data).to.eql(doc.data);
          done();
        });

        doc.preventCompose = true;
        doc.submitOp([{p: ['tricks'], oi: ['fetch', 'stay']}], errorHandler(done));
        doc.submitOp([{p: ['tricks', 0], lm: 1}], errorHandler(done));
      });
    });

    it('transforms a pending op by multiple fixups', function(done) {
      var applied = false;
      backend.use('apply', function(request, next) {
        if (applied) return next();
        applied = true;
        request.$fixup([{p: ['tricks', 0], li: 'sit'}]);
        request.$fixup([{p: ['tricks', 0], li: 'stay'}]);
        next();
      });

      var remoteConnection = backend.connect();
      var remoteDoc = remoteConnection.get('dogs', 'fido');

      remoteDoc.subscribe(function(error) {
        if (error) return done(error);

        expect(remoteDoc.data).to.eql({name: 'fido'});

        remoteDoc.on('op batch', function() {
          if (remoteDoc.version !== 3) return;
          expect(remoteDoc.data.tricks).to.eql(['stay', 'sit', 'fetch', 'lie down']);
          expect(remoteDoc.data).to.eql(doc.data);
          done();
        });

        doc.preventCompose = true;
        doc.submitOp([{p: ['tricks'], oi: ['fetch']}], errorHandler(done));
        doc.submitOp([{p: ['tricks', 1], li: 'lie down'}], errorHandler(done));
      });
    });

    it('transforms multiple pending ops by a fixup', function(done) {
      var applied = false;
      backend.use('apply', function(request, next) {
        if (applied) return next();
        applied = true;
        request.$fixup([{p: ['tricks', 0], li: 'stay'}]);
        next();
      });

      var remoteConnection = backend.connect();
      var remoteDoc = remoteConnection.get('dogs', 'fido');

      remoteDoc.subscribe(function(error) {
        if (error) return done(error);

        expect(remoteDoc.data).to.eql({name: 'fido'});

        remoteDoc.on('op batch', function() {
          if (remoteDoc.version !== 4) return;
          expect(remoteDoc.data.tricks).to.eql(['stay', 'fetch', 'sit', 'roll over']);
          expect(remoteDoc.data).to.eql(doc.data);
          done();
        });

        doc.preventCompose = true;
        doc.submitOp([{p: ['tricks'], oi: ['fetch']}], errorHandler(done));
        doc.submitOp([{p: ['tricks', 1], li: 'sit'}], errorHandler(done));
        doc.submitOp([{p: ['tricks', 2], li: 'roll over'}], errorHandler(done));
      });
    });

    it('applies a fixup to a creation op', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['goodBoy'], oi: true}]);
        next();
      });

      doc = connection.get('dogs', 'rover');
      doc.create({name: 'rover'}, function(error) {
        if (error) return done(error);
        expect(doc.data.goodBoy).to.be.true;
        done();
      });
    });

    it('throws an error if trying to fixup a deletion', function(done) {
      backend.use('apply', function(request, next) {
        var error;
        try {
          request.$fixup([{p: ['tricks', 0], oi: ['stay']}]);
        } catch (e) {
          error = e;
        }
        next(error);
      });

      doc.del(function(error) {
        expect(error.code).to.equal(ERROR_CODE.ERR_CANNOT_FIXUP_DELETION);
        done();
      });
    });

    it('throws an error if trying to fixup in commit middleware', function(done) {
      backend.use('commit', function(request, next) {
        var error;
        try {
          request.$fixup([{p: ['tricks', 0], oi: ['stay']}]);
        } catch (e) {
          error = e;
        }
        next(error);
      });

      doc.submitOp([{p: ['goodBoy'], oi: true}], function(error) {
        expect(error.code).to.equal(ERROR_CODE.ERR_FIXUP_IS_ONLY_VALID_ON_APPLY);
        done();
      });
    });

    it('retry fixup', function(done) {
      var flush;
      backend.use('apply', function(request, next) {
        expect(request.op.m.fixup).to.be.undefined;
        if (flush) return next();
        flush = function() {
          request.$fixup([{p: ['name', 0], si: 'fixup'}]);
          next();
        };
      });

      doc.subscribe(function(error) {
        if (error) return done(error);

        var remoteConnection = backend.connect();
        var remoteDoc = remoteConnection.get('dogs', 'fido');

        doc.submitOp([{p: ['name', 0], si: 'foo'}], function(error) {
          if (error) return done(error);
          expect(doc.data).to.eql({});
          done();
        });

        remoteDoc.subscribe(function(error) {
          if (error) return done(error);
          remoteDoc.submitOp([{p: ['name'], od: 'fido'}], errorHandler(done));
        });

        doc.once('op', function(op, source) {
          if (source) return;
          expect(doc.data).to.eql({});
          flush();
        });
      });
    });

    it('fixup that ignores no-op', function(done) {
      var flush;
      backend.use('apply', function(request, next) {
        if (request.op.src !== connection.id) return next();
        if (flush) {
          request.$fixup([{p: ['name'], oi: 'fixup'}]);
          return next();
        }
        flush = function() {
          request.$fixup([{p: ['name', 0], si: 'fixup'}]);
          next();
        };
      });

      doc.subscribe(function(error) {
        if (error) return done(error);

        var remoteConnection = backend.connect();
        var remoteDoc = remoteConnection.get('dogs', 'fido');

        var count = 0;
        var callback = function() {
          count++;
          if (count !== 2) return;
          expect(doc.data).to.eql({name: 'fixup'});
          expect(remoteDoc.data).to.eql(doc.data);
          expect(doc.version).to.equal(remoteDoc.version);
          done();
        };

        doc.submitOp([{p: ['name', 0], si: 'foo'}], function(error) {
          if (error) return done(error);
          callback();
        });

        remoteDoc.on('op', function(op, source) {
          if (source) return;
          callback();
        });

        remoteDoc.subscribe(function(error) {
          if (error) return done(error);
          remoteDoc.submitOp([{p: ['name'], od: 'fido'}], errorHandler(done));
        });

        doc.once('op', function(op, source) {
          if (source) return;
          expect(doc.data).to.eql({});
          flush();
        });
      });
    });

    it('applies the fixup once when the submit is retried', function(done) {
      var remoteDoc = backend.connect().get('dogs', 'fido');

      doc.submitOp([{p: ['fixups'], oi: 0}], function(error) {
        if (error) return done(error);
        remoteDoc.fetch(function(error) {
          if (error) return done(error);

          backend.use('apply', function(request, next) {
            request.$fixup([{p: ['fixups'], na: 1}]);
            next();
          });

          var commitDoc;
          var commitRemoteDoc;
          backend.use('commit', function(request, next) {
            // Once we've forced the race, let the retry through untouched
            if (commitDoc && commitRemoteDoc) return next();
            if (request.op.src === doc.connection.id) commitDoc = next;
            else commitRemoteDoc = next;
            // Both ops have now been applied to the same snapshot, so
            // committing one of them will force the other to retry
            if (commitDoc && commitRemoteDoc) commitDoc();
          });

          doc.submitOp([{p: ['name', 0], si: 'a'}], function(error) {
            if (error) return done(error);
            commitRemoteDoc();
          });

          remoteDoc.submitOp([{p: ['name', 0], si: 'b'}], function(error) {
            if (error) return done(error);
            backend.db.getSnapshot('dogs', 'fido', null, null, function(error, snapshot) {
              if (error) return done(error);
              expect(snapshot.data.fixups).to.equal(2);
              expect(snapshot.data).to.eql(remoteDoc.data);
              expect(snapshot.v).to.equal(remoteDoc.version);
              done();
            });
          });
        });
      });
    });

    it('applies the fixup once when a create is retried', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['fixups'], na: 1}]);
        next();
      });

      // A create can only be retried if the database reports a failed commit
      // without another op having landed, since a create that loses a genuine
      // race is rejected during transform
      var commit = backend.db.commit;
      var lostRace = false;
      sinon.stub(backend.db, 'commit').callsFake(
        function(this: unknown, collection, id, op, snapshot, options, callback: any) {
          if (lostRace) return commit.call(this, collection, id, op, snapshot, options, callback);
          lostRace = true;
          process.nextTick(callback, null, false);
        }
      );

      doc = connection.get('dogs', 'rover');
      doc.create({name: 'rover', fixups: 0}, function(error) {
        if (error) return done(error);
        backend.db.getSnapshot('dogs', 'rover', null, null, function(error, snapshot) {
          if (error) return done(error);
          expect(snapshot.data.fixups).to.equal(1);
          expect(snapshot.data).to.eql(doc.data);
          done();
        });
      });
    });

    it('applies two fixups', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 0], li: 'sit'}]);
        next();
      });

      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['tricks', 0], li: 'stay'}]);
        next();
      });

      doc.submitOp([{p: ['tricks'], oi: ['fetch']}], function(error) {
        if (error) return done(error);
        expect(doc.data.tricks).to.eql(['stay', 'sit', 'fetch']);
        done();
      });
    });

    it('rolls the doc back if the fixup cannot be applied', function(done) {
      backend.use('apply', function(request, next) {
        request.$fixup([{p: ['stay'], oi: true}]);
        next();
      });

      backend.use('reply', function(request, next) {
        if (request.reply[ACTIONS.fixup]) {
          // Deliberately overwrite our fixup op to trigger a client rollback
          request.reply[ACTIONS.fixup][0].op = [{p: ['fetch'], ld: 'bad'}];
        }
        next();
      });

      sinon.spy(doc, '_fetch');

      doc.submitOp([{p: ['fetch'], oi: true}], function(error) {
        expect(error).to.be.ok;
        expect(doc._fetch.calledOnce).to.be.true;
        done();
      });
    });

    describe('no compose', function() {
      var originalCompose;

      beforeEach(function() {
        originalCompose = types.defaultType.compose;
        delete types.defaultType.compose;
      });

      afterEach(function() {
        types.defaultType.compose = originalCompose.bind(types.defaultType);
      });

      it('throws an error if trying to compose on a type that does not support it', function(done) {
        backend.use('apply', function(request, next) {
          var error;
          try {
            request.$fixup([{p: ['tricks', 0], oi: ['stay']}]);
          } catch (e) {
            error = e;
          }
          next(error);
        });

        doc.submitOp([{p: ['goodBoy'], oi: true}], function(error) {
          expect(error.code).to.equal(ERROR_CODE.ERR_TYPE_DOES_NOT_SUPPORT_COMPOSE);
          done();
        });
      });
    });
  });
});
