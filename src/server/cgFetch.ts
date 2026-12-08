// Server-side Coingecko fetcher. The key never reaches the browser.
//  - CG_PRO_API_KEY  -> pro-api.coingecko.com (paid / hackathon Analyst key)
//  - CG_DEMO_API_KEY -> api.coingecko.com (free Demo key)
//  - neither         -> api.geckoterminal.com, Coingecko's keyless public on-chain API (30 calls/min)
import type { Fetcher } from '../core/coingecko';

export interface CgEnv {
  CG_PRO_API_KEY?: string;
  CG_DEMO_API_KEY?: string;
}

export function cgTarget(env: CgEnv): { base: string; headers: Record<string, string>; tier: string } {
  if (env.CG_PRO_API_KEY)
    return { base: 'https://pro-api.coingecko.com/api/v3/onchain', headers: { 'x-cg-pro-api-key': env.CG_PRO_API_KEY }, tier: 'pro' };
  if (env.CG_DEMO_API_KEY)
    return { base: 'https://api.coingecko.com/api/v3/onchain', headers: { 'x-cg-demo-api-key': env.CG_DEMO_API_KEY }, tier: 'demo' };
  return { base: 'https://api.geckoterminal.com/api/v2', headers: {}, tier: 'public' };
}

export function makeFetcher(env: CgEnv): Fetcher {
  const t = cgTarget(env);
  // Keyless public API allows ~30 calls/min; Demo 30/min; hackathon Analyst 500/min.
  const gapMs = t.tier === 'pro' ? 130 : 2100;
  let next = 0;
  return async (path: string) => {
    for (let attempt = 0; ; attempt++) {
      const wait = next - Date.now();
      next = Math.max(Date.now(), next) + gapMs;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const res = await fetch(t.base + path, { headers: { accept: 'application/json', ...t.headers } });
      if (res.status === 429 && attempt < 6) {
        await new Promise((r) => setTimeout(r, 10_000 * (attempt + 1)));
        continue;
      }
      // Timeouts and server errors are usually brief: retry a few times.
      if ((res.status === 408 || res.status >= 500) && attempt < 4) {
        await new Promise((r) => setTimeout(r, 2_000 * (attempt + 1)));
        continue;
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Coingecko ${res.status} on ${path.split('?')[0]}`);
      return res.json();
    }
  };
}
