import './style.css';
import { SOL_MINT, USDC_MINT, USDT_MINT } from '../core/constants';
import type { TokenMeta } from '../core/coingecko';
import { insights } from '../core/insights';
import { shortAddr } from '../core/parse';
import type { RefPrice } from '../core/pricing';
import { type PricedSwap, type Summary, reliable, summarize } from '../core/report';
import type { SkipReason } from '../core/types';
import { runReport } from './run';
import { openSwap } from './swap';
import { compareHtml, loadIndex, renderIndex, saveActions, saveHtml } from './indexView';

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
  // Memecoin prices can be a millionth of a cent: keep two significant digits.
  if (a < 0.0001) return `${x < 0 ? '−' : sign ? '+' : ''}$${a.toFixed(Math.min(14, 1 - Math.floor(Math.log10(a))))}`;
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
// Tickers that scam tokens copy. A token using one of them with a different mint is not the real one.
const REAL_MINTS: Record<string, string[]> = {
  USDC: [USDC_MINT],
  USDT: [USDT_MINT],
  SOL: [SOL_MINT],
  WSOL: [SOL_MINT],
  USD: [],
  PYUSD: ['2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo'],
  USD1: ['USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB'],
};
/** True when a token borrows the ticker of SOL or a stablecoin but is not that token. */
const fake = (mint: string) => {
  const s = meta.get(mint)?.symbol?.trim().toUpperCase();
  return !!s && s in REAL_MINTS && !REAL_MINTS[s].includes(mint);
};
const sym = (mint: string) => {
  if (mint === SOL_MINT) return 'SOL';
  const s = meta.get(mint)?.symbol;
  if (!s) return shortAddr(mint);
  return fake(mint) ? `${s} (not real)` : s;
};
const tok = (mint: string) => {
  const m = meta.get(mint);
  const img = m?.image ? `<img src="${esc(m.image)}" alt="" onerror="this.remove()">` : '';
  if (fake(mint)) {
    const s = meta.get(mint)!.symbol;
    return `<span class="tok">${img}${esc(s)}<span class="fake" title="Uses the ${esc(s)} ticker but is a different token (mint ${shortAddr(mint)}), not the real ${esc(s)}">not real</span></span>`;
  }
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
  // Never show the previous report under a new address: show this wallet's progress instead.
  view = undefined;
  setView();
  $<HTMLInputElement>('wallet').value = wallet;
  document.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
  const limit = Number($<HTMLSelectElement>('limit').value);
  $('ld-addr').textContent = shortAddr(wallet);
  $('ld-avatar').style.background = avatarFor(wallet);
  $('ld-rows').innerHTML = '';
  $('loading').hidden = false;
  $('loading').scrollIntoView({ block: 'nearest' });
  let soFar = 0, vol = 0;
  try {
    const res = await runReport(wallet, limit, (p, row) => {
      const pctDone = p.total ? (p.scanned / p.total) * 80 + (p.swaps ? (p.priced / p.swaps) * 20 : 20) * (p.scanned / p.total) : 2;
      $('ld-fill').style.width = `${Math.min(100, pctDone)}%`;
      $('ld-step').textContent =
        p.phase === 'signatures'
          ? `Reading the last ${limit} transactions from Solana…`
          : p.phase === 'transactions'
            ? `Reading transaction ${p.scanned} of ${p.total} and pricing each swap with Coingecko…`
            : 'Pricing the last swaps…';
      $('ld-tx').textContent = `${p.scanned} / ${p.total || limit}`;
      $('ld-swaps').textContent = String(p.swaps);
      $('ld-priced').textContent = String(p.priced);
      if (row?.counted) {
        soFar += row.totalCostUsd ?? 0;
        vol += row.valueInUsd ?? 0;
        $('ld-cost').textContent = usd(soFar);
        $('ld-per').textContent = vol ? `${per100((soFar / vol) * 1e4)} per $100` : '';
        const li = document.createElement('li');
        const lbl = (m: string) => (m === SOL_MINT ? 'SOL' : m === USDC_MINT ? 'USDC' : m === USDT_MINT ? 'USDT' : shortAddr(m));
        li.innerHTML = `<span>${time(row.swap.blockTime)}</span><span>${amt(row.swap.sold.amount)} ${lbl(row.swap.sold.mint)} → ${amt(row.swap.bought.amount)} ${lbl(row.swap.bought.mint)}</span><span>${usd(row.valueInUsd)}</span><b>${usd(row.totalCostUsd)}</b>`;
        $('ld-rows').prepend(li);
        while ($('ld-rows').children.length > 6) $('ld-rows').lastElementChild!.remove();
      }
    });
    // Hide the loading panel first, so the scroll lands on the headline and not below it.
    $('loading').hidden = true;
    render({ wallet, ...res });
    $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    showError(`Something went wrong: ${(e as Error).message}. Try again in a minute.`);
  } finally {
    running = false;
    $('loading').hidden = true;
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
  $('report').hidden = location.hash === '#index';
  showTab('overview');
  meta = v.meta;
  const s = summarize(v.rows, sym);
  const short = shortAddr(v.wallet);
  const saved = v.sample ? new Date(v.sample.generatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  $('status').innerHTML = v.sample
    ? `<span class="addr">${short}</span><span class="badge">Sample</span><span>Public wallet</span><span class="sep">·</span><span>last ${v.txScanned} transactions</span><span class="sep">·</span><span>saved ${saved}</span><button type="button" id="rerun">Run it live</button>`
    : `<span class="addr">${short}</span><span class="badge live">Live</span><span>last ${v.txScanned} transactions</span>`;
  $('avatar').style.background = avatarFor(v.wallet);
  const shareText = s.swapsCounted
    ? `My last ${s.swapsCounted} Solana swaps cost me ${usd(s.totalUsd)} in slippage and fees: ${per100(s.totalBps)} for every $100 traded. What do yours cost?`
    : 'What do your Solana swaps really cost?';
  $<HTMLAnchorElement>('share-x').href = `https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent('https://hidden-cost.pages.dev')}`;
  $('share-img').onclick = () => shareImage(v.wallet, s);
  $('swap-count').textContent = String(v.rows.length);
  $('rerun')?.addEventListener('click', () => start(v.wallet));

  $('finding').innerHTML =
    s.swapsCounted === 0
      ? `<span class="none">${v.rows.length ? 'No swap here could be priced with confidence.' : `No plain swaps in the last ${v.txScanned} transactions.`}</span>`
      : `<span class="label">Hidden cost</span><span class="big"><em>${usd(s.totalUsd)}</em></span><span class="sub"><b>${per100(s.totalBps)}</b> per $100 traded, on <b>${usd(s.volumeUsd)}</b> across ${s.swapsCounted} swaps${v.rows.length > s.swapsCounted ? ` (${v.rows.length - s.swapsCounted} low-confidence left out)` : ''}</span>`;

  const kinds = [
    { k: 'Lost inside swaps', v: s.priceCostUsd, c: '#f2546d', d: 'slippage, impact, token fees' },
    { k: 'Priority fees', v: s.priorityFeeUsd, c: '#8b7cf6', d: 'paid to land faster' },
    { k: 'Network fees', v: s.baseFeeUsd, c: '#5b8def', d: '5,000 lamports a signature' },
    { k: 'Tips and app fees', v: s.tipUsd + s.otherFeeUsd, c: '#e8a33d', d: 'Jito tips, SOL app fees' },
  ];
  const pos = kinds.reduce((a2, p) => a2 + Math.max(0, p.v), 0) || 1;
  $('mix').innerHTML =
    s.swapsCounted === 0
      ? ''
      : `<div class="track">${kinds.filter((p) => p.v > 0).map((p) => `<span style="width:${(p.v / pos) * 100}%;background:${p.c}"></span>`).join('')}</div>` +
        `<div class="keys">${kinds.map((p) => `<span><i style="background:${p.c}"></i>${p.k} ${p.v > 0 ? pct(p.v / pos) : '0%'}</span>`).join('')}</div>`;
  $('figures').innerHTML = kinds
    .map((p) => `<div class="panel"><span class="k"><i style="background:${p.c}"></i>${p.k}</span><span class="v${p === kinds[0] ? ' cost' : ''}">${usd(p.v)}</span><small>${p.d}</small></div>`)
    .join('');

  const findings =
    insights(v.rows, s)
      .map((i) => `<p><b>${esc(i.title)}</b><span>${esc(i.detail)}</span></p>`)
      .join('') || '<p><span>Nothing unusual.</span></p>';
  $('insights').innerHTML = findings;
  $('save').hidden = true;
  loadIndex().then((d) => {
    if (!d || view !== v) return;
    $('insights').innerHTML = compareHtml(d, v.rows) + findings;
    if (s.swapsCounted) {
      const actions = saveActions(d, v.rows, sym);
      $('save').innerHTML = saveHtml(actions);
      $('save').hidden = false;
      $('save').querySelectorAll<HTMLButtonElement>('.swap-fix').forEach((b) => (b.onclick = () => openSwap(actions[Number(b.dataset.i)].swap!)));
    }
  });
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
  const rows = v.rows.filter((r) => r.totalCostUsd !== null && r.valueInUsd && reliable(r));
  if (W === 0) return;
  if (!rows.length) {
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
    const lab = span < 4 * 86400 ? `${day(t)} ${new Date(t * 1000).toISOString().slice(11, 16)}` : day(t);
    svg += `<text x="${x(t)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === nT ? 'end' : 'middle'}">${lab}</text>`;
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
      showTab('swaps');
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
  if (r.source === 'pool')
    return `<div><h4>${title}: ${esc(sym(mint))}</h4><dl>
    <dt>Market price</dt><dd>${usd(r.usd)}, the pool's price just before this swap</dd>
    <dt>Pool</dt><dd><a href="https://solscan.io/account/${r.pool.address}" target="_blank" rel="noopener">${esc(r.pool.name)}</a>, ${esc(r.pool.dex)}</dd>
    <dt>Liquidity</dt><dd>${usd(r.pool.reserveUsd)}</dd>
    <dt>Source</dt><dd>The pool's reserves in this transaction (x·y = k). New tokens trade too fast for 1-minute candles, so this replaces them; the SOL or USDC side is still priced with Coingecko.</dd></dl></div>`;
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
    const ok = reliable(r);
    const range = r.priceCostLowUsd !== null && r.priceCostHighUsd !== null ? `${usd(r.priceCostLowUsd)} to ${usd(r.priceCostHighUsd)}` : '';
    const named = w.route.filter((x) => x !== w.via && !x.includes('…')).slice(0, 2).join(', ');
    tr.innerHTML = `
      <td data-l="Time"><span class="cv">${time(w.blockTime)}<small><a href="https://solscan.io/tx/${w.signature}" target="_blank" rel="noopener">${shortAddr(w.signature)} on Solscan</a></small></span></td>
      <td data-l="Swap" class="swapcell"><span class="cv">${amt(w.sold.amount)} ${tok(w.sold.mint)}<span class="arrow">→</span>${amt(w.bought.amount)} ${tok(w.bought.mint)}</span></td>
      <td data-l="Via" class="via"><span class="cv">${esc(w.via ?? '?')}${named ? `<small>${esc(named)}</small>` : ''}</span></td>
      <td data-l="Value" class="num"><span class="cv">${ok ? usd(r.valueInUsd) : '–'}</span></td>
      <td data-l="Lost in swap" class="num ${ok && r.priceCostUsd !== null && r.priceCostUsd < 0 ? 'gain' : ''}"><span class="cv">${ok ? `${usd(r.priceCostUsd)}<small>${r.priceCostBps !== null ? `${per100(r.priceCostBps)} per $100` : ''}</small>` : '<span class="noprice">no reliable price</span>'}</span></td>
      <td data-l="Fees and tips" class="num"><span class="cv">${usd(r.solRef ? (r.baseFeeUsd ?? 0) + (r.priorityFeeUsd ?? 0) + (r.tipUsd ?? 0) + (r.otherFeeUsd ?? 0) : fees)}</span></td>
      <td data-l="Total" class="num ${r.counted && (r.totalCostUsd ?? 0) > 0 ? 'cost' : ''}"><span class="cv"><b>${ok ? usd(r.totalCostUsd) : '–'}</b></span></td>
      <td data-l="Confidence"><span class="cv"><span class="conf ${r.confidence}">${r.confidence === 'none' ? 'no price' : r.confidence}</span></span></td>`;
    const det = document.createElement('tr');
    det.className = 'detail';
    det.hidden = !openRow.has(w.signature);
    det.innerHTML = `<td colspan="8"><div class="detail-grid">
        ${refBlock('Sold', r.soldRef, w.sold.mint)}
        ${refBlock('Bought', r.boughtRef, w.bought.mint)}
        <div><h4>The sum</h4><dl>
          ${ok ? `<dt>Market value out</dt><dd>${amt(w.sold.amount)} ${esc(sym(w.sold.mint))} = ${usd(r.valueInUsd)}</dd>
          <dt>Market value in</dt><dd>${amt(w.bought.amount)} ${esc(sym(w.bought.mint))} = ${usd(r.valueOutUsd)}</dd>
          <dt>Lost in swap</dt><dd>${usd(r.priceCostUsd)}${range && r.priceCostLowUsd !== r.priceCostHighUsd ? ` (range ${range})` : ''}</dd>` : '<dt>Lost in swap</dt><dd>No reliable market price for this swap, so it is not measured. Fees below are exact.</dd>'}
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

// ---------- share image ----------
function shareImage(wallet: string, s: Summary) {
  const W = 1200, H = 630;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0c0e13';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#12151c';
  g.strokeStyle = '#222735';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(48, 48, W - 96, H - 96, 20);
  g.fill();
  g.stroke();
  const font = (w: number, px: number) => `${w} ${px}px "Inter Variable", -apple-system, sans-serif`;
  g.fillStyle = '#8a90a2';
  g.font = font(500, 26);
  g.fillText(`Wallet ${shortAddr(wallet)} · last ${s.swapsCounted} swaps priced`, 96, 130);
  g.fillStyle = '#f2546d';
  g.font = font(700, 120);
  g.fillText(usd(s.totalUsd), 90, 270);
  g.fillStyle = '#e6e8ee';
  g.font = font(600, 36);
  g.fillText(`hidden cost · ${per100(s.totalBps)} per $100 traded`, 96, 330);
  const parts = [
    ['Lost inside swaps', s.priceCostUsd, '#f2546d'],
    ['Priority fees', s.priorityFeeUsd, '#8b7cf6'],
    ['Network fees', s.baseFeeUsd, '#5b8def'],
    ['Tips and app fees', s.tipUsd + s.otherFeeUsd, '#e8a33d'],
  ] as const;
  const tot = parts.reduce((a, p) => a + Math.max(0, p[1]), 0) || 1;
  let x = 96;
  for (const [, val, col] of parts) {
    const w = (Math.max(0, val) / tot) * (W - 192);
    if (w <= 0) continue;
    g.fillStyle = col;
    g.fillRect(x, 380, Math.max(3, w - 3), 14);
    x += w;
  }
  g.font = font(500, 24);
  let kx = 96;
  for (const [k, val, col] of parts) {
    g.fillStyle = col;
    g.fillRect(kx, 428, 14, 14);
    g.fillStyle = '#8a90a2';
    const t = `${k} ${usd(val)}`;
    g.fillText(t, kx + 22, 442);
    kx += g.measureText(t).width + 56;
  }
  g.fillStyle = '#e6e8ee';
  g.font = font(650, 30);
  g.fillText('Hidden Cost', 96, 530);
  g.fillStyle = '#8a90a2';
  g.font = font(500, 24);
  g.fillText('hidden-cost.pages.dev · priced with Coingecko on-chain data', 290, 530);
  const a = document.createElement('a');
  a.download = `hidden-cost-${wallet.slice(0, 6)}.png`;
  a.href = c.toDataURL('image/png');
  a.click();
}

// ---------- tabs ----------
function showTab(name: string) {
  document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  document.querySelectorAll<HTMLElement>('.tab').forEach((p) => (p.hidden = p.dataset.panel !== name));
}
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab!)));

/** A stable two-colour avatar from the address, like wallet apps show. */
function avatarFor(addr: string) {
  let h = 0;
  for (const ch of addr) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = h % 360;
  const b = (a + 40 + ((h >> 9) % 80)) % 360;
  return `linear-gradient(135deg, hsl(${a} 55% 55%), hsl(${b} 60% 35%))`;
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

// ---------- views: wallet report / cost index ----------
function setView() {
  const v = location.hash === '#index' ? 'index' : 'report';
  document.querySelectorAll<HTMLAnchorElement>('.views a').forEach((a) => a.classList.toggle('on', a.dataset.view === v));
  document.querySelectorAll<HTMLElement>('[data-view-only]').forEach((e) => (e.hidden = e.dataset.viewOnly !== v));
  $('indexView').hidden = v !== 'index';
  $('report').hidden = v !== 'report' || !view;
  if (v === 'index') loadIndex().then((d) => d && renderIndex(d));
}
addEventListener('hashchange', setView);
$('form').addEventListener('submit', () => {
  if (location.hash === '#index') history.replaceState(null, '', location.pathname + location.search);
  setView();
});

const q = new URLSearchParams(location.search).get('wallet');
loadSample().then(() => {
  setView();
  if (q && q !== SAMPLE_WALLET) start(q);
});
