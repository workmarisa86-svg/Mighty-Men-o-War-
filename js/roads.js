// War: dirt roads between the headquarters of a country, laid while the land
// is made. Each road starts just outside an HQ's door and finds its way to the
// next HQ around water and steep ground (a short wooden-decked crossing where
// there is no way round). Its height follows the land, smoothed into gentle
// slopes (at most about one block every two), and the ground beside it is
// cut and filled into sloping banks, so it never sits in a trench or on a
// wall. The road surface can't be dug or built on (TNT aside), and a blast
// on it leaves it whole; the ground under it can still be tunnelled.
// The road you see and walk on is a smooth surface laid over the blocks
// (no steps): the blocks under it are kept a little lower, and people,
// soldiers and trucks stand on the smooth surface (world.roadSurface).
// Supply trucks drive these roads (trucks.js).
import * as THREE from 'three';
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

// where a road meets an HQ: behind it, away from the door (trucks wait there, out of the way)
export function roadEnd(f) { const [ox, oz] = rot(f.side, 0, -(HALF + 3)); return { x: f.cx + ox, z: f.cz + oz }; }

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
  // roads keep off the HQs, and off the ground in front of their doors (the way in and out stays clear)
  const apron = new Uint8Array(W * D);
  for (const f of forts) {
    for (let dz = -HALF - 4; dz <= HALF + 4; dz++) for (let dx = -HALF - 4; dx <= HALF + 4; dx++) {
      const x = f.cx + dx, z = f.cz + dz;
      if (x < 0 || z < 0 || x >= W || z >= D) continue;
      apron[x + z * W] = 1;
      if (Math.max(Math.abs(dx), Math.abs(dz)) <= HALF + 1) blocked[x + z * W] = 1;
    }
    for (let lz = HALF + 1; lz <= HALF + 10; lz++) for (let lx = -4; lx <= 4; lx++) {
      const [ox, oz] = rot(f.side, lx, lz), x = f.cx + ox, z = f.cz + oz;
      if (x >= 0 && z >= 0 && x < W && z < D) blocked[x + z * W] = 1;
    }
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
  const roadI = new Int16Array(W * D).fill(-1), ptI = new Int16Array(W * D);
  const roads = [];
  for (const e of edges) {
    const raw = findPath(W, D, tops, water, blocked, ends[e.a], ends[e.b], sea);
    if (!raw || raw.length < 4) continue;
    const pts = smoothPath(raw);
    // the height along the road: the land's, smoothed, at most ~1 block per 2.2 m
    const at = (q) => { const k = Math.floor(q.x) + Math.floor(q.z) * W; return water[k] ? SEA : tops[k]; };
    let y = pts.map(at);
    // (a light smoothing: the road stays level with the ground around it, only easing the bumps)
    for (let pass = 0; pass < 2; pass++) y = y.map((_, i) => { let s = 0, n = 0; for (let j = -3; j <= 3; j++) { const v = y[i + j]; if (v != null) { s += v; n++; } } return s / n; });
    y[0] = at(pts[0]); y[y.length - 1] = at(pts[pts.length - 1]);
    const MAXS = 0.45;
    for (let i = 1; i < y.length; i++) y[i] = Math.min(Math.max(y[i], y[i - 1] - MAXS), y[i - 1] + MAXS);
    for (let i = y.length - 2; i >= 0; i--) y[i] = Math.min(Math.max(y[i], y[i + 1] - MAXS), y[i + 1] + MAXS);
    pts.forEach((q, i) => { q.y = y[i]; });
    roads.push({ a: e.a, b: e.b, pts });
    // the road and its banks: nearest road point for every cell close by
    const ri = roads.length - 1;
    for (let qi = 0; qi < pts.length; qi++) {
      const q = pts[qi], R = Math.ceil(BANK);
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const x = Math.floor(q.x) + dx, z = Math.floor(q.z) + dz;
        if (x < 1 || z < 1 || x >= W - 1 || z >= D - 1) continue;
        const k = x + z * W, d = Math.hypot(x + 0.5 - q.x, z + 0.5 - q.z);
        if (d < near[k]) { near[k] = d; nearY[k] = q.y; roadI[k] = ri; ptI[k] = qi; }
      }
    }
  }
  // shape the land: the road at its height, the banks sloping to meet the ground around
  for (let k = 0; k < W * D; k++) {
    const d = near[k];
    if (d > BANK || blocked[k]) continue;
    if (apron[k] && d > ROAD_R + 0.4) continue;             // (the ground round an HQ stays as it is)
    // the blocks under the road: a block below the smooth surface, so nothing pokes through it
    if (d <= ROAD_R + 0.4) { mask[k] = 1; roadY[k] = Math.floor(nearY[k]) - 1; if (!water[k]) tops[k] = roadY[k]; continue; }
    if (water[k]) continue;
    // right beside the road the ground is never higher than the road's surface (no blocks
    // sticking up over its edge); further out it slopes one block per block to meet the land
    const base = Math.floor(nearY[k]);
    if (d <= ROAD_R + 1.4) { tops[k] = Math.min(Math.max(tops[k], base - 1), base); continue; }
    const slack = Math.max(1, Math.round(d - ROAD_R - 1.4));
    tops[k] = Math.min(Math.max(tops[k], base - slack), base + slack);
  }
  return { mask, roadY, near, roads, roadI, ptI };
}

