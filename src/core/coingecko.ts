// Coingecko on-chain API (network id "solana"). Every call goes through a
// Fetcher so the browser can use the server proxy (key kept server-side) and
// Node scripts and tests can call the API directly or read fixtures.

import { SOL_MINT, SOL_USDC_POOL, USDC_MINT } from './constants';

/** Fetch a Coingecko on-chain path such as "/networks/solana/pools/X/ohlcv/minute?...". */
export type Fetcher = (path: string) => Promise<any>;

export interface PoolInfo {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number;
  volume24hUsd: number;
  baseMint: string;
  quoteMint: string;
}

export interface Candle {
  t: number; // unix seconds, start of the candle
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface TokenMeta {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  coingeckoId: string | null;
}

const mintOf = (id: string | undefined) => (id ?? '').replace(/^solana_/, '');

const QUOTES = new Set([SOL_MINT, USDC_MINT, 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);

/**
 * Candidate reference pools for a token, best first.
 * A pool's score is min(liquidity, 24h volume): this drops pools with fake
 * reserves (huge liquidity, no trading) and pools with no liquidity.
 */
export async function referencePools(f: Fetcher, mint: string): Promise<PoolInfo[]> {
  if (mint === SOL_MINT || mint === USDC_MINT) {
    // One deep, well-known pool prices both SOL and USDC.
    const res = await f(`/networks/solana/pools/${SOL_USDC_POOL}`);
    const a = res?.data?.attributes ?? {};
    return [
      {
        address: SOL_USDC_POOL,
        name: a.name ?? 'SOL / USDC',
        dex: res?.data?.relationships?.dex?.data?.id ?? 'orca',
        reserveUsd: Number(a.reserve_in_usd ?? 0),
        volume24hUsd: Number(a.volume_usd?.h24 ?? 0),
        baseMint: SOL_MINT,
        quoteMint: USDC_MINT,
      },
    ];
  }
  const res = await f(`/networks/solana/tokens/${mint}/pools?page=1`);
  const pools: PoolInfo[] = (res?.data ?? []).map((p: any) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    dex: p.relationships?.dex?.data?.id ?? '',
    reserveUsd: Number(p.attributes.reserve_in_usd ?? 0),
    volume24hUsd: Number(p.attributes.volume_usd?.h24 ?? 0),
    baseMint: mintOf(p.relationships?.base_token?.data?.id),
    quoteMint: mintOf(p.relationships?.quote_token?.data?.id),
  }));
  const score = (p: PoolInfo) => {
    const other = p.baseMint === mint ? p.quoteMint : p.baseMint;
    const quoteBonus = QUOTES.has(other) ? 1 : 0.5; // a SOL/USDC/USDT pair prices cleaner
    return Math.min(p.reserveUsd, p.volume24hUsd) * quoteBonus;
  };
  return pools
    .filter((p) => p.reserveUsd > 0 && (p.baseMint === mint || p.quoteMint === mint))
    .sort((a, b) => score(b) - score(a))
    .slice(0, 3);
}

export type Timeframe = 'minute' | 'hour';

/**
 * OHLCV of `mint` in a pool. currency "usd" gives its USD price; "token" gives its
 * price in the pool's other token (no USD conversion, so less noise).
 */
export function ohlcvPath(pool: string, mint: string, tf: Timeframe, before: number, limit: number, currency: 'usd' | 'token' = 'usd'): string {
  return `/networks/solana/pools/${pool}/ohlcv/${tf}?aggregate=1&before_timestamp=${before}&limit=${limit}&currency=${currency}&token=${mint}`;
}

export function parseCandles(res: any): Candle[] {
  const list: number[][] = res?.data?.attributes?.ohlcv_list ?? [];
  return list
    .map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }))
    .filter((k) => Number.isFinite(k.c) && k.c > 0)
    .sort((a, b) => a.t - b.t);
}

export async function tokenMeta(f: Fetcher, mints: string[]): Promise<Map<string, TokenMeta>> {
  const out = new Map<string, TokenMeta>();
  for (let i = 0; i < mints.length; i += 30) {
    const chunk = mints.slice(i, i + 30);
    const res = await f(`/networks/solana/tokens/multi/${chunk.join(',')}`);
    for (const t of res?.data ?? []) {
      const a = t.attributes;
      out.set(a.address, {
        mint: a.address,
        symbol: a.symbol ?? '?',
        name: a.name ?? '',
        image: a.image_url && a.image_url !== 'missing.png' ? a.image_url : null,
        coingeckoId: a.coingecko_coin_id ?? null,
      });
    }
  }
  return out;
}
