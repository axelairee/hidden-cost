// Turn one Solana transaction into a wallet-centric swap: what left the wallet,
// what came in, and which fees were paid around it.

import {
  BASE_FEE_PER_SIG,
  JITO_TIP_ACCOUNTS,
  KNOWN_PROGRAMS,
  PLUMBING_PROGRAMS,
  SOL_MINT,
} from './constants';
import type { RpcInstruction, RpcTransaction, SkipReason, Swap } from './types';

/** SOL transfers to these accounts are app fees (front-end or bot fees), not swap input. */
export const APP_FEE_ACCOUNTS = new Set(['gmgn9Mu1YGUmBihL8ujWAq1HunqoFHh9f2zSnbJ4DBp']);

export type ParseResult = { ok: true; swap: Swap } | { ok: false; reason: SkipReason };

export function shortAddr(a: string): string {
  return a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

export function programName(id: string): string {
  return KNOWN_PROGRAMS[id]?.name ?? shortAddr(id);
}

function allInstructions(tx: RpcTransaction): { ix: RpcInstruction; top: boolean }[] {
  const out: { ix: RpcInstruction; top: boolean }[] = [];
  const inner = new Map<number, RpcInstruction[]>();
  for (const g of tx.meta?.innerInstructions ?? []) inner.set(g.index, g.instructions);
  tx.transaction.message.instructions.forEach((ix, i) => {
    out.push({ ix, top: true });
    for (const c of inner.get(i) ?? []) out.push({ ix: c, top: false });
  });
  return out;
}

function systemTransfer(ix: RpcInstruction): { source: string; destination: string; lamports: number } | null {
  if (ix.programId !== '11111111111111111111111111111111') return null;
  const p = ix.parsed;
  if (!p || typeof p === 'string') return null;
  if (p.type !== 'transfer' && p.type !== 'transferWithSeed') return null;
  const info = p.info as { source?: string; destination?: string; lamports?: number };
  if (!info?.source || !info.destination || typeof info.lamports !== 'number') return null;
  return { source: info.source, destination: info.destination, lamports: info.lamports };
}

/** Raw amount of `mint` moved by the wallet's authority to accounts the wallet does not own. */
function tokenOutflow(tx: RpcTransaction, wallet: string, mint: string): number {
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  const info = new Map<string, { owner?: string; mint: string }>();
  for (const b of [...(tx.meta?.preTokenBalances ?? []), ...(tx.meta?.postTokenBalances ?? [])])
    info.set(keys[b.accountIndex], { owner: b.owner, mint: b.mint });
  let out = 0;
  for (const { ix } of allInstructions(tx)) {
    if (!ix.programId.startsWith('Token')) continue;
    const p = ix.parsed;
    if (!p || typeof p === 'string' || (p.type !== 'transfer' && p.type !== 'transferChecked')) continue;
    const i = p.info as any;
    if ((i.authority ?? i.multisigAuthority) !== wallet) continue;
    const src = info.get(i.source);
    const dst = info.get(i.destination);
    const m = i.mint ?? src?.mint;
    if (m !== mint || src?.owner !== wallet || dst?.owner === wallet) continue;
    out += Number(i.tokenAmount?.amount ?? i.amount ?? 0);
  }
  return out;
}

export function parseSwap(tx: RpcTransaction, wallet: string): ParseResult {
  const meta = tx.meta;
  if (!meta) return { ok: false, reason: 'no-meta' };
  if (meta.err) return { ok: false, reason: 'failed' };

  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  const walletIdx = keys.indexOf(wallet);
  const feePayer = keys[0] === wallet;

  // --- Token balance changes for accounts the wallet owns -------------------
  type Acc = { mint: string; decimals: number; pre: bigint | null; post: bigint | null };
  const accs = new Map<number, Acc>();
  for (const b of meta.preTokenBalances ?? []) {
    if (b.owner !== wallet) continue;
    accs.set(b.accountIndex, {
      mint: b.mint,
      decimals: b.uiTokenAmount.decimals,
      pre: BigInt(b.uiTokenAmount.amount),
      post: null,
    });
  }
  for (const b of meta.postTokenBalances ?? []) {
    if (b.owner !== wallet) continue;
    const a = accs.get(b.accountIndex);
    if (a) a.post = BigInt(b.uiTokenAmount.amount);
    else
      accs.set(b.accountIndex, {
        mint: b.mint,
        decimals: b.uiTokenAmount.decimals,
        pre: null,
        post: BigInt(b.uiTokenAmount.amount),
      });
  }

  const tokenDelta = new Map<string, { raw: bigint; decimals: number }>();
  let rentOpened = 0;
  let rentClosed = 0;
  for (const [idx, a] of accs) {
    const pre = a.pre ?? 0n;
    const post = a.post ?? 0n;
    const d = tokenDelta.get(a.mint) ?? { raw: 0n, decimals: a.decimals };
    d.raw += post - pre;
    tokenDelta.set(a.mint, d);
    const isSol = a.mint === SOL_MINT;
    if (a.pre === null && a.post !== null) {
      // Account opened in this tx: its lamports beyond the wrapped amount are a rent deposit.
      rentOpened += meta.postBalances[idx] - (isSol ? Number(post) : 0);
    } else if (a.pre !== null && a.post === null) {
      // Account closed: rent (and any wrapped SOL) came back to the wallet.
      rentClosed += meta.preBalances[idx] - (isSol ? Number(pre) : 0);
    }
  }

  // --- SOL tips and app fees sent by the wallet ------------------------------
  let tipLamports = 0;
  let appFeeLamports = 0;
  const ixs = allInstructions(tx);
  for (const { ix } of ixs) {
    const t = systemTransfer(ix);
    if (!t || t.source !== wallet) continue;
    if (JITO_TIP_ACCOUNTS.has(t.destination)) tipLamports += t.lamports;
    else if (APP_FEE_ACCOUNTS.has(t.destination)) appFeeLamports += t.lamports;
  }

  // --- Native SOL used by the swap itself ------------------------------------
  const nativeDelta = walletIdx >= 0 ? meta.postBalances[walletIdx] - meta.preBalances[walletIdx] : 0;
  const fee = feePayer ? meta.fee : 0;
  const wsol = tokenDelta.get(SOL_MINT);
  tokenDelta.delete(SOL_MINT);
  const solSwapLamports =
    nativeDelta + fee + rentOpened - rentClosed + tipLamports + appFeeLamports + (wsol ? Number(wsol.raw) : 0);

  // --- Route -----------------------------------------------------------------
  const route: string[] = [];
  let via: string | null = null;
  let hasVenue = false;
  for (const { ix, top } of ixs) {
    if (PLUMBING_PROGRAMS.has(ix.programId)) continue;
    hasVenue = true;
    const name = programName(ix.programId);
    if (top && via === null) via = name;
    if (!route.includes(name)) route.push(name);
  }
  if (!hasVenue) return { ok: false, reason: 'no-swap' };

  // --- Decide the two legs ---------------------------------------------------
  const neg: string[] = [];
  const pos: string[] = [];
  for (const [mint, d] of tokenDelta) {
    if (d.raw < 0n) neg.push(mint);
    else if (d.raw > 0n) pos.push(mint);
  }
  const leg = (mint: string, raw: bigint, decimals: number) => ({
    mint,
    decimals,
    amount: Math.abs(Number(raw)) / 10 ** decimals,
  });

  let sold, bought;
  let otherSolLamports = appFeeLamports;
  if (neg.length === 1 && pos.length === 1) {
    const s = tokenDelta.get(neg[0])!;
    const b = tokenDelta.get(pos[0])!;
    sold = leg(neg[0], s.raw, s.decimals);
    bought = leg(pos[0], b.raw, b.decimals);
    // SOL is not a leg: any SOL that still left the wallet is an extra fee.
    if (solSwapLamports < 0) otherSolLamports += -solSwapLamports;
  } else if (neg.length === 0 && pos.length === 1 && solSwapLamports < 0) {
    const b = tokenDelta.get(pos[0])!;
    sold = leg(SOL_MINT, BigInt(solSwapLamports), 9);
    bought = leg(pos[0], b.raw, b.decimals);
  } else if (neg.length === 1 && pos.length === 0 && solSwapLamports > 0) {
    const s = tokenDelta.get(neg[0])!;
    sold = leg(neg[0], s.raw, s.decimals);
    bought = leg(SOL_MINT, BigInt(solSwapLamports), 9);
  } else {
    return { ok: false, reason: neg.length + pos.length > 2 ? 'multi-asset' : 'no-swap' };
  }

  // Did the wallet pass part of what it bought on to another account in the same tx?
  // Small amounts are fees (and stay in the cost); larger ones mean this is not a plain swap.
  if (bought.mint !== SOL_MINT) {
    const sentOn = tokenOutflow(tx, wallet, bought.mint);
    const boughtRaw = bought.amount * 10 ** bought.decimals;
    if (sentOn > 0.01 * (boughtRaw + sentOn)) return { ok: false, reason: 'swap-and-send' };
  }

  const sigs = tx.transaction.signatures.length;
  const baseFee = feePayer ? Math.min(meta.fee, BASE_FEE_PER_SIG * sigs) : 0;
  return {
    ok: true,
    swap: {
      signature: tx.transaction.signatures[0],
      slot: tx.slot,
      blockTime: tx.blockTime ?? 0,
      wallet,
      sold,
      bought,
      feePayer,
      baseFeeLamports: baseFee,
      priorityFeeLamports: feePayer ? meta.fee - baseFee : 0,
      tipLamports,
      otherSolLamports,
      rentLamports: rentOpened - rentClosed,
      route,
      via,
    },
  };
}
