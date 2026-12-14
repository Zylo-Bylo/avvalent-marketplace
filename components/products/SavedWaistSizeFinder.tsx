'use client';

import { useState } from 'react';
import { findWaistSize, type WaistChartRow, type SizeFinderVariant } from '@/lib/smart-size-finder';

export default function SmartSizeFinder({ rows, variants, color, onShowGuide, onChooseVariant }: {
  rows: WaistChartRow[]; variants: SizeFinderVariant[]; color: string;
  onShowGuide: () => void; onChooseVariant: (id: string) => void;
}) {
  const [waist, setWaist] = useState('');
  const [unit, setUnit] = useState<'in' | 'cm'>('in');
  const [attempted, setAttempted] = useState(false);
  // Derived from current color/stock: a color change cannot retain a stale suggestion.
  const result = attempted ? findWaistSize(rows, variants, color, Number(waist), unit) : null;
  function check() {
    const next = findWaistSize(rows, variants, color, Number(waist), unit);
    setAttempted(true);
    if (!['MATCH', 'INVALID_INPUT', 'COLOR_REQUIRED'].includes(next.kind)) onShowGuide();
  }
  const fallback = result && !['MATCH', 'INVALID_INPUT', 'COLOR_REQUIRED'].includes(result.kind);
  return (
    <div data-testid="smart-size-finder" className="mt-4 rounded-lg border border-pink-100 bg-pink-50 p-4">
      <h3 className="font-bold text-gray-950">Smart Size Finder</h3>
      <p className="mt-1 text-xs leading-5 text-gray-700">
        Match your waist to this product’s saved vendor chart. Suggestions use in-stock sizes for {color || 'your selected color'} only.
        No fit allowance is assumed. Your measurement stays on this page.
      </p>
      {!rows.length && <p className="mt-2 text-sm text-gray-700">Usable waist measurements are unavailable. Please use Size Guide.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold text-gray-900">Waist measurement
          <input type="number" min="0" step="any" value={waist}
            onChange={event => { setWaist(event.target.value); setAttempted(false); }}
            className="mt-1 block w-32 rounded-md border border-gray-300 bg-white px-3 py-2" />
        </label>
        <label className="text-sm font-semibold text-gray-900">Measurement unit
          <select value={unit} onChange={event => { setUnit(event.target.value as 'in' | 'cm'); setAttempted(false); }}
            className="mt-1 block rounded-md border border-gray-300 bg-white px-3 py-2">
            <option value="in">Inches</option><option value="cm">Centimetres</option>
          </select>
        </label>
        <button type="button" onClick={check} className="rounded-md bg-pink-700 px-4 py-2 text-sm font-bold text-white">Find my size</button>
      </div>
      <div aria-live="polite" className="mt-3 text-sm text-gray-900">
        {result?.kind === 'MATCH' && <div>
          <p data-testid="size-suggestion">Suggested size: {result.size} — {color} (in stock)</p>
          <button type="button" onClick={() => onChooseVariant(result.variantId)} className="mt-2 rounded-md border border-pink-600 bg-white px-3 py-2 font-bold text-pink-700">Use suggested size {result.size}</button>
        </div>}
        {result?.kind === 'OUT_OF_STOCK' && <p>Matched size {result.size} is out of stock in {color}. No other color or size has been substituted.</p>}
        {result?.kind === 'INVALID_INPUT' && <p>Enter a valid positive waist measurement.</p>}
        {result?.kind === 'COLOR_REQUIRED' && <p>Select a color first.</p>}
        {result && ['NO_CHART', 'NO_MATCH', 'AMBIGUOUS'].includes(result.kind) && <p>No clear size match from this product’s saved waist chart. Please use Size Guide.</p>}
      </div>
      {(!rows.length || fallback) && <button type="button" onClick={onShowGuide} className="mt-2 text-sm font-bold text-pink-700 underline">Open Size Guide</button>}
    </div>
  );
}
