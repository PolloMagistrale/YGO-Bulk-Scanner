# Architettura e limiti

## Scelte

- **React 19 + TypeScript + Vite**, solo client. Nessun backend, nessun account.
- **IndexedDB nativo** (nessuna libreria): le operazioni di scrittura sono una transazione + una voce di cronologia, quindi o riescono per intero o non scrivono nulla.
- **OCR locale con tesseract.js**; worker, core WebAssembly e dati sono serviti dall'app (`public/ocr`), nessuna CDN a runtime.
- **Catalogo YGOPRODeck** scaricato una volta e conservato in locale (l'API lo chiede espressamente: limite 20 richieste/secondo, blocco di 1 ora se superato; il download usa 5 richieste in sequenza). In alternativa si importa un file `cardinfo.php` salvato a mano.
- Dipendenze runtime: `react`, `react-dom`, `tesseract.js`, `@tesseract.js-data/eng`. Nient'altro.

## Struttura

```
src/domain/    logica pura, senza browser: codici set, lingue, condizioni, identificazione
src/catalog/   parsing di cardinfo.php, archivio catalogo, download
src/storage/   IndexedDB, repository con cronologia e Undo
src/scan/      stabilizzazione, estrazione da OCR, fotocamera, OCR, pipeline
src/export/    CSV, testo Cardmarket, statistiche, backup e sua validazione
src/app/       interfaccia React
tests/node/    test della logica     tests/browser/  test IndexedDB in Chrome
scripts/       test UI end-to-end, copia asset OCR
```

## Regole di sicurezza dei dati

- **Non si inventa**: una lettura entra in inventario solo se il codice esiste nel catalogo, punta a una sola carta, non è contraddetto dal nome e la lingua/rarità sono univoche. Altrimenti: scelta esplicita dell'utente o «Da verificare» (con motivo, foto e candidati).
- Un codice «riparato» dall'OCR (es. `ENOO1` → `EN001`) richiede la conferma del nome; senza, va in «Da verificare».
- **Undo sicuro**: annulla solo l'operazione più recente e solo se ogni record toccato è ancora com'era; altrimenti rifiuta senza scrivere.
- **Backup**: validato prima di ripristinare (forma, versione, riferimenti, duplicati); prima di sostituire i dati viene scaricata una copia dello stato attuale.
- Le voci d'inventario copiano i dati della carta: aggiornare il catalogo non altera l'inventario.

## Verificato in questa sessione

| Cosa | Come | Esito |
|---|---|---|
| Logica (codici set, identificazione, tracker, estrazione, export, backup, catalogo) | 81 test Node + `tsc` strict sui file `.ts` | passati |
| Archivio e Undo | 19 test su IndexedDB reale in Chrome | passati |
| Interfaccia e flusso completo | 31 controlli end-to-end in Chrome con fotocamera finta (compresi cambio e persistenza del tema) | passati |

I test usano un catalogo **fittizio**; la forma dei dati è quella osservata sulla risposta reale di YGOPRODeck per una carta.

## Grafica

Temi tramite variabili CSS (`html[data-theme]`), scelta salvata in `localStorage` e applicata prima del primo disegno. Caratteri: Orbitron (marchio e numeri) e Rubik (testi e nomi), installati dai pacchetti npm `@fontsource/*` e quindi serviti dal sito stesso, senza Google. **Non verificato qui**: npm era bloccato nel mio ambiente, i font non sono mai stati visti caricati. Layout: telefono con dock e due cassetti, da 900 px menu fisso a sinistra, da 1280 px anche plancia fissa a destra (controllato in Chrome a 412, 1024 e 1440 px). Aspetto controllato con screenshot in Chrome a 412×915 px; **non** provato sul Galaxy S26 Ultra reale. Le mini-carte sono segnaposto colorati (tonalità stabile per carta) con un riflesso per famiglia di rarità: le immagini ufficiali non vengono usate né scaricate.

## NON verificato (da controllare sul tuo PC e sul telefono)

1. **OCR reale su carte vere**: mai provato. Provato solo Tesseract nativo su carte finte (vedi «Banco di prova»). tesseract.js non era installabile qui (rete per i pacchetti disattivata), quindi `src/scan/ocr.ts` e `scripts/copy-ocr-assets.mjs` sono scritti sull'API documentata ma **mai eseguiti**. Precisione su carte vere, riflessi delle bustine trasparenti, carte foil e tempi sul Galaxy S26 Ultra sono sconosciuti. Se manca, l'app lo dichiara e manda tutto in «Da verificare».
2. **`vite dev` / `vite build`** e **`tsc` sui file `.tsx`**: Vite e i tipi React non erano installabili. L'interfaccia è stata compilata e provata con esbuild; la build Vite è il primo punto da controllare (`npm install && npm run build`). `build` non esegue `tsc`, per non bloccarsi su errori di tipo non visti; usa `npm run typecheck` a parte.
3. **Download online del catalogo**: dalla sandbox YGOPRODeck non era raggiungibile, quindi non so se il sito consente la richiesta dal browser (CORS). Il ripiego «Importa da file» è garantito e testato.
4. **Versioni dei pacchetti OCR** (`tesseract.js ^5.1.1`, `@tesseract.js-data/eng ^1.0.0`) e struttura dei loro file: indicate a memoria, non verificate.
5. **Lettura per fasce (`src/scan/reader.ts`)**: il codice set si legge in una fascia sotto l'illustrazione e il nome in una fascia in alto, con preparazione dell'immagine (contrasto, soglia di Otsu, polarità automatica) e più tentativi. Le posizioni delle fasce sono **stimate dal layout delle carte, mai provate su carte vere** (nessun OCR reale eseguibile qui). L'opzione «Mostra cosa legge lo scanner» le disegna e mostra il testo letto, per tararle.
6. **Torcia, messa a fuoco continua, blocco dello schermo acceso**: dipendono dal telefono e dal browser; provati solo con la fotocamera finta di Chrome (che non ha la torcia).
7. **Soglie dello scanner** (stabilità, presenza): tarate solo su fotogrammi sintetici; potrebbero richiedere ritocchi con luce e sfondo reali (costanti in `src/scan/stability.ts`).
6. **Pubblicazione**: il workflow GitHub non è mai stato eseguito. Non ho creato né toccato alcun progetto Android.
7. **Convenzioni dei token di lingua** nei codici (`EN`, `IT`, `FR`, `DE`, `SP`, `PT`, `JP`, e le versioni a una lettera): sono convenzioni note dei codici stampati, non documentate dal catalogo. Un token non riconosciuto non produce una lingua: viene chiesta all'utente.

## Limiti di prodotto (strutturali, non bug)

- **Illustrazione**: il catalogo non collega le illustrazioni alla singola stampa. Si segnala quando una carta ne ha più d'una, ma non si può registrare quale sia.
- **Lingue dei nomi**: il parametro `language` di YGOPRODeck documenta solo FR, DE, IT, PT (oltre all'inglese). **Spagnolo e giapponese**: il codice set si legge e la lingua si deduce dal token, ma il nome non può essere usato per verificare. L'OCR usa solo dati inglesi (`eng`): nomi giapponesi non sono letti.
- **Rarità**: viene dal catalogo (opzioni di quel codice), non dalla vista della carta. È sempre modificabile.
- **Edizione**: dedotta solo se la dicitura inglese è letta («1st Edition», «Limited Edition», «Unlimited»); altrimenti «Non indicata».
- **Cardmarket**: la pagina di aiuto ufficiale documenta solo l'import di liste nelle **Wants** (`3x Nome (Espansione)`, senza lingua né condizione). Un formato di caricamento dello stock da file non è stato trovato nella documentazione consultata, quindi non è stato inventato: l'export «Testo per Cardmarket» è per le Wants. Il CSV è un formato generico, non Cardmarket.
- **Prezzi**: non implementati (fuori dall'MVP).
- **Dati solo locali**: nessuna sincronizzazione tra telefono e PC; si trasferiscono con backup e ripristino. Il browser può cancellare i dati del sito in caso di poco spazio o se l'utente li elimina: fare backup.

## Prossimi passi

1. `npm install && npm run build` sul tuo PC e correggere eventuali errori di build.
2. Provare l'OCR con carte reali (con e senza bustina) e ritoccare le soglie.
3. Download catalogo online: confermare il CORS; se bloccato, valutare un file di catalogo ospitato insieme all'app.
4. Prezzi da fonti autorizzate; lettura dei nomi giapponesi (`jpn`) se necessaria.


## Scanner a schermo intero (modalità pila)

- A fotocamera accesa lo scanner occupa tutto lo schermo e la pagina non scorre; opzioni in un menu a tendina in basso.
- **Niente guida fissa**: `src/scan/cardfind.ts` trova la carta nell'inquadratura (colore di sfondo dai bordi, macchia più grande, proporzioni 59×86, inclinazione) e la raddrizza prima della lettura; il suo contorno è disegnato a schermo. Se non la trova ripiega sul riquadro centrale. Limiti: carta e sfondo dello stesso colore (nero su nero) non si distinguono; la prospettiva non è corretta; si assume il titolo in alto (le foto caricate provano anche le rotazioni).
- **Lettura**: codice set (fascia sotto l'illustrazione, ≈67-78% dell'altezza) e nome (fascia in alto) con soglia ADATTIVA (regge carte colorate e bordi neri), più preparazioni alternative per ogni tentativo. Tutti i codici visti nelle varie prove sono candidati: si verificano sul catalogo (`identifyReading`), con correzioni O/0, S/5, Y/V… ammesse solo se il nome conferma. Il nome conta anche se tagliato o con rumore ai lati (inizio del titolo, almeno due parole, o una lunga e intera).
- **Modalità pila**: la carta letta può restare; si rilegge solo quando l'immagine cambia davvero oppure quando una carta scivola dentro (movimento netto e poi fermo: una copia identica). Il confronto ignora i cambi di luce; il riferimento si aggiorna, così la lenta deriva di fuoco o esposizione non è una carta nuova.
- **Copie ripetute**: la stessa stampa dell'ultima aggiunta NON viene aggiunta; compare «+1 +2 +3 +4 / No», una sola richiesta per stampa, che scade da sola dopo 12 s senza aggiungere nulla. Dopo «No» non la richiede finché non arriva una carta diversa.
- **Lettura non riuscita**: nessuna scrittura a caso. Si riprova (altra preparazione), poi si scatta una foto ferma alla massima risoluzione del sensore (`ImageCapture.takePhoto`, se il browser la offre), e solo allora si chiede all'utente una foto con l'app Fotocamera (o dalla galleria). Chi salta, o chiude lo scanner, ottiene una voce in «Da verificare» con la miniatura.
- **Rarità incerta**: scelta con un tocco; mai preimpostata. Una sola richiesta per stampa.
- **Torcia**: pulsante in alto; se la lettura non trova il codice la accende da sola (impostazione disattivabile) e riprova una volta; la accende anche con poca luce.
- **Precisione**: Veloce / Normale / Massima (due letture concordi). Preferenze salvate solo su questo dispositivo.
- La fotocamera è richiesta a 3840×2160 (il browser sceglie il più vicino disponibile).

## Importazione (foto, PDF, CSV, testo) — pannello nella scheda Scansiona

- **Foto**: `readPhoto` (trova la carta, prova anche le rotazioni 90°/180°); se è certa si aggiunge come con lo scanner, se manca solo la rarità si sceglie con un tocco, altrimenti «Da verificare».
- **CSV/TSV**: separatore riconosciuto da solo, colonne in italiano o inglese (anche l'export di questa app), ogni riga verificata sul catalogo (codice, nome, rarità, lingua, edizione, condizione, posizione, quantità). Mai rarità indovinata. Rapporto riga per riga; si aggiungono solo le verificate DOPO conferma; le dubbie vanno in «Da verificare» o si scaricano come CSV da correggere (colonna «problema»).
- **PDF**: pdf.js (copia locale in `public/vendor/pdfjs`, Apache-2.0, caricato solo quando serve). Per pagina: scritte → righe con codice set; solo immagine → OCR come elenco scansionato, altrimenti letta come foto di una carta. Stesso rapporto del CSV.
- **Testo (.txt)**: righe tipo «3x LOB-EN001 Nome Rarità».

## Banco di prova dell'OCR (cartella `lab/`, NON nel progetto)

Per misurare lo scanner senza carte vere è stato usato Tesseract 5.3.4 (lo stesso motore di tesseract.js) su carte **finte** disegnate con il layout reale, fotografate in 11 condizioni (ideale, inclinata, sfocata, buio con rumore, riflesso, piccola, prospettiva, verticale, 4K, girata 90° e 180°) contro un catalogo con carte-esca dai codici e nomi simili. Metrica centrale: **carte identificate sbagliate = 0** (meglio non leggere che leggere male).

I font e i colori sono inventati: confermano la logica (fasce, soglia adattiva, ricerca della carta, verifica sul catalogo), NON la precisione su carte vere (foil, olografie, bustine, riflessi reali, font Matrix).

Risultato dell'ultima prova (88 foto finte, lettura da foto con tutte le rotazioni): **59 identificate, 29 non lette, 0 sbagliate**. Le non lette sono soprattutto sfocatura forte e buio con rumore (1/8 ciascuna) e le carte dalla cornice scura (trappole viola, link blu), dove il codice nero su fondo scuro resta il punto debole. 'Non letta' non è un errore: porta alla foto HD, alla richiesta di una foto e infine a «Da verificare».

## Test automatici

81 test Node (`npm test`), 19 test IndexedDB in Chrome (`npm run test:browser`), 70 controlli dell'interfaccia in Chrome con fotocamera finta, OCR finto, CSV, testo, PDF (pdf.js vero) e foto (`npm run test:ui`).

### Correzione dopo la prima foto vera (9 dicembre)
Le carte finte usavano un layout sbagliato (il codice troppo in basso): per questo la prova «59/88» era ottimistica. Su una foto reale la riga del codice è alta ~2% e sta tra il 68,5% e il 71% dell'altezza della carta; ora si leggono tre fasce strette sfalsate, con lettura a riga singola. Il rilevatore prova anche una separazione per tinta (regge riflessi e ombre sul legno) e riempie i buchi della sagoma. Le prove di una stessa foto si completano (codice da una, nome da un'altra). Ultima prova (layout corretto + 1 foto reale): 58 identificate su 89, 0 sbagliate; la foto reale è identificata. Peggiorano le carte piccole nell'inquadratura (3/8).
