import {NextResponse} from 'next/server';
import {getAuthSession} from '@/lib/session-cookies';
import {prisma} from '@/lib/prisma';
import {exchangeActor,listExchanges,requestExchange,advanceExchange} from '@/lib/exchanges';
import {ExchangeError} from '@/lib/exchange-workflow';
import {CommercialPolicyError,readCommercialSnapshot} from '@/lib/commercial-policy';
import {sameOriginExchangeRequest} from '@/lib/exchange-http';

function failure(error:unknown){
  if(error instanceof ExchangeError)return NextResponse.json({error:error.message},{status:error.status});
  if(error instanceof CommercialPolicyError)return NextResponse.json({error:error.message},{status:409});
  const e=error as {code?:string;meta?:{code?:string}};
  if(e?.meta?.code==='42P01')return NextResponse.json({error:'EXCHANGE_MIGRATION_REQUIRED'},{status:503});
  return NextResponse.json({error:'Exchange operation could not be completed. Reload before retrying.'},{status:409});
}
export async function GET(){
  try{
    const session=await getAuthSession();if(!session)return NextResponse.json({error:'Unauthorized'},{status:401});
    const actor=await exchangeActor(session.userId);
    const exchanges=await listExchanges(actor);
    const orders=actor.role==='CUSTOMER'?await prisma.order.findMany({where:{userId:actor.id,status:'DELIVERED'},include:{items:{select:{productId:true,quantity:true,product:{select:{name:true}}}}},orderBy:{createdAt:'desc'},take:50}):[];
    const eligible=orders.filter(o=>o.commercialSnapshot&&!exchanges.some(e=>e.orderId===o.id)).flatMap(o=>{
      try{const s=readCommercialSnapshot(o.commercialSnapshot);return [{id:o.id,total:o.totalAmount,lines:s.lines.map(l=>({productId:l.productId,variantId:l.variantId,quantity:l.quantity,name:o.items.find(i=>i.productId===l.productId)?.product.name??l.productId})),reversePickup:s.lines[0].policy.reversePickup,replacementDelivery:s.lines[0].policy.replacementDelivery,originalFreeDelivery:s.freeDelivery}];}catch{return [];}
    });
    return NextResponse.json({actor:{role:actor.role,id:actor.id},exchanges,orders:eligible},{headers:{'Cache-Control':'private, no-store'}});
  }catch(e){return failure(e);}
}
export async function POST(request:Request){
  try{
    if(!sameOriginExchangeRequest(request))return NextResponse.json({error:'Same-origin JSON request required'},{status:403});
    const session=await getAuthSession();if(!session)return NextResponse.json({error:'Unauthorized'},{status:401});
    const actor=await exchangeActor(session.userId);const body=await request.json();
    const exchange=body.action==='REQUEST'?await requestExchange(actor,body):await advanceExchange(actor,String(body.id??''),body);
    return NextResponse.json({exchange},{status:body.action==='REQUEST'?201:200});
  }catch(e){return failure(e);}
}
