// Parser tests on real mainnet transactions saved in test/fixtures.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOL_MINT, USDC_MINT } from '../src/core/constants';
import { parseSwap } from '../src/core/parse';
import type { RpcTransaction } from '../src/core/types';

const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as {
    wallet: string;
    tx: RpcTransaction;
    coingeckoTrade?: Record<string, string>;
  };

describe('parseSwap agrees with Coingecko trade records', () => {
  // For direct single-pool swaps, Coingecko's /pools/{pool}/trades lists the
  // exact token amounts. Our wallet-side parse must give the same numbers.
  for (const i of [0, 1, 2]) {
    it(`crosscheck-${i}`, () => {
      const { wallet, tx, coingeckoTrade: t } = load(`crosscheck-${i}`);
      const r = parseSwap(tx, wallet);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.swap.sold.mint).toBe(t!.from_token_address);
      expect(r.swap.bought.mint).toBe(t!.to_token_address);
      expect(r.swap.sold.amount).toBeCloseTo(Number(t!.from_token_amount), 9);
      expect(r.swap.bought.amount).toBeCloseTo(Number(t!.to_token_amount), 6);
      expect(r.swap.blockTime).toBe(Date.parse(t!.block_timestamp) / 1000);
    });
  }
});

describe('parseSwap on known transactions', () => {
  it('GMGN buy: USDC for a token, priority fee and SOL app fee split out', () => {
    const { wallet, tx } = load('gmgn-usdc-buy');
    const r = parseSwap(tx, wallet);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.swap;
    expect(s.via).toBe('GMGN');
    expect(s.sold).toEqual({ mint: USDC_MINT, amount: 100, decimals: 6 });
    expect(s.bought.mint).toBe('9mqveDudcaw3W11RG5wZfhqNAoPBs5qmNRXJEeRC1UpE');
    expect(s.bought.amount).toBeCloseTo(15421932.388537 - 9914101.558467, 6);
    expect(s.feePayer).toBe(true);
    expect(s.baseFeeLamports).toBe(5000);
    expect(s.priorityFeeLamports).toBe(3_000_000);
    // 100,000 lamports sent to GMGN's fee wallet: an app fee, not swap input.
    expect(s.otherSolLamports).toBe(100_000);
    expect(s.tipLamports).toBe(0);
  });

  it('Jupiter sell: USDC for SOL, fee removed from the SOL received', () => {
    const { wallet, tx } = load('jupiter-usdc-sol');
    const r = parseSwap(tx, wallet);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.swap.via).toBe('Jupiter');
    expect(r.swap.sold).toEqual({ mint: USDC_MINT, amount: 21.777144, decimals: 6 });
    // Native balance went up 389,371,106 lamports after paying a 5,273 lamport fee.
    expect(r.swap.bought.mint).toBe(SOL_MINT);
    expect(r.swap.bought.amount).toBeCloseTo((389_371_106 + 5_273) / 1e9, 9);
    expect(r.swap.priorityFeeLamports).toBe(273);
  });

  it('skips a swap whose output was mostly sent to another wallet', () => {
    const { wallet, tx } = load('swap-and-send');
    const r = parseSwap(tx, wallet);
    expect(r).toEqual({ ok: false, reason: 'swap-and-send' });
  });

  it('skips failed transactions', () => {
    const { wallet, tx } = load('jupiter-usdc-sol');
    const failed = { ...tx, meta: { ...tx.meta!, err: { InstructionError: [0, 'Custom'] } } };
    expect(parseSwap(failed, wallet)).toEqual({ ok: false, reason: 'failed' });
  });

  it('a wallet that is not part of the swap gets nothing', () => {
    const { tx } = load('jupiter-usdc-sol');
    expect(parseSwap(tx, '11111111111111111111111111111112').ok).toBe(false);
  });
});

describe('pool reserves read from the transaction (memecoin pricing)', () => {
  it('Pump.fun bonding curve buy: virtual reserves, solved SOL reserve agrees with the curve lamports', () => {
    const { wallet, tx } = load('pumpfun-curve-buy');
    const r = parseSwap(tx, wallet);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.swap.pool!;
    expect(p.kind).toBe('curve');
    expect(p.quote).toBe(SOL_MINT);
    expect(p.mint).toBe(r.swap.bought.mint);
    expect(p.preToken).toBeCloseTo(642_201_899.618759 + 73_000_000, 3);
    // 30 virtual SOL + 15.036 SOL held by the curve (less rent), within 1%.
    expect(p.preQuote / (30 + 15.036161692 - 0.0015)).toBeGreaterThan(0.99);
    expect(p.preQuote / (30 + 15.036161692 - 0.0015)).toBeLessThan(1.01);
    // The wallet paid more SOL than the tokens were worth at the pool's price before the trade.
    const atMid = r.swap.bought.amount * (p.preQuote / p.preToken);
    expect(r.swap.sold.amount).toBeGreaterThan(atMid);
    expect((r.swap.sold.amount - atMid) / r.swap.sold.amount).toBeLessThan(0.05);
  });

  it('PumpSwap pool with virtual SOL: the solved reserve is above the real SOL in the vault', () => {
    const { wallet, tx } = load('pumpswap-virtual-sell');
    const r = parseSwap(tx, wallet);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.swap.pool!;
    expect(p.kind).toBe('amm');
    expect(p.dex).toBe('PumpSwap');
    expect(p.realQuote).toBeCloseTo(1.218175077, 6);
    expect(p.preQuote).toBeGreaterThan(10 * p.realQuote);
    const atMid = r.swap.sold.amount * (p.preQuote / p.preToken);
    expect(atMid).toBeGreaterThan(r.swap.bought.amount);
  });

  it('a swap split across several venues gets no pool price', () => {
    const { wallet, tx } = load('multihop-meme-buy');
    const r = parseSwap(tx, wallet);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.swap.pool).toBeUndefined();
  });
});
