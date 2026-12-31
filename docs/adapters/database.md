---
title: Database adapters
nav_order: 1
layout: default
parent: Adapters
---

# Database adapters
{: .no_toc }

1. TOC
{:toc}

The database adapter is responsible for persisting document contents and ops.

## Available adapters

### MemoryDB

ShareDB ships with an in-memory, non-persistent database. This is useful for testing. Its default `query` method returns all documents in the collection without applying filters.

{: .warn }
`MemoryDB` does not persist its data between app restarts, and is **not** suitable for use in a Production environment.

### ShareDBMongo

[`sharedb-mongo`](https://github.com/share/sharedb-mongo) is backed by MongoDB, with full query support.

### ShareDBMingoMemory

[`sharedb-mingo-memory`](https://github.com/share/sharedb-mingo-memory) is an in-memory database that implements a subset of Mongo operations, including queries. This can be useful for testing against a MongoDB-like ShareDB instance.

### ShareDBPostgres

[`sharedb-postgres`](https://github.com/share/sharedb-postgres) is backed by PostgreSQL, and has no query support.

## Usage

An instance of a database adapter should be provided to the [`Backend()` constructor]({{ site.baseurl }}{% link api/backend.md %}#backend-constructor)'s `db` option:

```js
const backend = new Backend({
  db: new MemoryDB(),
})
```

## Writing an adapter

Extend `ShareDB.DB` and implement these three methods for reading and writing individual documents.
Each method takes a Node-style callback as its last argument. Call it once, passing the error as the
first argument if the operation fails.

| Method | Successful result |
| --- | --- |
| `getSnapshot(collection, id, fields, options, callback)` | Call `callback(null, snapshot)` with the current snapshot. For a document that has never existed, return a snapshot at version zero. |
| `getOps(collection, id, from, to, options, callback)` | Call `callback(null, ops)` with operations in version order, including `from` and excluding `to`. A null `to` means through the latest operation. |
| `commit(collection, id, op, snapshot, options, callback)` | Store the operation and its resulting snapshot together. Call `callback(null, true)` on success or `callback(null, false)` if another writer has already advanced the version. |

For example, if the stored version is 3, a commit with `op.v === 3` advances the snapshot to version 4.
A second writer trying to commit at version 3 must get `false` without overwriting the first write.
ShareDB can then fetch the intervening operation with `getOps` and retry.

The base class provides `getSnapshotBulk` and `getOpsBulk` using the single-document methods.
Override `close(callback)` if your adapter owns resources such as a connection pool. The callback is optional.
For query support, implement `query(collection, query, fields, options, callback)` and return
`callback(null, snapshots, extra)`, where `extra` is optional.

See [MemoryDB](https://github.com/share/sharedb/blob/main/src/db/memory.ts) for an implementation.
Run the [adapter test suite](https://github.com/share/sharedb/blob/main/test/db.ts) from a Mocha test
with a factory that creates a fresh adapter for each test:

```js
const runDbTests = require('sharedb/test/db')
const MyDB = require('./my-db')

runDbTests({
  create(callback) {
    callback(null, new MyDB())
  }
})
```

For adapters that support queries, also provide `getQuery(options)` to translate the suite's generic
queries into the adapter's query format.
