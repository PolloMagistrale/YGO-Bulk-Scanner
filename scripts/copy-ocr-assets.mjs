// Copia in public/ocr i file che servono all'OCR locale (worker, core WebAssembly, dati inglese),
// così l'app non scarica nulla da CDN esterne. Eseguito automaticamente da `npm install`.
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'ocr');

function pkgDir(name, from = root) {
  try {
    return dirname(createRequire(join(from, 'package.json')).resolve(`${name}/package.json`));
  } catch {
    return null;
  }
}

const problems = [];
const copied = [];
function copy(src, name) {
  mkdirSync(out, { recursive: true });
  copyFileSync(src, join(out, name));
  copied.push(name);
}

const tess = pkgDir('tesseract.js');
if (!tess) {
  problems.push('pacchetto tesseract.js non installato');
} else {
  const worker = join(tess, 'dist', 'worker.min.js');
  if (existsSync(worker)) copy(worker, 'worker.min.js');
  else problems.push(`worker non trovato in ${worker}`);

  const core = pkgDir('tesseract.js-core', tess) ?? pkgDir('tesseract.js-core');
  if (!core) problems.push('pacchetto tesseract.js-core non trovato');
  else {
    const files = readdirSync(core).filter((f) => /^tesseract-core.*\.(wasm\.js|wasm)$/.test(f));
    if (files.length === 0) problems.push(`nessun file tesseract-core* in ${core}`);
    for (const f of files) copy(join(core, f), f);
  }
}

const eng = pkgDir('@tesseract.js-data/eng');
if (!eng) {
  problems.push('pacchetto @tesseract.js-data/eng non installato');
} else {
  const candidates = ['4.0.0_best_int', '4.0.0'].map((d) => join(eng, d, 'eng.traineddata.gz'));
  const found = candidates.find(existsSync);
  if (found) copy(found, 'eng.traineddata.gz');
  else problems.push(`eng.traineddata.gz non trovato in ${eng}`);
}

if (problems.length === 0) {
  console.log(`OCR locale pronto: ${copied.length} file copiati in public/ocr`);
} else {
  // Non fa fallire l'installazione: l'app parte lo stesso e dichiara «OCR non disponibile».
  console.warn('\n[OCR] ATTENZIONE: asset OCR incompleti, la lettura automatica non funzionerà:');
  for (const p of problems) console.warn(`  - ${p}`);
  console.warn('  Puoi comunque usare l\'inserimento manuale. Riesegui: npm run postinstall\n');
}
