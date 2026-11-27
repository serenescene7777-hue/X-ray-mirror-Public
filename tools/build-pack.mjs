// Build x-ray-anatomy-pack.js from the BodyParts3D 4.0 model in @dagno/anatomy-model.
// Usage: node build-pack.mjs <dagno model dir> <canonical_face_model.obj> <out.js> [--stats]
//
// Steps: decode chunks → pick head + hand parts → align skull to MediaPipe's canonical face
// (eye centres + chin) → express in X-Ray Mirror's head frame (cm) → simplify → quantize → base64.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { MeshoptSimplifier as MS } from 'meshoptimizer';

const [modelDir, canonPath, outPath] = process.argv.slice(2);
const STATS = process.argv.includes('--stats');
await MS.ready;

const atlas = JSON.parse(fs.readFileSync(path.join(modelDir, 'atlas.json'), 'utf8'));
const chunkCache = new Map();
const chunk = i => {
  if (!chunkCache.has(i)) chunkCache.set(i, zlib.gunzipSync(fs.readFileSync(path.join(modelDir, atlas.chunks[i].gzip))));
  return chunkCache.get(i);
};
function geom(p) { // positions (Float32, metres, Y-up) + Uint32 indices
  const buf = chunk(p.chunk);
  const pos = new Float32Array(buf.buffer.slice(buf.byteOffset + p.positions, buf.byteOffset + p.positions + p.vertexCount * 12));
  const idx = new Uint32Array(buf.buffer.slice(buf.byteOffset + p.indices, buf.byteOffset + p.indices + p.indexCount * 4));
  return { pos, idx };
}

// ---------------------------------------------------------------- part selection
const headParts = atlas.parts.filter(p => p.bounds[0][1] > 1.35);
const R = (s) => new RegExp(s, 'i');
const LAYERS = [
  // [layer, test(part) ]
  ['eyes', p => /sclera|cornea|^(left|right) iris|^(left|right) lens$/i.test(p.name)],
  ['skull', p => p.system === 'skeletal' && p.bounds[0][1] > 1.40 && !/thoracic|disk|cricoid|thyroid|arytenoid|corniculate|cuneiform|gingiva|epiglott/i.test(p.name)],
  ['skull', p => /lacrimal bone|inferior nasal concha|lateral nasal cartilage|septal nasal cartilage/i.test(p.name)],
  ['brain', p => p.system === 'nervous' && p.bounds[0][1] > 1.40 && (!/nerve|ganglion|branch|spinal/i.test(p.name) || /optic/i.test(p.name))],
  ['brain', p => /ventricle|interventricular foramen|pineal|pituitary|choroid plexus/i.test(p.name)],
  ['muscles', p => p.system === 'muscular' && /sternocleidomastoid|platysma|digastric|mylohyoid|geniohyoid|stylohyoid|hyoglossus|genioglossus|rectus$|superior oblique|inferior oblique|levator palpebrae|semispinalis capitis|longissimus capitis|descending part of .* trapezius|obliquus capitis|rectus capitis posterior/i.test(p.name)],
  ['muscles', p => /^tongue$/i.test(p.name)],
];
const HAND_RE = /phalanx of (left|right) (thumb|index finger|middle finger|ring finger|little finger)|^(left|right) (first|second|third|fourth|fifth) metacarpal bone|^(left|right) (scaphoid|lunate|triquetral|pisiform|trapezium|trapezoid|capitate|hamate|radius|ulna)$/i;

const picked = [], seen = new Set();
for (const p of headParts) {
  for (const [layer, test] of LAYERS) if (test(p) && !seen.has(p.id)) { picked.push({ p, layer }); seen.add(p.id); break; }
}
for (const p of atlas.parts) if (HAND_RE.test(p.name) && !seen.has(p.id)) { picked.push({ p, layer: /^left|of left/i.test(p.name) ? 'handL' : 'handR' }); seen.add(p.id); }

if (STATS) {
  const tally = {};
  for (const { p, layer } of picked) { tally[layer] ??= { n: 0, tri: 0, v: 0 }; tally[layer].n++; tally[layer].tri += p.indexCount / 3; tally[layer].v += p.vertexCount; }
  console.log(tally);
}

