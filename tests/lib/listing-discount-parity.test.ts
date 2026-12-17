import {describe,it,expect} from 'vitest';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ProductCard from '@/components/products/ProductCard';
const render=(price:number,mrp:number|null,discountPercent:number)=>renderToStaticMarkup(createElement(ProductCard,{id:'synthetic',slug:'synthetic',name:'Synthetic listing',price,mrp,discountPercent,image:'/product-placeholder.svg',category:'Beauty',inventory:2}));
describe('listing displayed markdown parity',()=>{
 it('uses actual displayed 374/489 amounts instead of saved 10 percent',()=>{const html=render(374,489,10);expect(html).toContain('24');expect(html).not.toMatch(/10(?:<!-- -->)?% off/);});
 it('never advertises stale markdown for equal MRP',()=>expect(render(549,549,20)).not.toContain('% off'));
 it('does not invent a markdown without MRP',()=>expect(render(549,null,20)).not.toContain('% off'));
 it('preserves a legitimate zero customer price',()=>expect(render(0,549,10)).toContain('100'));
});
