// Connection to an online race room: WebSocket, keep-alive pings and the server clock estimate.
import { PROTO } from './sim/net.js';

export class Online {
  constructor(onMessage, onClose) {
    this.onMessage = onMessage;
    this.onClose = onClose;
    this.ws = null;
    this.offset = 0; // server time - local time, ms
    this.bestRtt = Infinity;
    this.rtt = 0;
    this.samples = [];
  }

  connect(code, pub, hello) {
    this.close();
    this.code = code;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = (this.ws = new WebSocket(`${proto}://${location.host}/ws?room=${code}${pub ? '&pub=1' : ''}`));
    ws.onopen = () => {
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
      if (m.t === 'pong') return this.pong(m);
      if (m.t === 'room' && this.bestRtt === Infinity) this.offset = m.now - Date.now();
      this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      clearInterval(this.pinger);
      this.ws = null;
      this.onClose();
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
    const now = Date.now();
    const rtt = now - m.c;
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
    clearInterval(this.pinger);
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
