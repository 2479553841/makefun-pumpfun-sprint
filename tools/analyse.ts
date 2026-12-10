// Offline trigger search over the dev window: for each coin, build its trade tape
// (slot, price = vq/vt, real SOL reserve, side, size, user) and score candidate
// entry triggers by the forward price move net of the round-trip cost, with the
// fill taken 2 slots after the decision (the harness latency). This is a search
// tool only — anything it likes must still prove itself in tools/run.ts (the
// exact replay) and in grade-local.
//
//   node tools/analyse.ts

import { loadDataset } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SOL = 1e9;

interface Trade { slot: number; price: number; rq: number; buy: boolean; sol: number; user: string; }
interface Coin { mint: string; createSlot: number; creator: string; createPrice: number; trades: Trade[]; complete: boolean; completeSlot: number; }

const ds = loadDataset(KIT);
const coins = new Map<string, Coin>();
for (const e of ds.events) {
  if (e.event === 'CreateEvent') {
    coins.set(e.mint, { mint: e.mint, createSlot: e.slot, creator: e.creator, createPrice: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves), trades: [], complete: false, completeSlot: -1 });
  } else if (e.event === 'TradeEvent') {
    const c = coins.get(e.mint);
    if (!c) continue;
    c.trades.push({
      slot: e.slot,
      price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
      rq: Number(e.real_quote_reserves) / SOL,
      buy: e.is_buy,
      sol: Number(e.sol_amount) / SOL,
      user: e.user,
    });
  } else {
    const c = coins.get(e.mint);
    if (c) { c.complete = true; c.completeSlot = e.slot; }
  }
}
const list = [...coins.values()];
console.log(`coins ${list.length}  with>=1 trade ${list.filter((c) => c.trades.length > 0).length}  completed ${list.filter((c) => c.complete).length}`);
console.log(`trades total ${list.reduce((n, c) => n + c.trades.length, 0)}  window slots ${ds.batches[0]?.slot}..${ds.batches[ds.batches.length - 1]?.slot}`);

// --- How far does real SOL ever get? (survivor filter sizes) ---
for (const t of [0.1, 0.3, 0.5, 1, 2, 5, 10, 20, 50, 85]) {
  const n = list.filter((c) => c.trades.some((tr) => tr.rq >= t)).length;
  console.log(`max rq >= ${t} SOL: ${n} coins`);
}
const completed = list.filter((c) => c.complete);
console.log(`completed coins: max rq median ${median(completed.map((c) => Math.max(...c.trades.map((t) => t.rq), 0))).toFixed(1)} SOL, min ${Math.min(...completed.map((c) => Math.max(...c.trades.map((t) => t.rq), 0))).toFixed(1)}`);
console.log(`completed coins: trades median ${median(completed.map((c) => c.trades.length)).toFixed(0)}, lifetime slots median ${median(completed.map((c) => c.completeSlot - c.createSlot)).toFixed(0)}`);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor(s.length / 2)]!;
}

// Price state at a slot: the last trade at slot <= s (the engine fills at the
// curve state as of the fill slot, i.e. the latest reserves then known), else the
// create price. NOTE: this is the correct timing — using the NEXT trade at/after
// s would mis-time entries on sparse coins by hundreds of slots.
function priceAt(c: Coin, slot: number): number | null {
  const tr = c.trades;
  let lo = 0, hi = tr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (tr[m]!.slot <= slot) lo = m + 1; else hi = m; }
  if (lo > 0) return tr[lo - 1]!.price;
  return c.createPrice;
}

// Evaluate one trigger: decide(i) returns true at the first trade index where we
// would decide to buy. Fill price = price at decision slot + 2. Exit at horizon H
// slots after the fill slot (or last price). Net return per trade after 2.5% fees
// (1.25% each way) and 2 tx fees on a stake of `stake` SOL.
function evalTrigger(
  name: string,
  decide: (c: Coin, i: number) => boolean,
  horizons: number[],
  stake = 0.1,
) {
  const txCost = (2 * 105000) / SOL / stake; // 2 tx fees as a fraction of stake
  for (const h of horizons) {
    let n = 0, wins = 0, sum = 0, sumPos = 0;
    const rets: number[] = [];
    for (const c of list) {
      for (let i = 0; i < c.trades.length; i++) {
        if (!decide(c, i)) continue;
        const decSlot = c.trades[i]!.slot;
        const fill = priceAt(c, decSlot + 2);
        const exit = priceAt(c, decSlot + 2 + h);
        if (fill === null || exit === null || fill <= 0) break;
        const r = exit / fill - 1 - 0.025 - txCost;
        rets.push(r);
        n++; sum += r; if (r > 0) { wins++; sumPos += r; }
        break; // one entry per coin
      }
    }
    if (n === 0) { console.log(`${name} H=${h}: no entries`); continue; }
    rets.sort((a, b) => a - b);
    console.log(
      `${name} H=${h}: n=${n} win=${((wins / n) * 100).toFixed(0)}% mean=${(sum / n * 100).toFixed(1)}% med=${(rets[Math.floor(n / 2)]! * 100).toFixed(1)}% ` +
      `aggPnL(${(sum * stake).toFixed(2)} SOL on ${stake} SOL/trade) top-decile-mean=${(rets.slice(Math.floor(n * 0.9)).reduce((a, b) => a + b, 0) / Math.max(1, n - Math.floor(n * 0.9)) * 100).toFixed(0)}%`,
    );
  }
}

// A: real-SOL crossing entries.
for (const t of [0.5, 1, 2, 5, 10, 20]) {
  evalTrigger(`rq-cross ${t}`, (c, i) => c.trades[i]!.rq >= t, [10, 30, 100, 300]);
}
// B: momentum — price up X% over the last W slots at decision time.
for (const [w, x] of [[5, 0.1], [10, 0.2], [30, 0.3], [10, 0.5]] as const) {
  evalTrigger(`mom +${x * 100}%/${w}slots`, (c, i) => {
    const now = c.trades[i]!;
    const then = priceAt(c, now.slot - w);
    return then !== null && then > 0 && now.price / then - 1 >= x;
  }, [10, 30, 100]);
}
// C: buyer-count burst — K distinct non-creator buyers within the first W slots.
for (const [w, k] of [[10, 5], [30, 10], [60, 15]] as const) {
  evalTrigger(`burst ${k} buyers/${w}slots`, (c, i) => {
    const now = c.trades[i]!;
    if (now.slot - c.createSlot > w) return false;
    const buyers = new Set<string>();
    for (const t of c.trades) {
      if (t.slot > now.slot) break;
      if (t.buy && t.user !== c.creator) buyers.add(t.user);
    }
    return buyers.size >= k;
  }, [10, 30, 100]);
}
// D: big single buy (whale) — one buy >= X SOL after age A.
for (const [x, a] of [[1, 0], [2, 0], [0.5, 30]] as const) {
  evalTrigger(`whale buy>=${x} age>=${a}`, (c, i) => c.trades[i]!.buy && c.trades[i]!.sol >= x && c.trades[i]!.slot - c.createSlot >= a, [10, 30, 100]);
}
// E: dip after launch — price down X% from create price, then buy (reversion).
for (const x of [0.2, 0.4]) {
  evalTrigger(`dip -${x * 100}% from create`, (c, i) => {
    const p0 = c.trades[0]?.price ?? 0;
    return p0 > 0 && c.trades[i]!.price / p0 - 1 <= -x;
  }, [30, 100, 300]);
}
