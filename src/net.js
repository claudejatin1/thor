// Links players directly, device to device (WebRTC). Phones cannot see each other on Wi-Fi by
// themselves, so public message brokers introduce them first, using a topic and an encryption key
// both derived from the room code. If a router refuses direct links, the brokers carry the match.
export const PROTO = 1, MAX_PEERS = 5;
const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const enc = new TextEncoder(), dec = new TextDecoder();
const random = n => crypto.getRandomValues(new Uint8Array(n));
const hex = u => [...u].map(b => b.toString(16).padStart(2, '0')).join('');
export const newCode = () => [...random(5)].map(b => ALPHA[b % ALPHA.length]).join('');
/** Accepts what people type: lower case, spaces and dashes included. */
export const cleanCode = s => { const c = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return c.length === 5 && [...c].every(x => ALPHA.includes(x)) ? c : ''; };

/** The small part of MQTT 3.1.1 that a room needs: subscribe to one topic, publish at QoS 0. */
class Broker {
  constructor(url, topic, onData, onState) { this.url = url; this.topic = topic; this.onData = onData; this.onState = onState; this.wait = 1500; this.buf = new Uint8Array(0); this.open(); }
  open() {
    let ws; try { ws = this.ws = new WebSocket(this.url, 'mqtt'); } catch (e) { this.dead = true; return; }
    ws.binaryType = 'arraybuffer'; this.ready = false; this.buf = new Uint8Array(0);
    ws.onopen = () => { const id = enc.encode('tw' + hex(random(8))); this.send(0x10, [0, 4, 77, 81, 84, 84, 4, 2, 0, 40, 0, id.length, ...id]); };
    ws.onmessage = e => this.read(new Uint8Array(e.data));
    ws.onclose = () => { this.ready = false; clearInterval(this.ping); if (this.dead) return; this.onState(); this.again = setTimeout(() => this.open(), this.wait); this.wait = Math.min(this.wait * 2, 20000); };
    ws.onerror = () => {};
  }
  send(head, body) { if (this.ws.readyState !== 1) return; const len = []; let n = body.length; do { len.push(n % 128 | (n > 127 ? 128 : 0)); n = Math.floor(n / 128); } while (n); const p = new Uint8Array(1 + len.length + body.length); p[0] = head; p.set(len, 1); p.set(body, 1 + len.length); this.ws.send(p); }
  read(d) {
    const b = new Uint8Array(this.buf.length + d.length); b.set(this.buf); b.set(d, this.buf.length); let at = 0;
    while (b.length - at >= 2) {
      let n = 0, k = 0, x; do { if (at + 1 + k >= b.length) { this.buf = b.slice(at); return; } x = b[at + 1 + k]; n += (x & 127) * 128 ** k++; } while (x & 128 && k < 4);
      const s = at + 1 + k; if (s + n > b.length) break; this.packet(b[at], b.subarray(s, s + n)); at = s + n;
    }
    this.buf = b.slice(at);
  }
  packet(head, p) {
    const type = head >> 4;
    if (type === 2) { if (p[1]) { this.ws.close(); return; } const t = enc.encode(this.topic); this.send(0x82, [0, 1, 0, t.length, ...t, 0]); this.ping = setInterval(() => this.send(0xc0, []), 25000); }
    else if (type === 9) { this.ready = true; this.wait = 1500; this.onState(); }
    else if (type === 3) this.onData(p.slice(2 + (p[0] << 8 | p[1]) + (head & 6 ? 2 : 0)));
  }
  publish(data) { if (!this.ready) return; const t = enc.encode(this.topic), p = new Uint8Array(2 + t.length + data.length); p[1] = t.length; p.set(t, 2); p.set(data, 2 + t.length); this.send(0x30, p); }
  close() { this.dead = true; clearTimeout(this.again); clearInterval(this.ping); try { this.ws?.close(); } catch (e) { /* already closed */ } }
}

