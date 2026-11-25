'use client';
import Link from 'next/link';
import {useCallback,useEffect,useState} from 'react';
import ExchangeCard,{type ExchangeView} from '@/components/exchanges/ExchangeCard';
type EligibleOrder={id:string;total:number;lines:{productId:string;variantId:string|null;quantity:number;name:string;sourceLabel:string;sourceUnitPrice:number;replacements:{id:string|null;label:string;unitPrice:number|null;available:number}[]}[];reversePickup:number|null;replacementDelivery:number|null;originalFreeDelivery:boolean};
export default function ExchangesPage(){
 const [synthetic,setSynthetic]=useState(false);
 const [role,setRole]=useState('');const [orders,setOrders]=useState<EligibleOrder[]>([]);const [exchanges,setExchanges]=useState<ExchangeView[]>([]);
 const [orderId,setOrderId]=useState('');const [fault,setFault]=useState('CUSTOMER_CHOICE');const [reason,setReason]=useState('');const [quantities,setQuantities]=useState<number[]>([]);const [accepted,setAccepted]=useState(false);
 const [replacementIds,setReplacementIds]=useState<(string|null)[]>([]);
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');
 const load=useCallback(async()=>{const r=await fetch('/api/exchanges',{cache:'no-store'});const data=await r.json();if(!r.ok)throw Error(data.error);setSynthetic(data.syntheticDifferenceEnabled===true);setRole(data.actor.role);setOrders(data.orders);setExchanges(data.exchanges);},[]);
 useEffect(()=>{void load().catch(e=>setError(e.message));},[load]);
 const selected=orders.find(o=>o.id===orderId);
 const selectionIssues=selected?.lines.flatMap((line,i)=>{
  if(!quantities[i])return [];
  const target=line.replacements.find(r=>r.id===replacementIds[i]);
  if(!target||target.available<quantities[i])return [`${line.name}: selected replacement is unavailable.`];
  if(target.unitPrice===null)return [`${line.name}: replacement price is unavailable.`];
  const difference=Math.round((target.unitPrice-line.sourceUnitPrice)*quantities[i]*100)/100;
  return difference!==0&&!synthetic?[`${line.name}: price difference ${difference>0?'+':''}₹${difference.toFixed(2)} requires review. Collection/refund terms are pending; the original order will not be repriced.`]:[];
 })??[];
 const differenceTotal=selected?.lines.reduce((total,line,i)=>{const target=line.replacements.find(r=>r.id===replacementIds[i]);return total+(target?.unitPrice===null||target?.unitPrice===undefined?0:(Math.round(target.unitPrice*100)-Math.round(line.sourceUnitPrice*100))*(quantities[i]??0));},0)??0;
 async function send(data:Record<string,unknown>){
  setBusy(true);setError('');setNotice('');
  try{const r=await fetch('/api/exchanges',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,requestKey:crypto.randomUUID()})});const body=await r.json();if(!r.ok)throw Error(body.error);await load();setNotice(`Saved: ${body.exchange.status}`);if(data.action==='REQUEST'){setOrderId('');setReason('');setAccepted(false);}}
  catch(e){setError(e instanceof Error?e.message:'Exchange action failed');}finally{setBusy(false);}
 }
 return <main className="mx-auto max-w-4xl space-y-5 p-6">
  <div className="flex justify-between"><h1 className="text-3xl font-bold">Exchanges</h1><Link href="/api/auth/logout?next=/login%3Fnext%3D%252Fexchanges">Sign out</Link></div>
  <p>Signed in as: {role||'Not signed in'}</p>
  {!role&&<Link href="/login?next=/exchanges" className="underline">Sign in to manage exchanges</Link>}
  {error&&<p role="alert" className="rounded border border-red-400 p-3 text-red-800">{error}</p>}
  {notice&&<p role="status" className="rounded bg-green-50 p-3">{notice}</p>}
  {role==='CUSTOMER'&&orders.length>0&&<form className="space-y-3 rounded-xl border p-5" onSubmit={e=>{e.preventDefault();void send({action:'REQUEST',orderId,fault,reason,quantities,replacementVariantIds:replacementIds,chargesAccepted:accepted});}}>
   <h2 className="text-xl font-bold">Request an exchange</h2>
   <label className="block">Delivered order<select value={orderId} required onChange={e=>{const order=orders.find(o=>o.id===e.target.value);setOrderId(e.target.value);setQuantities(order?.lines.map(()=>1)??[]);setReplacementIds(order?.lines.map(l=>l.variantId)??[]);setAccepted(false);}} className="block w-full border p-2"><option value="">Choose order</option>{orders.map(o=><option key={o.id} value={o.id}>{o.id} — ₹{o.total}</option>)}</select></label>
   {selected?.lines.map((line,i)=><div key={`${line.productId}:${line.variantId}:${i}`} className="space-y-2">
    <p>Returning: {line.sourceLabel} — saved unit price ₹{line.sourceUnitPrice.toFixed(2)}</p>
    <label className="block">Units to exchange — {line.name}<input type="number" min={0} max={line.quantity} value={quantities[i]??0} onChange={e=>{setQuantities(old=>old.map((q,j)=>j===i?Number(e.target.value):q));setAccepted(false);}} className="block border p-2"/></label>
    <label className="block">Replacement variant — {line.name}<select value={replacementIds[i]??''} onChange={e=>{setReplacementIds(old=>old.map((id,j)=>j===i?e.target.value||null:id));setAccepted(false);}} className="block w-full border p-2">{line.replacements.map(r=><option key={r.id??'single'} value={r.id??''}>{r.label} — ₹{r.unitPrice??'not set'} — available {r.available}</option>)}</select></label>
   </div>)}
   {synthetic&&selected&&<p>LOCAL SYNTHETIC ONLY: {differenceTotal>=0?'Collect':'Refund'} difference ₹{(Math.abs(differenceTotal)/100).toFixed(2)} separately. No real payment, refund or tax posting. Original order unchanged.</p>}
   {selectionIssues.map(issue=><p key={issue} role="alert" className="text-red-800">{issue}</p>)}
   <label className="block">Exchange responsibility<select value={fault} onChange={e=>{setFault(e.target.value);setAccepted(false);}} className="block border p-2"><option value="CUSTOMER_CHOICE">Customer-choice</option><option value="VENDOR_FAULT">Vendor-fault (subject to approval)</option></select></label>
   <label className="block">Reason<textarea required minLength={10} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)} className="block w-full border p-2"/></label>
   {selected&&<p>Reverse pickup ₹{selected.reversePickup??'not configured'} + replacement delivery ₹{selected.replacementDelivery??'not configured'}; {fault==='CUSTOMER_CHOICE'?'Customer pays':'Vendor pays subject to approval'}. Original {selected.originalFreeDelivery?'free':'paid'} delivery does not waive these charges.</p>}
   <label className="block"><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/> I accept the displayed courier charges, replacement price difference and responsibility, subject to review.</label>
   <button disabled={busy||!accepted||!selected||selectionIssues.length>0||selected.reversePickup===null||selected.replacementDelivery===null} className="rounded bg-indigo-700 px-4 py-2 text-white disabled:opacity-50">Submit exchange request</button>
  </form>}
  {exchanges.map(e=><ExchangeCard key={e.id} exchange={e} role={role} send={send} busy={busy}/>)}
  {role&&exchanges.length===0&&<p>No exchange requests.</p>}
 </main>;
}
