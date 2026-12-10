// In-process parameter sweep for strategy.ts over the dev window (dataset
// loaded once, so each combo costs one replay, ~4 s). Prints combos ranked by
// net PnL with the best coin's share, so a setting that is one coin's luck
// cannot hide. Usage:
//   node tools/sweep.ts '{"dipBps":[1500,2000,2500],"minRqLamports":[2000000000,5000000000]}' [--base '{"maxHoldSlots":60}']
//
//   Only combos with >=20 distinct mints can pass the guardrail; those are
//   marked with a *.

import { createStrategy, DEFAULT_PARAMS, type Params } from '../strategy.ts';
import { loadDataset, makeHello, phaseSeed, simulate } from './sim.ts';

const KIT =
  '/home/hatch/workspace/makefun/kits/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81-kit';
const SLUG = 'u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e919cc81';

const grid: Record<string, unknown[]> = JSON.parse(process.argv[2] ?? '{}');
const base: Params = { ...DEFAULT_PARAMS, ...JSON.parse(process.argv[3]?.startsWith('{') ? process.argv[3] : '{}') };
const ds = loadDataset(KIT);
const hello = makeHello(phaseSeed(SLUG, 'dev', ds.sha256));

let combos: Record<string, unknown>[] = [{}];
for (const [k, vs] of Object.entries(grid)) combos = combos.flatMap((c) => vs.map((v) => ({ ...c, [k]: v })));

const rows: { net: number; label: string; fills: number; mints: number; dd: number; best: number; bestShare: number }[] = [];
for (const c of combos) {
  const p = { ...base, ...c } as Params;
  const r = simulate(ds, hello, createStrategy(p));
  let best = 0n;
  for (const v of r.perMint.values()) if (v > best) best = v;
  const net = Number(r.netPnl) / 1e9;
  rows.push({
    net,
    label: JSON.stringify(c),
    fills: r.fills,
    mints: r.mints,
    dd: r.maxDrawdown,
    best: Number(best) / 1e9,
    bestShare: net !== 0 ? Number(best) / Number(r.netPnl) : 0,
  });
}
rows.sort((a, b) => b.net - a.net);
for (const r of rows.slice(0, 20)) {
  console.log(
    `${r.net.toFixed(4).padStart(8)}${r.mints >= 20 ? '*' : ' '} best ${r.best.toFixed(3)} (${r.net > 0 ? (r.bestShare * 100).toFixed(0) + '% of net' : 'n/a'})  fills ${String(r.fills).padStart(4)} mints ${String(r.mints).padStart(3)} dd ${r.dd.toFixed(3)}  ${r.label}`,
  );
}
console.log(`${combos.length} combos (* = >=20 mints, guardrail-eligible)`);
