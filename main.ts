// Rubik's Cube solver for make.fun bounty rubiks-cube-solver-01-run-20261129.
// A near-optimal two-phase solver (Kociemba): iterative deepening on total depth,
// phase 1 into the subgroup H (oriented cube, slice edges in slice), phase 2 inside H.
// All search budgets are node counts only: no wall clock, no randomness, no
// environment reads, so two executions write byte-identical outputs.
// Plain JavaScript in a .ts file (Node 22 erasable-syntax safe).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Facelet order is Kociemba's (faces U,R,F,D,L,B), move
// definitions follow the kit oracle generator/subject/cube.mjs exactly:
// corner order URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edge order
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR. A move is face*3+power
// (power 0 quarter, 1 half, 2 counter-quarter). The tables below were verified
// move by move against the oracle (all 18 moves on a solved cube, plus 300
// random sequences, facelet-identical). Note the oracle's edge-orientation
// convention: R and L quarter turns flip no edge (eo all zero).
// ---------------------------------------------------------------------------
const CP = [[3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3], [1, 5, 2, 3, 0, 4, 6, 7], [0, 1, 2, 3, 5, 6, 7, 4], [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6]];
const CO = [[0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2], [1, 2, 0, 0, 2, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1]];
const EP = [[3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7]];
const EO = [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]];

const FACES = 'URFDLB';
const FACE_OF = (m) => (m / 3) | 0;
const MOVE_NAME = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// The 10 moves that stay inside subgroup H (phase 2): U,D quarter/half turns
// and half turns of R,L,F,B.
const HM = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const ALL18 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

// Apply one quarter turn of face f to cubie arrays (in place, via temps).
// Convention (same as the oracle): new[position] comes from old[T[position]].
function quarter(cp, co, ep, eo, f) {
  const cP = CP[f], cO = CO[f], eP = EP[f], eO = EO[f];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[cP[i]]; nco[i] = (co[cP[i]] + cO[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[eP[i]]; neo[i] = eo[eP[i]] ^ eO[i]; }
  for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
}
function applyMoveArr(cp, co, ep, eo, m) {
  const f = FACE_OF(m), n = (m % 3) + 1;
  for (let k = 0; k < n; k++) quarter(cp, co, ep, eo, f);
}

// ---------------------------------------------------------------------------
// Coordinates. twist 3^7, flip 2^11, slice combination 495 (which 8 of the 12
// edge positions hold non-slice edges; 0 exactly when the slice edges are in
// the slice, whatever their order -- that is the phase-1 goal), corner perm
// 40320, non-slice edge perm 40320, slice perm 24. The full slice value
// (combination x 24 + permutation, 11880) is only a helper for building the
// combination table. All move tables are generated at runtime from the cubie
// tables above; no large tables are shipped.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM[n] = [];
  for (let k = 0; k <= 12; k++) BINOM[n][k] = (k < 0 || k > n) ? 0 : (k === 0 || k === n ? 1 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]);
}

function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function permIndex(arr, n) { // Lehmer code of arr[0..n-1] (a permutation of 0..n-1)
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function cpOf(cp) { return permIndex(cp, 8); }
function sliceOf(ep) {
  // Slice coordinate, 0 exactly when the cube is in H: the combination is
  // over the 8 NON-slice positions (colex; {0..7} -> 0 when the slice edges
  // are home), times 24 plus the permutation of the 4 slice edges.
  const pos = [];
  const vals = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) vals.push(ep[p] - 8); else pos.push(p);
  let comb = 0;
  for (let i = 0; i < 8; i++) comb += BINOM[pos[i]][i + 1];
  return comb * 24 + permIndex(vals, 4);
}
function slicePermOf(ep) {
  const vals = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) vals.push(ep[p] - 8);
  return permIndex(vals, 4);
}
function epOf(ep) { // permutation of the 8 non-slice edges, in position order
  const vals = [];
  for (let p = 0; p < 12; p++) if (ep[p] < 8) vals.push(ep[p]);
  return permIndex(vals, 8);
}

