import type { ClientMessage, DaemonMessage } from '@claudio/protocol';

const RECONNECT_MS = 2000;

type Handlers = {
  onOpen: () => void;
  onMessage: (message: DaemonMessage) => void;
  onConnection: (connected: boolean) => void;
};

// Phones drop the socket whenever the browser goes to the background, so the connection reopens itself
// and `onOpen` runs again each time to re-declare what this client is watching.
export class Connection {
  private socket!: WebSocket;
  private closed = false;

  constructor(private handlers: Handlers) {
    this.connect();
  }

  send(message: ClientMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  isOpen(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.closed = true;
    this.socket.close();
  }

  private connect(): void {
    this.socket = new WebSocket(`wss://${window.location.host}/ws`);
    this.socket.onopen = () => {
      this.handlers.onConnection(true);
      this.handlers.onOpen();
    };
    this.socket.onmessage = (event) => this.handlers.onMessage(JSON.parse(event.data as string) as DaemonMessage);
    this.socket.onclose = () => {
      if (this.closed) return;
      this.handlers.onConnection(false);
      setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }
}
