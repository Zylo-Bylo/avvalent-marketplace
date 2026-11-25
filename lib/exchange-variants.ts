import type {CommercialSnapshot} from './commercial-policy';
import {ExchangeError,type ReplacementLine} from './exchange-workflow';
type Product={id:string;vendorId:string;price:number;vendorPrice:number|null;inventory:number};
type Variant={id:string;productId:string;price:number|null;vendorPrice:number|null;sku:string|null;sizeLabel:string|null;color:string|null;stockQuantity:number;status:string};
const label=(v:Variant|undefined)=>v?[v.sizeLabel,v.color,v.sku].filter(Boolean).join(' / '):'Single pack';
export function admitReplacementLines(snapshot:CommercialSnapshot,quantities:number[],requested:unknown,products:Product[],variants:Variant[],allowSyntheticDifference=false):ReplacementLine[]{
  if(!Array.isArray(quantities)||quantities.length!==snapshot.lines.length||quantities.some((q,i)=>!Number.isSafeInteger(q)||q<0||q>snapshot.lines[i].quantity)||!quantities.some(q=>q>0))throw new ExchangeError('Invalid exchange quantities',400);
  if(requested!==undefined&&(!Array.isArray(requested)||requested.length!==snapshot.lines.length))throw new ExchangeError('Replacement selection must match order lines',400);
  const result:ReplacementLine[]=[];
  snapshot.lines.forEach((line,i)=>{
    const quantity=quantities[i];if(!quantity)return;
    const product=products.find(p=>p.id===line.productId&&p.vendorId===snapshot.vendorId);
    if(!product)throw new ExchangeError('Replacement product is unavailable');
    const id=requested===undefined?line.variantId:(requested as unknown[])[i];
    if(id!==null&&typeof id!=='string')throw new ExchangeError('Invalid replacement variant',400);
    const target=id===null?undefined:variants.find(v=>v.id===id&&v.productId===line.productId);
    const original=line.variantId?variants.find(v=>v.id===line.variantId&&v.productId===line.productId):undefined;
    if(line.variantId&&!target||id!==null&&!target||id===null&&variants.some(v=>v.productId===line.productId))throw new ExchangeError('Choose a valid variant of the same product',400);
    if(product.inventory<quantity||target&&(target.stockQuantity<quantity||!['IN_STOCK','LOW_STOCK'].includes(target.status)))throw new ExchangeError('Selected replacement variant is unavailable');
    const unitPrice=target?.price??product.price;
    if(!Number.isFinite(unitPrice)||unitPrice<0)throw new ExchangeError('Invalid replacement price');
    if(!allowSyntheticDifference&&Math.abs(unitPrice-line.policy.customerPrice)>0.005)throw new ExchangeError('PRICE_DIFFERENCE_REVIEW_REQUIRED: real collection/refund disabled; original order unchanged.');
    const vendorBase=target?.vendorPrice??product.vendorPrice;
    if(vendorBase===null||!Number.isFinite(vendorBase)||Math.abs(vendorBase-line.policy.vendorBaseGstInclusive)>0.005)throw new ExchangeError('REPLACEMENT_FINANCIAL_MAPPING_REVIEW_REQUIRED');
    result.push({lineIndex:i,productId:line.productId,sourceVariantId:line.variantId,variantId:target?.id??null,sourceLabel:label(original),label:label(target),sku:target?.sku??null,quantity,unitPrice,vendorBase});
  });
  const totals=new Map<string,number>();
  for(const line of result){const key=line.variantId??line.productId;totals.set(key,(totals.get(key)??0)+line.quantity);}
  for(const [key,q]of totals){const variant=variants.find(v=>v.id===key);const product=products.find(p=>p.id===key);if((variant?.stockQuantity??product?.inventory??0)<q)throw new ExchangeError('Selected replacement variant is unavailable');}
  for(const product of products){if(result.filter(l=>l.productId===product.id).reduce((sum,l)=>sum+l.quantity,0)>product.inventory)throw new ExchangeError('Replacement product stock unavailable');}
  return result;
}
