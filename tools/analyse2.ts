// Round 2: the payoff is skewed (44/1222 coins run >10x), so test holding for the
// runners instead of capping upside: buy at first rq >= R, hold with a trailing
// stop from the peak (or to a horizon), no take-profit cap. Fill = price 2 slots
// after the decision; exit fill likewise delayed 2 slots. Stake is notional here
// (cap effects are checked later in the exact sim); costs are 2.5% curve fees
// plus 2 tx fees on the stake.
//
//   node tools/analyse2.ts

import { loadDataset } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SOL = 1e9;

interface Trade { slot: number; price: number; rq: number; buy: boolean; sol: number; user: string; }
interface Coin { mint: string; createSlot: number; creator: string; createPrice: number; trades: Trade[]; complete: boolean; }

// State price at a slot: last trade at slot <= s, else the create price (the
// engine fills at the curve state as of the fill slot).
function statePrice(c: Coin, slot: number): number {
  const tr = c.trades;
  let lo = 0, hi = tr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m]!.slot <= slot) lo = m + 1; else hi = m; }
  return lo > 0 ? tr[lo - 1]!.price : c.createPrice;
}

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

// Simulate one position: enter at trade index i0 (decision), fill 2 slots later.
// Walk trades after the fill; track peak price; exit when price <= peak*(1-trail)
// or at horizon H (slots after fill). Exit fill price = price 2 slots after the
// exit decision trade. Returns net fraction of stake, or null if no fill.
function runPosition(c: Coin, i0: number, H: number, trail: number, stake: number): number | null {
  const decSlot = c.trades[i0]!.slot;
  const fillSlot = decSlot + 2;
  const fillPrice = statePrice(c, fillSlot);
  let peak = fillPrice;
  // Walk trades after the fill slot; the bot decides on a batch and the sell
  // fills 2 slots later at the then-current state price.
  for (let j = 0; j < c.trades.length; j++) {
    const t = c.trades[j]!;
    if (t.slot <= fillSlot) continue;
    if (t.price > peak) peak = t.price;
    const done = (trail < 1 && t.price <= peak * (1 - trail)) || t.slot - fillSlot >= H;
    if (done) {
      const exitPrice = statePrice(c, t.slot + 2);
      return exitPrice / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
    }
  }
  const last = c.trades[c.trades.length - 1]!.price;
  return last / fillPrice - 1 - 0.025 - (2 * 105000) / SOL / stake;
}

function evalHold(name: string, entry: (c: Coin) => number, H: number, trail: number, stake = 0.1) {
  let n = 0, wins = 0, sum = 0;
  const rets: number[] = [];
  for (const c of list) {
    const i0 = entry(c);
    if (i0 < 0) continue;
    const r = runPosition(c, i0, H, trail, stake);
    if (r === null) continue;
    n++; sum += r; if (r > 0) wins++;
    rets.push(r);
  }
  if (n === 0) { console.log(`${name} H=${H} trail=${trail}: no entries`); return; }
  rets.sort((a, b) => a - b);
  console.log(
    `${name} H=${H} trail=${trail === 1 ? 'none' : '-' + trail * 100 + '%'}: n=${n} win=${((wins / n) * 100).toFixed(0)}% ` +
    `mean=${(sum / n * 100).toFixed(1)}% med=${(rets[Math.floor(n / 2)]! * 100).toFixed(1)}% agg=${(sum * stake).toFixed(2)} SOL ` +
    `p90=${(rets[Math.floor(n * 0.9)]! * 100).toFixed(0)}% max=${(rets[n - 1]! * 100).toFixed(0)}%`,
  );
}

const atRq = (r: number) => (c: Coin) => c.trades.findIndex((t) => t.rq >= r);
for (const R of [1, 2, 5, 10]) {
  for (const H of [300, 1000, 3000]) {
    for (const trail of [0.3, 0.5, 0.7, 1]) {
      evalHold(`rq>=${R}`, atRq(R), H, trail);
    }
  }
}

// Split the rq>=2 hold-1000 trail-50% cohort by creator behaviour.
function cohortStats(label: string, pred: (c: Coin) => boolean) {
  let n = 0, sum = 0, wins = 0;
  for (const c of list) {
    if (!pred(c)) continue;
    const i0 = atRq(2)(c);
    if (i0 < 0) continue;
    const r = runPosition(c, i0, 1000, 0.5, 0.1);
    if (r === null) continue;
    n++; sum += r; if (r > 0) wins++;
  }
  console.log(`cohort ${label}: n=${n} win=${n ? ((wins / n) * 100).toFixed(0) : '-'}% mean=${n ? (sum / n * 100).toFixed(1) : '-'}% agg=${(sum * 0.1).toFixed(2)}`);
}
const devBuy = (c: Coin) => c.trades.filter((t) => t.slot === c.createSlot && t.user === c.creator && t.buy).reduce((s, t) => s + t.sol, 0);
const devSoldEarly = (c: Coin) => c.trades.some((t) => t.user === c.creator && !t.buy && t.slot - c.createSlot <= 30);
const earlyBuyers = (c: Coin) => new Set(c.trades.filter((t) => t.slot - c.createSlot <= 30 && t.buy && t.user !== c.creator).map((t) => t.user)).size;
cohortStats('devBuy>=1', (c) => devBuy(c) >= 1);
cohortStats('devBuy<0.1', (c) => devBuy(c) < 0.1);
cohortStats('devSold<=30', devSoldEarly);
cohortStats('devNeverSold', (c) => !c.trades.some((t) => t.user === c.creator && !t.buy));
cohortStats('earlyBuyers>=10', (c) => earlyBuyers(c) >= 10);
cohortStats('earlyBuyers<5', (c) => earlyBuyers(c) < 5);
cohortStats('completed', (c) => c.complete);
