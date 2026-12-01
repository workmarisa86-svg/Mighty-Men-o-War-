// War (open world): supply trucks on the roads between headquarters
// (roads.js). Each side runs trucks between two of its own HQs: out, a pause
// at the far door, and back, a few times. Their wheels sit on the road (the
// truck tilts with the slope, front and back axle each on the road under
// it), they stop for people in the way, and they are canvas-covered army
// trucks in their side's paint with its markings. Shots, grenades and TNT
// wear one down; a wrecked enemy truck burns, its side loses food and its
// cargo falls out: a food crate that feeds your training camp when you pick
// it up (camp.js, campaign.js). Your own side's trucks don't take your fire.
// Online the host's game drives them and friends see them (net.js).
import * as THREE from 'three';
import { metal, marking } from './travel.js';
import { carNation } from './vehicles.js';
import { t } from './i18n.js';
import { sfx } from './audio.js';

const L = 5.6, WD = 2.2, R = 0.5, AXLE = 1.85;            // length, width, wheel radius, axle from the middle
const TOP = 7, HP = 260, MAX = 3, WAIT = 12, TRIPS = 4;
const PAINT = { allies: '#4e5434', axis: '#56584e' };
const GEO = {}, MATS = {};
const box = (w, h, d) => GEO['b' + w + h + d] || (GEO['b' + w + h + d] = new THREE.BoxGeometry(w, h, d));
function mats(side, nat) {
  const k = side + nat;
  if (MATS[k]) return MATS[k];
  const lam = (o) => new THREE.MeshLambertMaterial(o);
  return (MATS[k] = {
    body: lam({ map: metal('truck-' + side, PAINT[side] || PAINT.allies) }),
    dark: lam({ color: 0x22231e }), rubber: lam({ color: 0x191917 }), glass: lam({ color: 0x8aa0a8, transparent: true, opacity: 0.45 }),
    tarp: lam({ color: side === 'axis' ? 0x5c5a4c : 0x6a6448, side: THREE.DoubleSide }), wood: lam({ color: 0x5a4632 }), lamp: lam({ color: 0xe8e0b0, emissive: 0x302a10 }),
    mark: new THREE.MeshBasicMaterial({ map: marking(nat), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    wreck: lam({ color: 0x1c1a18 }),
  });
}
// a canvas-topped army truck (original low-poly model), nose toward -z, wheels on y = 0
function buildTruck(side, nat) {
  const M = mats(side, nat), g = new THREE.Group();
  g.rotation.order = 'YXZ';
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(box(WD * 0.86, 0.22, L * 0.96), M.dark, 0, R + 0.05, 0);                                   // the frame
  add(box(WD * 0.78, 0.62, 1.25), M.body, 0, R + 0.5, -L / 2 + 0.66);                           // the bonnet
  add(box(WD * 0.8, 0.5, 0.08), M.dark, 0, R + 0.45, -L / 2 + 0.02);                            // the grille
  for (const s of [-1, 1]) {
    add(box(0.5, 0.12, 1.3), M.body, s * (WD / 2 - 0.22), R + 0.62, -L / 2 + 0.8);              // the mudguards
    add(box(0.16, 0.16, 0.06), M.lamp, s * 0.62, R + 0.82, -L / 2 + 0.04);                      // the headlights
  }
  add(box(WD, 1.15, 1.3), M.body, 0, R + 0.98, -L / 2 + 1.9);                                    // the cab
  add(box(WD * 0.84, 0.48, 0.05), M.glass, 0, R + 1.25, -L / 2 + 1.24);                         // the windscreen
  for (const s of [-1, 1]) add(box(0.05, 0.42, 0.62), M.glass, s * (WD / 2 + 0.005), R + 1.25, -L / 2 + 1.9);   // side windows
  add(box(WD + 0.04, 0.07, 1.36), M.body, 0, R + 1.59, -L / 2 + 1.9);                           // the cab roof
  // the bed: a wooden floor, low sides, and the canvas tilt on hoops
  const bedL = 3.05, bedZ = L / 2 - bedL / 2 - 0.05;
  add(box(WD, 0.14, bedL), M.wood, 0, R + 0.4, bedZ);
  for (const s of [-1, 1]) add(box(0.07, 0.45, bedL), M.body, s * (WD / 2 - 0.03), R + 0.68, bedZ);
  add(box(WD, 0.45, 0.07), M.body, 0, R + 0.68, L / 2 - 0.08);
  const tilt = new THREE.Mesh(new THREE.CylinderGeometry(WD / 2, WD / 2, bedL, 14, 1, true, -Math.PI / 2, Math.PI), M.tarp);
  tilt.rotation.x = Math.PI / 2; tilt.position.set(0, R + 0.9, bedZ); g.add(tilt);
  for (const s of [-1, 1]) add(box(0.04, 0.5, bedL), M.tarp, s * (WD / 2 - 0.02), R + 0.66 + 0.25, bedZ);
  // wheels: one pair under the bonnet, two pairs under the bed
  const wheel = GEO.wheel || (GEO.wheel = new THREE.CylinderGeometry(R, R, 0.34, 14));
  const hub = GEO.hub || (GEO.hub = new THREE.CylinderGeometry(R * 0.45, R * 0.45, 0.36, 8));
  for (const z of [-AXLE, AXLE - 0.55, AXLE + 0.55]) for (const s of [-1, 1]) {
    const w = add(wheel, M.rubber, s * (WD / 2 - 0.15), R, z); w.rotation.z = Math.PI / 2;
    const h = add(hub, M.dark, s * (WD / 2 - 0.14), R, z); h.rotation.z = Math.PI / 2;
  }
  // markings on the doors and on both sides of the canvas
  const mk = GEO.mark || (GEO.mark = new THREE.PlaneGeometry(0.62, 0.62));
  for (const s of [-1, 1]) {
    const a = new THREE.Mesh(mk, M.mark); a.position.set(s * (WD / 2 + 0.03), R + 0.9, -L / 2 + 1.95); a.rotation.y = s * Math.PI / 2; g.add(a);
    const b = new THREE.Mesh(mk, M.mark); b.scale.setScalar(1.3); b.position.set(s * (WD / 2 + 0.02), R + 1.2, bedZ); b.rotation.y = s * Math.PI / 2; g.add(b);
  }
  return g;
}

export class Trucks {
  constructor(game) {
    this.game = game;
    this.roads = (game.world.roads || []).map((r) => Object.assign({ len: r.pts.length - 1 }, r));
    this.list = []; this.spawnT = 12; this.nextId = 1;
    this.ray = new THREE.Ray(); this.bx = new THREE.Box3(); this.v = new THREE.Vector3();
  }
  get proxy() { const n = this.game.net; return !!(n && n.guest); }
  sideOf(owner) { const me = this.game.cfg.side || 'allies'; return owner === 'ally' ? me : me === 'allies' ? 'axis' : 'allies'; }
  make(o) {
    const side = this.sideOf(o.owner), nat = o.nat || carNation(this.game.cfg, side);
    const T = Object.assign({ hp: HP, alive: true, speed: 0, wait: 0, trips: 0, wreckT: 0, pos: new THREE.Vector3(), yaw: 0, pitch: 0, nat, side }, o);
    T.mesh = buildTruck(side, nat); this.game.scene.add(T.mesh);
    this.list.push(T);
    return T;
  }
  // the point s metres along a road, and the road's surface (the top of its blocks) there
  at(road, s) {
    const P = road.pts, i = Math.max(0, Math.min(P.length - 2, Math.floor(s))), f = Math.max(0, Math.min(1, s - i));
    const a = P[i], b = P[i + 1];
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, y: a.y + (b.y - a.y) * f };
  }
  surface(x, z, fallback) {
    const w = this.game.world, k = Math.floor(x) + Math.floor(z) * w.W;
    if (w.roadMask && w.roadMask[k]) return w.roadY[k] + 1;
    return fallback + 1;
  }
  place(T, dt) {
    const road = this.roads[T.road], dir = T.dir;
    const c = this.at(road, T.s), f = this.at(road, T.s + dir * AXLE), b = this.at(road, T.s - dir * AXLE);
    // each axle on the road under it: height in between, tilted to match
    const yf = this.surface(f.x, f.z, f.y), yb = this.surface(b.x, b.z, b.y);
    const y = (yf + yb) / 2, yaw = Math.atan2(-(f.x - b.x), -(f.z - b.z)), pitch = Math.atan2(yf - yb, AXLE * 2);
    const k = dt ? Math.min(1, dt * 8) : 1;
    T.pos.set(c.x, T.pos.y ? T.pos.y + (y - T.pos.y) * k : y, c.z);
    let dy = yaw - T.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    T.yaw += dy * k; T.pitch += (pitch - T.pitch) * k;
    T.mesh.position.copy(T.pos); T.mesh.rotation.set(T.pitch, T.yaw, 0);
  }
  update(dt) {
    const g = this.game;
    if (this.proxy) { for (const T of this.list) if (T.target) { T.pos.lerp(T.target, Math.min(1, dt * 8)); T.mesh.position.copy(T.pos); T.mesh.rotation.set(T.pitch, T.yaw, 0); } this.pushPlayer(); return; }
    if (!this.roads.length || !g.forts) return;
    const F = g.forts.list;
    // a new truck now and then, on a road whose two HQs belong to the same side
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 50 + Math.random() * 50;
      const busy = new Set(this.list.filter((T) => T.alive).map((T) => T.road));
      const free = this.roads.map((r, i) => i).filter((i) => !busy.has(i) && F[this.roads[i].a] && F[this.roads[i].b] && F[this.roads[i].a].owner === F[this.roads[i].b].owner && ['ally', 'enemy'].includes(F[this.roads[i].a].owner));
      if (free.length && this.list.filter((T) => T.alive).length < MAX) {
        const i = free[Math.floor(Math.random() * free.length)], fwd = Math.random() < 0.5;
        const T = this.make({ id: this.nextId++, road: i, s: fwd ? 1 : this.roads[i].len - 1, dir: fwd ? 1 : -1, owner: F[this.roads[i].a].owner });
        this.place(T, 0);
      }
    }
    const p = g.player.pos;
    for (const T of this.list.slice()) {
      if (!T.alive) { T.wreckT += dt; if (Math.random() < dt * 3) g.particles.burst(T.pos.x, T.pos.y + 1.6, T.pos.z, [0.2, 0.2, 0.2], 3, 1.2, 2.5, -2); if (T.wreckT > 90) this.drop(T); continue; }
      const road = this.roads[T.road];
      if (T.wait > 0) {
        T.wait -= dt;
        if (T.wait <= 0) {
          T.dir = -T.dir; T.trips++;
          const a = F[road.a], b = F[road.b];
          if (T.trips >= TRIPS || !a || !b || a.owner !== T.owner || b.owner !== T.owner) { this.drop(T); continue; }
        }
        continue;
      }
      // someone in the way ahead: it stops and waits
      const fx = -Math.sin(T.yaw), fz = -Math.cos(T.yaw);
      const inWay = (q) => { const dx = q.x - T.pos.x, dz = q.z - T.pos.z, ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx); return ahead > 0 && ahead < L / 2 + 3.5 && side < WD / 2 + 0.8 && Math.abs(q.y - T.pos.y) < 3; };
      let stop = inWay(p);
      if (!stop) for (const s of g.enemies.list) if (s.alive && Math.abs(s.pos.x - T.pos.x) < 9 && Math.abs(s.pos.z - T.pos.z) < 9 && inWay(s.pos)) { stop = true; break; }
      if (!stop && g.net) for (const P of g.net.players.values()) if (P.pos && inWay(P.pos)) { stop = true; break; }
      const climb = Math.max(0, T.pitch * T.dir * (T.dir > 0 ? 1 : 1));
      const want = stop ? 0 : TOP * (1 - Math.min(0.5, Math.max(0, Math.sin(T.pitch)) * 2.2));
      T.speed += Math.sign(want - T.speed) * Math.min(Math.abs(want - T.speed), dt * (stop ? 9 : 2.5)) + 0 * climb;
      T.s += T.dir * T.speed * dt;
      if (T.s <= 1 || T.s >= road.len - 1) { T.s = Math.max(1, Math.min(road.len - 1, T.s)); T.speed = 0; T.wait = WAIT; }
      this.place(T, dt);
    }
    this.pushPlayer();
  }
  // a truck is solid: it nudges you out of its way
  pushPlayer() {
    const pl = this.game.player, p = pl.pos;
    for (const T of this.list) {
      const dx = p.x - T.pos.x, dz = p.z - T.pos.z, c = Math.cos(T.yaw), s = Math.sin(T.yaw);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) > WD / 2 + 0.3 || Math.abs(lz) > L / 2 + 0.3 || p.y > T.pos.y + 2.4 || p.y < T.pos.y - 1.5) continue;
      const ox = WD / 2 + 0.3 - Math.abs(lx), oz = L / 2 + 0.3 - Math.abs(lz);
      if (ox < oz) { const nl = Math.sign(lx || 1) * (WD / 2 + 0.31); p.x = T.pos.x + nl * c + lz * s; p.z = T.pos.z - nl * s + lz * c; }
      else { const nz = Math.sign(lz || 1) * (L / 2 + 0.31); p.x = T.pos.x + lx * c + nz * s; p.z = T.pos.z - lx * s + nz * c; }
    }
  }
  // your shot along a ray: the nearest truck it meets
  raycast(origin, dir, maxD) {
    let best = null;
    for (const T of this.list) {
      const dx = origin.x - T.pos.x, dz = origin.z - T.pos.z;
      if (Math.abs(dx) > maxD + 6 || Math.abs(dz) > maxD + 6) continue;
      const c = Math.cos(T.yaw), s = Math.sin(T.yaw);
      this.ray.origin.set(dx * c - dz * s, origin.y - T.pos.y, dx * s + dz * c);
      this.ray.direction.set(dir.x * c - dir.z * s, dir.y, dir.x * s + dir.z * c);
      this.bx.min.set(-WD / 2, 0.2, -L / 2); this.bx.max.set(WD / 2, 2.4, L / 2);
      const hit = this.ray.intersectBox(this.bx, this.v);
      if (!hit) continue;
      const d = hit.distanceTo(this.ray.origin);
      if (d < maxD && (!best || d < best.dist)) best = { truck: T, dist: d, point: origin.clone().addScaledVector(dir, d) };
    }
    return best;
  }
  // damage from you (or a friend): only the other side's trucks take it
  hurt(T, dmg, by = 'player') {
    const g = this.game;
    if (!T || !T.alive) return;
    if (this.proxy) { g.net.send({ t: 'hitTrk', id: T.id, d: Math.round(dmg) }); g.hud.hitMarker(false); return; }
    if (by === 'player' && T.owner === 'ally') { g.hud.toast(t('truck.ours')); return; }
    T.hp -= dmg; g.hud.hitMarker(false); sfx.hitMark && sfx.hitMark();
    g.particles.burst(T.pos.x, T.pos.y + 1, T.pos.z, [0.5, 0.5, 0.45], 4, 2, 0.5);
    if (T.hp <= 0) this.wreck(T, by);
  }
  wreck(T, by = 'player') {
    const g = this.game, M = mats(T.side, T.nat);
    T.alive = false; T.speed = 0;
    T.mesh.traverse((o) => { if (o.isMesh && o.material !== M.mark) o.material = M.wreck; });
    g.particles.burst(T.pos.x, T.pos.y + 1.2, T.pos.z, [1, 0.6, 0.2], 40, 8, 0.7, 2);
    g.particles.burst(T.pos.x, T.pos.y + 1.2, T.pos.z, [0.2, 0.2, 0.2], 40, 4, 2.5, -1);
    const d = g.camera.position.distanceTo(T.pos);
    sfx.explosion(Math.max(0, 1 - d / 140), false);
    // its side loses the food it carried; the crate falls out the back
    const C = g.campaign;
    if (C) { const side = this.sideOf(T.owner), K = C.camp; K.food[side] = Math.max(0, (K.food[side] || 0) - 25); }
    const bx = T.pos.x + Math.sin(T.yaw) * (L / 2 + 0.8), bz = T.pos.z + Math.cos(T.yaw) * (L / 2 + 0.8);
    g.pickups.spawn('foodcrate', 1, bx, T.pos.y + 1.5, bz);
    const it = g.pickups.list[g.pickups.list.length - 1];
    const forTeam = T.owner === 'ally' ? 'enemy' : 'ally';
    if (forTeam !== 'ally') it.forTeam = forTeam;
    if (g.net && g.net.host) g.net.shareLoot(it, forTeam);
    if (T.owner === 'enemy' && (by === 'player' || by === 'remote')) g.hud.toast(t('truck.wrecked'), 'kill');
  }
  blast(center, reach, falloff, owner) {
    for (const T of this.list) {
      if (!T.alive) continue;
      const d = T.pos.distanceTo(center);
      if (d < reach + 2) this.hurt(T, falloff(Math.max(0, d - 2)) * 1.6, owner === 'player' ? 'player' : owner === 'remote' ? 'remote' : 'blast');
    }
  }
  byId(id) { return this.list.find((T) => T.id === id); }
  drop(T) { T.mesh.removeFromParent(); this.list = this.list.filter((x) => x !== T); }
  // online (host): every truck for the friends; (guest) show them
  netList() { return this.list.map((T) => [T.id, +T.pos.x.toFixed(2), +T.pos.y.toFixed(2), +T.pos.z.toFixed(2), +T.yaw.toFixed(3), +T.pitch.toFixed(3), T.owner === 'ally' ? 1 : 0, T.alive ? 1 : 0, T.nat]); }
  netSet(l, flip) {
    const seen = new Set();
    for (const [id, x, y, z, yaw, pitch, own, alive, nat] of l) {
      seen.add(id);
      const owner = (own === 1) !== !!flip ? 'ally' : 'enemy';
      let T = this.byId(id);
      if (!T) { T = this.make({ id, owner, nat, road: 0, s: 0, dir: 1 }); T.pos.set(x, y, z); }
      T.target = new THREE.Vector3(x, y, z); T.yaw = yaw; T.pitch = pitch;
      if (T.alive && !alive) { T.alive = false; const M = mats(T.side, T.nat); T.mesh.traverse((o) => { if (o.isMesh && o.material !== M.mark) o.material = M.wreck; }); }
    }
    for (const T of this.list.slice()) if (!seen.has(T.id)) this.drop(T);
  }
  dispose() { for (const T of this.list.slice()) this.drop(T); }
}