/** One other player. Messages go straight across when they can, and through the brokers when they cannot. */
class Link {
  constructor(room, id, info) { this.room = room; this.id = id; this.info = info; this.seen = this.born = performance.now(); this.tries = 0; this.up = false; this.heard = false; }
  get direct() { return this.rel?.readyState === 'open'; }
  peer() {
    this.closePeer(); const pc = this.pc = new RTCPeerConnection({ iceServers: ICE }); this.tried = performance.now();
    pc.onconnectionstatechange = () => { if (pc === this.pc && pc.connectionState === 'failed') this.closePeer(); };
    // Both ends declare the same two channels up front: one ordered for events, one lossy for movement.
    this.rel = pc.createDataChannel('e', { negotiated: true, id: 1 }); this.fast = pc.createDataChannel('s', { negotiated: true, id: 2, ordered: false, maxRetransmits: 0 });
    for (const c of [this.rel, this.fast]) c.onmessage = e => { if (typeof e.data !== 'string' || e.data.length > 16000) return; let m; try { m = JSON.parse(e.data); } catch (x) { return; } this.got(m); };
    this.rel.onopen = () => { if (pc === this.pc) { this.linked = true; this.ready(); } }; return pc;
  }
  async gathered(pc) { if (pc.iceGatheringState !== 'complete') await new Promise(r => { const t = setTimeout(r, 1500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }); }); return pc.localDescription.sdp; }
  async offer() { this.tries++; const sid = this.sid = hex(random(4)), pc = this.peer(); try { await pc.setLocalDescription(await pc.createOffer()); const sdp = await this.gathered(pc); if (pc === this.pc) this.room.cast({ t: 'offer', to: this.id, info: this.room.info, sid, sdp }); } catch (e) { console.warn('offer', e); } }
  async answer(m) { const pc = this.peer(); try { await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp }); await pc.setLocalDescription(await pc.createAnswer()); const sdp = await this.gathered(pc); if (pc === this.pc) this.room.cast({ t: 'answer', to: this.id, info: this.room.info, sid: m.sid, sdp }); } catch (e) { console.warn('answer', e); } }
  async accept(m) { if (m.sid !== this.sid || this.pc?.signalingState !== 'have-local-offer') return; try { await this.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); } catch (e) { console.warn('accept', e); } }
  ready() { if (this.up) return; this.up = true; this.room.on.join?.(this); }
  got(m) { if (!m || typeof m !== 'object') return; this.seen = performance.now(); this.ready(); if (m.t !== 'beat') this.room.on.data?.(this, m); }
  send(m, lossy) {
    if (this.direct) { const c = lossy && this.fast.readyState === 'open' ? this.fast : this.rel; if (lossy && c.bufferedAmount > 8000) return; try { c.send(JSON.stringify(m)); return; } catch (e) { /* closing: use the brokers */ } }
    if (!this.up && !this.relay) return; if (lossy) { const now = performance.now(); if (now - (this.slow || 0) < 120) return; this.slow = now; } this.room.cast({ t: 'relay', to: this.id, m });
  }
  tick(now) {
    if (this.direct) this.relay = false; else if (now - this.born > 7000) this.relay = true;
    if (!this.direct && this.room.id < this.id && this.tries < 4 && now - (this.tried || 0) > 8000) this.offer();
    if (this.up || this.relay) this.send({ t: 'beat' });
  }
  closePeer() { const pc = this.pc; if (!pc) return; this.pc = null; this.rel = this.fast = null; if (this.linked) { this.linked = false; this.relay = true; this.tries = 0; } pc.close(); }
}

export class Room {
  /** on: { join(link), leave(link), data(link, msg), state() } */
  constructor(code, info, on) { this.code = code; this.info = info; this.on = on; this.id = hex(random(6)); this.links = new Map(); this.brokers = []; this.mids = new Set(); this.start(); }
  static supported() { return !!(self.RTCPeerConnection && self.WebSocket && self.crypto?.subtle); }
  async start() {
    const base = await crypto.subtle.importKey('raw', enc.encode(this.code), 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('thunderwake/' + PROTO), iterations: 150000 }, base, 384));
    this.key = await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']); if (this.closed) return;
    const topic = 'thunderwake/' + hex(bits.slice(32)); this.brokers = (self.THUNDERWAKE_BROKERS || BROKERS).map(u => new Broker(u, topic, d => this.open(d), () => { this.hello(); this.on.state?.(); }));
    this.timer = setInterval(() => this.tick(), 1000);
  }
  get online() { return this.brokers.some(b => b.ready); }
  get peers() { return [...this.links.values()].filter(l => l.up); }
  async cast(m) { if (!this.key || this.closed) return; const iv = random(12), body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify({ ...m, from: this.id, mid: hex(random(6)) })))), d = new Uint8Array(12 + body.length); d.set(iv); d.set(body, 12); for (const b of this.brokers) b.publish(d); }
  async open(d) {
    if (d.length < 29 || d.length > 40000) return; let m; try { m = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, this.key, d.slice(12)))); } catch (e) { return; }
    // Every broker delivers a copy, so each message is taken once.
    if (this.closed || !m || typeof m.from !== 'string' || !/^[0-9a-f]{12}$/.test(m.from) || m.from === this.id || m.to && m.to !== this.id || this.mids.has(m.mid)) return; this.mids.add(m.mid); if (this.mids.size > 600) this.mids.delete(this.mids.values().next().value);
    let l = this.links.get(m.from);
    if (m.t === 'bye') { if (l) this.drop(l); return; }
    if (m.t === 'full') { if (!this.links.size) this.on.full?.(); return; }
    if (!l) { if (m.t === 'answer') return; if (this.links.size >= MAX_PEERS) { if (m.t === 'hello') this.cast({ t: 'full', to: m.from }); return; } l = new Link(this, m.from, m.info || {}); this.links.set(m.from, l); this.hello(); }
    if (m.info) l.info = m.info; l.heard = true; if (!l.up || !l.direct) l.seen = performance.now();
    if (m.t === 'hello') { if (!l.pc && this.id < l.id && l.tries === 0) l.offer(); } else if (m.t === 'offer') l.answer(m); else if (m.t === 'answer') l.accept(m); else if (m.t === 'relay') { l.relay = !l.direct; l.got(m.m); }
  }
  hello() { this.cast({ t: 'hello', info: this.info }); }
  send(m, lossy) { for (const l of this.links.values()) if (l.up) l.send(m, lossy); }
  tick() { const now = performance.now(); this.n = (this.n || 0) + 1; if (this.n % (this.links.size ? 5 : 2) === 0) this.hello(); for (const l of [...this.links.values()]) { l.tick(now); if (now - l.seen > 9000) this.drop(l); } }
  drop(l) { l.closePeer(); if (this.links.get(l.id) !== l) return; this.links.delete(l.id); if (l.up) { l.up = false; this.on.leave?.(l); } }
  async close() { if (this.closed) return; const bye = this.cast({ t: 'bye' }); await bye; this.closed = true; clearInterval(this.timer); for (const l of this.links.values()) l.closePeer(); this.links.clear(); setTimeout(() => this.brokers.forEach(b => b.close()), 200); }
}
