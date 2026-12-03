import {NextResponse} from 'next/server';
import {prisma} from '@/lib/prisma';
import {getAuthSession} from '@/lib/session-cookies';
import {CommercialPolicyError, readCommercialSnapshot, quoteAfterSale} from '@/lib/commercial-policy';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
  const session=await getAuthSession();
  if(!session)return NextResponse.json({error:'Unauthorized'},{status:401});
  const {id}=await params;
  const order=await prisma.order.findUnique({where:{id},select:{userId:true,commercialSnapshot:true}});
  if(!order||order.userId!==session.userId&&session.role!=='ADMIN')return NextResponse.json({error:'Order not found'},{status:404});
  try{
    const body=await request.json();
    const quote=quoteAfterSale(readCommercialSnapshot(order.commercialSnapshot),body);
    // Quote only. Customer-selected fault is a scenario, never an approval.
    const {vendorPackagingLoss,marketplaceFeeReversal,...customerQuote}=quote;
    return NextResponse.json({quote:session.role==='ADMIN'?quote:customerQuote,scenarioOnly:true,approved:false});
  }catch(e){return NextResponse.json({error:e instanceof CommercialPolicyError?e.message:'Quote unavailable'},{status:409});}
}
