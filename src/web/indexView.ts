// The Swap Cost Index page, and the "you vs everyone" block in a wallet report.
import type { PricedSwap } from '../core/report';
import { venueOf } from '../core/constants';
import type { SwapPlan } from './swap';

const shortId = (id: string) => `${id.slice(0, 4)}…${id.slice(-4)}`;

export interface Stats {
  wallets: number;
  pricedWallets?: number;
  swaps: number;
  counted: number;
  volume: number;
  costPer100: number | null;
  medianBps: number | null;
  priceBps: number | null;
  prioMedian: number | null;
  prioMean: number | null;
  tipShare: number | null;
  tipMedianWhenPaid: number | null;
  appFeeShare: number | null;
  speedPerSwap: number | null;
  speedPer100: number | null;
}
type AppCost = { app: string; counted: number; wallets?: number; medianBps: number | null };
export interface IndexData {
  generatedAt: string;
  from: number;
  to: number;
  method: string;
  all: Stats;
  apps: (Stats & { app: string; examples: string[] })[];
  liquidity: (Stats & { band: string; byApp: AppCost[]; byVenue?: { venue: string; apps: AppCost[] }[] })[];
  size: (Stats & { band: string })[];
  dist: { speedPerSwap: number[]; costPer100: number[] };
  programIds?: Record<string, string>;
  evidence?: { title: string; text: string; sig: string }[];
}

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (x: number | null | undefined) => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  const a = Math.abs(x);
  const s = a >= 1000 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 0.995 ? a.toFixed(2) : a >= 0.01 ? a.toFixed(3) : a === 0 ? '0' : a.toFixed(4);
  return `${x < 0 ? '−' : ''}$${s}`;
};
const per100 = (bps: number | null) => (bps === null ? '–' : money(bps / 100));
const share = (f: number | null) => (f === null ? '–' : f === 0 ? '0%' : f < 0.01 ? '<1%' : `${Math.round(f * 100)}%`);
const date = (t: number) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const MIN_COUNTED = 10;
const MIN_WALLETS = 8;

let data: IndexData | null = null;
export async function loadIndex(): Promise<IndexData | null> {
  if (data) return data;
  try {
    data = (await (await fetch('/index.json')).json()) as IndexData;
  } catch {
    data = null;
  }
  return data;
}

