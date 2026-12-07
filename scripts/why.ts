// Show the parse result for the last N txs of a wallet: npx tsx scripts/why.ts <wallet> [n]
import { SolanaRpc } from '../src/core/rpc';
import { parseSwap } from '../src/core/parse';
const [w, n] = process.argv.slice(2);
const rpc = new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 120);
for (const s of await rpc.signatures(w, Number(n ?? 10))) {
  const tx = await rpc.transaction(s.signature);
  const r = tx ? parseSwap(tx, w) : null;
  const progs = [...new Set(tx?.transaction.message.instructions.map((i) => i.programId.slice(0, 6)))].join(',');
  console.log(s.signature.slice(0, 12), r?.ok ? `SWAP ${r.swap.sold.amount} ${r.swap.sold.mint.slice(0,4)} -> ${r.swap.bought.amount} ${r.swap.bought.mint.slice(0,4)} via ${r.swap.via}` : r?.reason, progs);
}
