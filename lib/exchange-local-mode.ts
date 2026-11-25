// This switch authorizes simulation only, never a payment provider operation.
export function localDifferenceMode(env:Record<string,string|undefined>){
  if(env.NODE_ENV!=='development'||env.LOCAL_EXCHANGE_PRICE_DIFFERENCE!=='synthetic-v1')return false;
  try{const u=new URL(env.DATABASE_URL??'');return ['postgres:','postgresql:'].includes(u.protocol)&&u.hostname==='127.0.0.1'&&/^difference_exchange_[0-9]+$/.test(u.pathname.slice(1));}catch{return false;}
}
