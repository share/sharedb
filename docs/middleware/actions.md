---
title: Actions
nav_order: 2
layout: default
parent: Middleware
---

# Middleware actions
{: .no_toc }

1. TOC
{:toc}

The actions represent different stages of information flow through the server. These hooks are also available on [`backend.MIDDLEWARE_ACTIONS`]({{ site.baseurl }}{% link api/backend.md %}#middleware_actions--object).

All of the actions will have these `context` properties:

`action` -- string

> The triggered middleware action

`agent` -- [Agent]({{ site.baseurl }}{% link api/agent.md %})

> The [`Agent`]({{ site.baseurl }}{% link api/agent.md %}) communicating with the client

`backend` -- [Backend]({{ site.baseurl }}{% link api/backend.md %})

> The [`Backend`]({{ site.baseurl }}{% link api/backend.md %}) handling the request

## `'connect'`

A new client connected to the server.

This action has these additional `context` properties:

`stream` -- [Stream](https://nodejs.org/api/stream.html)

> The [`Stream`](https://nodejs.org/api/stream.html) that connected

`req` -- Object

> The `request` argument provided to [`backend.listen()`]({{ site.baseurl }}{% link api/backend.md %}#listen)

## `'receive'`

The server received a message from a client.

This action has these additional `context` properties:

`data` -- Object

> The received data

## `'reply'`

The server is about to send a non-error reply to a client message.

This action has these additional `context` properties:

`request` -- Object

> The client's received request

`reply` -- Object

> The reply about to be sent

## `'receivePresence'`

Presence information has just been received from a client. The presence has not yet been transformed against any ops it has missed.

{: .warn }
Presence is not covered by document permissions. See [Access control]({{ site.baseurl }}{% link presence.md %}#access-control).

This action has these additional `context` properties:

`collection` -- string

> The collection the presence is associated with

`presence` -- Object

> The presence object that was received. Its shape depends on its [type]({{ site.baseurl }}{% link types/index.md %})
>
> `presence.p` is `null` when the presence leaves the channel: when it is destroyed, or when its client unsubscribes or disconnects. When its client unsubscribes or disconnects, the leave reuses the client's latest `presence` object for that ID, which passes through this middleware again with `p` set to `null` and any changes from its first pass kept, even if it is still being processed. Middleware with side effects should expect to see the same presence object twice.
>
> A presence that passes this middleware may still not be broadcast. If a newer presence with the same ID from the same client, or its leave, replaces it before it is published, its client gets an acknowledgement but nobody else receives it.

## `'sendPresence'`

Presence information is about to be sent to a client.

{: .warn }
Presence is not covered by document permissions. See [Access control]({{ site.baseurl }}{% link presence.md %}#access-control).

This action has these additional `context` properties:

`collection` -- string

> The collection the presence is associated with

`presence` -- Object

> The presence object being sent. Its shape depends on its [type]({{ site.baseurl }}{% link types/index.md %})

## `'query'`

A new query request is about to be submitted to the database

This action has these additional `context` properties:

`index` -- string

> The name of the query's collection or [projection]({{ site.baseurl }}{% link projections.md %})

`collection` -- string

> The name of the query's target collection

`projection` -- Object

> The query's [projection]({{ site.baseurl }}{% link projections.md %}): its `target` collection and its `fields`. `undefined` if `index` isn't a projection

`fields` -- Object

> The query's projection [fields]({{ site.baseurl }}{% link api/backend.md %}#addprojection). `undefined` if `index` isn't a projection

`channel` -- string (deprecated)

> This property is deprecated use `channels` instead. The [Pub/Sub]({{ site.baseurl }}{% link adapters/pub-sub.md %}) channels the query will subscribe to. Defaults to its collection channel.

`channels` -- string[]

> The [Pub/Sub]({{ site.baseurl }}{% link adapters/pub-sub.md %}) channels the query will subscribe to. Defaults to its collection channel.

`query` -- Object

> The query being submitted to the database adapter

`options` -- Object

> The query [options]({{ site.baseurl }}{% link api/connection.md %}#createfetchquery). Any `fields`, `pollInterval` or `pollDebounce` sent by the client has already been removed. Set `pollInterval` or `pollDebounce` here to control how often this query polls the database. Both default to 0, except that `pollDebounce` defaults to 1000 ms for a query on more than one channel.

`db` -- [DB]({{ site.baseurl }}{% link adapters/database.md %})

> The database the query will be run against. `null` until every `'query'` middleware has called `next()`: to run the query against one of the backend's [`extraDbs`]({{ site.baseurl }}{% link api/backend.md %}#options), set `options.db` to its name

## `'readSnapshots'`

One or more snapshots were loaded from the database for a fetch, subscribe or query.

{: .warn }
Ops sent to the client do not pass through this action. Read access control also needs [`'op'`](#op) middleware. See [Access control]({{ site.baseurl }}{% link middleware/access-control.md %}).

This action has these additional `context` properties:

`index` -- string

> The name the client is reading through: the [projection]({{ site.baseurl }}{% link projections.md %})'s name if it's reading through a projection, and otherwise the same as `collection`

`collection` -- string

> The collection the snapshots belong to

`snapshots` -- [Snapshot[]]({{ site.baseurl }}{% link api/snapshot.md %})

> The [`Snapshot`]({{ site.baseurl }}{% link api/snapshot.md %})s being read

`snapshotType` -- string

> One of:
> - `current` -- the snapshots are the latest version
> - `byVersion` -- the snapshots are being fetched by version
> - `byTimestamp` -- the snapshots are being fetched by timestamp

## `'op'`

An operation is being read for a client, from the database or over [pub/sub]({{ site.baseurl }}{% link pub-sub.md %}), usually to send to it.

{: .warn }
Snapshots sent to the client do not pass through this action. Read access control also needs [`'readSnapshots'`](#readsnapshots) middleware. See [Access control]({{ site.baseurl }}{% link middleware/access-control.md %}).

This action has these additional `context` properties:

`index` -- string

> The name the client is reading through: the [projection]({{ site.baseurl }}{% link projections.md %})'s name if it's reading through a projection, and otherwise the same as `collection`

`collection` -- string

> The collection of the op

`id` -- string

> The document ID

`op` -- Object

> The op being read

## `'submit'`

An operation has been submitted to the server.

This action has these additional `context` properties:

`collection` -- string
> The collection of the op

`id` -- string
> The document ID

`op` -- Object
> The submitted op

`snapshot` -- [`Snapshot`]({{ site.baseurl }}{% link api/snapshot.md %})
> The snapshot

`extra` -- Object
> `undefined` if the op was submitted without one, such as through [`backend.submit()`]({{ site.baseurl }}{% link api/backend.md %}#submit)
>
> `extra.source` -- Object
>> The submitted source when [`doc.submitSource`]({{ site.baseurl }}{% link api/doc.md %}#submitsource--boolean) is set to `true`

`custom` -- Object
> For custom use in middleware. Unlike [`agent.custom`]({{ site.baseurl }}{% link api/agent.md %}#custom--object), it only lasts for this op's submission

`saveMilestoneSnapshot` -- boolean
> Flag to control [saving a milestone snapshot]({{ site.baseurl }}{% link adapters/milestone.md%}#requesting-snapshots)

`suppressPublish` -- boolean
> Flag to prevent broadcasting over [pub/sub]({{ site.baseurl }}{% link pub-sub.md %})

`retries` -- number
> The number of times the op has attempted to submit

`maxRetries` -- number
> The maximum number of times to retry submitting the op

`channels` -- string[]
> The [pub/sub]({{ site.baseurl }}{% link pub-sub.md %}) channels the op will publish to

## `'apply'`

An operation is about to be applied to a snapshot, before committing.

This action has the same additional `context` properties as [`'submit'`](#submit).

## `'commit'`

An operation was applied to a snapshot, and is about to be committed to the database.

This action has the same additional `context` properties as [`'submit'`](#submit).

## `'retry'`

An operation lost the race to commit, because another op was committed to the same document first. The op is about to be retried: the snapshot will be fetched again, and the op transformed against the newer ops before passing through [`'apply'`](#apply) and [`'commit'`](#commit) again. [`'submit'`](#submit) is not triggered again.

This is the place to reset any state that middleware stored on the request during the failed attempt.

Before this action, the request is reset ready for the next attempt: any [fixups]({{ site.baseurl }}{% link middleware/op-submission.md %}#mutating-ops) are undone, and `snapshot` and `channels` are `null` until the next attempt fetches the snapshot again.

This action has the same additional `context` properties as [`'submit'`](#submit).

## `'afterWrite'`

An operation and its updated snapshot were successfully written to the database.

This action has the same additional `context` properties as [`'submit'`](#submit).
