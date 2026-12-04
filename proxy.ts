import { NextRequest, NextResponse } from 'next/server';
import {quotePreviewRequestBlock} from '@/lib/quote-preview-http';
export function proxy(request:NextRequest){const blocked=quotePreviewRequestBlock(request);if(blocked)return blocked;
 if(request.nextUrl.hostname==='www.zylo-buylo.com'){const url=request.nextUrl.clone();url.hostname='zylo-buylo.com';return NextResponse.redirect(url,308);}return NextResponse.next();}
export const config={matcher:'/:path*'};