// ---------------------------------------------------------------- alignment to the face
const canon = fs.readFileSync(canonPath, 'utf8').split('\n').filter(l => l.startsWith('v ')).map(l => l.split(/\s+/).slice(1, 4).map(Number));
const add = (a, b) => a.map((x, i) => x + b[i]), sub = (a, b) => a.map((x, i) => x - b[i]), mul = (a, s) => a.map(x => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(...a), norm = a => mul(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mid = (a, b) => mul(add(a, b), 0.5);
const C = i => canon[i];

// BodyParts3D → canonical face: least-squares similarity fit (Umeyama) on six landmarks, each with a
// typical soft-tissue offset (cm) from bone/cornea to the skin point MediaPipe tracks.
const byName = n => picked.find(x => x.p.name.toLowerCase() === n.toLowerCase());
const pts = n => { const { pos } = geom(byName(n).p); const a = []; for (let i = 0; i < pos.length; i += 3) a.push(toCm([pos[i], pos[i + 1], pos[i + 2]])); return a; };
const toCm = v => mul(v, 100);
const argmax = (arr, f) => arr.reduce((b, v) => (f(v) > f(b) ? v : b));
const corneaL = argmax(pts('Left cornea'), v => v[2]), corneaR = argmax(pts('Right cornea'), v => v[2]);
const midX = (corneaL[0] + corneaR[0]) / 2;
const nasal = [...pts('Left nasal bone'), ...pts('Right nasal bone')];
const nasion = argmax(nasal, v => v[1]);                                                     // top of the nasal bones
const frontalMid = pts('Frontal bone').filter(v => Math.abs(v[0] - midX) < 0.6 && v[1] > nasion[1] + 0.4 && v[1] < nasion[1] + 3);
const glabella = argmax(frontalMid, v => v[2]);
const incisor = mid(argmax(pts('Left upper central secondary incisor tooth'), v => v[2]), argmax(pts('Right upper central secondary incisor tooth'), v => v[2]));
const menton = argmax(pts('Mandible').filter(v => Math.abs(v[0] - midX) < 1.0), v => -v[1]);
const lid = (a, b) => mid(C(a), C(b));
const PAIRS = [   // [bone point + tissue offset, canonical skin point]
  [add(corneaL, [0, 0, 0.1]), lid(386, 374)], [add(corneaR, [0, 0, 0.1]), lid(159, 145)],
  [add(glabella, [0, 0, 0.55]), C(9)], [add(nasion, [0, 0, 0.65]), C(168)],
  [add(incisor, [0, 0.2, 1.2]), C(0)], [add(menton, [0, -0.7, 0.35]), C(152)],
];
// Umeyama similarity: canon ≈ s·R·bone + t (3×3 SVD via Jacobi on the covariance's normal matrix)
function umeyama(P, Q) {
  const n = P.length, mp = mul(P.reduce(add), 1 / n), mq = mul(Q.reduce(add), 1 / n);
  const S = [[0,0,0],[0,0,0],[0,0,0]]; let varP = 0;
  for (let k = 0; k < n; k++) { const a = sub(P[k], mp), b = sub(Q[k], mq); varP += dot(a, a); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += b[i] * a[j] / n; }
  varP /= n;
  // Polar decomposition R = S (SᵀS)^-1/2 via iterative averaging (robust for well-conditioned S)
  let Rm = S.map(r => r.slice());
  for (let it = 0; it < 60; it++) {
    const inv = m3inv(Rm), invT = [[inv[0][0], inv[1][0], inv[2][0]], [inv[0][1], inv[1][1], inv[2][1]], [inv[0][2], inv[1][2], inv[2][2]]];
    Rm = Rm.map((r, i) => r.map((x, j) => 0.5 * (x + invT[i][j])));
  }
  const RS = m3mul(transpose(Rm), S); const tr = RS[0][0] + RS[1][1] + RS[2][2];
  const s = tr / varP;
  const t = sub(mq, mul(m3v(Rm, mp), s));
  return { R: Rm, s, t };
}
const transpose = m => m[0].map((_, j) => m.map(r => r[j]));
const m3mul = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const m3v = (m, v) => m.map(r => dot(r, v));
function m3inv(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const A = e * i - f * h, B = -(d * i - f * g), Cc = d * h - e * g, det = a * A + b * B + c * Cc;
  return [[A, -(b * i - c * h), b * f - c * e], [B, a * i - c * g, -(a * f - c * d)], [Cc, -(a * h - b * g), a * e - b * d]].map(r => r.map(x => x / det));
}
const FIT = umeyama(PAIRS.map(p => p[0]), PAIRS.map(p => p[1]));
const SCALE = FIT.s;
const toCanon = vcm => add(mul(m3v(FIT.R, vcm), FIT.s), FIT.t);
const names = ['cornea L', 'cornea R', 'glabella', 'nasion', 'upper lip', 'chin'];
PAIRS.forEach(([b, c], k) => console.error(`  fit ${names[k].padEnd(9)} residual ${len(sub(toCanon(b), c)).toFixed(2)} cm`));
const faceWidthCm = len(sub(C(234), C(454)));
// Head frame (identical to the runtime solver): origin mid(234,454), x→454, up = 10−152.
const O = mid(C(234), C(454));
let hx = norm(sub(C(454), C(234)));
let hz = norm(cross(hx, sub(C(10), C(152))));
if (dot(hz, sub(C(1), O)) < 0) { hx = mul(hx, -1); hz = mul(hz, -1); }
const hy = cross(hz, hx);
const toHead = v => { const d = sub(v, O); return [dot(d, hx), dot(d, hy), dot(d, hz)]; };
// Final: BodyParts3D metres → head frame cm
const xf = v => toHead(toCanon(toCm(v)));

console.error(`faceWidthCm=${faceWidthCm.toFixed(2)} fit scale=${SCALE.toFixed(3)}`);

// ---------------------------------------------------------------- tints
const LOBE = [
  [/frontal gyrus|orbital gyrus|precentral|gyrus rectus/i, [1.0, 0.62, 0.69]],
  [/postcentral|parietal|supramarginal|angular|precuneus/i, [1.0, 0.77, 0.54]],
  [/temporal|fusiform|parahippocampal/i, [0.62, 0.82, 1.0]],
  [/occipital|cuneus|lingual/i, [0.76, 0.65, 1.0]],
  [/cerebell/i, [0.96, 0.76, 0.85]],
  [/pons|medulla|midbrain|peduncle|colliculus|brainstem/i, [1.0, 0.84, 0.77]],
  [/ventricle|foramen|aqueduct|choroid/i, [0.45, 0.9, 1.0]],
  [/thalam|caudate|putamen|pallidus|hippocamp|amygdala|capsule|hypothal|mammillary/i, [0.85, 0.95, 0.6]],
];
function tintOf(name, layer) {
  if (layer === 'brain') { for (const [re, c] of LOBE) if (re.test(name)) return c; return [1.0, 0.85, 0.88]; }
  if (layer === 'skull') return /tooth/i.test(name) ? [1, 1, 1] : /cartilage/i.test(name) ? [0.8, 0.9, 0.95] : [0.93, 0.9, 0.81];
  if (layer === 'muscles') return /tongue/i.test(name) ? [0.95, 0.45, 0.5] : [0.89, 0.34, 0.3];
  if (layer === 'eyes') return /iris/i.test(name) ? [0.45, 0.65, 1.0] : /lens|cornea/i.test(name) ? [0.8, 0.95, 1.0] : [0.97, 0.97, 1.0];
  return [0.95, 0.92, 0.85];
}

// ---------------------------------------------------------------- labels (anchor = outermost vertex in a direction)
const LABELS = [
  ['skull', /^frontal bone$/i, 'Frontal bone', [0, 0.45, 1]], ['skull', /^left parietal bone$/i, 'Parietal bone', [1, 0.7, -0.3]],
  ['skull', /^left temporal bone$/i, 'Temporal bone', [1, 0, 0]], ['skull', /^occipital bone$/i, 'Occipital bone', [0, 0.2, -1]],
  ['skull', /^sphenoid bone$/i, 'Sphenoid bone', [1, 0.3, 0.6]], ['skull', /^left zygomatic bone$/i, 'Zygomatic bone', [1, -0.2, 0.6]],
  ['skull', /^left maxilla$/i, 'Maxilla', [0.5, -0.3, 1]], ['skull', /^mandible$/i, 'Mandible', [0.6, -0.8, 0.5]],
  ['skull', /^left nasal bone$/i, 'Nasal bone', [0, 0.2, 1]], ['skull', /^right upper central secondary incisor tooth$/i, 'Teeth', [0, 0, 1]],
  ['skull', /^axis$/i, 'Cervical spine', [1, 0, -0.4]], ['skull', /^hyoid bone$/i, 'Hyoid bone', [0.6, -0.5, 0.6]],
  ['brain', /^left superior frontal gyrus$/i, 'Superior frontal gyrus', [0.4, 0.7, 0.8]], ['brain', /^left middle frontal gyrus$/i, 'Frontal lobe', [1, 0.2, 0.8]],
  ['brain', /^left precentral gyrus$/i, 'Precentral (motor) gyrus', [1, 0.8, 0]], ['brain', /^left postcentral gyrus$/i, 'Postcentral (sensory) gyrus', [1, 0.7, -0.3]],
  ['brain', /^left superior parietal lobule$/i, 'Parietal lobe', [0.6, 0.8, -0.5]], ['brain', /^left middle temporal gyrus$/i, 'Temporal lobe', [1, -0.2, 0]],
  ['brain', /^left occipital lobe$/i, 'Occipital lobe', [0.4, 0.2, -1]], ['brain', /^cerebellum$/i, 'Cerebellum', [0.8, -0.4, -0.6]],
  ['brain', /^pons$/i, 'Pons', [0.5, 0, 1]], ['brain', /^corpus callosum$/i, 'Corpus callosum', [0, 1, 0]],
  ['brain', /^left lateral ventricle$/i, 'Lateral ventricle', [1, 0.3, 0]], ['brain', /^left optic nerve$/i, 'Optic nerve', [0.3, 0, 1]],
  ['muscles', /^left sternocleidomastoid$/i, 'Sternocleidomastoid', [1, 0, 0.2]], ['muscles', /^left platysma$/i, 'Platysma', [1, -0.4, 0.5]],
  ['muscles', /^left digastric$/i, 'Digastric', [0.5, -1, 0.4]], ['muscles', /^tongue$/i, 'Tongue', [0.4, 0.4, 1]],
  ['muscles', /^left lateral rectus$/i, 'Lateral rectus (eye)', [1, 0, -0.2]], ['muscles', /^left semispinalis capitis$/i, 'Semispinalis capitis', [0.6, 0, -1]],
  ['eyes', /^left sclera$/i, 'Eyeball', [0.7, 0, 1]],
];

// ---------------------------------------------------------------- encode
const blocks = []; let offset = 0;
const pushBlock = (u8) => { const pad = (4 - (u8.byteLength % 4)) % 4; blocks.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength), Buffer.alloc(pad)); const o = offset; offset += u8.byteLength + pad; return o; };
const RATIO = { skull: 0.4, brain: 0.32, muscles: 0.5, eyes: 0.5, handL: 1, handR: 1 };
const parts = [], labels = [], hands = { L: {}, R: {} };
let totTri = 0;
const headMesh = {};

