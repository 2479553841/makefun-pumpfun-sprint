// Sanity check for tools/sim.ts: run the KIT's own pilot sniper (read straight
// from the kit, not copied into the repo) through the local replay and compare
// with the pilot's reported dev result (-0.489 SOL). If this matches, the local
// replay is faithful and strategy results from tools/run.ts can be trusted
// before spending a grade-local run.
//
//   node tools/validate.ts

import { createStrategy, DEFAULT_PARAMS } from '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit/baselines/pilot/sniper/strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const ds = loadDataset(KIT);
const hello = makeHello(phaseSeed('u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81', 'dev', ds.sha256));
const r = simulate(ds, hello, createStrategy(DEFAULT_PARAMS));
console.log(
  `kit sniper via local sim: net ${(Number(r.netPnl) / 1e9).toFixed(3)} SOL (pilot reported -0.489)  fills ${r.fills} (pilot 848)  coins ${r.mints} (pilot 354)  dd ${r.maxDrawdown.toFixed(3)} (pilot 0.053)`,
);
