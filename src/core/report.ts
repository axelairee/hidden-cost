// Price each swap against the market and add up the hidden cost.

import { LAMPORTS, SOL_MINT } from './constants';
import { type Confidence, type PriceBook, type RefPrice, directRate } from './pricing';
import type { PoolState, Swap } from './types';

export interface PricedSwap {
  swap: Swap;
  soldRef: RefPrice | null;
  boughtRef: RefPrice | null;
  solRef: RefPrice | null;
  /** Market value of what left the wallet / what came in, at the reference prices. */
  valueInUsd: number | null;
  valueOutUsd: number | null;
  /** Value lost inside the swap: slippage, price impact, DEX and app fees taken in tokens. */
  priceCostUsd: number | null;
  priceCostLowUsd: number | null;
  priceCostHighUsd: number | null;
  priceCostBps: number | null;
  baseFeeUsd: number | null;
  priorityFeeUsd: number | null;
  tipUsd: number | null;
  otherFeeUsd: number | null;
  totalCostUsd: number | null;
  confidence: Confidence | 'none';
  /** Reasons a number may be off; shown next to the row. */
  flags: string[];
  /** True when the row is used in the headline totals. */
  counted: boolean;
}

const CONF_ORDER: Confidence[] = ['low', 'medium', 'high'];
const minConf = (...c: Confidence[]) => CONF_ORDER[Math.min(...c.map((x) => CONF_ORDER.indexOf(x)))];

/** Above this the row is almost surely not a plain swap (or a price is wrong). */
export const OUTLIER_BPS = 2500;

/** False when the row's price-based numbers are not worth showing (no price, or an absurd result). */
export const reliable = (r: PricedSwap) => r.priceCostBps !== null && (r.counted || Math.abs(r.priceCostBps) <= OUTLIER_BPS);

/** True when either side was priced from the pool's own reserves rather than Coingecko candles. */
export const fromPool = (r: PricedSwap) => r.soldRef?.source === 'pool' || r.boughtRef?.source === 'pool';

export function priceSwap(swap: Swap, soldRef: RefPrice | null, boughtRef: RefPrice | null, solRef: RefPrice | null): PricedSwap {
  const flags: string[] = [];
  const sol = (lamports: number) => (solRef ? (lamports / LAMPORTS) * solRef.usd : null);
  const baseFeeUsd = sol(swap.baseFeeLamports);
  const priorityFeeUsd = sol(swap.priorityFeeLamports);
  const tipUsd = sol(swap.tipLamports);
  const otherFeeUsd = sol(swap.otherSolLamports);

  let valueInUsd = null, valueOutUsd = null, priceCostUsd = null, lo = null, hi = null, bps = null;
  let confidence: Confidence | 'none' = 'none';
  if (soldRef && boughtRef) {
    valueInUsd = swap.sold.amount * soldRef.usd;
    valueOutUsd = swap.bought.amount * boughtRef.usd;
    priceCostUsd = valueInUsd - valueOutUsd;
    lo = swap.sold.amount * soldRef.low - swap.bought.amount * boughtRef.high;
    hi = swap.sold.amount * soldRef.high - swap.bought.amount * boughtRef.low;
    bps = valueInUsd > 0 ? (priceCostUsd / valueInUsd) * 1e4 : null;
    confidence = minConf(soldRef.confidence, boughtRef.confidence);
    for (const n of [...soldRef.notes, ...boughtRef.notes]) if (!flags.includes(n)) flags.push(n);
    if (bps !== null && Math.abs(bps) > OUTLIER_BPS) {
      confidence = 'low';
      flags.push(`Cost of ${(bps / 100).toFixed(0)}% is too large to be normal slippage; check this one by hand.`);
    }
  } else {
    flags.push('No Coingecko market price found near this time for one of the tokens.');
  }
  if (!swap.route.some((r) => !r.includes('…'))) {
    flags.push('Program not recognised as a DEX; this may not be a swap.');
    if (confidence !== 'none') confidence = 'low';
  }
  const fees = [baseFeeUsd, priorityFeeUsd, tipUsd, otherFeeUsd];
  const feeSum = fees.every((x) => x !== null) ? (fees as number[]).reduce((a, b) => a + b, 0) : null;
  const totalCostUsd = priceCostUsd !== null && feeSum !== null ? priceCostUsd + feeSum : null;
  return {
    swap,
    soldRef,
    boughtRef,
    solRef,
    valueInUsd,
    valueOutUsd,
    priceCostUsd,
    priceCostLowUsd: lo,
    priceCostHighUsd: hi,
    priceCostBps: bps,
    baseFeeUsd,
    priorityFeeUsd,
    tipUsd,
    otherFeeUsd,
    totalCostUsd,
    confidence,
    flags,
    counted: confidence === 'high' || confidence === 'medium',
  };
}

export async function priceSwapWithBook(book: PriceBook, swap: Swap): Promise<PricedSwap> {
  const byCandles = await priceWithCandles(book, swap);
  if (byCandles.counted || !swap.pool) return byCandles;
  const byPool = await priceWithPool(book, swap, swap.pool);
  return byPool?.counted ? byPool : byCandles;
}

/**
 * Fallback for new and thin tokens (memecoins), where 1-minute candles are too sparse or move too
 * much: the arrival price is the pool's own price just before the swap, from its reserves in this
 * transaction. The quote token (SOL or USDC) is still priced with Coingecko candles.
 */