for (const { p, layer } of picked) {
  let { pos, idx } = geom(p);
  const isHand = layer.startsWith('hand');
  // transform to target space: head parts → head frame cm; hand bones → cm (BodyParts3D axes, Y-up)
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    const v = isHand ? toCm([pos[i], pos[i + 1], pos[i + 2]]) : xf([pos[i], pos[i + 1], pos[i + 2]]);
    out[i] = v[0]; out[i + 1] = v[1]; out[i + 2] = v[2];
  }
  pos = out;
  if (!isHand) headMesh[p.name.toLowerCase()] = { pos, idx };   // full-resolution copy for approximate muscles
  // simplify
  const ratio = RATIO[layer];
  if (ratio < 1 && idx.length > 300) {
    const target = Math.max(120, Math.floor(idx.length * ratio / 3) * 3);
    const [s] = MS.simplify(idx, pos, 3, target, 0.004, ['Prune']);
    if (s.length >= 36) idx = s;
  }
  // compact vertices
  const remap = new Int32Array(pos.length / 3).fill(-1); let nv = 0;
  const nidx = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) { let r = remap[idx[i]]; if (r < 0) r = remap[idx[i]] = nv++; nidx[i] = r; }
  const cpos = new Float32Array(nv * 3);
  for (let i = 0; i < remap.length; i++) if (remap[i] >= 0) cpos.set(pos.subarray(i * 3, i * 3 + 3), remap[i] * 3);
  // quantize positions to uint16 within the part's bounds
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < cpos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], cpos[i + k]); mx[k] = Math.max(mx[k], cpos[i + k]); }
  const q = new Uint16Array(cpos.length);
  for (let i = 0; i < cpos.length; i += 3) for (let k = 0; k < 3; k++) q[i + k] = Math.round((cpos[i + k] - mn[k]) / ((mx[k] - mn[k]) || 1) * 65535);
  const wide = nv > 65535;
  const ib = wide ? nidx : Uint16Array.from(nidx);
  const po = pushBlock(new Uint8Array(q.buffer)), io = pushBlock(new Uint8Array(ib.buffer));
  const r4 = x => Math.round(x * 1e4) / 1e4;
  parts.push({ n: p.name, l: layer, c: tintOf(p.name, layer), v: nv, i: nidx.length, w: wide ? 4 : 2, po, io, b: [...mn, ...mx].map(r4) });
  totTri += nidx.length / 3;

  // labels for head parts
  for (const [ll, re, text, dir] of LABELS) {
    if (ll !== layer || !re.test(p.name) || labels.some(l => l.t === text)) continue;   // one label per name
    const d = norm(dir); let best = -Infinity, bv = null;
    for (let i = 0; i < cpos.length; i += 3) { const s = dot([cpos[i], cpos[i + 1], cpos[i + 2]], d); if (s > best) { best = s; bv = [cpos[i], cpos[i + 1], cpos[i + 2]]; } }
    labels.push({ t: text, l: layer === 'eyes' ? 'muscles' : layer, p: bv.map(x => Math.round(x * 100) / 100), n: d.map(x => Math.round(x * 1000) / 1000) });
  }
  if (isHand) hands[layer === 'handL' ? 'L' : 'R'][p.name.replace(/^(left|right) /i, '').replace(/ of (left|right) /i, ' of ').toLowerCase()] = { pos: cpos, part: parts.length - 1 };
}