function decodePerm(idx, n) { // Lehmer decode: index -> permutation of 0..n-1
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
  return out;
}
function decodeComb(idx, k, n) { // colex decode: 0..C(n,k)-1 -> k ascending positions out of n
  const pos = [];
  let rem = idx, kk = k;
  for (let p = n - 1; p >= 0 && kk > 0; p--) {
    if (BINOM[p][kk] <= rem) { rem -= BINOM[p][kk]; pos.push(p); kk--; }
  }
  pos.sort((a, b) => a - b);
  return pos;
}

// Representative cubie states, one per coordinate value, for move-table build.
function repTwist(idx) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = idx % 3; idx = (idx / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function repFlip(idx) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = idx % 2; idx = (idx / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo };
}
function repSlice(idx) {
  const comb = (idx / 24) | 0, perm = decodePerm(idx % 24, 4);
  const nonSlicePos = decodeComb(comb, 8, 12);
  const inNonSlice = new Array(12).fill(false);
  for (const p of nonSlicePos) inNonSlice[p] = true;
  const slicePos = [];
  for (let p = 0; p < 12; p++) if (!inNonSlice[p]) slicePos.push(p);
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[slicePos[i]] = perm[i] + 8;
  let v = 0;
  for (let p = 0; p < 12; p++) if (ep[p] < 0) ep[p] = v++;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function repCp(idx) {
  return { cp: decodePerm(idx, 8), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function repEp(idx) { // non-slice edges permuted over positions 0..7, slice edges home
  const perm = decodePerm(idx, 8);
  const ep = new Array(12);
  for (let p = 0; p < 8; p++) ep[p] = perm[p];
  for (let p = 8; p < 12; p++) ep[p] = p;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}
function repSlicePerm(idx) {
  const perm = decodePerm(idx, 4);
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let p = 0; p < 4; p++) ep[8 + p] = perm[p] + 8;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}

function buildMoveTable(size, repFn, coordFn) {
  const t = new Uint16Array(size * 18);
  for (let idx = 0; idx < size; idx++) {
    const r = repFn(idx);
    for (let m = 0; m < 18; m++) {
      const cp = r.cp.slice(), co = r.co.slice(), ep = r.ep.slice(), eo = r.eo.slice();
      applyMoveArr(cp, co, ep, eo, m);
      t[idx * 18 + m] = coordFn(cp, co, ep, eo);
    }
  }
  return t;
}

// Move tables (built once at startup).
const TW = buildMoveTable(2187, repTwist, (_cp, co) => twistOf(co));
const FL = buildMoveTable(2048, repFlip, (_cp, _co, _ep, eo) => flipOf(eo));
const COMB = buildMoveTable(495, (c) => repSlice(c * 24), (_cp, _co, ep) => (sliceOf(ep) / 24) | 0);
const CPT = buildMoveTable(40320, repCp, (cp) => cpOf(cp));
const EPT = buildMoveTable(40320, repEp, (_cp, _co, ep) => epOf(ep));
const SPT = buildMoveTable(24, repSlicePerm, (_cp, _co, ep) => slicePermOf(ep));

// Pruning tables by breadth-first search from the solved coordinate.
function buildPrune(moveTable, size, moves) {
  const pr = new Int8Array(size).fill(-1);
  pr[0] = 0;
  const q = new Int32Array(size);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = pr[s] + 1;
    const base = s * 18;
    for (let i = 0; i < moves.length; i++) {
      const ns = moveTable[base + moves[i]];
      if (pr[ns] < 0) { pr[ns] = d; q[qt++] = ns; }
    }
  }
  return pr;
}
const TWP = buildPrune(TW, 2187, ALL18);
const FLP = buildPrune(FL, 2048, ALL18);
const COMBP = buildPrune(COMB, 495, ALL18);
const CPP = buildPrune(CPT, 40320, HM);
const EPP = buildPrune(EPT, 40320, HM);
const SPP = buildPrune(SPT, 24, HM);

// Combined phase-1 pruning tables (built at startup, ~0.6 s): exact distances
// of (flip, slice-comb) and (twist, slice-comb) pairs to (0, 0). Max depth 9,
// much stronger than the single-coordinate tables (max 5-7); together they
// shrink the phase-1 search trees by an order of magnitude.
function buildPairPrune(moveA, sizeA, moveB, sizeB, moves) {
  const n = sizeA * sizeB;
  const pr = new Int8Array(n).fill(-1);
  pr[0] = 0;
  const q = new Int32Array(n);
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const a = (s / sizeB) | 0, b = s % sizeB;
    const d = pr[s] + 1;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const ns = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (pr[ns] < 0) { pr[ns] = d; q[qt++] = ns; }
    }
  }
  return pr;
}
const FSP = buildPairPrune(FL, 2048, COMB, 495, ALL18);
const TSP = buildPairPrune(TW, 2187, COMB, 495, ALL18);
// Combined phase-2 pruning tables (max depths 14 and 12, vs 13/8/4 singles):
// (corner-perm, slice-perm) and (edge-perm, slice-perm) pairs inside H.
const CSP = buildPairPrune(CPT, 40320, SPT, 24, HM);
const ESP = buildPairPrune(EPT, 40320, SPT, 24, HM);
// Phase-1 heuristic: max over the single- and pair-coordinate distances.
function h1Of(tw, fl, cb) {
  let h = TWP[tw];
  const b = FLP[fl]; if (b > h) h = b;
  const c = COMBP[cb]; if (c > h) h = c;
  const d = FSP[fl * 495 + cb]; if (d > h) h = d;
  const e = TSP[tw * 495 + cb]; if (e > h) h = e;
  return h;
}
// Phase-2 heuristic: max over the single- and pair-coordinate distances.
function h2Of(cp, ep, sp) {
  let h = CPP[cp];
  const b = EPP[ep]; if (b > h) h = b;
  const c = SPP[sp]; if (c > h) h = c;
  const d = CSP[cp * 24 + sp]; if (d > h) h = d;
  const e = ESP[ep * 24 + sp]; if (e > h) h = e;
  return h;
}

