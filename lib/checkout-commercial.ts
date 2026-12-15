import {CommercialPolicyError, policyForProduct, quoteCommercialOrder, type CommercialSnapshot} from './commercial-policy';

type Item={id:string|number;productId?:string|number;variantId?:string|null;quantity:number};
type Product={id:string;vendorId:string;price:number;vendor:{metadata?:unknown}};
type Variant={id:string;productId:string;price:number|null;vendorPrice?:number|null};
export function commercialCheckoutQuotes(items:Item[],products:Product[],variants:Variant[]) {
  const quotes=new Map<string,CommercialSnapshot|null>();
  for(const vendorId of new Set(products.map(p=>p.vendorId))){
    const vendorItems=items.filter(i=>products.some(p=>p.id===String(i.productId??i.id)&&p.vendorId===vendorId));
    const lines=vendorItems.map(item=>{
      if(!Number.isSafeInteger(item.quantity)||item.quantity<1)throw new CommercialPolicyError('Invalid quantity');
      const product=products.find(p=>p.id===String(item.productId??item.id))!;
      const variant=item.variantId?variants.find(v=>v.id===item.variantId&&v.productId===product.id):null;
      if(item.variantId&&!variant)throw new CommercialPolicyError('Variant does not belong to product');
      const policy=policyForProduct(product.vendor.metadata,vendorId,product.id);
      if(policy&&((variant?.price??product.price)!==policy.customerPrice||variant?.vendorPrice!=null&&variant.vendorPrice!==policy.vendorBaseGstInclusive))throw new CommercialPolicyError('Saved product/variant price differs from commercial policy');
      return {productId:product.id,variantId:item.variantId??null,quantity:item.quantity,policy};
    });
    if(lines.some(l=>l.policy)&&lines.some(l=>!l.policy))throw new CommercialPolicyError('Mixed vendor policy eligibility requires review');
    quotes.set(vendorId,lines.every(l=>l.policy)?quoteCommercialOrder(vendorId,lines.map(l=>({...l,policy:l.policy!}))):null);
  }
  return quotes;
}
