'use client';
import {useState} from 'react';
import type {BookedCancellation} from '@/lib/exchange-cancellation';
import type {PriceDifference} from '@/lib/exchange-workflow';
const eventTime=(value:string)=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'medium'}).format(new Date(value));

export type ExchangeView={id:string;orderId:string;status:string;version:number;fault:string;reason:string;quantities:number[];
 charges:{reversePickup:number;replacementDelivery:number;payer:string;total:number;originalFreeDelivery:boolean};
 payment?:{reference:string;amount:number};vendorAcknowledgement?:unknown;approval?:{note:string};pickup?:{carrier:string;tracking:string;reference:string};replacement?:{carrier:string;tracking:string;reference:string};pickupProof?:string;deliveryProof?:string;completedAt?:string;rejection?:string;
 bookedCancellation?:BookedCancellation;progressBlocked?:boolean;localCancellationEnabled?:boolean;priceDifference?:PriceDifference;cancellation?:{note:string};
 requiresQualityCheck?:boolean;qualityCheck?:{disposition:'RESTOCK'|'QUARANTINE';note:string;at:string};
 replacementLines?:{sourceLabel:string;label:string;sku:string|null;quantity:number;unitPrice:number}[];
 events?:{version:number;action:string;createdAt:string}[]};
export default function ExchangeCard({exchange:e,role,send,busy}:{exchange:ExchangeView;role:string;send:(data:Record<string,unknown>)=>Promise<void>;busy:boolean}){
 const [note,setNote]=useState('');const [carrier,setCarrier]=useState('');const [tracking,setTracking]=useState('');const [reference,setReference]=useState('');
 const [disposition,setDisposition]=useState('');
 const operator=role==='ADMIN'||role==='VENDOR';
 async function act(action:string){await send({id:e.id,version:e.version,action,note,carrier,tracking,reference,disposition,amount:action==='SIMULATE_PRICE_DIFFERENCE'?e.priceDifference?.amount:e.charges.total});}
 const button=(label:string,action:string)=><button type="button" disabled={busy||e.progressBlocked} onClick={()=>void act(action)} className="rounded bg-indigo-700 px-3 py-2 text-white disabled:opacity-50">{label}</button>;
 return <article className="space-y-4 rounded-xl border bg-white p-5" aria-label={`Exchange for ${e.orderId}`}>
  <h2 className="text-xl font-bold">Order {e.orderId}</h2><p>Exchange {e.id}</p>
  <p><strong>Status: {e.status}</strong> · {e.fault==='CUSTOMER_CHOICE'?'Customer-choice':'Vendor-fault'}</p>
  <p>{e.reason}</p><p>Units: {e.quantities.join(', ')}</p>
  {e.replacementLines?.map((line,i)=><p key={i}>Returning {line.sourceLabel} → sending {line.label}; {line.quantity} unit(s), saved replacement price ₹{line.unitPrice.toFixed(2)}</p>)}
  <dl className="grid grid-cols-2 gap-2">
   <dt>Reverse pickup</dt><dd>₹{e.charges.reversePickup.toFixed(2)}</dd>
   <dt>Replacement delivery</dt><dd>₹{e.charges.replacementDelivery.toFixed(2)}</dd>
   <dt>{e.charges.payer==='CUSTOMER'?'Customer pays':'Vendor pays'}</dt><dd>₹{e.charges.total.toFixed(2)}</dd>
  </dl>
  <p>Original delivery: {e.charges.originalFreeDelivery?'Free':'Paid'}. Exchange courier charges are separate.</p>
  {e.bookedCancellation&&<section aria-label="Booked cancellation reconciliation" className="rounded border border-amber-600 p-3"><h3>LOCAL MOCK cancellation: {e.bookedCancellation.state}</h3><p>{e.bookedCancellation.reconciliation.status}: {e.bookedCancellation.reconciliation.reason}</p>
   <table><caption>Separate cumulative payment observations; no money posted</caption><thead><tr><th>Stream</th><th>Recorded collected / refunded</th><th>Observed collected / refunded</th><th>Latest mock response / Match</th></tr></thead><tbody>{e.bookedCancellation.reconciliation.amounts.map(a=><tr key={a.kind}><td>{a.kind}</td><td>{a.recordedCollected??'Unknown'} / {a.recordedRefunded??'Unknown'}</td><td>{a.observedCollected??'Unobserved'} / {a.observedRefunded??'Unobserved'}</td><td>{a.latestResponse} / {a.match}</td></tr>)}</tbody></table>
   {e.progressBlocked&&<p>Shipping progression paused. No automatic stock, refund, charge or tax adjustment.</p>}
  </section>}
  {e.localCancellationEnabled&&(role==='CUSTOMER'||role==='ADMIN')&&e.status==='PICKUP_BOOKED'&&!e.bookedCancellation&&<div><label>Booked cancellation reason<textarea value={note} onChange={v=>setNote(v.target.value)} className="block w-full border p-2"/></label>{button('Request local mock booking cancellation','REQUEST_BOOKED_CANCELLATION')}</div>}
  {e.priceDifference&&<div className="rounded border p-3"><p>LOCAL SYNTHETIC ONLY — {e.priceDifference.direction==='COLLECT'?'Collect':'Refund'} price difference ₹{e.priceDifference.amount.toFixed(2)}: {e.priceDifference.status}</p><p>No real payment, refund or tax posting. Original order and settlement unchanged.</p>
   {role==='ADMIN'&&e.priceDifference.status==='PENDING'&&((e.priceDifference.direction==='COLLECT'&&e.status==='APPROVED')||(e.priceDifference.direction==='REFUND'&&e.status==='REPLACEMENT_DELIVERED'))&&<div><label>Synthetic difference reference<input value={reference} onChange={v=>setReference(v.target.value)} className="block border p-2"/></label>{button('Simulate '+(e.priceDifference.direction==='COLLECT'?'collection':'refund'),'SIMULATE_PRICE_DIFFERENCE')}</div>}
  </div>}
  {(role==='CUSTOMER'||role==='ADMIN')&&['REQUESTED','APPROVED'].includes(e.status)&&!e.payment&&<div><label>Cancellation reason<textarea value={note} onChange={v=>setNote(v.target.value)} className="block w-full border p-2"/></label>{button('Cancel exchange','CANCEL')}</div>}
  {e.cancellation&&<p>Cancelled: {e.cancellation.note}. No replacement stock dispatched.</p>}
  {e.approval&&<p>Approval: {e.approval.note}</p>}
  {e.payment&&<p>Verified courier payment receipt: {e.payment.reference} — ₹{e.payment.amount.toFixed(2)}</p>}
  {Boolean(e.vendorAcknowledgement)&&<p>Vendor courier responsibility acknowledged.</p>}
  {e.pickup&&<p>Pickup tracking: {e.pickup.carrier} / {e.pickup.tracking} / {e.pickup.reference}</p>}
  {e.pickupProof&&<p>Pickup confirmed: {e.pickupProof}</p>}
  {e.qualityCheck&&<p>Return QC: {e.qualityCheck.disposition==='RESTOCK'?'PASS — source units restocked':'FAIL — source units quarantined, not restocked'}. {e.qualityCheck.note} — {eventTime(e.qualityCheck.at)} IST</p>}
  {e.replacement&&<p>Replacement tracking: {e.replacement.carrier} / {e.replacement.tracking} / {e.replacement.reference}</p>}
  {e.deliveryProof&&<p>Replacement delivery proof: {e.deliveryProof}</p>}
  {e.rejection&&<p>Rejection: {e.rejection}</p>}
  {role==='ADMIN'&&e.status==='REQUESTED'&&<div className="space-y-2">
   <label className="block">Approval or rejection note<textarea value={note} onChange={v=>setNote(v.target.value)} className="block w-full border p-2"/></label>
   <div className="flex gap-2">{button('Approve exchange','APPROVE')}{button('Reject exchange','REJECT')}</div>
  </div>}
  {role==='ADMIN'&&e.status==='APPROVED'&&e.charges.payer==='CUSTOMER'&&!e.payment&&<div>
   <label className="block">Verified courier payment receipt<input value={reference} onChange={v=>setReference(v.target.value)} className="block border p-2"/></label>
   <p>Record only an already verified payment covering ₹{e.charges.total.toFixed(2)}. This does not collect a payment.</p>
   {button('Record verified courier payment','RECORD_COURIER_PAYMENT')}
  </div>}
  {operator&&e.status==='APPROVED'&&e.charges.payer==='VENDOR'&&!e.vendorAcknowledgement&&button('Acknowledge Vendor courier charges','ACKNOWLEDGE_VENDOR_CHARGES')}
  {operator&&e.status==='PICKED_UP'&&e.requiresQualityCheck&&!e.qualityCheck&&<div className="space-y-2">
   <label className="block">Return QC result<select value={disposition} onChange={v=>setDisposition(v.target.value)} className="block border p-2"><option value="">Choose inspection outcome</option><option value="RESTOCK">PASS — restock returned source variant</option><option value="QUARANTINE">FAIL — quarantine; do not restock</option></select></label>
   <label className="block">QC inspection note<textarea value={note} onChange={v=>setNote(v.target.value)} className="block w-full border p-2"/></label>
   {button('Record return QC','RECORD_RETURN_QC')}
  </div>}
  {operator&&((e.status==='APPROVED'&&(e.payment||e.vendorAcknowledgement))||e.status==='PICKED_UP'&&(!e.requiresQualityCheck||e.qualityCheck))&&<div className="space-y-2">
   <label className="block">Courier<input value={carrier} onChange={v=>setCarrier(v.target.value)} className="block border p-2"/></label>
   <label className="block">Tracking number<input value={tracking} onChange={v=>setTracking(v.target.value)} className="block border p-2"/></label>
   <label className="block">Booking or dispatch reference<input value={reference} onChange={v=>setReference(v.target.value)} className="block border p-2"/></label>
   {e.status==='APPROVED'?button('Book pickup','BOOK_PICKUP'):button('Dispatch replacement','DISPATCH_REPLACEMENT')}
  </div>}
  {operator&&(e.status==='PICKUP_BOOKED'||e.status==='REPLACEMENT_DISPATCHED')&&<div>
   <label className="block">{e.status==='PICKUP_BOOKED'?'Pickup proof reference':'Replacement delivery proof reference'}<input value={reference} onChange={v=>setReference(v.target.value)} className="block border p-2"/></label>
   {e.status==='PICKUP_BOOKED'?button('Confirm pickup','CONFIRM_PICKUP'):button('Confirm replacement delivery','CONFIRM_REPLACEMENT_DELIVERY')}
  </div>}
  {role==='CUSTOMER'&&e.status==='REPLACEMENT_DELIVERED'&&button('Confirm received and complete exchange','COMPLETE')}
  {e.completedAt&&<p>Customer confirmed completion: {eventTime(e.completedAt)} IST</p>}
  <details><summary>Exchange history (IST)</summary><ol>{e.events?.map(event=><li key={event.version}>{event.action} — {eventTime(event.createdAt)} IST</li>)}</ol></details>
 </article>;
}
