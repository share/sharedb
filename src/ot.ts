// This contains the master OT functions for the database. They look like
// ot-types style operational transform functions, but they're a bit different.
// These functions understand versions and can deal with out of bound create &
// delete operations.

import types = require('./types');
import type {IngestibleSnapshot, PresenceMessage, RawOp, Type} from './sharedb';

import ShareDBError = require('./error');
import util = require('./util');

var ERROR_CODE = ShareDBError.CODES;

export interface AnyOp extends Partial<RawOp> {
  create?: {type?: string; data?: any};
  del?: boolean;
  op?: any;
  x?: {source?: any};
  i?: string;
}

export type CommittedOp = AnyOp & {v: number; create?: {type: string}};

type OTSnapshot = Partial<IngestibleSnapshot>;
type TypeOrName = Type | string | null | undefined;

// Returns an error string on failure. Rockin' it C style.
export function checkOp(op: any) {
  if (op == null || typeof op !== 'object') {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Op must be an object');
  }

  if (op.create != null) {
    if (typeof op.create !== 'object') {
      return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Create data must be an object');
    }
    var typeName = op.create.type;
    if (typeof typeName !== 'string') {
      return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Missing create type');
    }
    var type = types.map[typeName];
    if (type == null || typeof type !== 'object') {
      return new ShareDBError(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED, 'Unknown type');
    }
  } else if (op.del != null) {
    if (op.del !== true) return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'del value must be true');
  } else if (!('op' in op)) {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Missing op, create, or del');
  }

  if (op.src != null && typeof op.src !== 'string') {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'src must be a string');
  }
  if (op.seq != null && typeof op.seq !== 'number') {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'seq must be a number');
  }
  if (
    (op.src == null && op.seq != null) ||
    (op.src != null && op.seq == null)
  ) {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Both src and seq must be set together');
  }

  if (op.m != null && typeof op.m !== 'object') {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'op.m must be an object or null');
  }
}

// Takes in a string (type name or URI) and returns the normalized name (uri)
export function normalizeType(typeName: string) {
  return types.map[typeName] && types.map[typeName].uri;
}

// This is the super apply function that takes in snapshot data (including the
// type) and edits it in-place. Returns an error or null for success.
export function apply(snapshot: OTSnapshot, op: AnyOp) {
  if (typeof snapshot !== 'object') {
    return new ShareDBError(ERROR_CODE.ERR_APPLY_SNAPSHOT_NOT_PROVIDED, 'Missing snapshot');
  }
  if (snapshot.v != null && op.v != null && snapshot.v !== op.v) {
    return new ShareDBError(ERROR_CODE.ERR_APPLY_OP_VERSION_DOES_NOT_MATCH_SNAPSHOT, 'Version mismatch');
  }

  // Create operation
  if (op.create) {
    if (snapshot.type) return new ShareDBError(ERROR_CODE.ERR_DOC_ALREADY_CREATED, 'Document already exists');

    // The document doesn't exist, although it might have once existed
    var create = op.create;
    var type = types.map[create.type!];
    if (!type) return new ShareDBError(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED, 'Unknown type');

    try {
      snapshot.data = type.create(create.data);
      snapshot.type = type.uri;
      snapshot.v!++;
    } catch (err) {
      return err as Error;
    }

  // Delete operation
  } else if (op.del) {
    snapshot.data = undefined;
    snapshot.type = null;
    snapshot.v!++;

  // Edit operation
  } else if ('op' in op) {
    var err = applyOpEdit(snapshot, op.op);
    if (err) return err;
    snapshot.v!++;

  // No-op, and we don't have to do anything
  } else {
    snapshot.v!++;
  }
}

function applyOpEdit(snapshot: OTSnapshot, edit: unknown) {
  if (!snapshot.type) return new ShareDBError(ERROR_CODE.ERR_DOC_DOES_NOT_EXIST, 'Document does not exist');

  if (edit === undefined) return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_PROVIDED, 'Missing op');
  var type = types.map[snapshot.type];
  if (!type) return new ShareDBError(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED, 'Unknown type');

  if (type.name === 'json0') {
    var pathError = checkJson0OpPaths(edit);
    if (pathError) return pathError;
  }

  try {
    snapshot.data = type.apply(snapshot.data, edit);
  } catch (err: any) {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_APPLIED, err.message);
  }
}

