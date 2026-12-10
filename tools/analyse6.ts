// Round 6: inside the dip cohort (dip 15% from first-trade price, rq>=5, hold
// 30 slots) — what distinguishes the rebound winners ex ante? Split by age at
// dip, whether one big sell caused the dip, whether the creator sold before
// the dip, and rq at dip. Each split is shown per half: a split that wins in
// only one half is noise.
//
//   node tools/analyse6.ts

import { loadDataset } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SOL = 1e9;

interface Trade { slot: number; price: number; rq: number; buy: boolean; sol: number; user: string; }
interface Coin { mint: string; createSlot: number; creator: string; createPrice: number; trades: Trade[]; complete: boolean; }

const ds = loadDataset(KIT);
const coins = new Map<string, Coin>();
for (const e of ds.events) {
  if (e.event === 'CreateEvent') coins.set(e.mint, { mint: e.mint, createSlot: e.slot, creator: e.creator, createPrice: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), trades: [], complete: false });
  else if (e.event === 'TradeEvent') {
    const c = coins.get(e.mint);
    if (c) c.trades.push({ slot: e.slot, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), rq: Number(e.real_quote_reserves) / SOL, buy: e.is_buy, sol: Number(e.sol_amount) / SOL, user: e.user });
  } else { const c = coins.get(e.mint); if (c) c.complete = true; }
}
const list = [...coins.values()].filter((c) => c.trades.length > 0);
const midSlot = ds.batches[Math.floor(ds.batches.length / 2)]!.slot;

function statePrice(c: Coin, slot: number): number {
  const tr = c.trades;
  let lo = 0, hi = tr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m]!.slot <= slot) lo = m + 1; else hi = m; }
  return lo > 0 ? tr[lo - 1]!.price : c.createPrice;
}

interface Entry { c: Coin; i0: number; r: number; stake: number; age: number; bigSell: number; devSold: boolean; rq: number; }
const entries: Entry[] = [];
for (const c of list) {
  const p0 = c.trades[0]!.price;
  let i0 = -1;
  for (let i = 0; i < c.trades.length; i++) {
    const t = c.trades[i]!;
    if (t.rq >= 5 && t.price / p0 - 1 <= -0.15) { i0 = i; break; }
  }
  if (i0 < 0) continue;
  const dec = c.trades[i0]!;
  const stake = Math.min(0.1, 0.01 * dec.rq);
  if (stake < 0.005) continue;
  const fillPrice = statePrice(c, dec.slot + 2);
  const exitPrice = statePrice(c, dec.slot + 2 + 30);
  const r = exitPrice / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
  // Was the dip one big sell? Largest single sell (SOL) from the first trade to the dip.
  let bigSell = 0;
  let devSold = false;
  for (let i = 0; i <= i0; i++) {
    const t = c.trades[i]!;
    if (!t.buy && t.sol > bigSell) bigSell = t.sol;
    if (t.user === c.creator && !t.buy) devSold = true;
  }
  entries.push({ c, i0, r, stake, age: dec.slot - c.createSlot, bigSell, devSold, rq: dec.rq });
}
console.log(`dip entries: ${entries.length}`);
function show(label: string, pred: (e: Entry) => boolean) {
  const xs = entries.filter(pred);
  const sum = xs.reduce((s, e) => s + e.r * e.stake, 0);
  const h1 = xs.filter((e) => e.c.trades[e.i0]!.slot < midSlot).reduce((s, e) => s + e.r * e.stake, 0);
  const h2 = xs.filter((e) => e.c.trades[e.i0]!.slot >= midSlot).reduce((s, e) => s + e.r * e.stake, 0);
  const wins = xs.filter((e) => e.r > 0).length;
  console.log(`${label}: n=${xs.length} win=${((wins / Math.max(1, xs.length)) * 100).toFixed(0)}% agg=${sum.toFixed(3)} half1=${h1.toFixed(3)} half2=${h2.toFixed(3)}`);
}
show('all', () => true);
show('age<=30', (e) => e.age <= 30);
show('age>30', (e) => e.age > 30);
show('age>300', (e) => e.age > 300);
show('bigSell>=1 SOL', (e) => e.bigSell >= 1);
show('bigSell<0.2 SOL', (e) => e.bigSell < 0.2);
show('devSold before dip', (e) => e.devSold);
show('dev never sold', (e) => !e.devSold);
show('rq 5-10', (e) => e.rq >= 5 && e.rq < 10);
show('rq>=10', (e) => e.rq >= 10);
show('age<=30 & dev never sold', (e) => e.age <= 30 && !e.devSold);
show('age<=30 & bigSell>=1', (e) => e.age <= 30 && e.bigSell >= 1);
// Who are the winners?
for (const e of entries.filter((e) => e.r > 0.2).sort((a, b) => b.r - a.r)) {
  console.log(`winner ${e.c.mint.slice(0, 8)} r=${(e.r * 100).toFixed(0)}% stake=${e.stake.toFixed(3)} age=${e.age} bigSell=${e.bigSell.toFixed(2)} devSold=${e.devSold} rq=${e.rq.toFixed(1)}`);
}
