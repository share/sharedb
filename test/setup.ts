import logger = require('../lib/logger');
import sinon = require('sinon');
import sinonChai = require('sinon-chai');
import chai = require('chai');

chai.use(sinonChai.default);

if (process.env.LOGGING !== 'true') {
  // Silence the logger for tests by setting all its methods to no-ops
  logger.setMethods({
    info: function() {},
    warn: function() {},
    error: function() {}
  });
}

afterEach(function() {
  if (sinon.clock) {
    sinon.clock.uninstall();
  }
  sinon.restore();
});
