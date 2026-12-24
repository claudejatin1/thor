// Boot, render loop, adaptive quality and title scene.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { G, V, TAU, clamp, lerp, damp, rand, save, loadSave, persist, device, QUALITY, autoQuality } from './core.js';
import { AudioSys } from './audio.js';
import { Input } from './input.js';
import { FX } from './fx.js';
import { World, REALMS } from './world.js';
import { sharedTime } from './rig.js';
import { Player, ChaseCam } from './player.js';
import { initShots, initBars, updateFoes, spawn } from './enemies.js';
import { Missions } from './missions.js';
import { UI } from './ui.js';
import { Battle } from './battle.js';

G.REALMS = REALMS; G.spawn = spawn; G.timers = []; G.later = (t, f) => G.timers.push({ t, f });
const wait = () => new Promise(r => setTimeout(r, 0));
const step = async (t, k) => { document.getElementById('ltxt').textContent = t; document.getElementById('lbar').style.transform = `scaleX(${k})`; await wait(); };
let gpu = '', composer = null, bloom = null, pr = 1, ema = 16, tune = 0;
function resize() { const w = innerWidth, h = innerHeight; if (!G.renderer) return; const q = G.q, r = Math.min(devicePixelRatio || 1, q.pr) * pr; G.renderer.setPixelRatio(Math.max(r, .5)); G.renderer.setSize(w, h, false); G.camera.aspect = w / h; G.camera.updateProjectionMatrix(); if (composer) { composer.setPixelRatio(Math.max(r, .5)); composer.setSize(w, h); } }
G.resize = resize;
function makeComposer() { composer?.dispose(); bloom?.dispose(); composer = null; if (!G.q.bloom) return; composer = new EffectComposer(G.renderer); composer.renderTarget1.samples = composer.renderTarget2.samples = 4; composer.addPass(new RenderPass(G.scene, G.camera)); bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), .42, .55, .86); composer.addPass(bloom); composer.addPass(new OutputPass()); }
G.setQuality = n => { const q = QUALITY[n] || QUALITY[autoQuality(gpu)]; if (q === G.q) return; const old = G.q; G.q = q; pr = 1; ema = 16; if (!old) return; G.renderer.shadowMap.enabled = !!q.shadow; G.scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.needsUpdate = true; }); }); const f = G.fx; G.fx = new FX(G.scene, q); f.dispose(); G.world.setQuality(q); G.camera.far = q.far; makeComposer(); resize(); };
function env() { // Small gradient room so bronze and steel have something to reflect
  const s = new THREE.Scene(), g = new THREE.SphereGeometry(10, 24, 16), c = [], p = g.attributes.position, a = new THREE.Color('#8fb2d8'), b = new THREE.Color('#e9b67c'), d = new THREE.Color('#2b2620'), t = new THREE.Color(); for (let i = 0; i < p.count; i++) { const y = p.getY(i) / 10; t.copy(b).lerp(a, clamp(y * 2)); if (y < 0) t.lerp(d, clamp(-y * 3)); c.push(t.r, t.g, t.b); } g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); s.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }))); for (const [x, y, z, k] of [[-5, 6, 5, 7], [6, 3, -4, 3], [3, 7, 4, 4]]) { const m = new THREE.Mesh(new THREE.SphereGeometry(1.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k * .92, k * .8) })); m.position.set(x, y, z); s.add(m); } const pm = new THREE.PMREMGenerator(G.renderer), r = pm.fromScene(s, .03).texture; pm.dispose(); G.scene.environment = r; G.scene.environmentIntensity = .42;
}
G.titleScene = () => { const p = G.player; p.alive = true; p.formT = 0; p.revive(); const f = G.world.floor(0, -48, 60); p.place(V(0, Math.max(f, 0), -48), .35); p.weapon = 'hammer'; p.attach(); G.world.update(0, G.camera, p.pos, true); G.stormTarget = .85; G.menuT = 2; G.cam.cine(1e9, t => { const w = innerWidth / innerHeight, por = w < .85, arm = G.ui.cur === 'armory' && G.ui.stackP.length, a = .35 + Math.sin(t * .12) * .3 + (arm ? Math.sin(t * .4) * .8 : 0), d = arm ? 3.6 : por ? 5.4 : 4.7, c = V(Math.sin(a), 0, Math.cos(a)), s = V(c.z, 0, -c.x), o = por ? 0 : arm ? .95 : -1.15, up = por ? (arm ? -.75 : -.7) : 0; return { p: V(p.pos.x + c.x * d + s.x * o, p.pos.y + 1.15 + up, p.pos.z + c.z * d + s.z * o), l: V(p.pos.x + s.x * o, p.pos.y + 1.5 + up, p.pos.z + s.z * o), fov: por ? 52 : 46 }; }); };
function sim(rdt) {
  const st = G.state; G.realDt = rdt; if (st === 'pause' && !G.pvp) return; let k = 1; if (G.slowmo > 0) { G.slowmo -= rdt; k = .28; } let dt = rdt * k; if (G.hitstop > 0) { G.hitstop -= rdt; dt *= .06; } G.dt = dt; G.time += dt; sharedTime.value = G.time;
  G.input.update(rdt); for (let i = G.timers.length - 1; i >= 0; i--) { const t = G.timers[i]; t.t -= dt; if (t.t <= 0) { G.timers.splice(i, 1); t.f(); } }
  if (st === 'menu') { G.menuT -= dt; if (G.menuT < 0) { G.menuT = rand(2.2, 4.6); G.player.rig.play('sky', .55); G.later(.55, () => { if (G.state !== 'menu') return; const h = G.player.hand(); G.fx.skyBolt(h, { w: .3, flash: .35, quiet: true }); G.audio.play('thunder'); for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; G.fx.bolt(h, V(G.player.pos.x + Math.cos(a) * 2.4, G.player.pos.y, G.player.pos.z + Math.sin(a) * 2.4), { w: .12, life: .3 }); } }); } }
  G.battle.step(dt, () => G.player.update(dt)); updateFoes(dt); G.missions.update(dt); G.world.update(dt, G.camera, st === 'cutscene' ? G.cam.l : G.player.pos); G.cam.update(dt, rdt); G.fx.update(dt, G.camera); G.input.end(); const near = G.enemies.some(e => !e.dead); G.audio.intensity = damp(G.audio.intensity, G.audio.mood === 'boss' || G.player.formT > 0 ? 1 : near ? .8 : .28, .8, rdt); if (G.audio.mood === 'boss' && !near) G.audio.mood = 'play'; G.ui.update(rdt); if (G.pvp) G.battle.frame();
}
G.sim = sim; G.draw = () => (composer ? composer.render() : G.renderer.render(G.scene, G.camera));
let last = 0, acc = 0;
function frame(now) {
  requestAnimationFrame(frame); if (G.manual) return; const ms = now - last; if (document.hidden) { last = now; return; } const cap = save.set.saver || G.state === 'menu' && device.touch ? 31 : 0; if (cap && ms < cap - 2) return; last = now; if (G.state === 'pause' && !G.pvp) { if ((acc += ms) > 250) { acc = 0; G.draw(); } return; } const rdt = Math.min(ms / 1000, .05); sim(rdt); G.draw();
  // hold frame rate by trading resolution before anything else
  if (ms < 200) ema += (ms - ema) * .04; tune += ms; if (tune > 1600) { tune = 0; const goal = cap || 17, lo = G.q.minPr / Math.min(devicePixelRatio || 1, G.q.pr); if (ema > goal * 1.32 && pr > Math.min(lo, .95)) { pr = Math.max(pr * .87, Math.min(lo, .95)); resize(); } else if (ema < goal * 1.06 && pr < 1) { pr = Math.min(1, pr * 1.06); resize(); } else if (save.set.quality === 'auto' && ema > 44 && pr <= Math.min(lo, .95) + .01 && G.q.name !== 'low') { G.setQuality(G.q.name === 'high' ? 'medium' : 'low'); } }
}
async function boot() {
  loadSave(); await step('Waking the storm', .08); const cv = document.getElementById('gl'); let r; try { r = new THREE.WebGLRenderer({ canvas: cv, antialias: !device.touch || devicePixelRatio < 2, powerPreference: 'high-performance', stencil: false }); } catch (e) { document.getElementById('ltxt').textContent = 'This browser could not start 3D graphics. Turn on hardware acceleration or try another browser.'; return; }
  G.renderer = r; const gl = r.getContext(), ex = gl.getExtension('WEBGL_debug_renderer_info'); gpu = ex ? String(gl.getParameter(ex.UNMASKED_RENDERER_WEBGL)) : ''; const qp = new URLSearchParams(location.search).get('q'); G.setQuality(qp || save.set.quality); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0; r.shadowMap.enabled = !!G.q.shadow; r.shadowMap.type = THREE.PCFShadowMap; cv.addEventListener('webglcontextlost', e => { e.preventDefault(); if (G.state === 'play') G.ui.escape(); }); cv.addEventListener('webglcontextrestored', () => env());
  G.scene = new THREE.Scene(); G.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, .12, G.q.far); env(); G.audio = new AudioSys(); G.input = new Input(cv); await step('Raising Asgard', .25); G.world = new World(G.scene, G.q); G.fx = new FX(G.scene, G.q); G.world.build('asgard'); await step('Hanging the Bifröst', .5); G.world.build('bifrost'); await step('Forging the hammer', .72); G.cam = new ChaseCam(G.camera); G.player = new Player(G.scene); initShots(G.scene); initBars(G.scene); G.missions = new Missions(); G.ui = new UI(); G.battle = new Battle(); await step('Braiding the beard', .86);
  G.onDeath = () => (G.pvp ? G.pvp.died() : G.missions.death()); G.onRealm = id => { if (G.state === 'play') G.ui.banner(REALMS[id].name, REALMS[id].sub); }; G.onBossDown = b => { G.slowmo = 1.1; const s = b.type === 'serpent' ? 34 : b.h * 1.5 + 5, h = b.type === 'serpent' ? 14 : b.h, c = (b.type === 'serpent' ? b.pos : b.pos).clone(), a0 = Math.atan2(G.player.pos.x - c.x, G.player.pos.z - c.z) + .5; G.player.inv = 6; G.ui.letterbox(true); G.cam.cine(3.8, t => { const a = a0 + t * .22; return { p: V(c.x + Math.sin(a) * s, c.y + h * .35 + 1 + t * .4, c.z + Math.cos(a) * s), l: V(c.x, c.y + h * .5, c.z), fov: 50 }; }); G.later(3.4, () => G.ui.letterbox(false)); G.ui.banner(`${b.T.name} has fallen`, ''); };
  G.onKill = () => { if (Math.random() < .12) persist(); }; makeComposer(); resize(); G.ui.menu(); if (G.battle.join) G.ui.open('battle'); sim(.016); r.compile(G.scene, G.camera); G.draw(); await step('Ready', 1); document.getElementById('load').style.opacity = 0; setTimeout(() => document.getElementById('load').remove(), 550); window.THUNDERWAKE = G; requestAnimationFrame(t => { last = t; frame(t); });
}
boot().catch(e => { console.error(e); const t = document.getElementById('ltxt'); if (t) t.textContent = 'Something stopped the game from loading: ' + e.message; });
