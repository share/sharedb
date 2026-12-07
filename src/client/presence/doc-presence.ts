import Presence = require('./presence');
import LocalDocPresence = require('./local-doc-presence');
import RemoteDocPresence = require('./remote-doc-presence');
import type ShareDBError = require('../../error');
import type Connection = require('../connection');
import type {PresenceMessage} from '../../sharedb';

class DocPresence extends Presence {
  collection: string;
  id: string;

  constructor(connection: Connection, collection: string, id: string) {
    var channel = DocPresence.channel(collection, id);
    super(connection, channel);

    this.collection = collection;
    this.id = id;
  }

  _receiveUpdate(error: ShareDBError | null, message: PresenceMessage) {
    var isForThisDoc = message.c === this.collection && message.d === this.id;
    if (!error && !isForThisDoc) return;
    Presence.prototype._receiveUpdate.call(this, error, message);
  }

  _createLocalPresence(id: string) {
    return new LocalDocPresence(this, id);
  }

  _createRemotePresence(id: string) {
    return new RemoteDocPresence(this, id);
  }

  static channel(collection: string, id: string) {
    return collection + '.' + id;
  }
}

export = DocPresence;