export function renderIndex(d: IndexData) {
  const a = d.all;
  $('ix-sub').textContent = `${a.wallets.toLocaleString()} real Solana wallets · ${a.swaps.toLocaleString()} swaps · ${date(d.from)} to ${date(d.to)} · priced with Coingecko on-chain data. Updated ${new Date(d.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.`;
  const k = (label: string, v: string, sub: string, cls = '') => `<div class="panel"><span class="k">${label}</span><span class="v ${cls}">${v}</span><small>${sub}</small></div>`;
  $('ix-kpis').innerHTML = [
    k('Median cost per $100', per100(a.medianBps), `typical wallet, ${a.counted.toLocaleString()} priced swaps`, 'cost'),
    k('Median fees in SOL per swap', money(a.speedPerSwap), 'priority fee + Jito tip + app fee'),
    k('Swaps with a Jito tip', share(a.tipShare), `median tip ${money(a.tipMedianWhenPaid)} when paid`),
    k('Swaps with extra SOL paid', share(a.appFeeShare), 'app fees and other SOL beyond the swap'),
  ].join('');

  $('ix-findings').innerHTML =
    findings(d)
      .map((f) => `<p><b>${f.t}</b>${f.d}</p>`)
      .join('') +
    (d.evidence ?? [])
      .map((e) => `<p><b>${esc(e.title)}</b>${esc(e.text)} <a href="https://solscan.io/tx/${e.sig}" target="_blank" rel="noopener">See the transaction</a></p>`)
      .join('');

  const rankable = (x: IndexData['apps'][number]) => x.counted >= MIN_COUNTED && (x.pricedWallets ?? x.wallets) >= MIN_WALLETS && x.medianBps !== null;
  const apps = [...d.apps].sort((x, y) => (rankable(x) ? x.medianBps! : 1e9 + y.swaps * 0) - (rankable(y) ? y.medianBps! : 1e9) || y.swaps - x.swaps);
  const ranked = apps.filter(rankable);
  const max = Math.max(...ranked.map((x) => x.medianBps as number), 1);
  $('ix-apps').innerHTML =
    '<thead><tr><th>App or route</th><th class="num">Wallets</th><th class="num">Swaps</th><th>Cost per $100 (median)</th><th></th><th class="num">Priority fee per swap</th><th class="num">Jito tip</th><th class="num">Extra SOL paid</th></tr></thead><tbody>' +
    apps
      .map((x, i) => {
        const ok = rankable(x);
        const id = d.programIds?.[x.app];
        const name = x.app.includes('…')
          ? `${id ? `<a href="https://solscan.io/account/${id}" target="_blank" rel="noopener">Unlabelled program</a>` : 'Unlabelled program'}<small>${esc(x.app)}</small>`
          : id
            ? `<a href="https://solscan.io/account/${id}" target="_blank" rel="noopener">${esc(x.app)}</a><small>${esc(x.app === 'Unknown trading bot' ? shortId(id) : '')}</small>`
            : esc(x.app);
        return `<tr class="${ok && i === 0 ? 'best' : ''}"><td class="appname">${name}</td><td class="num">${x.wallets}</td><td class="num">${x.swaps}</td>
          <td class="barcell">${ok ? `<div class="mbar" style="width:${Math.max(2, ((x.medianBps as number) / max) * 100)}%"></div>` : `<span class="dim">${(x.pricedWallets ?? x.wallets) < MIN_WALLETS ? 'too few wallets with a priced swap' : 'too few priced swaps'}</span>`}</td>
          <td class="num">${ok ? per100(x.medianBps) : '–'}<small>${x.counted} priced, ${x.pricedWallets ?? '?'} wallets</small></td>
          <td class="num">${money(x.prioMedian)}<small>mean ${money(x.prioMean)}</small></td>
          <td class="num">${share(x.tipShare)}</td><td class="num">${share(x.appFeeShare)}</td></tr>`;
      })
      .join('') +
    '</tbody>';
  $('ix-apps-note').textContent = `Apps with fewer than ${MIN_COUNTED} priced swaps or ${MIN_WALLETS} wallets are listed for fees only. "Unlabelled program" is a router or trading bot with no public name; it links to the program on Solscan. \"Unknown trading bot\" is one such program (6Vo3…uTAB) that many memecoin wallets trade through. Every wallet gets one vote (the median of each wallet's own median), so a few very active wallets or extreme swaps cannot drive the ranking. Shares are averaged per wallet too. \"Extra SOL paid\" is SOL that left the wallet beyond the swap, network fee, priority fee and tips: mostly app and bot fees.`;

  // Apps as rows, liquidity bands as columns.
  const bandApps = apps.filter((x) => d.liquidity.some((b) => b.byApp.some((y) => y.app === x.app)));
  const short = (b: string) => b.replace('Under ', '< ').replace('Over ', '> ').replace(' to ', '–');
  $('ix-liq').innerHTML =
    `<thead><tr><th>App or route</th>${d.liquidity.map((b) => `<th class="num">${short(b.band)}</th>`).join('')}</tr></thead><tbody>` +
    `<tr><td class="appname">All swaps</td>${d.liquidity.map((b) => `<td class="num">${b.counted >= 10 ? per100(b.medianBps) : '–'}<small>${b.counted}</small></td>`).join('')}</tr>` +
    bandApps
      .map((x) => {
        const cells = d.liquidity.map((b) => {
          const c = b.byApp.find((y) => y.app === x.app);
          return `<td class="num">${c ? `${per100(c.medianBps)}<small>${c.counted}</small>` : '<span class="dim">–</span>'}</td>`;
        });
        return `<tr><td>${x.app.includes('…') ? `Unlabelled <small>${esc(x.app)}</small>` : esc(x.app)}</td>${cells.join('')}</tr>`;
      })
      .join('') +
    '</tbody>';

  $('ix-size').innerHTML =
    '<thead><tr><th>Trade size</th><th class="num">Swaps</th><th class="num">Cost per $100</th><th class="num">Fees in SOL per swap</th></tr></thead><tbody>' +
    d.size
      .map((b) => `<tr><td>${b.band}</td><td class="num">${b.swaps}</td><td class="num">${b.counted >= 5 ? per100(b.medianBps) : '–'}<small>${b.counted} priced</small></td><td class="num">${money(b.speedPerSwap)}</td></tr>`)
      .join('') +
    '</tbody>';
  $('ix-method').textContent = d.method;
}

