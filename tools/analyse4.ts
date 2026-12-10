// Round 4: earliest possible entries (first trade ever; first rq>=R with the
// 1%-of-reserve cap applied to the stake, so the tx fee bites honestly), fast
// vs slow risers, and creator-history cohorts (does a creator with a prior
// completion launch better coins?).
//
//   node tools/analyse4.ts

import { loadDataset } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SOL = 1e9;

interface Trade { slot: number; price: number; rq: number; buy: boolean; sol: number; user: string; }
interface Coin { mint: string; createSlot: number; creator: string; createPrice: number; trades: Trade[]; complete: boolean; completeSlot: number; }

const ds = loadDataset(KIT);
const coins = new Map<string, Coin>();
for (const e of ds.events) {
  if (e.event === 'CreateEvent') coins.set(e.mint, { mint: e.mint, createSlot: e.slot, creator: e.creator, createPrice: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), trades: [], complete: false, completeSlot: -1 });
  else if (e.event === 'TradeEvent') {
    const c = coins.get(e.mint);
    if (c) c.trades.push({ slot: e.slot, price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), rq: Number(e.real_quote_reserves) / SOL, buy: e.is_buy, sol: Number(e.sol_amount) / SOL, user: e.user });
  } else { const c = coins.get(e.mint); if (c) { c.complete = true; c.completeSlot = e.slot; } }
}
const list = [...coins.values()].filter((c) => c.trades.length > 0);

function statePrice(c: Coin, slot: number): number {
  const tr = c.trades;
  let lo = 0, hi = tr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m]!.slot <= slot) lo = m + 1; else hi = m; }
  return lo > 0 ? tr[lo - 1]!.price : c.createPrice;
}

// Position with cap-aware stake: stake = min(capStake, 1% of rq at decision).
// Exit: trailing stop -trail from peak, or horizon H.
function runPos(c: Coin, i0: number, H: number, trail: number, capStake: number): { r: number; stake: number } | null {
  const dec = c.trades[i0]!;
  const stake = Math.min(capStake, 0.01 * dec.rq);
  if (stake < 0.005) return null; // tx fee alone would eat it
  const fillSlot = dec.slot + 2;
  const fillPrice = statePrice(c, fillSlot);
  let peak = fillPrice;
  for (const t of c.trades) {
    if (t.slot <= fillSlot) continue;
    if (t.price > peak) peak = t.price;
    if ((trail < 1 && t.price <= peak * (1 - trail)) || t.slot - fillSlot >= H) {
      return { r: statePrice(c, t.slot + 2) / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake, stake };
    }
  }
  const last = c.trades[c.trades.length - 1]!.price;
  return { r: last / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake, stake };
}

function evalCapAware(name: string, entry: (c: Coin) => number, H: number, trail: number, capStake = 0.1) {
  let n = 0, wins = 0, sum = 0, deployed = 0;
  for (const c of list) {
    const i0 = entry(c);
    if (i0 < 0) continue;
    const p = runPos(c, i0, H, trail, capStake);
    if (!p) continue;
    n++; deployed += p.stake; sum += p.r * p.stake; if (p.r > 0) wins++;
  }
  console.log(`${name} H=${H} trail=${trail === 1 ? 'none' : '-' + trail * 100 + '%'}: n=${n} win=${((wins / Math.max(1, n)) * 100).toFixed(0)}% mean=${n ? (sum / deployed * 100).toFixed(1) : '-'}% agg=${sum.toFixed(2)} SOL deployed=${deployed.toFixed(1)}`);
}
// Earliest: first trade ever.
evalCapAware('first-trade', () => 0, 5, 1);
evalCapAware('first-trade', () => 0, 10, 1);
evalCapAware('first-trade', () => 0, 30, 0.3);
evalCapAware('first-trade', () => 0, 100, 0.3);
// First rq>=R.
for (const R of [0.5, 1, 2]) {
  evalCapAware(`rq>=${R}`, (c) => c.trades.findIndex((t) => t.rq >= R), 10, 1);
  evalCapAware(`rq>=${R}`, (c) => c.trades.findIndex((t) => t.rq >= R), 30, 0.3);
}
// Fast risers: reached rq>=2 within K slots vs slower.
for (const K of [5, 30, 300]) {
  evalCapAware(`rq>=2 within ${K} slots`, (c) => {
    const i = c.trades.findIndex((t) => t.rq >= 2);
    return i >= 0 && c.trades[i]!.slot - c.createSlot <= K ? i : -1;
  }, 100, 0.3);
  evalCapAware(`rq>=2 after ${K} slots`, (c) => {
    const i = c.trades.findIndex((t) => t.rq >= 2);
    return i >= 0 && c.trades[i]!.slot - c.createSlot > K ? i : -1;
  }, 100, 0.3);
}

// Creator history: process coins in slot order; a creator's prior launches and
// prior completions before this coin's creation predict its forward return?
const sorted = [...list].sort((a, b) => a.createSlot - b.createSlot);
const priorLaunches = new Map<string, number>();
const priorCompletes = new Map<string, number>();
function cohort(label: string, pred: (c: Coin) => boolean) {
  let n = 0, wins = 0, sum = 0, deployed = 0;
  for (const c of sorted) {
    if (!pred(c)) continue;
    const i0 = c.trades.findIndex((t) => t.rq >= 2);
    if (i0 < 0) continue;
    const p = runPos(c, i0, 100, 0.3, 0.1);
    if (!p) continue;
    n++; deployed += p.stake; sum += p.r * p.stake; if (p.r > 0) wins++;
  }
  console.log(`creator ${label}: n=${n} win=${((wins / Math.max(1, n)) * 100).toFixed(0)}% mean=${n ? (sum / deployed * 100).toFixed(1) : '-'}% agg=${sum.toFixed(2)} SOL`);
}
const seenCreators = new Set<string>();
for (const c of sorted) {
  // cohorts evaluated lazily below using snapshots taken at creation time
  void c;
}
// Snapshot history at each coin's creation.
const hist = new Map<string, { launches: number; completes: number }>();
const snaps = new Map<string, { launches: number; completes: number }>();
for (const c of sorted) {
  snaps.set(c.mint, { ...(hist.get(c.creator) ?? { launches: 0, completes: 0 }) });
  const h = hist.get(c.creator) ?? { launches: 0, completes: 0 };
  h.launches++;
  if (c.complete) h.completes++;
  hist.set(c.creator, h);
}
cohort('first-ever launch', (c) => (snaps.get(c.mint)?.launches ?? 0) === 0);
cohort('repeat launcher (>=2 prior)', (c) => (snaps.get(c.mint)?.launches ?? 0) >= 2);
cohort('prior completion', (c) => (snaps.get(c.mint)?.completes ?? 0) >= 1);
console.log(`creators total ${hist.size}, with >=2 launches ${[...hist.values()].filter((h) => h.launches >= 2).length}, with prior completion ${[...hist.values()].filter((h) => h.completes >= 1).length}`);
