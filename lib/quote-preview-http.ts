import {NextResponse} from 'next/server';
import {previewRequestFailure,quotePreviewRequested} from './quote-preview-policy';
export function quotePreviewRequestBlock(request:Request){const f=previewRequestFailure(request);return f?NextResponse.json({error:f.code},{status:f.status,headers:{'Cache-Control':'no-store'}}):null;}
export function quotePreviewWriteBlock(){return quotePreviewRequested()?NextResponse.json({error:'QUOTE_PREVIEW_WRITE_BLOCKED'},{status:403,headers:{'Cache-Control':'no-store'}}):null;}
