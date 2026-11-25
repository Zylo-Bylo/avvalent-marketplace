import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const prisma = {
    user: {
      findUnique: vi.fn(),
    },
    product: {
      findMany: vi.fn(),
    },
    order: {
      create: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  return {
    getAuthSession: vi.fn(),
    verifyCheckoutAuthToken: vi.fn(),
    signOrderAccessToken: vi.fn(),
    notifyOrderPlaced: vi.fn(),
    getMarketplaceUpiId: vi.fn(),
    ensureVariantSchema: vi.fn(),
    getVariantsForProducts: vi.fn(),
    validateVariantCartStock: vi.fn(),
    validateCartStock: vi.fn(),
    reduceStockForOrder: vi.fn(),
    reserveStockForOrder: vi.fn(),
    releaseReservedStockForOrder: vi.fn(),
    preparePaymentAttempt: vi.fn(),
    bindProviderOrder: vi.fn(),
    razorpayRequest: vi.fn(),
    stripeCreate: vi.fn(),
    lockPaymentOrders: vi.fn(),
    changePaymentStock: vi.fn(),
    prisma,
  };
});

vi.mock('@/lib/payment-state',()=>({preparePaymentAttempt:mocks.preparePaymentAttempt,bindProviderOrder:mocks.bindProviderOrder}));
vi.mock('@/lib/payment-provider',()=>({razorpayRequest:mocks.razorpayRequest,stripeClient:()=>({checkout:{sessions:{create:mocks.stripeCreate}}})}));
vi.mock('@/lib/payment-stock',()=>({lockPaymentOrders:mocks.lockPaymentOrders,changePaymentStock:mocks.changePaymentStock}));

vi.mock("razorpay", () => ({
  default: vi.fn(() => ({
    orders: {
      create: vi.fn(),
    },
  })),
}));

vi.mock("stripe", () => ({
  default: vi.fn(() => ({
    checkout: {
      sessions: {
        create: vi.fn(),
      },
    },
  })),
}));

vi.mock("@/lib/checkout-auth-token", () => ({
  verifyCheckoutAuthToken: mocks.verifyCheckoutAuthToken,
}));

vi.mock("@/lib/order-access-token", () => ({
  signOrderAccessToken: mocks.signOrderAccessToken,
}));

vi.mock("@/lib/order-notifications", () => ({
  notifyOrderPlaced: mocks.notifyOrderPlaced,
}));

vi.mock("@/lib/payment-settings", () => ({
  getMarketplaceUpiId: mocks.getMarketplaceUpiId,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mocks.prisma,
}));

vi.mock("@/lib/session-cookies", () => ({
  getAuthSession: mocks.getAuthSession,
}));

vi.mock("@/lib/inventory", () => ({
  releaseReservedStockForOrder: mocks.releaseReservedStockForOrder,
  reduceStockForOrder: mocks.reduceStockForOrder,
  reserveStockForOrder: mocks.reserveStockForOrder,
  validateCartStock: mocks.validateCartStock,
}));

vi.mock("@/lib/variants", () => ({
  ensureVariantSchema: mocks.ensureVariantSchema,
  getVariantsForProducts: mocks.getVariantsForProducts,
  validateVariantCartStock: mocks.validateVariantCartStock,
}));

import { POST as createOrder } from "@/app/api/orders/create/route";
import { POST as quoteOrder } from "@/app/api/orders/quote/route";

function checkoutRequest(paymentMethod: "COD" | "UPI" | "STRIPE" | "RAZORPAY") {
  return new Request("http://localhost/api/orders/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: [
        {
          id: "product-1",
          productId: "product-1",
          name: "Test Product",
          price: 299,
          quantity: 1,
        },
      ],
      address: "123 Market Street",
      city: "Mumbai",
      state: "Maharashtra",
      zipCode: "400001",
      phone: "9876543210",
      paymentMethod,
      termsAccepted: true,
      codTermsAccepted: paymentMethod === "COD",
      totalAmount: 299,
    }),
  });
}

