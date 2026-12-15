// Next dev may normalize request.url to localhost while retaining the actual
// HTTP Host (127.0.0.1). Compare the browser Origin to that exact authority;
// do not accept forwarded-host aliases, missing origins or cross-site fetches.
export function sameOriginExchangeRequest(request:Request) {
  const raw=request.headers.get('origin');
  if(!raw||request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return false;
  try{
    const origin=new URL(raw),url=new URL(request.url),host=request.headers.get('host')??url.host;
    return raw===origin.origin&&['http:','https:'].includes(origin.protocol)&&origin.protocol===url.protocol&&origin.host===host&&
      !origin.username&&!origin.password&&(!request.headers.get('sec-fetch-site')||request.headers.get('sec-fetch-site')==='same-origin');
  }catch{return false;}
}
