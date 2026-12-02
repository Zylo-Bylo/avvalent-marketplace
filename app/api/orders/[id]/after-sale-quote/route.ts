import {NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {getAuthSession} from '@/lib/session-cookies';
import {CommercialPolicyError, readCommercialSnapshot, quoteAfterSale} from '@/lib/commercial-policy';
import {quoteFullReturn} from '@/lib/full-return-refund';
import {readFullReturnPayment} from '@/lib/full-return-payment';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  const session=await getAuthSession();
  if(!session)return NextResponse.json({error:'Unauthorized'},{status:401});
  const {id}=await params;
  const order=await prisma.order.findUnique({where:{id},select:{id:true,userId:true,vendorId:true,status:true,paymentMethod:true,paymentId:true,totalAmount:true,commercialSnapshot:true}});
  if(!order||order.userId!==session.userId&&session.role!=='ADMIN')return NextResponse.json({error:'Order not found'},{status:404});
  try{
    const body=await request.json();
    const saved=readCommercialSnapshot(order.commercialSnapshot);
    const fullReturn=body.kind==='RETURN'&&Array.isArray(body.quantities)&&body.quantities.length===saved.lines.length&&body.quantities.every((q:unknown,i:number)=>q===saved.lines[i].quantity);
    const quote=fullReturn
      ? quoteFullReturn(order,await readFullReturnPayment(order.id),body.fault)
      : quoteAfterSale(saved,body);
    // Quote only. Customer-selected fault is a scenario, never an approval.
    const {vendorPackagingLoss,marketplaceFeeReversal,...customerQuote}=quote;
    return NextResponse.json({quote:session.role==='ADMIN'?quote:customerQuote,scenarioOnly:true,approved:false});
  }catch(e){return NextResponse.json({error:e instanceof CommercialPolicyError?e.message:'Quote unavailable'},{status:409});}
}
