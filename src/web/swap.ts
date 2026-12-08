// "Swap with the fix": a SOL -> token swap built by Jupiter's public Swap API with the settings
// a "How to save" tip recommends (a capped priority fee), signed and sent by the user's own
// Phantom wallet. Hidden Cost never holds keys or funds; it only shows the quote and passes the
// unsigned transaction to Phantom.
import { VersionedTransaction } from '@solana/web3.js';

const JUP = 'https://lite-api.jup.ag/swap/v1';
const SOL = 'So11111111111111111111111111111111111111112';

export interface SwapPlan {
  mint: string;
  symbol: string;
  decimals: number;
  /** Cap on the priority fee, in lamports (Jupiter adds no more than this). */
  maxPriorityLamports: number;
  /** Slippage tolerance; wider for thin tokens. */
  slippageBps: number;
  /** One line on why these settings. */
  why: string;
}

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let plan: SwapPlan | null = null;
let quote: any = null;
let seq = 0;

function phantom(): any {
  const p = (window as any).phantom?.solana ?? (window as any).solana;
  return p?.isPhantom ? p : null;
}

async function getQuote() {
  if (!plan) return;
  const sol = Number(($('sb-amt') as HTMLInputElement).value);
  const my = ++seq;
  quote = null;
  ($('sb-go') as HTMLButtonElement).disabled = true;
  if (!(sol > 0)) {
    $('sb-quote').innerHTML = '<p class="note">Enter an amount of SOL.</p>';
    return;
  }
  $('sb-quote').innerHTML = '<p class="note">Getting a quote from Jupiter…</p>';
  try {
    const q = await (
      await fetch(`${JUP}/quote?inputMint=${SOL}&outputMint=${plan.mint}&amount=${Math.round(sol * 1e9)}&slippageBps=${plan.slippageBps}&restrictIntermediateTokens=true`)
    ).json();
    if (my !== seq) return;
    if (!q?.outAmount) throw new Error(q?.error ?? 'no route found');
    quote = q;
    const out = Number(q.outAmount) / 10 ** plan.decimals;
    const impact = Number(q.priceImpactPct) * 100;
    const route = [...new Set((q.routePlan ?? []).map((r: any) => r.swapInfo?.label).filter(Boolean))].join(' → ');
    $('sb-quote').innerHTML = `<dl>
      <dt>You receive</dt><dd><b>${out.toLocaleString('en-US', { maximumSignificantDigits: 6 })} ${esc(plan.symbol)}</b></dd>
      <dt>Route</dt><dd>${esc(route || 'Jupiter')}</dd>
      <dt>Price impact</dt><dd>${impact < 0.01 ? '<0.01' : impact.toFixed(2)}%</dd>
      <dt>Max priority fee</dt><dd>${(plan.maxPriorityLamports / 1e9).toFixed(6)} SOL</dd>
      <dt>Slippage limit</dt><dd>${(plan.slippageBps / 100).toFixed(1)}%</dd>
    </dl>`;
    ($('sb-go') as HTMLButtonElement).disabled = false;
  } catch (e) {
    if (my === seq) $('sb-quote').innerHTML = `<p class="note">No quote: ${esc((e as Error).message)}</p>`;
  }
}

async function go() {
  if (!plan || !quote) return;
  const p = phantom();
  if (!p) {
    $('sb-status').textContent = 'Phantom was not found in this browser. Install it, or open the token on Jupiter.';
    return;
  }
  ($('sb-go') as HTMLButtonElement).disabled = true;
  try {
    $('sb-status').textContent = 'Connecting to Phantom…';
    const { publicKey } = await p.connect();
    $('sb-status').textContent = 'Building the transaction with Jupiter…';
    const res = await (
      await fetch(`${JUP}/swap`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          quoteResponse: quote,
          userPublicKey: publicKey.toString(),
          dynamicComputeUnitLimit: true,
          prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: plan.maxPriorityLamports, priorityLevel: 'medium' } },
        }),
      })
    ).json();
    if (!res?.swapTransaction) throw new Error(res?.error ?? 'Jupiter did not return a transaction');
    const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(res.swapTransaction), (c) => c.charCodeAt(0)));
    $('sb-status').textContent = 'Check and approve the swap in Phantom…';
    const { signature } = await p.signAndSendTransaction(tx);
    $('sb-status').innerHTML = `Sent. <a href="https://solscan.io/tx/${signature}" target="_blank" rel="noopener">See it on Solscan</a>. Check this wallet again later to see what it really cost.`;
  } catch (e) {
    $('sb-status').textContent = `Not sent: ${(e as Error).message}`;
    ($('sb-go') as HTMLButtonElement).disabled = false;
  }
}

export function openSwap(p: SwapPlan) {
  plan = p;
  $('sb-title').textContent = `Swap SOL → ${p.symbol} with the fix`;
  $('sb-why').textContent = p.why;
  $('sb-status').textContent = '';
  ($('swapbox') as HTMLDialogElement).showModal();
  getQuote();
}

let timer: ReturnType<typeof setTimeout> | undefined;
$('sb-amt').addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(getQuote, 400);
});
$('sb-go').addEventListener('click', go);
