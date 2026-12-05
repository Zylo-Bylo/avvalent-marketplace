'use client';

import { useEffect, useRef, useState } from 'react';

type Fault = 'CUSTOMER_CHOICE' | 'VENDOR_FAULT';
type Quote = {
  customerPaidProductAmount: number;
  customerPickupDeduction: number;
  customerProductRefund: number;
  originalDeliveryRefund: number;
  originalDeliveryRetained: number;
  customerTotalRefund: number;
};
const fields = [
  ['customerPaidProductAmount', 'Product payment after coupon'],
  ['customerPickupDeduction', 'Pickup deduction'],
  ['customerProductRefund', 'Product refund'],
  ['originalDeliveryRefund', 'Original paid delivery refunded'],
  ['originalDeliveryRetained', 'Original paid delivery retained'],
  ['customerTotalRefund', 'Final refund'],
] as const;
const money = (value: number) => `₹${value.toFixed(2)}`;

export default function CustomerReturnQuote({ orderId, quantities }: {
  orderId: string; quantities: number[];
}) {
  const [fault, setFault] = useState<Fault>('CUSTOMER_CHOICE');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);
  const request = useRef<AbortController | null>(null);
  // One generation per scenario/request prevents a late response replacing a new quote.
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; request.current?.abort(); }, []);

  function changeFault(value: Fault) {
    generation.current++;
    request.current?.abort();
    setFault(value);
    setQuote(null);
    setError('');
    setLoading(false);
  }

  async function previewQuote() {
    const current = ++generation.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setQuote(null);
    setError('');
    setLoading(true);
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`/api/orders/${encodeURIComponent(orderId)}/after-sale-quote`, {
        method: 'POST', credentials: 'include', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'RETURN', fault, quantities }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('QUOTE_UNAVAILABLE');
      const body = await response.json();
      const value = body.quote;
      if (!value || body.scenarioOnly !== true || body.approved !== false ||
          value.fullReturn !== true || value.fault !== fault || value.currency !== 'INR' ||
          fields.some(([field]) => typeof value[field] !== 'number' ||
            !Number.isFinite(value[field]) || value[field] < 0)) {
        throw new Error('QUOTE_UNAVAILABLE');
      }
      if (generation.current === current) setQuote(value);
    } catch {
      if (generation.current === current) {
        setQuote(null);
        setError('Refund quote unavailable. Saved payment or policy evidence may need review. No refund amount has been estimated.');
      }
    } finally {
      clearTimeout(timeout);
      if (generation.current === current) setLoading(false);
    }
  }

  return (
    <section aria-labelledby="return-quote-title" className="rounded-xl border border-gray-200 p-5" data-testid="return-quote">
      <h2 id="return-quote-title" className="font-semibold text-slate-900">Full return refund quote</h2>
      <p className="mt-2 text-xs leading-5 text-slate-600">
        Scenario preview only. This does not approve eligibility, submit a return or transfer money.
        The return request below remains separate.
      </p>
      <label className="mt-3 block text-sm font-semibold text-slate-700">
        Return scenario
        <select disabled={!ready} value={fault} onChange={(event) => changeFault(event.target.value as Fault)}
          className="mt-1 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-slate-900">
          <option value="CUSTOMER_CHOICE">Customer-choice full return</option>
          <option value="VENDOR_FAULT">Vendor-fault full return</option>
        </select>
      </label>
      <button type="button" onClick={previewQuote} disabled={!ready || loading}
        className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
        {loading ? 'Loading refund quote…' : 'Preview refund quote'}
      </button>
      <div aria-live="polite" aria-busy={loading}>
        {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
        {quote && (
          <dl className="mt-3 space-y-2 text-sm text-slate-800">
            {fields.map(([field, label]) => (
              <div key={field} className="flex justify-between gap-3">
                <dt>{label}</dt><dd data-testid={`return-quote-${field}`} className="font-semibold">{money(quote[field])}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {quote && <p className="mt-3 text-xs leading-5 text-slate-600">
        Actual courier invoices are separate from the customer pickup deduction.
        Finance mapping and GST credit-note treatment are pending. No refund has been issued.
      </p>}
    </section>
  );
}
