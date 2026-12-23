import Backend = require('../lib/backend');
import Query = require('../lib/client/query');
import util = require('../lib/util');
import {ACTIONS} from '../lib/message-actions';
import childProcess = require('child_process');
import path = require('path');
import {expect} from 'chai';
import sinon = require('sinon');
import {type as presenceTestType} from './client/presence/presence-test-type';
import types = require('../lib/types');

types.register(presenceTestType);

describe('promises', function() {
  it('is enabled by importing lib/promises', function() {
    const script = `
      const Backend = require('./lib');
      const doc = new Backend().connect().get('dogs', 'fido');
      const before = doc.fetch();
      require('./lib/promises');
      const after = doc.fetch();
      console.log(before === undefined, after instanceof Promise);
      after.then(() => console.log('fetched'));
    `;
    const output = childProcess.execFileSync(process.execPath, ['-e', script], {cwd: path.join(__dirname, '..')});
    expect(output.toString()).to.equal('true true\nfetched\n');
  });

  it('returns undefined without a callback when not enabled', function(done) {
    const doc = new Backend().connect().get('dogs', 'fido');
    expect(doc.create({name: 'fido'})).to.be.undefined;
    doc.whenNothingPending(done);
  });

  describe('enabled', function() {
    let backend;
    let connection;
    let doc;
    let agent;
    let onUnhandledRejection;

    beforeEach(async function() {
      onUnhandledRejection = sinon.spy();
      process.on('unhandledRejection', onUnhandledRejection);
      util.setPromisesEnabled(true);
      backend = new Backend({presence: true, doNotForwardSendPresenceErrorsToClient: true});
      connection = backend.connect();
      agent = connection.agent;
      doc = connection.get('dogs', 'fido');
      await doc.create({name: 'fido'});
    });

    afterEach(async function() {
      connection.close();
      await backend.close();
      util.setPromisesEnabled(false);
      await new Promise(setImmediate);
      process.off('unhandledRejection', onUnhandledRejection);
      expect(onUnhandledRejection).not.to.have.been.called;
    });

    function rejectMessages(messageAction) {
      backend.use('receive', function(context, next) {
        next(context.data.a === messageAction ? new Error('Rejected') : null);
      });
    }

    async function expectRejection(promise, message) {
      let error: any;
      try {
        await promise;
      } catch (caught) {
        error = caught;
      }
      expect(error).to.have.property('message', message);
    }

    async function expectErrorEvent(emitter, message, action) {
      const emitted = new Promise<Error>(function(resolve) {
        emitter.once('error', resolve);
      });
      action();
      expect((await emitted).message).to.equal(message);
    }

    describe('Doc', function() {
      it('resolves create(), submitOp() and del()', async function() {
        const doc = connection.get('dogs', 'rover');
        await doc.create({name: 'rover'}, 'json0', {source: 'test'});
        expect(doc.version).to.equal(1);
        await doc.submitOp({p: ['age'], oi: 3}, {source: 'test'});
        expect(doc.version).to.equal(2);
        await doc.del({source: 'test'});
        expect(doc.version).to.equal(3);
      });

      it('passes options through to events', async function() {
        const sources: any[] = [];
        const doc = connection.get('dogs', 'rover');
        doc.on('create', (source) => sources.push(source));
        doc.on('op', (op, source) => sources.push(source));
        doc.on('del', (data, source) => sources.push(source));
        await doc.create({}, null, {source: 'a'});
        await doc.submitOp({p: ['age'], oi: 3}, {source: 'b'});
        await doc.del({source: 'c'});
        expect(sources).to.eql(['a', 'b', 'c']);
      });

      it('resolves fetch(), subscribe() and unsubscribe()', async function() {
        const doc = backend.connect().get('dogs', 'fido');
        await doc.fetch();
        expect(doc.data).to.eql({name: 'fido'});
        await doc.subscribe();
        expect(doc.subscribed).to.be.true;
        await doc.unsubscribe();
        expect(doc.subscribed).to.be.false;
      });

      it('resolves ingestSnapshot()', async function() {
        const doc = connection.get('dogs', 'rover');
        await doc.ingestSnapshot({v: 1, type: 'json0', data: {name: 'rover'}});
        expect(doc.data).to.eql({name: 'rover'});
      });

      it('resolves whenNothingPending()', async function() {
        const create = connection.get('dogs', 'rover').create({});
        const doc = connection.get('dogs', 'rover');
        await doc.whenNothingPending();
        expect(doc.hasPending()).to.be.false;
        await create;
      });

      it('resolves destroy()', async function() {
        await doc.destroy();
        expect(connection.getExisting('dogs', 'fido')).to.be.undefined;
      });

      it('rejects instead of emitting an error', async function() {
        const onError = sinon.spy();
        doc.on('error', onError);
        rejectMessages(ACTIONS.fetch);
        await expectRejection(doc.fetch(), 'Rejected');
        await expectRejection(doc.create({}), 'Document already exists');
        await doc.del();
        await expectRejection(doc.del(), 'Document does not exist');
        await expectRejection(
          doc.submitOp([]),
          'Cannot submit op. Document has not been created. dogs.fido'
        );
        await expectRejection(doc.ingestSnapshot({}), 'Missing version in ingested snapshot. dogs.fido');
        expect(onError).not.to.have.been.called;
      });

      it('rejects an op refused by the server', async function() {
        const onError = sinon.spy();
        doc.on('error', onError);
        backend.use('submit', (context, next) => next(new Error('Read only')));
        await expectRejection(doc.submitOp({p: ['age'], oi: 3}), 'Read only');
        expect(onError).not.to.have.been.called;
      });

      it('returns undefined when given a callback', async function() {
        await new Promise<void>(function(resolve, reject) {
          const returned = doc.submitOp({p: ['age'], oi: 3}, (error) => error ? reject(error) : resolve());
          expect(returned).to.be.undefined;
        });
      });

      it('emits an error when an internal catch-up fetch fails', async function() {
        await doc.subscribe();
        rejectMessages(ACTIONS.fetch);
        await expectErrorEvent(doc, 'Rejected', function() {
          connection.handleMessage({a: 'op', c: 'dogs', d: 'fido', v: 99, src: 'other', seq: 1, op: []});
        });
      });

      it('emits an error when fetching after a badly versioned acknowledgement fails', async function() {
        backend.use('reply', function(context, next) {
          if (context.request.a === 'op') context.reply.v = 99;
          next();
        });
        rejectMessages(ACTIONS.fetch);
        await expectErrorEvent(doc, 'Rejected', function() {
          doc.submitOp({p: ['age'], oi: 3}, function() {});
        });
      });

      it('emits an error when an internal fetch receives a bad snapshot', async function() {
        backend.use('reply', function(context, next) {
          if (context.request.a === 'f') context.reply.data = {v: 'bad'};
          next();
        });
        await expectErrorEvent(doc, 'Missing version in ingested snapshot. dogs.fido', function() {
          connection.handleMessage({a: 'op', c: 'dogs', d: 'fido', v: 99, src: 'other', seq: 1, op: []});
        });
      });

      it('emits an error when resubscribing fails', async function() {
        await doc.subscribe();
        connection.close();
        rejectMessages(ACTIONS.subscribe);
        await expectErrorEvent(doc, 'Rejected', () => backend.connect(connection));
      });

      it('emits an error when resubscribing receives a bad snapshot', async function() {
        await doc.subscribe();
        connection.close();
        backend.use('reply', function(context, next) {
          if (context.request.a === 's') context.reply.data = {v: 'bad'};
          next();
        });
        await expectErrorEvent(doc, 'Missing version in ingested snapshot. dogs.fido', function() {
          backend.connect(connection);
        });
      });

      it('rejects a fetch made offline when it fails on reconnecting', async function() {
        const closed = new Promise((resolve) => connection.once('closed', resolve));
        connection.close();
        await closed;
        const fetched = doc.fetch();
        rejectMessages(ACTIONS.fetch);
        backend.connect(connection);
        await expectRejection(fetched, 'Rejected');
      });
    });

    describe('Connection', function() {
      it('resolves fetchSnapshot()', async function() {
        await doc.submitOp({p: ['age'], oi: 3});
        expect((await connection.fetchSnapshot('dogs', 'fido')).data).to.eql({name: 'fido', age: 3});
        expect((await connection.fetchSnapshot('dogs', 'fido', 1)).data).to.eql({name: 'fido'});
      });

      it('resolves fetchSnapshotByTimestamp()', async function() {
        expect((await connection.fetchSnapshotByTimestamp('dogs', 'fido')).data).to.eql({name: 'fido'});
        expect((await connection.fetchSnapshotByTimestamp('dogs', 'fido', 0)).v).to.equal(0);
      });

      it('rejects an invalid version instead of throwing', async function() {
        await expectRejection(
          connection.fetchSnapshot('dogs', 'fido', -1),
          'Snapshot version must be a positive integer or null'
        );
      });

      it('rejects when the server refuses a snapshot', async function() {
        rejectMessages(ACTIONS.snapshotFetch);
        await expectRejection(connection.fetchSnapshot('dogs', 'fido'), 'Rejected');
      });

      it('resolves whenNothingPending()', async function() {
        const fetched = doc.fetch();
        await connection.whenNothingPending();
        expect(connection.hasPending()).to.be.false;
        await fetched;
      });
    });

    describe('Query', function() {
      ['createFetchQuery', 'createSubscribeQuery'].forEach(function(method) {
        it('returns a Query synchronously from ' + method + '()', async function() {
          const query = connection[method]('dogs', {});
          expect(query).to.be.an.instanceOf(Query);
          await new Promise((resolve) => query.once('ready', resolve));
          expect(query.results).to.eql([doc]);
          await query.destroy();
          expect(connection.queries).to.be.empty;
        });
      });

      it('emits an error when created without a callback', async function() {
        rejectMessages(ACTIONS.queryFetch);
        const query = connection.createFetchQuery('dogs', {});
        await expectErrorEvent(query, 'Rejected', function() {});
      });

      it('emits an error on a doc given a bad snapshot by a query diff', async function() {
        const query = connection.createSubscribeQuery('dogs', {});
        await new Promise((resolve) => query.once('ready', resolve));
        const rover = connection.get('dogs', 'rover');
        await expectErrorEvent(rover, 'Missing version in ingested snapshot. dogs.rover', function() {
          query._handleDiff([{type: 'insert', index: 0, values: [{d: 'rover'}]}]);
        });
      });

      it('emits an error when catching a doc up with a query diff fails', async function() {
        const query = connection.createSubscribeQuery('dogs', {});
        await new Promise((resolve) => query.once('ready', resolve));
        rejectMessages(ACTIONS.fetch);
        await expectErrorEvent(doc, 'Rejected', function() {
          query._handleDiff([{type: 'insert', index: 0, values: [{d: 'fido', v: 99}]}]);
        });
      });
    });

    describe('Presence', function() {
      it('resolves every method', async function() {
        const presence = connection.getPresence('channel');
        await presence.subscribe();
        expect(presence.subscribed).to.be.true;
        const localPresence = presence.create('local');
        await localPresence.submit({index: 1});
        expect(agent.presenceRequests.channel.local.p).to.eql({index: 1});
        await localPresence.send();
        expect(agent.presenceRequests.channel.local.pv).to.equal(1);
        await localPresence.destroy();
        expect(presence.localPresences).to.be.empty;
        await presence.unsubscribe();
        expect(presence.subscribed).to.be.false;
        await presence.destroy();
        expect(connection._presences).to.be.empty;
      });

      it('rejects instead of emitting an error', async function() {
        const onError = sinon.spy();
        const presence = connection.getPresence('channel');
        const localPresence = presence.create('local');
        presence.on('error', onError);
        localPresence.on('error', onError);
        rejectMessages(ACTIONS.presenceSubscribe);
        rejectMessages(ACTIONS.presence);
        await expectRejection(presence.subscribe(), 'Rejected');
        await expectRejection(localPresence.submit({index: 1}), 'Rejected');
        await expectRejection(localPresence.send(), 'Rejected');
        await expectRejection(localPresence.destroy(), 'Rejected');
        expect(onError).not.to.have.been.called;
      });

      it('emits an error when an internal broadcast fails', async function() {
        const presence = connection.getPresence('channel');
        const localPresence = presence.create('local');
        await localPresence.submit({index: 1});
        rejectMessages(ACTIONS.presence);
        await expectErrorEvent(localPresence, 'Rejected', () => presence._broadcastAllLocalPresence(null));
      });
    });

    describe('DocPresence', function() {
      let presenceDoc;
      let presence;

      beforeEach(async function() {
        presenceDoc = connection.get('books', 'northern-lights');
        await presenceDoc.create({content: 'Hello'}, presenceTestType.uri);
        presence = connection.getDocPresence('books', 'northern-lights');
      });

      it('resolves submit() and destroy()', async function() {
        const localPresence = presence.create('local');
        await localPresence.submit({index: 1});
        await localPresence.destroy();
        expect(presence.localPresences).to.be.empty;
      });

      it('rejects submit() when the doc does not exist', async function() {
        const localPresence = connection.getDocPresence('books', 'missing').create('local');
        await expectRejection(
          localPresence.submit({index: 1}),
          'Cannot submit presence. Document has not been created'
        );
      });

      it('emits an error when clearing the presence of a destroyed doc fails', async function() {
        const localPresence = presence.create('local');
        await localPresence.submit({index: 1});
        rejectMessages(ACTIONS.presence);
        await expectErrorEvent(localPresence, 'Rejected', () => presenceDoc.destroy(function() {}));
      });

      [
        {description: 'ahead of', offset: 1},
        {description: 'behind', offset: -1}
      ].forEach(function(test) {
        it('emits an error when fetching for remote presence ' + test.description + ' the doc fails', async function() {
          await presence.subscribe();
          rejectMessages(ACTIONS.fetch);
          await expectErrorEvent(presenceDoc, 'Rejected', function() {
            connection.handleMessage({
              a: 'p',
              ch: presence.channel,
              src: 'other',
              id: 'remote',
              p: {index: 1},
              pv: 1,
              c: 'books',
              d: 'northern-lights',
              v: presenceDoc.version + test.offset,
              t: presenceTestType.uri
            });
          });
        });
      });
    });

    describe('Backend', function() {
      it('resolves submit() with the ops committed since', async function() {
        const op = {op: [{p: ['age'], oi: 3}], v: 1, src: 'server', seq: 1};
        expect(await backend.submit(agent, 'dogs', 'fido', op)).to.eql([]);
        const lateOp = {op: [{p: ['tricks'], oi: []}], v: 1, src: 'server', seq: 2};
        const ops = await backend.submit(agent, 'dogs', 'fido', lateOp, null);
        expect(ops).to.have.length(1);
        expect(ops[0].op).to.eql(op.op);
      });

      it('resolves getOps() and getOpsBulk()', async function() {
        const ops = await backend.getOps(agent, 'dogs', 'fido', 0, null);
        expect(ops).to.have.length(1);
        expect(ops[0]).not.to.have.property('m');
        const options = {opsOptions: {metadata: true}};
        expect((await backend.getOps(agent, 'dogs', 'fido', 0, null, options))[0]).to.have.property('m');
        expect(await backend.getOpsBulk(agent, 'dogs', {fido: 0}, null)).to.eql({fido: ops});
      });

      it('resolves fetch() and fetchBulk()', async function() {
        const snapshot = await backend.fetch(agent, 'dogs', 'fido');
        expect(snapshot.data).to.eql({name: 'fido'});
        expect(await backend.fetchBulk(agent, 'dogs', ['fido'])).to.eql({fido: snapshot});
      });

      it('resolves fetchSnapshot() and fetchSnapshotByTimestamp()', async function() {
        expect((await backend.fetchSnapshot(agent, 'dogs', 'fido')).v).to.equal(1);
        expect((await backend.fetchSnapshot(agent, 'dogs', 'fido', 0)).v).to.equal(0);
        expect((await backend.fetchSnapshotByTimestamp(agent, 'dogs', 'fido')).v).to.equal(1);
        expect((await backend.fetchSnapshotByTimestamp(agent, 'dogs', 'fido', 0)).v).to.equal(0);
      });

      it('resolves queryFetch() with snapshots and extra', async function() {
        sinon.stub(backend.db, 'query').callsFake(function(collection, query, fields, options, callback: any) {
          callback(null, [], {count: 5});
        });
        expect(await backend.queryFetch(agent, 'dogs', {})).to.eql({snapshots: [], extra: {count: 5}});
      });

      it('rejects when middleware refuses', async function() {
        ['readSnapshots', 'op', 'submit', 'query'].forEach(function(action) {
          backend.use(action, (context, next) => next(new Error('Refused ' + action)));
        });
        await expectRejection(backend.fetch(agent, 'dogs', 'fido'), 'Refused readSnapshots');
        await expectRejection(backend.fetchSnapshot(agent, 'dogs', 'fido'), 'Refused readSnapshots');
        await expectRejection(backend.fetchSnapshotByTimestamp(agent, 'dogs', 'fido'), 'Refused readSnapshots');
        await expectRejection(backend.getOps(agent, 'dogs', 'fido', 0, null), 'Refused op');
        await expectRejection(backend.getOpsBulk(agent, 'dogs', {fido: 0}, null), 'Refused op');
        await expectRejection(backend.submit(agent, 'dogs', 'fido', {del: true}), 'Refused submit');
        await expectRejection(backend.queryFetch(agent, 'dogs', {}), 'Refused query');
      });

      it('rejects close() instead of emitting an error', async function() {
        const onError = sinon.spy();
        const otherBackend = new Backend();
        otherBackend.on('error', onError);
        sinon.stub(otherBackend.db, 'close').callsFake((callback: any) => callback(new Error('Stuck')));
        await expectRejection(otherBackend.close(), 'Stuck');
        expect(onError).not.to.have.been.called;
      });
    });
  });
});
