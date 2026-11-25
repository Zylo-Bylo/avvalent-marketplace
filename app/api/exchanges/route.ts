import {NextResponse} from 'next/server';
import {getAuthSession} from '@/lib/session-cookies';
import {prisma} from '@/lib/prisma';
import {syntheticDifferenceEnabled,exchangeActor,listExchanges,requestExchange,advanceExchange} from '@/lib/exchanges';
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
    const orders=actor.role==='CUSTOMER'?await prisma.order.findMany({where:{userId:actor.id,status:'DELIVERED'},include:{items:{select:{productId:true,quantity:true,product:{select:{name:true,price:true,inventory:true,inventories:{select:{availableStock:true}},variants:{select:{id:true,sizeLabel:true,color:true,sku:true,price:true,stockQuantity:true,status:true}}}}}}},orderBy:{createdAt:'desc'},take:50}):[];
    const eligible=orders.filter(o=>o.commercialSnapshot&&!exchanges.some(e=>e.orderId===o.id)).flatMap(o=>{
      try{const s=readCommercialSnapshot(o.commercialSnapshot);return [{id:o.id,total:o.totalAmount,lines:s.lines.map(l=>{
        const product=o.items.find(i=>i.productId===l.productId)?.product;
        const variants=product?.variants??[];const source=variants.find(v=>v.id===l.variantId);
        const available=Math.min(product?.inventory??0,product?.inventories[0]?.availableStock??0);
        return {productId:l.productId,variantId:l.variantId,quantity:l.quantity,name:product?.name??l.productId,sourceLabel:source?[source.sizeLabel,source.color,source.sku].filter(Boolean).join(' / '):'Single pack',sourceUnitPrice:l.policy.customerPrice,
          replacements:variants.length?variants.map(v=>({id:v.id,label:[v.sizeLabel,v.color,v.sku].filter(Boolean).join(' / '),unitPrice:v.price??product!.price,available:['IN_STOCK','LOW_STOCK'].includes(v.status)?Math.min(available,v.stockQuantity):0})):[{id:null,label:'Single pack',unitPrice:product?.price??null,available}]};
      }),reversePickup:s.lines[0].policy.reversePickup,replacementDelivery:s.lines[0].policy.replacementDelivery,originalFreeDelivery:s.freeDelivery}];}catch{return [];}
    });
    return NextResponse.json({syntheticDifferenceEnabled:syntheticDifferenceEnabled(),actor:{role:actor.role,id:actor.id},exchanges,orders:eligible},{headers:{'Cache-Control':'private, no-store'}});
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
