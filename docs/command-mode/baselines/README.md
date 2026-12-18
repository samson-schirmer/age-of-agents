# Evaluation baselines

Recorded on this Mac mini (Apple M4, 16 GB unified memory), macOS 27.2.1, Node 22.22.3, Google Chrome 159,
1440×900 at device scale factor 1 with the seeded simulator (`--seed 7 --scenario standard`).

- `benchmark-baseline.json` — 20 / 100 / 500-agent benchmark recorded with
  `node eval/benchmark.mjs --save-baseline`. It stores FPS, frame time, memory, event lag, throughput,
  backlog, CPU/GPU and machine/method metadata. Tolerances and the comparison logic live in
  `eval/perf-gates.json` and `eval/perf-gate.mjs`.
- `screenshots/demo-{fantasy,scifi}.png` and `demo-{fantasy,scifi}-selected.png` — Playwright visual
  regression baselines captured with `npm run test:e2e` against a paused visual scenario
  (`--scenario visual --pause-at 4000`) in frozen render mode (`?eval=frozen`). The selected variants
  include the side panel for a clicked unit. They show the `SIMULATED · visual · 5 agents · seed 7` label
  in both themes.

Commands:

```bash
npm test              # unit, property, contract and regression-gate tests
npm run test:e2e      # builds, runs Playwright E2E and compares visual baselines
npm run bench         # runs the benchmark and writes eval/results/benchmark-latest.json
node eval/benchmark.mjs --save-baseline  # intentionally refresh benchmark-baseline.json
npm run bench:gate    # reruns the benchmark against the recorded baseline without rebuilding
npx playwright test --update-snapshots   # regenerate visual baselines only after an intended UI change
```

The benchmark gate is relative to the recorded headless baseline; absolute targets (60 FPS / p95 16.7 ms
at 20 agents, 150 ms event-lag p95) are printed as TARGET met/MISSED. On the recorded baseline the 20-agent
FPS and 500-agent lag targets are missed and disclosed in `docs/command-mode/EVALUATION.md`.
