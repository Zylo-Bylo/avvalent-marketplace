import {afterEach,expect,it,vi} from 'vitest';
// The persisted QC join is fully synthetic. Only proof/ledger results vary.
vi.mock('@/lib/prisma',()=>({prisma:{}}));
import {processReturnStockDisposition} from '@/lib/return-inventory';
const row={dispositionId:'d',disposition:'RESELLABLE',quantity:1,processedAt:null,stockMovementId:null,receiptItemId:'ri',orderedQuantity:1,receivedQuantity:1,productId:'p',variantId:'v',restorationWarehouseId:'w',receiptStatus:'QC_COMPLETED',orderId:'o',orderStatus:'RETURNED',orderItemOrderId:'o',orderItemProductId:'p',orderItemVariantId:'v',productVendorId:'vendor',variantProductId:'p',warehouseVendorId:'vendor',warehouseIsActive:true,warehouseStatus:'APPROVED',refundStatus:'REFUNDED',inventoryId:'i',inventoryVendorId:'vendor',inventoryWarehouseId:'w',currentStock:10,reservedStock:0,damagedStock:0};
afterEach(()=>vi.unstubAllEnvs());
const cases:Array<{sales:Array<{id:string;quantity:number;restored:number|string}>}>=[{sales:[]},{sales:[{id:'s',quantity:1,restored:1}]},{sales:[{id:'s',quantity:1,restored:-1}]},{sales:[{id:'s',quantity:1,restored:'invalid'}]}];
it.each(cases)('QC never increases stock with missing, exhausted or invalid sale proof %j',async ({sales})=>{
 vi.stubEnv('DATABASE_URL','postgresql://synthetic@127.0.0.1:1/synthetic');
 const execute=vi.fn(),read=vi.fn(async(q:{sql:string})=>q.sql.includes('FROM "ReturnStockDisposition" disposition')?[row]:q.sql.includes('SELECT "quantity"')?[{quantity:1}]:q.sql.includes('FROM "StockSaleEvidence" sale')?sales:[]);
 await expect(processReturnStockDisposition({dispositionId:'d',actorUserId:'admin',db:{$queryRaw:read,$executeRaw:execute} as any})).rejects.toThrow('reconciliation');
 expect(execute).not.toHaveBeenCalled();
});
