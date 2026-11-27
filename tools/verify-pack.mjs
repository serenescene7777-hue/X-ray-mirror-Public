// Decode the pack exactly as the app will, dump sample points for plotting, and sanity-check buffers.
import fs from 'node:fs';
const src = fs.readFileSync(process.argv[2], 'utf8'); const window = {}; eval(src);
const P = window.XRAY_PACK, buf = Buffer.from(P.data, 'base64'); const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const out = [];
for (const p of P.parts) {
  const q = new Uint16Array(ab, p.po, p.v * 3), idx = p.w === 4 ? new Uint32Array(ab, p.io, p.i) : new Uint16Array(ab, p.io, p.i);
  let maxI = 0; for (const i of idx) maxI = Math.max(maxI, i); if (maxI >= p.v) throw new Error('bad index in ' + p.n);
  if (p.l.startsWith('hand')) continue;
  const step = Math.max(1, Math.floor(p.v / 400));
  for (let i = 0; i < p.v; i += step) { const v = [0, 1, 2].map(k => p.b[k] + q[i * 3 + k] / 65535 * (p.b[k + 3] - p.b[k])); out.push([p.l, ...v.map(x => x.toFixed(2))].join(',')); }
}
fs.writeFileSync('/tmp/pts.csv', out.join('\n'));
console.log('ok parts', P.parts.length, 'labels', P.labels.length, 'hands', Object.keys(P.hands), 'rest R wrist', P.hands.R.rest[0], 'bones', P.hands.R.bones.length);