function isJson0OpComponent(component: any) {
  return !!component && typeof component === 'object' && Array.isArray(component.p);
}

// ot-json0 walks ops with .length and numeric indexing, so it treats array-like
// objects as ops too, and it coerces .length. This traversal has to match it
// exactly: anything ot-json0 will apply has to be checked here. Coercing
// .length or a path segment throws for some objects; ot-json0 throws on those
// too, so they are rejected rather than applied.
// See GHSA-9rqw-j2q5-gg2g
function checkJson0OpPaths(op: any) {
  if (op == null) return;
  try {
    for (var i = 0; i < op.length; i++) {
      var component = op[i];
      if (!isJson0OpComponent(component)) {
        return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_APPLIED, 'Missing path');
      }
      for (var j = 0; j < component.p.length; j++) {
        if (util.isDangerousProperty(component.p[j])) {
          return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_APPLIED, 'Invalid path segment');
        }
      }
      // Transforming against an lm copies it into the other op's path
      if (util.isDangerousProperty(component.lm)) {
        return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_APPLIED, 'Invalid path segment');
      }
    }
  } catch (error: any) {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_NOT_APPLIED, error.message);
  }
}

// Only for ops arriving at submit-request, which reach ot-json0 exactly as
// they came off the wire, with nothing to normalize them on the way. Ops that
// are already committed can only have their paths checked, since ops that
// ot-json0 quietly treats as no-ops were committable by older versions of
// ShareDB
function checkSubmittedJson0Op(op: unknown) {
  if (!Array.isArray(op)) {
    return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'json0 op must be an array');
  }

  for (var i = 0; i < op.length; i++) {
    if (!isJson0OpComponent(op[i])) {
      return new ShareDBError(ERROR_CODE.ERR_OT_OP_BADLY_FORMED, 'Missing path');
    }
  }

  return checkJson0OpPaths(op);
}

function isJson0(type: TypeOrName) {
  if (typeof type === 'string') type = types.map[type];
  return !!type && type.name === 'json0';
}

export function checkOpPathsForType(type: TypeOrName, op: AnyOp) {
  if (!('op' in op)) return;
  if (!isJson0(type)) return;
  return checkJson0OpPaths(op.op);
}

export function checkSubmittedOpForType(type: TypeOrName, op: AnyOp) {
  if (!('op' in op)) return;
  if (!isJson0(type)) return;
  return checkSubmittedJson0Op(op.op);
}

export function transform(type: TypeOrName, op: AnyOp, appliedOp: AnyOp) {
  // There are 16 cases this function needs to deal with - which are all the
  // combinations of create/delete/op/noop from both op and appliedOp
  if (op.v != null && op.v !== appliedOp.v) {
    return new ShareDBError(ERROR_CODE.ERR_OP_VERSION_MISMATCH_DURING_TRANSFORM, 'Version mismatch');
  }

  if (appliedOp.del) {
    if (op.create || 'op' in op) {
      return new ShareDBError(ERROR_CODE.ERR_DOC_WAS_DELETED, 'Document was deleted');
    }
  } else if (
    (appliedOp.create && ('op' in op || op.create || op.del)) ||
    ('op' in appliedOp && op.create)
  ) {
    // If appliedOp.create is not true, appliedOp contains an op - which
    // also means the document exists remotely.
    return new ShareDBError(ERROR_CODE.ERR_DOC_ALREADY_CREATED, 'Document was created remotely');
  } else if ('op' in appliedOp && 'op' in op) {
    // If we reach here, they both have a .op property.
    if (!type) return new ShareDBError(ERROR_CODE.ERR_DOC_DOES_NOT_EXIST, 'Document does not exist');

    if (typeof type === 'string') {
      type = types.map[type];
      if (!type) return new ShareDBError(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED, 'Unknown type');
    }

    // ot-json0 follows appliedOp's paths while transforming, and older servers
    // committed ops without this check. See GHSA-g342-5jf5-cmq8
    var pathError = checkOpPathsForType(type, appliedOp);
    if (pathError) return pathError;

    try {
      op.op = type.transform(op.op, appliedOp.op, 'left');
    } catch (err) {
      return err as Error;
    }
  }

  if (op.v != null) op.v++;
}