// ---------------------------------------------------------------- approximate face muscles
// BodyParts3D has no facial-expression or chewing muscles. These are grown from the real bone
// surfaces (offset shells) or placed from real landmarks, and are flagged as approximate.
function vnormals(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]], e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const f = cross(e1, e2); for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}
function shell(partNames, keep, offset) {   // triangles whose 3 vertices pass keep(v, n), pushed out along normals
  const P = [], I = [];
  for (const nm of partNames) {
    const m = headMesh[nm.toLowerCase()]; if (!m) { console.error('missing', nm); continue; }
    const n = vnormals(m.pos, m.idx), map = new Map();
    const ok = i => keep([m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]], [n[i * 3], n[i * 3 + 1], n[i * 3 + 2]]);
    for (let t = 0; t < m.idx.length; t += 3) {
      const tri = [m.idx[t], m.idx[t + 1], m.idx[t + 2]]; if (!tri.every(ok)) continue;
      for (const i of tri) {
        if (!map.has(i)) { map.set(i, P.length / 3); P.push(m.pos[i * 3] + n[i * 3] * offset, m.pos[i * 3 + 1] + n[i * 3 + 1] * offset, m.pos[i * 3 + 2] + n[i * 3 + 2] * offset); }
        I.push(map.get(i));
      }
    }
  }
  return { pos: new Float32Array(P), idx: new Uint32Array(I) };
}
function torus(c, R0, r, sy, sz, nu = 48, nv = 10) {
  const P = [], I = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const u = i / nu * 2 * Math.PI, v = j / nv * 2 * Math.PI, rr = R0 + r * Math.cos(v);
    P.push(c[0] + rr * Math.cos(u), c[1] + rr * Math.sin(u) * sy, c[2] + r * Math.sin(v) * sz);
  }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; I.push(a, b, a + 1, a + 1, b, b + 1); }
  return { pos: new Float32Array(P), idx: new Uint32Array(I) };
}
function sausage(a, b, r, nu = 16, nv = 14) {   // closed tube a→b with rounded, tapered ends
  const d = sub(b, a), L = len(d), e1 = norm(d), t0 = Math.abs(e1[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e2 = norm(cross(e1, t0)), e3 = cross(e1, e2), P = [], I = [];
  for (let j = 0; j <= nv; j++) {
    const t = j / nv, rad = r * Math.pow(Math.sin(Math.PI * t), 0.6), c = add(a, mul(d, t));
    for (let i = 0; i <= nu; i++) { const u = i / nu * 2 * Math.PI; P.push(...add(c, add(mul(e2, Math.cos(u) * rad), mul(e3, Math.sin(u) * rad)))); }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const k = j * (nu + 1) + i; I.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1); }
  return { pos: new Float32Array(P), idx: new Uint32Array(I) };
}
function ellipsoid(c, r, nu = 20, nv = 14) {
  const P = [], I = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const th = j / nv * Math.PI, ph = i / nu * 2 * Math.PI;
    P.push(c[0] + r[0] * Math.sin(th) * Math.cos(ph), c[1] + r[1] * Math.cos(th), c[2] + r[2] * Math.sin(th) * Math.sin(ph));
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const k = j * (nu + 1) + i; I.push(k, k + nu + 1, k + 1, k + 1, k + nu + 1, k + nu + 2); }
  return { pos: new Float32Array(P), idx: new Uint32Array(I) };
}
const cen = nm => { const m = headMesh[nm.toLowerCase()]; let s0 = [0, 0, 0]; for (let i = 0; i < m.pos.length; i += 3) s0 = add(s0, [m.pos[i], m.pos[i + 1], m.pos[i + 2]]); return mul(s0, 3 / m.pos.length); };
const vmax = (nm, f) => { const m = headMesh[nm.toLowerCase()]; let best = -Infinity, bv; for (let i = 0; i < m.pos.length; i += 3) { const v = [m.pos[i], m.pos[i + 1], m.pos[i + 2]], s1 = f(v); if (s1 > best) { best = s1; bv = v; } } return bv; };
const eyeC = { Left: cen('Left sclera'), Right: cen('Right sclera') };
const incis = mid(vmax('Left upper central secondary incisor tooth', v => v[2]), vmax('Right upper central secondary incisor tooth', v => v[2]));
const browY = Math.max(eyeC.Left[1], eyeC.Right[1]) + 1.6;
const approx = [];
approx.push(['Frontalis', shell(['Frontal bone'], (v, n) => n[2] + 0.4 * n[1] > 0.3 && v[1] > browY && v[1] < 11.8 && Math.abs(v[0]) < 5.4 && v[2] > 1.5, 0.3), [0, 0.3, 1]]);
for (const [sd, sg] of [['Left', 1], ['Right', -1]]) {
  approx.push([`Temporalis`, shell([`${sd} parietal bone`, `${sd} temporal bone`, 'Frontal bone', 'Sphenoid bone'],
    (v, n) => v[0] * sg > 0 && n[0] * sg > 0.55 && v[1] > -0.2 && v[1] < 8.0 - 0.12 * Math.abs(v[2] + 1.5) && v[2] > -7 && v[2] < 3.6, 0.5), [sg, 0.4, 0]]);
  approx.push([`Masseter`, shell(['Mandible'], (v, n) => v[0] * sg > 0 && n[0] * sg > 0.45 && v[1] < -1.0 && v[1] > -8.0 && v[2] > -1.9 && v[2] < 3.4, 0.6), [sg, -0.3, 0.3]]);
  const ez = eyeC[sd];
  approx.push([`Orbicularis oculi`, torus(add(ez, [0, 0.05, 1.3]), 1.8, 0.22, 0.82, 0.35), [sg, 0, 0.6]]);
  const zyg = vmax(`${sd} zygomatic bone`, v => v[0] * sg * 0.55 + v[2] * 0.85 - v[1] * 0.2);
  const corner = add(incis, [2.3 * sg, -0.9, -0.2]);
  approx.push([`Zygomaticus major`, sausage(add(zyg, [0.3 * sg, -0.3, 0.3]), corner, 0.42), [sg * 0.6, 0, 1]]);
  const molar = cen(`${sd} upper first secondary molar tooth`);
  approx.push([`Buccinator`, ellipsoid(add(molar, [0.75 * sg, -0.7, 0.2]), [0.35, 1.15, 1.45]), [sg, 0, 0.3]]);
}
approx.push(['Orbicularis oris', torus(add(incis, [0, -0.85, 1.0]), 1.6, 0.3, 0.55, 0.5), [0.3, -0.3, 1]]);
const labelled = new Set();
for (const [name, g, dir] of approx) {
  if (!g.idx.length) { console.error('empty approx', name); continue; }
  if (g.idx.length > 3000 && name !== 'Frontalis') {   // shells come from full-res bone: simplify, then compact
    const [si] = MS.simplify(g.idx, g.pos, 3, Math.floor(g.idx.length * 0.35 / 3) * 3, 0.004, []);
    const remap = new Int32Array(g.pos.length / 3).fill(-1); let nv2 = 0; const ni = new Uint32Array(si.length);
    for (let i = 0; i < si.length; i++) { let r = remap[si[i]]; if (r < 0) r = remap[si[i]] = nv2++; ni[i] = r; }
    const np = new Float32Array(nv2 * 3); for (let i = 0; i < remap.length; i++) if (remap[i] >= 0) np.set(g.pos.subarray(i * 3, i * 3 + 3), remap[i] * 3);
    g.pos = np; g.idx = ni;
  }
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], g.pos[i + k]); mx[k] = Math.max(mx[k], g.pos[i + k]); }
  const q = new Uint16Array(g.pos.length);
  for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) q[i + k] = Math.round((g.pos[i + k] - mn[k]) / ((mx[k] - mn[k]) || 1) * 65535);
  const nv = g.pos.length / 3, wide = nv > 65535, ib = wide ? g.idx : Uint16Array.from(g.idx);
  const po = pushBlock(new Uint8Array(q.buffer)), io = pushBlock(new Uint8Array(ib.buffer));
  parts.push({ n: name + ' (approx.)', l: 'muscles', a: 1, c: [0.89, 0.34, 0.3], v: nv, i: g.idx.length, w: wide ? 4 : 2, po, io, b: [...mn, ...mx].map(x => Math.round(x * 1e4) / 1e4) });
  totTri += g.idx.length / 3;
  // label the subject's left side once (+x), plus single midline muscles
  if (!labelled.has(name) && (dir[0] >= 0)) {
    labelled.add(name); const d = norm(dir); let best = -Infinity, bv;
    for (let i = 0; i < g.pos.length; i += 3) { const v = [g.pos[i], g.pos[i + 1], g.pos[i + 2]], s1 = dot(v, d); if (s1 > best) { best = s1; bv = v; } }
    labels.push({ t: name, l: 'muscles', a: 1, p: bv.map(x => Math.round(x * 100) / 100), n: d.map(x => Math.round(x * 1000) / 1000) });
  }
}

