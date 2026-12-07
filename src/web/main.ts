import './style.css';
import { SOL_MINT } from '../core/constants';
import type { TokenMeta } from '../core/coingecko';
import { insights } from '../core/insights';
import { shortAddr } from '../core/parse';
import type { RefPrice } from '../core/pricing';
import { type PricedSwap, type Summary, summarize } from '../core/report';
import type { SkipReason } from '../core/types';
import { runReport } from './run';

/** A public wallet with many plain swaps; its saved report opens the page. */
const SAMPLE_WALLET = 'DJT1uEFuseGT8GBu8trBU9ocLHXXrRvCRSk3QKn7Xac4';

interface View {
  wallet: string;
  rows: PricedSwap[];
  skipped: Record<SkipReason, number>;
  meta: Map<string, TokenMeta>;
  txScanned: number;
  cgCalls: number;
  sample?: { generatedAt: string };
}

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// ---------- formatting ----------
const usd = (x: number | null | undefined, sign = false): string => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  if (x === 0) return '$0';
  const a = Math.abs(x);
  const s = a >= 1000 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? a.toFixed(2) : a >= 0.01 ? a.toFixed(3) : a.toFixed(4);
  return `${x < 0 ? '−' : sign ? '+' : ''}$${s}`;
};
const per100 = (bps: number) => {
  const d = bps / 100;
  return Math.abs(d) >= 0.1 && Math.abs(d) < 1000 ? `${d < 0 ? '−' : ''}$${Math.abs(d).toFixed(2)}` : usd(d);
};
const pct = (f: number) => (f >= 1 ? '100%' : f < 0.01 ? '<1%' : `${Math.min(99, Math.round(f * 100))}%`);
const amt = (x: number) =>
  x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? x.toLocaleString('en-US', { maximumFractionDigits: 1 }) : x >= 1 ? x.toFixed(3) : x.toPrecision(3);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const time = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
const day = (t: number) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

let meta = new Map<string, TokenMeta>();
const sym = (mint: string) => (mint === SOL_MINT ? 'SOL' : meta.get(mint)?.symbol ?? shortAddr(mint));
const tok = (mint: string) => {
  const m = meta.get(mint);
  const img = m?.image ? `<img src="${esc(m.image)}" alt="" onerror="this.remove()">` : '';
  return `<span class="tok">${img}${esc(sym(mint))}</span>`;
};

// ---------- tooltip ----------
const tip = $('tooltip');
function bindTip(el: Element, html: () => string) {
  el.addEventListener('mousemove', (e) => {
    const ev = e as MouseEvent;
    tip.innerHTML = html();
    tip.hidden = false;
    tip.style.left = `${Math.min(ev.clientX + 14, innerWidth - 290)}px`;
    tip.style.top = `${ev.clientY + 14}px`;
  });
  el.addEventListener('mouseleave', () => (tip.hidden = true));
}

// ---------- running ----------
let running = false;
async function start(wallet: string) {
  wallet = wallet.trim();
  $('error').hidden = true;
  if (!BASE58.test(wallet)) return showError('That does not look like a Solana address.');
  if (running) return;
  running = true;
  history.replaceState(null, '', `?wallet=${wallet}`);
  $<HTMLInputElement>('wallet').value = wallet;
  document.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
  $('progress').hidden = false;
  const limit = Number($<HTMLSelectElement>('limit').value);
  try {
    const res = await runReport(wallet, limit, (p) => {
      const pctDone = p.total ? (p.scanned / p.total) * 80 + (p.swaps ? (p.priced / p.swaps) * 20 : 20) * (p.scanned / p.total) : 2;
      $('bar-fill').style.width = `${Math.min(100, pctDone)}%`;
      $('progress-text').textContent =
        p.phase === 'signatures'
          ? 'Reading the wallet’s recent transactions from Solana…'
          : `Read ${p.scanned} of ${p.total} transactions. ${p.swaps} swaps found, ${p.priced} priced with Coingecko.`;
    });
    render({ wallet, ...res });
    $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    showError(`Something went wrong: ${(e as Error).message}. Try again in a minute.`);
  } finally {
    running = false;
    $('progress').hidden = true;
    document.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = false));
  }
}
function showError(msg: string) {
  $('error').textContent = msg;
  $('error').hidden = false;
}

// ---------- render ----------
let view: View | undefined;
const openRow = new Set<string>();

