// Compila la suite con esbuild e la esegue in Chrome headless contro IndexedDB reale.
// Uso: node scripts/run-browser-tests.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function load(name) {
  for (const base of [root, '/opt/npm-tools/node_modules']) {
    try {
      return require(require.resolve(name, { paths: [base] }));
    } catch {
      /* prova la prossima */
    }
  }
  throw new Error(`Modulo ${name} non trovato`);
}

const esbuild = load('esbuild');
const { chromium } = load('playwright');

const built = await esbuild.build({
  entryPoints: [resolve(root, 'tests/browser/storage.suite.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'Suite',
  target: 'es2022',
});
const script = built.outputFiles[0].text;
const html = `<!doctype html><meta charset="utf-8"><script>${script.replace(/<\/script>/g, '<\\/script>')}</script>`;

const server = createServer((_, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const { port } = server.address();

const browser = await chromium.launch();
let exitCode = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror:', e.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  const result = await page.evaluate(() => globalThis.Suite.runAll());
  console.log(`Chrome ${browser.version()} — superati ${result.passed}, falliti ${result.failed.length}`);
  for (const f of result.failed) console.log(`  FALLITO: ${f.name}\n    ${f.error}`);
  if (result.failed.length > 0) exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
process.exit(exitCode);
