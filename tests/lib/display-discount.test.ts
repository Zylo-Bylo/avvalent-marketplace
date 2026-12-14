import { expect, it } from 'vitest';
import { getDisplayDiscountPercent } from '@/lib/display-discount';
it.each([[900,1000,10],[800,1000,20],[199,250,20],[1000,1000,0],[1100,1000,0],[0,1000,100],[900,undefined,0],[900,null,0],[900,0,0],[-1,1000,0],[NaN,1000,0],[900,Infinity,0]])('discount from price %s / MRP %s is %s', (price,mrp,expected)=>expect(getDisplayDiscountPercent(price as number,mrp)).toBe(expected));
it('uses the same variant amounts regardless of stale product/cart percentage',()=>{
  const product={price:800,mrp:1000,discountPercent:20};
  const variant={price:900,mrp:1000};
  expect(getDisplayDiscountPercent(variant.price,variant.mrp)).toBe(10);
  const cart={...variant,discountPercent:product.discountPercent};
  expect(getDisplayDiscountPercent(cart.price,cart.mrp)).toBe(10);
});
