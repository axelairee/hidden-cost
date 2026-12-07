import { SOL_MINT } from '../core/constants';
import type { TokenMeta } from '../core/coingecko';
import { insights } from '../core/insights';
import { shortAddr } from '../core/parse';
import { type PricedSwap, type Summary, summarize } from '../core/report';
import type { RefPrice } from '../core/pricing';
import { type RunResult, runReport } from './run';

/** A public wallet with a mix of swaps, used by "try a sample wallet". */
const SAMPLE_WALLET = 'DJT1uEFuseGT8GBu8trBU9ocLHXXrRvCRSk3QKn7Xac4';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// ---------- formatting ----------
const usd = (x: number | null | undefined, sign = false): string => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '–';
  if (x === 0) return '$0';
  const a = Math.abs(x);
  const s = a >= 1000 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 1 ? a.toFixed(2) : a >= 0.01 ? a.toFixed(3) : a.toFixed(4);
  return `${x < 0 ? '−' : sign ? '+' : ''}$${s}`;
};
const per100 = (bps: number) => usd(bps / 100);
/** Share as a whole percent that never rounds a part up to 100% or down to 0%. */
const pct = (f: number) => (f >= 1 ? '100%' : f < 0.01 ? '<1%' : `${Math.min(99, Math.round(f * 100))}%`);
const amt = (x: number) =>
  x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e3 ? x.toLocaleString('en-US', { maximumFractionDigits: 1 }) : x >= 1 ? x.toFixed(3) : x.toPrecision(3);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const time = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');

let meta = new Map<string, TokenMeta>();
const sym = (mint: string) => (mint === SOL_MINT ? 'SOL' : meta.get(mint)?.symbol ?? shortAddr(mint));
const tok = (mint: string) => {
  const m = meta.get(mint);
  const img = m?.image ? `<img src="${esc(m.image)}" alt="" loading="lazy">` : '';
  return `<span class="tok">${img}${esc(sym(mint))}</span>`;
};

// ---------- tooltip ----------
const tip = $('tooltip');
function bindTip(el: Element, html: string) {
  el.addEventListener('mousemove', (e) => {
    const ev = e as MouseEvent;
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = `${Math.min(ev.clientX + 14, innerWidth - 270)}px`;
    tip.style.top = `${ev.clientY + 14}px`;
  });
  el.addEventListener('mouseleave', () => (tip.hidden = true));
}

