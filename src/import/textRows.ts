import type { ImportRow } from './csv';

/** Un pezzo di testo con la sua posizione, come lo danno sia i PDF sia l'OCR. */
export interface TextPiece {
  text: string;
  x: number;
  y: number;
  /** Altezza del carattere (serve a decidere quando due pezzi stanno sulla stessa riga). */
  h: number;
}

/** Ricostruisce le righe di testo: pezzi con la stessa quota y (entro metà altezza) vanno insieme, da sinistra a destra. */
export function linesFromPieces(pieces: readonly TextPiece[]): string[] {
  const sorted = [...pieces].filter((p) => p.text.trim() !== '').sort((a, b) => b.y - a.y || a.x - b.x); // y dei PDF cresce verso l'alto
  const lines: Array<{ y: number; h: number; items: TextPiece[] }> = [];
  for (const p of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - p.y) <= Math.max(2, Math.max(last.h, p.h) * 0.5)) last.items.push(p);
    else lines.push({ y: p.y, h: p.h, items: [p] });
  }
  return lines.map((l) => l.items.sort((a, b) => a.x - b.x).map((i) => i.text.trim()).join(' ').replace(/\s+/g, ' ').trim()).filter((l) => l !== '');
}

const CODE_RE = /\b([A-Z0-9]{2,6})-((?:EN|FR|DE|IT|PT|SP|ES|JP|JA|KR|AE|SC|TC)?[A-Z]?\d{2,4})\b/;

const RARITIES = [
  'Quarter Century Secret Rare', 'Prismatic Secret Rare', 'Premium Gold Rare', 'Starlight Rare', "Collector's Rare", 'Collectors Rare',
  'Ultimate Rare', 'Ultra Rare', 'Secret Rare', 'Super Rare', 'Ghost Rare', 'Gold Rare', 'Platinum Rare', 'Mosaic Rare',
  'Shatterfoil Rare', 'Starfoil Rare', 'Super Short Print', 'Short Print', 'Common', 'Rare',
];

const LABEL_WORDS = /^(?:qt[àa]?|quantit[àa]|qty|carta|nome|name|codice|code|rarit[àa]|rarity|lingua|language|set|condizione|condition|totale|total|pagina|page)\b/i;

/**
 * Cerca nelle righe di un testo (PDF con scritte o foto di una lista) le carte indicate come
 * «3x LOB-EN001 Blue-Eyes White Dragon Ultra Rare». Una riga è una carta solo se contiene un codice set.
 * Quantità: «3x», «x3», o un numero da solo all'inizio. Il resto non viene indovinato: nome e rarità
 * che non tornano con il catalogo faranno finire la riga in «da verificare» nella verifica successiva.
 */
export function rowsFromLines(lines: readonly string[], firstLine = 2): ImportRow[] {
  const rows: ImportRow[] = [];
  lines.forEach((line, i) => {
    const m = CODE_RE.exec(line.toUpperCase().replace(/[‐-―−]/g, '-'));
    if (!m) return;
    const code = m[0];
    let rest = line;
    // il codice originale (con la sua grafia) si toglie senza distinguere maiuscole
    rest = rest.replace(new RegExp(code.replace(/[-]/g, '[-‐-―−]'), 'i'), ' ');
    let quantity = '';
    const lead = /^\s*(\d{1,3})\s*[x×]?\s+/i.exec(rest);
    const times = /(?:^|\s)(\d{1,3})\s*[x×](?=\s|$)|(?:^|\s)[x×]\s*(\d{1,3})(?=\s|$)/i.exec(rest);
    if (times) {
      quantity = (times[1] ?? times[2]) as string;
      rest = rest.replace(times[0], ' ');
    } else if (lead) {
      quantity = lead[1] as string;
      rest = rest.replace(lead[0], ' ');
    }
    let rarity = '';
    for (const r of RARITIES) {
      const re = new RegExp(`(^|[^A-Za-z])${r.replace(/'/g, "['’]?")}(?![A-Za-z])`, 'i');
      const rm = re.exec(rest);
      if (rm) {
        rarity = r.replace("Collectors", "Collector's");
        rest = rest.replace(rm[0], ' ');
        break;
      }
    }
    const name = rest.replace(/[|;,]+/g, ' ').replace(/\s+/g, ' ').trim();
    const useful = name.replace(/[^\p{L}]/gu, '').length >= 4 && !LABEL_WORDS.test(name) ? name : '';
    rows.push({
      line: firstLine + i,
      raw: { quantity, name: useful, setCode: code, setName: '', rarity, language: '', edition: '', condition: '', location: '', notes: '' },
    });
  });
  return rows;
}
