// Turns <DIR>/index-rows.jsonl (DIR env, default data) into public/index.json for the Index page.
//   npx tsx scripts/aggregate-index.ts
// Fees paid in SOL (network, priority, Jito tips, app fees) are exact on every swap, so fee
// stats use all swaps the wallet paid for. "Lost in swap" needs a trusted market price, so
// price stats use only counted (high/medium confidence) swaps.
import { readFileSync, writeFileSync } from 'node:fs';
import { SOL_MINT, USDC_MINT, USDT_MINT, venueOf } from '../src/core/constants';
import { SolanaRpc } from '../src/core/rpc';

interface Row {
  w: string; sig: string; t: number; via: string | null; route: string[]; sold: string; bought: string;
  v: number | null; pc: number | null; base: number | null; prio: number | null; tip: number | null; app: number | null;
  tot: number | null; liq: number; conf: string; ok: boolean; payer: boolean;
}

const SRC = `${process.env.DIR ?? 'data'}/index-rows.jsonl`;
const seen = new Set<string>();
const LATEST = Math.max(...readFileSync(SRC, 'utf8').trim().split('\n').map((l) => JSON.parse(l).t as number));
const rows: Row[] = readFileSync(SRC, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Row)
  .filter((r) => (seen.has(r.sig + r.w) ? false : (seen.add(r.sig + r.w), true)))
  // Keep the Index current: swaps from the last 60 days of the data only.
  .filter((r, _i, all) => r.t >= LATEST - 60 * 86400);

const isAddr = (s: string | null) => !s || s.includes('…');
const app = (r: Row) => r.via ?? 'Unknown';
// Full ids of unlabelled top-level programs seen in the data (looked up from their transactions).
const PROGRAM_IDS: Record<string, string> = {
  '6Vo3…uTAB': '6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB',
  'Unknown trading bot': '6Vo3245eszAb5wuqEMw8mGdbfRUdKbHhDHP5LcaGuTAB',
  'FLAS…txB9': 'FLASHX8DrLbgeR8FcfNV1F5krxYcYMUdBkrP1EPBtxB9',
  'proV…CX3u': 'proVF4pMXVaYqmy4NjniPh4pqKNfMmsihgd4wdkCX3u',
  'BLXJ…TphD': 'BLXJD1miMgFTjCNR9B9KRPnhXMQZQaANvC7EGRVeTphD',
  'GMgn…rkqb': 'GMgnVFR8Jb39LoXsEVzb3DvBy3ywCmdmJquHUy1Lrkqb',
  'm9ob…8tnB': 'm9obQHAPyZeZ88w7XUY8Te6a8rBmhXsfKco7u8G8tnB',
  'term…ZzN3': 'term9YPb9mzAsABaqN71A4xdbxHmpBNZavpBiQKZzN3',
  's7Su…exNC': 's7SunwrPG5SbViEKiViaDThPRJxkkTrNx2iRPN3exNC',
  'DGmg…ZRau': 'DGmgn8AJHwVK1hN6nB361MrZGuGimE9jhR41FRppZRau',
  '61DF…TpYH': '61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH',
};
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const bps = (r: Row) => ((r.tot ?? 0) / (r.v as number)) * 1e4;
const speed = (r: Row) => (r.prio ?? 0) + (r.tip ?? 0) + (r.app ?? 0);
const r4 = (x: number | null) => (x === null ? null : Math.round(x * 1e4) / 1e4);
const r1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10);

const paid = rows.filter((r) => r.payer && r.v);
const counted = rows.filter((r) => r.ok && r.v && r.tot !== null);
const stable = new Set([USDC_MINT, USDT_MINT, SOL_MINT]);

