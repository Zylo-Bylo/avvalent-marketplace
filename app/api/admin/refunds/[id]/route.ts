import {NextResponse} from 'next/server';
import {requireAdminUser} from '@/lib/admin-auth';
import {returnFailure} from '@/lib/returns';
import {transitionRefund} from '@/lib/refund-transition';
export const runtime='nodejs';
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 if(!await requireAdminUser())return NextResponse.json({error:'Admin access required'},{status:403});
 try{return NextResponse.json({...await transitionRefund((await params).id,await request.json()),providerRefundStatus:'NOT_VERIFIED',providerTransferVerified:false});}
 catch(error){const f=returnFailure(error);return NextResponse.json(f.body,{status:f.status});}
}
