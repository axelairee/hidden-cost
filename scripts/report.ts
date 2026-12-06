// Run a report from the command line: npx tsx scripts/report.ts <wallet> [limit]
// Reads CG_PRO_API_KEY / CG_DEMO_API_KEY / RPC_URL from the environment (.env).
import { makeFetcher } from '../src/server/cgFetch';
import { PriceBook } from '../src/core/pricing';
import { parseSwap } from '../src/core/parse';
import { priceSwapWithBook, summarize } from '../src/core/report';
import { SolanaRpc } from '../src/core/rpc';
import { tokenMeta } from '../src/core/coingecko';

const [wallet, limitArg] = process.argv.slice(2);
const rpc = new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 250);
const f = makeFetcher(process.env);
const book = new PriceBook(f);
const sigs = (await rpc.signatures(wallet, Number(limitArg ?? 40))).filter((s) => !s.err);
const rows = [];
for (const s of sigs) {
  const tx = await rpc.transaction(s.signature);
  if (!tx) continue;
  const r = parseSwap(tx, wallet);
  if (!r.ok) { console.log('skip', r.reason, s.signature.slice(0, 10)); continue; }
  const p = await priceSwapWithBook(book, r.swap);
  rows.push(p);
  const w = r.swap;
  console.log(new Date(w.blockTime * 1000).toISOString().slice(5, 16), w.via, w.sold.amount.toPrecision(6), w.sold.mint.slice(0, 4), '->', w.bought.amount.toPrecision(6), w.bought.mint.slice(0, 4),
    '| cost', p.priceCostUsd?.toFixed(4), `(${p.priceCostBps?.toFixed(1)} bps)`, 'fees', ((p.totalCostUsd ?? 0) - (p.priceCostUsd ?? 0)).toFixed(4), p.confidence, p.flags.join(' / '));
}
const meta = await tokenMeta(f, [...new Set(rows.flatMap((r) => [r.swap.sold.mint, r.swap.bought.mint]))]);
const sum = summarize(rows, (m) => meta.get(m)?.symbol ?? m.slice(0, 4));
console.log(JSON.stringify({ ...sum, byDay: undefined }, null, 1));
console.log('coingecko calls', book.calls);
