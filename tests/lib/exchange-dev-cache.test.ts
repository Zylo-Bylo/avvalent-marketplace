import {afterEach,it,expect,vi} from 'vitest';
import config from '@/next.config';
afterEach(()=>vi.unstubAllEnvs());
it('development does not immutable-cache stable chunk URLs; security headers stay',async()=>{vi.stubEnv('NODE_ENV','development');const routes=await config.headers!();expect(routes.some(r=>r.source==='/_next/static/:path*')).toBe(false);expect(routes.find(r=>r.source==='/:path*')?.headers).toContainEqual({key:'X-Frame-Options',value:'SAMEORIGIN'});});
it('production preserves reviewed immutable static asset policy',async()=>{vi.stubEnv('NODE_ENV','production');const routes=await config.headers!();expect(routes.find(r=>r.source==='/_next/static/:path*')?.headers).toContainEqual({key:'Cache-Control',value:'public, max-age=31536000, immutable'});});
