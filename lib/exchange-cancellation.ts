import {ExchangeError,exchangeText,type ExchangeActor,type ExchangeDocument,type ExchangeRecord} from './exchange-workflow';

type Outcome='CANCELLED'|'REJECTED'|'TIMEOUT';
type MoneyObservation={eventId:string;kind:'COURIER'|'DIFFERENCE';reference:string;at:string}&({outcome:'SUCCEEDED';collected:number;refunded:number}|{outcome:'REJECTED'|'TIMEOUT';collected:null;refunded:null});
export type BookedCancellation={
  mode:'SYNTHETIC_ONLY';attemptId:string;bookingReference:string;requestedBy:string;reason:string;requestedAt:string;
  state:'PENDING'|'UNKNOWN'|'REJECTED'|'CANCELLED'|'RECONCILIATION_REQUIRED';
  responses:{eventId:string;outcome:Outcome;at:string}[];payments:MoneyObservation[];
  reconciliation:{status:'PENDING_PROVIDER_FINANCE';reason:string;amounts:{kind:MoneyObservation['kind'];recordedCollected:number|null;recordedRefunded:number|null;observedCollected:number|null;observedRefunded:number|null;observedNet:number|null;latestResponse:'SUCCEEDED'|'REJECTED'|'TIMEOUT'|'UNOBSERVED';match:'MATCH_RECORDED'|'MISMATCH_RECORDED'|'UNKNOWN_EXPECTATION'|'UNOBSERVED'}[]};
};
const deny=(message:string,status=409):never=>{throw new ExchangeError(message,status);};
export const bookedCancellationActions=new Set(['REQUEST_BOOKED_CANCELLATION','MOCK_COURIER_CANCELLATION_RESULT','MOCK_CANCELLATION_PAYMENT_OBSERVATION']);
export function cancellationBlocksProgress(c:BookedCancellation|undefined){return !!c&&c.state!=='REJECTED';}
export function reconcileBookedCancellation(document:ExchangeDocument,c:BookedCancellation):BookedCancellation['reconciliation']{
  const difference=document.priceDifference;
  const simulated=difference?.status==='SIMULATED';
  const recordedDifferenceCollected=difference?(simulated&&difference.direction==='COLLECT'?difference.amount:0):0;
  const recordedDifferenceRefunded=difference?(simulated&&difference.direction==='REFUND'?difference.amount:0):0;
  return {status:'PENDING_PROVIDER_FINANCE',reason:'Courier cancellation fees, refund eligibility, settlement allocation and tax treatment are not approved. Observations do not post or reverse money.',amounts:([['COURIER',document.payment?.amount??null,document.payment?0:null],['DIFFERENCE',recordedDifferenceCollected,recordedDifferenceRefunded]] as const).map(([kind,recordedCollected,recordedRefunded])=>{
    const observations=c.payments.filter(p=>p.kind===kind),response=observations.at(-1);
    const known=observations.findLast(p=>p.outcome==='SUCCEEDED'),last=known?.outcome==='SUCCEEDED'?known:undefined;
    const observedCollected=last?.collected??null,observedRefunded=last?.refunded??null;
    return {kind,latestResponse:response?.outcome??'UNOBSERVED',recordedCollected,recordedRefunded,observedCollected,observedRefunded,observedNet:last?(Math.round(last.collected*100)-Math.round(last.refunded*100))/100:null,
      match:!last?'UNOBSERVED':recordedCollected===null||recordedRefunded===null?'UNKNOWN_EXPECTATION':recordedCollected===observedCollected&&recordedRefunded===observedRefunded?'MATCH_RECORDED':'MISMATCH_RECORDED'};
  })};
}
// Mock responses are admitted only via the authenticated local Admin action. This is
// not a public webhook endpoint or evidence of any live provider signature validation.
export function transitionBookedCancellation(row:ExchangeRecord,actor:ExchangeActor,input:Record<string,unknown>,at:string){
  const doc=structuredClone(row.document),action=String(input.action);let status=row.status;
  if(action==='REQUEST_BOOKED_CANCELLATION'){
    if(actor.id!==row.userId&&actor.role!=='ADMIN')deny('Ordering Customer or Admin required',403);
    if(row.status!=='PICKUP_BOOKED'||!doc.pickup)deny('Booked pickup before physical collection required');
    if(doc.bookedCancellation)deny('Cancellation attempt already exists; reconcile it without retrying');
    const c:BookedCancellation={mode:'SYNTHETIC_ONLY',attemptId:exchangeText(input.requestKey,'cancellation attempt key',8,100),bookingReference:doc.pickup!.reference,requestedBy:actor.id,
      reason:exchangeText(input.note,'cancellation reason',10,1000),requestedAt:at,state:'PENDING',responses:[],payments:[],reconciliation:{status:'PENDING_PROVIDER_FINANCE',reason:'',amounts:[]}};
    c.reconciliation=reconcileBookedCancellation(doc,c);doc.bookedCancellation=c;
  }else{
    if(actor.role!=='ADMIN')deny('Local mock responses require Admin',403);
    const c=doc.bookedCancellation;if(!c)throw new ExchangeError('No cancellation attempt');
    if(input.attemptId!==c.attemptId||input.bookingReference!==c.bookingReference)deny('Cancellation attempt/booking mismatch',400);
    const eventId=exchangeText(input.eventId,'mock event ID',8,100);
    if(c.responses.some(e=>e.eventId===eventId)||c.payments.some(e=>e.eventId===eventId))deny('Mock event already recorded; duplicate or conflicting replay rejected');
    if(c.responses.length+c.payments.length>=32)deny('Cancellation evidence limit reached; manual review required');
    if(action==='MOCK_COURIER_CANCELLATION_RESULT'){
      if(!['CANCELLED','REJECTED','TIMEOUT'].includes(String(input.outcome)))deny('Invalid mock courier result',400);
      const outcome=input.outcome as Outcome;
      c.responses.push({eventId,outcome,at});
      const definitive=c.responses.filter(e=>e.outcome!=='TIMEOUT');
      const conflict=definitive.some(e=>e.outcome!==outcome)&&outcome!=='TIMEOUT';
      // A late timeout never undoes a definitive result. A contradictory definitive
      // result is retained for reconciliation, without reopening or undoing stock.
      if(conflict||c.state==='RECONCILIATION_REQUIRED')c.state='RECONCILIATION_REQUIRED';
      else if(outcome==='TIMEOUT'){if(!definitive.length)c.state='UNKNOWN';}
      else if(outcome==='REJECTED')c.state='REJECTED';
      else if(row.status==='PICKUP_BOOKED'){
        c.state='CANCELLED';status='CANCELLED';
        doc.cancellation={actorId:actor.id,note:'Mock courier confirmed booked pickup cancellation; financial reconciliation pending',at};
      }else if(row.status==='CANCELLED')c.state='CANCELLED';
      else c.state='RECONCILIATION_REQUIRED';
    }else if(action==='MOCK_CANCELLATION_PAYMENT_OBSERVATION'){
      if(input.kind!=='COURIER'&&input.kind!=='DIFFERENCE')deny('Invalid payment observation kind',400);
      const amount=(value:unknown)=>{
        if(typeof value!=='number'||!Number.isFinite(value)||value<0||!Number.isSafeInteger(Math.round(value*100))||Math.abs(value*100-Math.round(value*100))>1e-6)throw new ExchangeError('Use nonnegative whole-paise mock amounts',400);
        return value;
      };
      // Cumulative totals, not transaction deltas. Never add duplicate observations
      // or net different payment streams against each other. Totals cannot regress.
      if(!['SUCCEEDED','REJECTED','TIMEOUT'].includes(String(input.outcome)))deny('Invalid mock payment result',400);
      const evidence={eventId,kind:input.kind as MoneyObservation['kind'],reference:exchangeText(input.reference,'mock payment reference'),at};
      if(input.outcome==='SUCCEEDED'){
        const collected=amount(input.collected),refunded=amount(input.refunded);
        const known=c.payments.findLast(p=>p.kind===input.kind&&p.outcome==='SUCCEEDED'),prior=known?.outcome==='SUCCEEDED'?known:undefined;
        if(prior&&(collected<prior.collected||refunded<prior.refunded))deny('Out-of-order payment totals require separate reconciliation');
        c.payments.push({...evidence,outcome:'SUCCEEDED',collected,refunded});
      }else{
        if(input.collected!==undefined||input.refunded!==undefined)deny('Failed/unknown payment cannot assert settled amounts',400);
        c.payments.push({...evidence,outcome:input.outcome as 'REJECTED'|'TIMEOUT',collected:null,refunded:null});
      }
    }else deny('Unsupported cancellation action',400);
    c.reconciliation=reconcileBookedCancellation(doc,c);
  }
  return {status,document:doc,action};
}
