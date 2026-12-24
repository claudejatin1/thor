// Battle: people on the same Wi-Fi fight each other. Each phone runs its own Thunderer and tells the
// others where it is. The attacker decides what it hit, the victim decides what that cost, and the
// room's host keeps the score. If the host leaves, the next player takes over.
import * as THREE from 'three';
import qrcode from 'qrcode-generator';
import { G, V, TAU, clamp, lerp, damp, dampAng, rand, save, persist, dist2 } from './core.js';
import { Full } from './full.js';
import { Rig, CLIPS, charMaterial } from './rig.js';
import { heroGeometry, hammerGeometry, axeGeometry, Cloak, ARMORS } from './cast.js';
import { REALMS, REALM_IDS } from './world.js';
import { FX } from './fx.js';
import { AudioSys } from './audio.js';
import { Player } from './player.js';
import { Room, newCode, cleanCode, MAX_PEERS } from './net.js';

const HOME = 'https://claudejatin1.github.io/thor/'; // where the game is hosted; joining needs a real web address
export const COLORS = [['#d8443a', '#ffd2a8', 'Red'], ['#2f7fe0', '#cfe6ff', 'Blue'], ['#e0a21c', '#fff0b8', 'Gold'], ['#2fa860', '#d4ffd8', 'Green'], ['#9a55dc', '#ecd4ff', 'Violet'], ['#e8e4da', '#7f8894', 'White']];
const HP = 320, ARENA = 58, SECONDS = 360, LIMITS = [3, 5, 10], MODES = ['ground', 'air', 'hover', 'fly'];
// Blows were tuned against giants, so storm powers that never miss are toned down between players.
const SCALE = { ult: .15, chain: .3, bolt: .6, heavy: .75, throw: .75 };
const SHARED_FX = ['bolt', 'skyBolt', 'ring', 'beam', 'impact', 'warn'], SHARED_SFX = ['throw', 'zap', 'thunder', 'smash', 'axe', 'boom', 'bridge', 'form', 'sonic', 'jump', 'dash'];
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), num = (v, a, b, d = 0) => (typeof v === 'number' && isFinite(v) ? clamp(v, a, b) : d), r2 = v => Math.round(v * 100) / 100;
const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 12), hosted = () => location.protocol === 'https:' && !/claude/.test(location.hostname);
export const linkCode = () => cleanCode((/[#&]join=([^&]+)/.exec(location.hash) || [])[1]);

/* ---------- mirroring effects ---------- */
// While the local player acts, the effects it makes are noted down and replayed on the other phones.
let tap = null;
for (const n of SHARED_FX) { const f = FX.prototype[n]; FX.prototype[n] = function (...a) { if (!tap) return f.apply(this, a); const t = tap; tap = null; try { return f.apply(this, a); } finally { tap = t; if (t.fx.length < 12 && !(n === 'bolt' && (a[2]?.w || .3) < .15)) t.fx.push([SHARED_FX.indexOf(n), ...a.map(x => (x?.isVector3 ? [r2(x.x), r2(x.y), r2(x.z)] : typeof x === 'number' ? r2(x) : x ?? null))]); } }; }
{ const f = AudioSys.prototype.play; AudioSys.prototype.play = function (n, p) { if (tap && tap.sfx.length < 6 && SHARED_SFX.includes(n)) tap.sfx.push(n); return f.call(this, n, p); }; }
function replay(list, near) {
  if (!Array.isArray(list)) return; const pt = a => (Array.isArray(a) && a.length === 3 && a.every(isFinite) && Math.hypot(a[0] - near.x, a[2] - near.z) < 160 ? V(...a) : null), col = c => (typeof c === 'string' && /^(#[0-9a-f]{6}|rainbow)$/.test(c) ? c : '#8fd0ff');
  for (const e of list.slice(0, 12)) {
    if (!Array.isArray(e)) continue; const n = SHARED_FX[e[0]], p = pt(e[1]); if (!n || !p) continue; const o = e[3] && typeof e[3] === 'object' ? e[3] : {};
    if (n === 'bolt') { const q = pt(e[2]); if (q) G.fx.bolt(p, q, { w: num(o.w, .05, 3, .3), life: num(o.life, .05, 1, .22), fork: num(o.fork, 0, 3) | 0, c: o.c ? col(o.c) : undefined }); } else if (n === 'skyBolt') G.fx.skyBolt(p, { w: num(e[2]?.w, .1, 3, 1.1) }); else if (n === 'ring') G.fx.ring(p, num(e[2], .1, 25, 3), col(e[3]), num(e[4], .1, 2, .5)); else if (n === 'beam') G.fx.beam(p, num(e[2], .1, 10, 2), num(e[3], 1, 100, 40), col(e[4]), num(e[5], .1, 3, .8)); else if (n === 'impact') { const s = G.shake; G.fx.impact(p, num(e[2], .5, 16, 4), col(e[3])); if (p.distanceTo(G.player.pos) > 25) G.shake = s; } else G.fx.warn(p, num(e[2], .5, 12, 5), num(e[3], .1, 2, .5), '#ff5030');
  }
}

/* ---------- another player ---------- */
// Stands in G.enemies beside ordinary foes, so every attack, lock-on and radar dot works on it unchanged.
class Rival {
  constructor(id, name, slot, look) {
    this.id = id; this.name = name; this.slot = slot; this.T = { name, blood: '#ff6a5a', runes: 0 }; this.pos = V(0, -500, 0); this.vel = V(); this.kb = V(); this.center = V(); this.r = .55; this.h = 2; this.yaw = this.tYaw = 0; this.hp = this.max = HP; this.dead = true; this.state = 'chase'; this.weapon = 'hammer'; this.ham = { mode: 'held', p: V() }; this.s = null; this.age = 0; this.showBar = 9; this.formA = 0; this.mode = 'ground'; this.tn = 0;
    const c = COLORS[slot]; this.color = c[0]; this.mat = charMaterial(c[0], .9); this.wmat = charMaterial('#bfe4ff', .5); this.hammer = new THREE.Group(); this.hm = new THREE.Mesh(hammerGeometry(), this.wmat); this.hm.castShadow = true; this.hm.scale.setScalar(.74); this.hammer.add(this.hm); this.axe = new THREE.Mesh(axeGeometry(), this.wmat); this.axe.castShadow = true;
    this.dress(look); this.tag = document.createElement('div'); this.tag.style.setProperty('--c', c[0]); this.tag.textContent = name; document.getElementById('tags').append(this.tag); this.show(false);
  }
  dress(look) { this.undress(); this.look = look; const c = COLORS[this.slot]; this.rig = new Rig(heroGeometry(ARMORS[look]), this.mat, { style: 'hero' }); this.cloak = new Cloak(c[0], c[1]); G.scene.add(this.rig.group, this.cloak.mesh); this.attach(); }
  undress() { if (!this.rig) return; G.scene.remove(this.rig.group, this.cloak.mesh); this.rig.mesh.geometry.dispose(); this.rig.mesh.skeleton.dispose(); this.cloak.dispose(); }
  attach() { Player.prototype.attach.call(this); }
  show(on) { this.rig.group.visible = this.cloak.mesh.visible = on; if (this.ham.mode !== 'held') this.hammer.visible = on; else this.hammer.visible = true; }
  /** A movement packet: see Battle.packet for the layout. */
  take(s) {
    if (!Array.isArray(s) || s.length < 20 || this.s && s[0] <= this.s[0] && this.s[0] - s[0] < 1000) return; const n = i => num(s[i], -2000, 2000), first = !this.s; this.s = s; this.age = 0; this.to = V(n(1), n(2), n(3)); this.vel.set(num(s[4], -90, 90), num(s[5], -90, 90), num(s[6], -90, 90)); this.tYaw = n(7); this.mode = MODES[s[8]] || 'ground'; this.boost = s[18] ? 1 : 0; this.hp = num(s[13], 0, HP); this.safe = !!s[14]; this.form = !!s[12];
    if (first || this.to.distanceTo(this.pos) > 24) { this.pos.copy(this.to); this.yaw = this.tYaw; this.cloak.init = false; }
    const dead = !s[19]; if (dead !== this.dead) { this.dead = dead; if (!dead) { this.rig.stop(); this.pos.copy(this.to); this.cloak.init = false; } this.show(true); }
    const w = s[9] ? 'axe' : 'hammer', away = !!s[10], h = Array.isArray(s[11]) ? s[11] : null; if (away && h) { const p = V(num(h[0], -2000, 2000), num(h[1], -2000, 2000), num(h[2], -2000, 2000)); if (this.ham.mode === 'held') { this.ham.mode = 'out'; this.ham.p.copy(this.center); G.scene.add(this.hammer); this.hammer.scale.setScalar(1.25); } this.hamTo = p; }
    if (!away && this.ham.mode !== 'held' || w !== this.weapon) { if (!away) { this.ham.mode = 'held'; this.hammer.scale.setScalar(1); } this.weapon = w; this.attach(); }
    if (s[15] !== this.clip) { this.clip = s[15]; if (typeof s[16] === 'string' && Object.hasOwn(CLIPS, s[16])) this.rig.play(s[16], num(s[17], .1, 4, 1)); else if (!dead) this.rig.stop(); }
  }
  hit(dmg, o = {}) {
    if (this.dead || !this.s) return false; if (this.safe) { G.ui.dmg(this.center, 'Evaded', 'weak'); return false; }
    const kind = o.kind || (o.heavy ? 'heavy' : ''), d = Math.max(1, Math.round(dmg * (SCALE[kind] || .85) * rand(.93, 1.07))), k = this.kb; if (o.from) k.add(V(this.pos.x - o.from.x, 0, this.pos.z - o.from.z).setLength(o.kb ?? 5));
    G.ui.dmg(this.center, d, kind === 'bolt' || kind === 'chain' ? 'bolt' : ''); G.fx.spark(this.center, 12, '#ff6a5a', { speed: 9, up: 2 }); G.player.gain(d); this.mat.userData.u.uFlash.value.setRGB(.5, .12, .08); this.flash = .12;
    G.battle.room.links.get(this.id)?.send({ t: 'hit', d, k: [r2(k.x), r2(o.up || 0), r2(k.z)], big: !!o.heavy, f: [r2(G.player.pos.x), r2(G.player.pos.z)] }); k.set(0, 0, 0); return true;
  }
  update(dt) {
    if (!this.s) return; this.age += dt; const a = Math.min(this.age, .22), k = 1 - Math.exp(-15 * dt), g = V(this.to.x + this.vel.x * a, this.to.y + this.vel.y * a, this.to.z + this.vel.z * a), f = G.world.floor(this.pos.x, this.pos.z, this.pos.y + 1, .2); if (this.mode === 'ground' && f > -900 && Math.abs(g.y - f) < 1) g.y = f; this.pos.addScaledVector(this.vel, dt).lerp(g, k); const oy = this.yaw; this.yaw = dampAng(this.yaw, this.tYaw, 16, dt); this.tn = damp(this.tn, clamp((this.yaw - oy) / Math.max(dt, .001) * .28, -1.2, 1.2), 5, dt); this.center.set(this.pos.x, this.pos.y + 1.1, this.pos.z);
    this.rig.update(dt, this.mode, Math.hypot(this.vel.x, this.vel.z), this.boost, this.vel.y, this.tn); const R = this.rig.group; R.position.copy(this.pos); R.rotation.y = this.yaw; R.updateMatrixWorld(true); this.cloak.gust = this.formA * .75; this.cloak.update(dt, this.rig, this.vel, f, Math.min(G.q.cloth, 2));
    if (this.ham.mode !== 'held' && this.hamTo) { const h = this.ham.p, d = this.hamTo.distanceTo(h); h.lerp(this.hamTo, d > 40 ? 1 : 1 - Math.exp(-18 * dt)); this.hammer.position.copy(h); this.hammer.rotation.set(G.time * 27, 0, 0); G.fx.ember(h, '#ff9a7a', .75, .32, 0); }
    this.formA = damp(this.formA, this.form ? 1 : 0, 3, dt); const u = this.mat.userData.u, w = this.wmat.userData.u; u.uArc.value = this.formA * 1.15; u.uGlow.value = 1 + this.formA * 2; w.uGlow.value = 1 + this.formA * 2.4; if (this.flash > 0 && (this.flash -= dt) <= 0) u.uFlash.value.setRGB(0, 0, 0); if (this.safe && !this.dead && Math.random() < dt * 12) G.fx.ring(this.pos, 1.3, '#d8f0ff', .4);
  }
  /** Name plate over the head, drawn after the camera has moved. */
  label() { const v = V(this.pos.x, this.pos.y + 2.95, this.pos.z), d = v.distanceTo(G.camera.position); v.project(G.camera); const on = this.s && !this.dead && v.z < 1 && Math.abs(v.x) < 1.05 && G.state === 'play'; this.tag.style.opacity = on ? 1 : 0; if (on) this.tag.style.transform = `translate(${((v.x * .5 + .5) * innerWidth).toFixed(1)}px,${((-v.y * .5 + .5) * innerHeight).toFixed(1)}px) translate(-50%,-100%) scale(${clamp(1.15 - d / 90, .7, 1).toFixed(2)})`; }
  dispose() { this.gone = true; this.undress(); this.hammer.removeFromParent(); this.axe.removeFromParent(); this.hm.geometry.dispose(); this.axe.geometry.dispose(); this.mat.dispose(); this.wmat.dispose(); this.tag.remove(); }
}

/* ---------- room, match and screens ---------- */
export class Battle {
  constructor() { this.room = null; this.rivals = new Map(); this.join = linkCode(); this.err = ''; addEventListener('hashchange', () => { const c = linkCode(); if (c && !this.room && G.state === 'menu') { this.join = c; G.ui.stackP = []; G.ui.open('battle'); } }); addEventListener('pagehide', () => { this.room?.cast({ t: 'bye' }); this.room?.send({ t: 'bye' }); }); }
  get opts() { return save.pvp ||= { name: '', look: 'wayfarer', arena: 'asgard', limit: 5 }; }
  get look() { return ARMORS[this.opts.look] ? this.opts.look : 'wayfarer'; }
  get active() { return G.pvp === this; }
  /* ----- people ----- */
  people() { const me = { id: this.room.id, name: this.opts.name, seat: this.seat, look: this.look, me: true }; return [me, ...this.room.peers.map(l => ({ id: l.id, name: cleanName(l.info?.name) || 'Thunderer', seat: num(l.info?.seat, 0, 1e15, 1e15), look: Object.hasOwn(ARMORS, l.info?.look) ? l.info.look : 'wayfarer', link: l }))].sort((a, b) => a.seat - b.seat || (a.id < b.id ? -1 : 1)); }
  get host() { return this.room && (this.seat === 0 || this.room.peers.length > 0) && this.people()[0].me; }
  slot(id) { return this.m.slots[id] ?? 0; } score(id) { return this.m.score[id] || 0; }
  nameOf(id) { return this.people().find(p => p.id === id)?.name || this.gone?.[id] || 'Someone'; }
  /* ----- joining and leaving ----- */
  enter(code, create) {
    const f = document.getElementById('bname'), name = cleanName(f ? f.value : this.opts.name); if (!name) { this.fail('Type your name first.'); f?.focus(); return; } if (!code) { this.fail('A room code has 5 letters and numbers. Check it and try again.'); return; } if (!Room.supported()) { this.fail('This page cannot open connections. Use the web version linked below.'); return; }
    this.opts.name = name; persist(); this.err = ''; this.code = code; this.seat = create ? 0 : Date.now(); this.t0 = performance.now(); this.gone = {}; this.m = { v: create ? 1 : 0, n: 0, phase: 'lobby', arena: Object.hasOwn(REALMS, this.opts.arena) ? this.opts.arena : 'asgard', limit: LIMITS.includes(this.opts.limit) ? this.opts.limit : 5, left: 0, slots: {}, score: {}, win: '' };
    this.room = new Room(code, this.info(), { join: l => this.joined(l), leave: l => this.left(l), data: (l, m) => this.data(l, m), state: () => this.refresh(), full: () => { this.leave(); this.fail(`That room is full. A battle holds ${MAX_PEERS + 1} players.`); } }); if (create) this.seats(); this.stayAwake(true); this.clock = setInterval(() => this.beat(), 500); G.ui.stackP = ['lobby']; G.ui.render('lobby');
  }
  info() { return { name: this.opts.name, look: this.look, seat: this.seat }; }
  fail(t) { this.err = t; const e = document.getElementById('berr'); if (e) e.textContent = t; else { G.ui.stackP = ['battle']; G.ui.render('battle'); } }
  leave(quiet) { if (!this.room) return; const r = this.room; this.room = null; clearInterval(this.clock); this.stayAwake(false); this.end(); r.close(); if (location.hash) history.replaceState(null, '', location.pathname + location.search); this.join = ''; if (!quiet) G.ui.menu(); }
  async stayAwake(on) { try { if (on) this.lock = await navigator.wakeLock?.request('screen'); else { this.lock?.release(); this.lock = null; } } catch (e) { /* not supported or not allowed */ } }
  joined(l) { l.send({ t: 'm', m: this.share() }); if (this.host) { this.seats(); this.push(); } G.audio.play('pickup'); G.ui.toast(`${cleanName(l.info?.name) || 'Someone'} joined`); this.sync(); this.refresh(); }
  left(l) { const n = cleanName(l.info?.name) || 'Someone'; this.gone[l.id] = n; const r = this.rivals.get(l.id); if (r) { r.dispose(); this.rivals.delete(l.id); } G.ui.toast(`${n} left`); if (this.host) { this.seats(); this.push(); } this.refresh(); }
  /* ----- match state, kept by the host ----- */
  share() { return { ...this.m, left: this.m.phase === 'play' ? Math.max(0, (this.endAt - performance.now()) / 1000) : 0 }; }
  push() { this.m.v++; this.room.send({ t: 'm', m: this.share() }); }
  seats() { const live = this.people().map(p => p.id), s = {}; for (const id of live) if (this.m.slots[id] !== undefined) s[id] = this.m.slots[id]; for (const id of live) if (s[id] === undefined) { const used = Object.values(s); s[id] = COLORS.findIndex((c, i) => !used.includes(i)); } this.m.slots = s; }
  adopt(q) {
    if (!q || typeof q !== 'object' || !(q.v > this.m.v) || !Object.hasOwn(REALMS, q.arena) || !['lobby', 'play', 'over'].includes(q.phase)) return; const map = (o, max) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => /^[0-9a-f]{12}$/.test(k)).slice(0, 40).map(([k, v]) => [k, num(v, 0, max) | 0]));
    const was = this.m; this.m = { v: num(q.v, 0, 1e9), n: num(q.n, 0, 1e9), phase: q.phase, arena: q.arena, limit: num(q.limit, 1, 99, 5), slots: map(q.slots, COLORS.length - 1), score: map(q.score, 999), win: String(q.win || '') }; this.endAt = performance.now() + num(q.left, 0, SECONDS) * 1000; this.apply(was);
  }
  apply(was) { const m = this.m; if (m.phase === 'play' && m.slots[this.room.id] !== undefined && (!this.active || was.n !== m.n)) this.begin(); else if (m.phase === 'over' && this.active && G.state !== 'result') this.finish(); else if (m.phase === 'lobby' && this.active) { this.end(); G.ui.menu(); G.ui.stackP = ['lobby']; G.ui.render('lobby'); } else if (!this.active) this.refresh(); this.sync(); this.board(); }
  set(k, v) { if (!this.host || this.m.phase !== 'lobby') return; if (k === 'arena' && Object.hasOwn(REALMS, v)) this.opts.arena = this.m.arena = v; if (k === 'limit' && LIMITS.includes(+v)) this.opts.limit = this.m.limit = +v; persist(); this.push(); this.refresh(); }
  startMatch() { if (!this.host || !this.room.peers.length) return; const was = { ...this.m }; this.seats(); Object.assign(this.m, { n: this.m.n + 1, phase: 'play', score: {}, win: '' }); this.endAt = performance.now() + SECONDS * 1000; this.push(); this.apply(was); }
  toLobby() { if (!this.host) return; const was = { ...this.m }; this.m.phase = 'lobby'; this.seats(); this.push(); this.apply(was); }
  tally(victim, killer) { if (!this.host || this.m.phase !== 'play') return; if (killer && killer !== victim && this.m.slots[killer] !== undefined) { this.m.score[killer] = this.score(killer) + 1; if (this.m.score[killer] >= this.m.limit) { this.m.phase = 'over'; this.m.win = killer; } } const was = { ...this.m }; this.push(); this.apply(was); }
  beat() {
    if (!this.room) return; if (this.host && this.m.phase === 'play') { if (performance.now() > this.endAt) { const p = this.people().sort((a, b) => this.score(b.id) - this.score(a.id)), was = { ...this.m }; this.m.phase = 'over'; this.m.win = p.length > 1 && this.score(p[0].id) === this.score(p[1].id) ? '' : p[0].id; this.push(); this.apply(was); } else if ((this.bn = (this.bn || 0) + 1) % 4 === 0) this.push(); }
    if (!this.active && G.ui.cur === 'lobby') { const e = document.getElementById('bstat'); if (e) e.textContent = this.status(); } this.board();
  }
  /* ----- messages ----- */
  data(l, m) {
    if (m.t === 's') { if (this.active) { const r = this.rivals.get(l.id); if (r) { r.take(m.s); if (r.s && Array.isArray(m.a)) for (const n of m.a.slice(0, 6)) if (SHARED_SFX.includes(n)) G.audio.play(n, r.center); if (r.s) replay(m.x, r.pos); } } }
    else if (m.t === 'm') this.adopt(m.m); else if (m.t === 'hit') this.struck(l.id, m); else if (m.t === 'bye') this.room.drop(l);
    else if (m.t === 'down' && this.active) { const k = typeof m.k === 'string' ? m.k : ''; this.feed(l.id, k); if (k === this.room.id) { const P = G.player; P.god = P.formT > 0 ? P.god : clamp(P.god + 12, 0, 100); P.hp = Math.min(P.maxHp, P.hp + HP * .25); P.combat = 5; G.audio.play('fanfare'); G.ui.banner(`${this.nameOf(l.id)} falls`, 'Struck down by you'); } this.tally(l.id, k); }
  }
  struck(id, m) {
    const P = G.player; if (!this.active || !P.alive || P.inv > 0 || this.m.phase !== 'play') return; const d = num(m.d, 0, 130) * (P.formT > 0 ? .65 : 1), k = Array.isArray(m.k) ? m.k : [], big = !!m.big; P.hp -= d; P.combat = 6; P.hits = 0; this.last = { id, t: G.time };
    const push = V(num(k[0], -60, 60), 0, num(k[2], -60, 60)); if (P.formT > 0) push.multiplyScalar(.4); P.push.add(push); if (P.push.length() > 45) P.push.setLength(45); const up = num(k[1], 0, 9); if (up && !P.flying && P.formT <= 0) { P.vel.y = Math.max(P.vel.y, up); P.grounded = false; }
    P.shakeBy(big ? .55 : .25); G.audio.play('hurt'); G.input.buzz(big ? 60 : 25); G.ui.hurt(); G.fx.spark(P.center, 10, '#ff6a5a'); if (P.formT <= 0) P.god = clamp(P.god + d * .1, 0, 100); if (!P.act || P.act.name === 'light') { P.rig.play('hurt'); if (big) P.act = null; } if (P.hp <= 0) P.die();
  }
  /** Called by the player's own death, whatever caused it. */
  died() {
    const k = this.last && G.time - this.last.t < 7 ? this.last.id : '', n = this.m.n; this.last = null; if (this.room) { this.room.send({ t: 'down', k }); this.feed(this.room.id, k); } G.ui.banner(k ? `${this.nameOf(k)} struck you down` : 'You have fallen', 'Rising again in 3 seconds');
    G.later(3, () => { if (this.active && this.m.phase === 'play' && this.m.n === n) this.respawn(); }); this.send(true); this.tally(this.room.id, k);
  }
  feed(v, k) { const e = document.getElementById('feed'), s = document.createElement('span'), who = id => { const b = document.createElement('b'); b.style.color = COLORS[this.slot(id)][0]; b.textContent = id === this.room.id ? 'You' : this.nameOf(id); return b; }; if (k) s.append(who(k), ' struck down ', who(v)); else s.append(who(v), ' fell'); e.append(s); while (e.children.length > 3) e.firstChild.remove(); setTimeout(() => s.remove(), 5000); }
  /* ----- the fight ----- */
  spawnPoint() {
    const D = REALMS[this.m.arena], R = G.world.build(this.m.arena), foes = [...this.rivals.values()].filter(r => r.s && !r.dead); let best = null, bs = -1e9; for (let i = 0; i < 48; i++) { const a = (i + this.slot(this.room.id) / 6) / 16 * TAU, r = 20 + (i % 3) * 12, x = Math.cos(a) * r, z = Math.sin(a) * r, y = G.world.h(R, x, z), p = V(D.x + x, y, D.z + z); if (y < -2.2 || G.world.floor(p.x, p.z, 80) > y + .3 || R.cols.some(c => !c.dead && Math.hypot(Math.max(Math.abs(p.x - c.x) - (c.hx || c.r), 0), Math.max(Math.abs(p.z - c.z) - (c.hz || c.r), 0)) < 1.5)) continue; const s = foes.length ? Math.min(...foes.map(f => dist2(f.pos, p)), 45) + rand(6) : -Math.abs(((i % 16) / 16 - this.slot(this.room.id) / 6 + 1.5) % 1 - .5) * 100 - (i > 15 ? 5 : 0); if (s > bs) { bs = s; best = p; } } return best || V(D.x, G.world.floor(D.x, D.z, 80), D.z);
  }
  respawn() { const P = G.player, p = this.spawnPoint(), D = REALMS[this.m.arena]; P.revive(); P.place(p, Math.atan2(D.x - p.x, D.z - p.z)); P.inv = 2.2; G.fx.beam(p, 3, 60, 'rainbow', 1.3); G.audio.play('bridge'); this.jump = true; }
  begin() {
    this.clearRivals(); G.missions.cleanup(); G.missions.cur = -1; G.missions.free = false; G.level = 0; G.pvp = this; this.last = null; const P = G.player, c = COLORS[this.slot(this.room.id)]; P.weapon = 'hammer'; P.setArmor(this.look, { cloak: c[0], cloakTrim: c[1] }); P.hp = P.maxHp; P.god = 40; P.cd = {}; this.respawn(); P.god = 40; this.sync(); G.world.update(0, G.camera, P.pos, true); G.state = 'play'; G.ui.play(); G.ui.banner(REALMS[this.m.arena].name, `First to ${this.m.limit} wins`); G.input.lock?.(); this.wall(true); document.body.classList.add('pvp'); document.getElementById('feed').replaceChildren(); this.board();
  }
  /** Leaves the arena, back to the single-player Thunderer. */
  end() { if (!this.active) return; this.clearRivals(); G.pvp = null; this.wall(false); document.body.classList.remove('pvp'); const P = G.player; P.weapon = 'hammer'; P.setArmor(save.armor); P.hp = P.maxHp; }
  finish() { G.state = 'result'; G.input.clear(); G.input.unlock(); G.timers.length = 0; const P = G.player, win = this.m.win === this.room.id; P.revive(); P.inv = 1e9; P.rig.play(win ? 'sky' : 'hurt', .5); G.audio.play(win ? 'fanfare' : 'fail'); this.send(true); G.cam.cine(9999, t => { const a = P.yaw + .4 + t * .12; return { p: V(P.pos.x + Math.sin(a) * 4.4, P.pos.y + 1.3, P.pos.z + Math.cos(a) * 4.4), l: V(P.pos.x, P.pos.y + 1.2, P.pos.z), fov: 46 }; }); G.ui.show(false); G.ui.stackP = ['standings']; G.ui.render('standings'); }
  clearRivals() { for (const r of this.rivals.values()) r.dispose(); this.rivals.clear(); }
  sync() { if (!this.active || !this.room) return; for (const p of this.people()) { if (p.me || this.m.slots[p.id] === undefined) continue; let r = this.rivals.get(p.id); if (r && r.slot !== this.slot(p.id)) { r.dispose(); r = null; } if (!r) { r = new Rival(p.id, p.name, this.slot(p.id), p.look); this.rivals.set(p.id, r); G.enemies.push(r); } } }
  wall(on) {
    if (this.ring) { G.scene.remove(this.ring); this.ring.geometry.dispose(); this.ring.material.dispose(); this.ring = null; } if (!on) return; const D = REALMS[this.m.arena]; this.ring = new THREE.Mesh(new THREE.CylinderGeometry(ARENA + 1, ARENA + 1, 90, 72, 1, true).translate(0, 25, 0), new THREE.ShaderMaterial({ uniforms: { t: { value: 0 } }, vertexShader: 'varying vec2 u;varying float d;void main(){u=uv;vec4 m=modelViewMatrix*vec4(position,1.);d=-m.z;gl_Position=projectionMatrix*m;}', fragmentShader: 'varying vec2 u;varying float d;uniform float t;void main(){float s=.5+.5*sin(u.x*260.+sin(u.y*18.+t*2.)*2.);float k=pow(s,6.)*.5+.12;gl_FragColor=vec4(vec3(.35,.7,1.)*k*(1.-u.y)*(.25+.75*smoothstep(60.,8.,d)),1.);}', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); this.ring.position.set(D.x, 0, D.z); this.ring.frustumCulled = false; G.scene.add(this.ring);
  }
  /** Wraps the local player's frame so its effects can be shared, then sends a movement packet 20 times a second. */
  step(dt, move) {
    if (!this.active) return move(); this.out ||= { fx: [], sfx: [] }; tap = this.out; try { move(); } finally { tap = null; } const P = G.player, D = REALMS[this.m.arena], x = P.pos.x - D.x, z = P.pos.z - D.z, d = Math.hypot(x, z);
    if (d > ARENA) { P.pos.x = D.x + x / d * ARENA; P.pos.z = D.z + z / d * ARENA; const v = (P.vel.x * x + P.vel.z * z) / d; if (v > 0) { P.vel.x -= x / d * v; P.vel.z -= z / d * v; } } if (P.pos.y > 60) { P.pos.y = 60; P.vel.y = Math.min(P.vel.y, 0); } if (this.ring) this.ring.material.uniforms.t.value = G.time;
    if ((this.acc = (this.acc || 0) + G.realDt) >= .05) { this.acc = 0; this.send(); }
  }
  // [seq, x, y, z, vx, vy, vz, yaw, mode, axe?, hammer away?, hammer position, form?, hp, untouchable?, clip number, clip, clip speed, boost?, alive?]
  packet() { const P = G.player, R = P.rig, away = P.ham.mode !== 'held', h = P.ham.p; return [this.seq = (this.seq || 0) + 1, r2(P.pos.x), r2(P.pos.y), r2(P.pos.z), r2(P.vel.x + P.push.x), r2(P.vel.y), r2(P.vel.z + P.push.z), r2(P.yaw), Math.max(0, MODES.indexOf(P.md)), +(P.weapon === 'axe'), +away, away ? [r2(h.x), r2(h.y), r2(h.z)] : 0, +(P.formT > 0), Math.max(0, Math.ceil(P.hp)), +(P.inv > 0), R.pn || 0, R.pc?.[0] || 0, R.pc?.[1] || 1, +!!G.input.held.boost, +P.alive]; }
  send(sure) { if (!this.room) return; const o = this.out, m = { t: 's', s: this.packet() }; if (o?.fx.length) m.x = o.fx; if (o?.sfx.length) m.a = o.sfx; this.out = { fx: [], sfx: [] }; this.room.send(m, !sure); }
  frame() { for (const r of this.rivals.values()) r.label(); }
  board() {
    if (!this.active || !this.room) return; const e = document.getElementById('score'), t = Math.max(0, Math.ceil((this.endAt - performance.now()) / 1000)), L = this.people().sort((a, b) => this.score(b.id) - this.score(a.id)), h = `<p>First to ${this.m.limit}<b>${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}</b></p>` + L.map(p => `<div style="--c:${COLORS[this.slot(p.id)][0]}"><span>${p.me ? 'You' : esc(p.name)}</span><b>${this.score(p.id)}</b></div>`).join(''); if (this.bh !== h) { this.bh = h; e.innerHTML = h; }
  }
  /* ----- screens ----- */
  refresh() { if (this.room && !this.active && G.ui.cur === 'lobby' && G.ui.stackP.at(-1) === 'lobby') G.ui.render('lobby'); else if (this.room && G.state === 'result' && G.ui.cur === 'standings') G.ui.render('standings'); }
  url() { return (hosted() ? location.origin + location.pathname : HOME) + '#join=' + this.code; }
  status() { const n = this.room.peers.length, relay = this.room.peers.filter(l => !l.direct).length, s = (performance.now() - this.t0) / 1000; if (!this.room.online && !n) return s > 10 ? 'Still not connected. Check that this phone is online, and that the page is open in a browser.' : 'Connecting…'; if (!n) return this.seat === 0 ? 'Waiting for others to join.' : s > 14 ? 'Nobody answers in this room. Check the code, and that the other phone still shows the room.' : 'Looking for the room…'; return relay ? 'Connected. This Wi-Fi blocks direct links for some players, so expect a little delay.' : 'Everyone is linked directly over the network.'; }
  view(p) {
    const btn = (a, l, c = '', x = '') => `<button class="btn ${c}" data-ui="b" data-v="${a}" ${x}>${l}</button>`;
    if (p === 'battle') return ['Battle on Wi-Fi', `<div class="bt"><p>Fight up to ${MAX_PEERS} friends on the same Wi-Fi, each on their own phone. Everyone has equal strength here.</p><label>Your name<input id="bname" maxlength="12" autocomplete="off" autocapitalize="words" spellcheck="false" value="${esc(this.opts.name)}"></label><div class="bs">${this.join ? '' : `<section><h3>Start a room</h3><p>You get a code and a picture to scan.</p>${btn('create', 'Create room', 'p')}</section>`}<section><h3>Join a room</h3><label>Room code<input id="bcode" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${this.join}"></label>${btn('join', 'Join battle', this.join ? 'p' : '')}</section></div><p id="berr" role="alert">${esc(this.err)}</p>${hosted() ? '' : `<p>Battles run in the web version. Open it in your browser: <a href="${HOME}" target="_blank" rel="noopener">${HOME.slice(8)}</a></p>`}</div>`];
    if (p === 'bpause') return ['Battle menu', `<p>The fight goes on while this is open.</p><div class="btns"><button class="btn p" data-ui="resume">Back to the fight</button><button class="btn" data-ui="open" data-v="controls">Settings</button>${Full.shown ? `<button class="btn" data-ui="full" data-full>${Full.label}</button>` : ''}${btn('leave', 'Leave battle')}</div><div style="margin-top:20px">${G.ui.help()}</div>`];
    if (p === 'standings') { const L = this.people().sort((a, b) => this.score(b.id) - this.score(a.id)), w = this.m.win; return ['Battle over', `<div class="res"><h3>${w ? (w === this.room.id ? 'You win' : `${esc(this.nameOf(w))} wins`) : 'A draw'}</h3>${this.list(L, q => `${this.score(q.id)} ${this.score(q.id) === 1 ? 'kill' : 'kills'}`)}<div class="btns">${this.host ? btn('start', 'Fight again', 'p', L.length > 1 ? '' : 'disabled') + btn('lobby', 'Change arena') : ''}${btn('leave', 'Leave')}</div>${this.host ? '' : '<p>The host can start the next fight.</p>'}</div>`]; }
    const L = this.people(), h = this.host, m = this.m, seg = (k, o) => `<div class="seg" role="group">${o.map(([v, l]) => `<button data-ui="b" data-v="${k}:${v}" class="${m[k] === v ? 'on' : ''}" aria-pressed="${m[k] === v}" ${h ? '' : 'disabled'}>${l}</button>`).join('')}</div>`; if (this.qc !== this.code) { this.qc = this.code; const q = qrcode(0, 'M'); q.addData(this.url()); q.make(); this.qr = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true }); }
    return ['Battle room', `<div class="bt lobby"><aside><div id="qr">${this.qr}</div><p>Room code</p><strong>${this.code}</strong>${btn('share', 'Send link')}</aside><div><p>Others scan the picture with their camera, or open <u>${esc(this.url().slice(8).split('#')[0])}</u>, choose Battle on Wi-Fi and type the code.</p>${this.list(L, q => (q === L[0] && (this.seat === 0 || L.length > 1) ? 'Host' : ''))}<p id="bstat" aria-live="polite">${this.status()}</p>${h ? `<div class="btns">${btn('start', L.length > 1 ? 'Start battle' : 'Waiting for a second player', 'p', L.length > 1 ? '' : 'disabled')}</div>` : L.length > 1 ? '<p>The host starts the battle.</p>' : ''}<h3>Arena</h3><div class="ar">${seg('arena', REALM_IDS.map(i => [i, REALMS[i].name]))}</div><h3>Kills to win</h3>${seg('limit', LIMITS.map(n => [n, n]))}<h3>Your armor</h3><div class="ar"><div class="seg" role="group">${Object.entries(ARMORS).map(([k, a]) => `<button data-ui="b" data-v="look:${k}" class="${k === this.look ? 'on' : ''}" aria-pressed="${k === this.look}">${a.name}</button>`).join('')}</div></div></div></div>`];
  }
  list(L, note) { return `<ul class="pl">${L.map(q => `<li style="--c:${COLORS[this.slot(q.id)][0]}"><span>${esc(q.name)}${q.me ? ' (you)' : ''}</span><small>${note(q)}</small></li>`).join('')}</ul>`; }
  async act(v) {
    const [a, x] = v.split(':'); if (a === 'create') this.enter(newCode(), true); else if (a === 'join') this.enter(cleanCode(document.getElementById('bcode').value)); else if (a === 'leave') this.leave(); else if (!this.room) return; else if (a === 'start') this.startMatch(); else if (a === 'lobby') this.toLobby(); else if (a === 'arena' || a === 'limit') this.set(a, x);
    else if (a === 'look' && Object.hasOwn(ARMORS, x)) { this.opts.look = x; persist(); this.room.info = this.info(); this.room.send({ t: 'beat' }); this.room.hello(); this.refresh(); }
    else if (a === 'share') { const url = this.url(); try { if (navigator.share) await navigator.share({ title: 'Thunderwake battle', text: `Join my Thunderwake battle. Room code ${this.code}`, url }); else { await navigator.clipboard.writeText(url); G.ui.toast('Link copied'); } } catch (e) { if (e.name !== 'AbortError') G.ui.toast('Could not share from here. Read the code out instead.'); } }
  }
}
