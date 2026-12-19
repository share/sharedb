var fs = require('fs');
var path = require('path');
var semver = require('semver');

var root = path.join(__dirname, '..');
var version = require('../package.json').version;

var manifests = fs.readdirSync(path.join(root, 'examples'))
  .map(function(example) {
    return path.join(root, 'examples', example, 'package.json');
  })
  .filter(fs.existsSync);

manifests.forEach(function(manifest) {
  var range = require(manifest).dependencies.sharedb;
  if (!semver.satisfies(version, range, {includePrerelease: true})) {
    console.error(path.relative(root, manifest) + ': sharedb ' + range + ' does not accept ' + version);
    process.exitCode = 1;
  }
});
