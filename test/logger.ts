import Logger = require('../lib/logger/logger');
import {expect} from 'chai';
import sinon = require('sinon');

describe('Logger', function() {
  describe('Stubbing console.warn', function() {
    beforeEach(function() {
      sinon.stub(console, 'warn');
    });

    it('logs to console by default', function() {
      var logger = new Logger();
      logger.warn('warning');
      expect((console.warn as sinon.SinonStub).calledOnceWithExactly('warning')).to.equal(true);
    });

    it('overrides console', function() {
      var customWarn = sinon.stub();
      var logger = new Logger();
      logger.setMethods({
        warn: customWarn
      });

      logger.warn('warning');

      expect((console.warn as sinon.SinonStub).notCalled).to.equal(true);
      expect(customWarn.calledOnceWithExactly('warning')).to.equal(true);
    });

    it('only overrides if provided with a method', function() {
      var badWarn = 'not a function';
      var logger = new Logger();
      logger.setMethods({
        warn: badWarn as any
      });

      logger.warn('warning');

      expect((console.warn as sinon.SinonStub).calledOnceWithExactly('warning')).to.equal(true);
    });
  });
});
