// Cloudflare Pages Function: proxy to the Coingecko on-chain API.
// The API key stays here (a Pages secret); the browser only sees /api/cg/...
// Only the read paths the app needs are allowed, and answers are cached.

import { cgTarget, type CgEnv } from '../../../src/server/cgFetch';

const ADDR = '[1-9A-HJ-NP-Za-km-z]{32,44}';
const ALLOWED: { re: RegExp; ttl: number }[] = [
  { re: new RegExp(`^/networks/solana/tokens/${ADDR}/pools$`), ttl: 3600 },
  { re: new RegExp(`^/networks/solana/tokens/multi/${ADDR}(,${ADDR}){0,29}$`), ttl: 86400 },
  { re: new RegExp(`^/networks/solana/pools/${ADDR}$`), ttl: 600 },
  { re: new RegExp(`^/networks/solana/pools/${ADDR}/ohlcv/(minute|hour)$`), ttl: 0 }, // ttl set below
  { re: new RegExp(`^/networks/solana/pools/${ADDR}/trades$`), ttl: 60 },
];
const PARAMS = new Set(['page', 'aggregate', 'before_timestamp', 'limit', 'currency', 'token', 'include']);

export const onRequestGet: PagesFunction<CgEnv> = async (ctx) => {
  const url = new URL(ctx.request.url);
  const path = url.pathname.replace(/^\/api\/cg/, '');
  const rule = ALLOWED.find((r) => r.re.test(path));
  if (!rule) return Response.json({ error: 'path not allowed' }, { status: 400 });

  const qs = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (PARAMS.has(k) && /^[\w.]{1,64}$/.test(v)) qs.set(k, v);
  let ttl = rule.ttl;
  if (path.includes('/ohlcv/')) {
    // Candles that ended over an hour ago never change: cache them for a day.
    const before = Number(qs.get('before_timestamp') ?? 0);
    ttl = before && before < Date.now() / 1000 - 3600 ? 86400 : 60;
  }

  const t = cgTarget(ctx.env);
  const target = `${t.base}${path}${qs.size ? `?${qs}` : ''}`;
  const cache = caches.default;
  const cacheKey = new Request(`https://cg-cache.internal${path}?${qs}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const res = await fetch(target, { headers: { accept: 'application/json', ...t.headers } });
  const body = await res.text();
  const out = new Response(body, {
    status: res.status,
    headers: {
      'content-type': 'application/json',
      'cache-control': res.ok ? `public, max-age=${ttl}` : 'no-store',
      'x-cg-tier': t.tier,
    },
  });
  if (res.ok) ctx.waitUntil(cache.put(cacheKey, out.clone()));
  return out;
};
