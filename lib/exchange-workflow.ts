import {bookedCancellationActions,cancellationBlocksProgress,reconcileBookedCancellation,transitionBookedCancellation,type BookedCancellation} from './exchange-cancellation';
import {quoteAfterSale, readCommercialSnapshot, type CommercialSnapshot} from './commercial-policy';

export class ExchangeError extends Error {
  constructor(message:string, public status=409){super(message);}
}
export type ExchangeStatus='REQUESTED'|'APPROVED'|'PICKUP_BOOKED'|'PICKED_UP'|'REPLACEMENT_DISPATCHED'|'REPLACEMENT_DELIVERED'|'COMPLETED'|'REJECTED'|'CANCELLED';
export type ExchangeActor={id:string;role:string;vendorId?:string};
export type CourierLeg={carrier:string;tracking:string;reference:string};
export type ReplacementLine={lineIndex:number;productId:string;sourceVariantId:string|null;variantId:string|null;sourceLabel:string;label:string;sku:string|null;quantity:number;unitPrice:number;vendorBase:number};
export type ReturnQualityCheck={disposition:'RESTOCK'|'QUARANTINE';note:string;actorId:string;at:string};
export type PriceDifference={mode:'SYNTHETIC_ONLY';amount:number;direction:'COLLECT'|'REFUND';status:'PENDING'|'SIMULATED'|'VOIDED'|'SIMULATED_REVERSED';reference?:string;actorId?:string;at?:string};
export function priceDifference(snapshot:CommercialSnapshot,lines:ReplacementLine[]):PriceDifference|undefined {
  const cents=lines.reduce((n,l)=>n+(Math.round(l.unitPrice*100)-Math.round(snapshot.lines[l.lineIndex].policy.customerPrice*100))*l.quantity,0);
  if(!Number.isSafeInteger(cents))throw new ExchangeError('Invalid price difference');
  return cents?{mode:'SYNTHETIC_ONLY',amount:Math.abs(cents)/100,direction:cents>0?'COLLECT':'REFUND',status:'PENDING'}:undefined;
}
export type ExchangeDocument={
  requestedFault:'CUSTOMER_CHOICE'|'VENDOR_FAULT';quantities:number[];reason:string;
  sourceFingerprint:string;sourceSnapshot:CommercialSnapshot;
  charges:{reversePickup:number;replacementDelivery:number;payer:'CUSTOMER'|'VENDOR';total:number;originalFreeDelivery:boolean};
  chargesAccepted:boolean;approval?:{actorId:string;note:string;at:string};
  payment?:{reference:string;amount:number;recordedBy:string;at:string};
  vendorAcknowledgement?:{actorId:string;at:string};pickup?:CourierLeg;replacement?:CourierLeg;
  pickupProof?:string;deliveryProof?:string;completedAt?:string;rejection?:string;
  bookedCancellation?:BookedCancellation;priceDifference?:PriceDifference;cancellation?:{actorId:string;note:string;at:string};
  requiresQualityCheck?:boolean;replacementLines?:ReplacementLine[];qualityCheck?:ReturnQualityCheck;
};
export type ExchangeRecord={id:string;orderId:string;userId:string;vendorId:string;status:ExchangeStatus;version:number;document:ExchangeDocument};
const fail=(message:string,status=409):never=>{throw new ExchangeError(message,status);};
export function exchangeText(value:unknown,label:string,min=1,max=160):string {
  if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||/[\u0000-\u001f]/.test(value))fail(`Invalid ${label}`,400);
  return (value as string).trim();
}
export function createExchangeDocument(input:{snapshot:unknown;fingerprint:string;fault:unknown;quantities:unknown;reason:unknown;chargesAccepted:unknown}):ExchangeDocument {
  const fault=input.fault;
  if(fault!=='CUSTOMER_CHOICE'&&fault!=='VENDOR_FAULT')throw new ExchangeError('Select an exchange responsibility',400);
  if(input.chargesAccepted!==true)fail('Both courier charges must be accepted',400);
  const snapshot=readCommercialSnapshot(input.snapshot);
  const quote=quoteAfterSale(snapshot,{kind:'EXCHANGE',fault,quantities:input.quantities as number[]});
  return {requestedFault:fault,quantities:[...(input.quantities as number[])],reason:exchangeText(input.reason,'exchange reason',10,1000),
    sourceFingerprint:input.fingerprint,sourceSnapshot:snapshot,charges:{reversePickup:quote.reversePickup,replacementDelivery:quote.replacementDelivery,
      payer:input.fault==='CUSTOMER_CHOICE'?'CUSTOMER':'VENDOR',total:quote.reversePickup+quote.replacementDelivery,originalFreeDelivery:snapshot.freeDelivery},chargesAccepted:true,requiresQualityCheck:true};
}
export function canReadExchange(row:ExchangeRecord,actor:ExchangeActor){return actor.role==='ADMIN'||actor.id===row.userId||actor.role==='VENDOR'&&actor.vendorId===row.vendorId;}
export function transitionExchange(row:ExchangeRecord,actor:ExchangeActor,input:Record<string,unknown>,at=new Date().toISOString(),syntheticDifferenceEnabled=false) {
  if(!canReadExchange(row,actor))fail('Exchange not found',404);
  if(input.version!==row.version)fail('Exchange changed. Reload before trying again.');
  const action=exchangeText(input.action,'action');
  const doc=structuredClone(row.document);
  if((doc.priceDifference||doc.bookedCancellation||bookedCancellationActions.has(action))&&!syntheticDifferenceEnabled)fail('Synthetic-only exchange unavailable; real payment/refund/tax posting disabled',403);
  if(bookedCancellationActions.has(action))return transitionBookedCancellation(row,actor,input,at);
  if(cancellationBlocksProgress(doc.bookedCancellation))fail('Cancellation pending or disputed; courier/goods reconciliation required');
  let status=row.status;
  const admin=()=>{if(actor.role!=='ADMIN')fail('Admin approval required',403);};
  const operator=()=>{if(actor.role!=='ADMIN'&&!(actor.role==='VENDOR'&&actor.vendorId===row.vendorId))fail('Assigned Vendor or Admin required',403);};
  const state=(expected:ExchangeStatus)=>{if(row.status!==expected)fail(`Action requires ${expected}`);};
  const leg=():CourierLeg=>({carrier:exchangeText(input.carrier,'courier'),tracking:exchangeText(input.tracking,'tracking number'),reference:exchangeText(input.reference,'booking/dispatch reference')});
  switch(action){
    case 'SIMULATE_PRICE_DIFFERENCE': {
      admin();if(!syntheticDifferenceEnabled)fail('Real payment/refund/tax posting disabled',403);
      const difference=doc.priceDifference;if(!difference||difference.mode!=='SYNTHETIC_ONLY'||difference.status!=='PENDING')throw new ExchangeError('No pending synthetic difference');
      state(difference.direction==='COLLECT'?'APPROVED':'REPLACEMENT_DELIVERED');
      if(input.amount!==difference.amount)fail('Exact difference amount required',400);
      doc.priceDifference={...difference,status:'SIMULATED',reference:exchangeText(input.reference,'synthetic difference reference'),actorId:actor.id,at};break;}
    case 'CANCEL':
      if(actor.id!==row.userId&&actor.role!=='ADMIN')fail('Ordering Customer or Admin required',403);
      if(!['REQUESTED','APPROVED'].includes(row.status))fail('Cancellation after pickup booking requires separate courier/goods review');
      if(doc.priceDifference){if(!syntheticDifferenceEnabled)fail('Synthetic cancellation unavailable',403);doc.priceDifference={...doc.priceDifference,status:doc.priceDifference.status==='SIMULATED'?'SIMULATED_REVERSED':'VOIDED'};}
      if(doc.payment)fail('Recorded courier payment requires separate cancellation/refund review');
      doc.cancellation={actorId:actor.id,note:exchangeText(input.note,'cancellation reason',10,1000),at};status='CANCELLED';break;
    case 'APPROVE':admin();state('REQUESTED');doc.approval={actorId:actor.id,note:exchangeText(input.note,'approval note',10,1000),at};status='APPROVED';break;
    case 'REJECT':admin();state('REQUESTED');doc.rejection=exchangeText(input.note,'rejection reason',10,1000);status='REJECTED';break;
    case 'RECORD_COURIER_PAYMENT':
      admin();state('APPROVED');if(doc.charges.payer!=='CUSTOMER'||doc.payment)fail('Customer courier payment not applicable or already recorded');
      if(input.amount!==doc.charges.total)fail('Verified payment must cover both courier legs',400);
      doc.payment={reference:exchangeText(input.reference,'verified payment receipt'),amount:doc.charges.total,recordedBy:actor.id,at};break;
    case 'ACKNOWLEDGE_VENDOR_CHARGES':
      operator();state('APPROVED');if(doc.charges.payer!=='VENDOR'||doc.vendorAcknowledgement)fail('Vendor charge acknowledgement not applicable or already recorded');
      doc.vendorAcknowledgement={actorId:actor.id,at};break;
    case 'BOOK_PICKUP':
      operator();state('APPROVED');
      if(doc.charges.payer==='CUSTOMER'&&!doc.payment||doc.charges.payer==='VENDOR'&&!doc.vendorAcknowledgement)fail('Courier charges must be cleared or acknowledged before pickup');
      if(doc.priceDifference?.direction==='COLLECT'&&doc.priceDifference.status!=='SIMULATED')fail('Synthetic collection required before pickup');
      doc.pickup=leg();status='PICKUP_BOOKED';break;
    case 'CONFIRM_PICKUP':operator();state('PICKUP_BOOKED');doc.pickupProof=exchangeText(input.reference,'pickup proof');status='PICKED_UP';break;
    case 'RECORD_RETURN_QC':
      operator();state('PICKED_UP');if(doc.qualityCheck)fail('Return quality check already recorded');
      if(input.disposition!=='RESTOCK'&&input.disposition!=='QUARANTINE')fail('Choose QC pass/restock or fail/quarantine',400);
      doc.qualityCheck={disposition:input.disposition as ReturnQualityCheck['disposition'],note:exchangeText(input.note,'QC inspection note',10,1000),actorId:actor.id,at};break;
    case 'DISPATCH_REPLACEMENT':
      operator();state('PICKED_UP');if(doc.requiresQualityCheck&&!doc.qualityCheck)fail('Return quality check required before replacement dispatch');
      doc.replacement=leg();status='REPLACEMENT_DISPATCHED';break;
    case 'CONFIRM_REPLACEMENT_DELIVERY':operator();state('REPLACEMENT_DISPATCHED');doc.deliveryProof=exchangeText(input.reference,'replacement delivery proof');status='REPLACEMENT_DELIVERED';break;
    case 'COMPLETE':
      if(actor.id!==row.userId)fail('Ordering Customer must confirm replacement receipt',403);
      state('REPLACEMENT_DELIVERED');if(doc.priceDifference&&doc.priceDifference.status!=='SIMULATED')fail('Synthetic price difference must be resolved before completion');doc.completedAt=at;status='COMPLETED';break;
    default:fail('Unsupported exchange action',400);
  }
  if(doc.bookedCancellation)doc.bookedCancellation.reconciliation=reconcileBookedCancellation(doc,doc.bookedCancellation);
  return {status,document:doc,action};
}
