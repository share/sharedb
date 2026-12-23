---
title: Promises
nav_order: 11
layout: default
---

# Promises
{: .no_toc }

1. TOC
{:toc}

ShareDB's asynchronous methods take callbacks. They can also return promises, if you opt in by importing `sharedb/lib/promises`:

```js
require('sharedb/lib/promises')

const doc = connection.get('books', 'northern-lights')
await doc.fetch()
await doc.submitOp([{p: ['title'], oi: 'Northern Lights'}])
```

From an ES module running natively in Node.js, include the file extension:

```js
import 'sharedb/lib/promises.js'
```

This works on both the client and the server, and only needs importing once. In TypeScript, it also makes the methods' types return promises. A global `Promise` is required.

## Behaviour

Once opted in, an asynchronous method called **without** a callback returns a promise. If the method fails, the promise rejects, and no `'error'` event is emitted.

A method called **with** a callback works exactly as it does without opting in, and does not return a promise.

`'error'` events are still emitted for errors that don't belong to a method call, such as when ShareDB fails to fetch a document in the background.

### Queries

[`connection.createFetchQuery()`]({{ site.baseurl }}{% link api/connection.md %}#createfetchquery) and [`connection.createSubscribeQuery()`]({{ site.baseurl }}{% link api/connection.md %}#createsubscribequery) never return a promise. They always return a [`Query`]({{ site.baseurl }}{% link api/query.md %}), so that you can attach event handlers straight away. If they are called without a callback, errors are emitted as `'error'` events on the `Query`.

### Promises that may never settle

In some cases ShareDB never calls a method's callback, so its promise never settles either. Known cases are:

- [`presence.subscribe()`]({{ site.baseurl }}{% link api/presence.md %}#subscribe), and `submit()`, `send()` and `destroy()` on a local presence, if the server's [`presence`]({{ site.baseurl }}{% link api/backend.md %}) option is not enabled
- [`localPresence.submit()`]({{ site.baseurl }}{% link api/local-presence.md %}#submit), `send()` and `destroy()`, if the connection drops after the presence is sent but before the server acknowledges it
- `localPresence.submit()`, `send()` and `destroy()` on a document's presence, if the document is deleted before the presence is sent
- `localPresence.submit()` and `send()` on a document's presence, if the document is hard rolled back before the presence is sent
- `localPresence.submit()`, `send()` and `destroy()`, if the local presence has already been destroyed
- [`doc.submitOp()`]({{ site.baseurl }}{% link api/doc.md %}#submitop), if the op is invalid and is submitted while an earlier op is still waiting to be sent
- `connection.whenNothingPending()`, if a query it is waiting for is destroyed before its first results arrive

[`presence.destroy()`]({{ site.baseurl }}{% link api/presence.md %}#destroy) waits for each of its local presences to be destroyed, so it is affected by the same cases.

### Unregistered types

If a document's type has not been [registered]({{ site.baseurl }}{% link types/index.md %}) on the client, `doc.fetch()`, `doc.subscribe()`, `doc.ingestSnapshot()` and `doc.create()` still emit an `'error'` event. Their promises may then resolve anyway, reject (sometimes with a different error), or never settle, so register every type before using it.

## Migrating existing code

{: .warn }
Opting in applies to the whole process, including any dependencies that use the same copy of ShareDB. Every call without a callback changes at once: its errors become promise rejections instead of `'error'` events. By default, Node.js exits on an unhandled rejection.

Calls that pass a callback are unaffected, so they can be moved over to promises one at a time. Before opting in, check every call that does **not** pass a callback, and either:

- handle the returned promise's rejection; or
- pass a callback

If you rely on an `'error'` handler to catch errors from calls like these, you can handle their rejections globally instead:

```js
// Browser
window.addEventListener('unhandledrejection', (event) => {
  handleError(event.reason)
})

// Node.js
process.on('unhandledRejection', (error) => {
  handleError(error)
})
```
