import {type as json0} from 'ot-json0';
import ShareDBError = require('./error');
import util = require('./util');
import type {AnyOp} from './ot';
import type {Path, ProjectionFields} from './sharedb';

var ERROR_CODE = ShareDBError.CODES;

type Fields = Readonly<ProjectionFields>;
type ProjectableSnapshot = {type?: string | null; data?: any};

export {projectSnapshot};
export {projectSnapshots};
export {projectOp};
export {isSnapshotAllowed};
export {isOpAllowed};


// Project a snapshot in place to only include specified fields
function projectSnapshot(fields: Fields, snapshot: ProjectableSnapshot) {
  // Only json0 supported right now
  if (snapshot.type && snapshot.type !== json0.uri) {
    throw new (Error as any)(
      ERROR_CODE.ERR_TYPE_CANNOT_BE_PROJECTED,
      'Cannot project snapshots of type ' + snapshot.type
    );
  }
  snapshot.data = projectData(fields, snapshot.data);
}

function projectSnapshots(fields: Fields, snapshots: ProjectableSnapshot[]) {
  for (var i = 0; i < snapshots.length; i++) {
    var snapshot = snapshots[i];
    projectSnapshot(fields, snapshot);
  }
}

function projectOp(fields: Fields, op: AnyOp) {
  if (op.create) {
    var create = util.shallowCopy(op.create);
    projectSnapshot(fields, create);
    op.create = create;
  }
  if ('op' in op) {
    op.op = projectEdit(fields, op.op);
  }
}

function projectEdit(fields: Fields, op: Array<{p: Path; oi?: any; od?: any}>) {
  // So, we know the op is a JSON op
  var result: any[] = [];

  for (var i = 0; i < op.length; i++) {
    var c = op[i];
    var path = c.p;

    if (path.length === 0) {
      var newC: any = {p: []};

      if (c.od !== undefined || c.oi !== undefined) {
        if (c.od !== undefined) {
          newC.od = projectData(fields, c.od);
        }
        if (c.oi !== undefined) {
          newC.oi = projectData(fields, c.oi);
        }
        result.push(newC);
      }
    } else {
      // The path has a first element. Just check it against the fields.
      if (isFieldAllowed(fields, path[0])) {
        result.push(c);
      }
    }
  }
  return result;
}

function isOpAllowed(knownType: string | null | undefined, fields: Fields, op: AnyOp) {
  if (op.create) {
    return isSnapshotAllowed(fields, op.create);
  }
  if ('op' in op) {
    if (knownType && knownType !== json0.uri) return false;
    return isEditAllowed(fields, op.op);
  }
  // Noop and del are both ok.
  return true;
}

// Basically, would the projected version of this data be the same as the original?
function isSnapshotAllowed(fields: Fields, snapshot: ProjectableSnapshot) {
  if (snapshot.type && snapshot.type !== json0.uri) {
    return false;
  }
  if (snapshot.data == null) {
    return true;
  }
  // Data must be an object if not null
  if (typeof snapshot.data !== 'object' || Array.isArray(snapshot.data)) {
    return false;
  }
  for (var k in snapshot.data) {
    if (!isFieldAllowed(fields, k)) return false;
  }
  return true;
}

function isEditAllowed(fields: Fields, op: unknown) {
  if (!Array.isArray(op)) return false;
  for (var i = 0; i < op.length; i++) {
    var path = op[i] && op[i].p;
    if (!Array.isArray(path)) return false;
    var field = path[0];
    if (typeof field !== 'string' && typeof field !== 'number') return false;
    if (!isFieldAllowed(fields, field)) return false;
  }
  return true;
}

function isFieldAllowed(fields: Fields, field: string | number) {
  return util.hasOwn(fields, field) && !!fields[field];
}

function projectData(fields: Fields, data: any) {
  // Return back null or undefined
  if (data == null) {
    return data;
  }
  // If data is not an object, the projected version just looks like null.
  if (typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  // Shallow copy of each field
  var result: {[field: string]: unknown} = {};
  for (var key in fields) {
    if (util.hasOwn(data, key)) {
      result[key] = data[key];
    }
  }
  return result;
}
