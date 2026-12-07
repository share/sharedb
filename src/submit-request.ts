import ot = require('./ot');
import projections = require('./projections');
import ShareDBError = require('./error');
import types = require('./types');
import protocol = require('./protocol');
import util = require('./util');
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
import type Agent = require('./agent');
import type Backend = require('./backend');
import type {AnyOp, CommittedOp} from './ot';
import type {
  BackendSubmitOptions,
  CreateOp,
  DeleteOp,
  EditOp,
  ReadonlyProjection,
  Rejection,
  Snapshot,
  SnapshotMeta
} from './sharedb';
=======
import type Backend = require('./backend');
import type {CreateOp, DeleteOp, EditOp, ReadonlyProjection, Snapshot, SnapshotMeta} from './sharedb';
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7

var ERROR_CODE = ShareDBError.CODES;

type SubmitCallback = (err?: Rejection | null) => void;

class SubmitRequest {
  backend: Backend;
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
  agent: Agent;
=======
  agent: Backend.Agent;
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
  index: string;
  projection: ReadonlyProjection | undefined;
  collection: string;
  id: string;
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
  op: AnyOp & (CreateOp | DeleteOp | EditOp);
  options: BackendSubmitOptions | null;
  extra: {source?: any};
=======
  op: CreateOp | DeleteOp | EditOp;
  options: any;
  extra: {
    source?: any;
  } | undefined;
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
  start: number;

  /** Set as this request is sent through middleware */
  action: keyof Backend.middleware.ActionContextMap | null;

  /** For custom use in middleware */
  custom: {[key: string]: any};

  /**
   * Whether or not to store a milestone snapshot. If left as null, the milestone
   * snapshots are saved according to the interval provided to the milestone db
   * options. If overridden to a boolean value, then that value is used instead of
   * the interval logic.
   */
  saveMilestoneSnapshot: boolean | null;

  suppressPublish: boolean | null;
  maxRetries: number | null;
  retries: number;

  /** return values */
  snapshot: Snapshot | null;

<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
  ops: CommittedOp[];
  channels: string[] | null;
  _fixupOps: Array<Pick<AnyOp, 'src' | 'seq' | 'v' | 'op'>>;
=======
  ops: any[];
  channels: string[] | null;
  _fixupOps: EditOp[];
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
  _opBeforeFixups: {data?: any; op?: any} | null;

  constructor(
    backend: Backend,
    agent: Agent,
    index: string,
    id: string,
    op: SubmitRequest['op'],
    options: BackendSubmitOptions | null
  ) {
    this.backend = backend;
    this.agent = agent;
    // If a projection, rewrite the call into a call against the collection
    var projection = backend.projections[index];
    this.index = index;
    this.projection = projection;
    this.collection = (projection) ? projection.target : index;
    this.id = id;
    this.op = op;
    this.options = options;

    this.extra = op.x!;
    delete op.x;

    this.start = Date.now();
    this._addOpMeta();

    this.action = null;
    this.custom = Object.create(null);

    this.saveMilestoneSnapshot = null;
    this.suppressPublish = backend.suppressPublish;
    this.maxRetries = backend.maxSubmitRetries;
    this.retries = 0;

    this.snapshot = null;
    this.ops = [];
    this.channels = null;
    this._fixupOps = [];
    this._opBeforeFixups = null;
  }

  $fixup(op: any) {
    if (this.action !== this.backend.MIDDLEWARE_ACTIONS.apply) {
      throw new ShareDBError(
        ERROR_CODE.ERR_FIXUP_IS_ONLY_VALID_ON_APPLY,
        'fixup can only be called during the apply middleware'
      );
    }

    if ((this.op as DeleteOp).del) {
      throw new ShareDBError(
        ERROR_CODE.ERR_CANNOT_FIXUP_DELETION,
        'fixup cannot be applied on deletion ops'
      );
    }

<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
    var typeId = this.op.create ? this.op.create.type : this.snapshot!.type;
=======
    var typeId = (this.op as CreateOp).create ? (this.op as CreateOp).create.type : this.snapshot!.type;
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
    var type = types.map[typeId!];
    if (typeof type.compose !== 'function') {
      throw new ShareDBError(
        ERROR_CODE.ERR_TYPE_DOES_NOT_SUPPORT_COMPOSE,
        typeId + ' does not support compose'
      );
    }

    if (!this._opBeforeFixups) {
      this._opBeforeFixups = (this.op as CreateOp).create ?
        {data: util.clone((this.op as CreateOp).create.data)} :
        {op: util.clone((this.op as EditOp).op)};
    }

    if (
      (this.op as CreateOp).create
    ) (this.op as CreateOp).create.data = type.apply((this.op as CreateOp).create.data, op);
    else (this.op as EditOp).op = type.compose((this.op as EditOp).op, op);

    var fixupOp = {
      src: this.op.src,
      seq: this.op.seq,
      v: this.op.v,
      op: op
    };

    this._fixupOps.push(fixupOp);
  }

