import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const m=vi.hoisted(()=>({guarded:true,admit:vi.fn(),ensure:vi.fn(),categories:vi.fn(),variants:vi.fn(),raw:vi.fn()}));
vi.mock('../../lib/prisma',()=>({isPostgres:false,prisma:{category:{findMany:m.categories},productVariant:{findMany:m.variants},$queryRaw:m.raw}}));
vi.mock('../../lib/preview-policy',()=>({isGuardedPreview:()=>m.guarded}));
vi.mock('../../lib/preview-request',()=>({assertPreviewDataAccess:m.admit}));
vi.mock('../../lib/category-atelier-schema',()=>({ensureCategoryAtelierSchema:m.ensure}));
vi.mock('../../lib/fallback-catalog',()=>({shouldUseFallbackCatalog:()=>false,getFallbackCategories:vi.fn()}));
import { GET } from '../../app/api/categories/route';
import { readVariantsForProducts } from '../../lib/variants';
beforeEach(()=>{m.guarded=true;m.admit.mockResolvedValue('read-only');m.categories.mockResolvedValue([]);m.variants.mockResolvedValue([]);m.raw.mockResolvedValue([]);});
afterEach(()=>vi.clearAllMocks());
it('Preview category GET uses existing schema and no DDL initializer',async()=>{
 const response=await GET(new Request('http://localhost/api/categories'));expect(response.status).toBe(200);expect(m.admit).toHaveBeenCalledOnce();expect(m.categories).toHaveBeenCalledOnce();expect(m.ensure).not.toHaveBeenCalled();
});
it('Preview variants use admitted model reads without raw SQL or schema creation',async()=>{
 await expect(readVariantsForProducts(['synthetic-product'])).resolves.toEqual([]);expect(m.admit).toHaveBeenCalledOnce();expect(m.variants).toHaveBeenCalledWith({where:{productId:{in:['synthetic-product']}},orderBy:[{numericSize:'asc'},{sizeLabel:'asc'},{color:'asc'}]});expect(m.raw).not.toHaveBeenCalled();
});
it('ordinary variant reads keep their pre-migration-compatible existing path',async()=>{
 m.guarded=false;await readVariantsForProducts(['synthetic-product']);expect(m.raw).toHaveBeenCalledOnce();expect(m.variants).not.toHaveBeenCalled();expect(m.admit).not.toHaveBeenCalled();
});