const label = (app: string) => (app.includes('…') ? `an unlabelled program (${app})` : app);

/** Plain findings computed from the Index data; each one names the numbers it rests on. */
function findings(d: IndexData): { t: string; d: string }[] {
  const out: { t: string; d: string }[] = [];
  // 1. Same kind of token, cheapest vs dearest app (the band with the most priced swaps).
  const gap = biggestGap(d);
  if (gap)
    out.push({
      t: `Same tokens, ${gap.ratio.toFixed(1)}× the cost`,
      d: `On tokens whose best pool holds ${gap.band.toLowerCase()}, the typical wallet routing via ${esc(label(gap.hi.app))} paid ${per100(gap.hi.medianBps)} per $100, against ${per100(gap.lo.medianBps)} via ${esc(label(gap.lo.app))} (${gap.hi.wallets} and ${gap.lo.wallets} wallets, ${gap.hi.counted} and ${gap.lo.counted} priced swaps).`,
    });
  // 2. Priority fees: the app whose users pay the most per swap, against the Index median.
  const pr = d.apps.filter((a) => a.swaps >= 30 && a.wallets >= MIN_WALLETS && a.prioMedian !== null).sort((a, b) => (b.prioMedian as number) - (a.prioMedian as number))[0];
  if (pr && d.all.prioMedian && pr.prioMedian! >= d.all.prioMedian * 5)
    out.push({
      t: `Priority fees ${Math.round(pr.prioMedian! / d.all.prioMedian)}× the median`,
      d: `The typical wallet trading via ${esc(label(pr.app))} paid ${money(pr.prioMedian)} in priority fees per swap, while the typical wallet in the Index paid ${money(d.all.prioMedian)} (${pr.wallets} wallets, ${pr.swaps} swaps). Most trading apps let you set this lower.`,
    });
  // 3. Thin vs deep tokens.
  const thin = d.liquidity[0];
  const deep = d.liquidity.filter((b) => b.counted >= 20 && b !== thin).sort((a, b) => (a.medianBps ?? 1e9) - (b.medianBps ?? 1e9))[0];
  if (thin?.medianBps && deep?.medianBps)
    out.push({
      t: `Thin tokens cost ${Math.round(thin.medianBps / Math.max(1, deep.medianBps))}× more`,
      d: `Median ${per100(thin.medianBps)} per $100 on tokens with under $100k in their best pool, against ${per100(deep.medianBps)} on tokens with ${deep.band.toLowerCase()} (${thin.counted} and ${deep.counted} priced swaps).`,
    });
  return out;
}

/** The largest cost gap between two apps in one liquidity band, among apps used by at least 15 wallets there. */
export function biggestGap(d: IndexData) {
  let best: { band: string; lo: AppCost; hi: AppCost; ratio: number } | null = null;
  for (const b of d.liquidity) {
    const s = b.byApp.filter((x) => x.medianBps !== null && x.medianBps > 5 && (x.wallets ?? 0) >= 15).sort((x, y) => (x.medianBps as number) - (y.medianBps as number));
    if (s.length < 2) continue;
    const ratio = (s.at(-1)!.medianBps as number) / (s[0].medianBps as number);
    if (!best || ratio > best.ratio) best = { band: b.band, lo: s[0], hi: s.at(-1)!, ratio };
  }
  return best && best.ratio >= 1.5 ? best : null;
}

/** Share of values in a sorted list that are below x. */
const below = (sorted: number[], x: number) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < x) lo = m + 1;
    else hi = m;
  }
  return sorted.length ? lo / sorted.length : 0;
};
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
};

