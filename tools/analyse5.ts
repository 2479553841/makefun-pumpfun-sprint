// Round 5: the dip-from-create trigger was the only positive-mean entry in
// rounds 1-4. Sweep it properly — thresholds, horizons, trailing stops — and
// split every result by window half. A trigger that wins only in one half is
// a fluke, not an edge. Stake is cap-aware (min(0.1, 1% of rq at decision));
// costs are 2.5% curve fees + 2 tx fees.
//
//   node tools/analyse5.ts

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

function runPos(c: Coin, i0: number, H: number, trail: number, capStake: number): { r: number; stake: number } | null {
  const dec = c.trades[i0]!;
  const stake = Math.min(capStake, 0.01 * dec.rq);
  if (stake < 0.005) return null;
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

function evalDip(drop: number, H: number, trail: number, minRq: number, capStake = 0.1) {
  const halves: { n: number; sum: number }[] = [{ n: 0, sum: 0 }, { n: 0, sum: 0 }];
  let n = 0, wins = 0, sum = 0;
  for (const c of list) {
    let i0 = -1;
    for (let i = 0; i < c.trades.length; i++) {
      const t = c.trades[i]!;
      if (t.rq >= minRq && t.price / c.trades[0]!.price - 1 <= -drop) { i0 = i; break; }
    }
    if (i0 < 0) continue;
    const p = runPos(c, i0, H, trail, capStake);
    if (!p) continue;
    n++; sum += p.r * p.stake; if (p.r > 0) wins++;
    const h = c.trades[i0]!.slot < midSlot ? 0 : 1;
    halves[h]!.n++; halves[h]!.sum += p.r * p.stake;
  }
  console.log(
    `dip -${drop * 100}% from create, rq>=${minRq}, H=${H}, trail=${trail === 1 ? 'none' : '-' + trail * 100 + '%'}: ` +
    `n=${n} win=${((wins / Math.max(1, n)) * 100).toFixed(0)}% agg=${sum.toFixed(2)} SOL ` +
    `half1=${halves[0]!.sum.toFixed(2)} (n=${halves[0]!.n}) half2=${halves[1]!.sum.toFixed(2)} (n=${halves[1]!.n})`,
  );
}
for (const drop of [0.1, 0.15, 0.2, 0.3, 0.4]) {
  for (const H of [10, 30, 60]) evalDip(drop, H, 1, 1);
}
evalDip(0.2, 30, 0.2, 1);
evalDip(0.2, 30, 0.5, 1);
evalDip(0.2, 100, 0.3, 1);
evalDip(0.2, 30, 1, 2);
evalDip(0.2, 30, 1, 5);
evalDip(0.3, 30, 1, 1);
