import {createRequire} from 'module';
import {expect} from 'chai';

const require = createRequire(import.meta.url);

describe('ES module named exports', function() {
  ['../lib/index.js', '../lib/client/index.js'].forEach(function(path) {
    it('exposes every CommonJS export of ' + path + ' as a named export', async function() {
      const esm = await import(path);
      expect(Object.keys(esm)).to.include.members(Object.keys(require(path)));
    });
  });
});