/** "You vs the Index" lines for a wallet report. Every line states what it compares. */
export function compareHtml(d: IndexData, rows: PricedSwap[]): string {
  const out: string[] = [];
  const paid = rows.filter((r) => r.swap.feePayer && r.valueInUsd);
  const speed = (r: PricedSwap) => (r.priorityFeeUsd ?? 0) + (r.tipUsd ?? 0) + (r.otherFeeUsd ?? 0);
  if (paid.length >= 3 && d.dist.speedPerSwap.length >= 20) {
    const mine = median(paid.map(speed))!;
    const idx = d.all.speedPerSwap ?? 0;
    const pct = Math.round(below(d.dist.speedPerSwap, mine) * 100);
    const extra = paid.reduce((a, r) => a + Math.max(0, speed(r) - idx), 0);
    out.push(
      `<p class="compare">Fees in SOL: you pay <b>${money(mine)}</b> per swap (median). The Index median is <b>${money(idx)}</b>, so you pay more than <span class="pctl">${pct}%</span> of ${d.dist.speedPerSwap.length} wallets.${
        extra >= 0.01 && mine > idx * 1.5 ? ` At the Index median you would have paid about <b>${money(extra)}</b> less on these ${paid.length} swaps.` : ''
      }</p>`,
    );
  }
  const counted = rows.filter((r) => r.counted && r.valueInUsd && r.totalCostUsd !== null);
  const vol = counted.reduce((a, r) => a + (r.valueInUsd as number), 0);
  if (counted.length >= 3 && vol >= 50 && d.dist.costPer100.length >= 20) {
    const mine = (counted.reduce((a, r) => a + (r.totalCostUsd as number), 0) / vol) * 100;
    const pct = Math.round(below(d.dist.costPer100, mine) * 100);
    const med = median(d.dist.costPer100)!;
    out.push(
      `<p class="compare">Total cost: <b>${money(mine)}</b> per $100 traded, against a median wallet at <b>${money(med)}</b> (${counted.length} priced swaps). ${pct >= 50 ? `More expensive than <span class="pctl">${pct}%</span>` : `Cheaper than <span class="pctl">${100 - pct}%</span>`} of ${d.dist.costPer100.length} wallets in the Index.</p>`,
    );
  }
  return out.join('');
}

