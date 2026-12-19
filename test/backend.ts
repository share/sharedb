import Backend = require('../lib/backend');
import MemoryDB = require('../lib/db/memory');
import BasicQueryableMemoryDB = require('./BasicQueryableMemoryDB');
import {expect} from 'chai';
import sinon = require('sinon');
import logger = require('../lib/logger');

describe('Backend', function() {
  var backend;

  afterEach(function(done) {
    backend.close(done);
  });

  describe('options', function() {
    describe('errorHandler', function() {
      it('logs by default', function() {
        backend = new Backend();
        var error = new Error('foo');
        sinon.spy(logger, 'error');
        backend.errorHandler(error);
        expect((logger.error as sinon.SinonSpy).callCount).to.equal(1);
      });

      it('overrides with another function', function() {
        var handler = sinon.spy();
        backend = new Backend({errorHandler: handler});
        var error = new Error('foo');
        backend.errorHandler(error);
        expect(handler.callCount).to.equal(1);
      });
    });

    describe('extraDbs', function() {
      var archive;

      beforeEach(function() {
        archive = new MemoryDB();
        backend = new Backend({extraDbs: {archive: archive}});
      });

      ['createFetchQuery', 'createSubscribeQuery'].forEach(function(method) {
        it(method + ' queries the extra DB named by the db option', function(done) {
          var query = sinon.spy(archive, 'query');
          backend.connect()[method]('books', {}, {db: 'archive'}, function(error) {
            if (error) return done(error);
            expect(query).to.have.been.calledWith('books');
            done();
          });
        });

        ['constructor', '__proto__', {toString: 1}].forEach(function(badValue) {
          it(method + ' errors if the db option is ' + JSON.stringify(badValue), function(done) {
            backend.connect()[method]('books', {}, {db: badValue}, function(error) {
              expect(error).to.include({code: 'ERR_DATABASE_ADAPTER_NOT_FOUND'});
              done();
            });
          });

          it(method + ' errors if middleware sets the db option to ' + JSON.stringify(badValue), function(done) {
            backend.use('query', function(request, next) {
              request.options.db = badValue;
              process.nextTick(next);
            });
            backend.connect()[method]('books', {}, null, function(error) {
              expect(error).to.include({code: 'ERR_DATABASE_ADAPTER_NOT_FOUND'});
              done();
            });
          });
        });
      });

      describe('that only implement some DB methods', function() {
        var REQUIRED_TO_SUBSCRIBE = ['canPollDoc', 'skipPoll', 'queryPoll', 'getSnapshotBulk'];
        var REQUIRED_TO_POLL_DOC = ['queryPollDoc', 'getSnapshot'];
        var ALL_METHODS = REQUIRED_TO_SUBSCRIBE.concat(REQUIRED_TO_POLL_DOC);
        var POLLABLE_BY_DOC = {};
        var NOT_POLLABLE_BY_DOC = {sort: [['title', 1]]};

        function allMethodsExcept(missing) {
          return ALL_METHODS.filter(function(method) {
            return method !== missing;
          });
        }

        function connectWithExtraDb(methods, properties?) {
          var db = new BasicQueryableMemoryDB(undefined);
          var partial = Object.assign({}, properties);
          ['query', 'close'].concat(methods).forEach(function(method) {
            partial[method] = db[method].bind(db);
          });
          backend = new Backend({db: db, extraDbs: {partial: partial}});
          return backend.connect();
        }

        function expectSubscribeUnsupported(connection, options, done) {
          connection.createSubscribeQuery('books', {}, Object.assign({db: 'partial'}, options), function(error) {
            expect(error).to.include({code: 'ERR_DATABASE_DOES_NOT_SUPPORT_SUBSCRIBE'});
            done();
          });
        }

        function expectInsertAfterCreate(connection, dbQuery, done) {
          var query = connection.createSubscribeQuery('books', dbQuery, {db: 'partial'}, function(error) {
            if (error) return done(error);
            query.on('insert', function(docs) {
              expect(docs).to.have.length(1);
              expect(docs[0].data).to.eql({title: '1984'});
              done();
            });
            connection.get('books', '1984').create({title: '1984'});
          });
          query.on('error', done);
        }

        it('fetches a query with only query() and close()', function(done) {
          connectWithExtraDb([]).createFetchQuery('books', {}, {db: 'partial'}, function(error, results) {
            if (error) return done(error);
            expect(results).to.eql([]);
            done();
          });
        });

        it('errors when subscribing with only query() and close()', function(done) {
          expectSubscribeUnsupported(connectWithExtraDb([]), null, done);
        });

        it('errors when resubscribing with only query() and close()', function(done) {
          expectSubscribeUnsupported(connectWithExtraDb([]), {results: []}, done);
        });

        REQUIRED_TO_SUBSCRIBE.forEach(function(missing) {
          it('errors when subscribing without ' + missing + '()', function(done) {
            expectSubscribeUnsupported(connectWithExtraDb(allMethodsExcept(missing)), null, done);
          });
        });

        it('errors when subscribing with disableSubscribe set', function(done) {
          expectSubscribeUnsupported(connectWithExtraDb(ALL_METHODS, {disableSubscribe: true}), null, done);
        });

        it('subscribes without queryPollDoc() and getSnapshot() if canPollDoc() returns false', function(done) {
          expectInsertAfterCreate(connectWithExtraDb(REQUIRED_TO_SUBSCRIBE), NOT_POLLABLE_BY_DOC, done);
        });

        REQUIRED_TO_POLL_DOC.forEach(function(missing) {
          it('polls the whole query without ' + missing + '() if canPollDoc() returns true', function(done) {
            expectInsertAfterCreate(connectWithExtraDb(allMethodsExcept(missing)), POLLABLE_BY_DOC, done);
          });
        });

        REQUIRED_TO_POLL_DOC.forEach(function(missing) {
          it('errors if queryPollDoc() is called on the emitter without ' + missing + '()', function(done) {
            var connection = connectWithExtraDb(allMethodsExcept(missing));
            backend.querySubscribe(connection.agent, 'books', {}, {db: 'partial'}, function(error, emitter) {
              if (error) return done(error);
              emitter.queryPollDoc('1984', function(error) {
                expect(error).to.include({code: 'ERR_DATABASE_METHOD_NOT_IMPLEMENTED'});
                done();
              });
            });
          });
        });

        it('polls only the changed doc with every method if canPollDoc() returns true', function(done) {
          var connection = connectWithExtraDb(ALL_METHODS);
          var queryPoll = sinon.spy(backend.extraDbs.partial, 'queryPoll');
          var queryPollDoc = sinon.spy(backend.extraDbs.partial, 'queryPollDoc');
          expectInsertAfterCreate(connection, POLLABLE_BY_DOC, function(error) {
            if (error) return done(error);
            expect(queryPollDoc).to.have.been.calledOnce;
            expect(queryPoll).not.to.have.been.called;
            done();
          });
        });
      });
    });
  });

  describe('a simple document', function() {
    var agent = {
      custom: {
        foo: 'bar'
      }
    };
    var fetchOptions = {
      snapshotOptions: {
        fizz: 'buzz'
      }
    };

    beforeEach(function() {
      backend = new Backend();
    });

    beforeEach(function(done) {
      var doc = backend.connect().get('books', '1984');
      doc.create({title: '1984'}, function(error) {
        if (error) return done(error);
        doc.submitOp({p: ['author'], oi: 'George Orwell'}, done);
      });
    });

    describe('getOps', function() {
      it('fetches all the ops', function(done) {
        backend.getOps(agent, 'books', '1984', 0, null, function(error, ops) {
          if (error) return done(error);
          expect(ops).to.have.length(2);
          expect(ops[0].create.data).to.eql({title: '1984'});
          expect(ops[1].op).to.eql([{p: ['author'], oi: 'George Orwell'}]);
          done();
        });
      });

      it('fetches the ops with metadata', function(done) {
        var options = {
          opsOptions: {metadata: true}
        };
        backend.getOps(agent, 'books', '1984', 0, null, options, function(error, ops) {
          if (error) return done(error);
          expect(ops).to.have.length(2);
          expect(ops[0].m).to.be.ok;
          expect(ops[1].m).to.be.ok;
          done();
        });
      });

      it('passes agent.custom and snapshot options to db', function(done) {
        var options = {
          opsOptions: {metadata: true}
        };
        var getOpsSpy = sinon.spy(backend.db, 'getOps');
        backend.getOps(agent, 'books', '1984', 0, null, options, function(error) {
          if (error) return done(error);
          expect(getOpsSpy.getCall(0).args[4]).to.deep.equal({
            agentCustom: agent.custom,
            metadata: true
          });
          done();
        });
      });
    });

    describe('getOpsBulk', function() {
      it('fetches all the ops', function(done) {
        backend.getOpsBulk(agent, 'books', {
          1984: 0
        }, {
          1984: null
        }, null, function(error, opsPerDoc) {
          if (error) return done(error);
          var ops = opsPerDoc['1984'];
          expect(ops).to.have.length(2);
          expect(ops[0].create.data).to.eql({title: '1984'});
          expect(ops[1].op).to.eql([{p: ['author'], oi: 'George Orwell'}]);
          done();
        });
      });

      it('fetches the ops with metadata', function(done) {
        var options = {
          opsOptions: {metadata: true}
        };
        backend.getOpsBulk(agent, 'books', {
          1984: 0
        }, {
          1984: null
        }, options, function(error, opsPerDoc) {
          if (error) return done(error);
          var ops = opsPerDoc['1984'];
          expect(ops).to.have.length(2);
          expect(ops[0].m).to.be.ok;
          expect(ops[1].m).to.be.ok;
          done();
        });
      });

      it('passes agent.custom and snapshot options to db', function(done) {
        var options = {
          opsOptions: {metadata: true}
        };
        var getOpsBulkSpy = sinon.spy(backend.db, 'getOpsBulk');
        backend.getOpsBulk(agent, 'books', {
          1984: 0
        }, {
          1984: null
        }, options, function(error) {
          if (error) return done(error);
          expect(getOpsBulkSpy.getCall(0).args[3]).to.deep.equal({
            agentCustom: agent.custom,
            metadata: true
          });
          done();
        });
      });
    });

    describe('fetch', function() {
      it('fetches the document', function(done) {
        backend.fetch(agent, 'books', '1984', function(error, doc) {
          if (error) return done(error);
          expect(doc.data).to.eql({
            title: '1984',
            author: 'George Orwell'
          });
          done();
        });
      });

      it('fetches the document with metadata', function(done) {
        var options = {
          snapshotOptions: {metadata: true}
        };
        backend.fetch(agent, 'books', '1984', options, function(error, doc) {
          if (error) return done(error);
          expect(doc.m).to.be.ok;
          done();
        });
      });

      it('passes agent.custom and snapshot options to db', function(done) {
        var getSnapshotSpy = sinon.spy(backend.db, 'getSnapshot');
        backend.fetch(agent, 'books', '1984', fetchOptions, function(error) {
          if (error) return done(error);
          expect(getSnapshotSpy.args[0][3]).to.deep.equal({
            agentCustom: agent.custom,
            fizz: 'buzz'
          });
          done();
        });
      });
    });

    describe('fetchBulk', function() {
      it('passes agent.custom and snapshot options to db', function(done) {
        var getSnapshotBulkSpy = sinon.spy(backend.db, 'getSnapshotBulk');
        backend.fetchBulk(agent, 'books', ['1984'], fetchOptions, function(error) {
          if (error) return done(error);
          expect(getSnapshotBulkSpy.getCall(0).args[3]).to.deep.equal({
            agentCustom: agent.custom,
            fizz: 'buzz'
          });
          done();
        });
      });
    });

    describe('subscribe', function() {
      it('subscribes to the document', function(done) {
        backend.subscribe(agent, 'books', '1984', null, function(error, stream, snapshot) {
          if (error) return done(error);
          expect(stream.open).to.equal(true);
          expect(snapshot.data).to.eql({
            title: '1984',
            author: 'George Orwell'
          });
          var op = {op: [{p: ['publication'], oi: 1949}]};
          stream.on('data', function(data) {
            expect(data.op).to.eql(op.op);
            done();
          });
          backend.submit(agent, 'books', '1984', op, null, function(error) {
            if (error) return done(error);
          });
        });
      });

      it('does not support subscribing to the document with options', function(done) {
        var options = {
          opsOptions: {metadata: true}
        };
        backend.subscribe(agent, 'books', '1984', null, options, function(error) {
          expect(error.code).to.equal('ERR_DATABASE_METHOD_NOT_IMPLEMENTED');
          done();
        });
      });
    });

    describe('querySubscribe', function() {
      describe('when one subscribe fails', function() {
        var finishSubscribe;

        beforeEach(function() {
          finishSubscribe = {};
          backend.pubsub._subscribe = function(channel, callback) {
            finishSubscribe[channel] = callback;
          };
          backend.use('query', function(request, next) {
            request.channels = ['bad', 'other'];
            next();
          });
        });

        it('destroys streams that subscribed before the failure', function(done) {
          backend.querySubscribe(agent, 'books', {}, {}, function(error) {
            expect(error.message).to.equal('subscribe failed');
            expect(backend.pubsub.streamsCount).to.equal(0);
            done();
          });
          finishSubscribe.other();
          finishSubscribe.bad(new Error('subscribe failed'));
        });

        it('destroys streams that subscribe after the failure', function(done) {
          backend.querySubscribe(agent, 'books', {}, {}, function(error) {
            expect(error.message).to.equal('subscribe failed');
            finishSubscribe.other();
            expect(backend.pubsub.streamsCount).to.equal(0);
            done();
          });
          finishSubscribe.bad(new Error('subscribe failed'));
        });

        it('reports only the first channel failure', function() {
          var callback = sinon.spy();
          var error = new Error('subscribe failed');
          backend.querySubscribe(agent, 'books', {}, {}, callback);
          finishSubscribe.bad(error);
          finishSubscribe.other(new Error('another failure'));
          expect(callback).to.have.been.calledOnceWithExactly(error);
        });
      });
    });

    describe('subscribeBulk', function() {
      it('only subscribes once to a duplicated id', function(done) {
        backend.subscribeBulk(agent, 'books', ['1984', '1984'], function(error, streams) {
          if (error) return done(error);
          expect(Object.keys(streams)).to.eql(['1984']);
          expect(backend.pubsub.streamsCount).to.equal(1);
          done();
        });
      });

      describe('when one subscribe fails', function() {
        var finishSubscribe;

        beforeEach(function() {
          finishSubscribe = {};
          backend.pubsub._subscribe = function(channel, callback) {
            finishSubscribe[channel] = callback;
          };
        });

        it('destroys streams that subscribed before the failure', function(done) {
          backend.subscribeBulk(agent, 'books', ['1984', 'bad'], function(error) {
            expect(error.message).to.equal('subscribe failed');
            expect(backend.pubsub.streamsCount).to.equal(0);
            done();
          });
          finishSubscribe['books.1984']();
          finishSubscribe['books.bad'](new Error('subscribe failed'));
        });

        it('destroys streams that subscribe after the failure', function(done) {
          backend.subscribeBulk(agent, 'books', ['1984', 'bad'], function(error) {
            expect(error.message).to.equal('subscribe failed');
            finishSubscribe['books.1984']();
            expect(backend.pubsub.streamsCount).to.equal(0);
            done();
          });
          finishSubscribe['books.bad'](new Error('subscribe failed'));
        });
      });
    });

    describe('submitRequestEnd', function() {
      it('emits after write', function(done) {
        var afterWriteCalled = false;

        backend.use(backend.MIDDLEWARE_ACTIONS.afterWrite, function(request, next) {
          afterWriteCalled = true;
          next();
        });

        backend.on('submitRequestEnd', function(error, request) {
          expect(error).not.to.be.ok;
          expect(request).to.be.ok;
          expect(afterWriteCalled).to.be.true;
          done();
        });

        var op = {op: [{p: ['publicationYear'], oi: 1949}]};
        backend.submit(agent, 'books', '1984', op, null, function(error) {
          if (error) done(error);
        });
      });

      it('emits after an error is raised in the middleware', function(done) {
        backend.use(backend.MIDDLEWARE_ACTIONS.submit, function(request, next) {
          next(new Error());
        });

        backend.on('submitRequestEnd', function(error, request) {
          expect(error).to.be.ok;
          expect(request).to.be.ok;
          done();
        });

        var op = {op: [{p: ['publicationYear'], oi: 1949}]};
        backend.submit(agent, 'books', '1984', op, null, function() {
          // Swallow the error
        });
      });
    });
  });
});