// ---------------------------------------------------------------- hand rest skeleton (21 MediaPipe joints)
function boneEnds(pos) {   // principal axis by power iteration; ends = mean of the 8% extreme vertices
  const n = pos.length / 3; let c = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 3) c = add(c, [pos[i], pos[i + 1], pos[i + 2]]); c = mul(c, 1 / n);
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < pos.length; i += 3) { const d = sub([pos[i], pos[i + 1], pos[i + 2]], c); for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) M[a][b] += d[a] * d[b]; }
  let ax = [0.3, 1, 0.2]; for (let k = 0; k < 50; k++) ax = norm([dot(M[0], ax), dot(M[1], ax), dot(M[2], ax)]);
  const pr = []; for (let i = 0; i < pos.length; i += 3) pr.push([dot(sub([pos[i], pos[i + 1], pos[i + 2]], c), ax), i]);
  pr.sort((a, b) => a[0] - b[0]); const k = Math.max(2, Math.floor(pr.length * 0.08));
  const avg = arr => mul(arr.reduce((s, [, i]) => add(s, [pos[i], pos[i + 1], pos[i + 2]]), [0, 0, 0]), 1 / arr.length);
  return [avg(pr.slice(0, k)), avg(pr.slice(-k)), c];
}
const FINGER = ['thumb', 'index finger', 'middle finger', 'ring finger', 'little finger'];
const MC = ['first', 'second', 'third', 'fourth', 'fifth'];
for (const side of ['L', 'R']) {
  const H = hands[side], get = n => { if (!H[n]) throw new Error(`missing ${side} ${n}`); return H[n]; };
  const cen = n => boneEnds(get(n).pos)[2];
  const wrist = mul(add(add(cen('scaphoid'), cen('lunate')), cen('triquetral')), 1 / 3);
  const ends = n => { const [a, b] = boneEnds(get(n).pos); return len(sub(a, wrist)) < len(sub(b, wrist)) ? [a, b] : [b, a]; };  // [proximal, distal]
  const J = Array(21);
  J[0] = wrist;
  const bones = [];   // [partIndex, jointA, jointB]
  FINGER.forEach((f, fi) => {
    const mc = ends(`${MC[fi]} metacarpal bone`), pp = ends(`proximal phalanx of ${f}`), dp = ends(`distal phalanx of ${f}`);
    if (fi === 0) {
      J[1] = mc[0]; J[2] = mid(mc[1], pp[0]); J[3] = mid(pp[1], dp[0]);
      J[4] = add(dp[1], mul(norm(sub(dp[1], dp[0])), 0.35));
      bones.push([get(`${MC[0]} metacarpal bone`).part, 1, 2], [get(`proximal phalanx of ${f}`).part, 2, 3], [get(`distal phalanx of ${f}`).part, 3, 4]);
    } else {
      const mp = ends(`middle phalanx of ${f}`), b = 1 + fi * 4;
      J[b] = mid(mc[1], pp[0]); J[b + 1] = mid(pp[1], mp[0]); J[b + 2] = mid(mp[1], dp[0]);
      J[b + 3] = add(dp[1], mul(norm(sub(dp[1], dp[0])), 0.3));
      bones.push([get(`${MC[fi]} metacarpal bone`).part, 0, b], [get(`proximal phalanx of ${f}`).part, b, b + 1],
                 [get(`middle phalanx of ${f}`).part, b + 1, b + 2], [get(`distal phalanx of ${f}`).part, b + 2, b + 3]);
    }
  });
  for (const n of ['scaphoid', 'lunate', 'triquetral', 'pisiform', 'trapezium', 'trapezoid', 'capitate', 'hamate', 'radius', 'ulna']) bones.push([get(n).part, 0, 9]);
  hands[side] = { rest: J.map(v => v.map(x => Math.round(x * 1000) / 1000)), bones };
}

const data = Buffer.concat(blocks).toString('base64');
const pack = {
  version: 1,
  source: 'BodyParts3D 4.0, © The Database Center for Life Science, CC BY 4.0 — via @dagno/anatomy-model 0.1.2 (Human Atlas preparation)',
  changes: 'Head and hand parts selected; head aligned to the MediaPipe canonical face and converted to cm; meshes simplified (meshoptimizer) and quantized.',
  faceWidthCm: Math.round(faceWidthCm * 100) / 100, anatomyScale: Math.round(SCALE * 1000) / 1000,
  parts, labels, hands, data,
};
fs.writeFileSync(outPath, `/* X-Ray Mirror anatomy pack. ${pack.source}. License: https://creativecommons.org/licenses/by/4.0/ */\nwindow.XRAY_PACK=${JSON.stringify(pack)};\n`);
console.error(`parts=${parts.length} triangles=${totTri} labels=${labels.length} bytes=${fs.statSync(outPath).size}`);
