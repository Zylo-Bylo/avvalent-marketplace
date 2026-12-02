export type WaistChartRow = { size: string; minCm: number; maxCm: number; measurement: string };
export type SizeFinderVariant = { id: string; sizeLabel?: string | null; numericSize?: string | null; color?: string | null; stockQuantity: number; status: string };
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

export function isMensBottomWear(category?: string, subcategory?: string) {
  const text = `${category || ''} ${subcategory || ''}`.replace(/[’‘]/g, "'").toLowerCase();
  return /\bmen(?:'s|s)?\b/.test(text) &&
    /\b(bottom(?:\s*wear)?|trousers?|jeans|pants?|shorts?|joggers?|chinos?)\b/.test(text);
}

// Product create/edit already persists vendor-supplied Brand size mapping in
// Product.description. Accept only explicitly labelled waist values WITH units.
// Category defaults and numeric variant labels are never measurement evidence.
export function readSavedWaistChart(mapping?: string): WaistChartRow[] {
  if (!mapping?.trim()) return [];
  const rows: WaistChartRow[] = [];
  const sizes = new Set<string>();
  for (const raw of mapping.split(/[,|;\n]/)) {
    const parts = raw.trim().match(/^([^:=]+)\s*[:=]\s*(.+)$/);
    if (!parts) return [];
    const size = parts[1].trim();
    const value = parts[2].trim();
    const measure = value.match(/^(?:body\s+)?waist\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:[-–]\s*(\d+(?:\.\d+)?))?\s*(cm|inches|inch|in|")$/i) ||
      value.match(/^(\d+(?:\.\d+)?)\s*(?:[-–]\s*(\d+(?:\.\d+)?))?\s*(cm|inches|inch|in|")\s+(?:body\s+)?waist$/i);
    if (!size || sizes.has(normalize(size)) || !measure) return [];
    const factor = measure[3].toLowerCase() === 'cm' ? 1 : 2.54;
    const minCm = Number(measure[1]) * factor;
    const maxCm = Number(measure[2] || measure[1]) * factor;
    if (!Number.isFinite(minCm) || !Number.isFinite(maxCm) || minCm <= 0 || maxCm < minCm) return [];
    sizes.add(normalize(size));
    rows.push({ size, minCm, maxCm, measurement: value });
  }
  return rows;
}

export type SizeFinderResult =
  | { kind: 'MATCH'; size: string; variantId: string }
  | { kind: 'OUT_OF_STOCK'; size: string }
  | { kind: 'NO_CHART' | 'NO_MATCH' | 'AMBIGUOUS' | 'COLOR_REQUIRED' | 'INVALID_INPUT' };

export function findWaistSize(rows: WaistChartRow[], variants: SizeFinderVariant[], color: string,
  waist: number, unit: 'in' | 'cm'): SizeFinderResult {
  if (!Number.isFinite(waist) || waist <= 0 || !['in', 'cm'].includes(unit)) return { kind: 'INVALID_INPUT' };
  if (!rows.length) return { kind: 'NO_CHART' };
  if (!color.trim()) return { kind: 'COLOR_REQUIRED' };
  const cm = waist * (unit === 'in' ? 2.54 : 1);
  const matches = rows.filter(row => cm + 0.000001 >= row.minCm && cm - 0.000001 <= row.maxCm);
  if (matches.length > 1) return { kind: 'AMBIGUOUS' };
  if (matches.length === 0) return { kind: 'NO_MATCH' };
  const row = matches[0];
  const available = variants.filter(variant => {
    const labels = [variant.sizeLabel || '', variant.numericSize || '',
      [variant.sizeLabel, variant.numericSize].filter(Boolean).join(' / ')];
    return normalize(variant.color || 'Default') === normalize(color) &&
      labels.some(label => normalize(label) === normalize(row.size)) &&
      Number.isFinite(variant.stockQuantity) && variant.stockQuantity > 0 &&
      ['IN_STOCK', 'LOW_STOCK'].includes(variant.status);
  });
  if (available.length > 1) return { kind: 'AMBIGUOUS' };
  return available.length === 1
    ? { kind: 'MATCH', size: row.size, variantId: available[0].id }
    : { kind: 'OUT_OF_STOCK', size: row.size };
}