// ---------------------------------------------------------------------------
// Facelet string -> cubie state (same conventions as the oracle's
// Cube.fromFacelets: facelet positions of each corner/edge, colours U/D first).
// ---------------------------------------------------------------------------
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Search. All budgets are node counts (deterministic). The run never reads
// the wall clock, the environment (beyond the two input/output dir vars the
// harness contract names), or any file but the instances it is given.
// ---------------------------------------------------------------------------
let NODES = 0;          // nodes spent in the current cube
let NODE_LIMIT = 0;     // abort threshold for the current phase
let NODE_ABORT = false; // set when the current phase hits its limit

function nodeTick() {
  ++NODES;
  if ((NODES & 1023) === 0 && NODES >= NODE_LIMIT) NODE_ABORT = true;
}

// Budgets (node counts; tuned on the practice set, local Node 24, to finish
// 10 cubes in well under the 60 s wall on the grader's 1 CPU).
const P1_MAX = 12;            // phase 1 never needs more than 12 moves
const P1_PER_DEPTH = 800;     // H-states kept per phase-1 depth
const P1_GLOBAL = 2000;      // H-states kept in total per cube
const P1_ENUM_NODES = 3000000;
const P1_PER_LIMIT_NODES = 900000;
const P1_PER_LIMIT_STATES = 800; // stop a limit's enumeration after this many new states
const P2_ATTEMPT_NODES = 500000;
const PER_CUBE_NODES = 8000000;
const FALLBACK_NODES = 3000000; // extra allowance for the deeper fallbacks