// ---------- "How to save": concrete actions from the wallet's own swaps against the Index ----------
const BANDS = [
  { k: 'Under $100k', lo: 0, hi: 1e5, says: 'under $100k' },
  { k: '$100k to $1M', lo: 1e5, hi: 1e6, says: '$100k to $1M' },
  { k: '$1M to $10M', lo: 1e6, hi: 1e7, says: '$1M to $10M' },
  { k: 'Over $10M', lo: 1e7, hi: Infinity, says: 'over $10M' },
];
const liqOf = (r: PricedSwap) => Math.min(r.soldRef?.pool.reserveUsd ?? Infinity, r.boughtRef?.pool.reserveUsd ?? Infinity);
const SOL = 'So11111111111111111111111111111111111111112';
const STABLE = new Set([SOL, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);

export interface SaveAction {
  title: string;
  body: string;
  saving: number;
  /** Saving per swap signature, so overlapping actions are never counted twice. */
  per: Map<string, number>;
  link?: { href: string; text: string };
  swap?: SwapPlan;
}

/** Actions with a number behind each one. Savings are estimates and say what they compare. */
export function saveActions(d: IndexData, rows: PricedSwap[], sym: (mint: string) => string): SaveAction[] {
  const out: SaveAction[] = [];
  const counted = rows.filter((r) => r.counted && r.valueInUsd && r.totalCostUsd !== null);
  // The priority fee most wallets stay under (75th percentile of the Index), as a cap in lamports.
  const speeds = [...d.dist.speedPerSwap].sort((a, b) => a - b);
  const p75 = speeds.length ? speeds[Math.floor(speeds.length * 0.75)] : 0.001;
  const solUsd = median(rows.filter((r) => r.solRef).map((r) => r.solRef!.usd)) ?? 150;
  const capLamports = Math.max(10_000, Math.round((p75 / solUsd) * 1e9));
  const plan = (mint: string, rs: PricedSwap[], thin: boolean, why: string): SwapPlan | undefined => {
    const leg = rs.flatMap((r) => [r.swap.bought, r.swap.sold]).find((l) => l.mint === mint);
    return leg ? { mint, symbol: sym(mint), decimals: leg.decimals, maxPriorityLamports: capLamports, slippageBps: thin ? 300 : 50, why } : undefined;
  };
  const bps = (r: PricedSwap) => ((r.totalCostUsd as number) / (r.valueInUsd as number)) * 1e4;

  // 1. Route: the same pool type, at the same liquidity, was cheaper through another app in the Index.
  // Groups are (liquidity band, pool type, app used); groups that point to the same better app merge into one action.
  const merged = new Map<string, { via: string; best: string; rs: PricedSwap[]; target: number[]; per: Map<string, number>; venues: Set<string>; indexSwaps: number; thin: boolean }>();
  for (const b of BANDS) {
    const band = d.liquidity.find((x) => x.band === b.k);
    if (!band?.byVenue) continue;
    const groups = new Map<string, PricedSwap[]>();
    for (const r of counted) {
      const venue = venueOf(r.swap.route);
      if (!venue || liqOf(r) < b.lo || liqOf(r) >= b.hi) continue;
      const k = `${venue}|${r.swap.via ?? 'Unknown'}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    for (const [k, rs] of groups) {
      const [venue, via] = k.split('|');
      const best = band.byVenue
        .find((v) => v.venue === venue)
        ?.apps.filter((x) => x.medianBps !== null && x.medianBps > 0 && (x.wallets ?? 5) >= 5 && !x.app.includes('…'))
        .sort((x, y) => (x.medianBps as number) - (y.medianBps as number))[0];
      if (!best || best.app === via || rs.length < 3) continue;
      const bestBps = best.medianBps as number;
      if (median(rs.map(bps))! < bestBps * 1.5) continue;
      const per = perSwap(rs, (r) => (r.totalCostUsd as number) - ((r.valueInUsd as number) * bestBps) / 1e4);
      const mk = `${via}|${best.app}`;
      const m = merged.get(mk) ?? { via, best: best.app, rs: [] as PricedSwap[], target: [] as number[], per: new Map<string, number>(), venues: new Set<string>(), indexSwaps: 0, thin: false };
      m.rs.push(...rs);
      m.target.push(...rs.map(() => bestBps));
      for (const [s2, v] of per) m.per.set(s2, v);
      m.venues.add(venue);
      m.indexSwaps += best.counted;
      m.thin ||= b.lo === 0;
      merged.set(mk, m);
    }
  }
  for (const m of merged.values()) {
    const saving = sum(m.per);
    if (saving < 0.5) continue;
    const counts = new Map<string, number>();
    for (const r of m.rs) {
      const t = [r.swap.bought.mint, r.swap.sold.mint].find((x) => !STABLE.has(x)) ?? [r.swap.bought.mint, r.swap.sold.mint].find((x) => x !== SOL);
      if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    const top = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0];
    const venues = [...m.venues];
    const direct = venues.length === 1 && m.best === venues[0];
    const how = direct ? `trading directly on ${esc(m.best)}` : `routing through ${esc(m.best)}`;
    out.push({
      title: direct ? `Trade directly on ${esc(m.best)}, not via ${esc(m.via)}` : `Route through ${esc(m.best)} instead of ${esc(m.via)}`,
      body: `${m.rs.length} of your swaps went via ${esc(m.via)} and cost a median ${per100(median(m.rs.map(bps)))} per $100. In the same pools (${venues.map(esc).join(', ')}) and at the same token liquidity, the typical wallet ${how} paid a median ${per100(median(m.target))} (${m.indexSwaps} swaps in the Index). At that cost these swaps would have lost about <b>${money(saving)}</b> less.`,
      saving,
      per: m.per,
      swap: top ? plan(top, m.rs, m.thin, `Jupiter finds the route (shown below) with no bot fee and no fee from Hidden Cost, and the priority fee is capped at what three in four wallets in the Index stay under.`) : undefined,
      link: !top
        ? undefined
        : m.best === 'Jupiter'
          ? { href: `https://jup.ag/swap/SOL-${top}`, text: `Open SOL → ${sym(top)} on Jupiter` }
          : venues[0] === 'PumpSwap' || venues[0] === 'Pump.fun'
            ? { href: `https://pump.fun/coin/${top}`, text: `Open ${sym(top)} on pump.fun` }
            : undefined,
    });
  }

  // 2. Priority fees and tips far above what the typical wallet pays.
  const paid = rows.filter((r) => r.swap.feePayer && r.solRef);
  const speed = (r: PricedSwap) => (r.priorityFeeUsd ?? 0) + (r.tipUsd ?? 0);
  if (paid.length >= 3 && d.dist.speedPerSwap.length >= 20) {
    const mine = median(paid.map(speed))!;
    const sorted = [...d.dist.speedPerSwap].sort((a, b) => a - b);
    const p75 = sorted[Math.floor(sorted.length * 0.75)];
    const per = perSwap(paid, (r) => speed(r) - p75);
    const extra = sum(per);
    const solUsd = median(paid.map((r) => r.solRef!.usd))!;
    if (mine > p75 * 3 && extra >= 0.05) {
      const sol = p75 / solUsd;
      out.push({
        title: 'Set a lower max priority fee',
        body: `You paid a median ${money(mine)} per swap in priority fees and tips. Three in four wallets in the Index pay ${money(p75)} or less and still land their swaps. Set a max priority fee of about <b>${sol < 0.0001 ? sol.toPrecision(1) : sol.toFixed(4)} SOL</b> in your wallet or trading app: on these ${paid.length} swaps you would have kept about <b>${money(extra)}</b>.`,
        saving: extra,
        per,
      });
    }
  }

  // 3. Big orders in thin tokens: price impact grows with size.
  const thin = counted.filter((r) => liqOf(r) < 1e5);
  const big = thin.filter((r) => (r.valueInUsd as number) >= 100);
  const small = thin.filter((r) => (r.valueInUsd as number) < 100);
  if (big.length >= 3 && small.length >= 3) {
    const bigBps = median(big.map(bps))!;
    const smallBps = median(small.map(bps))!;
    const per = perSwap(big, (r) => (r.totalCostUsd as number) - ((r.valueInUsd as number) * smallBps) / 1e4);
    const saving = sum(per);
    if (bigBps > smallBps * 1.4 && saving >= 0.5) {
      out.push({
        title: 'Split big orders in thin tokens',
        body: `Your ${big.length} swaps of $100 or more in tokens with under $100k of liquidity cost a median ${per100(bigBps)} per $100; your smaller ones cost ${per100(smallBps)}. In a thin pool, price impact grows with order size: splitting the order or using a limit order would have saved up to about <b>${money(saving)}</b>.`,
        saving,
        per,
      });
    }
  }
  return out.sort((a, b) => b.saving - a.saving).slice(0, 3);
}