async function expectFastResponse(promise: Promise<Response>) {
  const timeout = Symbol("timeout");
  const result = await Promise.race([
    promise,
    new Promise<typeof timeout>((resolve) => setTimeout(() => resolve(timeout), 100)),
  ]);

  expect(result).not.toBe(timeout);
  return result as Response;
}

describe("order creation API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('RAZORPAY_KEY_ID','rzp_test_synthetic');
    vi.stubEnv('RAZORPAY_KEY_SECRET','synthetic-secret');
    vi.stubEnv('STRIPE_SECRET_KEY','sk_test_synthetic');
    mocks.preparePaymentAttempt.mockResolvedValue({id:'attempt-one',amount:29900,currency:'INR'});
    mocks.bindProviderOrder.mockResolvedValue(undefined);
    mocks.razorpayRequest.mockResolvedValue({id:'order_synthetic',amount:29900,currency:'INR'});
    mocks.stripeCreate.mockResolvedValue({id:'cs_synthetic',amount_total:29900,currency:'inr',url:'https://example.invalid/synthetic-checkout'});
    mocks.prisma.order.findMany.mockResolvedValue([{id:'order-1'}]);
    mocks.prisma.$transaction.mockImplementation(async fn=>fn(mocks.prisma));

    mocks.getAuthSession.mockResolvedValue({
      userId: "customer-1",
      role: "CUSTOMER",
    });
    mocks.verifyCheckoutAuthToken.mockReturnValue(null);
    mocks.signOrderAccessToken.mockReturnValue("order-access-token");
    mocks.getMarketplaceUpiId.mockResolvedValue("merchant@upi");
    mocks.ensureVariantSchema.mockResolvedValue(undefined);
    mocks.getVariantsForProducts.mockResolvedValue([]);
    mocks.validateVariantCartStock.mockResolvedValue({ ok: true });
    mocks.validateCartStock.mockResolvedValue({ ok: true });
    mocks.reduceStockForOrder.mockResolvedValue(undefined);
    mocks.reserveStockForOrder.mockResolvedValue(undefined);
    mocks.notifyOrderPlaced.mockImplementation(() => new Promise(() => {}));
    mocks.prisma.user.findUnique.mockResolvedValue({
      name: "Customer One",
      email: "customer@example.com",
    });
    mocks.prisma.product.findMany.mockResolvedValue([
      {
        id: "product-1",
        vendorId: "vendor-1",
        price: 299,
        mrp: 399,
        vendorPrice: 240,
        platformCommissionAmount: 40,
        packagingCharge: 0,
        shippingCharge: 0,
        vendorPayout: 240,
        vendor: {
          id: "vendor-1",
          status: "APPROVED",
        },
      },
    ]);
    mocks.prisma.order.create.mockImplementation(async ({ data }) => ({
      id: "order-1",
      totalAmount: data.totalAmount,
      items: [],
    }));
  });

  it("returns COD confirmation without waiting for order notifications", async () => {
    const response = await expectFastResponse(createOrder(checkoutRequest("COD")));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        orderId: "order-1",
        orderPlaced: true,
        paymentMethod: "COD",
      }),
    );
    expect(mocks.reduceStockForOrder).toHaveBeenCalledWith("order-1");
    expect(mocks.notifyOrderPlaced).toHaveBeenCalledWith(["order-1"], "COD order");
  });

  it("returns UPI confirmation without waiting for order notifications", async () => {
    const response = await expectFastResponse(createOrder(checkoutRequest("UPI")));

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual(
      expect.objectContaining({
        orderId: "order-1",
        orderPlaced: true,
        paymentMethod: "UPI",
        upiId: "merchant@upi",
      }),
    );
    expect(mocks.reserveStockForOrder).toHaveBeenCalledWith("order-1");
    expect(mocks.notifyOrderPlaced).toHaveBeenCalledWith(["order-1"], "UPI order");
  });

  function commercialRequest(quantity:number,delivery:number|null=60){
    const policy={version:'synthetic-terms-v1',effectiveAt:'2026-01-01T00:00:00+05:30',vendorId:'vendor-1',productId:'product-1',customerPrice:370,vendorBaseGstInclusive:160,packaging:8,commission:16,commissionGstPercent:null,freeDeliveryThreshold:1000,paidForwardDelivery:delivery,reversePickup:60,replacementDelivery:60};
    mocks.prisma.product.findMany.mockResolvedValue([{id:'product-1',vendorId:'vendor-1',price:370,mrp:400,vendorPrice:160,vendorPayout:160,packagingCharge:8,platformCommissionAmount:16,vendor:{metadata:{commercialPolicies:{'product-1':policy}}}}]);
    return new Request('http://localhost/api/orders/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:[{id:'product-1',quantity,price:1}],address:'Synthetic road',city:'Test',state:'Test',zipCode:'400001',phone:'9876543210',paymentMethod:'COD',termsAccepted:true,codTermsAccepted:true,totalAmount:1})});
  }
  it.each([[6,2280,60],[7,2590,0]])('matches server quote and saved settlement for %i bottles',async(q,total,delivery)=>{
    const request=commercialRequest(q);const response=await quoteOrder(request.clone());expect(response.status).toBe(200);const quote=await response.json();expect(quote).toMatchObject({total,deliveryCharge:delivery});expect(JSON.stringify(quote)).not.toMatch(/vendorBase|commission|168/);
    expect((await createOrder(request)).status).toBe(201);
    const data=mocks.prisma.order.create.mock.calls[0][0].data;
    expect(data.totalAmount).toBe(total);expect(data.commercialSnapshot).toMatchObject({vendorBaseSubtotal:160*q,deliveryCharge:delivery,vendorProductAndPacking:168*q});
    expect(data.items.create[0]).toMatchObject({price:370,vendorPrice:160,vendorPayout:168,packagingCharge:8,platformCommissionAmount:16,shippingCharge:0});
  });
  it('does not write orders when paid-delivery terms are pending',async()=>{expect((await createOrder(commercialRequest(1,null))).status).toBe(400);expect(mocks.prisma.order.create).not.toHaveBeenCalled();});
  it('checks COD against authoritative price before any order write',async()=>{expect((await createOrder(commercialRequest(30))).status).toBe(400);expect(mocks.prisma.order.create).not.toHaveBeenCalled();});
  it('rejects a stale displayed quote before creating any order',async()=>{const r=commercialRequest(7);const body=await r.json();body.quotedTotal=2589;expect((await createOrder(new Request(r.url,{method:'POST',body:JSON.stringify(body)}))).status).toBe(409);expect(mocks.prisma.order.create).not.toHaveBeenCalled();});
  it.each(['STRIPE','RAZORPAY'] as const)('%s saves the provider identity before exposing checkout',async provider=>{
    expect((await createOrder(checkoutRequest(provider))).status).toBe(201);
    expect(mocks.preparePaymentAttempt).toHaveBeenCalledWith(provider,['order-1'],'customer-1');
    expect(mocks.bindProviderOrder).toHaveBeenCalledWith('attempt-one',provider==='STRIPE'?'cs_synthetic':'order_synthetic',29900,provider==='STRIPE'?'inr':'INR');
    if(provider==='STRIPE')expect(mocks.stripeCreate.mock.calls[0][0]).toMatchObject({metadata:{paymentAttemptId:'attempt-one'},payment_intent_data:{metadata:{paymentAttemptId:'attempt-one'}},line_items:[{quantity:1,price_data:{unit_amount:29900}}]});
  });
  it.each(['STRIPE','RAZORPAY'] as const)('%s creation timeout releases local reservations without retry',async provider=>{
    const mock=provider==='STRIPE'?mocks.stripeCreate:mocks.razorpayRequest;mock.mockRejectedValueOnce(new Error('Synthetic timeout'));
    expect((await createOrder(checkoutRequest(provider))).status).toBe(502);
    expect(mock).toHaveBeenCalledTimes(1);expect(mocks.changePaymentStock).toHaveBeenCalledWith(mocks.prisma,['order-1'],'RELEASED');expect(mocks.bindProviderOrder).not.toHaveBeenCalled();
  });
});