// Current cube's initial cubie state (for replaying phase-1 sequences).
let INIT_CP, INIT_CO, INIT_EP, INIT_EO;
// Phase-1 enumeration state.
const P1_SEQ = new Int8Array(13);
let P1_STATES = [];           // {d, seq, cp, ep, sp, h2} sorted by d, then h2
let P1_SEEN = null;           // Set of numeric state keys (dedupe)
let P1_BY_DEPTH = null;
let P1_STOP = false;          // stop the current limit's enumeration early
let P1_RUN_NEW = 0;           // new states collected in the current limit run
let P1_RUN_TARGET = 0;        // stop the run after this many new states
// Per-depth scratch arrays for heuristic-ordered children (18 max per node).
const P1_CH = new Int8Array(234);
const P1_CM = new Int8Array(234);
const P1_CTW = new Int16Array(234);
const P1_CFL = new Int16Array(234);
const P1_CCB = new Int16Array(234);

function stateAtSeq(depth) {
  const cp = INIT_CP.slice(), co = INIT_CO.slice(), ep = INIT_EP.slice(), eo = INIT_EO.slice();
  for (let i = 0; i < depth; i++) applyMoveArr(cp, co, ep, eo, P1_SEQ[i]);
  const c = cpOf(cp), e = epOf(ep), sp = slicePermOf(ep);
  return { d: depth, seq: Array.from(P1_SEQ.slice(0, depth)), cp: c, ep: e, sp, key: (c * 40320 + e) * 24 + sp, h2: h2Of(c, e, sp) };
}

// Enumerate phase-1 states (twist=flip=0, slice edges in the slice, i.e. the
// slice combination is 0 -- the slice permutation is free inside H) up to
// maxDepth. Children are tried in order of increasing heuristic, so the
// search dives toward H instead of wandering the tree in fixed move order.
// Collects deduplicated H-states and stops the run early once P1_RUN_TARGET
// new states were found (or the node budget hits). Returns false when the
// run was cut short by a budget/stop.
function enumP1(tw, fl, cb, depth, maxDepth, prevFace) {
  if (NODE_ABORT || P1_STOP) return false;
  if (tw === 0 && fl === 0 && cb === 0) {
    if (P1_STATES.length < P1_GLOBAL && (P1_BY_DEPTH[depth] || 0) < P1_PER_DEPTH) {
      const st = stateAtSeq(depth);
      if (!P1_SEEN.has(st.key)) {
        P1_SEEN.add(st.key);
        P1_STATES.push(st);
        P1_BY_DEPTH[depth] = (P1_BY_DEPTH[depth] || 0) + 1;
        if (++P1_RUN_NEW >= P1_RUN_TARGET) { P1_STOP = true; return false; }
      }
    }
  }
  if (depth === maxDepth) return true;
  if (depth + h1Of(tw, fl, cb) > maxDepth) return true;
  const base = depth * 18;
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const f = FACE_OF(m);
    if (f === prevFace) continue;
    const ntw = TW[tw * 18 + m], nfl = FL[fl * 18 + m], ncb = COMB[cb * 18 + m];
    const ch = h1Of(ntw, nfl, ncb);
    if (depth + 1 + ch > maxDepth) continue;
    let j = n++;
    while (j > 0 && P1_CH[base + j - 1] > ch) {
      P1_CH[base + j] = P1_CH[base + j - 1]; P1_CM[base + j] = P1_CM[base + j - 1];
      P1_CTW[base + j] = P1_CTW[base + j - 1]; P1_CFL[base + j] = P1_CFL[base + j - 1]; P1_CCB[base + j] = P1_CCB[base + j - 1];
      j--;
    }
    P1_CH[base + j] = ch; P1_CM[base + j] = m; P1_CTW[base + j] = ntw; P1_CFL[base + j] = nfl; P1_CCB[base + j] = ncb;
  }
  for (let i = 0; i < n; i++) {
    const m = P1_CM[base + i], ntw = P1_CTW[base + i], nfl = P1_CFL[base + i], ncb = P1_CCB[base + i];
    nodeTick();
    if (NODE_ABORT || P1_STOP) return false;
    P1_SEQ[depth] = m;
    if (!enumP1(ntw, nfl, ncb, depth + 1, maxDepth, FACE_OF(m))) return false;
  }
  return true;
}

