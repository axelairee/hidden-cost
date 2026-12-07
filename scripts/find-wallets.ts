// Find wallets with plenty of plain swaps (for demo and tests). RPC only.
import { SolanaRpc } from '../src/core/rpc';
import { parseSwap } from '../src/core/parse';
const rpc = new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com', 120);
const G = 'https://api.geckoterminal.com/api/v2/networks/solana';
const tokens = process.argv.slice(2);
const cands = new Set<string>();
for (const t of tokens) {
  await new Promise((r) => setTimeout(r, 4000));
  const pools: any = await (await fetch(`${G}/tokens/${t}/pools`)).json();
  const pool = pools.data?.[0]?.attributes.address;
  if (!pool) { console.log('no pool', t, JSON.stringify(pools).slice(0, 100)); continue; }
  const tr: any = await (await fetch(`${G}/pools/${pool}/trades?trade_volume_in_usd_greater_than=50`)).json();
  await new Promise((r) => setTimeout(r, 2500));
  for (const x of tr.data ?? []) if (Number(x.attributes.volume_in_usd) < 5000) cands.add(x.attributes.tx_from_address);
}
console.log('candidates', cands.size);
let n = 0;
for (const w of cands) {
  if (n++ > 120) break;
  const sigs = await rpc.signatures(w, 60);
  const span = sigs.length ? ((sigs[0].blockTime ?? 0) - (sigs.at(-1)!.blockTime ?? 0)) / 86400 : 0;
  if (sigs.length < 15 || span < 1.5) continue; // skip bots (too fast) and empty wallets
  let swaps = 0; const vias = new Set<string>(); const mints = new Set<string>();
  for (const s of sigs.slice(0, 12)) {
    if (s.err) continue;
    const tx = await rpc.transaction(s.signature);
    const r = tx && parseSwap(tx, w);
    if (r && r.ok) { swaps++; vias.add(r.swap.via ?? '?'); mints.add(r.swap.bought.mint.slice(0, 4)); mints.add(r.swap.sold.mint.slice(0, 4)); }
  }
  console.log(w, 'sigs', sigs.length, 'span', span.toFixed(1), 'swaps/15', swaps, [...vias].join(','), [...mints].join(','));
}
