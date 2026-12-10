// Round 3: high-rq entries (coins near the 85 SOL migration line: 56 reach 50,
// 35 complete — a 62% base rate) and dip-reversion variants, with state-price
// timing (last trade at slot <= s). Also: how fast do coins reach each rq level,
// and what share of coins at rq>=R eventually complete?
//
//   node tools/analyse3.ts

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

// How fast to each rq level, and completion rate conditional on reaching it.
for (const R of [5, 10, 20, 30, 50, 70]) {
  const reached = list.filter((c) => c.trades.some((t) => t.rq >= R));
  const comp = reached.filter((c) => c.complete).length;
  const ages = reached.map((c) => c.trades.find((t) => t.rq >= R)!.slot - c.createSlot).sort((a, b) => a - b);
  console.log(`rq>=${R}: n=${reached.length} complete=${comp} (${(comp / Math.max(1, reached.length) * 100).toFixed(0)}%) age-to-reach med=${ages[Math.floor(ages.length / 2)]} p90=${ages[Math.floor(ages.length * 0.9)]}`);
}
// Completed coins: age at completion distribution.
const compAges = list.filter((c) => c.complete).map((c) => c.completeSlot - c.createSlot).sort((a, b) => a - b);
console.log(`completed ages: ${compAges.join(',')}`);

// Hold-to-complete: enter at first trade with rq>=R, exit at completion (price at
// complete slot), or trailing stop -T from peak, or horizon H. Stake 0.5 SOL
// (allowed by the 1% cap at these rq levels).
function runHold(c: Coin, i0: number, H: number, trail: number, stake: number): number | null {
  const fillSlot = c.trades[i0]!.slot + 2;
  const fillPrice = statePrice(c, fillSlot);
  let peak = fillPrice;
  for (const t of c.trades) {
    if (t.slot <= fillSlot) continue;
    if (t.price > peak) peak = t.price;
    if (trail < 1 && t.price <= peak * (1 - trail)) return statePrice(c, t.slot + 2) / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
    if (t.slot - fillSlot >= H) return statePrice(c, t.slot + 2) / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
  }
  if (c.complete) return statePrice(c, c.completeSlot) / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
  const last = c.trades[c.trades.length - 1]!.price;
  return last / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
}
function evalHigh(name: string, R: number, H: number, trail: number, stake = 0.5) {
  let n = 0, wins = 0, sum = 0, compWins = 0;
  const rets: number[] = [];
  for (const c of list) {
    const i0 = c.trades.findIndex((t) => t.rq >= R);
    if (i0 < 0) continue;
    const r = runHold(c, i0, H, trail, stake);
    if (r === null) continue;
    n++; sum += r; if (r > 0) wins++;
    if (c.complete && r > 0) compWins++;
    rets.push(r);
  }
  rets.sort((a, b) => a - b);
  console.log(`${name} H=${H} trail=${trail === 1 ? 'none' : '-' + trail * 100 + '%'}: n=${n} win=${((wins / n) * 100).toFixed(0)}% mean=${(sum / n * 100).toFixed(1)}% med=${(rets[Math.floor(n / 2)]! * 100).toFixed(1)}% agg=${(sum * stake).toFixed(2)} SOL max=${(rets[n - 1]! * 100).toFixed(0)}% completed-winners=${compWins}`);
}
for (const R of [30, 50, 70]) for (const H of [100, 1000, 100000]) for (const trail of [0.3, 1]) evalHigh(`rq>=${R}`, R, H, trail);

// Dip variants: buy when price falls X% below its own peak-so-far (after age>=A),
// exit H slots later or on bounce +Y% / trailing stop.
function evalDip(name: string, drop: number, minAge: number, H: number, trail: number, stake = 0.1) {
  let n = 0, wins = 0, sum = 0;
  const rets: number[] = [];
  for (const c of list) {
    let peak = c.createPrice;
    let i0 = -1;
    for (let i = 0; i < c.trades.length; i++) {
      const t = c.trades[i]!;
      if (t.price > peak) peak = t.price;
      if (t.slot - c.createSlot >= minAge && t.price <= peak * (1 - drop)) { i0 = i; break; }
    }
    if (i0 < 0) continue;
    const r = runHold(c, i0, H, trail, stake);
    if (r === null) continue;
    n++; sum += r; if (r > 0) wins++;
    rets.push(r);
  }
  if (n === 0) { console.log(`${name}: no entries`); return; }
  rets.sort((a, b) => a - b);
  console.log(`${name} H=${H} trail=${trail === 1 ? 'none' : '-' + trail * 100 + '%'}: n=${n} win=${((wins / n) * 100).toFixed(0)}% mean=${(sum / n * 100).toFixed(1)}% med=${(rets[Math.floor(n / 2)]! * 100).toFixed(1)}% agg=${(sum * stake).toFixed(2)} SOL`);
}
for (const drop of [0.2, 0.3, 0.5]) for (const H of [30, 100]) evalDip(`dip-from-peak -${drop * 100}%`, drop, 0, H, 1);
for (const drop of [0.3, 0.5]) evalDip(`dip-from-peak -${drop * 100}% trail`, drop, 0, 1000, 0.2);

// Scalp: buy on a fresh +X% tick, exit at +TP% or -SL% whichever first (trade-level).
function evalScalp(name: string, trig: number, tp: number, sl: number, maxH: number, stake = 0.1) {
  let n = 0, wins = 0, sum = 0;
  for (const c of list) {
    let i0 = -1;
    for (let i = 1; i < c.trades.length; i++) {
      if (c.trades[i]!.price / c.trades[i - 1]!.price - 1 >= trig) { i0 = i; break; }
    }
    if (i0 < 0) continue;
    const fillSlot = c.trades[i0]!.slot + 2;
    const fillPrice = statePrice(c, fillSlot);
    let r: number | null = null;
    for (const t of c.trades) {
      if (t.slot <= fillSlot) continue;
      if (t.slot - fillSlot > maxH) { r = statePrice(c, t.slot + 2) / fillPrice - 1; break; }
      if (t.price >= fillPrice * (1 + tp)) { r = statePrice(c, t.slot + 2) / fillPrice - 1; break; }
      if (t.price <= fillPrice * (1 - sl)) { r = statePrice(c, t.slot + 2) / fillPrice - 1; break; }
    }
    if (r === null) r = c.trades[c.trades.length - 1]!.price / fillPrice - 1;
    r = r - 0.025 - (2 * 105000) / SOL / stake;
    n++; sum += r; if (r > 0) wins++;
  }
  console.log(`${name}: n=${n} win=${((wins / Math.max(1, n)) * 100).toFixed(0)}% mean=${(sum / Math.max(1, n) * 100).toFixed(1)}% agg=${(sum * stake).toFixed(2)} SOL`);
}
for (const [trig, tp, sl] of [[0.05, 0.08, 0.05], [0.1, 0.15, 0.07], [0.03, 0.05, 0.03], [0.1, 0.3, 0.1]] as const) evalScalp(`scalp trig+${trig * 100}% tp+${tp * 100}% sl-${sl * 100}%`, trig, tp, sl, 100);