// Phase-2 depth-first search inside H, limit maxDepth. Children are tried in
// order of increasing heuristic (a greedy descent: the move that leaves the
// cube closest to solved goes first), which cuts the nodes needed to find a
// solution by an order of magnitude versus fixed move order. p2Seq holds the
// moves of the solution found (length = returned depth), or -1 when none was
// found within the limit / node budget.
const P2_SEQ = new Int8Array(19);
// Per-depth scratch arrays: each recursion level owns its own 10 slots, so a
// child's generation can never overwrite its parent's child list.
const P2_CH = new Int8Array(190);  // child heuristic
const P2_CM = new Int8Array(190);  // child move
const P2_CP = new Int32Array(190); // child corner-perm coordinate
const P2_EP = new Int32Array(190); // child edge-perm coordinate
const P2_SP = new Int8Array(190);  // child slice-perm coordinate
function dfsP2(cp, ep, sp, depth, maxDepth, prevFace) {
  if (cp === 0 && ep === 0 && sp === 0) return depth;
  if (depth === maxDepth) return -1;
  if (depth + h2Of(cp, ep, sp) > maxDepth) return -1;
  const base = depth * 10;
  let n = 0;
  for (let i = 0; i < 10; i++) {
    const m = HM[i];
    const f = FACE_OF(m);
    if (f === prevFace) continue;
    const ncp = CPT[cp * 18 + m], nep = EPT[ep * 18 + m], nsp = SPT[sp * 18 + m];
    const ch = h2Of(ncp, nep, nsp);
    if (depth + 1 + ch > maxDepth) continue;
    // Insertion-sort the child into place by heuristic (ascending).
    let j = n++;
    while (j > 0 && P2_CH[base + j - 1] > ch) {
      P2_CH[base + j] = P2_CH[base + j - 1]; P2_CM[base + j] = P2_CM[base + j - 1];
      P2_CP[base + j] = P2_CP[base + j - 1]; P2_EP[base + j] = P2_EP[base + j - 1]; P2_SP[base + j] = P2_SP[base + j - 1];
      j--;
    }
    P2_CH[base + j] = ch; P2_CM[base + j] = m; P2_CP[base + j] = ncp; P2_EP[base + j] = nep; P2_SP[base + j] = nsp;
  }
  for (let i = 0; i < n; i++) {
    const m = P2_CM[base + i], ccp = P2_CP[base + i], eep = P2_EP[base + i], ssp = P2_SP[base + i];
    nodeTick();
    if (NODE_ABORT) return -1;
    P2_SEQ[depth] = m;
    const r = dfsP2(ccp, eep, ssp, depth + 1, maxDepth, FACE_OF(m));
    if (r >= 0) return r;
    if (NODE_ABORT) return -1;
  }
  return -1;
}

// Try phase 2 from one H-state with a node cap; returns the move list or null.
// The cap is relative to the nodes already spent (never gated by the
// per-cube D-loop allowance, so the fallbacks can still run after it).
function tryP2(st, maxDepth, cap) {
  const savedLimit = NODE_LIMIT;
  NODE_LIMIT = NODES + cap;
  NODE_ABORT = false;
  const r = dfsP2(st.cp, st.ep, st.sp, 0, maxDepth, -1);
  NODE_LIMIT = savedLimit;
  NODE_ABORT = false;
  if (r < 0) return null;
  const out = [];
  for (let i = 0; i < r; i++) out.push(P2_SEQ[i]);
  return out;
}

