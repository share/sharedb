import util = require('../../util');
import type Connection = require('../connection');
import type Presence = require('./presence');
import type {Callback, PresenceMessage} from '../../sharedb';

export = RemotePresence;

class RemotePresence {
  presence: Presence;
  presenceId: string;
  connection: Connection;
  value: any;
  presenceVersion: number | null;

  constructor(presence: Presence, presenceId: string) {
    this.presence = presence;
    this.presenceId = presenceId;
    this.connection = this.presence.connection;

    this.value = null;
    this.presenceVersion = 0;
  }

  receiveUpdate(message: PresenceMessage) {
    if (message.pv < this.presenceVersion!) return;
    this.value = message.p;
    this.presenceVersion = message.pv;
    this.presence._updateRemotePresence(this);
  }

  destroy(callback?: Callback) {
    delete this.presence._remotePresenceInstances[this.presenceId];
    delete this.presence.remotePresences[this.presenceId];
    if (callback) util.nextTick(callback);
  }
}
