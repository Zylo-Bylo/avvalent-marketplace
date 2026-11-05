import type { PrismaClient } from '@prisma/client';

export function disabledBuildDatabase(reason = 'PREVIEW_BUILD_DATA_ACCESS_DISABLED'): PrismaClient {
  return new Proxy({} as PrismaClient, {
    get() { throw new Error(reason); },
  });
}

export function guardPreviewPrisma(client: PrismaClient, admit: () => Promise<void>): PrismaClient {
  const extended = client.$extends({
    query: {
      async $allOperations({ args, query }) {
        await admit(); // model operations and top-level raw SQL; PrismaPromise preserved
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
        return async (...args: unknown[]) => { await admit(); return value.apply(target, args); };
      }
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as unknown as PrismaClient;
}