function render(v: View) {
  view = v;
  $('report').hidden = false;
  meta = v.meta;
  const s = summarize(v.rows, sym);
  const short = shortAddr(v.wallet);
  $('status').innerHTML = v.sample
    ? `Sample report for a public wallet, <b>${short}</b>: last ${v.txScanned} transactions, saved ${new Date(v.sample.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. <button type="button" id="rerun">Run it live</button>`
    : `Live report for <b>${short}</b>: last ${v.txScanned} transactions.`;
  $('rerun')?.addEventListener('click', () => start(v.wallet));

  $('finding').textContent =
    s.swapsCounted === 0
      ? v.rows.length
        ? 'No swap here could be priced with confidence.'
        : `No plain swaps in the last ${v.txScanned} transactions.`
      : `${usd(s.totalUsd)} lost on ${usd(s.volumeUsd)} of swaps: ${per100(s.totalBps)} for every $100 traded.`;

  const fig = (k: string, val: string, sub = '', cls = '') => `<div><span class="k">${k}</span><span class="v ${cls}">${val}</span><small>${sub}</small></div>`;
  $('figures').innerHTML = [
    fig('Lost inside swaps', usd(s.priceCostUsd), 'slippage, impact, token fees', 'cost'),
    fig('Priority fees', usd(s.priorityFeeUsd), 'paid to land faster'),
    fig('Network fees', usd(s.baseFeeUsd), '5,000 lamports a signature'),
    fig('Tips and app fees', usd(s.tipUsd + s.otherFeeUsd), 'Jito tips, SOL app fees'),
    fig('Swaps counted', `${s.swapsCounted}<span style="font-size:.6em;color:var(--ink2)"> of ${v.rows.length}</span>`, `${v.rows.length - s.swapsCounted} low confidence`),
  ].join('');

  renderSplit(s);
  $('insights').innerHTML =
    insights(v.rows, s)
      .map((i) => `<p><b>${esc(i.title)}</b><span>${esc(i.detail)}</span></p>`)
      .join('') || '<p><span>Nothing unusual.</span></p>';
  renderMini('by-via', 'App or route', s.byVia);
  renderMini('by-token', 'Token', s.byToken);
  drawScatter();
  renderTable();

  const sk = v.skipped;
  const parts = [
    sk['no-swap'] && `${sk['no-swap']} not swaps`,
    sk['swap-and-send'] && `${sk['swap-and-send']} swap-and-send (output went on to another wallet)`,
    sk['multi-asset'] && `${sk['multi-asset']} with more than two tokens`,
    sk.failed && `${sk.failed} failed`,
  ].filter(Boolean);
  $('skipped').textContent = `${v.txScanned} transactions read. Left out: ${parts.join(', ') || 'none'}.`;
  $('calls').textContent = `${v.cgCalls} Coingecko API calls for this report.`;
}

function renderSplit(s: Summary) {
  const parts = [
    { k: 'Lost inside the swap', v: s.priceCostUsd },
    { k: 'Priority fees', v: s.priorityFeeUsd },
    { k: 'Network fees', v: s.baseFeeUsd },
    { k: 'Jito tips', v: s.tipUsd },
    { k: 'App fees in SOL', v: s.otherFeeUsd },
  ];
  const total = parts.reduce((a, p) => a + Math.max(0, p.v), 0) || 1;
  $('split').innerHTML = parts
    .map(
      (p, i) =>
        `<div class="row${i === 0 ? ' first' : ''}"><span>${p.k} <small>${p.v > 0 ? pct(p.v / total) : ''}</small></span><b>${usd(p.v)}</b><div class="track"><div class="fill" style="width:${(Math.max(0, p.v) / total) * 100}%"></div></div></div>`,
    )
    .join('');
}

function renderMini(id: string, head: string, buckets: Summary['byVia']) {
  const rows = buckets.filter((b) => b.volumeUsd > 0).slice(0, 8);
  const max = Math.max(...rows.map((b) => Math.abs(b.totalUsd / b.volumeUsd)), 1e-9);
  $(id).innerHTML =
    `<thead><tr><th>${head}</th><th></th><th class="num">Per $100</th><th class="num">Total</th><th class="num">Swaps</th></tr></thead><tbody>` +
    (rows.length
      ? rows
          .map((b) => {
            const bps = (b.totalUsd / b.volumeUsd) * 1e4;
            return `<tr><td>${esc(b.key)}</td><td class="barcell"><div class="mbar${bps < 0 ? ' neg' : ''}" style="width:${(Math.abs(bps / 1e4) / max) * 100}%"></div></td><td class="num">${per100(bps)}</td><td class="num">${usd(b.totalUsd)}</td><td class="num">${b.swaps}</td></tr>`;
          })
          .join('')
      : '<tr><td colspan="5">No counted swaps.</td></tr>') +
    '</tbody>';
}

