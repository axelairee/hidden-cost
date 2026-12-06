// Plain-language findings computed from the priced swaps. Each one states the
// numbers it is based on; none of them is financial advice.

import type { PricedSwap, Summary } from './report';

export interface Insight {
  title: string;
  detail: string;
}

const usd = (x: number) =>
  Math.abs(x) >= 100 ? `$${x.toFixed(0)}` : Math.abs(x) >= 1 ? `$${x.toFixed(2)}` : `$${x.toFixed(3)}`;
const bps = (x: number) => `${x.toFixed(0)} bps`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};
const weightedBps = (rows: PricedSwap[]) => {
  const v = rows.reduce((a, r) => a + (r.valueInUsd ?? 0), 0);
  const c = rows.reduce((a, r) => a + (r.totalCostUsd ?? 0), 0);
  return v > 0 ? (c / v) * 1e4 : 0;
};

export function insights(rows: PricedSwap[], s: Summary): Insight[] {
  const out: Insight[] = [];
  const counted = rows.filter((r) => r.counted);
  if (counted.length === 0 || s.totalUsd <= 0) return out;

  // 1. Where the cost comes from.
  const speed = s.priorityFeeUsd + s.tipUsd;
  if (speed / s.totalUsd >= 0.25) {
    const med = median(counted.filter((r) => r.swap.feePayer).map((r) => (r.priorityFeeUsd ?? 0) + (r.tipUsd ?? 0)));
    out.push({
      title: `${Math.round((speed / s.totalUsd) * 100)}% of your hidden cost is priority fees and tips`,
      detail: `You paid ${usd(speed)} to land transactions faster (median ${usd(med)} per swap). Most wallets and apps let you lower this setting.`,
    });
  } else if (s.priceCostUsd / s.totalUsd >= 0.6) {
    out.push({
      title: `${Math.round((s.priceCostUsd / s.totalUsd) * 100)}% of your hidden cost is lost inside the swap`,
      detail: `Slippage, price impact and fees taken in tokens cost ${usd(s.priceCostUsd)}. Network fees were small next to that.`,
    });
  }

  // 2. Apps / routes compared (only with enough swaps in each).
  const vias = s.byVia.filter((b) => b.swaps >= 3 && b.volumeUsd > 0);
  if (vias.length >= 2) {
    const ranked = vias.map((b) => ({ ...b, bps: (b.totalUsd / b.volumeUsd) * 1e4 })).sort((a, b) => a.bps - b.bps);
    const best = ranked[0];
    const worst = ranked.at(-1)!;
    if (worst.bps - best.bps >= 10) {
      out.push({
        title: `${worst.key} cost you ${bps(worst.bps)}, ${best.key} only ${bps(best.bps)}`,
        detail: `Over ${worst.swaps} swaps via ${worst.key} and ${best.swaps} via ${best.key}. Token mix differs, so compare like with like before switching.`,
      });
    }
  }

  // 3. Thin pools.
  const thin = counted.filter((r) => Math.min(r.soldRef?.pool.reserveUsd ?? Infinity, r.boughtRef?.pool.reserveUsd ?? Infinity) < 100_000);
  const deep = counted.filter((r) => !thin.includes(r));
  if (thin.length >= 2 && deep.length >= 2) {
    const tb = weightedBps(thin);
    const db = weightedBps(deep);
    if (tb > db + 20) {
      out.push({
        title: `Tokens with thin liquidity cost ${bps(tb)} vs ${bps(db)} for the rest`,
        detail: `${thin.length} swaps were in tokens whose best pool held under $100k. Smaller orders or limit orders lose less there.`,
      });
    }
  }

  // 4. Size effect.
  const big = counted.filter((r) => (r.valueInUsd ?? 0) >= 1000);
  const small = counted.filter((r) => (r.valueInUsd ?? 0) < 1000);
  if (big.length >= 2 && small.length >= 2) {
    const bb = weightedBps(big);
    const sb = weightedBps(small);
    if (Math.abs(bb - sb) >= 15) {
      out.push({
        title: bb > sb ? `Big swaps (≥ $1,000) cost more: ${bps(bb)} vs ${bps(sb)}` : `Small swaps cost more: ${bps(sb)} vs ${bps(bb)} for big ones`,
        detail:
          bb > sb
            ? 'Price impact grows with size. Splitting large orders may help.'
            : 'Fixed fees weigh more on small orders. Fewer, larger swaps would pay less per dollar.',
      });
    }
  }

  // 5. The single most expensive swap.
  const worstRow = [...counted].sort((a, b) => (b.totalCostUsd ?? 0) - (a.totalCostUsd ?? 0))[0];
  if (worstRow && (worstRow.totalCostUsd ?? 0) > 0) {
    out.push({
      title: `Your most expensive swap cost ${usd(worstRow.totalCostUsd!)}`,
      detail: `${new Date(worstRow.swap.blockTime * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC, ${bps(
        worstRow.priceCostBps ?? 0,
      )} lost in the swap. It is highlighted in the table below.`,
    });
  }
  return out;
}
