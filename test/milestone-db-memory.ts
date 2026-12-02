var MemoryMilestoneDB = require('./../lib/milestone-db/memory');
var milestoneDbTests = require('./milestone-db');

milestoneDbTests({
  create: function(options, callback) {
    if (typeof options === 'function') {
      callback = options;
      options = null;
    }

    var db = new MemoryMilestoneDB(options);
    callback(null, db);
  }
});
