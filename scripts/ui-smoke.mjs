// Test end-to-end dell'interfaccia in Chrome reale, con fotocamera finta.
// Uso: node scripts/ui-smoke.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const NODE_PATHS = [join(root, 'node_modules'), '/opt/npm-tools/node_modules'];
function load(name) {
  for (const base of [root, '/opt/npm-tools/node_modules']) {
    try { return require(require.resolve(name, { paths: [base] })); } catch { /* prossimo */ }
  }
  throw new Error(`Modulo ${name} non trovato`);
}
const esbuild = load('esbuild');
const { chromium } = load('playwright');

// ---- build dell'app
const built = await esbuild.build({
  entryPoints: [join(root, 'src/main.tsx')],
  bundle: true, write: false, outdir: 'out', format: 'esm', target: 'es2022', jsx: 'automatic',
  plugins: [{ name: 'stub-fontsource', setup(b) {
    // I font si installano con npm sul PC dell'utente; qui servono solo gli stili, non i file dei font.
    b.onResolve({ filter: /^@fontsource\// }, (a) => ({ path: a.path, namespace: 'stub-font' }));
    b.onLoad({ filter: /.*/, namespace: 'stub-font' }, () => ({ contents: '', loader: 'css' }));
    // OCR finto: tesseract.js vero non è installato qui. Con window.__noOcr risponde come se mancasse;
    // altrimenti restituisce le parole impostate in window.__fakeOcr = { code, name }.
    b.onResolve({ filter: /^tesseract\.js$/ }, (a) => ({ path: a.path, namespace: 'stub-ocr' }));
    b.onLoad({ filter: /.*/, namespace: 'stub-ocr' }, () => ({ loader: 'js', contents: `
      export const createWorker = async () => {
        if (globalThis.__noOcr) throw new Error('OCR di prova non installato');
        let params = {};
        return {
          setParameters: async (p) => { params = { ...params, ...p }; },
          recognize: async () => {
            const f = globalThis.__fakeOcr || { code: '', name: '' };
            const isCode = params.tessedit_char_whitelist && params.tessedit_char_whitelist !== '';
            const text = isCode ? f.code : params.tessedit_pageseg_mode === '6' ? f.name : (f.code + ' ' + f.name).trim();
            const words = text ? text.split(' ').map((t, i) => ({ text: t, confidence: 96, bbox: { x0: i * 50, y0: 0, x1: i * 50 + 40, y1: 20 } })) : [];
            return { data: { text, words } };
          },
          terminate: async () => {},
        };
      };
      export default { createWorker };` }));
  } }],
  nodePaths: NODE_PATHS, loader: { '.css': 'css' }, define: { 'import.meta.env.BASE_URL': '"./"', 'process.env.NODE_ENV': '"development"' },
  logLevel: 'error',
});
const files = new Map(built.outputFiles.map((f) => [`/${f.path.split('/').pop()}`, f.text]));
const jsName = [...files.keys()].find((k) => k.endsWith('.js'));
const cssName = [...files.keys()].find((k) => k.endsWith('.css'));
const html = `<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${cssName}"><div id="root"></div><script type="module" src="${jsName}"></script>`;
const server = createServer((req, res) => {
  const url = req.url?.split('?')[0] ?? '/';
  if (url === '/') { res.setHeader('content-type', 'text/html'); return res.end(html); }
  if (url.startsWith('/vendor/')) { try { const b = readFileSync(join(root, 'public', url)); res.setHeader('content-type', 'text/javascript'); return res.end(b); } catch { res.statusCode = 404; return res.end('no'); } }
  const body = files.get(url);
  if (!body) { res.statusCode = 404; return res.end('no'); }
  res.setHeader('content-type', url.endsWith('.css') ? 'text/css' : 'text/javascript');
  res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

// ---- file di prova nel formato di cardinfo.php (carte INVENTATE)
const dir = mkdtempSync(join(tmpdir(), 'ygo-smoke-'));
const catalogPath = join(dir, 'cardinfo.json');
writeFileSync(catalogPath, JSON.stringify({ data: [
  { id: 1, name: 'Test Dragon', card_images: [{ id: 1 }, { id: 2 }], card_sets: [
    { set_name: 'Test Set', set_code: 'TST-EN001', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)' },
    { set_name: 'Test Set', set_code: 'TST-EN001', set_rarity: 'Secret Rare', set_rarity_code: '(ScR)' } ] },
  { id: 2, name: 'Test Mage', card_images: [{ id: 3 }], card_sets: [
    { set_name: 'Test Set', set_code: 'TST-EN002', set_rarity: 'Common', set_rarity_code: '(C)' } ] },
  { id: 3, name: 'Test Phantom', card_images: [{ id: 4 }], card_sets: [{ set_name: 'Visual Set', set_code: 'VIS-EN001', set_rarity: 'Ghost Rare', set_rarity_code: '(GR)' }] },
  { id: 4, name: 'Test Knight of the Long Name Inc.', card_images: [{ id: 5 }], card_sets: [{ set_name: 'Visual Set', set_code: 'VIS-EN002', set_rarity: 'Super Rare', set_rarity_code: '(SR)' }] },
  { id: 5, name: 'Test Sage', card_images: [{ id: 6 }], card_sets: [{ set_name: 'Visual Set', set_code: 'VIS-EN003', set_rarity: 'Gold Rare', set_rarity_code: '(GUR)' }] },
  { id: 6, name: 'Test Rogue', card_images: [{ id: 7 }], card_sets: [{ set_name: 'Visual Set', set_code: 'VIS-EN004', set_rarity: 'Rare', set_rarity_code: '(R)' }] },
] }));
const badBackupPath = join(dir, 'bad.json');
writeFileSync(badBackupPath, JSON.stringify({ format: 'ygo-web-scanner-backup', version: 1, data: { inventory: [{ id: 'x', quantity: 0, condition: 'ZZ', locationId: 'nope' }], locations: [], history: [], pending: [] } }));

// ---- video finto: 30 fotogrammi vuoti, poi 40 con una "carta" chiara e ferma, in loop
const W = 320, H = 240, FRAMES_EMPTY = 30, FRAMES_CARD = 40;
const y4m = [Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`)];
const frame = (card) => {
  const y = Buffer.alloc(W * H, 70);
  if (card) for (let r = 20; r < H - 20; r++) for (let c = 80; c < W - 80; c++) y[r * W + c] = (c + r) % 40 < 20 ? 220 : 180;
  return Buffer.concat([Buffer.from('FRAME\n'), y, Buffer.alloc((W * H) / 2, 128)]);
};
for (let i = 0; i < FRAMES_EMPTY; i++) y4m.push(frame(false));
for (let i = 0; i < FRAMES_CARD; i++) y4m.push(frame(true));
const videoPath = join(dir, 'fake.y4m');
writeFileSync(videoPath, Buffer.concat(y4m));

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'OK    ' : 'FALLITO'} ${name}${extra ? ' — ' + extra : ''}`); };

const browser = await chromium.launch({
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${videoPath}`],
});
const context = await browser.newContext({ viewport: { width: 412, height: 915 }, acceptDownloads: true, permissions: ['camera'] });
await context.addInitScript(() => { window.__noOcr = true; });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const tab = (name) => page.locator('nav.dock button', { hasText: name }).click();
const toastText = () => page.locator('.toast').first().innerText().catch(() => '');

try {
  await page.goto(base);
  await page.getByRole('heading', { name: 'YGO Bulk Scanner' }).waitFor();
  check('l\'app si avvia e apre IndexedDB', true);
  check('senza catalogo lo scanner è bloccato', await page.getByRole('button', { name: 'Avvia fotocamera' }).isDisabled());

  // ---- catalogo da file
  await tab('Altro');
  await page.getByRole('button', { name: 'Dati' }).click();
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles(catalogPath);
  await page.getByText('6 carte', { exact: false }).first().waitFor({ timeout: 5000 });
  check('catalogo importato da file', (await page.locator('main').innerText()).includes('6 carte'));

  // ---- inserimento manuale: carta con rarità unica -> aggiunta automatica
  await tab('Scansiona');
  await page.evaluate(() => document.querySelectorAll('details.manual').forEach((d) => { d.open = true; }));
  const code = page.getByLabel('Codice set (es. LOB-IT001)');
  await code.fill('tst-en002');
  await page.getByRole('button', { name: 'Cerca e aggiungi' }).click();
  await page.locator('.toast', { hasText: 'Aggiunta: Test Mage' }).waitFor({ timeout: 5000 });
  check('rarità unica + lingua dal codice: aggiunta senza conferma', true);

  // ---- carta con due rarità: serve scelta, il pulsante resta spento
  await code.fill('TST-EN001');
  await page.getByRole('button', { name: 'Cerca e aggiungi' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  const submit = dlg.getByRole('button', { name: 'Aggiungi', exact: true });
  check('rarità incerta: nulla preimpostato e «Aggiungi» disattivato', await submit.isDisabled());
  await dlg.locator('select').first().selectOption({ label: 'Ultra Rare' });
  check('dopo la scelta «Aggiungi» si attiva', await submit.isEnabled());
  await submit.click();
  await page.locator('.toast', { hasText: 'Aggiunta: Test Dragon' }).waitFor();

  // ---- codice sconosciuto -> Da verificare
  await code.fill('ZZZ-EN999');
  await page.getByRole('button', { name: 'Cerca e aggiungi' }).click();
  await page.locator('.toast', { hasText: 'Da verificare' }).waitFor();
  check('codice sconosciuto: finisce in «Da verificare»', true);
  check('badge sulla scheda Da verificare', (await page.locator('nav.dock .badge').innerText()) === '1');

  // ---- inventario non contiene la carta non identificata
  await tab('Collezione');
  const inv = await page.locator(".items").innerText();
  check('inventario: 2 voci reali, nessuna carta inventata', inv.includes('Test Mage') && inv.includes('Test Dragon') && !inv.includes('ZZZ'));
  await page.getByLabel('Cerca', { exact: true }).fill('mage');
  check('ricerca filtra', (await page.locator('.items li').count()) === 1);
  await page.getByLabel('Cerca', { exact: true }).fill('');

  // ---- risoluzione dal Da verificare
  await tab('Verifica');
  const pend = page.locator('.pending-list > li').first();
  await pend.getByLabel('Codice set corretto').fill('TST-EN002');
  await pend.getByRole('button', { name: 'Identifica' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Conferma e aggiungi' }).click();
  await page.locator('.toast', { hasText: 'Aggiunta: Test Mage' }).waitFor();
  check('verifica manuale: confermata e aggiunta', (await page.locator('.pending-list > li').count()) === 0);

  // ---- Undo
  await page.locator('.toast button', { hasText: 'Annulla' }).click();
  await page.waitForTimeout(300);
  check('Undo ripristina la richiesta in «Da verificare»', (await page.locator('.pending-list > li').count()) === 1);

  // ---- posizioni + spostamento
  await tab('Posizioni');
  await page.getByLabel('Nuova posizione', { exact: false }).fill('Scatola 1');
  await page.getByRole('button', { name: 'Crea posizione' }).click();
  await page.locator('.tree').getByText('Scatola 1').waitFor();
  await page.getByLabel('Nuova posizione', { exact: false }).fill('scatola 1');
  await page.getByRole('button', { name: 'Crea posizione' }).click();
  await page.locator('.toast.error').waitFor();
  check('nome di posizione duplicato rifiutato con messaggio', (await toastText()).includes('Esiste già'));
  await tab('Collezione');
  await page.locator('.items li input[type=checkbox]').first().check();
  await page.getByRole('button', { name: 'Sposta', exact: true }).click();
  await page.getByRole('dialog').locator('select').selectOption({ label: 'Scatola 1' });
  await page.getByRole('dialog').getByRole('button', { name: 'Sposta', exact: true }).click();
  await page.waitForTimeout(300);
  check('spostamento in posizione', (await page.locator('.items').innerText()).includes('Scatola 1'));

  // ---- export + backup
  await tab('Altro');
  await page.getByRole('button', { name: 'Dati' }).click();
  await page.getByRole('button', { name: 'Testo per Cardmarket' }).click();
  const wants = await page.locator('textarea').inputValue();
  check('testo Cardmarket nel formato "Nx Nome (Set)"', /^1x Test (Dragon|Mage) \(Test Set\)$/m.test(wants), JSON.stringify(wants));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV inventario' }).click()]);
  check('CSV scaricato', dl.suggestedFilename().endsWith('.csv'));
  const [bk] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Scarica backup' }).click()]);
  check('backup scaricato', bk.suggestedFilename().startsWith('ygo-backup-'));
  await page.locator('label.button', { hasText: 'Ripristina backup' }).locator('input').setInputFiles(badBackupPath);
  await page.locator('.banner.error').waitFor();
  const msg = await page.locator('.banner.error').innerText();
  check('backup non valido rifiutato senza toccare i dati', msg.includes('non è stato ripristinato nulla') && msg.includes('quantità non valida'));
  await tab('Collezione');
  check('dati intatti dopo il backup rifiutato', (await page.locator('.items li').count()) === 2);

  const camShots = [];
  const snap = async (name) => { const f = join(dir, name); await page.screenshot({ path: f }); camShots.push(f); };
  // ---- fotocamera finta, A: OCR assente -> la carta va in "Da verificare" con la miniatura
  await tab('Scansiona');
  await page.getByRole('button', { name: 'Avvia fotocamera' }).click();
  await page.locator('.scanner:not([hidden])').waitFor({ timeout: 8000 });
  check('fotocamera avviata a schermo intero', true);
  check('a schermo intero la pagina non scorre', await page.evaluate(() => document.documentElement.classList.contains('scanning') && getComputedStyle(document.body).overflow === 'hidden'));
  check('lo scanner copre tutto lo schermo', await page.locator('.scanner').evaluate((el) => { const r = el.getBoundingClientRect(); return r.width >= innerWidth - 1 && r.height >= innerHeight - 1; }));
  await page.locator('.banner', { hasText: 'OCR non disponibile' }).waitFor({ timeout: 8000 });
  check('OCR assente dichiarato apertamente (nessuna finta lettura)', true);
  const before = Number(await page.locator('nav.dock .badge').innerText());
  await page.locator('.hud-count', { hasText: '1 da verificare' }).waitFor({ timeout: 30000 });
  check('acquisizione automatica: carta ferma → Da verificare', true, await page.locator('.hud-count').innerText());
  const status = await page.locator('.camera-status').innerText();
  check('dopo la lettura la carta può restare (modalità pila)', /Letta|Appoggia|Tieni|Lettura/.test(status), status);
  check('torcia non disponibile sulla fotocamera finta: pulsante spento', await page.getByRole('button', { name: 'Torcia' }).isDisabled());
  await page.getByRole('button', { name: 'Opzioni' }).click();
  check('menu a tendina in basso si apre', await page.locator('.drawer[data-open="true"]').isVisible());
  await snap('cam-drawer.png');
  check('menu: spiega che la torcia non c\'è', (await page.locator('.drawer').innerText()).includes('torcia non è disponibile'));
  await page.locator('.drawer .field', { hasText: 'Precisione' }).locator('select').selectOption('max');
  check('precisione salvata sul dispositivo', await page.evaluate(() => JSON.parse(localStorage.getItem('ygo-scan-prefs') || '{}').mode === 'max'));
  await page.locator('.drawer .field', { hasText: 'Precisione' }).locator('select').selectOption('balanced');
  await page.getByRole('button', { name: 'Opzioni' }).click();
  await page.getByRole('button', { name: 'Chiudi fotocamera' }).click();
  check('chiudendo, la fotocamera si ferma', await page.evaluate(() => [...document.querySelectorAll('video')].every((v) => v.srcObject === null)));
  check('chiudendo, la pagina torna a scorrere', await page.evaluate(() => !document.documentElement.classList.contains('scanning')));
  check('il contatore Da verificare è aumentato', Number(await page.locator('nav.dock .badge').innerText()) > before);
  await tab('Verifica');
  check('la scansione ha la foto allegata', (await page.locator('.pending-list img').count()) >= 1);

  // ---- fotocamera finta, B: OCR finto con codice e nome -> aggiunta, copie ripetute, rarità, illeggibile
  await page.evaluate(() => { window.__noOcr = false; window.__fakeOcr = { code: 'VIS-EN002', name: 'Test Knight of the Long Name Inc.' }; });
  await tab('Scansiona');
  await page.getByRole('button', { name: 'Avvia fotocamera' }).click();
  await page.locator('.last-card', { hasText: 'Test Knight of the Long Name Inc.' }).waitFor({ timeout: 30000 });
  check('carta letta e aggiunta da sola (codice + nome concordi)', true, await page.locator('.last-card').innerText());
  await page.locator('.decision', { hasText: 'altra copia' }).waitFor({ timeout: 40000 });
  await snap('cam-dup.png');
  check('la stessa carta rimessa chiede quante copie (+1 +2 +3)', (await page.locator('.decision button').allInnerTexts()).join(' ').includes('+3'));
  await page.locator('.decision button', { hasText: '+2' }).click();
  await page.locator('.last-card', { hasText: '×3' }).waitFor({ timeout: 8000 });
  check('+2 aggiunge due copie (1 + 2 = 3)', true);
  await page.locator('.last-card button', { hasText: '+3' }).click();
  await page.locator('.last-card', { hasText: '×6' }).waitFor({ timeout: 8000 });
  check('anche dalla barra dell\'ultima carta si aggiungono copie', true);
  await page.evaluate(() => { window.__fakeOcr = { code: 'TST-EN001', name: 'Test Dragon' }; });
  await page.locator('.decision', { hasText: 'quale rarità' }).waitFor({ timeout: 40000 });
  await snap('cam-rarita.png');
  check('rarità incerta: scelta con un tocco, nulla preimpostato', (await page.locator('.decision button').allInnerTexts()).join('|').includes('Ultra Rare'));
  await page.locator('.decision button', { hasText: 'Ultra Rare' }).click();
  await page.locator('.last-card', { hasText: 'Test Dragon' }).waitFor({ timeout: 8000 });
  check('rarità scelta e carta aggiunta', true);
  await page.evaluate(() => { window.__fakeOcr = { code: '', name: '' }; });
  await page.locator('.hud-count', { hasText: 'da verificare' }).waitFor({ timeout: 40000 });
  check('lettura impossibile: nessuna carta inventata, finisce in Da verificare', true, await page.locator('.hud-count').innerText());
  await page.getByRole('button', { name: 'Chiudi fotocamera' }).click();
  await tab('Collezione');
  await page.waitForTimeout(300);
  const invAfter = await page.locator(".items").innerText();
  check("inventario: Test Knight ×6 e Test Dragon Ultra Rare", invAfter.includes("Test Knight of the Long Name Inc.") && /×6/.test(invAfter) && invAfter.includes("Ultra Rare") && invAfter.includes("Test Dragon"), invAfter.replace(/\s+/g, ' ').slice(0, 160));
  await page.evaluate(() => { window.__noOcr = true; });

  // ---- temi: cambio, persistenza, modalità automatica
  const themeOf = () => page.evaluate(() => document.documentElement.dataset.theme);
  const pickTheme = async (name) => {
    await page.getByRole('button', { name: 'Apri menu' }).click();
    await page.getByRole('button', { name: `Tema: ${name}` }).click();
    await page.getByRole('button', { name: 'Chiudi menu' }).click();
  };
  await pickTheme('Neon cyber');
  check('tema Neon applicato', (await themeOf()) === 'neon');
  await page.reload();
  await page.getByRole('heading', { name: 'YGO Bulk Scanner' }).waitFor();
  check('il tema scelto resta dopo il ricaricamento', (await themeOf()) === 'neon');
  await page.emulateMedia({ colorScheme: 'light' });
  await pickTheme('Automatico');
  check('automatico + sistema chiaro → Sabbia', (await themeOf()) === 'sabbia');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  check('automatico segue il cambio di luminosità → Notte', (await themeOf()) === 'notte');

  // ---- dati vari per gli screenshot (carte con rarità diverse)
  await tab('Scansiona');
  await page.evaluate(() => document.querySelectorAll('details.manual').forEach((d) => { d.open = true; }));
  for (const c of ['VIS-EN001', 'VIS-EN002', 'VIS-EN003', 'VIS-EN004']) {
    await page.getByLabel('Codice set (es. LOB-IT001)').fill(c);
    await page.getByRole('button', { name: 'Cerca e aggiungi' }).click();
    await page.locator('.toast', { hasText: 'Aggiunta' }).first().waitFor();
    await page.waitForTimeout(150);
  }
  const shots = [];
  for (const [id, label] of [['notte', 'Notte dorata'], ['sabbia', 'Sabbia del faraone'], ['tenebre', 'Tenebre'], ['neon', 'Neon cyber'], ['rubino', 'Rubino e argento']]) {
    await pickTheme(label);
    check(`tema ${id} applicato`, (await themeOf()) === id);
    await tab('Collezione');
    await page.waitForTimeout(250);
    const a = join(dir, `${id}-collezione.png`); await page.screenshot({ path: a }); shots.push(a);
    if (id === 'notte' || id === 'neon') {
      await tab('Scansiona'); await page.waitForTimeout(150);
      const b = join(dir, `${id}-scansiona.png`); await page.screenshot({ path: b }); shots.push(b);
      await tab('Altro'); await page.getByRole('button', { name: 'Statistiche' }).click(); await page.waitForTimeout(150);
      const c = join(dir, `${id}-stat.png`); await page.screenshot({ path: c }); shots.push(c);
    }
  }
    // ---- cassetti su telefono
  await tab('Scansiona');
  const hidden = (sel) => page.locator(sel).evaluate((el) => getComputedStyle(el).visibility === 'hidden');
  check('su telefono le barre sono chiuse', (await hidden('.side-left')) && (await hidden('.side-right')));
  await page.getByRole('button', { name: 'Apri plancia' }).click();
  await page.waitForTimeout(350);
  check('la plancia si apre da destra', !(await hidden('.side-right')) && (await page.locator('.side-right .side-stats').innerText()).toLowerCase().includes('copie'));
  check('la plancia elenca le ultime carte', (await page.locator('.side-right .recent li').count()) >= 4);
  await page.screenshot({ path: join(dir, 'plancia-mobile.png') }); shots.push(join(dir, 'plancia-mobile.png'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  check('Esc chiude il cassetto', await hidden('.side-right'));
  await page.getByRole('button', { name: 'Apri menu' }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(dir, 'menu-mobile.png') }); shots.push(join(dir, 'menu-mobile.png'));
  await page.locator('.side-left .side-nav button', { hasText: 'Collezione' }).click();
  await page.waitForTimeout(350);
  check('dal menu si cambia sezione e il cassetto si chiude', (await hidden('.side-left')) && (await page.locator('.filters').count()) === 1);

  // ---- desktop: tre colonne
  const wide = await context.newPage();
  await wide.setViewportSize({ width: 1440, height: 900 });
  await wide.goto(base);
  await wide.locator('.side-left').waitFor();
  const vis = async (sel) => wide.locator(sel).evaluate((el) => getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none');
  check('desktop: menu a sinistra e plancia a destra fissi', (await vis('.side-left')) && (await vis('.side-right')));
  check('desktop: niente dock né barra superiore', !(await vis('.dock')) && !(await vis('.topbar')));
  check('desktop: il contenuto sta tra le due barre', await wide.locator('main').evaluate((m) => { const r = m.getBoundingClientRect(); const l = document.querySelector('.side-left').getBoundingClientRect(); const rr = document.querySelector('.side-right').getBoundingClientRect(); return r.left >= l.right - 1 && r.right <= rr.left + 1; }));
  check('desktop: nessuno scorrimento orizzontale', await wide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await wide.locator('.side-left .side-nav button', { hasText: 'Collezione' }).click();
  await wide.waitForTimeout(300);
  const w1 = join(dir, 'desktop-collezione.png'); await wide.screenshot({ path: w1 }); shots.push(w1);
  await wide.locator('.side-left .side-nav button', { hasText: 'Scansiona' }).click();
  await wide.waitForTimeout(300);
  const w2 = join(dir, 'desktop-scansiona.png'); await wide.screenshot({ path: w2 }); shots.push(w2);
  await wide.setViewportSize({ width: 1024, height: 800 });
  await wide.waitForTimeout(700);
  check('1024px: menu fisso, plancia a cassetto', (await vis('.side-left')) && !(await vis('.side-right')) && (await vis('.bar-panel')));
  await wide.close();


  // ---- importazione: CSV, testo, PDF (scritte e immagine), foto
  await page.evaluate(() => { window.__noOcr = false; window.__fakeOcr = { code: 'VIS-EN001', name: 'Test Phantom' }; });
  await tab('Scansiona');
  const files = page.getByTestId('import-files');
  const csvPath = join(dir, 'collezione.csv');
  writeFileSync(csvPath, 'quantita;carta;codice_set;rarita\n2;Test Mage;TST-EN002;\n1;Test Dragon;TST-EN001;\n1;Test Dragon;TST-EN001;Ultra Rare\n1;Test Mage;ZZZ-EN9;\n');
  const invBefore = await page.evaluate(() => document.body.innerText.length);
  await files.setInputFiles(csvPath);
  const job = page.locator('.import-job', { hasText: 'collezione.csv' });
  await job.locator('.import-lines', { hasText: '4 righe lette: 2 verificate, 2 da controllare' }).waitFor({ timeout: 15000 });
  check('CSV: rapporto con 2 righe verificate e 2 da controllare, nulla aggiunto ancora', true);
  check('CSV: la rarità mancante è segnalata, non indovinata', (await job.innerText()).includes('manca la rarità'));
  await snap('import-csv.png');
  await job.getByRole('button', { name: /Aggiungi le 2 verificate/ }).click();
  await job.locator('.import-done', { hasText: 'Aggiunte 2 righe (3 carte)' }).waitFor({ timeout: 15000 });
  check('CSV: aggiunta delle righe verificate (3 carte)', true);
  await job.getByRole('button', { name: /dubbie in «Da verificare»/ }).click();
  await job.locator('.import-done', { hasText: '2 righe in «Da verificare»' }).waitFor({ timeout: 15000 });
  check('CSV: le dubbie vanno in «Da verificare»', true);

  const txtPath = join(dir, 'elenco.txt');
  writeFileSync(txtPath, 'Il mio elenco\n3x VIS-EN004 Test Rogue Rare\n1 VIS-EN002 Test Knight of the Long Name Inc.\n');
  await files.setInputFiles(txtPath);
  await page.locator('.import-job', { hasText: 'elenco.txt' }).locator('.import-lines', { hasText: '2 righe lette: 2 verificate' }).waitFor({ timeout: 15000 });
  check('testo: elenco «3x CODICE Nome» letto e verificato', true);

  const { PDFDocument, StandardFonts } = load('pdf-lib');
  const mk = async (draw) => { const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const pg = d.addPage([595, 842]); await draw(d, pg, f); return Buffer.from(await d.save()); };
  const pdfText = join(dir, 'lista.pdf');
  writeFileSync(pdfText, await mk(async (d, pg, f) => { pg.drawText('Elenco', { x: 50, y: 780, size: 16, font: f }); pg.drawText('3x', { x: 50, y: 740, size: 12, font: f }); pg.drawText('TST-EN002', { x: 90, y: 740, size: 12, font: f }); pg.drawText('Test Mage', { x: 190, y: 740, size: 12, font: f }); }));
  await files.setInputFiles(pdfText);
  const pj = page.locator('.import-job', { hasText: 'lista.pdf' });
  await pj.locator('.import-lines', { hasText: '1 righe lette: 1 verificate' }).waitFor({ timeout: 20000 });
  check('PDF con scritte: pagina riconosciuta come testo e carta verificata', (await pj.innerText()).includes('scritte'));
  const pdfImg = join(dir, 'scansione.pdf');
  const jpg = readFileSync('/home/claude/lab/cards/p_0_ideale.jpg');
  writeFileSync(pdfImg, await mk(async (d, pg) => { const im = await d.embedJpg(jpg); pg.drawImage(im, { x: 0, y: 300, width: 595, height: 335 }); }));
  await files.setInputFiles(pdfImg);
  const ij = page.locator('.import-job', { hasText: 'scansione.pdf' });
  await ij.locator('.import-lines', { hasText: 'immagine' }).first().waitFor({ timeout: 30000 });
  check('PDF con sola immagine: riconosciuto come immagine e letto con l\'OCR', (await ij.innerText()).includes('immagine'));

  const photoPath = join(dir, 'foto.jpg');
  writeFileSync(photoPath, jpg);
  await page.evaluate(() => { window.__fakeOcr = { code: 'VIS-EN003', name: 'Test Sage' }; });
  await files.setInputFiles(photoPath);
  await page.locator('.import-job', { hasText: 'foto.jpg' }).locator('.import-lines', { hasText: 'aggiunta Test Sage' }).waitFor({ timeout: 30000 });
  check('foto: carta riconosciuta e aggiunta al database', true);
  await files.setInputFiles(join(dir, 'cardinfo.json').replace('cardinfo.json', 'bad.json'));
  await page.locator('.import-job', { hasText: 'bad.json' }).waitFor({ timeout: 5000 });
  check('file non supportato: messaggio chiaro, nessun crash', (await page.locator('.import-job', { hasText: 'bad.json' }).innerText()).includes('Formato non supportato'));
  void invBefore;

  console.log('SCREENSHOT:' + [...camShots, ...shots].join(','));
  check('nessun errore JavaScript in console', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: join(dir, 'final.png') });
} catch (error) {
  check('esecuzione completa del test', false, String(error).split('\n')[0]);
  await page.screenshot({ path: join(dir, 'errore.png') }).catch(() => undefined);
  console.log('Schermata errore:', join(dir, 'errore.png'));
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} controlli superati`);
process.exit(failed.length ? 1 : 0);
