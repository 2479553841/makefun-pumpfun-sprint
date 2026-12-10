// Young-dip strategy for agent-fun/replay/v2 (pump.fun bonding curves).
//
// Thesis (from the dev-window tape, tools/analyse*.ts): after the launch pop
// the typical coin bleeds slowly and every momentum / crossing / holding rule
// loses to the 2.5% round-trip fees plus the 2-slot fill latency — the pop
// itself is untradeable (the 1%-of-reserve size cap is ~0 at creation). The
// one entry with a positive mean is the young dip: a coin whose price falls
// 15% below its first-trade price within 30 slots of creation, while still
// holding >= 5 SOL of real reserve (i.e. a whale sell shook it, it did not
// bleed out). Young dips rebound in BOTH halves of the dev window; dips
// older than 30 slots lose in both halves, so the age filter is part of the
// rule, not a fitted decoration. No take-profit cap (the rebound winners run
// +50% to +365%); exits are at maxHold (30 slots) only. Losers mostly sit
// flat and cost the fee floor; the rare rebound pays for them.
//
// A pure function of the batches it is fed: no clock, no randomness, no I/O.
// Deterministic, so two runs produce byte-identical action logs.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry mode: 'cross' buys when real SOL first reaches minRqLamports;
   * 'dip' buys when the price first falls dipBps below its first-trade price
   * while real SOL is at least minRqLamports (mean-reversion entry). */
  entryMode: 'cross' | 'dip';
  /** Dip entry only: price must fall this far (bps) below the first-trade price. */
  dipBps: number;
  /** Dip entry only: the dip must happen within this many slots of creation
   * (young dips rebound; old ones do not — both window halves agree). */
  dipMaxAgeSlots: number;
  /** Real SOL reserve (lamports) a coin must have reached before a first buy. */
  minRqLamports: number;
  /** Target stake per coin in total (each reply is still capped at 1% of real SOL). */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Extra tranches after the first, each while the coin keeps rising. */
  maxAdds: number;
  /** An add needs the price at least this far (bps) above the previous buy's decision price. */
  addStepBps: number;
  /** An add waits this many slots after the previous buy was decided. */
  addDelaySlots: number;
  /** Lamports per add (each still capped at 1% of real SOL). */
  addLamports: number;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Trailing stop: exit on a fall of this much (bps) from the position's best value. */
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHoldSlots: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
}

export const DEFAULT_PARAMS: Params = {
  entryMode: 'dip',
  dipBps: 1_500,
  dipMaxAgeSlots: 60,
  minRqLamports: 2_000_000_000,
  stakeLamports: 100_000_000,
  minBuyLamports: 10_000_000,
  maxAdds: 1,
  addStepBps: 1_000,
  addDelaySlots: 5,
  addLamports: 100_000_000,
  buySlippageBps: 10_000,
  trailBps: 2_000,
  maxHoldSlots: 30,
  exitOnDevSell: false,
  staleSlots: 100_000,
};

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  devSold: boolean;
  lastTradeSlot: number;
  /** Price (vq/vt as a pair) of the first trade seen. */
  firstVq: bigint;
  firstVt: bigint;
  buysSent: number;
  spentSent: bigint;
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  lastBuySlot: number;
  done: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
}

const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS) {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);

  function hasPending(state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === side) return true;
    return false;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          coins.set(e.mint, {
            mint: e.mint, createSlot: e.slot, creator: e.creator, devSold: false,
            lastTradeSlot: e.slot, firstVq: 0n, firstVt: 1n, buysSent: 0, spentSent: 0n,
            lastBuyVq: 0n, lastBuyVt: 1n, lastBuySlot: 0, done: false,
          });
        } else if (e.event === 'TradeEvent') {
          const c = coins.get(e.mint);
          if (c === undefined) continue;
          c.lastTradeSlot = e.slot;
          if (c.firstVq === 0n) {
            c.firstVq = BigInt(e.virtual_quote_reserves);
            c.firstVt = BigInt(e.virtual_token_reserves);
          }
          if (!e.is_buy && e.user === c.creator) c.devSold = true;
        } else {
          const c = coins.get(e.mint);
          if (c !== undefined) c.done = true;
        }
      }

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) { held.delete(f.mint); selling.delete(f.mint); continue; }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n });
        }
      }
      for (const mint of [...selling]) if (!hasPending(state, mint, 'sell')) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPending(state, mint, 'buy')) held.delete(mint);
      }

      // Exits first: trailing stop from best value, max hold, creator sell, stale.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, best: 0n };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (basis > 0n && h.best > 0n && value * BPS <= h.best * (BPS - BigInt(P.trailBps))) exit = true;
        if (state.slot - h.openedSlot >= P.maxHoldSlots) exit = true;
        if (c !== undefined) {
          if (P.exitOnDevSell && c.devSold) exit = true;
          if (state.slot - c.lastTradeSlot >= P.staleSlots) exit = true;
        }
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Entries and pyramid adds.
      let free = state.freeCashLamports();
      let open = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done) continue;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (c.devSold && P.entryMode === 'cross') { if (c.buysSent === 0) c.done = true; continue; }
        const isAdd = c.buysSent > 0;
        if (isAdd) {
          if (c.buysSent > P.maxAdds) continue;
          if (!state.positions.has(c.mint) || selling.has(c.mint) || hasPending(state, c.mint, 'buy')) continue;
          if (state.slot - c.lastBuySlot < P.addDelaySlots) continue;
          const vq = curve.virtual_quote_reserves;
          const vt = curve.virtual_token_reserves;
          // Price must be at least addStepBps above the last buy's decision price.
          if (vq * c.lastBuyVt * BPS < c.lastBuyVq * vt * BigInt(10_000 + P.addStepBps)) continue;
          const maxAdd = state.maxBuyLamports(c.mint);
          const want = BigInt(P.addLamports);
          const amount = want < maxAdd ? want : maxAdd;
          if (amount < minBuy || free < amount + tx) continue;
          orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
          free -= amount + tx;
          c.buysSent += 1;
          c.spentSent += amount;
          c.lastBuyVq = vq;
          c.lastBuyVt = vt;
          c.lastBuySlot = state.slot;
          continue;
        }
        if (open >= state.hello.caps.max_open_positions) continue;
        if (curve.real_quote_reserves < BigInt(P.minRqLamports)) continue;
        if (P.entryMode === 'dip') {
          if (c.firstVq === 0n) continue;
          if (state.slot - c.createSlot > P.dipMaxAgeSlots) continue;
          // Price now at least dipBps below the first-trade price:
          // vq/vt <= (firstVq/firstVt) * (1 - dipBps/10000).
          const vq = curve.virtual_quote_reserves;
          const vt = curve.virtual_token_reserves;
          if (vq * c.firstVt * BPS > c.firstVq * vt * (BPS - BigInt(P.dipBps))) continue;
        }
        const maxBuy = state.maxBuyLamports(c.mint);
        const room = stake - c.spentSent;
        const amount = room < maxBuy ? room : maxBuy;
        if (amount < minBuy || free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        c.buysSent += 1;
        c.spentSent += amount;
        c.lastBuyVq = curve.virtual_quote_reserves;
        c.lastBuyVt = curve.virtual_token_reserves;
        c.lastBuySlot = state.slot;
        open += 1;
      }
      return orders;
    },
  };
}
