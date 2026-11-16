import {NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {getAuthSession} from '@/lib/session-cookies';
import {getVariantsForProducts} from '@/lib/variants';
import {commercialCheckoutQuotes} from '@/lib/checkout-commercial';
import {CommercialPolicyError, roundMoney} from '@/lib/commercial-policy';

export async function POST(request:Request){
  if(!await getAuthSession())return NextResponse.json({error:'Unauthorized'},{status:401});
  try{
    const {items}=await request.json();
    if(!Array.isArray(items)||!items.length||items.length>100)return NextResponse.json({error:'Invalid cart'},{status:400});
    const ids=[...new Set<string>(items.map(i=>String(i.productId??i.id)))];
    const products=await prisma.product.findMany({where:{id:{in:ids}},include:{vendor:true}});
    if(products.length!==ids.length)return NextResponse.json({error:'Product unavailable'},{status:400});
    const variants=items.some(i=>i.variantId)?await getVariantsForProducts(ids):[];
    const quotes=commercialCheckoutQuotes(items,products,variants);
    const vendors=[...quotes].map(([vendorId,q])=>{
      const subtotal=q?.productSubtotal??roundMoney(items.filter(i=>products.some(p=>p.id===String(i.productId??i.id)&&p.vendorId===vendorId)).reduce((s,i)=>{
        const p=products.find(p=>p.id===String(i.productId??i.id))!;
        const v=variants.find(v=>v.id===i.variantId&&v.productId===p.id);
        return s+(v?.price??p.price)*i.quantity;
      },0));
      // Deliberately expose only customer-facing values, no vendor base/fees.
      return {vendorId,productSubtotal:subtotal,deliveryCharge:q?.deliveryCharge??0,freeDelivery:q?.freeDelivery??null,total:q?.total??subtotal};
    });
    return NextResponse.json({vendors,productSubtotal:roundMoney(vendors.reduce((s,v)=>s+v.productSubtotal,0)),total:roundMoney(vendors.reduce((s,v)=>s+v.total,0)),deliveryCharge:roundMoney(vendors.reduce((s,v)=>s+v.deliveryCharge,0))});
  }catch(e){return NextResponse.json({error:e instanceof CommercialPolicyError?e.message:'Quote unavailable'},{status:400});}
}
