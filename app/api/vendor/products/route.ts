import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyToken } from '@/lib/auth';
import {
  getLocalVendorUser,
  shouldUseLocalSqliteAuth,
} from '@/lib/local-sqlite-auth';
import { readVariantsForProducts } from '@/lib/variants';
import { isMissingCatalogSchema, catalogMigrationRequired } from '@/lib/catalog-schema';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const requestedLimit = parseInt(searchParams.get('limit') || '80', 10);
    const limit = Math.min(Math.max(Number.isFinite(requestedLimit) ? requestedLimit : 80, 1), 100);
    const offset = Math.max(parseInt(searchParams.get('offset') || '0', 10) || 0, 0);
    const cookieStore = await cookies();
    const token = cookieStore.get('auth_token')?.value;

    if (!token) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const data = verifyToken(token);
    if (!data || typeof data !== 'object' || !data.userId) {
      return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
    }

    const localUser = shouldUseLocalSqliteAuth()
      ? getLocalVendorUser(String(data.userId))
      : null;
    const vendor = localUser?.vendorProfile
      ? {
          id: localUser.vendorProfile.id,
          status: localUser.vendorProfile.status,
        }
      : await (async () => {
          const { prisma } = await import('@/lib/prisma');
          return prisma.vendor.findUnique({
            where: { userId: String(data.userId) },
          });
        })();

    if (!vendor) {
      return NextResponse.json({ error: 'Not a vendor' }, { status: 403 });
    }

    if (vendor.status !== 'APPROVED') {
      return NextResponse.json(
        { error: 'Vendor account is pending admin approval.' },
        { status: 403 }
      );
    }

    const { prisma } = await import('@/lib/prisma');
    const id = searchParams.get('id');
    const where = { vendorId: vendor.id, ...(id ? { id } : {}) };
    // Get vendor's products
    const products = await prisma.product.findMany({
      where,
      include: {
        category: true,
        subcategory: true,
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: offset,
    });

    const [total, variants] = await Promise.all([
      prisma.product.count({ where }),
      readVariantsForProducts(products.map(product => product.id)),
    ]);
    const byProduct = new Map<string, typeof variants>();
    for (const row of variants) {
      const group = byProduct.get(row.productId) ?? [];
      group.push({ ...row, barcode: row.barcode ?? null });
      byProduct.set(row.productId, group);
    }

    return NextResponse.json({
      products: products.map(product => ({ ...product, variants: byProduct.get(product.id) ?? [] })),
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    if (isMissingCatalogSchema(error)) return catalogMigrationRequired();
    console.error('Product listing error:', error);
    return NextResponse.json({ error: 'Failed to fetch products' }, { status: 500 });
  }
}
