import { expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { guardPreviewPrisma } from '../../lib/preview-prisma';
it('read-only admission denies model mutations, raw SQL and transactions before execution',async()=>{
 let hook: (input:{operation:string,args:object,query:(args:object)=>Promise<unknown>})=>Promise<unknown>;
 const connect=vi.fn(),transaction=vi.fn();
 const fake={$extends:(extension:{query:{$allOperations:typeof hook}})=>{hook=extension.query.$allOperations;return {$connect:connect,$transaction:transaction};}};
 const client=guardPreviewPrisma(fake as unknown as PrismaClient,async()=>'read-only' as const);
 const query=vi.fn(async()=>[]);
 for(const operation of ['create','update','upsert','delete','createMany','updateMany','deleteMany','$queryRaw','$executeRaw']){
  await expect(hook!({operation,args:{},query})).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
 }
 expect(query).not.toHaveBeenCalled();
 await expect(client.$connect()).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
 await expect(client.$transaction(async()=>1)).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
 expect(connect).not.toHaveBeenCalled();expect(transaction).not.toHaveBeenCalled();
 await expect(hook!({operation:'findMany',args:{},query})).resolves.toEqual([]);expect(query).toHaveBeenCalledOnce();
});
