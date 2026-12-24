// Skinned character builder: one draw call per character, with blended joints, plus procedural animation.
import * as THREE from 'three';
import { V, clamp, lerp, damp, TAU, noise, rand } from './core.js';

const C = c => new THREE.Color(c);
/* Per-vertex surface: [metalness, roughness, glow] */
export const M = { skin: [0, .58, 0], cloth: [0, .92, 0], leather: [.02, .7, 0], metal: [.9, .34, 0], dull: [.7, .56, 0], gold: [1, .26, 0], hair: [0, .62, 0], bone: [0, .5, 0], rock: [0, .95, 0], ice: [.1, .16, .12], glow: [0, .5, 2.2], ember: [0, .8, 1.5], soft: [0, .5, .8] };

export const sharedTime = { value: 0 };
export function charMaterial(rim = '#8fc4ff', rimI = .35) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  m.userData.u = { uFlash: { value: new THREE.Color(0, 0, 0) }, uGlow: { value: 1 }, uRim: { value: C(rim).multiplyScalar(rimI) }, uDis: { value: 0 }, uDisC: { value: C('#ffb060') }, uTime: sharedTime, uArc: { value: 0 } };
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, m.userData.u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aMat; varying vec3 vMat; varying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat=aMat; vBind=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vMat; varying vec3 vBind; uniform vec3 uFlash,uRim,uDisC; uniform float uGlow,uDis,uTime,uArc;
      float h3(vec3 p){p=fract(p*.3183+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
      float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float grain=n3(vBind*46.); float broad=n3(vBind*9.); diffuseColor.rgb*=.8+.24*grain+.16*broad;
      float disN=n3(vBind*11.)*.7+n3(vBind*31.)*.3; if(uDis>0.&&disN<uDis)discard;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(vMat.y+(grain-.5)*.22,.05,1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vMat.x;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec3 vdir=normalize(vViewPosition); float fr=pow(1.-clamp(dot(normal,vdir),0.,1.),4.)*(.35+.65*clamp(normal.y,0.,1.));
      totalEmissiveRadiance+=vColor.rgb*vMat.z*uGlow+uFlash+uRim*fr;
      if(uDis>0.)totalEmissiveRadiance+=uDisC*smoothstep(.09,0.,disN-uDis)*3.;
      if(uArc>0.){float a=abs(n3(vBind*7.+vec3(0.,uTime*5.,uTime*3.))-.5);totalEmissiveRadiance+=vec3(.45,.8,1.)*smoothstep(.035,0.,a)*uArc*2.4;}`);
  };
  m.customProgramCacheKey = () => 'char1';
  return m;
}

const BONES = {
  hips: [null, 0, 1.02, 0], spine: ['hips', 0, 1.14, 0], chest: ['spine', 0, 1.34, 0], neck: ['chest', 0, 1.61, 0], head: ['neck', 0, 1.69, .01],
  hair: ['head', 0, 1.8, -.09], beard: ['head', 0, 1.69, .09],
  shL: ['chest', .225, 1.53, 0], elL: ['shL', .25, 1.24, 0], haL: ['elL', .262, .97, 0], shR: ['chest', -.225, 1.53, 0], elR: ['shR', -.25, 1.24, 0], haR: ['elR', -.262, .97, 0],
  hipL: ['hips', .1, .99, 0], knL: ['hipL', .112, .55, 0], ftL: ['knL', .118, .1, 0], hipR: ['hips', -.1, .99, 0], knR: ['hipR', -.112, .55, 0], ftR: ['knR', -.118, .1, 0],
};
export const BN = Object.keys(BONES); const BI = Object.fromEntries(BN.map((n, i) => [n, i]));

export class Builder {
  constructor(sh = 1) { this.p = []; this.c = []; this.m = []; this.si = []; this.sw = []; this.n = []; this.ix = []; this.sh = sh; this.count = 0; }
  /** Append a THREE geometry. weight: bone name or (x,y,z)=>[bone, weight, bone2?] */
  add(g, col, mat, bone, o = {}) {
    if (o.r || o.s || o.t) { const m = new THREE.Matrix4().compose(V(...(o.t || [0, 0, 0])), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(o.r || [0, 0, 0]))), o.s ? (Array.isArray(o.s) ? V(...o.s) : V(o.s, o.s, o.s)) : V(1, 1, 1)); g.applyMatrix4(m); }
    if (!g.attributes.normal) g.computeVertexNormals();
    const P = g.attributes.position, N = g.attributes.normal, c = C(col), c2 = o.col2 ? C(o.col2) : null, off = this.count, t = new THREE.Color();
    let y0 = 1e9, y1 = -1e9; if (c2) for (let i = 0; i < P.count; i++) { y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i)); }
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      this.p.push(x, y, z); this.n.push(N.getX(i), N.getY(i), N.getZ(i));
      t.copy(c); if (c2) t.lerp(c2, (y - y0) / (y1 - y0 || 1)); this.c.push(t.r, t.g, t.b); this.m.push(...mat);
      const w = typeof bone === 'function' ? bone(x, y, z) : [bone, 1];
      this.si.push(BI[w[0]] || 0, BI[w[2] || w[0]] || 0, 0, 0); this.sw.push(w[1], w[2] ? 1 - w[1] : 0, 0, 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.ix.push(off + g.index.getX(i)); else for (let i = 0; i < P.count; i++) this.ix.push(off + i);
    this.count += P.count; g.dispose(); return this;
  }
  /** Loft a closed tube through rings [y, rx, rz, cx, cz]. */
  loft(rings, col, mat, bone, o = {}) {
    const N = o.seg || 14, pos = [], ix = [], sub = o.sub ?? 2, R = [];
    for (let i = 0; i < rings.length - 1; i++) for (let s = 0; s < sub; s++) { const t = s / sub, a = rings[Math.max(i - 1, 0)], b = rings[i], c = rings[i + 1], d = rings[Math.min(i + 2, rings.length - 1)]; R.push([0, 1, 2, 3, 4].map(k => { const p0 = a[k] || 0, p1 = b[k] || 0, p2 = c[k] || 0, p3 = d[k] || 0; if (k === 0) return lerp(p1, p2, t); return .5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t); })); }
    R.push([0, 1, 2, 3, 4].map(k => rings[rings.length - 1][k] || 0));
    for (const r of R) for (let i = 0; i < N; i++) { const a = i / N * TAU, q = o.fold ? 1 + Math.sin(a * o.fold) * .06 : 1; pos.push(r[3] + Math.sin(a) * r[1] * q, r[0], r[4] + Math.cos(a) * r[2] * q); }
    const up = R[R.length - 1][0] > R[0][0];
    for (let j = 0; j < R.length - 1; j++) for (let i = 0; i < N; i++) { const a = j * N + i, b = j * N + (i + 1) % N, c = a + N, d = b + N; if (up) ix.push(a, b, c, b, d, c); else ix.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
    return this.add(g, col, mat, bone, o);
  }
  /** Tapered tube along points: hair locks, horns, tendrils. */
  strand(pts, r0, r1, col, mat, bone, o = {}) {
    const cv = new THREE.CatmullRomCurve3(pts.map(p => V(...p))), n = o.n || 7, k = o.k || 5, pos = [], ix = [], f = cv.computeFrenetFrames(n);
    for (let i = 0; i <= n; i++) { const t = i / n, p = cv.getPoint(t), r = (o.bulge ? Math.sin(Math.PI * clamp(t * .8 + .18)) : 1) * lerp(r0, r1, t) * (o.braid ? 1 + .22 * Math.sin(t * o.braid * TAU) : 1); for (let j = 0; j < k; j++) { const a = j / k * TAU, q = p.clone().addScaledVector(f.normals[i], Math.cos(a) * r * (o.flat || 1)).addScaledVector(f.binormals[i], Math.sin(a) * r); pos.push(q.x, q.y, q.z); } }
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) { const a = i * k + j, b = i * k + (j + 1) % k; ix.push(a, b, a + k, b, b + k, a + k); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
    return this.add(g, col, mat, bone, o);
  }
  box(w, h, d, t, col, mat, bone, r, o) { return this.add(new THREE.BoxGeometry(w, h, d), col, mat, bone, { t, r, ...o }); }
  ball(r, t, col, mat, bone, s, o) { return this.add(new THREE.SphereGeometry(r, 12, 9), col, mat, bone, { t, s, ...o }); }
  cone(r, h, t, col, mat, bone, rr, o = {}) { return this.add(new THREE.ConeGeometry(r, h, o.k || 6), col, mat, bone, { t, r: rr, ...o }); }
  cyl(r0, r1, h, t, col, mat, bone, rr, o = {}) { return this.add(new THREE.CylinderGeometry(r0, r1, h, o.k || 12), col, mat, bone, { t, r: rr, ...o }); }
  ring(R, r, t, col, mat, bone, rr, o = {}) { return this.add(new THREE.TorusGeometry(R, r, 6, o.k || 20), col, mat, bone, { t, r: rr, ...o }); }
  build(skinned = true) {
    const g = new THREE.BufferGeometry(), F = THREE.Float32BufferAttribute;
    g.setAttribute('position', new F(this.p, 3)); g.setAttribute('normal', new F(this.n, 3)); g.setAttribute('color', new F(this.c, 3)); g.setAttribute('aMat', new F(this.m, 3));
    if (skinned) { g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', new F(this.sw, 4)); }
    g.setIndex(this.ix); g.computeBoundingSphere(); return g;
  }
}

/* ---------- humanoid body ---------- */
const j = (y, at, w, up, lo) => { const t = clamp((y - (at - w)) / (2 * w)); return [up, t, lo]; };
export const wTorso = (x, y) => y < 1.09 ? ['hips', 1] : y < 1.21 ? j(y, 1.15, .06, 'spine', 'hips') : y < 1.29 ? ['spine', 1] : y < 1.41 ? j(y, 1.35, .06, 'chest', 'spine') : y < 1.57 ? ['chest', 1] : j(y, 1.63, .05, 'neck', 'chest');
export const wArm = s => (x, y) => y > 1.32 ? (Math.abs(x) < .17 ? ['chest', 1] : ['sh' + s, 1]) : y > 1.16 ? j(y, 1.24, .08, 'sh' + s, 'el' + s) : y > 1.02 ? ['el' + s, 1] : j(y, .98, .04, 'el' + s, 'ha' + s);
export const wLeg = s => (x, y) => y > .92 ? j(y, .97, .06, 'hips', 'hip' + s) : y > .66 ? ['hip' + s, 1] : y > .44 ? j(y, .55, .1, 'hip' + s, 'kn' + s) : y > .16 ? ['kn' + s, 1] : j(y, .11, .05, 'kn' + s, 'ft' + s);
const wSkirt = (x, y) => { const t = clamp((1.0 - y) / .75); return [x > 0 ? 'hipL' : 'hipR', Math.min(t * .75, .65), 'hips']; };

export function humanoid(o) {
  const b = new Builder(), k = o.bulk || 1, sk = o.skin, lk = o.legBulk || k;
  // torso
  b.loft([[.9, .13 * lk, .11 * lk], [.98, .168 * k, .125 * k], [1.08, .15 * k, .112 * k], [1.18, .142 * k, .105 * k], [1.3, .178 * k, .122 * k, 0, .006], [1.42, .206 * k, .138 * k, 0, .012], [1.5, .2 * k, .122 * k], [1.56, .14 * k, .09 * k], [1.61, .075 * k, .07 * k], [1.71, .06, .062, 0, .005]], o.torso || o.cloth, o.torsoM || M.cloth, wTorso, { seg: 18, col2: o.torso2 });
  for (const [s, d] of [['L', 1], ['R', -1]]) {
    const ax = y => d * lerp(.262, .218 + (k - 1) * .16, clamp((y - .97) / .56));
    b.loft([[.955, .03, .026], [1.0, .036, .034], [1.08, .05, .048], [1.17, .06, .056], [1.24, .052, .052], [1.32, .064, .066], [1.41, .073, .076], [1.49, .082, .082], [1.55, .068, .072], [1.59, .025, .03]].map(r => [r[0], r[1] * (o.armBulk || k), r[2] * (o.armBulk || k), ax(r[0]), 0]), o.sleeve || sk, o.sleeveM || (o.sleeve ? M.cloth : M.skin), wArm(s), { seg: 12 });
    // fist
    const hc = o.glove || sk, hm = o.glove ? M.leather : M.skin, hx = d * .264;
    b.ball(.043, [hx, .915, .004], hc, hm, 'ha' + s, [.8, 1.15, 1.05]);
    for (let f = 0; f < 4; f++) b.box(.05, .02, .024, [hx - d * .006, .945 - f * .021, .044], hc, hm, 'ha' + s, [.2, 0, 0]);
    b.box(.02, .046, .022, [hx - d * .03, .93, .034], hc, hm, 'ha' + s, [.5, 0, d * .3]);
    if (o.bracer) { b.loft([[1.0, .046 * k, .044 * k, ax(1.0)], [1.02, .044 * k, .042 * k, ax(1.02)], [1.15, .067 * k, .064 * k, ax(1.15)], [1.17, .073 * k, .07 * k, ax(1.17)]], o.bracer, M.metal, wArm(s), { seg: 12, sub: 1 }); b.ring(.069 * k, .008, [ax(1.17), 1.17, 0], o.trim || o.bracer, M.gold, 'el' + s, [Math.PI / 2, 0, 0], { k: 14 }); b.ring(.045 * k, .007, [ax(1), 1.0, 0], o.trim || o.bracer, M.gold, 'el' + s, [Math.PI / 2, 0, 0], { k: 14 }); }
    // legs
    const lx = y => d * lerp(.118, .098 + (lk - 1) * .06, clamp((y - .1) / .9));
    b.loft([[.09, .04, .046], [.18, .044, .05], [.3, .058, .066, 0, -.006], [.42, .066, .072, 0, -.01], [.52, .058, .06], [.6, .066, .068], [.74, .083, .086], [.88, .096, .1], [.99, .085, .1]].map(r => [r[0], r[1] * lk, r[2] * lk, lx(r[0]), r[4] || 0]), o.legs || o.cloth2 || sk, o.legsM || M.cloth, wLeg(s), { seg: 12 });
    const bc = o.boot || '#2b211a';
    if (!o.barefoot) b.loft([[.05, .05, .058], [.12, .05, .056], [.26, .06, .066], [.4, .076, .08, 0, -.008], [.43, .083, .088, 0, -.008]].map(r => [r[0], r[1] * lk, r[2] * lk, lx(r[0]), r[4] || 0]), bc, M.leather, wLeg(s), { seg: 12, sub: 1 });
    b.ball(.06, [lx(0), .05, .055], o.barefoot ? sk : bc, M.leather, 'ft' + s, [.92 * lk, .78, 2.05]);
    b.box(.098 * lk, .022, .25, [lx(0), .012, .05], '#15100d', M.leather, 'ft' + s);
    if (o.greave) { b.loft([[.14, .054, .06], [.3, .068, .074], [.44, .076, .082], [.5, .06, .07]].map(r => [r[0], r[1] * lk, r[2] * lk, lx(r[0]), .006]), o.greave, M.metal, 'kn' + s, { seg: 10, sub: 1 }); b.cone(.05 * lk, .1, [lx(.5), .54, .062 * lk], o.trim || o.greave, M.gold, 'kn' + s, [.35, 0, 0], { k: 5 }); }
  }
  // hanging tunic / robe
  if (o.robe) b.loft([[.06, .3 * k, .28 * k, 0, -.03], [.3, .25 * k, .23 * k, 0, -.02], [.7, .19 * k, .165 * k], [1.0, .172 * k, .13 * k], [1.1, .152 * k, .115 * k]], o.robe, M.cloth, (x, y) => { const t = clamp((1 - y) / .9); return [x > 0 ? 'hipL' : 'hipR', t * .4, 'hips']; }, { seg: 22, fold: 7, col2: o.robe2 });
  else if (o.skirt) b.loft([[.62, .2 * k, .172 * k], [.8, .19 * k, .155 * k], [.98, .174 * k, .134 * k], [1.08, .154 * k, .117 * k]], o.skirt, M.cloth, wSkirt, { seg: 20, fold: 6, col2: o.skirt2 });
  if (o.belt) { b.loft([[1.02, .166 * k, .127 * k], [1.04, .172 * k, .133 * k], [1.09, .166 * k, .128 * k], [1.11, .158 * k, .12 * k]], o.belt, M.leather, 'hips', { seg: 18, sub: 1 }); b.cyl(.05, .05, .02, [0, 1.065, .135 * k], o.trim || '#b08a4a', M.gold, 'hips', [Math.PI / 2, 0, 0], { k: 8 }); }
  if (o.head !== false) face(b, o);
  o.extra?.(b, k); return b.build();
}
function face(b, o) {
  const s = o.skin;
  b.loft([[1.655, .012, .012, 0, .05], [1.668, .036, .04, 0, .046], [1.705, .062, .076, 0, .022], [1.75, .075, .092, 0, .012], [1.795, .082, .099, 0, .006], [1.83, .083, .099, 0, .003], [1.865, .085, .103, 0, 0], [1.905, .079, .097, 0, -.004], [1.94, .052, .066, 0, -.008], [1.956, .006, .008, 0, -.01]], s, o.skinM || M.skin, 'head', { seg: 16 });
  b.strand([[0, 1.835, .097], [0, 1.8, .112], [0, 1.77, .124], [0, 1.757, .108]], .011, .016, s, M.skin, 'head', { n: 6, k: 7 }); for (const d of [1, -1]) b.ball(.0095, [d * .013, 1.766, .108], s, M.skin, 'head', [1.1, .8, 1]);
  for (const d of [1, -1]) {
    b.ball(.03, [d * .036, 1.842, .083], s, M.skin, 'head', [1.15, .42, .7]); b.ball(.03, [d * .044, 1.784, .055], s, M.skin, 'head', [1.2, .75, .98]); b.ball(.022, [d * .084, 1.8, 0], s, M.skin, 'head', [.4, 1.2, .8]);
    b.ball(.0135, [d * .034, 1.819, .0885], o.eye || '#e9f1f4', o.eyeGlow ? M.glow : [0, .2, .15], 'head', [1.25, .85, .7]);
    if (!o.eyeGlow) b.ball(.0062, [d * .034, 1.819, .098], o.iris || '#2f6f8f', [0, .15, .25], 'head');
    if (o.brow) b.box(.042, .01, .018, [d * .036, 1.848, .103], o.brow, M.hair, 'head', [0, d * .25, d * -.16]);
  }
  b.box(.042, .007, .014, [0, 1.735, .098], o.lip || '#6b3a30', M.skin, 'head');
}

/* ---------- animation ---------- */
// Right arm swings: x negative lifts forward, z negative lifts outward. Left mirrors z.
const P = (o) => o;
export const CLIPS = {
  swing1: { d: .42, k: [[0, P({ chest: [0, -.7, 0], spine: [0, -.35, 0], shR: [-1.0, 0, -1.25], elR: [-1.1, 0, 0], shL: [-.5, 0, .3], elL: [-1.1, 0, 0] })], [.34, P({ chest: [.1, .1, 0], shR: [-1.5, 0, -.5], elR: [-.25, 0, 0] })], [.62, P({ chest: [.15, .85, 0], spine: [.1, .4, 0], shR: [-1.35, 0, .75], elR: [-.25, 0, 0], shL: [.35, 0, .45], elL: [-.7, 0, 0] })], [1, P({ chest: [.05, .4, 0], shR: [-.9, 0, .5], elR: [-.6, 0, 0] })]] },
  swing2: { d: .4, k: [[0, P({ chest: [0, .85, 0], spine: [0, .35, 0], shR: [-1.4, 0, .85], elR: [-1.25, 0, 0], shL: [.2, 0, .4], elL: [-.8, 0, 0] })], [.36, P({ chest: [0, 0, 0], shR: [-1.5, 0, -.1], elR: [-.3, 0, 0] })], [.62, P({ chest: [.05, -.9, 0], spine: [0, -.4, 0], shR: [-1.25, 0, -1.25], elR: [-.15, 0, 0], shL: [-.7, 0, .2], elL: [-1, 0, 0] })], [1, P({ chest: [0, -.4, 0], shR: [-.8, 0, -.8], elR: [-.4, 0, 0] })]] },
  swing3: { d: .56, k: [[0, P({ chest: [-.35, -.2, 0], spine: [-.25, 0, 0], shR: [-2.9, 0, -.2], elR: [-1.0, 0, 0], shL: [-2.6, 0, .2], elL: [-1.1, 0, 0], knL: [.6, 0, 0], hipL: [-.6, 0, 0] })], [.38, P({ chest: [-.4, 0, 0], shR: [-3.1, 0, -.1], elR: [-.8, 0, 0], shL: [-2.9, 0, .1] })], [.58, P({ chest: [.6, 0, 0], spine: [.5, 0, 0], shR: [-.9, 0, .1], elR: [-.1, 0, 0], shL: [-.9, 0, -.1], elL: [-.2, 0, 0], hipL: [-.95, 0, 0], knL: [1.1, 0, 0], hipR: [.35, 0, 0], knR: [.6, 0, 0] })], [1, P({ chest: [.3, 0, 0], spine: [.25, 0, 0], shR: [-.7, 0, 0], elR: [-.4, 0, 0] })]] },
  axe1: { d: .55, k: [[0, P({ chest: [0, -.95, 0], spine: [0, -.45, 0], shR: [-1.3, 0, -.9], elR: [-.7, 0, 0], shL: [-1.4, 0, -.7], elL: [-.4, 0, 0] })], [.36, P({ chest: [.1, .1, 0], shR: [-1.45, 0, 0], elR: [-.2, 0, 0], shL: [-1.4, 0, -.2], elL: [-.5, 0, 0] })], [.62, P({ chest: [.2, 1.1, 0], spine: [.1, .55, 0], shR: [-1.35, 0, .6], elR: [-.2, 0, 0], shL: [-1.1, 0, .5], elL: [-1.1, 0, 0] })], [1, P({ chest: [.05, .5, 0], shR: [-1, 0, .3], elR: [-.6, 0, 0] })]] },
  axe2: { d: .62, spin: 1, k: [[0, P({ chest: [.1, -.6, 0], shR: [-1.4, 0, -.7], elR: [-.2, 0, 0], shL: [-1.35, 0, -.2], elL: [-.5, 0, 0] })], [.5, P({ chest: [.2, .2, 0], shR: [-1.45, 0, -.8], elR: [0, 0, 0], shL: [-1.3, 0, -.4], elL: [-.3, 0, 0], hipL: [-.5, 0, 0], knL: [.8, 0, 0] })], [1, P({ chest: [0, .4, 0], shR: [-1, 0, 0], elR: [-.5, 0, 0] })]] },
  axe3: { d: .72, k: [[0, P({ chest: [-.4, 0, 0], spine: [-.3, 0, 0], shR: [-3.0, 0, 0], elR: [-1.1, 0, 0], shL: [-2.9, 0, 0], elL: [-1.2, 0, 0] })], [.42, P({ chest: [-.5, 0, 0], shR: [-3.2, 0, 0], elR: [-.7, 0, 0], shL: [-3.1, 0, 0], elL: [-.8, 0, 0], hipL: [-1, 0, 0], knL: [1.4, 0, 0], hipR: [.2, 0, 0], knR: [1, 0, 0] })], [.6, P({ chest: [.75, 0, 0], spine: [.55, 0, 0], shR: [-.8, 0, .1], elR: [0, 0, 0], shL: [-.8, 0, -.1], elL: [-.1, 0, 0], hipL: [-1.1, 0, 0], knL: [1.3, 0, 0], hipR: [.4, 0, 0], knR: [.7, 0, 0] })], [1, P({ chest: [.3, 0, 0], shR: [-.7, 0, 0], elR: [-.4, 0, 0] })]] },
  throw: { d: .46, k: [[0, P({ chest: [-.1, -1.0, 0], spine: [-.1, -.4, 0], shR: [-2.1, 0, -.9], elR: [-1.5, 0, 0], shL: [-1.4, 0, .1], elL: [-.2, 0, 0] })], [.36, P({ chest: [-.1, -.8, 0], shR: [-2.4, 0, -.7], elR: [-1.2, 0, 0] })], [.56, P({ chest: [.35, .7, 0], spine: [.2, .3, 0], shR: [-1.5, 0, .1], elR: [0, 0, 0], haR: [.5, 0, 0], shL: [.5, 0, .3], elL: [-.6, 0, 0], hipL: [-.7, 0, 0], knL: [.7, 0, 0], hipR: [.45, 0, 0] })], [1, P({ chest: [.1, .3, 0], shR: [-1.1, 0, .1], elR: [-.3, 0, 0] })]] },
  recall: { d: .5, hold: 1, k: [[0, P({ shR: [-1.55, 0, -.25], elR: [-.1, 0, 0], chest: [0, .25, 0] })], [1, P({ shR: [-1.6, 0, -.2], elR: [-.05, 0, 0], chest: [0, .3, 0] })]] },
  catch: { d: .3, k: [[0, P({ shR: [-1.6, 0, -.3], elR: [-.1, 0, 0], chest: [-.1, -.3, 0] })], [.4, P({ shR: [-1.2, 0, -.8], elR: [-.9, 0, 0], chest: [-.1, -.55, 0] })], [1, P({ shR: [-.5, 0, -.3], elR: [-.6, 0, 0] })]] },
  cast: { d: .5, k: [[0, P({ chest: [0, .5, 0], shL: [-1.0, 0, .4], elL: [-1.6, 0, 0] })], [.25, P({ chest: [.15, -.55, 0], shL: [-1.55, 0, -.1], elL: [0, 0, 0], haL: [-1, 0, 0], shR: [.4, 0, -.5], elR: [-.6, 0, 0] })], [.75, P({ chest: [.1, -.5, 0], shL: [-1.55, 0, -.1], elL: [-.05, 0, 0], haL: [-1, 0, 0] })], [1, P({ shL: [-.8, 0, .1], elL: [-.5, 0, 0] })]] },
  sky: { d: .75, k: [[0, P({ chest: [-.1, 0, 0], shR: [-1.5, 0, -.3], elR: [-1.2, 0, 0] })], [.25, P({ chest: [-.35, 0, 0], neck: [-.35, 0, 0], shR: [-3.0, 0, -.12], elR: [0, 0, 0], shL: [-.2, 0, .8], elL: [-.5, 0, 0] })], [.6, P({ chest: [-.35, 0, 0], neck: [-.35, 0, 0], shR: [-3.05, 0, -.1], elR: [0, 0, 0] })], [.72, P({ chest: [.35, .2, 0], shR: [-1.5, 0, 0], elR: [0, 0, 0] })], [1, P({ shR: [-.9, 0, 0], elR: [-.4, 0, 0] })]] },
  smash: { d: .85, k: [[0, P({ chest: [-.3, 0, 0], shR: [-2.8, 0, -.2], elR: [-1, 0, 0], shL: [-2.7, 0, .2], elL: [-1.1, 0, 0], hipL: [-.9, 0, 0], knL: [1.2, 0, 0] })], [.34, P({ chest: [-.5, 0, 0], spine: [-.3, 0, 0], shR: [-3.1, 0, -.1], elR: [-.6, 0, 0], shL: [-3.0, 0, .1], elL: [-.7, 0, 0], hipL: [-1.2, 0, 0], knL: [1.6, 0, 0], hipR: [-.3, 0, 0], knR: [1.2, 0, 0] })], [.48, P({ y: -.42, chest: [.75, 0, 0], spine: [.6, 0, 0], shR: [-1.15, 0, .1], elR: [0, 0, 0], shL: [-1.1, 0, -.1], elL: [-.1, 0, 0], hipL: [-1.5, 0, 0], knL: [1.7, 0, 0], hipR: [.1, 0, 0], knR: [1.6, 0, 0] })], [.8, P({ y: -.36, chest: [.6, 0, 0], spine: [.5, 0, 0], shR: [-1.1, 0, .1], elR: [-.1, 0, 0] })], [1, P({ y: 0, chest: [.1, 0, 0], shR: [-.6, 0, 0], elR: [-.5, 0, 0] })]] },
  dive: { d: .5, hold: 1, k: [[0, P({ chest: [-.4, 0, 0], shR: [-3.0, 0, 0], elR: [-.5, 0, 0], shL: [-2.9, 0, 0], elL: [-.6, 0, 0], hipL: [-1.1, 0, 0], knL: [1.7, 0, 0], hipR: [-.4, 0, 0], knR: [1.5, 0, 0] })], [1, P({ chest: [-.4, 0, 0], shR: [-3.1, 0, 0], elR: [-.4, 0, 0] })]] },
  whirl: { d: 1.1, spin: 3, k: [[0, P({ chest: [.15, 0, 0], shR: [-1.3, 0, -1.2], elR: [0, 0, 0], shL: [-.9, 0, 1.0], elL: [-.4, 0, 0], hipL: [-.4, 0, 0], knL: [.7, 0, 0] })], [1, P({ chest: [.15, 0, 0], shR: [-1.3, 0, -1.2], elR: [0, 0, 0], shL: [-.9, 0, 1.0] })]] },
  form: { d: 2.4, k: [[0, P({ y: -.25, chest: [.7, 0, 0], spine: [.4, 0, 0], neck: [.4, 0, 0], shR: [-.6, 0, .4], elR: [-1.7, 0, 0], shL: [-.6, 0, -.4], elL: [-1.7, 0, 0], hipL: [-.8, 0, 0], knL: [1.1, 0, 0], hipR: [-.3, 0, 0], knR: [.9, 0, 0] })], [.5, P({ y: -.15, chest: [.6, 0, 0], shR: [-.7, 0, .4], elR: [-1.8, 0, 0], shL: [-.7, 0, -.4], elL: [-1.8, 0, 0] })], [.6, P({ y: .1, chest: [-.5, 0, 0], spine: [-.3, 0, 0], neck: [-.5, 0, 0], shR: [-.5, 0, -1.6], elR: [-.2, 0, 0], shL: [-.5, 0, 1.6], elL: [-.2, 0, 0] })], [.9, P({ y: .1, chest: [-.45, 0, 0], neck: [-.5, 0, 0], shR: [-.5, 0, -1.7], elR: [-.1, 0, 0], shL: [-.5, 0, 1.7], elL: [-.1, 0, 0] })], [1, P({ y: 0, shR: [-.3, 0, -.4], shL: [-.3, 0, .4] })]] },
  hurt: { d: .32, k: [[0, P({ chest: [-.4, .3, 0], neck: [-.3, 0, 0], shR: [-.4, 0, -.6], elR: [-.9, 0, 0], shL: [-.4, 0, .6], elL: [-.9, 0, 0] })], [1, P({ chest: [0, 0, 0] })]] },
  knock: { d: .9, k: [[0, P({ rx: -.5, chest: [-.4, 0, 0], shR: [-1.6, 0, -1], shL: [-1.6, 0, 1], hipL: [-1, 0, 0], hipR: [-.8, 0, 0], knL: [.6, 0, 0], knR: [.6, 0, 0] })], [.5, P({ rx: -1.45, y: -.75, shR: [-2.4, 0, -.9], shL: [-2.4, 0, .9], hipL: [-.3, 0, 0], hipR: [-.1, 0, 0] })], [.75, P({ rx: -1.2, y: -.7 })], [1, P({ rx: 0, y: 0 })]] },
  dash: { d: .3, k: [[0, P({ chest: [.5, 0, 0], spine: [.3, 0, 0], shR: [.7, 0, -.4], elR: [-.4, 0, 0], shL: [.7, 0, .4], elL: [-.4, 0, 0], hipL: [-1, 0, 0], knL: [.8, 0, 0], hipR: [.7, 0, 0], knR: [.5, 0, 0] })], [1, P({ chest: [.3, 0, 0] })]] },
  block: { d: .4, hold: 1, k: [[0, P({ chest: [.1, -.3, 0], shL: [-1.3, 0, -.35], elL: [-1.2, 0, 0], shR: [-.4, 0, -.5], elR: [-1.2, 0, 0] })], [1, P({ shL: [-1.3, 0, -.35], elL: [-1.2, 0, 0] })]] },
  claw: { d: .7, k: [[0, P({ chest: [-.2, -.7, 0], shR: [-2.2, 0, -.9], elR: [-.8, 0, 0], shL: [-.6, 0, .4] })], [.5, P({ chest: [-.3, -.8, 0], shR: [-2.4, 0, -1.0], elR: [-1, 0, 0] })], [.68, P({ chest: [.4, .7, 0], spine: [.3, .3, 0], shR: [-1.0, 0, .5], elR: [-.1, 0, 0] })], [1, P({ chest: [.1, .2, 0], shR: [-.6, 0, .2], elR: [-.5, 0, 0] })]] },
  bow: { d: 1.1, k: [[0, P({ chest: [0, .9, 0], shL: [-1.5, 0, .5], elL: [0, 0, 0], shR: [-1.4, 0, .5], elR: [-1.2, 0, 0] })], [.65, P({ chest: [0, 1.1, 0], shL: [-1.5, 0, .9], elL: [0, 0, 0], shR: [-1.5, 0, -.6], elR: [-2.2, 0, 0] })], [.72, P({ chest: [0, 1.1, 0], shL: [-1.5, 0, .9], shR: [-1.4, 0, -1.2], elR: [-1.2, 0, 0] })], [1, P({ chest: [0, .6, 0], shL: [-1, 0, .4], shR: [-.5, 0, -.3], elR: [-.6, 0, 0] })]] },
  slam: { d: 1.5, k: [[0, P({ chest: [-.3, 0, 0], shR: [-2.6, 0, -.3], elR: [-.7, 0, 0], shL: [-2.6, 0, .3], elL: [-.7, 0, 0] })], [.55, P({ chest: [-.5, 0, 0], spine: [-.3, 0, 0], shR: [-3.0, 0, -.2], elR: [-.6, 0, 0], shL: [-3.0, 0, .2], elL: [-.6, 0, 0] })], [.64, P({ y: -.25, chest: [.8, 0, 0], spine: [.6, 0, 0], shR: [-1.0, 0, .1], elR: [0, 0, 0], shL: [-1.0, 0, -.1], elL: [0, 0, 0], hipL: [-1, 0, 0], knL: [1.1, 0, 0], hipR: [-.3, 0, 0], knR: [1, 0, 0] })], [.82, P({ y: -.2, chest: [.7, 0, 0], shR: [-1.0, 0, .1], shL: [-1.0, 0, -.1] })], [1, P({ y: 0, chest: [0, 0, 0], shR: [-.4, 0, -.2], shL: [-.4, 0, .2] })]] },
  sweep: { d: 1.3, k: [[0, P({ chest: [0, -.9, 0], spine: [0, -.5, 0], shR: [-1.2, 0, -1.3], elR: [-.3, 0, 0] })], [.5, P({ chest: [0, -1.1, 0], spine: [0, -.6, 0], shR: [-1.2, 0, -1.5], elR: [-.4, 0, 0] })], [.68, P({ chest: [.25, 1.1, 0], spine: [.15, .6, 0], shR: [-1.3, 0, .7], elR: [0, 0, 0] })], [1, P({ chest: [0, .3, 0], shR: [-.6, 0, 0], elR: [-.4, 0, 0] })]] },
  stomp: { d: 1.2, k: [[0, P({ hipR: [-1.1, 0, 0], knR: [1.2, 0, 0], chest: [-.2, 0, 0], shR: [-.4, 0, -.7], shL: [-.4, 0, .7] })], [.55, P({ hipR: [-1.6, 0, 0], knR: [1.4, 0, 0], chest: [-.3, 0, 0], shR: [-.5, 0, -1], shL: [-.5, 0, 1] })], [.66, P({ hipR: [-.1, 0, 0], knR: [0, 0, 0], chest: [.35, 0, 0], y: -.06 })], [1, P({ hipR: [0, 0, 0], chest: [0, 0, 0] })]] },
  roar: { d: 1.7, k: [[0, P({ chest: [.4, 0, 0], spine: [.3, 0, 0], shR: [-.4, 0, -.3], elR: [-1.4, 0, 0], shL: [-.4, 0, .3], elL: [-1.4, 0, 0] })], [.3, P({ chest: [-.45, 0, 0], spine: [-.3, 0, 0], neck: [-.45, 0, 0], shR: [-.6, 0, -1.5], elR: [-.7, 0, 0], shL: [-.6, 0, 1.5], elL: [-.7, 0, 0] })], [.85, P({ chest: [-.4, 0, 0], neck: [-.5, 0, 0], shR: [-.6, 0, -1.6], shL: [-.6, 0, 1.6] })], [1, P({ chest: [0, 0, 0] })]] },
  conjure: { d: 1.2, k: [[0, P({ shR: [-.9, 0, -.3], elR: [-1.5, 0, 0], shL: [-.9, 0, .3], elL: [-1.5, 0, 0], chest: [.2, 0, 0] })], [.5, P({ shR: [-1.9, 0, -1.1], elR: [-.5, 0, 0], shL: [-1.9, 0, 1.1], elL: [-.5, 0, 0], chest: [-.3, 0, 0], neck: [-.2, 0, 0] })], [.64, P({ shR: [-1.5, 0, .1], elR: [0, 0, 0], shL: [-1.5, 0, -.1], elL: [0, 0, 0], chest: [.35, 0, 0] })], [1, P({ shR: [-.5, 0, -.2], shL: [-.5, 0, .2] })]] },
  die: { d: 1.4, hold: 1, k: [[0, P({ chest: [-.5, .3, 0], neck: [-.5, 0, 0], shR: [-.8, 0, -.9], shL: [-.8, 0, .9] })], [.4, P({ y: -.42, chest: [.3, 0, 0], hipL: [-.6, 0, 0], knL: [2, 0, 0], hipR: [-.4, 0, 0], knR: [1.9, 0, 0], shR: [-.1, 0, -.2], shL: [-.1, 0, .2] })], [1, P({ y: -.84, rx: 1.4, chest: [.1, 0, 0], hipL: [0, 0, 0], knL: [.2, 0, 0], hipR: [0, 0, 0], knR: [.3, 0, 0], shR: [-2.4, 0, -.5], shL: [-1.4, 0, .5] })]] },
  cower: { d: 2, hold: 1, k: [[0, P({ y: -.45, chest: [.6, 0, 0], spine: [.3, 0, 0], neck: [.3, 0, 0], hipL: [-1.6, 0, 0], knL: [2.1, 0, 0], hipR: [-.9, 0, 0], knR: [2, 0, 0], shR: [-2.4, 0, .3], elR: [-2, 0, 0], shL: [-2.4, 0, -.3], elL: [-2, 0, 0] })], [1, P({ y: -.45 })]] },
  cheer: { d: 1.2, k: [[0, P({ shR: [-2.6, 0, -.4], shL: [-2.6, 0, .4] })], [.5, P({ shR: [-3, 0, -.2], shL: [-3, 0, .2], elR: [-.5, 0, 0], elL: [-.5, 0, 0], neck: [-.3, 0, 0] })], [1, P({ shR: [-2.4, 0, -.4], shL: [-2.4, 0, .4] })]] },
};
// Pre-bake: carry channel values forward so each key holds a full pose for its channels.
for (const n in CLIPS) { const c = CLIPS[n]; c.name = n; const chans = new Set(); c.k.forEach(k => Object.keys(k[1]).forEach(x => chans.add(x))); c.ch = [...chans]; c.ch.forEach(ch => { let last = c.k.find(k => k[1][ch] !== undefined)[1][ch]; c.k.forEach(k => { if (k[1][ch] === undefined) k[1][ch] = last; else last = k[1][ch]; }); }); }

export class Rig {
  constructor(geo, mat, o = {}) {
    this.group = new THREE.Group(); this.pivot = new THREE.Group(); this.group.add(this.pivot); this.style = o.style || 'hero'; this.mat = mat;
    this.b = {}; const list = [], sc = o.arms || 1;
    for (const n of BN) { const d = BONES[n], bone = new THREE.Bone(); bone.name = n; const p = d[0] ? BONES[d[0]] : null; bone.position.set(d[1] - (p ? p[1] : 0), d[2] - (p ? p[2] : 0), d[3] - (p ? p[3] : 0)); if (p) this.b[d[0]].add(bone); this.b[n] = bone; list.push(bone); }
    this.mesh = new THREE.SkinnedMesh(geo, mat); this.mesh.add(this.b.hips); this.pivot.add(this.mesh); this.mesh.updateMatrixWorld(true); this.mesh.bind(new THREE.Skeleton(list)); this.mesh.castShadow = true; this.mesh.receiveShadow = false; this.mesh.frustumCulled = false;
    if (sc !== 1) for (const s of ['shL', 'shR']) this.b[s].scale.setScalar(sc);
    this.group.scale.setScalar(o.scale || 1);
    this.T = {}; this.cur = {}; for (const n of BN) { this.T[n] = [0, 0, 0]; this.cur[n] = [0, 0, 0]; }
    this.clip = null; this.ct = 0; this.cs = 1; this.phase = rand(TAU); this.y = 0; this.rx = 0; this.ty = 0; this.trx = 0; this.trz = 0; this.rz = 0; this.spin = 0; this.sway = 0; this.t = rand(10); this.swayV = 0;
  }
  play(n, speed = 1, force = true) { if (!force && this.clip) return; this.clip = CLIPS[n]; this.ct = 0; this.cs = speed; this.spin = 0; this.pn = (this.pn || 0) + 1; this.pc = [n, speed]; }
  stop() { if (this.clip) { this.pn++; this.pc = null; } this.clip = null; } // pn and pc let battles mirror the clip on other phones
  get playing() { return this.clip?.name; }
  get progress() { return this.clip ? this.ct / this.clip.d : 1; }
  /** mode: ground | air | hover | fly.  v: horizontal speed.  k: 0..1 intensity such as boost or lean */
  update(dt, mode = 'ground', v = 0, k = 0, vy = 0, turn = 0) {
    const T = this.T, t = (this.t += dt), S = this.style; for (const n of BN) { const a = T[n]; a[0] = a[1] = a[2] = 0; } this.ty = 0; this.trx = 0; this.trz = 0;
    const set = (n, x, y = 0, z = 0) => { const a = T[n]; a[0] += x; a[1] += y; a[2] += z; };
    if (mode === 'ground') {
      const sc = this.group.scale.x, sp = v / sc, r = clamp(sp / 9), w = clamp(sp / 1.2), br = Math.sin(t * 1.9);
      this.phase += dt * (sp > .2 ? 3.2 + sp * (S === 'brute' ? .95 : 1.02) : 0) * (S === 'robe' ? .6 : 1);
      const p = this.phase, s = Math.sin(p), c = Math.cos(p), A = lerp(.5, 1.02, r) * w * (S === 'robe' ? .35 : 1);
      set('hipL', -s * A - r * .22 * w); set('hipR', s * A - r * .22 * w); set('knL', (Math.max(0, c) * lerp(.7, 1.55, r) + .12) * w); set('knR', (Math.max(0, -c) * lerp(.7, 1.55, r) + .12) * w); set('ftL', -s * .3 * w); set('ftR', s * .3 * w);
      set('hips', 0, -s * .16 * w, 0); set('chest', .03 * br * (1 - w) + r * .16, s * .3 * w * (S === 'robe' ? .3 : 1), 0); set('spine', r * .16 * w, 0, 0); set('neck', -r * .2, -s * .12 * w, 0);
      const aw = S === 'brute' ? 1.1 : S === 'zombie' ? .4 : .85;
      set('shL', s * A * aw * .8 + .05, 0, .16 + (S === 'brute' ? .26 : 0)); set('shR', -s * A * aw * .62 + .05, 0, -.18 - (S === 'brute' ? .26 : 0)); set('elL', -.28 - r * 1.05 * w - .04 * br); set('elR', -.35 - r * .75 * w - .04 * br);
      if (S === 'zombie') { set('chest', .28); set('neck', -.12, 0, Math.sin(t * .8) * .16); set('shR', -.5); set('elR', -.5); set('shL', -.4); }
      if (S === 'crouch') { set('chest', .42); set('spine', .24); set('neck', -.45); set('hipL', -.5); set('hipR', -.5); set('knL', .85); set('knR', .85); this.ty -= .12; set('shL', -.3, 0, .3); set('shR', -.3, 0, -.3); set('elL', -.8); set('elR', -.8); }
      if (S === 'hero' || S === 'boss') { set('hipL', 0, .1 * (1 - w), .07 * (1 - w)); set('hipR', -.1 * (1 - w), -.2 * (1 - w), -.08 * (1 - w)); set('knR', .12 * (1 - w)); set('chest', -.03 * (1 - w), .08 * (1 - w), 0); }
      this.ty += Math.abs(c) * .055 * w * (.4 + r) - .03 * w + br * .004; this.trz = -turn * .16 * r;
    } else if (mode === 'air') {
      const u = clamp(vy / 9, -1, 1); set('hipL', -.75 + u * .3); set('knL', 1.15); set('hipR', .15 - u * .2); set('knR', .6); set('chest', .1 - u * .16); set('shL', -.5 - (1 - u) * .5, 0, .75); set('shR', -.4 - (1 - u) * .4, 0, -.75); set('elL', -.6); set('elR', -.8);
    } else if (mode === 'hover') {
      const w = Math.sin(t * 1.7), l = clamp(v / 22); this.ty = w * .05; this.trx = l * .62; this.trz = -turn * .3; set('hipL', -.38 + w * .06 + l * .3); set('knL', .75 + w * .06 - l * .4); set('hipR', .06 + l * .15); set('knR', .32); set('ftL', .5); set('ftR', .5); set('chest', -.05 - l * .1); set('neck', -l * .4); set('shL', -.15 + w * .05, 0, .5 + w * .05); set('elL', -.55); set('shR', -.35 - l * 1.4, 0, -.38 + l * .2); set('elR', -.75 + l * .5); set('spine', 0);
      if (vy > 2) { set('shR', -2.2 * clamp(vy / 9)); set('elR', .5 * clamp(vy / 9)); }
    } else if (mode === 'fly') {
      const q = Math.sin(t * 13) * .02 * (1 + k); this.trx = 1.18 + k * .16 - clamp(vy / 40, -.7, .7) * 1.35; this.trz = -turn * .75; set('shR', -2.95 + q, 0, .1); set('elR', -.06); set('haR', 1.45); set('shL', .16 + q, 0, .24 - k * .12); set('elL', -.22); set('neck', -.85); set('chest', -.12); set('spine', -.1); set('hipL', .06 + q); set('hipR', -.1 - q); set('knL', .12); set('knR', .34 - k * .2); set('ftL', .75); set('ftR', .75);
    }
    // clip overlay
    const c = this.clip; let rate = 16;
    if (c) {
      this.ct += dt * this.cs; const u = Math.min(this.ct / c.d, 1), ks = c.k; let i = 0; while (i < ks.length - 2 && u > ks[i + 1][0]) i++;
      const a = ks[i], b = ks[i + 1]; let f = clamp((u - a[0]) / (b[0] - a[0])); f = f * f * (3 - 2 * f); const out = c.hold ? 1 : 1 - clamp((u - .82) / .18), legs = mode === 'ground' || c.name === 'dive' || c.name === 'die';
      for (const ch of c.ch) { const x = a[1][ch], y = b[1][ch]; if (ch === 'y') this.ty = lerp(this.ty, lerp(x, y, f), out); else if (ch === 'rx') this.trx = lerp(this.trx, lerp(x, y, f), out); else { if (!legs && /^(hip|kn|ft)/.test(ch)) continue; const q = T[ch]; for (let m = 0; m < 3; m++) q[m] = lerp(q[m], lerp(x[m], y[m], f), out); } }
      if (mode === 'fly') this.trx *= .55; this.spin = c.spin ? smooth01(u) * TAU * c.spin : 0; rate = 34; if (this.ct >= c.d && !c.hold) { this.clip = null; this.spin = 0; }
    }
    const kf = 1 - Math.exp(-rate * dt);
    for (const n of BN) { if (n === 'hair' || n === 'beard') continue; const q = this.cur[n], g = T[n]; q[0] += (g[0] - q[0]) * kf; q[1] += (g[1] - q[1]) * kf; q[2] += (g[2] - q[2]) * kf; this.b[n].rotation.set(q[0], q[1], q[2]); }
    this.y = damp(this.y, this.ty, rate, dt); this.rx = damp(this.rx, this.trx, mode === 'fly' || mode === 'hover' ? 7 : 14, dt); this.rz = damp(this.rz, this.trz, 6, dt);
    this.pivot.position.set(0, this.y + (1 - Math.cos(this.rx)) * .0 + Math.abs(Math.sin(this.rx)) * (mode === 'fly' ? .0 : 0), 0);
    // rotate about the hips so flight pitches around the body centre
    const cx = Math.cos(this.rx), sx = Math.sin(this.rx); if (mode === 'fly' || mode === 'hover') { this.pivot.position.y += 1 - cx; this.pivot.position.z = -sx; } else this.pivot.position.z = 0;
    this.pivot.rotation.set(this.rx, this.spin, this.rz, 'YXZ');
    // hair and beard follow-through
    const want = clamp(v * .035 + (mode === 'fly' ? .55 : 0) - vy * .02, -.3, 1.2) - this.rx * .25; this.swayV += ((want - this.sway) * 60 - this.swayV * 7) * dt; this.swayV = clamp(this.swayV, -8, 8); this.sway = clamp(this.sway + this.swayV * dt, -.6, 1.4);
    this.b.hair.rotation.set(this.sway + Math.sin(t * 2.3) * .03, 0, Math.sin(t * 1.7) * .04); this.b.beard.rotation.set(clamp(this.sway * .35, -.1, .5) + Math.sin(t * 2.1) * .03, 0, 0);
  }
  dispose() { this.mesh.skeleton.dispose(); this.mat.dispose(); }
}
const smooth01 = t => t * t * (3 - 2 * t);
