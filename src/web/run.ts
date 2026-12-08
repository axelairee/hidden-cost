// Browser pipeline: wallet -> recent transactions -> swaps -> priced swaps.

import { type Fetcher, type TokenMeta, tokenMeta } from '../core/coingecko';
import { parseSwap } from '../core/parse';
import { PriceBook } from '../core/pricing';
import { type PricedSwap, priceSwapWithBook } from '../core/report';
import { SolanaRpc } from '../core/rpc';
import type { SkipReason } from '../core/types';

export interface Progress {
  scanned: number;
  total: number;
  swaps: number;
  priced: number;
  phase: 'signatures' | 'transactions' | 'prices' | 'done';
}

export interface RunResult {
  rows: PricedSwap[];
  skipped: Record<SkipReason, number>;
  meta: Map<string, TokenMeta>;
  cgCalls: number;
  txScanned: number;
}

export async function loadConfig(): Promise<{ cgTier: string; rpc: string }> {
  try {
    const r = await fetch('/api/config');
    if (r.ok) return r.json();
  } catch {
    /* static preview without functions */
  }
  return { cgTier: 'public', rpc: '/api/rpc' };
}

export function browserFetcher(tier: string): Fetcher {
  const gap = tier === 'pro' ? 120 : 2100;
  let next = 0;
  return async (path) => {
    for (let attempt = 0; ; attempt++) {
      const wait = next - Date.now();
      next = Math.max(Date.now(), next) + gap;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const res = await fetch(`/api/cg${path}`);
      if (res.status === 429 && attempt < 5) {
        await new Promise((r) => setTimeout(r, 8000 * (attempt + 1)));
        continue;
      }
      if ((res.status === 408 || res.status >= 500) && attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Coingecko API error ${res.status}`);
      return res.json();
    }
  };
}

export async function runReport(
  wallet: string,
  txLimit: number,
  onProgress: (p: Progress, row?: PricedSwap) => void,
): Promise<RunResult> {
  const cfg = await loadConfig();
  const rpc = new SolanaRpc(new URL(cfg.rpc, location.href).toString(), (cfg as any).privateRpc ? 60 : 260);
  const f = browserFetcher(cfg.cgTier);
  const book = new PriceBook(f);
  const p: Progress = { scanned: 0, total: 0, swaps: 0, priced: 0, phase: 'signatures' };
  onProgress(p);

  const sigs = [];
  let before: string | undefined;
  while (sigs.length < txLimit) {
    const page = await rpc.signatures(wallet, Math.min(1000, txLimit - sigs.length), before);
    sigs.push(...page);
    if (page.length === 0 || page.length < Math.min(1000, txLimit)) break;
    before = page.at(-1)!.signature;
  }
  const ok = sigs.filter((s) => !s.err);
  const skipped: Record<SkipReason, number> = { failed: sigs.length - ok.length, 'no-swap': 0, 'multi-asset': 0, 'swap-and-send': 0, 'no-meta': 0 };
  p.total = ok.length;
  p.phase = 'transactions';
  onProgress(p);

  const rows: PricedSwap[] = [];
  const pricing: Promise<void>[] = [];
  for (const s of ok) {
    const tx = await rpc.transaction(s.signature).catch(() => null);
    p.scanned++;
    if (!tx) {
      skipped['no-meta']++;
      onProgress(p);
      continue;
    }
    const r = parseSwap(tx, wallet);
    if (!r.ok) {
      skipped[r.reason]++;
      onProgress(p);
      continue;
    }
    p.swaps++;
    onProgress(p);
    // Price while we keep reading transactions.
    pricing.push(
      priceSwapWithBook(book, r.swap).then((row) => {
        rows.push(row);
        p.priced++;
        onProgress(p, row);
      }),
    );
  }
  p.phase = 'prices';
  onProgress(p);
  await Promise.all(pricing);
  const mints = [...new Set(rows.flatMap((r) => [r.swap.sold.mint, r.swap.bought.mint]))];
  const meta = await tokenMeta(f, mints).catch(() => new Map<string, TokenMeta>());
  rows.sort((a, b) => b.swap.blockTime - a.swap.blockTime);
  p.phase = 'done';
  onProgress(p);
  return { rows, skipped, meta, cgCalls: book.calls + Math.ceil(mints.length / 30), txScanned: sigs.length };
}
