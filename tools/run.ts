// Offline backtest runner for strategy.ts against the kit dev window, using the
// local replay in tools/sim.ts (a port of the harness engine; the grader's own
// engine is what scores, so grade-local is the final word).
//
//   node tools/run.ts [params-json] [--trips] [--halves]
//
// Prints net PnL in SOL, fills, distinct mints, round trips, win rate, max
// drawdown, reject reasons, plus the same run with failed txs disabled and at
// 2x fees (robustness smoke test). --halves re-runs on each half of the window
// separately (fresh 10 SOL each) so a setting that only wins in one half shows
// up as a fluke instead of an edge.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate, type Dataset } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SLUG = 'u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81';

const overrides = process.argv[2] !== undefined && process.argv[2].startsWith('{') ? (JSON.parse(process.argv[2]) as Partial<Params>) : {};
const params: Params = { ...DEFAULT_PARAMS, ...overrides };
const ds = loadDataset(KIT);
const hello = makeHello(phaseSeed(SLUG, 'dev', ds.sha256));
const sol = (x: bigint) => (Number(x) / 1e9).toFixed(4);

function report(tag: string, r: ReturnType<typeof simulate>) {
  const wins = r.trips.filter((t) => t.pnl > 0n).length;
  let best = 0n;
  let bestMint = '';
  for (const [m, v] of r.perMint) if (v > best) { best = v; bestMint = m; }
  console.log(
    `${tag} net ${sol(r.netPnl)} SOL  fills ${r.fills}  coins ${r.mints}  trips ${r.trips.length}  wins ${wins}  dd ${r.maxDrawdown.toFixed(4)}  rejected ${r.rejected} ${JSON.stringify(r.rejectReasons)}  failed ${r.failed}  best-coin ${sol(best)} ${bestMint.slice(0, 8)}`,
  );
  return r;
}

const r = report('full   ', simulate(ds, hello, createStrategy(params)));
if (!process.argv.includes('--quick')) {
  report('no-fail', simulate(ds, hello, createStrategy(params), { failKey: null }));
  report('2x-fees', simulate(ds, hello, createStrategy(params), { feeMultiplier: 2n }));
}

if (process.argv.includes('--halves')) {
  // NOTE: half-slicing the batch list breaks the replay (coins created in
  // half 1 trade in half 2 with no CreateEvent in the slice), so halves are
  // checked in tools/analyse5.ts instead, which scores the same triggers
  // per half. This flag is kept as a stub that refuses rather than silently
  // reporting nonsense.
  console.error('--halves is disabled in run.ts: use tools/analyse5.ts for half-split robustness');
  process.exit(2);
}

if (process.argv.includes('--trips')) {
  for (const t of r.trips) console.log(t.mint.slice(0, 12), 'hold', t.close - t.open, 'slots  pnl', sol(t.pnl));
}
if (process.argv.includes('--permint')) {
  const rows = [...r.perMint.entries()].sort((a, b) => Number(b[1] - a[1]));
  for (const [m, v] of rows.slice(0, 15)) console.log(sol(v), m);
  console.log('--- worst');
  for (const [m, v] of rows.slice(-5)) console.log(sol(v), m);
}