/** Median of per-wallet medians: every wallet gets one vote, so a few very active wallets cannot drive a number. */
function walletMedian(rs: Row[], f: (r: Row) => number, minPerWallet = 1): number | null {
  const by = new Map<string, number[]>();
  for (const r of rs) by.set(r.w, [...(by.get(r.w) ?? []), f(r)]);
  const per = [...by.values()].filter((v) => v.length >= minPerWallet).map((v) => median(v)!);
  return per.length ? median(per) : null;
}
const walletShare = (rs: Row[], test: (r: Row) => boolean) => {
  const by = new Map<string, Row[]>();
  for (const r of rs) by.set(r.w, [...(by.get(r.w) ?? []), r]);
  const per = [...by.values()].map((v) => v.filter(test).length / v.length);
  return per.length ? sum(per) / per.length : null;
};

function stats(rs: Row[], cs: Row[]) {
  const vol = sum(cs.map((r) => r.v as number));
  const p = rs.filter((r) => r.payer);
  return {
    wallets: new Set(rs.map((r) => r.w)).size,
    pricedWallets: new Set(cs.map((r) => r.w)).size,
    swaps: rs.length,
    counted: cs.length,
    volume: Math.round(vol),
    costPer100: vol ? r4((sum(cs.map((r) => r.tot as number)) / vol) * 100) : null,
    medianBps: r1(walletMedian(cs, bps)),
    priceBps: r1(walletMedian(cs, (r) => ((r.pc ?? 0) / (r.v as number)) * 1e4)),
    prioMedian: r4(walletMedian(p, (r) => r.prio ?? 0)),
    prioMean: r4(p.length ? sum(p.map((r) => r.prio ?? 0)) / p.length : null),
    tipShare: r4(walletShare(p, (r) => (r.tip ?? 0) > 0)),
    tipMedianWhenPaid: r4(median(rs.filter((r) => (r.tip ?? 0) > 0).map((r) => r.tip as number))),
    appFeeShare: r4(walletShare(p, (r) => (r.app ?? 0) > 0)),
    speedPerSwap: r4(walletMedian(p, speed)),
    speedPer100: (() => {
      const q = p.filter((r) => r.v);
      const v = sum(q.map((r) => r.v as number));
      return v ? r4((sum(q.map(speed)) / v) * 100) : null;
    })(),
  };
}

// By app: every app with enough data.
const apps = [...new Set(rows.map(app))]
  .map((a) => ({ app: a, ...stats(rows.filter((r) => app(r) === a), counted.filter((r) => app(r) === a)), examples: counted.filter((r) => app(r) === a).sort((x, y) => Math.abs(bps(x) - 50) - Math.abs(bps(y) - 50)).slice(0, 3).map((r) => r.sig) }))
  .filter((a) => a.swaps >= 15)
  .sort((a, b) => b.swaps - a.swaps);

// Same app, same kind of token: compare only within a liquidity band.
const LIQ = [
  { k: 'Under $100k', lo: 0, hi: 1e5 },
  { k: '$100k to $1M', lo: 1e5, hi: 1e6 },
  { k: '$1M to $10M', lo: 1e6, hi: 1e7 },
  { k: 'Over $10M', lo: 1e7, hi: Infinity },
];
const liquidity = LIQ.map((b) => {
  const cs = counted.filter((r) => r.liq >= b.lo && r.liq < b.hi);
  return {
    band: b.k,
    ...stats(rows.filter((r) => r.liq >= b.lo && r.liq < b.hi), cs),
    byApp: apps
      .map((a) => {
        const x = cs.filter((r) => app(r) === a.app);
        return { app: a.app, counted: x.length, wallets: new Set(x.map((r) => r.w)).size, medianBps: r1(walletMedian(x, bps)) };
      })
      .filter((x) => x.counted >= 8 && x.wallets >= 5),
    // Same pool type too: every route into a Pump.fun curve pays Pump.fun's fee, so compare apps per venue.
    byVenue: [...new Set(cs.map((r) => venueOf(r.route)).filter((v): v is string => !!v))]
      .map((venue) => ({
        venue,
        apps: apps
          .map((a) => {
            const x = cs.filter((r) => app(r) === a.app && venueOf(r.route) === venue);
            return { app: a.app, counted: x.length, wallets: new Set(x.map((r) => r.w)).size, medianBps: r1(walletMedian(x, bps)) };
          })
          .filter((x) => x.counted >= 8 && x.wallets >= 5),
      }))
      .filter((v) => v.apps.length),
  };
});
const SIZE = [
  { k: 'Under $50', lo: 0, hi: 50 },
  { k: '$50 to $500', lo: 50, hi: 500 },
  { k: '$500 to $5k', lo: 500, hi: 5000 },
  { k: 'Over $5k', lo: 5000, hi: Infinity },
];
const size = SIZE.map((b) => ({ band: b.k, ...stats(rows.filter((r) => (r.v ?? 0) >= b.lo && (r.v ?? 0) < b.hi), counted.filter((r) => (r.v as number) >= b.lo && (r.v as number) < b.hi)) }));