  submit(callback: SubmitCallback) {
    var request = this;
    var backend = this.backend;
    var collection = this.collection;
    var id = this.id;
    var op = this.op;
    // Send a special projection so that getSnapshot knows to return all fields.
    // With a null projection, it strips document metadata
    var fields = {$submit: true};

    var snapshotOptions: any = {};
    snapshotOptions.agentCustom = request.agent.custom;
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
    backend.db.getSnapshot(collection, id, fields, snapshotOptions, function(err: Error | null, snapshot: Snapshot) {
=======
    backend.db.getSnapshot(collection, id, fields, snapshotOptions, function(err, snapshot: Snapshot) {
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
      if (err) return callback(err);

      request.snapshot = snapshot;
      request._addSnapshotMeta();

      // The type is only known once we have the snapshot, so this is the earliest
      // we can validate the op against it. It has to happen before the op reaches
      // any type function, including through $fixup() in the apply middleware
      var opError = ot.checkSubmittedOpForType(snapshot.type, op);
      if (opError) return callback(opError);

      if (op.v == null) {
        if ((op as CreateOp).create && snapshot.type && op.src) {
          // If the document was already created by another op, we will return a
          // 'Document already exists' error in response and fail to submit this
          // op. However, this could also happen in the case that the op was
          // already committed and the create op was simply resent. In that
          // case, we should return a non-fatal 'Op already submitted' error. We
          // must get the past ops and check their src and seq values to
          // differentiate.
          request._fetchCreateOpVersion(function(error, version) {
            if (error) return callback(error);
            if (version == null) {
              callback(request.alreadyCreatedError());
            } else {
              op.v = version;
              callback(request.alreadySubmittedError());
            }
          });
          return;
        }

        // Submitting an op with a null version means that it should get the
        // version from the latest snapshot. Generally this will mean the op
        // won't be transformed, though transform could be called on it in the
        // case of a retry from a simultaneous submit
        op.v = snapshot.v;
      }

      if (op.v === snapshot.v) {
        // The snapshot hasn't changed since the op's base version. Apply
        // without transforming the op
        return request.apply(callback);
      }

      if (op.v > snapshot.v) {
        // The op version should be from a previous snapshot, so it should never
        // never exceed the current snapshot's version
        return callback(request.newerVersionError());
      }

      // Transform the op up to the current snapshot version, then apply
      var from = op.v;
      backend.db.getOpsToSnapshot(collection, id, from, snapshot, {metadata: true}, function(err, ops) {
        if (err) return callback(err);

        if (ops.length !== snapshot.v - from) {
          return callback(request.missingOpsError());
        }

        err = request._transformOp(ops);
        if (err) return callback(err);

        var skipNoOp = backend.doNotCommitNoOps &&
          protocol.checkAtLeast(request.agent.protocol, '1.2') &&
          (request.op as EditOp).op &&
          (request.op as EditOp).op.length === 0;

        if (skipNoOp) {
          // The op is a no-op, either because it was submitted as such, or - more
          // likely - because it was transformed into one. Let's avoid committing it
          // and tell the client.
          return callback(request.noOpError());
        }

        if (op.v !== snapshot.v) {
          // This shouldn't happen, but is just a final sanity check to make
          // sure we have transformed the op to the current snapshot version
          return callback(request.versionAfterTransformError());
        }

        request.apply(callback);
      });
    });
  }

  apply(callback: SubmitCallback) {
    // If we're being projected, verify that the op is allowed
    var projection = this.projection;
    if (projection && !projections.isOpAllowed(this.snapshot!.type, projection.fields, this.op)) {
      return callback(this.projectionError());
    }

    // Always set the channels before each attempt to apply. If the channels are
    // modified in a middleware and we retry, we want to reset to a new array
    this.channels = this.backend.getChannels(this.collection, this.id);

    var request = this;
    this.backend.trigger(this.backend.MIDDLEWARE_ACTIONS.apply, this.agent, this, function(err) {
      if (err) return callback(err);

      // Apply the submitted op to the snapshot
      err = ot.apply(request.snapshot!, request.op);
      if (err) return callback(err);

      request.commit(callback);
    });
  }

  commit(callback: SubmitCallback) {
    var request = this;
    var backend = this.backend;
    backend.trigger(backend.MIDDLEWARE_ACTIONS.commit, this.agent, this, function(err) {
      if (err) return callback(err);
      if (request._fixupOps.length) request.op.m.fixup = request._fixupOps;
      if ((request.op as CreateOp).create) {
        // When we create the snapshot, we store a pointer to the op that created
        // it. This allows us to return OP_ALREADY_SUBMITTED errors when appropriate.
        request.snapshot!.m!._create = {
          src: request.op.src,
          seq: request.op.seq,
          v: request.op.v
        };
      }

      // Try committing the operation and snapshot to the database atomically
      backend.db.commit(
        request.collection,
        request.id,
        request.op,
        request.snapshot,
        request.options,
        function(err, succeeded) {
          if (err) return callback(err);
          if (!succeeded) {
            // Between our fetch and our call to commit, another client committed an
            // operation. We expect this to be relatively infrequent but normal.
            return request.retry(callback);
          }
          if (!request.suppressPublish) {
            var op: SubmitRequest['op'] & {i?: string} = request.op;
            op.c = request.collection;
            op.d = request.id;
            op.m = undefined;
            // Needed for agent to detect if it can ignore sending the op back to
            // the client that submitted it in subscriptions
            if (request.collection !== request.index) op.i = request.index;
            backend.pubsub.publish(request.channels!, op);
          }
          if (request._shouldSaveMilestoneSnapshot(request.snapshot)) {
            request.backend.milestoneDb.saveMilestoneSnapshot(request.collection, request.snapshot!);
          }
          callback();
        });
    });
  }

  retry(callback: SubmitCallback) {
    this.retries++;
    if (this.maxRetries != null && this.retries > this.maxRetries) {
      return callback(this.maxRetriesError());
    }
    this._resetFixups();
    // Unset the failed attempt's results, which the next attempt replaces
    this.snapshot = null;
    this.channels = null;
    this.backend.emit('timing', 'submit.retry', Date.now() - this.start, this);
    var request = this;
    this.backend.trigger(this.backend.MIDDLEWARE_ACTIONS.retry, this.agent, this, function(err) {
      if (err) return callback(err);
      request.submit(callback);
    });
  }

  /** The fixups must be undone before the op is transformed forward again */
  _resetFixups() {
    this._fixupOps = [];
    delete this.op.m.fixup;
    if (!this._opBeforeFixups) return;
    if ((this.op as CreateOp).create) (this.op as CreateOp).create.data = this._opBeforeFixups.data;
    else (this.op as EditOp).op = this._opBeforeFixups.op;
    this._opBeforeFixups = null;
  }

<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
  _transformOp(ops: CommittedOp[]) {
=======
  _transformOp(ops) {
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
    var type = this.snapshot!.type;
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];

      if (this.op.src && this.op.src === op.src && this.op.seq === op.seq) {
        // The op has already been submitted. There are a variety of ways this
        // can happen in normal operation, such as a client resending an
        // unacknowledged operation at reconnect. It's important we don't apply
        // the same op twice
        if (op.m.fixup) this._fixupOps = op.m.fixup;
        return this.alreadySubmittedError();
      }

      if (this.op.v !== op.v) {
        return this.versionDuringTransformError();
      }

      var err = ot.transform(type, this.op, op);
      if (err) return err;
      delete op.m;
      this.ops.push(op);
    }
  }

  _addOpMeta() {
    this.op.m = {
      ts: this.start
    };
    if ((this.op as CreateOp).create) {
      // Consistently store the full URI of the type, not just its short name
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
      this.op.create.type = ot.normalizeType(this.op.create.type!)!;
=======
      (this.op as CreateOp).create.type = ot.normalizeType((this.op as CreateOp).create.type)!;
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
    }
  }

  _addSnapshotMeta() {
    var meta = this.snapshot!.m || (this.snapshot!.m = {} as SnapshotMeta);
<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
    if (this.op.create) {
      meta.ctime = this.start;
    } else if (this.op.del) {
=======
    if ((this.op as CreateOp).create) {
      meta.ctime = this.start;
    } else if ((this.op as DeleteOp).del) {
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
      this.op.m.data = this.snapshot!.data;
    }
    meta.mtime = this.start;
  }

  _shouldSaveMilestoneSnapshot(snapshot: Snapshot | null) {
    // If the flag is null, it's not been overridden by the consumer, so apply the interval
    if (this.saveMilestoneSnapshot === null) {
      return snapshot && snapshot.v % this.backend.milestoneDb.interval! === 0;
    }

    return this.saveMilestoneSnapshot;
  }

<<<<<<< 212bad4e85571d178984ed0c520abdd2a3beaf15
  _fetchCreateOpVersion(callback: (error: Error | null, version?: number | null) => void) {
=======
  _fetchCreateOpVersion(callback) {
>>>>>>> 4fd9b2311a97f530b528e9c95a60501ac1dac7f7
    var create = this.snapshot!.m!._create;
    if (create) {
      var version = (create.src === this.op.src && create.seq === this.op.seq) ? create.v : null;
      return callback(null, version);
    }

    // We can only reach here if the snapshot is missing the create metadata.
    // This can happen if a client tries to re-create or resubmit a create op to
    // a "legacy" snapshot that existed before we started adding the meta (should
    // be uncommon) or when using a driver that doesn't support metadata (eg Postgres).
    this.backend.db.getCommittedOpVersion(this.collection, this.id, this.snapshot, this.op, null, callback);
  }

  /** Non-fatal client errors: */
  alreadySubmittedError() {
    return new ShareDBError(ERROR_CODE.ERR_OP_ALREADY_SUBMITTED, 'Op already submitted');
  }

  rejectedError() {
    return new ShareDBError(ERROR_CODE.ERR_OP_SUBMIT_REJECTED, 'Op submit rejected');
  }

  /** Fatal client errors: */
  alreadyCreatedError() {
    return new ShareDBError(ERROR_CODE.ERR_DOC_ALREADY_CREATED, 'Invalid op submitted. Document already created');
  }

  newerVersionError() {
    return new ShareDBError(
      ERROR_CODE.ERR_OP_VERSION_NEWER_THAN_CURRENT_SNAPSHOT,
      'Invalid op submitted. Op version newer than current snapshot'
    );
  }

  projectionError() {
    return new ShareDBError(
      ERROR_CODE.ERR_OP_NOT_ALLOWED_IN_PROJECTION,
      'Invalid op submitted. Operation invalid in projected collection'
    );
  }

  /** Fatal internal errors: */
  missingOpsError() {
    return new ShareDBError(
      ERROR_CODE.ERR_SUBMIT_TRANSFORM_OPS_NOT_FOUND,
      'Op submit failed. DB missing ops needed to transform it up to the current snapshot version'
    );
  }

  versionDuringTransformError() {
    return new ShareDBError(
      ERROR_CODE.ERR_OP_VERSION_MISMATCH_DURING_TRANSFORM,
      'Op submit failed. Versions mismatched during op transform'
    );
  }

  versionAfterTransformError() {
    return new ShareDBError(
      ERROR_CODE.ERR_OP_VERSION_MISMATCH_AFTER_TRANSFORM,
      'Op submit failed. Op version mismatches snapshot after op transform'
    );
  }

  maxRetriesError() {
    return new ShareDBError(
      ERROR_CODE.ERR_MAX_SUBMIT_RETRIES_EXCEEDED,
      'Op submit failed. Exceeded max submit retries of ' + this.maxRetries
    );
  }

  noOpError() {
    return new ShareDBError(
      ERROR_CODE.ERR_NO_OP,
      'Op is a no-op. Skipping apply.'
    );
  }
}

export = SubmitRequest;
