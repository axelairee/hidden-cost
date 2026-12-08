// The Swap Cost Index page, and the "you vs everyone" block in a wallet report.
import { type PricedSwap, fromPool } from '../core/report';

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
export interface IndexData {
  generatedAt: string;
  from: number;
  to: number;
  method: string;
  all: Stats;
  apps: (Stats & { app: string; examples: string[] })[];
  liquidity: (Stats & { band: string; byApp: { app: string; counted: number; wallets?: number; medianBps: number | null }[] })[];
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
          : esc(x.app);
        return `<tr class="${ok && i === 0 ? 'best' : ''}"><td class="appname">${name}</td><td class="num">${x.wallets}</td><td class="num">${x.swaps}</td>
          <td class="barcell">${ok ? `<div class="mbar" style="width:${Math.max(2, ((x.medianBps as number) / max) * 100)}%"></div>` : `<span class="dim">${(x.pricedWallets ?? x.wallets) < MIN_WALLETS ? 'too few wallets with a priced swap' : 'too few priced swaps'}</span>`}</td>
          <td class="num">${ok ? per100(x.medianBps) : '–'}<small>${x.counted} priced, ${x.pricedWallets ?? '?'} wallets</small></td>
          <td class="num">${money(x.prioMedian)}<small>mean ${money(x.prioMean)}</small></td>
          <td class="num">${share(x.tipShare)}</td><td class="num">${share(x.appFeeShare)}</td></tr>`;
      })
      .join('') +
    '</tbody>';
  $('ix-apps-note').textContent = `Apps with fewer than ${MIN_COUNTED} priced swaps or ${MIN_WALLETS} wallets are listed for fees only. "Unlabelled program" is a router or trading bot with no public name; it links to the program on Solscan. Every wallet gets one vote (the median of each wallet's own median), so a few very active wallets or extreme swaps cannot drive the ranking. Shares are averaged per wallet too. \"Extra SOL paid\" is SOL that left the wallet beyond the swap, network fee, priority fee and tips: mostly app and bot fees.`;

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
  const band = [...d.liquidity].filter((b) => b.byApp.filter((x) => (x.wallets ?? 5) >= MIN_WALLETS).length >= 2).sort((a, b) => b.counted - a.counted)[0];
  if (band) {
    const s = [...band.byApp].filter((x) => x.medianBps !== null && (x.wallets ?? 5) >= MIN_WALLETS).sort((a, b) => (a.medianBps as number) - (b.medianBps as number));
    const lo = s[0];
    const hi = s.at(-1)!;
    if (hi.medianBps! - lo.medianBps! >= 30)
      out.push({
        t: `Same tokens, ${(hi.medianBps! / Math.max(1, lo.medianBps!)).toFixed(1)}× the cost`,
        d: `On tokens whose best pool holds ${band.band.toLowerCase()}, a swap via ${esc(label(hi.app))} cost a median ${per100(hi.medianBps)} per $100, against ${per100(lo.medianBps)} via ${esc(label(lo.app))} (${hi.counted} and ${lo.counted} priced swaps).`,
      });
  }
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
  // The Index prices swaps with Coingecko candles only, so compare like with like.
  const counted = rows.filter((r) => r.counted && !fromPool(r) && r.valueInUsd && r.totalCostUsd !== null);
  const vol = counted.reduce((a, r) => a + (r.valueInUsd as number), 0);
  if (counted.length >= 3 && vol >= 50 && d.dist.costPer100.length >= 20) {
    const mine = (counted.reduce((a, r) => a + (r.totalCostUsd as number), 0) / vol) * 100;
    const pct = Math.round(below(d.dist.costPer100, mine) * 100);
    const med = median(d.dist.costPer100)!;
    out.push(
      `<p class="compare">Total cost: <b>${money(mine)}</b> per $100 traded, against a median wallet at <b>${money(med)}</b> (${counted.length} swaps priced with Coingecko candles, as in the Index). ${pct >= 50 ? `More expensive than <span class="pctl">${pct}%</span>` : `Cheaper than <span class="pctl">${100 - pct}%</span>`} of ${d.dist.costPer100.length} wallets in the Index.</p>`,
    );
  }
  return out.join('');
}
