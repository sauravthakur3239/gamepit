// Connection to an online race room: WebSocket, keep-alive pings, timeout and server clock estimate.
import { PROTO } from './sim/net.js';

const CONNECT_TIMEOUT_MS = 10000;

export class Online {
  constructor(onMessage, onClose) {
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.ws = null;
    this.pinger = null;
    this.connectTimer = null;
    this.connected = false;
    this.code = null;
    this.offset = 0; // server time - local time, ms
    this.bestRtt = Infinity;
    this.rtt = 0;
    this.samples = [];
  }

  connect(code, pub, hello) {
    this.close();
    this.code = code;
    this.offset = 0;
    this.bestRtt = Infinity;
    this.rtt = 0;
    this.samples.length = 0;
    this.connected = false;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/ws?room=${code}${pub ? '&pub=1' : ''}`));

    this.connectTimer = setTimeout(() => {
      if (this.ws === ws && ws.readyState === WebSocket.CONNECTING) {
        this.close();
        this.onClose('timeout');
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws) return;
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.connected = true;
      this.send({ t: 'hi', v: PROTO, ...hello });
      this.ping();
      this.pinger = setInterval(() => this.ping(), 2000);
    };

    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'pong') return this.pong(m);
      if (m.t === 'room' && this.bestRtt === Infinity && typeof m.now === 'number') {
        this.offset = m.now - Date.now();
      }
      this.onMessage(m);
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
      clearInterval(this.pinger);
      this.pinger = null;
      this.connected = false;
      this.ws = null;
      this.onClose('closed');
    };
  }

  get open() {
    return !!this.ws && this.ws.readyState === 1;
  }

  send(m) {
    if (this.open) this.ws.send(JSON.stringify(m));
  }

  ping() {
    this.send({ t: 'ping', c: Date.now() });
  }

  // keep the offset from the fastest recent round trip: it has the least error
  pong(m) {
    if (typeof m.c !== 'number' || typeof m.now !== 'number') return;
    const now = Date.now();
    const rtt = now - m.c;
    if (rtt < 0 || rtt > 15000) return;
    this.rtt = rtt;
    this.samples.push({ rtt, off: m.now + rtt / 2 - now });
    if (this.samples.length > 8) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.bestRtt = best.rtt;
    this.offset = best.off;
  }

  serverNow() {
    return Date.now() + this.offset;
  }

  close() {
    clearTimeout(this.connectTimer);
    this.connectTimer = null;
    clearInterval(this.pinger);
    this.pinger = null;
    this.connected = false;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
  }
}
