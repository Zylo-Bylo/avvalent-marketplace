import {NextResponse} from 'next/server';
// Obsolete unbound payment entrypoint. Checkout uses saved-order routes.
export async function POST(){return NextResponse.json({error:'Use the authenticated saved-order payment flow.'},{status:410});}
