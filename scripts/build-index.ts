// Builds the Swap Cost Index data: real wallets found in Coingecko's trade feed for busy
// Solana pools, each wallet's recent swaps priced with the same engine as the web app.
//   npx tsx --env-file=.env scripts/build-index.ts [wallets=300] [txPerWallet=50]
// Writes data/index-rows.jsonl (one priced swap per line) and data/index-wallets.json.
// Resumable: wallets already in index-wallets.json are skipped.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { makeFetcher } from '../src/server/cgFetch';
import { PriceBook } from '../src/core/pricing';
import { parseSwap } from '../src/core/parse';
import { fromPool, priceSwapWithBook } from '../src/core/report';
import { SolanaRpc } from '../src/core/rpc';

const WANT = Number(process.argv[2] ?? 300);
const TX = Number(process.argv[3] ?? 50);
const rpc = new SolanaRpc(process.env.RPC_URL!, 110);
const f = makeFetcher(process.env);
const book = new PriceBook(f);
mkdirSync('data', { recursive: true });
const DIR = process.env.OUT ?? 'data';
mkdirSync(DIR, { recursive: true });
const WALLETS = `${DIR}/index-wallets.json`;
const ROWS = `${DIR}/index-rows.jsonl`;
const done: Record<string, { swaps: number; skipped: string | null; at: string }> = existsSync(WALLETS) ? JSON.parse(readFileSync(WALLETS, 'utf8')) : {};

const MAJORS = [
  'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP
  'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', // JTO
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', // WIF
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', // RAY
  'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', // PYTH
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', // JitoSOL
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', // mSOL
  'So11111111111111111111111111111111111111112', // SOL
  'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof', // RENDER
  'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', // ORCA
  'TNSRxcUxoT9xBG3de7PiJyTDYu7kskLqcpddxnEJAS6', // TNSR
];

// 1. Candidate wallets: takers in Coingecko's recent trades for the busiest Solana pools.
async function candidates(): Promise<string[]> {
  // REUSE=<index-wallets.json>: run again on the wallets an earlier build kept (same sample, new pricing).
  if (process.env.REUSE) {
    const old: Record<string, { skipped: string | null }> = JSON.parse(readFileSync(process.env.REUSE, 'utf8'));
    const list = Object.entries(old).filter(([, d]) => !d.skipped).map(([w]) => w);
    console.log('reusing wallets', list.length);
    return list;
  }
  const pools = new Map<string, string>();
  // SEED=majors: wallets trading established tokens, so the Index is not only memecoins.
  if (process.env.SEED === 'majors') {
    for (const mint of MAJORS) {
      const r: any = await f(`/networks/solana/tokens/${mint}/pools`);
      for (const p of (r?.data ?? []).slice(0, 3)) pools.set(p.attributes.address, p.attributes.name);
    }
  } else for (const sort of ['h24_volume_usd_desc', 'h24_tx_count_desc']) {
    for (let page = 1; page <= 4; page++) {
      const r: any = await f(`/networks/solana/pools?page=${page}&sort=${sort}`);
      for (const p of r?.data ?? []) pools.set(p.attributes.address, p.attributes.name);
    }
  }
  console.log('pools', pools.size);
  const seen = new Map<string, number>();
  for (const [pool] of pools) {
    const r: any = await f(`/networks/solana/pools/${pool}/trades?trade_volume_in_usd_greater_than=20`);
    for (const t of r?.data ?? []) {
      const v = Number(t.attributes.volume_in_usd);
      if (v < 20 || v > 25_000) continue;
      const w = t.attributes.tx_from_address;
      seen.set(w, (seen.get(w) ?? 0) + 1);
    }
  }
  // Wallets that show up dozens of times in one day's feed are bots or market makers.
  const list = [...seen].filter(([, n]) => n <= 6).map(([w]) => w);
  // Deterministic shuffle so a rerun picks the same order.
  let h = 7;
  const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  console.log('candidate wallets', list.length);
  return list;
}

async function runWallet(w: string) {
  const sigs = await rpc.signatures(w, TX);
  if (sigs.length < 8) return { swaps: 0, skipped: 'few-txs' };
  const span = (sigs[0].blockTime ?? 0) - (sigs.at(-1)!.blockTime ?? 0);
  if (sigs.length >= TX && span < 3600) return { swaps: 0, skipped: 'bot-speed' };
  let swaps = 0;
  const lines: string[] = [];
  const jobs: Promise<void>[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await rpc.transaction(s.signature).catch(() => null);
    if (!tx) continue;
    const r = parseSwap(tx, w);
    if (!r.ok) continue;
    swaps++;
    jobs.push(
      priceSwapWithBook(book, r.swap).then((p) => {
        const sw = p.swap;
        lines.push(
          JSON.stringify({
            w,
            sig: sw.signature,
            t: sw.blockTime,
            via: sw.via,
            route: sw.route,
            sold: sw.sold.mint,
            bought: sw.bought.mint,
            v: p.valueInUsd,
            pc: p.priceCostUsd,
            base: p.baseFeeUsd,
            prio: p.priorityFeeUsd,
            tip: p.tipUsd,
            app: p.otherFeeUsd,
            tot: p.totalCostUsd,
            liq: Math.min(p.soldRef?.pool.reserveUsd ?? Infinity, p.boughtRef?.pool.reserveUsd ?? Infinity),
            conf: p.confidence,
            ok: p.counted,
            src: fromPool(p) ? 'pool' : 'candles',
            payer: sw.feePayer,
          }),
        );
      }).catch((e) => console.log('price error', w.slice(0, 6), (e as Error).message)),
    );
  }
  await Promise.all(jobs);
  if (lines.length) appendFileSync(ROWS, lines.join('\n') + '\n');
  return { swaps, skipped: swaps < 2 ? 'few-swaps' : null };
}

const list = (await candidates()).filter((w) => !done[w]);
let kept = Object.values(done).filter((d) => !d.skipped).length;
const started = Date.now();
const CONC = Number(process.env.CONC ?? 3);
let i = 0;
async function worker() {
  while (kept < WANT && i < list.length) {
    const w = list[i++];
    try {
      const r = await runWallet(w);
      done[w] = { ...r, at: new Date().toISOString() };
      if (!r.skipped) kept++;
      writeFileSync(WALLETS, JSON.stringify(done));
      console.log(`${kept}/${WANT} ${w.slice(0, 6)} swaps=${r.swaps} ${r.skipped ?? ''} cg=${book.calls} ${Math.round((Date.now() - started) / 1000)}s`);
    } catch (e) {
      console.log('error', w.slice(0, 6), (e as Error).message);
    }
  }
}
await Promise.all(Array.from({ length: CONC }, worker));
console.log('done', kept, 'wallets; coingecko calls', book.calls);
