import {Duplex} from 'stream';
import logger = require('./logger');
import util = require('./util');

class StreamSocket {
  readyState: number;
  stream: ServerStream;

  constructor() {
    this.readyState = 0;
    this.stream = new (ServerStream as unknown as new (socket: StreamSocket) => ServerStream)(this);
  }

  _open(): void {
    if (this.readyState !== 0) return;
    this.readyState = 1;
    this.onopen();
  }

  close(reason?: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    // Signal data writing is complete. Emits the 'end' event
    this.stream.push(null);
    this.onclose(reason || 'closed');
  }

  send(data: string): void {
    // Data is an object
    this.stream.push(JSON.parse(data));
  }

  declare onmessage: (event: {data: string}) => void;
  declare onclose: (reason: string) => void;
  declare onerror: (error: Error) => void;
  declare onopen: () => void;

  static {
    StreamSocket.prototype.onmessage = util.doNothing;
  }

  static {
    StreamSocket.prototype.onclose = util.doNothing;
  }

  static {
    StreamSocket.prototype.onerror = util.doNothing;
  }

  static {
    StreamSocket.prototype.onopen = util.doNothing;
  }
}

export = StreamSocket;

function ServerStream(this: ServerStream, socket: StreamSocket) {
  Duplex.call(this, {objectMode: true});

  this.socket = socket;

  this.on('error', function(error) {
    logger.warn('ShareDB client message stream error', error);
    socket.close('stopped');
  });

  // The server ended the writable stream. Triggered by calling stream.end()
  // in agent.close()
  this.on('finish', function() {
    socket.close('stopped');
  });
}
util.inherits(ServerStream, Duplex);
interface ServerStream extends Duplex {
  socket: StreamSocket;
  isServer: boolean;
}

ServerStream.prototype.isServer = true;

ServerStream.prototype._read = util.doNothing;

ServerStream.prototype._write = function(
  this: ServerStream,
  chunk: unknown,
  encoding: BufferEncoding,
  callback: (error?: Error | null) => void
) {
  var socket = this.socket;
  util.nextTick(function() {
    if (socket.readyState !== 1) return;
    socket.onmessage({data: JSON.stringify(chunk)});
    callback();
  });
};