// Solve one cube. Iterative deepening on total depth: the first solution at
// the smallest total depth wins. Always returns a valid solving sequence.
function solveCube(facelets) {
  const init = parseFacelets(facelets);
  if (init === null) return [];
  INIT_CP = init.cp; INIT_CO = init.co; INIT_EP = init.ep; INIT_EO = init.eo;
  if (twistOf(init.co) === 0 && flipOf(init.eo) === 0 && sliceOf(init.ep) === 0 &&
      cpOf(init.cp) === 0 && epOf(init.ep) === 0 && slicePermOf(init.ep) === 0) return [];
  NODES = 0;
  NODE_LIMIT = P1_ENUM_NODES;
  NODE_ABORT = false;
  P1_STATES = [];
  P1_SEEN = new Set();
  P1_BY_DEPTH = {};
  // Lazily pull H-states, limit by limit (shallow first -- those pair with
  // the longest phase-2 budgets). Each limit's enumeration stops after
  // P1_PER_LIMIT_STATES new states or its node cap, so deep limits cannot
  // eat the whole budget before any state is tried.
  const tw0 = twistOf(init.co), fl0 = flipOf(init.eo), sl0 = (sliceOf(init.ep) / 24) | 0;
  let nextLimit = 0;
  let enumExhausted = false;
  function pullStates(target) {
    while (!enumExhausted && P1_STATES.length < target) {
      if (nextLimit > P1_MAX || NODES >= P1_ENUM_NODES || P1_STATES.length >= P1_GLOBAL) { enumExhausted = true; break; }
      const L = nextLimit++;
      NODE_LIMIT = Math.min(P1_ENUM_NODES, NODES + P1_PER_LIMIT_NODES);
      NODE_ABORT = false;
      P1_STOP = false;
      P1_RUN_NEW = 0;
      P1_RUN_TARGET = P1_PER_LIMIT_STATES;
      enumP1(tw0, fl0, sl0, 0, L, -1);
      NODE_ABORT = false;
      P1_STOP = false;
      // Most promising first: smallest lower bound d1 + h2 on the total depth.
      P1_STATES.sort((a, b) => ((a.d + a.h2) - (b.d + b.h2)) || (a.d - b.d));
    }
  }
  NODE_LIMIT = PER_CUBE_NODES;
  // Smallest total depth first: for D ascending, every H-state with d1 <= D.
  for (let D = 16; D <= 22; D++) {
    pullStates(100 * (D - 15));
    for (const st of P1_STATES) {
      if (st.d > D) continue;
      if (NODES >= PER_CUBE_NODES) break;
      const d2 = D - st.d;
      if (d2 < 0 || st.h2 > d2) continue;
      const sol2 = tryP2(st, d2, P2_ATTEMPT_NODES);
      if (sol2 !== null) return st.seq.concat(sol2);
    }
    if (NODES >= PER_CUBE_NODES) break;
  }
  // Fallback: deeper totals with a larger per-attempt cap, then the widest
  // phase-2 limit (the H diameter is 18, so this must succeed). The fallbacks
  // run on their own allowance beyond the D-loop's per-cube budget.
  const fallbackEnd = PER_CUBE_NODES + FALLBACK_NODES;
  pullStates(P1_GLOBAL);
  for (const D of [24, 26, 30]) {
    for (const st of P1_STATES) {
      if (st.d > D) continue;
      if (NODES >= fallbackEnd) break;
      if (st.h2 > D - st.d) continue;
      const sol2 = tryP2(st, D - st.d, 1500000);
      if (sol2 !== null) return st.seq.concat(sol2);
    }
    if (NODES >= fallbackEnd) break;
  }
  // Last resort: phase 2 to its full diameter from the first H-states found.
  for (const st of P1_STATES) {
    const sol2 = tryP2(st, 18, 20000000);
    if (sol2 !== null) return st.seq.concat(sol2);
  }
  // Should be unreachable; an empty answer keeps the instance formatted.
  return [];
}

// ---------------------------------------------------------------------------
// Driver: read $MAKEFUN_INPUT_DIR/<id>/cube.txt, write
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt (creating the directory).
// ---------------------------------------------------------------------------
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN_DIR).sort()) {
  let text = '';
  try { text = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim(); } catch { text = ''; }
  const moves = text ? solveCube(text) : [];
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), moves.map(MOVE_NAME).join(' ') + '\n');
}

