import {quotePreviewWriteBlock} from '@/lib/quote-preview-http';
import {NextResponse} from 'next/server';
import {requireAdminApiUser} from '@/lib/admin-auth';
import {returnFailure} from '@/lib/returns';
import {transitionRefund} from '@/lib/refund-transition';
export const runtime='nodejs';
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 const blocked=quotePreviewWriteBlock();if(blocked)return blocked;
 const auth=await requireAdminApiUser();if(auth.response)return auth.response;
 try{return NextResponse.json({...await transitionRefund((await params).id,await request.json()),providerRefundStatus:'NOT_VERIFIED',providerTransferVerified:false});}
 catch(error){const f=returnFailure(error);return NextResponse.json(f.body,{status:f.status});}
}
