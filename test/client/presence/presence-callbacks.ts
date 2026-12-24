import Backend = require('../../../lib/backend');
import {expect} from 'chai';
import async = require('async');
import types = require('../../../lib/types');
import presenceTestType = require('./presence-test-type');
import ShareDBError = require('../../../lib/error');
types.register(presenceTestType.type);

describe('Presence callbacks', function() {
  var backend;
  var connection;

  function setUp(options, done) {
    backend = new Backend(options);
    connection = backend.connect();
    connection.once('connected', function() {
      done();
    });
  }

  afterEach(function(done) {
    connection.close();
    backend.close(done);
  });

  describe('presence disabled on the server', function() {
    beforeEach(function(done) {
      setUp({}, done);
    });

    it('calls back subscribe() with an error', function(done) {
      connection.getPresence('channel').subscribe(function(error) {
        expect(error!.code).to.equal(ShareDBError.CODES.ERR_PRESENCE_NOT_ENABLED);
        done();
      });
    });

    it('calls back submit() and send() with an error', function(done) {
      var localPresence = connection.getPresence('channel').create('id');
      async.series([
        function(next) {
          localPresence.submit({index: 1}, function(error) {
            expect(error!.code).to.equal(ShareDBError.CODES.ERR_PRESENCE_NOT_ENABLED);
            next();
          });
        },
        function(next) {
          localPresence.send(function(error) {
            expect(error!.code).to.equal(ShareDBError.CODES.ERR_PRESENCE_NOT_ENABLED);
            next();
          });
        }
      ], done);
    });

    it('can destroy a local presence', function(done) {
      connection.getPresence('channel').create('id').destroy(done);
    });

    it('can destroy a presence after a failed subscribe', function(done) {
      var presence = connection.getPresence('channel');
      presence.create('id');
      presence.subscribe(function() {
        presence.destroy(done);
      });
    });
  });

  describe('destroyed local presence', function() {
    var presence;
    var localPresence;

    beforeEach(function(done) {
      setUp({presence: true}, function() {
        presence = connection.getPresence('channel');
        localPresence = presence.create('id');
        done();
      });
    });

    it('calls back both of two concurrent destroys', function(done) {
      async.parallel([
        function(next) {
          localPresence.destroy(next);
        },
        function(next) {
          localPresence.destroy(next);
        }
      ], done);
    });

    it('calls back presence.destroy() and a concurrent local destroy()', function(done) {
      async.parallel([
        function(next) {
          presence.destroy(next);
        },
        function(next) {
          localPresence.destroy(next);
        }
      ], done);
    });

    it('calls back a submit() made while destroying', function(done) {
      async.parallel([
        function(next) {
          localPresence.destroy(next);
        },
        function(next) {
          localPresence.submit({index: 1}, next);
        }
      ], done);
    });

    it('calls back submit() with an error after destroying', function(done) {
      localPresence.destroy(function() {
        localPresence.submit({index: 1}, function(error) {
          expect(error!.code).to.equal(ShareDBError.CODES.ERR_PRESENCE_DESTROYED);
          done();
        });
      });
    });

    it('calls back destroy() again after destroying', function(done) {
      localPresence.destroy(function() {
        localPresence.destroy(done);
      });
    });
  });

  describe('queued document presence discarded on reload', function() {
    var doc;
    var localPresence;

    beforeEach(function(done) {
      setUp({presence: true}, function() {
        doc = connection.get('books', 'northern-lights');
        doc.create('North Lights', presenceTestType.type.name, function(error) {
          if (error) return done(error);
          localPresence = connection.getDocPresence('books', 'northern-lights').create('id');
          done();
        });
      });
    });

    it('calls back submit() with an error', function(done) {
      // A pending op keeps the presence queued
      doc.submitOp({index: 0, value: 'The '});
      localPresence.submit({index: 1}, function(error) {
        expect(error!.code).to.equal(ShareDBError.CODES.ERR_DOC_IN_HARD_ROLLBACK);
        done();
      });
      doc._hardRollback(new ShareDBError('ERR_TEST', 'rejected'));
      doc.on('error', function() {});
    });
  });
});
