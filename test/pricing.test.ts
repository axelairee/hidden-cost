// Reference price and cost maths on hand-made candles.
import { describe, expect, it } from 'vitest';
import type { Candle, PoolInfo } from '../src/core/coingecko';
import { SOL_MINT, USDC_MINT } from '../src/core/constants';
import { refFromCandles } from '../src/core/pricing';
import { priceSwap, summarize } from '../src/core/report';
import type { Swap } from '../src/core/types';

const deep: PoolInfo = { address: 'P', name: 'X / SOL', dex: 'orca', reserveUsd: 5_000_000, volume24hUsd: 9e6, baseMint: 'X', quoteMint: SOL_MINT };
const thin: PoolInfo = { ...deep, reserveUsd: 8_000 };
const T = 1_796_000_020; // 40 s into a minute (1_796_000_020 % 60 === 40)
const M = T - 40;
const k = (t: number, o: number, h: number, l: number, c: number): Candle => ({ t, o, h, l, c, v: 1 });

describe('refFromCandles', () => {
  it('uses the close of the last candle before the trade minute', () => {
    const r = refFromCandles('X', deep, 'minute', [k(M - 120, 1, 1, 1, 1.0), k(M - 60, 1, 1.01, 0.99, 1.002), k(M, 1.002, 1.004, 1.0, 1.003)], T);
    expect(r!.usd).toBe(1.002);
    expect(r!.candleTime).toBe(M - 60);
    expect(r!.lagSec).toBe(40);
    // Band = arrival price widened by the trade minute's high/low.
    expect(r!.low).toBe(1.0);
    expect(r!.high).toBe(1.004);
    expect(r!.confidence).toBe('high');
  });

  it('ignores candles after the trade', () => {
    const r = refFromCandles('X', deep, 'minute', [k(M - 60, 1, 1, 1, 2), k(M + 60, 9, 9, 9, 9)], T);
    expect(r!.usd).toBe(2);
  });

  it('thin pool is low confidence and says why', () => {
    const r = refFromCandles('X', thin, 'minute', [k(M - 60, 1, 1, 1, 1)], T);
    expect(r!.confidence).toBe('low');
    expect(r!.notes.join(' ')).toMatch(/Thin pool/);
  });

  it('stale market data lowers confidence', () => {
    const r = refFromCandles('X', deep, 'minute', [k(M - 900, 1, 1, 1, 1)], T);
    expect(r!.lagSec).toBe(900 - 60 + 40);
    expect(r!.confidence).toBe('low');
  });

  it('falls back to the trade candle open when nothing came before', () => {
    const r = refFromCandles('X', deep, 'minute', [k(M, 1.5, 1.6, 1.4, 1.55)], T);
    expect(r!.usd).toBe(1.5);
    expect(r!.confidence).not.toBe('high');
  });

  it('returns null with no usable candle', () => {
    expect(refFromCandles('X', deep, 'minute', [k(M - 7200, 1, 1, 1, 1)], T)).toBeNull();
  });
});

describe('priceSwap', () => {
  const swap: Swap = {
    signature: 'sig',
    slot: 1,
    blockTime: T,
    wallet: 'W',
    sold: { mint: SOL_MINT, amount: 10, decimals: 9 },
    bought: { mint: USDC_MINT, amount: 1985, decimals: 6 },
    feePayer: true,
    baseFeeLamports: 5000,
    priorityFeeLamports: 995_000,
    tipLamports: 1_000_000,
    otherSolLamports: 0,
    rentLamports: 0,
    route: ['Jupiter', 'Orca Whirlpool'],
    via: 'Jupiter',
  };
  const ref = (mint: string, usd: number, low = usd, high = usd) => ({
    mint, usd, low, high, pool: deep, timeframe: 'minute' as const, candleTime: M - 60, lagSec: 40, confidence: 'high' as const, notes: [],
  });

  it('cost = market value out − market value in, plus fees in SOL', () => {
    const p = priceSwap(swap, ref(SOL_MINT, 200), ref(USDC_MINT, 1), ref(SOL_MINT, 200));
    expect(p.valueInUsd).toBe(2000);
    expect(p.valueOutUsd).toBe(1985);
    expect(p.priceCostUsd).toBe(15);
    expect(p.priceCostBps).toBeCloseTo(75, 9);
    expect(p.baseFeeUsd).toBeCloseTo(0.001, 12);
    expect(p.priorityFeeUsd).toBeCloseTo(0.199, 12);
    expect(p.tipUsd).toBeCloseTo(0.2, 12);
    expect(p.totalCostUsd).toBeCloseTo(15.4, 9);
    expect(p.counted).toBe(true);
  });

  it('range follows the reference bands', () => {
    const p = priceSwap(swap, ref(SOL_MINT, 200, 199, 201), ref(USDC_MINT, 1, 0.999, 1.001), ref(SOL_MINT, 200));
    expect(p.priceCostLowUsd).toBeCloseTo(1990 - 1985 * 1.001, 9);
    expect(p.priceCostHighUsd).toBeCloseTo(2010 - 1985 * 0.999, 9);
  });

  it('absurd costs are flagged and left out of totals', () => {
    const p = priceSwap(swap, ref(SOL_MINT, 2000), ref(USDC_MINT, 1), ref(SOL_MINT, 200));
    expect(p.confidence).toBe('low');
    expect(p.counted).toBe(false);
    const s = summarize([p], () => 'X');
    expect(s.swapsCounted).toBe(0);
    expect(s.totalUsd).toBe(0);
  });

  it('missing price means no cost and not counted', () => {
    const p = priceSwap(swap, null, ref(USDC_MINT, 1), ref(SOL_MINT, 200));
    expect(p.priceCostUsd).toBeNull();
    expect(p.counted).toBe(false);
  });
});
