// Yayın dosyalarını üretir: surum.json (Güncelle düğmesi okur), paylas/Satiralti.zip, paylas/Satiralti-firefox.zip
//   node test/paketle.mjs "Bu sürümde ne değişti"
//   node test/paketle.mjs --imzali dosya.xpi     Mozilla'nın imzaladığı paketi firefox.json'a işler
import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), ext = join(root, 'eklenti');
export const DEPO = 'https://github.com/recepyagmur/satiralti';
export const KIMLIK = 'satiralti@recepyagmur.github.io';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
export const files = () => readdirSync(ext, { recursive: true, withFileTypes: true }).filter((d) => d.isFile())
  .map((d) => join(d.parentPath, d.name).slice(ext.length + 1).replaceAll('\\', '/')).sort();

// Firefox hizmet betiği yerine olay sayfası, ayrıca sabit kimlik ve veri bildirimi ister.
export function firefoxManifest(m) {
  const { minimum_chrome_version: _, ...rest } = m;
  return {
    ...rest,
    background: { scripts: [m.background.service_worker], type: 'module' },
    browser_specific_settings: {
      gecko: {
        id: KIMLIK,
        strict_min_version: '140.0',
        update_url: 'https://raw.githubusercontent.com/recepyagmur/satiralti/main/firefox.json',
        // Sayfadaki yazı ve kullanıcının kendi API anahtarı, seçtiği çeviri servisine gider.
        data_collection_permissions: { required: ['websiteContent', 'authenticationInfo'] },
      },
    },
  };
}
export const firefoxFiles = () => files().map((f) => [f, f === 'manifest.json' ? Buffer.from(JSON.stringify(firefoxManifest(manifest), null, 2)) : readFileSync(join(ext, f))]);

function zip(entries) {
  const body = [], dir = [];
  let at = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name), z = deflateRawSync(data, { level: 9 }), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(8, 4); h.writeUInt16LE(0x21, 8); // UTF-8 ad, sıkıştırma, 1.1.1980
    h.writeUInt32LE(crc32(data), 10); h.writeUInt32LE(z.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const end = Buffer.alloc(14); end.writeUInt32LE(at, 10);
    body.push(Buffer.from('PK\x03\x04', 'latin1'), h, n, z);
    dir.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), h, end.subarray(0, 14), n);
    at += 30 + n.length + z.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(18);
  e.writeUInt16LE(entries.length, 4); e.writeUInt16LE(entries.length, 6); e.writeUInt32LE(d.length, 8); e.writeUInt32LE(at, 12);
  return Buffer.concat([...body, d, Buffer.from('PK\x05\x06', 'latin1'), e]);
}
const json = (name, o) => writeFileSync(join(root, name), JSON.stringify(o, null, 2) + '\n');

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [arg, xpi] = process.argv.slice(2), v = manifest.version;
  if (arg === '--imzali') {
    const data = readFileSync(xpi);
    if (!data.includes('META-INF/mozilla.rsa')) throw new Error('Bu dosya Mozilla tarafından imzalanmamış.');
    json('firefox.json', { addons: { [KIMLIK]: { updates: [{ version: v, update_link: `${DEPO}/releases/download/v${v}/satiralti-${v}.xpi`, update_hash: `sha256:${sha(data)}` }] } } });
    console.log(`firefox.json yazıldı. Dosyayı v${v} sayfasına satiralti-${v}.xpi adıyla yükle, sonra firefox.json'ı gönder.`);
  } else {
    const eski = existsSync(join(root, 'surum.json')) ? JSON.parse(readFileSync(join(root, 'surum.json'), 'utf8')) : {};
    json('surum.json', { surum: v, notlar: arg ?? (eski.surum === v ? eski.notlar : ''), dosyalar: Object.fromEntries(files().map((f) => [f, sha(readFileSync(join(ext, f)))])) });
    if (!existsSync(join(root, 'firefox.json'))) json('firefox.json', { addons: { [KIMLIK]: { updates: [] } } });
    const out = join(root, 'paylas', 'Satiralti');
    mkdirSync(out, { recursive: true });
    rmSync(join(out, 'eklenti'), { recursive: true, force: true });
    cpSync(ext, join(out, 'eklenti'), { recursive: true });
    writeFileSync(join(root, 'paylas', 'Satiralti.zip'), zip([['Satiralti/KURULUM.txt', readFileSync(join(out, 'KURULUM.txt'))], ...files().map((f) => [`Satiralti/eklenti/${f}`, readFileSync(join(ext, f))])]));
    writeFileSync(join(root, 'paylas', 'Satiralti-firefox.zip'), zip(firefoxFiles()));
    console.log(`${v}: surum.json ve iki zip hazır (${files().length} dosya).`);
  }
}
