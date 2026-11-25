export default function SavedVendorAmount({vendorAmount,calculationBlocked,amountStatus}:{vendorAmount?:number|null;calculationBlocked?:boolean;amountStatus?:string}){
 const known=typeof vendorAmount==='number'&&Number.isFinite(vendorAmount)&&vendorAmount>=0;
 return <div><p className="mb-3 text-sm">Saved Vendor adjustment: {known?`Rs. ${vendorAmount.toFixed(2)}`:'Not available'}</p>
 {(calculationBlocked!==false||!known)&&<p role="alert" className="mb-3 text-red-700">{amountStatus==='FINANCE_PENDING'?'Finance mapping pending.':'Saved Vendor amount missing or invalid.'} Payout/refund calculation blocked.</p>}</div>;
}
