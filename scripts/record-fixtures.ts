// Save real transactions (and Coingecko trade records) as test fixtures.
//   npx tsx scripts/record-fixtures.ts tx <signature> <wallet> <name>
//   npx tsx scripts/record-fixtures.ts crosscheck <pool>   -> finds direct swaps whose
//       parsed amounts can be checked against Coingecko's own trade record.
import { writeFileSync } from 'node:fs';
import { SolanaRpc } from '../src/core/rpc';
import { parseSwap } from '../src/core/parse';
const rpc = new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 300);
const [mode, a, b, c] = process.argv.slice(2);
if (mode === 'tx') {
  const tx = await rpc.transaction(a);
  writeFileSync(`test/fixtures/${c}.json`, JSON.stringify({ wallet: b, tx }));
  console.log('saved', c);
} else if (mode === 'crosscheck') {
  const res: any = await (await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${a}/trades`)).json();
  let saved = 0;
  for (const t of res.data.slice(0, 40)) {
    const at = t.attributes;
    const tx = await rpc.transaction(at.tx_hash);
    if (!tx) continue;
    const r = parseSwap(tx, at.tx_from_address);
    if (!r.ok) continue;
    const near = (x: number, y: number) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(y));
    const ok = r.swap.sold.mint === at.from_token_address && r.swap.bought.mint === at.to_token_address &&
      near(r.swap.sold.amount, Number(at.from_token_amount)) && near(r.swap.bought.amount, Number(at.to_token_amount));
    console.log(at.tx_hash.slice(0, 10), r.swap.via, ok ? 'MATCH' : 'differs', r.swap.sold.amount, at.from_token_amount, r.swap.bought.amount, at.to_token_amount);
    if (ok && saved < 3) {
      writeFileSync(`test/fixtures/crosscheck-${saved++}.json`, JSON.stringify({ wallet: at.tx_from_address, tx, coingeckoTrade: at }));
    }
  }
}
