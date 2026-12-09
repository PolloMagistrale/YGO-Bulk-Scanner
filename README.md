# YGO Bulk Scanner Web

Versione browser di YGO Bulk Scanner: scansione con la fotocamera, OCR locale, identificazione della stampa e inventario salvato **sul tuo dispositivo** (IndexedDB). Nessun account, nessun backend, nessun servizio a pagamento.

> Questa cartella è separata dal progetto Android: non lo tocca e non dipende da esso.

## Avvio in locale (Windows 11)

1. Installa **Node.js LTS** (22 o superiore) da <https://nodejs.org>.
2. Apri un terminale nella cartella `web-scanner` ed esegui:
   ```
   npm install
   npm run dev
   ```
3. Apri l'indirizzo mostrato (di solito <http://localhost:5173>). Su `localhost` la fotocamera del PC funziona anche senza HTTPS.

`npm install` copia anche i file dell'OCR in `public/ocr`. Se vedi un avviso `[OCR] ATTENZIONE`, l'app parte ugualmente ma la lettura automatica non sarà disponibile (resta l'inserimento manuale).

**Sullo smartphone la fotocamera richiede HTTPS**: l'indirizzo `http://192.168.x.x` della tua rete locale non basta. Per provarla sul telefono pubblica l'app come descritto sotto.

### Comandi utili

| Comando | Cosa fa |
|---|---|
| `npm run dev` | server di sviluppo |
| `npm run build` | crea la versione pronta da pubblicare in `dist/` |
| `npm run preview` | prova la build in locale |
| `npm test` | test della logica (codici set, identificazione, scanner, export, backup) |
| `npm run test:browser` | test dell'archivio IndexedDB in Chrome reale |
| `npm run test:ui` | test dell'interfaccia in Chrome con fotocamera finta |
| `npm run typecheck` | controllo dei tipi TypeScript |

## Pubblicazione gratuita su HTTPS

### Opzione A — GitHub Pages (consigliata, già configurata)

1. Crea un account su <https://github.com> e un **nuovo repository** (ad es. `ygo-scanner-web`), con `web-scanner` come radice del repository (non dentro il progetto Android).
2. Carica il contenuto della cartella `web-scanner` (inclusa la cartella nascosta `.github`) e fai il commit sul ramo `main`.
3. Nel repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Il workflow `.github/workflows/deploy.yml` compila e pubblica. Al termine l'app è su `https://TUO-UTENTE.github.io/ygo-scanner-web/`.
5. Apri quel link da Chrome sul Galaxy S26 Ultra. Puoi anche usare «Aggiungi a schermata Home» dal menu del browser.

### Opzione B — Cloudflare Pages / Netlify

Collega il repository e imposta: comando di build `npm run build`, cartella di output `dist`, Node 22.

## Temi

Dal menu a sinistra (su telefono: icona in alto a sinistra) o da *Altro → Aspetto* scegli tra **Automatico** (segue il telefono), **Notte dorata**, **Sabbia del faraone** (chiaro), **Tenebre**, **Neon cyber** e **Rubino e argento**. Ogni tema ha anche un motivo di sfondo diverso. La scelta resta salvata sul dispositivo. Tutta la grafica (marchio, mini-carte, icone, illustrazioni) è originale: nessun logo, frame di carta, illustrazione o font di Konami/Yu-Gi-Oh!.

## Primo utilizzo

1. **Altro → Dati → Catalogo**: premi *Scarica da YGOPRODeck*. Se il browser blocca la richiesta, scarica a mano <https://db.ygoprodeck.com/api/v7/cardinfo.php>, salvala come `.json` e usa *Importa da file* (in questo caso mancano i nomi nelle lingue diverse dall'inglese).
2. **Posizioni**: crea scatole/raccoglitori/pagine; poi in **Scansiona** scegli dove finiscono le carte.
3. **Scansiona → Avvia fotocamera**: inquadra una carta alla volta dentro la guida, tienila ferma, attendi l'esito e rimuovila.
4. **Altro → Dati → Scarica backup** regolarmente: i dati vivono solo in questo browser.

## Cosa fa e cosa no

Vedi `ARCHITETTURA.md` per l'architettura, le decisioni e l'elenco **onesto dei limiti noti** (cosa è stato verificato e cosa no).


## Barre laterali

- **Menu (sinistra)**: sezioni, tema e impostazioni rapide (condizione predefinita, modalità inventario, dove vanno le scansioni). Fisso da 900 px di larghezza in su; su telefono si apre dall'icona in alto a sinistra.
- **Plancia (destra)**: copie e carte diverse, distribuzione per rarità, ultime 5 carte, azioni veloci (Annulla ultima operazione, vai a *Da verificare*, scarica backup). Fissa da 1280 px in su; su telefono si apre dall'icona in alto a destra. Esc o un tocco fuori chiudono il cassetto.


## Usare lo scanner

1. *Altro → Dati → Catalogo*: scarica il catalogo (o importalo da file). **Senza catalogo nessuna carta può essere riconosciuta.**
2. *Scansiona → Avvia fotocamera*: si apre a schermo intero. Inquadra la carta: viene trovata da sola (ne vedi il contorno), non serve allinearla. Tienila ferma, la lettura parte.
3. Per la carta successiva falla scivolare **sopra** la precedente, senza toglierla.
4. Se vede la stessa carta di nuovo, scegli **+1 +2 +3 +4**.
5. Se non riesce, prova da solo con la torcia e con una foto ad alta qualità; se serve ti chiede di scattare una foto con l'app Fotocamera.
6. Menu **Opzioni** in basso: precisione, torcia automatica, posizione di destinazione, inserimento manuale e **«Mostra cosa legge lo scanner»** (zone lette e testo riconosciuto: utile per capire gli errori).

## Importare foto, PDF e CSV

Nella scheda *Scansiona*, sezione **Importa foto, PDF o CSV**:

- **Foto** (scattata o dalla galleria): se la carta è riconosciuta con certezza viene aggiunta.
- **PDF**: con scritte → si cercano i codici set (es. `3x LOB-EN001 Nome`); solo immagini → si leggono con l'OCR come elenco o come foto di una carta.
- **CSV / TSV / TXT**: colonne riconosciute anche in inglese (`quantita, carta, codice_set, set, rarita, lingua, edizione, condizione, posizione, note`; basta `codice_set`). Ogni riga è controllata sul catalogo e vedi un **rapporto** prima di aggiungere qualsiasi cosa; le righe dubbie si mandano in «Da verificare» o si scaricano da correggere.
