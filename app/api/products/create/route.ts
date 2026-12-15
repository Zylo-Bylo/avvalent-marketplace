import { NextResponse } from 'next/server';
import {
  getLocalVendorUser,
  shouldUseLocalSqliteAuth,
} from '@/lib/local-sqlite-auth';
import { calculateMarketplacePricing } from '@/lib/pricing';
import { CommercialPolicyError, policyForProduct } from '@/lib/commercial-policy';
import { getCommissionPercent } from '@/lib/payouts';
import { getStockStatus } from '@/lib/inventory';
import { getAuthSession } from '@/lib/session-cookies';
import { normalizeVariants } from '@/lib/variants';
import { isMissingCatalogSchema, catalogMigrationRequired } from '@/lib/catalog-schema';
import { validateVendorVariantRows } from '@/lib/category-variant-config';
import { acceptanceCategory, acceptanceDenied, acceptanceImage, acceptanceName, acceptanceSku, acceptanceSubcategory, acceptanceVariantSku, advanceAcceptance, captureAcceptance } from '@/lib/catalog-acceptance';
import { catalogAcceptanceOperation } from '@/lib/preview-policy';
import type { Prisma } from '@prisma/client';

export async function POST(request: Request) {
  const acceptance = process.env.ZYLO_PREVIEW_CATALOG_SCHEMA !== undefined;
  try {
    const editing = request.method === 'PATCH';
    const operation = editing ? 'edit' : 'submit';
    if (acceptance && catalogAcceptanceOperation(request, process.env) !== operation) throw Error(acceptanceDenied);
    const session = await getAuthSession();

    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const localUser = shouldUseLocalSqliteAuth()
      ? getLocalVendorUser(session.userId)
      : null;

    const {
      name,
      description,
      brand,
      modelNumber,
      partNumber,
      productType,
      productTypeId,
      condition,
      warranty,
      color,
      size,
      availableSizes,
      brandSizeMapping,
      material,
      fitment,
      returnPolicy,
      searchKeywords,
      price,
      mrp,
      vendorPrice,
      sellingPrice,
      discountPercent,
      platformCommissionPercent,
      packagingCharge,
      weightGrams,
      packageSize,
      fragile,
      shippingCharge,
      codCharge,
      categoryId,
      subcategoryId,
      vendorId,
      sku,
      inventory,
      images,
      variants,
      productId,
    } = await request.json();

    const database = await import('@/lib/prisma');
    const { prisma } = database;
    const currentUser = shouldUseLocalSqliteAuth()
      ? null
      : await prisma.user.findUnique({
          where: { id: session.userId },
          include: { vendorProfile: true },
        });
    const isAdmin = currentUser?.role === 'ADMIN' || session.role === 'ADMIN';
    const vendor = localUser?.vendorProfile
      ? {
          id: localUser.vendorProfile.id,
          status: localUser.vendorProfile.status,
          metadata: localUser.vendorProfile.metadata,
        }
      : isAdmin
        ? await prisma.vendor.findUnique({
            where: { id: String(vendorId || '') },
          })
        : currentUser?.vendorProfile;

    if (!vendor) {
      return NextResponse.json(
        { error: isAdmin ? 'Please select a vendor for this product.' : 'Not a vendor' },
        { status: 403 },
      );
    }

    if (!isAdmin && vendor.status !== 'APPROVED') {
      return NextResponse.json(
        { error: 'Vendor account must be approved before adding products.' },
        { status: 403 }
      );
    }

    if (editing && (typeof productId !== 'string' || !productId.trim())) {
      return NextResponse.json({ error: 'Product ID is required.' }, { status: 400 });
    }
    const currentProduct = editing ? await prisma.product.findFirst({
      where: { id: productId, vendorId: vendor.id }, select: { id: true },
    }) : null;
    if (editing && !currentProduct) return NextResponse.json({ error: 'Product not found.' }, { status: 404 });

    const effectivePlatformCommissionPercent =
      platformCommissionPercent === undefined ||
      platformCommissionPercent === null ||
      String(platformCommissionPercent).trim() === ''
        ? await getCommissionPercent({
            vendorId: vendor.id,
            categoryId: categoryId ? String(categoryId) : undefined,
          })
        : platformCommissionPercent;

    const pricing = calculateMarketplacePricing({
      ...(editing ? { commercialPolicy: policyForProduct(vendor.metadata, vendor.id, productId) ?? undefined } : {}),
      price,
      mrp,
      vendorPrice,
      sellingPrice,
      discountPercent,
      platformCommissionPercent: effectivePlatformCommissionPercent,
      packagingCharge,
      weightGrams,
      packageSize,
      fragile,
      shippingCharge,
      codCharge,
    });

    if (
      !name ||
      !description ||
      pricing.finalCustomerPrice <= 0 ||
      inventory === undefined ||
      inventory === null ||
      !categoryId
    ) {
      return NextResponse.json(
        { error: 'Product name, description, price, stock and category are required.' },
        { status: 400 },
      );
    }

    const slug = `${name.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${Date.now()}`;

    const category = await prisma.category.findUnique({
      where: { id: categoryId },
      select: {
        id: true,
        subcategories: {
          select: { id: true },
        },
      },
    });

    if (!category) {
      return NextResponse.json({ error: 'Selected category was not found.' }, { status: 400 });
    }

    if (category.subcategories.length > 0 && !subcategoryId) {
      return NextResponse.json(
        { error: 'Please select a subcategory for this category.' },
        { status: 400 },
      );
    }

    if (subcategoryId) {
      const subcategory = await prisma.subcategory.findFirst({
        where: {
          id: subcategoryId,
          categoryId,
        },
        select: { id: true },
      });

      if (!subcategory) {
        return NextResponse.json(
          { error: 'Selected subcategory does not belong to this category.' },
          { status: 400 }
        );
      }
    }

    if (productTypeId !== undefined && productTypeId !== null && typeof productTypeId !== 'string') {
      return NextResponse.json({ error: 'ProductType ID must be a string.' }, { status: 400 });
    }

    if (productTypeId) {
      if (!subcategoryId) {
        return NextResponse.json(
          { error: 'Please select a subcategory for this ProductType.' },
          { status: 400 },
        );
      }

      const productType = await prisma.productType.findFirst({
        where: { id: productTypeId, subcategoryId },
        select: { id: true },
      });

      if (!productType) {
        return NextResponse.json(
          { error: 'Selected ProductType was not found in this subcategory.' },
          { status: 400 },
        );
      }
    }

    const specs = [
      ['Brand', brand],
      ['Model number', modelNumber],
      ['Part number', partNumber],
      ['Product type', productType],
      ['Condition', condition],
      ['Warranty', warranty],
      ['Color', color],
      ['Size', size],
      ['Available sizes', availableSizes],
      ['Brand size mapping', brandSizeMapping],
      ['Material', material],
      ['Compatibility / fitment', fitment],
      ['Return policy', returnPolicy],
      ['Search keywords', searchKeywords],
    ]
      .filter(([, value]) => typeof value === 'string' && value.trim())
      .map(([label, value]) => `${label}: ${String(value).trim()}`);
    const fullDescription = specs.length
      ? `${description.trim()}\n\nProduct details:\n${specs.join('\n')}`
      : description.trim();

    if (!Array.isArray(variants) || variants.length === 0) {
      return NextResponse.json(
        { error: 'Add at least one size/color/stock variant before publishing.' },
        { status: 400 },
      );
    }

    const fallbackVariantSize =
      String(size || '').trim() ||
      String(availableSizes || '')
        .split(/[,/|]/)
        .map((item) => item.trim())
        .filter(Boolean)[0] ||
      '';
    const variantsWithSizeFallback = variants.map((variant: Record<string, unknown>) => ({
      ...variant,
      sizeLabel: String(variant.sizeLabel || '').trim() || fallbackVariantSize,
    }));
    const productSku = typeof sku === 'string' ? sku.trim() || null : null;

    if (variants.some(row => !row || typeof row !== "object" || row.stockQuantity == null || row.stockQuantity === "" || !Number.isSafeInteger(Number(row.stockQuantity)) || Number(row.stockQuantity) < 0)) {
      return NextResponse.json({ error: "Each row needs non-negative whole-number stock." }, { status: 400 });
    }
    const submittedRows = variants.map((row) => ({ ...row, price: String(row.price ?? pricing.finalCustomerPrice),
      mrp: String(row.mrp ?? pricing.mrp) }));
    const submittedErrors = validateVendorVariantRows(submittedRows);
    if (submittedErrors.length) return NextResponse.json({ error: submittedErrors[0] }, { status: 400 });
    const normalizedVariants = normalizeVariants(variantsWithSizeFallback, {
      sku: productSku || sku,
      color,
      price: pricing.finalCustomerPrice,
      mrp: pricing.mrp,
      inventory: parseInt(inventory),
    });

    const productData = {
        name: String(name).trim(),
        slug,
        description: fullDescription,
        price: pricing.finalCustomerPrice,
        mrp: pricing.mrp,
        vendorPrice: pricing.vendorPrice,
        sellingPrice: pricing.sellingPrice,
        discountPercent: pricing.discountPercent,
        discountAmount: pricing.discountAmount,
        platformCommissionPercent: pricing.platformCommissionPercent,
        platformCommissionAmount: pricing.platformCommissionAmount,
        packagingCharge: pricing.packagingCharge,
        weightGrams: pricing.weightGrams || undefined,
        packageSize: pricing.packageSize,
        fragile: pricing.fragile,
        shippingCharge: pricing.shippingCharge,
        codCharge: pricing.codCharge,
        finalCustomerPrice: pricing.finalCustomerPrice,
        vendorPayout: pricing.vendorPayout,
        categoryId,
        subcategoryId: subcategoryId || undefined,
        productTypeId: productTypeId || undefined,
        sku: productSku,
        inventory: parseInt(inventory),
        images: Array.isArray(images) ? images : [],
        vendorId: vendor.id,
    };
    const stock = normalizedVariants.reduce((total, row) => total + row.stockQuantity, 0);
    productData.inventory = stock;
    const rows = normalizedVariants.map((row, index) => ({
      ...row,
      sku: String(variants[index]?.sku || '').trim() || row.sku,
    }));
    if (acceptance && (name !== acceptanceName || productSku !== acceptanceSku || productType !== 'Shampoo' ||
      categoryId !== acceptanceCategory || subcategoryId !== acceptanceSubcategory ||
      !Array.isArray(images) || images.length !== 1 || images[0] !== acceptanceImage || rows.length !== 1 ||
      rows[0].sku !== acceptanceVariantSku || rows[0].sizeLabel !== '300 mL' || rows[0].color || rows[0].numericSize ||
      (rows[0].imageUrl && rows[0].imageUrl !== acceptanceImage) ||
      rows[0].barcode !== (editing ? '0000000000302' : '0000000000301') ||
      stock !== (editing ? 11 : 7) || productData.vendorPrice !== (editing ? 130 : 120) ||
      productData.price !== (editing ? 195 : 184) || productData.mrp !== (editing ? 319 : 299) ||
      rows[0].price !== productData.price || rows[0].mrp !== productData.mrp || rows[0].vendorPrice !== productData.vendorPrice ||
      (editing ? !rows[0].id : !!productId || !!rows[0].id))) throw Error(acceptanceDenied);

    const save = async (tx: Prisma.TransactionClient) => {
      if (acceptance) await advanceAcceptance(tx, request, operation, session, editing ? 3 : 2, editing ? 4 : 3,
        editing ? { productId, variantId: rows[0].id! } : undefined);
      // Check the explicitly migrated column before issuing any writes.
      await tx.$queryRaw`SELECT "ProductVariant"."barcode" FROM "ProductVariant" LIMIT 0`;
      const saved = currentProduct
        ? await tx.product.update({ where: { id: currentProduct.id, vendorId: vendor.id }, data: { ...productData, slug: undefined } })
        : await tx.product.create({ data: productData });
      const previous = await tx.productVariant.findMany({ where: { productId: saved.id }, select: { id: true } });
      if (acceptance && previous.length !== (editing ? 1 : 0)) throw Error(acceptanceDenied);
      const existingIds = new Set(previous.map(row => row.id));
      const retained = rows.flatMap(row => row.id ? [row.id] : []);
      if (new Set(retained).size !== retained.length || retained.some(id => !existingIds.has(id))) {
        throw new Error('Variant row does not belong to this product.');
      }
      const removed = previous.filter(row => !retained.includes(row.id)).map(row => row.id);
      if (removed.length && await tx.orderItem.count({ where: { productId: saved.id, variantId: { in: removed } } })) {
        throw new Error("A variant linked to an order cannot be removed.");
      }
      if (removed.length) await tx.productVariant.deleteMany({ where: { productId: saved.id, id: { in: removed } } });
      if (retained.length) await tx.productVariant.updateMany({ where: { productId: saved.id }, data: { sku: null } });
      let variantId: string | undefined;
      for (const { id, ...data } of rows) {
        if (id) await tx.productVariant.update({ where: { id, productId: saved.id }, data });
        else variantId = (await tx.productVariant.create({ data: { ...data, productId: saved.id } })).id;
      }
      const inventory = await tx.inventory.findUnique({ where: { productId: saved.id } });
      if (inventory && stock < inventory.reservedStock) throw new Error('Stock cannot be below reserved stock.');
      const stockData = { sku: productSku, currentStock: stock,
        availableStock: stock - (inventory?.reservedStock ?? 0),
        stockStatus: getStockStatus({ ...inventory, currentStock: stock }), lastStockUpdatedAt: new Date(),
      };
      if (inventory) {
        const update = await tx.inventory.updateMany({ where: { id: inventory.id, currentStock: inventory.currentStock, reservedStock: inventory.reservedStock }, data: stockData });
        if (!update.count) throw new Error("Stock changed while saving. Reopen the product and retry.");
      } else {
        const created = await tx.inventory.create({ data: { ...stockData, productId: saved.id, vendorId: vendor.id } });
        if (acceptance && !editing) {
          if (!variantId) throw Error(acceptanceDenied);
          await captureAcceptance(tx, { productId: saved.id, variantId, inventoryId: created.id });
        }
      }
      return saved;
    };
    const product = acceptance ? await database.catalogAcceptanceTransaction(request, operation, save) : await prisma.$transaction(save);
    return NextResponse.json(product, { status: editing ? 200 : 201 });
  } catch (error) {
    if (error instanceof CommercialPolicyError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (acceptance) return NextResponse.json({ error: acceptanceDenied }, { status: 403 });
    if (isMissingCatalogSchema(error)) return catalogMigrationRequired();
    console.error('Product creation error:', error);
    const message = error instanceof Error ? error.message : 'Unknown product creation error';
    if (['Variant row does not belong to this product.', 'A variant linked to an order cannot be removed.', 'Stock cannot be below reserved stock.', 'Stock changed while saving. Reopen the product and retry.'].includes(message)) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    const lowerMessage = message.toLowerCase();
    const errorCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';

    if (errorCode === 'P2002' || lowerMessage.includes('unique constraint failed')) {
      const target =
        typeof error === 'object' && error !== null && 'meta' in error
          ? (error as { meta?: { target?: unknown } }).meta?.target
          : undefined;
      const targetText = Array.isArray(target) ? target.join(', ') : String(target || '');

      if (targetText.toLowerCase().includes('sku') || lowerMessage.includes('sku')) {
        return NextResponse.json(
          {
            error:
              'SKU already exists. Enter a unique product or variant SKU and try again.',
          },
          { status: 400 },
        );
      }

      return NextResponse.json(
        { error: 'Duplicate product data found. Please change the repeated unique value and submit again.' },
        { status: 400 },
      );
    }

    if (
      lowerMessage.includes('unique') &&
      lowerMessage.includes('productvariant') &&
      lowerMessage.includes('sku')
    ) {
      return NextResponse.json(
        {
          error:
            'Variant SKU already exists. Please change duplicate variant SKU values or use unique size/color rows.',
        },
        { status: 400 },
      );
    }

    return NextResponse.json(
      { error: message || 'Failed to create product' },
      { status: 500 },
    );
  }
}

export const PATCH = POST;