const perSwap = (rs: PricedSwap[], f: (r: PricedSwap) => number) =>
  new Map(rs.map((r) => [r.swap.signature, Math.max(0, Math.min(f(r), r.totalCostUsd ?? Infinity))] as [string, number]));
const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

/** All actions together: each swap counts once, at its largest saving, so the total never exceeds the cost. */
export function combinedSaving(actions: SaveAction[]): number {
  const best = new Map<string, number>();
  for (const a of actions) for (const [k, v] of a.per) best.set(k, Math.max(best.get(k) ?? 0, v));
  return sum(best);
}

export function saveHtml(actions: SaveAction[]): string {
  if (!actions.length) return '<div class="save-head"><h2>How to save</h2><p>Nothing stands out: these swaps cost about what the typical wallet in the Index pays.</p></div>';
  return (
    `<div class="save-head"><h2>How to save</h2><p>${actions.length > 1 ? `Up to <b>${money(combinedSaving(actions))}</b> in all on these swaps. The fixes overlap on some swaps, so each swap is counted once and the figures below don't add up.` : `Up to <b>${money(actions[0].saving)}</b> on these swaps.`} Estimates from your own swaps and the Swap Cost Index.</p></div>` +
    `<ol class="save-list">${actions
      .map((a, i) => `<li><h3>${a.title}</h3><p>${a.body}</p><div class="save-do">${a.swap ? `<button type="button" class="primary small swap-fix" data-i="${i}">Swap SOL → ${esc(a.swap.symbol)} with the fix</button>` : ''}${a.link ? `<a class="ghost small" href="${a.link.href}" target="_blank" rel="noopener">${esc(a.link.text)}</a>` : ''}</div><span class="save-amt">${money(a.saving)}</span></li>`)
      .join('')}</ol>`
  );
}
