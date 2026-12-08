// Market reference price of a token at a given second, from Coingecko on-chain
// OHLCV. We use the "arrival price": the close of the last 1-minute candle that
// ended before the trade's minute, so the user's own trade cannot move it.
// The trade minute's own high/low gives an honest error band.

import {
  type Candle,
  type Fetcher,
  type PoolInfo,
  type Timeframe,
  ohlcvPath,
  parseCandles,
  referencePools,
} from './coingecko';

export type Confidence = 'high' | 'medium' | 'low';

export interface RefPrice {
  mint: string;
  usd: number;
  /** Band the true market price most likely sat in around the trade. */
  low: number;
  high: number;
  pool: PoolInfo;
  timeframe: Timeframe;
  /** Start time of the candle whose close is the reference. */
  candleTime: number;
  /** Seconds between the reference candle's close and the trade. */
  lagSec: number;
  confidence: Confidence;
  notes: string[];
  /** True when the price comes from the exchange rate against the other token of the swap. */
  viaRate?: boolean;
  /** 'pool': the pool's own reserves just before the swap, read from the transaction. */
  source?: 'candles' | 'pool';
}

const TF_SEC: Record<Timeframe, number> = { minute: 60, hour: 3600 };
const LIMIT = 500;

interface Segment {
  from: number; // covered from this time (inclusive)
  to: number; // up to this time (exclusive)
  candles: Candle[];
}

export class PriceBook {
  private pools = new Map<string, Promise<PoolInfo[]>>();
  private segments = new Map<string, Segment[]>();
  private inflight = new Map<string, Promise<Segment>>();
  /** Number of API calls made, for the "data used" panel. */
  calls = 0;

  constructor(private f: Fetcher) {}

  private fetch(path: string) {
    this.calls++;
    return this.f(path);
  }

  poolsFor(mint: string): Promise<PoolInfo[]> {
    let p = this.pools.get(mint);
    if (!p) {
      p = referencePools((path) => this.fetch(path), mint);
      this.pools.set(mint, p);
    }
    return p;
  }

  /** Candles of one pool around time ts (at least 30 periods before it). */
  async candles(pool: string, mint: string, tf: Timeframe, ts: number, currency: 'usd' | 'token' = 'usd'): Promise<Candle[]> {
    const step = TF_SEC[tf];
    const key = `${pool}|${mint}|${tf}|${currency}`;
    const need = ts - 30 * step;
    const segs = this.segments.get(key) ?? [];
    let seg = segs.find((s) => s.from <= need && s.to > ts);
    if (!seg) {
      // Ask for candles ending a little after ts so later swaps can reuse them.
      const before = Math.min(Math.floor(ts / step) * step + 60 * step, Math.floor(Date.now() / 1000));
      const fk = `${key}|${before}`;
      let p = this.inflight.get(fk);
      if (!p) {
        p = this.fetch(ohlcvPath(pool, mint, tf, before, LIMIT, currency)).then((res) => {
          const candles = parseCandles(res);
          // Only trust what came back: the API may cap the time span of one answer,
          // so fewer than LIMIT candles does not prove there is no older history.
          const from = candles.length ? candles[0].t : before;
          const s = { from, to: before, candles };
          this.segments.set(key, [...(this.segments.get(key) ?? []), s]);
          return s;
        });
        this.inflight.set(fk, p);
      }
      seg = await p;
    }
    return seg.candles;
  }

  /** Reference price for one leg. Returns null when no pool has data near ts. */
  async priceAt(mint: string, ts: number): Promise<RefPrice | null> {
    const pools = await this.poolsFor(mint);
    let best: RefPrice | null = null;
    for (const tf of ['minute', 'hour'] as Timeframe[]) {
      for (const pool of pools) {
        const r = refFromCandles(mint, pool, tf, await this.candles(pool.address, mint, tf, ts), ts);
        if (r && (!best || rank(r) > rank(best))) best = r;
        if (best?.confidence === 'high') return best;
      }
      if (best && best.confidence !== 'low') return best;
    }
    return best;
  }
}

/**
 * Price of `mint` in units of `other`, from a pool that holds both tokens.
 * Null when neither token's reference pools pair them directly.
 */
export async function directRate(book: PriceBook, mint: string, other: string, ts: number): Promise<RefPrice | null> {
  const pools = [...(await book.poolsFor(mint)), ...(await book.poolsFor(other))].filter(
    (p) => (p.baseMint === mint && p.quoteMint === other) || (p.baseMint === other && p.quoteMint === mint),
  );
  let best: RefPrice | null = null;
  for (const pool of pools) {
    const r = refFromCandles(mint, pool, 'minute', await book.candles(pool.address, mint, 'minute', ts, 'token'), ts);
    if (r && (!best || rank(r) > rank(best))) best = r;
    if (best?.confidence === 'high') break;
  }
  return best;
}

const rank = (r: RefPrice) => ({ high: 3, medium: 2, low: 1 })[r.confidence] - r.lagSec / 1e6;

/** Pure function: pick the arrival candle and grade the reference. Exported for tests. */
export function refFromCandles(
  mint: string,
  pool: PoolInfo,
  tf: Timeframe,
  candles: Candle[],
  ts: number,
): RefPrice | null {
  const step = TF_SEC[tf];
  const bucket = Math.floor(ts / step) * step;
  let prev: Candle | undefined;
  let same: Candle | undefined;
  for (const k of candles) {
    if (k.t < bucket) prev = k;
    else if (k.t === bucket) same = k;
  }
  const notes: string[] = [];
  let usd: number, candleTime: number, lagSec: number;
  if (prev && ts - (prev.t + step) <= 30 * 60) {
    usd = prev.c;
    candleTime = prev.t;
    lagSec = Math.max(0, ts - (prev.t + step));
  } else if (same) {
    // No trade in the pool shortly before: only the trade's own candle is left.
    usd = same.o;
    candleTime = same.t;
    lagSec = 0;
    notes.push('Only the candle of the trade itself was found; it may include this trade.');
  } else {
    return null;
  }
  let low = usd;
  let high = usd;
  if (same) {
    low = Math.min(low, same.l);
    high = Math.max(high, same.h);
  }

  const reserve = pool.reserveUsd;
  const bandPct = (high - low) / usd;
  let confidence: Confidence;
  if (tf === 'minute' && reserve >= 250_000 && lagSec <= 120 && bandPct <= 0.01 && notes.length === 0) {
    confidence = 'high';
  } else if (tf === 'minute' && reserve >= 25_000 && lagSec <= 600 && bandPct <= 0.05) {
    confidence = 'medium';
  } else {
    confidence = 'low';
  }
  if (reserve < 25_000) notes.push(`Thin pool: about $${Math.round(reserve).toLocaleString('en-US')} of liquidity.`);
  if (lagSec > 120) notes.push(`Last market trade was ${Math.round(lagSec / 60)} min before this swap.`);
  if (bandPct > 0.01) notes.push(`Price moved ${(bandPct * 100).toFixed(1)}% within the trade's ${tf}.`);
  if (tf === 'hour') notes.push('No 1-minute data near the trade; hourly candle used.');
  return { mint, usd, low, high, pool, timeframe: tf, candleTime, lagSec, confidence, notes };
}
