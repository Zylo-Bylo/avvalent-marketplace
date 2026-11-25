export class MissingVendorAmountError extends Error {
  constructor(){super('Saved Vendor amount is missing or invalid. Payout/refund calculation is blocked; customer price is not a substitute.');this.name='MissingVendorAmountError';}
}
type SavedItem={vendorPayout?:unknown;vendorPrice?:unknown;quantity:unknown};
export function savedVendorAmount(items:SavedItem[]):number {
  if(!items.length)throw new MissingVendorAmountError();
  return items.reduce((sum,item)=>{
    const value=item.vendorPayout??item.vendorPrice;
    if(typeof value!=='number'||!Number.isFinite(value)||value<0||typeof item.quantity!=='number'||!Number.isSafeInteger(item.quantity)||item.quantity<=0)throw new MissingVendorAmountError();
    const total=sum+value*item.quantity;
    if(!Number.isFinite(total))throw new MissingVendorAmountError();
    return total;
  },0);
}
export function vendorAmountView(order:{commercialSnapshot?:unknown;items:SavedItem[]}|null|undefined){
  if(!order)return {vendorAmount:null,calculationBlocked:true,amountStatus:'MISSING' as const};
  try{return {vendorAmount:savedVendorAmount(order.items),calculationBlocked:!!order.commercialSnapshot,amountStatus:order.commercialSnapshot?'FINANCE_PENDING' as const:'AVAILABLE' as const};}
  catch{return {vendorAmount:null,calculationBlocked:true,amountStatus:'MISSING' as const};}
}
