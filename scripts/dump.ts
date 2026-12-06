// Print the balance changes of one tx for a wallet: npx tsx scripts/dump.ts <sig> <wallet>
import { SolanaRpc } from '../src/core/rpc';
const [sig, w] = process.argv.slice(2);
const tx = (await new SolanaRpc(process.env.RPC_URL || 'https://api.mainnet-beta.solana.com').transaction(sig))!;
const m = tx.meta!; const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
console.log('payer', keys[0], 'fee', m.fee, 'sigs', tx.transaction.signatures.length);
keys.forEach((k, i) => { const d = m.postBalances[i] - m.preBalances[i]; if (d) console.log('sol', i, k === w ? 'WALLET' : k, d); });
const fmt = (b: any) => `${b.accountIndex} ${b.owner === w ? 'WALLET' : b.owner?.slice(0, 6)} ${b.mint.slice(0, 6)} ${b.uiTokenAmount.uiAmountString}`;
m.preTokenBalances?.forEach((b) => console.log('pre ', fmt(b)));
m.postTokenBalances?.forEach((b) => console.log('post', fmt(b)));
const all = [...tx.transaction.message.instructions.map((i) => ['T', i] as const), ...(m.innerInstructions ?? []).flatMap((g) => g.instructions.map((i) => ['  ', i] as const))];
for (const [lv, i] of all) console.log(lv, i.programId.slice(0, 8), typeof i.parsed === 'object' ? JSON.stringify(i.parsed) : '');