async function priceWithPool(book: PriceBook, swap: Swap, pool: PoolState): Promise<PricedSwap | null> {
  const q = await book.priceAt(pool.quote, swap.blockTime);
  if (!q || q.confidence === 'low') return null;
  const quoteRef: RefPrice = { ...q, low: q.usd, high: q.usd };
  const usd = (pool.preQuote / pool.preToken) * q.usd;
  const tokenRef: RefPrice = {
    mint: pool.mint,
    usd,
    low: usd,
    high: usd,
    pool: {
      address: pool.account,
      name: pool.kind === 'curve' ? 'Bonding curve' : 'Pool vaults',
      dex: pool.dex,
      reserveUsd: pool.realQuote * q.usd * (pool.kind === 'curve' ? 1 : 2),
      volume24hUsd: 0,
      baseMint: pool.mint,
      quoteMint: pool.quote,
    },
    timeframe: 'minute',
    candleTime: swap.blockTime,
    lagSec: 0,
    confidence: 'medium',
    notes: [
      `Priced from the ${pool.dex} pool's own reserves just before this swap, read from the transaction. Something earlier in the same block (such as a sandwich) is not seen.`,
    ],
    source: 'pool',
  };
  const solRef = pool.quote === SOL_MINT ? quoteRef : await book.priceAt(SOL_MINT, swap.blockTime);
  const buy = swap.bought.mint === pool.mint;
  return priceSwap(swap, buy ? quoteRef : tokenRef, buy ? tokenRef : quoteRef, solRef);
}

async function priceWithCandles(book: PriceBook, swap: Swap): Promise<PricedSwap> {
  const t = swap.blockTime;
  const [soldRef, boughtRef, solRef] = await Promise.all([
    book.priceAt(swap.sold.mint, t),
    book.priceAt(swap.bought.mint, t),
    book.priceAt(SOL_MINT, t),
  ]);
  // When the two tokens trade in one pool, use that pool's exchange rate for the
  // bought token: it avoids converting each side to USD separately, which adds noise.
  const rate = soldRef ? await directRate(book, swap.bought.mint, swap.sold.mint, t) : null;
  if (soldRef && rate && (!boughtRef || CONF_ORDER.indexOf(rate.confidence) >= CONF_ORDER.indexOf(boughtRef.confidence))) {
    const direct: RefPrice = {
      ...rate,
      usd: rate.usd * soldRef.usd,
      low: rate.low * soldRef.usd,
      high: rate.high * soldRef.usd,
      viaRate: true,
    };
    // The band now sits on the rate; the sold side's USD level only scales the result.
    return priceSwap(swap, { ...soldRef, low: soldRef.usd, high: soldRef.usd }, direct, solRef);
  }
  return priceSwap(swap, soldRef, boughtRef, solRef);
}

export interface Bucket {
  key: string;
  swaps: number;
  volumeUsd: number;
  priceCostUsd: number;
  feesUsd: number;
  totalUsd: number;
}

export interface Summary {
  swapsCounted: number;
  swapsNotCounted: number;
  volumeUsd: number;
  priceCostUsd: number;
  baseFeeUsd: number;
  priorityFeeUsd: number;
  tipUsd: number;
  otherFeeUsd: number;
  totalUsd: number;
  /** Total hidden cost per $ traded, in basis points. */
  totalBps: number;
  byVia: Bucket[];
  byToken: Bucket[];
  byDay: Bucket[];
}

export function summarize(rows: PricedSwap[], symbol: (mint: string) => string): Summary {
  const counted = rows.filter((r) => r.counted);
  const add = (m: Map<string, Bucket>, key: string, r: PricedSwap) => {
    const b = m.get(key) ?? { key, swaps: 0, volumeUsd: 0, priceCostUsd: 0, feesUsd: 0, totalUsd: 0 };
    const fees = (r.totalCostUsd ?? 0) - (r.priceCostUsd ?? 0);
    b.swaps++;
    b.volumeUsd += r.valueInUsd ?? 0;
    b.priceCostUsd += r.priceCostUsd ?? 0;
    b.feesUsd += fees;
    b.totalUsd += r.totalCostUsd ?? 0;
    m.set(key, b);
  };
  const byVia = new Map<string, Bucket>();
  const byToken = new Map<string, Bucket>();
  const byDay = new Map<string, Bucket>();
  const s = { volumeUsd: 0, priceCostUsd: 0, baseFeeUsd: 0, priorityFeeUsd: 0, tipUsd: 0, otherFeeUsd: 0, totalUsd: 0 };
  for (const r of counted) {
    s.volumeUsd += r.valueInUsd ?? 0;
    s.priceCostUsd += r.priceCostUsd ?? 0;
    s.baseFeeUsd += r.baseFeeUsd ?? 0;
    s.priorityFeeUsd += r.priorityFeeUsd ?? 0;
    s.tipUsd += r.tipUsd ?? 0;
    s.otherFeeUsd += r.otherFeeUsd ?? 0;
    s.totalUsd += r.totalCostUsd ?? 0;
    add(byVia, r.swap.via ?? 'Unknown', r);
    // The token side that is not SOL or a stablecoin is "the token traded".
    const t = [r.swap.bought.mint, r.swap.sold.mint].find((m) => !BORING.has(m)) ?? r.swap.bought.mint;
    add(byToken, symbol(t), r);
    add(byDay, new Date(r.swap.blockTime * 1000).toISOString().slice(0, 10), r);
  }
  const sorted = (m: Map<string, Bucket>) => [...m.values()].sort((a, b) => b.totalUsd - a.totalUsd);
  return {
    swapsCounted: counted.length,
    swapsNotCounted: rows.length - counted.length,
    ...s,
    totalBps: s.volumeUsd > 0 ? (s.totalUsd / s.volumeUsd) * 1e4 : 0,
    byVia: sorted(byVia),
    byToken: sorted(byToken),
    byDay: [...byDay.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}

const BORING = new Set([
  SOL_MINT,
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
]);
