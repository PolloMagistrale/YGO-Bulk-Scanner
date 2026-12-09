export type RarityTier = 'common' | 'rare' | 'super' | 'ultra' | 'gold' | 'secret' | 'ghost' | 'special';

export const RARITY_TIER_LABELS: Readonly<Record<RarityTier, string>> = {
  common: 'Comune',
  rare: 'Rara',
  super: 'Super',
  ultra: 'Ultra',
  gold: 'Oro',
  secret: 'Secret',
  ghost: 'Ghost',
  special: 'Speciale',
};

/**
 * Raggruppa i nomi di rarità del catalogo in poche famiglie, usate SOLO per lo stile grafico
 * (la rarità salvata resta quella esatta del catalogo). L'ordine dei controlli conta:
 * «Ultra Rare» contiene «rare», «Ghost/Gold Rare» contengono «rare».
 */
export function rarityTier(rarity: string): RarityTier {
  const r = rarity.toLowerCase();
  if (r.includes('ghost')) return 'ghost';
  if (/secret|prismatic|starlight|quarter century|ultimate|collector|platinum secret/.test(r)) return 'secret';
  if (r.includes('ultra')) return 'ultra';
  if (/gold|platinum/.test(r)) return 'gold';
  if (/super|holo|shatterfoil|starfoil|mosaic|duel terminal/.test(r)) return 'super';
  if (/^rare$|short print|super short|^sr$/.test(r.trim())) return 'rare';
  if (r.includes('common') || r.includes('normal')) return 'common';
  return 'special';
}

/** Tonalità 0..359 stabile per una carta, per colorare la sua mini-carta. */
export function cardHue(cardId: number): number {
  return Math.abs(Math.imul(cardId | 0, 2654435761)) % 360;
}