// ---------- run ----------
let running = false;
async function start(wallet: string) {
  wallet = wallet.trim();
  $('error').hidden = true;
  if (!BASE58.test(wallet)) {
    showError('That does not look like a Solana address.');
    return;
  }
  if (running) return;
  running = true;
  history.replaceState(null, '', `?wallet=${wallet}`);
  $<HTMLInputElement>('wallet').value = wallet;
  document.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
  $('report').hidden = true;
  $('progress').hidden = false;
  const limit = Number($<HTMLSelectElement>('limit').value);
  try {
    const res = await runReport(wallet, limit, (p) => {
      const pct = p.total ? (p.scanned / p.total) * 80 + (p.swaps ? (p.priced / p.swaps) * 20 : 20) * (p.scanned / p.total) : 2;
      $('bar-fill').style.width = `${Math.min(100, pct)}%`;
      $('progress-text').textContent =
        p.phase === 'signatures'
          ? 'Reading the wallet’s recent transactions from Solana…'
          : `Read ${p.scanned} of ${p.total} transactions · ${p.swaps} swaps found · ${p.priced} priced with Coingecko`;
    });
    render(res);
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
let lastRows: PricedSwap[] = [];
function render(res: RunResult) {
  meta = res.meta;
  lastRows = res.rows;
  const s = summarize(res.rows, sym);
  $('report').hidden = false;

  if (res.rows.length === 0) {
    $('total').textContent = '$0';
    $('total-sub').textContent = `No plain swaps in the last ${res.txScanned} transactions.`;
  } else {
    $('total').textContent = usd(s.totalUsd);
    $('total-sub').innerHTML =
      `on ${usd(s.volumeUsd)} traded across ${s.swapsCounted} swaps · <b>${per100(s.totalBps)}</b> per $100` +
      (s.swapsNotCounted ? `<br>${s.swapsNotCounted} low-confidence swap${s.swapsNotCounted > 1 ? 's' : ''} not counted` : '');
  }
  renderStack(s);
  $('insights').innerHTML = insights(res.rows, s)
    .map((i) => `<div class="insight"><b>${esc(i.title)}</b><span>${esc(i.detail)}</span></div>`)
    .join('');
  renderBars('by-via', s.byVia);
  renderBars('by-token', s.byToken);
  renderDays(s);
  renderTable();
  const sk = res.skipped;
  const parts = [
    sk['no-swap'] && `${sk['no-swap']} not swaps`,
    sk['swap-and-send'] && `${sk['swap-and-send']} swap-and-send (part of the output went to another wallet)`,
    sk['multi-asset'] && `${sk['multi-asset']} with more than two tokens (LP, multi-swap)`,
    sk.failed && `${sk.failed} failed`,
  ].filter(Boolean);
  $('skipped').textContent = `Scanned ${res.txScanned} transactions. Left out: ${parts.join(', ') || 'none'}.`;
  $('calls').textContent = `${res.cgCalls} Coingecko API calls for this report.`;
  $('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderStack(s: Summary) {
  const parts = [
    { k: 'Lost in the swap', d: 'Slippage, price impact, DEX and app fees taken in tokens', v: s.priceCostUsd, c: 'var(--s1)' },
    { k: 'Priority fees', d: 'Paid to land the transaction faster', v: s.priorityFeeUsd, c: 'var(--s2)' },
    { k: 'Base network fee', d: '5,000 lamports per signature', v: s.baseFeeUsd, c: 'var(--s3)' },
    { k: 'Jito tips', d: 'SOL sent to Jito tip accounts', v: s.tipUsd, c: 'var(--s4)' },
    { k: 'App fees in SOL', d: 'SOL sent to known app fee wallets or left over', v: s.otherFeeUsd, c: 'var(--s5)' },
  ];
  const pos = parts.reduce((a, p) => a + Math.max(0, p.v), 0) || 1;
  const stack = $('stack');
  stack.innerHTML = '';
  stack.setAttribute('aria-label', parts.map((p) => `${p.k} ${usd(p.v)}`).join(', '));
  for (const p of parts) {
    if (p.v <= 0) continue;
    const d = document.createElement('div');
    d.style.flex = String(p.v / pos);
    d.style.background = p.c;
    bindTip(d, `<b>${p.k}</b><br>${usd(p.v)} · ${((p.v / pos) * 100).toFixed(1)}%<br><span style="color:var(--ink-2)">${p.d}</span>`);
    stack.appendChild(d);
  }
  $('legend').innerHTML = parts
    .map(
      (p) =>
        `<li><span class="sw" style="background:${p.c}"></span>${p.k}<span class="v">${usd(p.v)}</span><span class="p">${
          p.v > 0 ? pct(p.v / pos) : ''
        }</span></li>`,
    )
    .join('');
}

function renderBars(id: string, buckets: Summary['byVia']) {
  const rows = buckets.filter((b) => b.volumeUsd > 0).slice(0, 8);
  const max = Math.max(...rows.map((b) => Math.max(0, b.totalUsd / b.volumeUsd)), 1e-9);
  const el = $(id);
  el.innerHTML = rows.length ? '' : '<p class="hint">No counted swaps.</p>';
  for (const b of rows) {
    const bps = (b.totalUsd / b.volumeUsd) * 1e4;
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<span class="name">${esc(b.key)}</span><div class="track"><div class="fill" style="width:${(Math.max(0, bps / 1e4) / max) * 100}%"></div></div><span class="val">${per100(bps)}<small>${usd(b.totalUsd)} · ${b.swaps} swap${b.swaps > 1 ? 's' : ''}</small></span>`;
    bindTip(row, `<b>${esc(b.key)}</b><br>${b.swaps} swaps, ${usd(b.volumeUsd)} traded<br>Lost in swap ${usd(b.priceCostUsd)}<br>Fees &amp; tips ${usd(b.feesUsd)}<br>Total ${usd(b.totalUsd)} (${bps.toFixed(0)} bps)`);
    el.appendChild(row);
  }
}

function renderDays(s: Summary) {
  const el = $('by-day');
  const days = s.byDay;
  if (days.length === 0) {
    el.innerHTML = '<p class="hint">No counted swaps.</p>';
    return;
  }
  // Fill the gaps so the time axis is even.
  const all: Summary['byDay'] = [];
  const first = Date.parse(days[0].key);
  const last = Date.parse(days.at(-1)!.key);
  const map = new Map(days.map((d) => [d.key, d]));
  for (let t = first; t <= last; t += 86400_000) {
    const k = new Date(t).toISOString().slice(0, 10);
    all.push(map.get(k) ?? { key: k, swaps: 0, volumeUsd: 0, priceCostUsd: 0, feesUsd: 0, totalUsd: 0 });
  }
  const W = 1000, H = 180, L = 48, B = 22, T = 8;
  const max = Math.max(...all.map((d) => d.totalUsd), 1e-9);
  const bw = (W - L) / all.length;
  const y = (v: number) => T + (H - T - B) * (1 - Math.max(0, v) / max);
  let svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Hidden cost per day">`;
  for (const f of [0, 0.5, 1]) {
    svg += `<line class="grid" x1="${L}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}"/><text class="axis" x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end">${usd(max * f)}</text>`;
  }
  const step = Math.ceil(all.length / 8);
  all.forEach((d, i) => {
    const x = L + i * bw;
    const h = H - B - y(d.totalUsd);
    svg += `<g data-i="${i}"><rect class="hit" x="${x}" y="${T}" width="${bw}" height="${H - T - B}"/>`;
    if (d.totalUsd > 0) svg += `<rect class="d" x="${x + Math.min(2, bw * 0.15)}" y="${y(d.totalUsd)}" width="${Math.max(1, bw - Math.min(4, bw * 0.3))}" height="${Math.max(1, h)}" rx="${Math.min(4, bw / 4)}"/>`;
    svg += '</g>';
    if (i % step === 0) svg += `<text class="axis" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${d.key.slice(5)}</text>`;
  });
  el.innerHTML = svg + '</svg>';
  el.querySelectorAll('g[data-i]').forEach((g) => {
    const d = all[Number((g as SVGGElement).dataset.i)];
    bindTip(g, `<b>${d.key}</b><br>${d.swaps} swaps · ${usd(d.volumeUsd)} traded<br>Hidden cost ${usd(d.totalUsd)}`);
  });
}

function refBlock(title: string, r: RefPrice | null, mint: string) {
  if (!r) return `<div><h4>${title}</h4><p class="hint">No market price found.</p></div>`;
  const pool = r.pool.address;
  return `<div><h4>${title}: ${esc(sym(mint))}</h4><dl>
    <dt>Market price</dt><dd>${usd(r.usd)} <span class="hint">(range ${usd(r.low)} – ${usd(r.high)})</span></dd>
    <dt>Pool</dt><dd><a href="https://www.geckoterminal.com/solana/pools/${pool}" target="_blank" rel="noopener">${esc(r.pool.name)}</a> · ${esc(r.pool.dex)}</dd>
    <dt>Liquidity</dt><dd>${usd(r.pool.reserveUsd)}</dd>
    <dt>Candle</dt><dd>${r.timeframe} closing ${time(r.candleTime + (r.timeframe === 'minute' ? 60 : 3600))} UTC${r.lagSec > 60 ? ` (${Math.round(r.lagSec / 60)} min before)` : ''}</dd>
    <dt>Source</dt><dd>Coingecko on-chain OHLCV${r.viaRate ? ', exchange rate in this pool × the other token’s price' : ''}</dd></dl></div>`;
}

function renderTable() {
  const showLow = $<HTMLInputElement>('show-low').checked;
  const tbody = $('swaps').querySelector('tbody')!;
  const worst = lastRows.filter((r) => r.counted).sort((a, b) => (b.totalCostUsd ?? 0) - (a.totalCostUsd ?? 0))[0];
  tbody.innerHTML = '';
  for (const r of lastRows) {
    if (!showLow && !r.counted) continue;
    const w = r.swap;
    const fees = r.totalCostUsd !== null && r.priceCostUsd !== null ? r.totalCostUsd - r.priceCostUsd : null;
    const tr = document.createElement('tr');
    tr.className = `main${r === worst ? ' worst' : ''}${r.counted ? '' : ' lowconf'}`;
    const range = r.priceCostLowUsd !== null && r.priceCostHighUsd !== null ? `${usd(r.priceCostLowUsd)} … ${usd(r.priceCostHighUsd)}` : '';
    tr.innerHTML = `
      <td>${time(w.blockTime)}<small><a href="https://solscan.io/tx/${w.signature}" target="_blank" rel="noopener">${shortAddr(w.signature)} ↗</a></small></td>
      <td>${amt(w.sold.amount)} ${tok(w.sold.mint)}<span class="arrow">→</span>${amt(w.bought.amount)} ${tok(w.bought.mint)}</td>
      <td>${esc(w.via ?? '?')}<small>${esc(w.route.filter((x) => x !== w.via && !x.includes('…')).slice(0, 2).join(' · '))}</small></td>
      <td class="num">${usd(r.valueInUsd)}</td>
      <td class="num ${r.priceCostUsd !== null && r.priceCostUsd < 0 ? 'neg' : ''}">${usd(r.priceCostUsd)}<small>${r.priceCostBps !== null ? `${r.priceCostBps.toFixed(0)} bps` : ''}</small></td>
      <td class="num">${usd(fees)}</td>
      <td class="num"><b>${usd(r.totalCostUsd)}</b></td>
      <td><span class="conf ${r.confidence}">${r.confidence === 'none' ? 'no price' : r.confidence}</span></td>`;
    const det = document.createElement('tr');
    det.className = 'detail';
    det.hidden = true;
    det.innerHTML = `<td colspan="8"><div class="detail-grid">
        ${refBlock('Sold', r.soldRef, w.sold.mint)}
        ${refBlock('Bought', r.boughtRef, w.bought.mint)}
        <div><h4>The maths</h4><dl>
          <dt>Market value out</dt><dd>${amt(w.sold.amount)} ${esc(sym(w.sold.mint))} = ${usd(r.valueInUsd)}</dd>
          <dt>Market value in</dt><dd>${amt(w.bought.amount)} ${esc(sym(w.bought.mint))} = ${usd(r.valueOutUsd)}</dd>
          <dt>Lost in swap</dt><dd>${usd(r.priceCostUsd)}${range ? ` <span class="hint">(range ${range})</span>` : ''}</dd>
          <dt>Base fee</dt><dd>${usd(r.baseFeeUsd)}</dd>
          <dt>Priority fee</dt><dd>${usd(r.priorityFeeUsd)}</dd>
          <dt>Jito tip</dt><dd>${usd(r.tipUsd)}</dd>
          <dt>App fee (SOL)</dt><dd>${usd(r.otherFeeUsd)}</dd>
          <dt>Route</dt><dd>${esc(w.route.join(' → '))}</dd>
          ${w.feePayer ? '' : '<dt>Note</dt><dd>Someone else paid the network fee.</dd>'}
        </dl></div></div>
        ${r.flags.length ? `<ul class="flags">${r.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}</td>`;
    tr.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a')) return;
      det.hidden = !det.hidden;
    });
    tbody.append(tr, det);
  }
}

// ---------- wiring ----------
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  start($<HTMLInputElement>('wallet').value);
});
$('sample').addEventListener('click', () => start(SAMPLE_WALLET));
$('show-low').addEventListener('change', renderTable);
$('connect').addEventListener('click', async () => {
  const provider = (window as any).phantom?.solana ?? (window as any).solana;
  if (!provider?.isPhantom) {
    window.open('https://phantom.com/', '_blank', 'noopener');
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
const q = new URLSearchParams(location.search).get('wallet');
if (q) start(q);
