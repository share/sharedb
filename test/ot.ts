import {expect} from 'chai';
import ot = require('../lib/ot');
import types = require('../lib/types');
var type = types.defaultType;
import {type as presenceType} from './client/presence/presence-test-type';
import ShareDBError = require('../lib/error');

var ERROR_CODE = ShareDBError.CODES;
types.register(presenceType);

describe('ot', function() {
  describe('checkOp', function() {
    it('fails if op is not an object', function() {
      expect(ot.checkOp('hi')).ok;
      expect((ot.checkOp as any)()).ok;
      expect(ot.checkOp(123)).ok;
      expect(ot.checkOp([])).ok;
    });

    it('fails if op data is missing op, create and del', function() {
      expect(ot.checkOp({v: 5})).ok;
    });

    it('fails if src/seq data is invalid', function() {
      expect(ot.checkOp({del: true, v: 5, src: 'hi'})).ok;
      expect(ot.checkOp({del: true, v: 5, seq: 123})).ok;
      expect(ot.checkOp({del: true, v: 5, src: 'hi', seq: 'there'})).ok;
    });

    it('fails if a create operation is missing its type', function() {
      expect(ot.checkOp({create: {}})).ok;
      expect(ot.checkOp({create: 123})).ok;
    });

    it('fails if the type is missing', function() {
      expect(ot.checkOp({create: {type: 'something that does not exist'}})).ok;
    });

    it('accepts valid create operations', function() {
      expect(ot.checkOp({create: {type: type.uri}})).equal(undefined);
      expect(ot.checkOp({create: {type: type.uri, data: 'hi there'}})).equal(undefined);
    });

    it('accepts valid delete operations', function() {
      expect(ot.checkOp({del: true})).equal(undefined);
    });

    it('accepts valid ops', function() {
      expect(ot.checkOp({op: [1, 2, 3]})).equal(undefined);
    });
  });

  describe('normalize', function() {
    it('expands type names in normalizeType', function() {
      expect(ot.normalizeType(type.name)).equal(type.uri);
      expect(ot.normalizeType(type.uri)).equal(type.uri);
      expect(ot.normalizeType('foo')).equal(undefined);
    });
  });

  describe('apply', function() {
    it('fails if the versions dont match', function() {
      expect(ot.apply({v: 0}, {v: 1, create: {type: type.uri}})).ok;
      expect(ot.apply({v: 0}, {v: 1, del: true})).ok;
      expect(ot.apply({v: 0}, {v: 1, op: []})).ok;
      expect(ot.apply({v: 5}, {v: 4, create: {type: type.uri}})).ok;
      expect(ot.apply({v: 5}, {v: 4, del: true})).ok;
      expect(ot.apply({v: 5}, {v: 4, op: []})).ok;
    });

    it('allows the version field to be missing', function() {
      expect(ot.apply({v: 5}, {create: {type: type.uri}})).equal(undefined);
      expect(ot.apply({}, {v: 6, create: {type: type.uri}})).equal(undefined);
    });
  });

  describe('create', function() {
    it('fails if the document already exists', function() {
      var doc = {v: 6, create: {type: type.uri}};
      expect(ot.apply({v: 6, type: type.uri, data: 'hi'}, doc)).ok;
      // The doc should be unmodified
      expect(doc).eql({v: 6, create: {type: type.uri}});
    });

    it('creates doc data correctly when no initial data is passed', function() {
      var doc = {v: 5};
      expect(ot.apply(doc, {v: 5, create: {type: type.uri}})).equal(undefined);
      expect(doc).eql({v: 6, type: type.uri, data: type.create()});
    });

    it('creates doc data when it is given initial data', function() {
      var doc = {v: 5};
      expect(ot.apply(doc, {v: 5, create: {type: type.uri, data: 'Hi there'}})).equal(undefined);
      expect(doc).eql({v: 6, type: type.uri, data: 'Hi there'});
    });
  });

  describe('del', function() {
    it('deletes the document data and type', function() {
      var doc = {v: 6, type: type.uri, data: 'Hi there'};
      expect(ot.apply(doc, {v: 6, del: true})).equal(undefined);
      expect(doc).eql({v: 7, type: null, data: undefined});
    });

    it('still works if the document doesnt exist anyway', function() {
      var doc = {v: 6};
      expect(ot.apply(doc, {v: 6, del: true})).equal(undefined);
      expect(doc).eql({v: 7, type: null, data: undefined});
    });
  });

  describe('op', function() {
    it('fails if the document does not exist', function() {
      expect(ot.apply({v: 6}, {v: 6, op: [1, 2, 3]})).ok;
    });

    it('fails if the type is missing', function() {
      expect(ot.apply({v: 6, type: 'some non existant type'}, {v: 6, op: [1, 2, 3]})).ok;
    });

    it('applies the operation to the document data', function() {
      var doc = {v: 6, type: type.uri, data: 'Hi'};
      expect(ot.apply(doc, {v: 6, op: [{p: [2], si: ' there'}]})).equal(undefined);
      expect(doc).eql({v: 7, type: type.uri, data: 'Hi there'});
    });
  });

  describe('json0 op validation', function() {
    var snapshot;

    beforeEach(function() {
      snapshot = {v: 6, type: type.uri, data: {colour: 'blue'}};
    });

    afterEach(function() {
      delete (Object.prototype as any).polluted;
    });

    it('does not pollute the prototype through an array-like op', function() {
      var op = {0: {p: ['__proto__', 'polluted'], oi: 'yes'}, length: 1};
      var error = ot.apply(snapshot, {v: 6, op: op}) as ShareDBError;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
      expect(({} as any).polluted).to.equal(undefined);
    });

    it('does not pollute the prototype through an array-like op with a string length', function() {
      var op = {0: {p: ['__proto__', 'polluted'], oi: 'yes'}, length: '1'};
      var error = ot.apply(snapshot, {v: 6, op: op}) as ShareDBError;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
      expect(({} as any).polluted).to.equal(undefined);
    });

    it('does not pollute the prototype through a path segment that is not a string', function() {
      var error = ot.apply(snapshot, {v: 6, op: [{p: [['__proto__'], 'polluted'], oi: 'yes'}]}) as ShareDBError;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
      expect(({} as any).polluted).to.equal(undefined);
    });

    it('returns an error for a path segment that cannot be converted to a key', function() {
      var error;
      expect(function() {
        error = ot.apply(snapshot, {v: 6, op: [{p: ['colour', {toString: 'x'}], oi: 'yes'}]});
      }).to.not.throw();
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
    });

    it('returns an error for an op whose length cannot be converted to a number', function() {
      var error;
      expect(function() {
        error = ot.apply(snapshot, {v: 6, op: {length: {toString: 'x'}}});
      }).to.not.throw();
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
    });

    ['__proto__', 'constructor'].forEach(function(badProp) {
      it('rejects ' + badProp + ' as a path segment', function() {
        var error = ot.apply(snapshot, {v: 6, op: [{p: [badProp, 'polluted'], oi: 'yes'}]}) as ShareDBError;
        expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
        expect(error.message).to.equal('Invalid path segment');
        expect(({} as any).polluted).to.equal(undefined);
      });
    });

    it('returns an error for an op component that is not an object', function() {
      var error;
      expect(function() {
        error = ot.apply(snapshot, {v: 6, op: [null]});
      }).to.not.throw();
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
    });

    it('returns an error for an array-like op whose components are missing', function() {
      var error = ot.apply(snapshot, {v: 6, op: {length: 1e9}}) as ShareDBError;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
    });

    it('accepts an op that ot-json0 treats as a no-op', function() {
      expect(ot.apply(snapshot, {v: 6, op: {p: ['colour'], oi: 'red'}})).equal(undefined);
      expect(snapshot).to.eql({v: 7, type: type.uri, data: {colour: 'blue'}});
    });
  });

  describe('checkSubmittedOpForType', function() {
    it('rejects an array-like json0 op', function() {
      var op = {op: {0: {p: ['colour'], oi: 'red'}, length: 1}};
      var error = ot.checkSubmittedOpForType(type.uri, op)!;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_BADLY_FORMED);
    });

    it('rejects a json0 op that is not an array', function() {
      var error = ot.checkSubmittedOpForType(type.uri, {op: {p: ['colour'], oi: 'red'}})!;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_BADLY_FORMED);
    });

    it('rejects a json0 op component that is not an object', function() {
      var error = ot.checkSubmittedOpForType(type.uri, {op: [null]})!;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_BADLY_FORMED);
      expect(error.message).to.equal('Missing path');
    });

    it('rejects a dangerous path segment', function() {
      var error = ot.checkSubmittedOpForType(type.uri, {op: [{p: ['__proto__', 'x'], oi: 'yes'}]})!;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
    });

    it('returns an error for a path segment that cannot be converted to a key', function() {
      var error;
      expect(function() {
        error = ot.checkSubmittedOpForType(type.uri, {op: [{p: ['colour', {toString: 'x'}], oi: 'yes'}]});
      }).to.not.throw();
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
    });

    it('accepts a valid json0 op', function() {
      expect(ot.checkSubmittedOpForType(type.uri, {op: [{p: ['colour'], oi: 'red'}]})).equal(undefined);
    });

    it('leaves ops for other types alone', function() {
      expect(ot.checkSubmittedOpForType(presenceType.uri, {op: {index: 0, value: 'hi'}})).equal(undefined);
    });

    it('leaves creates and deletes alone', function() {
      expect(ot.checkSubmittedOpForType(type.uri, {create: {type: type.uri}})).equal(undefined);
      expect(ot.checkSubmittedOpForType(type.uri, {del: true})).equal(undefined);
    });
  });

  describe('no-op', function() {
    it('works on existing docs', function() {
      var doc = {v: 6, type: type.uri, data: 'Hi'};
      expect(ot.apply(doc, {v: 6})).equal(undefined);
      // same, but with v+1.
      expect(doc).eql({v: 7, type: type.uri, data: 'Hi'});
    });

    it('works on nonexistant docs', function() {
      var doc = {v: 0};
      expect(ot.apply(doc, {v: 0})).equal(undefined);
      expect(doc).eql({v: 1});
    });
  });

  describe('transform', function() {
    afterEach(function() {
      delete (Object.prototype as any).polluted;
    });

    it('fails if the version is specified on both and does not match', function() {
      var op1 = {v: 5, op: [{p: [10], si: 'hi'}]};
      var op2 = {v: 6, op: [{p: [5], si: 'abcde'}]};
      expect(ot.transform(type.uri, op1, op2)).ok;
      expect(op1).eql({v: 5, op: [{p: [10], si: 'hi'}]});
    });

    // There's 9 cases here.
    it('create by create fails', function() {
      expect(ot.transform(null, {v: 10, create: {type: type.uri}}, {v: 10, create: {type: type.uri}})).ok;
    });

    it('create by delete fails', function() {
      expect(ot.transform(null, {create: {type: type.uri}}, {del: true})).ok;
    });

    it('create by op fails', function() {
      expect(ot.transform(null, {v: 10, create: {type: type.uri}}, {v: 10, op: [15, 'hi']})).ok;
    });

    it('create by noop ok', function() {
      var op = {create: {type: type.uri}, v: 6};
      expect(ot.transform(null, op, {v: 6})).equal(undefined);
      expect(op).eql({create: {type: type.uri}, v: 7});
    });

    it('delete by create fails', function() {
      expect(ot.transform(null, {del: true}, {create: {type: type.uri}})).ok;
    });

    it('delete by delete ok', function() {
      var op: any = {del: true, v: 6};
      expect(ot.transform(type.uri, op, {del: true, v: 6})).equal(undefined);
      expect(op).eql({del: true, v: 7});

      // And with no version specified should work, too
      var op: any = {del: true};
      expect(ot.transform(type.uri, op, {del: true, v: 6})).equal(undefined);
      expect(op).eql({del: true});
    });

    it('delete by op ok', function() {
      var op: any = {del: true, v: 8};
      expect(ot.transform(type.uri, op, {op: [], v: 8}));
      expect(op).eql({del: true, v: 9});

      // And with no version specified should work, too
      var op: any = {del: true};
      expect(ot.transform(type.uri, op, {op: [], v: 8}));
      expect(op).eql({del: true});
    });

    it('delete by noop ok', function() {
      var op: any = {del: true, v: 6};
      expect(ot.transform(null, op, {v: 6})).equal(undefined);
      expect(op).eql({del: true, v: 7});

      var op: any = {del: true};
      expect(ot.transform(null, op, {v: 6})).equal(undefined);
      expect(op).eql({del: true});
    });

    it('op by create fails', function() {
      expect(ot.transform(null, {op: {}}, {create: {type: type.uri}})).ok;
    });

    it('op by delete fails', function() {
      expect(ot.transform(type.uri, {v: 10, op: []}, {v: 10, del: true})).ok;
    });

    it('op by op ok', function() {
      var op1: any = {v: 6, op: [{p: [10], si: 'hi'}]};
      var op2 = {v: 6, op: [{p: [5], si: 'abcde'}]};
      expect(ot.transform(type.uri, op1, op2)).equal(undefined);
      expect(op1).eql({v: 7, op: [{p: [15], si: 'hi'}]});

      // No version specified
      var op1: any = {op: [{p: [10], si: 'hi'}]};
      var op2 = {v: 6, op: [{p: [5], si: 'abcde'}]};
      expect(ot.transform(type.uri, op1, op2)).equal(undefined);
      expect(op1).eql({op: [{p: [15], si: 'hi'}]});
    });

    it('op by op with a dangerous path segment fails', function() {
      var op1 = {v: 6, op: [{p: ['list', 0], ld: {}}]};
      var op2 = {v: 6, op: [{p: ['list', 0, '__proto__', 'polluted'], oi: 'yes'}]};
      var error = ot.transform(type.uri, op1, op2) as ShareDBError;
      expect(({} as any).polluted).to.equal(undefined);
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
      expect(op1).eql({v: 6, op: [{p: ['list', 0], ld: {}}]});
    });

    it('op by list move to a dangerous index fails', function() {
      var op1 = {v: 6, op: [{p: ['list', 0, 'polluted'], oi: 'yes'}]};
      var op2 = {v: 6, op: [{p: ['list', 0], lm: '__proto__'}, {p: ['list'], od: {}}]};
      var error = ot.transform(type.uri, op1, op2) as ShareDBError;
      expect(({} as any).polluted).to.equal(undefined);
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Invalid path segment');
      expect(op1).eql({v: 6, op: [{p: ['list', 0, 'polluted'], oi: 'yes'}]});
    });

    it('op by list move with a malformed path fails', function() {
      var op1 = {v: 6, op: [{p: ['list', 0, 'polluted'], oi: 'yes'}]};
      var op2 = {v: 6, op: [{p: {0: 'list', 1: 0, length: 2}, lm: '__proto__'}]};
      var error = ot.transform(type.uri, op1, op2) as ShareDBError;
      expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      expect(error.message).to.equal('Missing path');
      expect(op1).eql({v: 6, op: [{p: ['list', 0, 'polluted'], oi: 'yes'}]});
    });

    it('op by noop ok', function() {
      // I don't think this is ever used, but whatever.
      var op = {v: 6, op: [{p: [10], si: 'hi'}]};
      expect(ot.transform(type.uri, op, {v: 6})).equal(undefined);
      expect(op).eql({v: 7, op: [{p: [10], si: 'hi'}]});
    });

    it('noop by anything is ok', function() {
      var op = {};
      expect(ot.transform(type.uri, op, {v: 6, op: [{p: [10], si: 'hi'}]})).equal(undefined);
      expect(op).eql({});
      expect(ot.transform(type.uri, op, {del: true})).equal(undefined);
      expect(op).eql({});
      expect(ot.transform(null, op, {create: {type: type.uri}})).equal(undefined);
      expect(op).eql({});
      expect(ot.transform(null, op, {})).equal(undefined);
      expect(op).eql({});
    });
  });

  describe('transformPresence', function() {
    it('transforms a presence by an op', function() {
      var presence = {
        p: {index: 5},
        t: presenceType.uri,
        v: 1
      };

      var op = {
        op: {index: 2, value: 'foo'}
      };
      var error = ot.transformPresence(presence, op);

      expect(error).to.be.undefined;
      expect(presence).to.eql({
        p: {index: 8},
        t: presenceType.uri,
        v: 2
      });
    });

    it('nulls presence for a create op', function() {
      var presence = {
        p: {index: 5},
        t: presenceType.uri,
        v: 1
      };

      var op = {
        create: {type: presenceType.uri, data: 'foo'}
      };
      var error = ot.transformPresence(presence, op);

      expect(error).to.be.undefined;
      expect(presence).to.eql({
        p: null,
        t: presenceType.uri,
        v: 2
      });
    });

    it('nulls presence for a delete op', function() {
      var presence = {
        p: {index: 5},
        t: presenceType.uri,
        v: 1
      };

      var op = {del: true};
      var error = ot.transformPresence(presence, op);

      expect(error).to.be.undefined;
      expect(presence).to.eql({
        p: null,
        t: presenceType.uri,
        v: 2
      });
    });

    it('returns an error for an invalid op', function() {
      var presence = {
        p: {index: 5},
        t: presenceType.uri,
        v: 1
      };

      var op = {};
      var error = ot.transformPresence(presence, op)!;

      expect(error.code).to.eql('ERR_OT_OP_BADLY_FORMED');
    });

    it('considers isOwnOp', function() {
      var presence = {
        p: {index: 5},
        t: presenceType.uri,
        v: 1
      };

      var op = {
        op: {index: 5, value: 'foo'}
      };
      var error = ot.transformPresence(presence, op, true);

      expect(error).to.be.undefined;
      expect(presence).to.eql({
        p: {index: 8},
        t: presenceType.uri,
        v: 2
      });
    });

    it('checks that the type supports presence', function() {
      var presence = {
        p: {index: 5},
        t: type.uri,
        v: 1
      };

      var op = {
        op: {index: 5, value: 'foo'}
      };
      var error = ot.transformPresence(presence, op)!;

      expect(error.code).to.eql('ERR_TYPE_DOES_NOT_SUPPORT_PRESENCE');
    });

    it('leaves a null presence untransformed', function() {
      var presence = {
        p: null,
        t: presenceType.uri,
        v: 2
      };

      var op = {
        op: {index: 5, value: 'foo'}
      };
      var error = ot.transformPresence(presence, op);

      expect(error).to.be.undefined;
      expect(presence).to.eql({
        p: null,
        t: presenceType.uri,
        v: 3
      });
    });
  });

  describe('applyOps', function() {
    describe('with normalization turned on', function() {
      afterEach(function() {
        delete (Object.prototype as any).polluted;
      });

      it('does not pollute the prototype while normalizing a legacy op', function() {
        var snapshot = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: [
              {p: ['__proto__', 'polluted'], oi: 'yes'},
              {p: ['title'], od: 'Wee Free Men', oi: 'Nation'}
            ]
          }
        ];

        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
        expect(error.message).to.equal('Invalid path segment');
        expect(({} as any).polluted).to.equal(undefined);
      });

      it('does not replay a list move to a dangerous index', function() {
        var snapshot = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {list: ['a', 'b']}
        };

        var ops = [{v: 1, op: [{p: ['list', 1], lm: '__proto__'}]}];

        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
        expect(error.message).to.equal('Invalid path segment');
        expect(snapshot.data).to.eql({list: ['a', 'b']});
      });

      it('replays a legacy op that ot-json0 treats as a no-op', function() {
        var snapshot: any = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: {p: ['title'], od: 'Wee Free Men', oi: 'Nation'}
          }
        ];

        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error).to.be.undefined;
        expect(snapshot.data).to.eql({title: 'Wee Free Men'});
        expect(snapshot.v).to.equal(2);
      });

      it('applies an op to a snapshot', function() {
        var snapshot: any = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: [{p: ['title', 0], si: 'The '}]
          }
        ];

        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error).to.be.undefined;
        expect(snapshot.data).to.eql({title: 'The Wee Free Men'});
        expect(snapshot.v).to.equal(2);
      });

      it('applies multiple ops', function() {
        var snapshot: any = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: [{p: ['title', 0], si: 'The '}]
          },
          {
            v: 2,
            op: [{p: ['author'], oi: 'Terry Pratchett'}]
          }
        ];

        ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(snapshot.data).to.eql({
          author: 'Terry Pratchett',
          title: 'The Wee Free Men'
        });
        expect(snapshot.v).to.equal(3);
      });

      it('applies a del to a snapshot', function() {
        var snapshot = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [{v: 1, del: true}];

        ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(snapshot.data).to.be.undefined;
      });

      it('applies a create to a snapshot', function() {
        var snapshot: any = {};
        var ops = [
          {
            v: 1,
            create: {
              type: 'http://sharejs.org/types/JSONv0',
              data: {title: 'Wee Free Men'}
            }
          }
        ];

        ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(snapshot.data).to.eql({title: 'Wee Free Men'});
      });

      it('returns an error if the snapshot has an unknown type', function() {
        var snapshot = {type: 'unknown-type', data: {}};
        var ops = [
          {
            v: 1,
            op: [{p: ['title'], oi: 'Title'}]
          }
        ];
        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error.code).to.equal(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED);
      });

      it('returns an error if a create op has an unknown type', function() {
        var snapshot = {};
        var ops = [
          {
            v: 1,
            create: {
              type: 'unknown-type',
              data: {}
            }
          }
        ];
        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error.code).to.equal(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED);
      });

      it('catches and returns an error thrown by type.apply', function() {
        var snapshot = {
          type: 'http://sharejs.org/types/JSONv0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [{
          v: 1,
          op: [{p: ['title'], li: 'not a list'}]
        }];

        var error = ot.applyOps(snapshot, ops, {
          _normalizeLegacyJson0Ops: true
        });
        expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      });
    });

    describe('with normalization turned off', function() {
      it('applies an op to a snapshot', function() {
        var snapshot: any = {
          type: 'json0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: [{p: ['title', 0], si: 'The '}]
          }
        ];

        var error = ot.applyOps(snapshot, ops);
        expect(error).to.be.undefined;
        expect(snapshot.data).to.eql({title: 'The Wee Free Men'});
        expect(snapshot.v).to.equal(2);
      });

      it('applies multiple ops', function() {
        var snapshot: any = {
          type: 'json0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [
          {
            v: 1,
            op: [{p: ['title', 0], si: 'The '}]
          },
          {
            v: 2,
            op: [{p: ['author'], oi: 'Terry Pratchett'}]
          }
        ];

        ot.applyOps(snapshot, ops);
        expect(snapshot.data).to.eql({
          author: 'Terry Pratchett',
          title: 'The Wee Free Men'
        });
        expect(snapshot.v).to.equal(3);
      });

      it('applies a del to a snapshot', function() {
        var snapshot = {
          type: 'json0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [{v: 1, del: true}];

        ot.applyOps(snapshot, ops);
        expect(snapshot.data).to.be.undefined;
      });

      it('applies a create to a snapshot', function() {
        var snapshot: any = {};
        var ops = [
          {
            v: 1,
            create: {
              type: 'json0',
              data: {title: 'Wee Free Men'}
            }
          }
        ];

        ot.applyOps(snapshot, ops);
        expect(snapshot.data).to.eql({title: 'Wee Free Men'});
      });

      it('returns an error if the snapshot has an unknown type', function() {
        var snapshot = {type: 'unknown-type', data: {}};
        var ops = [
          {
            v: 1,
            op: [{p: ['title'], oi: 'Title'}]
          }
        ];
        var error = ot.applyOps(snapshot, ops);
        expect(error.code).to.equal(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED);
      });

      it('returns an error if a create op has an unknown type', function() {
        var snapshot = {};
        var ops = [
          {
            v: 1,
            create: {
              type: 'unknown-type',
              data: {}
            }
          }
        ];
        var error = ot.applyOps(snapshot, ops);
        expect(error.code).to.equal(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED);
      });

      it('catches and returns an error thrown by type.apply', function() {
        var snapshot = {
          type: 'json0',
          data: {title: 'Wee Free Men'}
        };

        var ops = [{
          v: 1,
          op: [{p: ['title'], li: 'not a list'}]
        }];

        var error = ot.applyOps(snapshot, ops);
        expect(error.code).to.equal(ERROR_CODE.ERR_OT_OP_NOT_APPLIED);
      });
    });
  });
});
