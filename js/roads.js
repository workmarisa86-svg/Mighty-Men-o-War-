// War: dirt roads between the headquarters of a country, laid while the land
// is made. Each road starts just outside an HQ's door and finds its way to the
// next HQ around water and steep ground (a short wooden-decked crossing where
// there is no way round). Its height follows the land, smoothed into gentle
// slopes (at most about one block every two), and the ground beside it is
// cut and filled into sloping banks, so it never sits in a trench or on a
// wall. The road surface can't be dug or built on (TNT aside), and a blast
// on it leaves it whole; the ground under it can still be tunnelled.
// Supply trucks drive these roads (trucks.js).
import { SEA } from './config.js';

const HALF = 10;                         // a headquarters' half size (forts.js FORT_HALF)
const ROAD_R = 1.6;                      // half the road's width (3 blocks)
const BANK = 6.5;                        // the banks reach this far from the middle
function rot(side, lx, lz) {
  if (side === 's') return [lx, lz];
  if (side === 'n') return [-lx, -lz];
  if (side === 'e') return [lz, -lx];
  return [-lz, lx];
}

// a small binary heap for the path search
class Heap {
  constructor() { this.k = []; this.v = []; }
  push(key, val) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (v[p] <= val) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v, top = k[0], lk = k.pop(), lv = v.pop();
    if (k.length) {
      let i = 0; const n = k.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && v[c + 1] < v[c]) c++; if (v[c] >= lv) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
  get size() { return this.k.length; }
}

// where a road leaves an HQ: just outside its door
export function roadEnd(f) { const [ox, oz] = rot(f.side, 0, HALF + 3); return { x: f.cx + ox, z: f.cz + oz }; }

function findPath(W, D, tops, water, blocked, a, b, sea) {
  const N = W * D, cost = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
  const start = a.x + a.z * W, goal = b.x + b.z * W;
  const h = (k) => Math.hypot((k % W) - b.x, ((k / W) | 0) - b.z);
  const open = new Heap();
  cost[start] = 0; open.push(start, h(start));
  const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  const done = new Uint8Array(N);
  let steps = 0;
  while (open.size && steps++ < 2000000) {
    const k = open.pop();
    if (done[k]) continue;                 // (an older, longer way to a spot already settled)
    done[k] = 1;
    if (k === goal) break;
    const x = k % W, z = (k / W) | 0, c0 = cost[k];
    for (const [dx, dz, len] of dirs) {
      const nx = x + dx, nz = z + dz;
      if (nx < 3 || nz < 3 || nx >= W - 3 || nz >= D - 3) continue;
      const n = nx + nz * W;
      if (blocked[n] && n !== goal) continue;
      if (water[n] && sea(nx, nz)) continue;                       // never out to sea
      let c = len * (1 + 3 * Math.abs(tops[n] - tops[k]));       // steep ground costs more
      if (water[n]) c += 18 * len;                                // crossing water: only where there is no way round
      const nc = c0 + c;
      if (nc < cost[n]) { cost[n] = nc; from[n] = k; open.push(n, nc + h(n)); }
    }
  }
  if (from[goal] < 0) return null;
  const path = [];
  for (let k = goal; k >= 0; k = from[k]) { path.push({ x: (k % W) + 0.5, z: ((k / W) | 0) + 0.5 }); if (k === start) break; }
  return path.reverse();
}

// smooth a grid path into a curve, then sample it every metre
function smoothPath(p) {
  let pts = p.map((q) => ({ x: q.x, z: q.z }));
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.map((q, i) => {
      if (i < 2 || i > pts.length - 3) return q;
      let x = 0, z = 0;
      for (let j = -2; j <= 2; j++) { x += pts[i + j].x; z += pts[i + j].z; }
      return { x: x / 5, z: z / 5 };
    });
  }
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], d = Math.hypot(b.x - a.x, b.z - a.z);
    let s = 1 - carry;
    while (s <= d) { out.push({ x: a.x + (b.x - a.x) * s / d, z: a.z + (b.z - a.z) * s / d }); s += 1; }
    carry = d - (s - 1);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// Plan the roads and shape the height map (tops) for them. Returns the road