// the smooth road surface (where feet and wheels rest) at x, z, or null off the road
export function roadSurfaceAt(world, x, z) {
  const M = world.roadMask;
  if (!M) return null;
  const bx = Math.floor(x), bz = Math.floor(z);
  if (bx < 0 || bz < 0 || bx >= world.W || bz >= world.D) return null;
  const k = bx + bz * world.W;
  if (!M[k] || world.roadI[k] < 0) return null;
  const P = world.roads[world.roadI[k]].pts, i = world.roadPt[k];
  let best = null;
  for (const j of [i - 1, i]) {
    const a = P[j], b = P[j + 1];
    if (!a || !b) continue;
    const ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / L2));
    const d = Math.hypot(a.x + ex * t - x, a.z + ez * t - z);
    if (!best || d < best.d) best = { d, y: a.y + (b.y - a.y) * t };
  }
  return best ? best.y + 1 : null;
}

// the road you see: a smooth dirt ribbon with wheel ruts, and dirt skirts down its edges
let roadTex = null;
function texture() {
  if (roadTex) return roadTex;
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#8c7553'; x.fillRect(0, 0, 64, 128);
  for (let i = 0; i < 900; i++) { const v = Math.random(); x.fillStyle = v < 0.5 ? 'rgba(60,45,30,0.35)' : v < 0.85 ? 'rgba(170,150,115,0.35)' : 'rgba(110,105,95,0.6)'; x.fillRect(Math.random() * 64, Math.random() * 128, 1 + Math.random() * 2, 1 + Math.random() * 2); }
  for (const u of [18, 46]) { x.fillStyle = 'rgba(70,52,34,0.45)'; x.fillRect(u - 4, 0, 8, 128); x.fillStyle = 'rgba(55,40,26,0.35)'; for (let v = 0; v < 128; v += 6) x.fillRect(u - 3, v, 6, 2); }
  x.fillStyle = 'rgba(90,110,50,0.35)'; for (let v = 0; v < 128; v += 3) { x.fillRect(0, v, 2 + Math.random() * 3, 2); x.fillRect(62 - Math.random() * 3, v, 3, 2); }
  roadTex = new THREE.CanvasTexture(c); roadTex.wrapS = roadTex.wrapT = THREE.RepeatWrapping; roadTex.colorSpace = THREE.SRGBColorSpace;
  roadTex.magFilter = THREE.NearestFilter;
  return roadTex;
}
export function buildRoadMesh(world) {
  if (!world.roads || !world.roads.length) return null;
  const pos = [], uv = [], idx = [], HW = ROAD_R + 0.25, SK = 2.4;
  for (const r of world.roads) {
    const P = r.pts, base = pos.length / 3;
    for (let i = 0; i < P.length; i++) {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], q = P[i];
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const nx = -tz, nz = tx, y = q.y + 1.02, v = i / 4;
      pos.push(q.x + nx * HW, y, q.z + nz * HW, q.x - nx * HW, y, q.z - nz * HW,
        q.x + nx * HW, y - SK, q.z + nz * HW, q.x - nx * HW, y - SK, q.z - nz * HW);
      uv.push(0, v, 1, v, 0.02, v, 0.98, v);
      if (i) {
        const o = base + (i - 1) * 4, n = o + 4;
        idx.push(o, n, o + 1, o + 1, n, n + 1);                 // the surface
        idx.push(o + 2, n + 2, o, o, n + 2, n);                 // the left skirt
        idx.push(o + 1, n + 1, o + 3, o + 3, n + 1, n + 3);     // the right skirt
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: texture(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  m.frustumCulled = false;
  return m;
}
