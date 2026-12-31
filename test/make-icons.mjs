// İkonları üretir: koyu gri yuvarlak kare, üstte soluk (orijinal), altta mavi (çeviri) satırlar.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc32(b), b.length + 4); return o; };
const rr = (x, y, x0, y0, x1, y1, r) => { const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
const color = (x, y) => {
  if (!rr(x, y, 0, 0, 1, 1, .22)) return [0, 0, 0, 0];
  if (rr(x, y, .2, .24, .8, .34, .05) || rr(x, y, .2, .4, .6, .5, .05)) return [138, 144, 156, 255];
  if (rr(x, y, .2, .62, .8, .76, .07)) return [90, 169, 255, 255];
  return [31, 34, 41, 255];
};
for (const n of [16, 48, 128]) {
  const raw = Buffer.alloc(n * (n * 4 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const s = [0, 0, 0, 0];
    for (let i = 0; i < 16; i++) { const c = color((x + (i % 4 + .5) / 4) / n, (y + ((i >> 2) + .5) / 4) / n); s[3] += c[3]; for (let k = 0; k < 3; k++) s[k] += c[k] * c[3] / 255; }
    const a = s[3] / 255, o = y * (n * 4 + 1) + 1 + x * 4;
    for (let k = 0; k < 3; k++) raw[o + k] = a ? s[k] / a : 0;
    raw[o + 3] = s[3] / 16;
  }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(n, 0); ih.writeUInt32BE(n, 4); ih[8] = 8; ih[9] = 6;
  writeFileSync(new URL(`../eklenti/icons/${n}.png`, import.meta.url), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
