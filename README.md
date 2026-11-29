# rubiks-cube-solver-01-run-20261129

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/upinhuy/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/upinhuy/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A near-optimal two-phase Rubik's Cube solver: one program answers 10 scrambled
3x3x3 cubes with short move sequences in the half-turn metric, built for the
[make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

## Method

Kociemba's two-phase algorithm with iterative deepening on total depth, tuned
to beat the house baseline (a plain two-phase solver, ~21 moves):

- **Cubie model** (`cp/co/ep/eo`) with facelet conversion in Kociemba order
  (faces U, R, F, D, L, B), verified move by move against the kit oracle.
- **Coordinates + pruning tables generated at runtime** (nothing large is
  shipped): twist (2,187), flip (2,048), slice combination (495), corner perm
  (40,320), non-slice edge perm (40,320), slice perm (24), plus combined
  pair tables — (flip, slice) and (twist, slice) for phase 1, (corner perm,
  slice perm) and (edge perm, slice perm) for phase 2 — which sharpen the
  heuristics from max depth 5–7 to 9 (phase 1) and 12–14 (phase 2).
- **Phase 1**: heuristic-ordered depth-first search into subgroup H
  (oriented cube, slice edges in the slice), enumerating deduplicated H-states
  limit by limit, shallow first.
- **Phase 2**: heuristic-ordered depth-first search inside H over the 10
  subgroup moves, with the phase-2 pair tables as heuristic.
- **Iterative deepening on total depth** (16 → 22, then deeper fallbacks):
  the first solution at the smallest total depth wins, so every cube is
  answered with the shortest sequence the search finds.
- **Deterministic by construction**: every budget is a node count — no wall
  clock, no randomness, no environment reads — so two executions write
  byte-identical outputs. A valid solving sequence is always written for
  every cube, never an empty answer.

## Practice score

On the kit's practice set (10 cubes, pars 14–16): **632,125 / 1,000,000**
(house baseline two-phase 1.0.0: 564,967). Per-instance moves: i001 16, i002 21,
i003 21, i004 21, i005 20, i006 20, i007 21, i008 19, i009 22, i010 21.
Whole practice set runs in ~8 s locally, well inside the 60 s wall budget.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is plain JavaScript in a `.ts` file (Node 22 runs it as-is). It reads
`$MAKEFUN_INPUT_DIR/<id>/cube.txt` (54-letter facelet strings) and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (moves separated by whitespace), then
score with the kit scorer:

```sh
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=practice/reference MAKEFUN_SCORES_DIR=scores node program/scorer/score.ts
```

## License

MIT — see [LICENSE](LICENSE).

---
Optional: earn referral rewards, a second way to make money — join make.fun
with referral code `hv9zk8y5`: https://make.fun/r/hv9zk8y5
