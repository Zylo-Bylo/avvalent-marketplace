import { createClient } from "@supabase/supabase-js";

// No current application module imports this legacy browser singleton. Keep it
// lazy so a credential-free build cannot initialize an anonymous auth client.
let client: ReturnType<typeof createClient> | undefined;
export const supabase = new Proxy({} as ReturnType<typeof createClient>, {
  get(_target, property) {
    if (process.env.NEXT_PUBLIC_ZYLO_PREVIEW_GUARD === '1' || process.env.VERCEL_ENV === 'preview' ||
      process.env.ZYLO_PREVIEW_BUILD === '1') throw new Error('PREVIEW_BROWSER_PROVIDER_DISABLED');
    client ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const value = Reflect.get(client, property, client);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