// Per-wallet numbers, for "where do you stand".
const wallets = [...new Set(rows.map((r) => r.w))];
const walletSpeed: number[] = [];
const walletCost: number[] = [];
for (const w of wallets) {
  const p = paid.filter((r) => r.w === w);
  if (p.length >= 3) walletSpeed.push(r4(median(p.map(speed)))!);
  const c = counted.filter((r) => r.w === w);
  const v = sum(c.map((r) => r.v as number));
  if (c.length >= 3 && v >= 50) walletCost.push(r4((sum(c.map((r) => r.tot as number)) / v) * 100)!);
}
walletSpeed.sort((a, b) => a - b);
walletCost.sort((a, b) => a - b);

// Resolve the full id of every unlabelled top-level program in the table, from one of its transactions.
if (process.env.RPC_URL) {
  const rpc = new SolanaRpc(process.env.RPC_URL, 120);
  for (const a of apps) {
    if (!a.app.includes('…') || PROGRAM_IDS[a.app]) continue;
    const r = rows.find((x) => x.via === a.app)!;
    const tx: any = await rpc.transaction(r.sig).catch(() => null);
    const ids: string[] = tx?.transaction.message.instructions.map((i: any) => i.programId) ?? [];
    const full = ids.find((id) => id.startsWith(a.app.slice(0, 4)) && id.endsWith(a.app.slice(-4)));
    if (full) PROGRAM_IDS[a.app] = full;
  }
}

const ts = rows.map((r) => r.t);
const out = {
  generatedAt: new Date().toISOString(),
  from: Math.min(...ts),
  to: Math.max(...ts),
  method:
    'Wallets are takers found in Coingecko on-chain trade feeds for the busiest Solana pools (bots and market makers filtered out). Up to 50 recent transactions per wallet, priced with the same engine as a single-wallet report.',
  all: stats(rows, counted),
  programIds: PROGRAM_IDS,
  // Hand-checked transactions that show where a cost comes from.
  evidence: [
    {
      title: 'A 0.82% front-end fee, taken in tokens',
      text: 'In this $100 USDC to SOL swap routed via DFlow, 0.82 USDC went to a separate fee account before the swap, and another account paid the network fee. Fees like this are set by the app that sends the trade (often a wallet app), not by the router, and they never show as a SOL fee. Hidden Cost counts them as lost in swap.',
      sig: '2SEYzhYqh8QPYKkNdLzTrpaYyqgrgvUnGr2VUwmd1T8ciCEtaQVinXicNgnxCw1srfSjf9tgiRXfBiSrWiT49Dkq',
    },
  ],
  stableShare: r4(counted.filter((r) => stable.has(r.sold) && stable.has(r.bought)).length / Math.max(1, counted.length)),
  apps,
  liquidity,
  size,
  dist: { speedPerSwap: walletSpeed, costPer100: walletCost },
  unknownPrograms: Object.entries(rows.filter((r) => isAddr(r.via)).reduce<Record<string, number>>((a, r) => ((a[r.via ?? '?'] = (a[r.via ?? '?'] ?? 0) + 1), a), {}))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10),
};
writeFileSync('public/index.json', JSON.stringify(out));
// Raw rows for anyone who wants to check or rebuild the numbers.
writeFileSync('public/index-rows.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(JSON.stringify({ ...out, dist: { speed: walletSpeed.length, cost: walletCost.length } }, null, 1).slice(0, 6000));