// mask, the road surface height per cell, and each road as a list of points
// { x, z, y } a metre apart (y: the smooth height trucks drive at).
export function planRoads(world, tops, water, forts, sea) {
  const W = world.W, D = world.D;
  const blocked = new Uint8Array(W * D);
  for (const f of forts) for (let dz = -HALF - 1; dz <= HALF + 1; dz++) for (let dx = -HALF - 1; dx <= HALF + 1; dx++) {
    const x = f.cx + dx, z = f.cz + dz;
    if (x >= 0 && z >= 0 && x < W && z < D) blocked[x + z * W] = 1;
  }
  // which HQs to join: the shortest roads that link them all (a spanning tree)
  const ends = forts.map(roadEnd), edges = [], inTree = [0];
  while (inTree.length < forts.length) {
    let best = null;
    for (const i of inTree) for (let j = 0; j < forts.length; j++) {
      if (inTree.includes(j)) continue;
      const d = Math.hypot(ends[i].x - ends[j].x, ends[i].z - ends[j].z);
      if (!best || d < best.d) best = { a: i, b: j, d };
    }
    inTree.push(best.b); edges.push(best);
  }
  const mask = new Uint8Array(W * D), roadY = new Int16Array(W * D), near = new Float32Array(W * D).fill(99), nearY = new Float32Array(W * D);
  const roads = [];
  for (const e of edges) {
    const raw = findPath(W, D, tops, water, blocked, ends[e.a], ends[e.b], sea);
    if (!raw || raw.length < 4) continue;
    const pts = smoothPath(raw);
    // the height along the road: the land's, smoothed, at most ~1 block per 2.2 m
    const at = (q) => { const k = Math.floor(q.x) + Math.floor(q.z) * W; return water[k] ? SEA : tops[k]; };
    let y = pts.map(at);
    for (let pass = 0; pass < 2; pass++) y = y.map((_, i) => { let s = 0, n = 0; for (let j = -6; j <= 6; j++) { const v = y[i + j]; if (v != null) { s += v; n++; } } return s / n; });
    y[0] = at(pts[0]); y[y.length - 1] = at(pts[pts.length - 1]);
    const MAXS = 0.45;
    for (let i = 1; i < y.length; i++) y[i] = Math.min(Math.max(y[i], y[i - 1] - MAXS), y[i - 1] + MAXS);
    for (let i = y.length - 2; i >= 0; i--) y[i] = Math.min(Math.max(y[i], y[i + 1] - MAXS), y[i + 1] + MAXS);
    pts.forEach((q, i) => { q.y = y[i]; });
    roads.push({ a: e.a, b: e.b, pts });
    // the road and its banks: nearest road point for every cell close by
    for (const q of pts) {
      const R = Math.ceil(BANK);
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const x = Math.floor(q.x) + dx, z = Math.floor(q.z) + dz;
        if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1) continue;
        const k = x + z * W, d = Math.hypot(x + 0.5 - q.x, z + 0.5 - q.z);
        if (d < near[k]) { near[k] = d; nearY[k] = q.y; }
      }
    }
  }
  // shape the land: the road at its height, the banks sloping to meet the ground around
  for (let k = 0; k < W * D; k++) {
    const d = near[k];
    if (d > BANK || blocked[k]) continue;
    const ry = Math.round(nearY[k]);
    if (d <= ROAD_R) { mask[k] = 1; roadY[k] = ry; if (!water[k]) tops[k] = ry; continue; }
    if (water[k]) continue;
    const slack = Math.max(1, Math.round(d - ROAD_R));            // one block per block out from the edge
    tops[k] = Math.min(Math.max(tops[k], ry - slack), ry + slack);
  }
  return { mask, roadY, near, roads };
}
