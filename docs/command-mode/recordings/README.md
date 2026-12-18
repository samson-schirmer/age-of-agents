# Playable demo recording

30-second Playwright capture of the playable demo on the seeded simulator
(`--demo --agents 5 --seed 7 --scenario standard --loop-ms 15000 --command-ms 4000 --fail-first-task`),
recorded at 1440×900 on the fantasy realm. It uses the demo simulator only: no real provider calls or
credentials are involved.

- `demo-30s.webm` — original Playwright VP9 capture (29.6 s, 1440×900).
- `demo-30s.mp4` — H.264 copy for playback (29.6 s, 1440×900).
- `demo-poster.png` — poster frame from the completed retry state.

The scripted session clicks a simulated unit, Shift-clicks a second unit, saves both as control group 1
with Ctrl+1, clears the selection with Escape, recalls the group with 1, assigns a simulated task and
cancels it while running, then assigns a second task that fails on attempt 1 and completes after Retry.
Every task state comes from simulator command events and carries the simulated-execution label.