// ---------- scatter: every swap, time × cost per $100 ----------
const scatterBox = $('scatter');
/** Axis label in dollars with just enough decimals for the step (step and v in dollars). */
function axisUsd(v: number, step: number) {
  if (Math.abs(v) < 1e-12) return '$0';
  const d = step >= 1 ? 0 : step >= 0.1 && Math.abs(step * 10 - Math.round(step * 10)) < 1e-9 ? 1 : step >= 0.01 ? 2 : 3;
  return `${v < 0 ? '−' : ''}$${Math.abs(v).toFixed(d)}`;
}
function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
function drawScatter() {
  if (!view) return;
  const v = view;
  const W = scatterBox.clientWidth;
  const H = scatterBox.clientHeight;
  const rows = v.rows.filter((r) => r.totalCostUsd !== null && r.valueInUsd);
  if (!rows.length || W === 0) {
    scatterBox.innerHTML = '<p class="hint">No priced swaps to draw.</p>';
    return;
  }
  const bps = (r: PricedSwap) => ((r.totalCostUsd as number) / (r.valueInUsd as number)) * 1e4;
  const counted = rows.filter((r) => r.counted);
  const base = counted.length ? counted : rows;
  // Scale to the bulk of the swaps; a few outliers would squash everything else.
  const sorted = base.map(bps).sort((a, b) => a - b);
  const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * (sorted.length - 1)))];
  let lo = Math.min(0, sorted[0]);
  let hi = Math.max(10, sorted.length > 8 ? Math.min(sorted.at(-1)!, q(0.95) * 1.5) : sorted.at(-1)!);
  const pad = (hi - lo) * 0.08;
  const step = niceStep((hi - lo + 2 * pad) / 5);
  lo = Math.floor((lo - pad) / step) * step;
  hi = Math.ceil((hi + pad) / step) * step;
  const t0 = Math.min(...rows.map((r) => r.swap.blockTime));
  const t1 = Math.max(...rows.map((r) => r.swap.blockTime));
  const span = Math.max(t1 - t0, 3600);
  const L = 54, R = 16, T = 18, B = 30;
  const x = (t: number) => L + ((t - t0) / span) * (W - L - R);
  const y = (val: number) => T + (1 - (Math.min(hi, Math.max(lo, val)) - lo) / (hi - lo)) * (H - T - B);
  const maxV = Math.max(...rows.map((r) => r.valueInUsd as number));
  const rad = (val: number) => 3 + 11 * Math.sqrt(val / maxV);

  let svg = '<svg role="img" aria-label="Cost per $100 for each swap over time">';
  for (let g = lo; g <= hi + 1e-9; g += step) {
    svg += `<line class="${Math.abs(g) < 1e-9 ? 'zero' : 'grid'}" x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}"/><text x="${L - 8}" y="${y(g) + 4}" text-anchor="end">${axisUsd(g / 100, step / 100)}</text>`;
  }
  const nT = W < 520 ? 3 : 5;
  for (let i = 0; i <= nT; i++) {
    const t = t0 + (span * i) / nT;
    svg += `<text x="${x(t)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === nT ? 'end' : 'middle'}">${day(t)}</text>`;
  }
  // Big dots first so small ones stay on top and clickable.
  const order = [...rows].sort((a, b) => (b.valueInUsd as number) - (a.valueInUsd as number));
  for (const r of order) {
    const val = bps(r);
    const cls = !r.counted ? 'low' : val < 0 ? 'neg' : '';
    svg += `<circle class="dot ${cls}" data-sig="${r.swap.signature}" cx="${x(r.swap.blockTime)}" cy="${y(val)}" r="${rad(r.valueInUsd as number)}"/>`;
    if (val > hi && r.counted) {
      const cx = x(r.swap.blockTime);
      svg += `<path class="over" d="M${cx - 5},${T - 2} L${cx + 5},${T - 2} L${cx},${T - 9} Z"/>`;
    }
  }
  const worst = [...counted].sort((a, b) => (b.totalCostUsd as number) - (a.totalCostUsd as number))[0];
  if (worst && (worst.totalCostUsd as number) > 0) {
    const cx = x(worst.swap.blockTime);
    const cy = y(bps(worst));
    const right = cx < W / 2;
    const tx = right ? Math.min(cx + 60, W - R - 230) : Math.max(cx - 60, L + 230);
    const ty = Math.max(T + 16, cy + 4);
    svg += `<line class="lead-line" x1="${cx + (right ? 1 : -1) * (rad(worst.valueInUsd as number) + 3)}" y1="${cy}" x2="${tx + (right ? -6 : 6)}" y2="${ty - 4}"/>`;
    svg += `<text class="note" x="${tx}" y="${ty}" text-anchor="${right ? 'start' : 'end'}">Costliest swap: ${usd(worst.totalCostUsd)}, ${day(worst.swap.blockTime)}</text>`;
    svg += `<text x="${tx}" y="${ty + 18}" text-anchor="${right ? 'start' : 'end'}">${esc(sym(worst.swap.sold.mint))} to ${esc(sym(worst.swap.bought.mint))}, ${per100(bps(worst))} per $100</text>`;
  }
  scatterBox.innerHTML = svg + '</svg>';
  const bySig = new Map(rows.map((r) => [r.swap.signature, r]));
  scatterBox.querySelectorAll('circle.dot').forEach((c) => {
    const r = bySig.get((c as SVGElement).dataset.sig!)!;
    bindTip(c, () => `<b>${time(r.swap.blockTime)} UTC</b><br>${amt(r.swap.sold.amount)} ${esc(sym(r.swap.sold.mint))} → ${amt(r.swap.bought.amount)} ${esc(sym(r.swap.bought.mint))}<br>Value ${usd(r.valueInUsd)}, cost ${usd(r.totalCostUsd)} (${per100(bps(r))} per $100)<br>Confidence: ${r.confidence}`);
    c.addEventListener('click', () => {
      openRow.add(r.swap.signature);
      if (!r.counted) $<HTMLInputElement>('show-low').checked = true;
      renderTable();
      document.querySelector(`tr[data-sig="${r.swap.signature}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  });
}
const scatterRO = new ResizeObserver(() => drawScatter());
scatterRO.observe(scatterBox);

// ---------- table ----------
function refBlock(title: string, r: RefPrice | null, mint: string) {
  if (!r) return `<div><h4>${title}</h4><p>No market price found near this time.</p></div>`;
  return `<div><h4>${title}: ${esc(sym(mint))}</h4><dl>
    <dt>Market price</dt><dd>${usd(r.usd)} (range ${usd(r.low)} to ${usd(r.high)})</dd>
    <dt>Pool</dt><dd><a href="https://www.geckoterminal.com/solana/pools/${r.pool.address}" target="_blank" rel="noopener">${esc(r.pool.name)}</a>, ${esc(r.pool.dex)}</dd>
    <dt>Liquidity</dt><dd>${usd(r.pool.reserveUsd)}</dd>
    <dt>Candle</dt><dd>1-${r.timeframe} candle closing ${time(r.candleTime + (r.timeframe === 'minute' ? 60 : 3600))} UTC${r.lagSec > 60 ? `, ${Math.round(r.lagSec / 60)} min before the swap` : ''}</dd>
    <dt>Source</dt><dd>Coingecko on-chain OHLCV${r.viaRate ? ': this pool’s exchange rate × the other token’s price' : ''}</dd></dl></div>`;
}

function renderTable() {
  if (!view) return;
  const showLow = $<HTMLInputElement>('show-low').checked;
  const tbody = $('swaps').querySelector('tbody')!;
  const worst = view.rows.filter((r) => r.counted).sort((a, b) => (b.totalCostUsd ?? 0) - (a.totalCostUsd ?? 0))[0];
  tbody.innerHTML = '';
  for (const r of view.rows) {
    if (!showLow && !r.counted) continue;
    const w = r.swap;
    const fees = r.totalCostUsd !== null && r.priceCostUsd !== null ? r.totalCostUsd - r.priceCostUsd : null;
    const tr = document.createElement('tr');
    tr.dataset.sig = w.signature;
    tr.className = `main${r === worst ? ' worst' : ''}${r.counted ? '' : ' lowconf'}`;
    const range = r.priceCostLowUsd !== null && r.priceCostHighUsd !== null ? `${usd(r.priceCostLowUsd)} to ${usd(r.priceCostHighUsd)}` : '';
    const named = w.route.filter((x) => x !== w.via && !x.includes('…')).slice(0, 2).join(', ');
    tr.innerHTML = `
      <td data-l="Time"><span class="cv">${time(w.blockTime)}<small><a href="https://solscan.io/tx/${w.signature}" target="_blank" rel="noopener">${shortAddr(w.signature)} on Solscan</a></small></span></td>
      <td data-l="Swap" class="swapcell"><span class="cv">${amt(w.sold.amount)} ${tok(w.sold.mint)}<span class="arrow">→</span>${amt(w.bought.amount)} ${tok(w.bought.mint)}</span></td>
      <td data-l="Via"><span class="cv">${esc(w.via ?? '?')}${named ? `<small>${esc(named)}</small>` : ''}</span></td>
      <td data-l="Value" class="num"><span class="cv">${usd(r.valueInUsd)}</span></td>
      <td data-l="Lost in swap" class="num ${r.priceCostUsd !== null && r.priceCostUsd < 0 ? 'gain' : ''}"><span class="cv">${usd(r.priceCostUsd)}<small>${r.priceCostBps !== null ? `${per100(r.priceCostBps)} per $100` : ''}</small></span></td>
      <td data-l="Fees and tips" class="num"><span class="cv">${usd(fees)}</span></td>
      <td data-l="Total" class="num ${r.counted && (r.totalCostUsd ?? 0) > 0 ? 'cost' : ''}"><span class="cv"><b>${usd(r.totalCostUsd)}</b></span></td>
      <td data-l="Confidence"><span class="cv"><span class="conf ${r.confidence}">${r.confidence === 'none' ? 'no price' : r.confidence}</span></span></td>`;
    const det = document.createElement('tr');
    det.className = 'detail';
    det.hidden = !openRow.has(w.signature);
    det.innerHTML = `<td colspan="8"><div class="detail-grid">
        ${refBlock('Sold', r.soldRef, w.sold.mint)}
        ${refBlock('Bought', r.boughtRef, w.bought.mint)}
        <div><h4>The sum</h4><dl>
          <dt>Market value out</dt><dd>${amt(w.sold.amount)} ${esc(sym(w.sold.mint))} = ${usd(r.valueInUsd)}</dd>
          <dt>Market value in</dt><dd>${amt(w.bought.amount)} ${esc(sym(w.bought.mint))} = ${usd(r.valueOutUsd)}</dd>
          <dt>Lost in swap</dt><dd>${usd(r.priceCostUsd)}${range ? ` (range ${range})` : ''}</dd>
          <dt>Network fee</dt><dd>${usd(r.baseFeeUsd)}</dd>
          <dt>Priority fee</dt><dd>${usd(r.priorityFeeUsd)}</dd>
          <dt>Jito tip</dt><dd>${usd(r.tipUsd)}</dd>
          <dt>App fee in SOL</dt><dd>${usd(r.otherFeeUsd)}</dd>
          <dt>Route</dt><dd>${esc(w.route.join(' → '))}</dd>
          ${w.feePayer ? '' : '<dt>Note</dt><dd>Someone else paid the network fee.</dd>'}
        </dl></div></div>
        ${r.flags.length ? `<ul class="flags">${r.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}</td>`;
    tr.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a')) return;
      det.hidden = !det.hidden;
      if (det.hidden) openRow.delete(w.signature);
      else openRow.add(w.signature);
    });
    tbody.append(tr, det);
  }
}

// ---------- wiring ----------
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  start($<HTMLInputElement>('wallet').value);
});
$('show-low').addEventListener('change', renderTable);
$('connect').addEventListener('click', async () => {
  const provider = (window as any).phantom?.solana ?? (window as any).solana;
  if (!provider?.isPhantom) {
    showError('Phantom was not found in this browser. You can still paste any wallet address.');
    return;
  }
  try {
    const { publicKey } = await provider.connect();
    start(publicKey.toString());
  } catch {
    showError('Phantom connection was cancelled.');
  }
});

async function loadSample() {
  try {
    const d = await (await fetch('/sample.json')).json();
    render({
      wallet: d.wallet,
      rows: d.rows,
      skipped: d.skipped,
      meta: new Map((d.meta as TokenMeta[]).map((m) => [m.mint, m])),
      txScanned: d.txScanned,
      cgCalls: d.cgCalls,
      sample: { generatedAt: d.generatedAt },
    });
  } catch {
    $('report').hidden = true;
  }
}

const q = new URLSearchParams(location.search).get('wallet');
loadSample().then(() => {
  if (q && q !== SAMPLE_WALLET) start(q);
});
