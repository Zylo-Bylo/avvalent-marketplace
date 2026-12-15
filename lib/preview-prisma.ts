import type { PrismaClient } from '@prisma/client';
import { consumePreviewLoginSecurityWrite } from './preview-login-security';

export function disabledBuildDatabase(reason = 'PREVIEW_BUILD_DATA_ACCESS_DISABLED'): PrismaClient {
  return new Proxy({} as PrismaClient, {
    get() { throw new Error(reason); },
  });
}

export function guardPreviewPrisma(client: PrismaClient, admit: () => Promise<void | 'read-only'>): PrismaClient {
  const extended = client.$extends({
    query: {
      async $allOperations({ args, query, operation, model }) {
        const access = await admit(); // model operations and top-level raw SQL; PrismaPromise preserved
        if (access === 'read-only' && !['findMany','findFirst','findUnique','findFirstOrThrow','findUniqueOrThrow','count','aggregate','groupBy'].includes(operation)) {
          if (!consumePreviewLoginSecurityWrite(model, operation, args)) throw new Error('PREVIEW_READ_ONLY_DATABASE');
        }
        return query(args);
      },
    },
  });
  return new Proxy(extended, {
    get(target, property) {
      if (property === '$extends') return () => { throw new Error('PREVIEW_CLIENT_EXTENSION_DISABLED'); };
      const value = Reflect.get(target, property, target);
      // Admission occurs before an explicit connection/transaction can start,
      // even when a transaction callback never issues a model query.
      if (property === '$connect' || property === '$transaction') {
        return async (...args: unknown[]) => { if (await admit() === 'read-only') throw new Error('PREVIEW_READ_ONLY_DATABASE'); return value.apply(target, args); };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as unknown as PrismaClient;
}
