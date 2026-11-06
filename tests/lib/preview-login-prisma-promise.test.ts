import { expect, it, vi } from 'vitest';
import { PrismaClient, Prisma } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { withPreviewLoginSecurityWrite } from '../../lib/preview-login-security';
import { guardPreviewPrisma } from '../../lib/preview-prisma';

it('actual lazy PrismaPromise retains the one-use login grant; other operations stay blocked without I/O',async()=>{
 const require=createRequire(import.meta.url);
 const generated=require.resolve('.prisma/client/default',{paths:[dirname(require.resolve('@prisma/client'))]});
 const schema=readFileSync(join(dirname(generated),'schema.prisma'),'utf8');
 const provider=/provider\s*=\s*"(postgresql|sqlite)"/.exec(schema)?.[1];
 expect(['postgresql','sqlite']).toContain(provider);
 const connect=vi.fn(async()=>{throw Error('ADAPTER_ACCESS_FORBIDDEN');});
 const adapter={provider:provider==='postgresql'?'postgres':'sqlite',adapterName:'synthetic-no-io',connect};
 const base=new PrismaClient({adapter:adapter as unknown as NonNullable<Prisma.PrismaClientOptions['adapter']>});
 const guarded=guardPreviewPrisma(base,async()=>'read-only');
 const args={where:{id:'synthetic-user'},data:{failedLoginAttempts:0,lockedUntil:null}};
 try{
  await expect(guarded.user.update(args)).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
  expect(connect).not.toHaveBeenCalled();
  // The only admitted operation reaches our in-memory adapter, which throws
  // before any real driver, network connection or database exists.
  await expect(withPreviewLoginSecurityWrite('synthetic-user',()=>guarded.user.update(args))).rejects.toThrow('ADAPTER_ACCESS_FORBIDDEN');
  expect(connect).toHaveBeenCalledOnce();
  await expect(guarded.user.update(args)).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
  await expect(withPreviewLoginSecurityWrite('synthetic-user',()=>guarded.user.update({where:{id:'other-user'},data:args.data}))).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
  await expect(withPreviewLoginSecurityWrite('synthetic-user',()=>guarded.user.update({where:args.where,data:{role:'ADMIN'}}))).rejects.toThrow('PREVIEW_READ_ONLY_DATABASE');
  expect(connect).toHaveBeenCalledOnce();
 }finally{await base.$disconnect();}
});