/**
 * Apply an array of ops to the provided snapshot.
 *
 * @param snapshot - a Snapshot object which will be mutated by the provided ops
 * @param ops - an array of ops to apply to the snapshot
 * @param options - options (currently for internal use only)
 * @return an error object if applicable
 */
export function applyOps(snapshot: OTSnapshot, ops: AnyOp[], options?: {_normalizeLegacyJson0Ops?: boolean}) {
  options = options || {};
  for (var index = 0; index < ops.length; index++) {
    var op = ops[index];
    // normalizeLegacyJson0Ops() applies op components itself, so paths have to
    // be checked before it runs, not just in exports.apply()
    var pathError = exports.checkOpPathsForType(snapshot.type, op);
    if (pathError) return pathError;
    if (options._normalizeLegacyJson0Ops) {
      try {
        normalizeLegacyJson0Ops(snapshot, op);
      } catch (error) {
        return new ShareDBError(
          ERROR_CODE.ERR_OT_LEGACY_JSON0_OP_CANNOT_BE_NORMALIZED,
          'Cannot normalize legacy json0 op'
        );
      }
    }
    snapshot.v = op.v;
    var error = exports.apply(snapshot, op);
    if (error) return error;
  }
}

export function transformPresence(
  this: typeof import('./ot'),
  presence: Pick<PresenceMessage, 'p' | 't' | 'v'>,
  op: AnyOp,
  isOwnOp?: boolean
) {
  var opError = this.checkOp(op);
  if (opError) return opError;

  var type: TypeOrName = presence.t;
  if (typeof type === 'string') {
    type = types.map[type];
  }
  if (!type) return new ShareDBError(ERROR_CODE.ERR_DOC_TYPE_NOT_RECOGNIZED, 'Unknown type');
  if (!util.supportsPresence(type)) {
    return new ShareDBError(ERROR_CODE.ERR_TYPE_DOES_NOT_SUPPORT_PRESENCE, 'Type does not support presence');
  }

  if (op.create || op.del) {
    presence.p = null;
    presence.v!++;
    return;
  }

  try {
    presence.p = presence.p === null ?
      null :
      type.transformPresence(presence.p, op.op, isOwnOp!);
  } catch (error: any) {
    return new ShareDBError(ERROR_CODE.ERR_PRESENCE_TRANSFORM_FAILED, error.message || error);
  }

  presence.v!++;
}

/**
 * json0 had a breaking change in https://github.com/ottypes/json0/pull/40
 * The change added stricter type checking, which breaks fetchSnapshot()
 * when trying to rebuild a snapshot from old, committed ops that didn't
 * have this stricter validation. This method fixes up legacy ops to
 * pass the stricter validation
 */
function normalizeLegacyJson0Ops(snapshot: OTSnapshot, json0Op: AnyOp) {
  if (snapshot.type !== types.defaultType.uri) return;
  var components = json0Op.op;
  if (!components) return;
  var data = snapshot.data;

  // type.apply() makes no guarantees about mutating the original data, so
  // we need to clone. However, we only need to apply() if we have multiple
  // components, so avoid cloning if we don't have to.
  if (components.length > 1) data = util.clone(data);

  for (var i = 0; i < components.length; i++) {
    var component = components[i];
    if (typeof component.lm === 'string') component.lm = +component.lm;
    var path = component.p;
    var element = data;
    for (var j = 0; j < path.length; j++) {
      var key = path[j];
      // https://github.com/ottypes/json0/blob/73db17e86adc5d801951d1a69453b01382e66c7d/lib/json0.js#L21
      if (Object.prototype.toString.call(element) == '[object Array]') path[j] = +key;
      // https://github.com/ottypes/json0/blob/73db17e86adc5d801951d1a69453b01382e66c7d/lib/json0.js#L32
      else if (element.constructor === Object) path[j] = key.toString();
      element = element[key];
    }

    // Apply to update the snapshot, so we can correctly check the path for
    // the next component. We don't need to do this on the final iteration,
    // since there's no more ops.
    if (i < components.length - 1) data = types.defaultType.apply(data, [component]);
  }
}
