// Save a real report for the sample wallet as public/sample.json, so the page
// can open on a finished report instead of a 40 s wait. Same code path as the app.
//   npx tsx --env-file=.env scripts/snapshot.ts <wallet> [txLimit]
import { writeFileSync } from 'node:fs';
import { makeFetcher } from '../src/server/cgFetch';
import { PriceBook } from '../src/core/pricing';
import { parseSwap } from '../src/core/parse';
import { priceSwapWithBook } from '../src/core/report';
import { SolanaRpc } from '../src/core/rpc';
import { tokenMeta } from '../src/core/coingecko';
import type { SkipReason } from '../src/core/types';

const [wallet, limitArg = '100'] = process.argv.slice(2);
const rpc = new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 120);
const f = makeFetcher(process.env);
const book = new PriceBook(f);
const sigs = await rpc.signatures(wallet, Number(limitArg));
const skipped: Record<SkipReason, number> = { failed: 0, 'no-swap': 0, 'multi-asset': 0, 'swap-and-send': 0, 'no-meta': 0 };
const rows = [];
for (const s of sigs) {
  if (s.err) { skipped.failed++; continue; }
  const tx = await rpc.transaction(s.signature);
  if (!tx) { skipped['no-meta']++; continue; }
  const r = parseSwap(tx, wallet);
  if (!r.ok) { skipped[r.reason]++; continue; }
  rows.push(await priceSwapWithBook(book, r.swap));
}
rows.sort((a, b) => b.swap.blockTime - a.swap.blockTime);
const meta = await tokenMeta(f, [...new Set(rows.flatMap((r) => [r.swap.sold.mint, r.swap.bought.mint]))]);
writeFileSync('public/sample.json', JSON.stringify({
  wallet, generatedAt: new Date().toISOString(), txScanned: sigs.length, skipped,
  cgCalls: book.calls, meta: [...meta.values()], rows,
}));
console.log('saved public/sample.json', rows.length, 'swaps');
