import {NextRequest,NextResponse} from 'next/server';
import {productionReleaseReview,productionGatewayReadOnly,releaseReviewAuthorized} from '@/lib/production-release-review';
import {inspectProductionReleaseRole} from '@/lib/prisma';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow'};
export async function GET(request:NextRequest){
 if(!releaseReviewAuthorized(request.headers.get('authorization'),request.nextUrl.hostname))return new NextResponse(null,{status:404,headers});
 try{const binding=productionReleaseReview();if(!binding)throw Error('PRODUCTION_RELEASE_BINDING_UNVERIFIED');const gateway=await productionGatewayReadOnly();const evidence=await inspectProductionReleaseRole(request.headers.get('authorization'),request.nextUrl.hostname);return NextResponse.json({status:'PRODUCTION_MATCH',stagingExclusion:'STAGING_EXCLUDED',binding,gateway,evidence},{headers});}
 catch{return NextResponse.json({status:'UNVERIFIED',category:'PRODUCTION_RELEASE_REVIEW_BLOCKED'},{status:503,headers});}
}
