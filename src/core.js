// Shared state, maths helpers, settings and save data.
import * as THREE from 'three';

export const G = {
  // filled in at boot: scene, camera, renderer, player, enemies, fx, audio, input, ui, world, missions
  time: 0, dt: 0, realDt: 0, timeScale: 1, slowmo: 0, hitstop: 0,
  state: 'boot', // boot | menu | play | cutscene | pause | result
  enemies: [], projectiles: [], shake: 0, storm: 0, stormTarget: 0, flash: 0,
};

export const TAU = Math.PI * 2;
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
export const pick = a => a[(Math.random() * a.length) | 0];
export const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
export const dampAng = (a, b, k, dt) => a + angDiff(a, b) * (1 - Math.exp(-k * dt));
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash2 = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function noise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hash2(ix, iy), hash2(ix + 1, iy), u), lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), u), v);
}
export function fbm(x, y, o = 4) { let a = .5, s = 0, n = 0; for (let i = 0; i < o; i++) { s += a * noise(x, y); n += a; a *= .5; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; } return s / n; }

/* ---------- persistence ---------- */
const KEY = 'thunderwake.v1';
const DEFAULT_SAVE = {
  runes: 0, missions: [], shards: [], armor: 'wayfarer', armors: ['wayfarer'], axe: false,
  pvp: null,
  up: { might: 0, storm: 0, wings: 0, vigor: 0 },
  set: { quality: 'auto', master: .8, music: .6, sfx: .85, sens: 1, invert: false, assist: true, follow: true, shake: true, saver: false, btn: 1, haptics: true, lefty: false },
};
const clone = o => JSON.parse(JSON.stringify(o));
export let save = clone(DEFAULT_SAVE);
export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s) save = Object.assign(clone(DEFAULT_SAVE), s, { up: { ...DEFAULT_SAVE.up, ...s.up }, set: { ...DEFAULT_SAVE.set, ...s.set } });
  } catch (e) { /* private mode or blocked storage: play without saving */ }
}
export function persist() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) { /* ignore */ } }
export const blessings = () => (G.pvp ? DEFAULT_SAVE.up : save.up), hasAxe = () => save.axe || !!G.pvp; // battles between players are fought on equal terms
export function resetSave() { const s = save.set; save = clone(DEFAULT_SAVE); save.set = s; persist(); }

/* ---------- device + quality ---------- */
export const device = {
  touch: matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches),
  ios: /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  kind() { const m = Math.min(innerWidth, innerHeight); return !this.touch ? 'desktop' : m >= 600 ? 'tablet' : 'phone'; },
};
export const QUALITY = {
  low:    { name: 'low',    pr: 1,    minPr: .6,  shadow: 0,    parts: 260,  bloom: false, props: .45, far: 620,  skyOct: 2, debris: 28, cloth: 1, lights: 0, aniso: 1 },
  medium: { name: 'medium', pr: 1.5,  minPr: .75, shadow: 1024, parts: 700,  bloom: false, props: .75, far: 900,  skyOct: 3, debris: 60, cloth: 2, lights: 1, aniso: 2 },
  high:   { name: 'high',   pr: 2,    minPr: 1,   shadow: 2048, parts: 1600, bloom: true,  props: 1,   far: 1300, skyOct: 4, debris: 110, cloth: 3, lights: 2, aniso: 4 },
};
export function autoQuality(gpu = '') {
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return 'low';
  const mem = navigator.deviceMemory || 4, cores = navigator.hardwareConcurrency || 4;
  if (device.touch) {
    if (device.ios) return 'medium';
    return mem <= 3 || cores <= 4 || /mali-(t|g3|g5[012])|adreno \(tm\) [2-5]|powervr/i.test(gpu) ? 'low' : 'medium';
  }
  return mem >= 8 && cores >= 6 && !/intel.*(hd|uhd)/i.test(gpu) ? 'high' : 'medium';
}
