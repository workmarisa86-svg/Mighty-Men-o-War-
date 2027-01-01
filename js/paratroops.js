// Parachutes (War): the player and soldiers dropped from a plane float down
// under a canopy. The player steers with the normal move controls. Landing
// in water is softest (swim out); trees and rock hurt. By day enemies can
// shoot at someone hanging under a canopy (a small target, hard to hit); at
// night they only spot a drop that lands near a lit headquarters or a
// campfire, or one caught in a light from close by. Enemy paratroopers come
// in a transport plane that flies over and drops them: an alert sounds, they
// beep red on the radar while they come down, and the plane can be shot down
// (before the drop, with everyone still aboard).
import * as THREE from 'three';
import { B, SOLID } from './blocks.js';
import { WORLD_H } from './config.js';
import { t } from './i18n.js';
import { sfx } from './audio.js';

export const DROP_Y = WORLD_H - 6;          // where the jump starts
const SINK = 3.2;                           // metres a second under the canopy
const MAX_AIR = 12;                         // most soldiers in the air at once

// an enemy transport plane (original low-poly model): nose toward -z
function transport() {
  const g = new THREE.Group(), m = new THREE.MeshLambertMaterial({ color: 0x5a5e52 }), d = new THREE.MeshLambertMaterial({ color: 0x2a2c26 });
  const add = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); g.add(o); return o; };
  add(new THREE.BoxGeometry(2.2, 2.2, 12), m, 0, 0, 0);
  add(new THREE.BoxGeometry(1.6, 1.4, 1.6), d, 0, 0.5, -6.2);
  add(new THREE.BoxGeometry(20, 0.3, 2.6), m, 0, 0.3, -1);
  add(new THREE.BoxGeometry(6.5, 0.2, 1.6), m, 0, 0.6, 5.6);
  add(new THREE.BoxGeometry(0.2, 2.4, 1.8), m, 0, 1.8, 5.6);
  for (const x of [-4.5, 4.5]) { const e = add(new THREE.CylinderGeometry(0.55, 0.6, 2.2, 10), d, x, 0.1, -2.2); e.rotation.x = Math.PI / 2; }
  return g;
}
function canopy(color) {
  const g = new THREE.Group();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2.2),
    new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
  dome.scale.y = 0.55; dome.position.y = 3.1; g.add(dome);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(1.5, 3.1, 0), new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(-1.5, 3.1, 0),
    new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(0, 3.1, 1.5), new THREE.Vector3(0, 1.4, 0), new THREE.Vector3(0, 3.1, -1.5)]),
  new THREE.LineBasicMaterial({ color: 0x2a2a26 }));
  g.add(lines);
  return g;
}

export class Paratroops {
  constructor(game) {
    this.game = game;
    this.planes = [];              // enemy transports on their way to a drop
    this.ray = new THREE.Ray(); this.bx = new THREE.Box3(); this.v = new THREE.Vector3();
    this.air = [];                 // soldiers under canopies
    this.mine = null;              // the player's canopy
  }
  // the player jumps: high above (x, z)
  playerJump(x, z) {
    const g = this.game, p = g.player;
    p.pos.set(x, DROP_Y, z); p.vel.set(0, -2, 0); p.chute = true;
    this.mine = canopy(0x8a8466); g.scene.add(this.mine);
    g.hud.bigMessage(t('para.jump'), t(g.app.input.touch ? 'para.steerTouch' : 'para.steer'));
  }
  // soldiers jump around (x, z), scattered; returns them
  drop(faction, n, x, z, sq, types) {
    const E = this.game.enemies, out = [];
    n = Math.min(n, MAX_AIR - this.air.length);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = 4 + Math.random() * 16;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, py = DROP_Y - 2 - Math.random() * 6;
      const s = E.add(faction, (types || ['rifleman', 'gunner', 'grenadier', 'rifleman'])[i % (types ? types.length : 4)], px, py, pz, sq, true);
      s.chute = { vx: (Math.random() - 0.5) * 1.6, vz: (Math.random() - 0.5) * 1.6 };
      s.chuteMesh = canopy(faction === 'enemy' ? 0x6a6a5a : 0x8a8466);
      this.game.scene.add(s.chuteMesh);
      this.air.push(s); out.push(s);
    }
    return out;
  }
  // a canopy over a soldier already placed in the air
  attachCanopy(s) {
    s.chuteMesh = canopy(s.faction === 'enemy' ? 0x6a6a5a : 0x8a8466);
    this.game.scene.add(s.chuteMesh);
  }
  // enemy paratroopers come down near one of your headquarters
  enemyDrop(fort, n) {
    if (n <= 0) return;
    const E = this.game.enemies, a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 15;
    const x = fort.cx + Math.cos(a) * r, z = fort.cz + Math.sin(a) * r;
    const sq = E.newSquad({ x, z }, 'enemy');
    sq.attack = true; sq.mission = true; sq.obj = { fort }; sq.tnt = 3; sq.mode = 'march'; sq.wp = { x, z }; sq.rally = { x, z };
    sq.campaignAttack = true;
    // a transport flies in and drops them over the spot (it can be shot down first)
    const h = Math.random() * Math.PI * 2, dx = Math.cos(h), dz = Math.sin(h);
    const mesh = transport(); this.game.scene.add(mesh);
    const P = { mesh, pos: new THREE.Vector3(x - dx * 150, DROP_Y + 5, z - dz * 150), vel: new THREE.Vector3(dx * 30, 0, dz * 30), yaw: Math.atan2(-dx, -dz), n, sq, drop: { x, z }, hp: 260, dropped: false, t: 0 };
    mesh.position.copy(P.pos); mesh.rotation.y = P.yaw;
    this.planes.push(P);
    this.game.hud.alert(t('para.incoming')); sfx.siren && sfx.siren();
  }
  // your shot along a ray: the nearest transport plane it meets
  raycast(origin, dir, maxD) {
    let best = null;
    for (const P of this.planes) {
      const dx = origin.x - P.pos.x, dz = origin.z - P.pos.z, c = Math.cos(P.yaw), s = Math.sin(P.yaw);
      this.ray.origin.set(dx * c - dz * s, origin.y - P.pos.y, dx * s + dz * c);
      this.ray.direction.set(dir.x * c - dir.z * s, dir.y, dir.x * s + dir.z * c);
      for (const [hx, hy, hz] of [[1.3, 1.2, 6.5], [10, 0.3, 1.4]]) {
        this.bx.min.set(-hx, -hy, -hz); this.bx.max.set(hx, hy, hz);
        const hit = this.ray.intersectBox(this.bx, this.v);
        if (!hit) continue;
        const d = hit.distanceTo(this.ray.origin);
        if (d < maxD && (!best || d < best.dist)) best = { plane: P, dist: d, point: origin.clone().addScaledVector(dir, d) };
      }
    }
    return best;
  }
  hurtPlane(P, dmg) {
    const g = this.game;
    if (!this.planes.includes(P)) return;
    P.hp -= dmg; g.hud.hitMarker(false);
    g.particles.burst(P.pos.x, P.pos.y, P.pos.z, [0.5, 0.5, 0.45], 4, 3, 0.5);
    if (P.hp > 0) return;
    g.particles.burst(P.pos.x, P.pos.y, P.pos.z, [1, 0.6, 0.2], 50, 12, 0.9, 4);
    g.particles.burst(P.pos.x, P.pos.y, P.pos.z, [0.2, 0.2, 0.2], 50, 6, 3, -1);
    sfx.explosion(Math.max(0.2, 1 - g.camera.position.distanceTo(P.pos) / 200), true);
    g.hud.toast(t(P.dropped ? 'para.planeDown' : 'para.planeDownFull'), 'kill');
    if (g.record && g.record.war) g.record.add(P.dropped ? 40 : 120, t('rec.why.plane'));
    this.dropPlane(P);
  }
  dropPlane(P) { P.mesh.removeFromParent(); this.planes = this.planes.filter((q) => q !== P); }
  updatePlanes(dt) {
    for (const P of this.planes.slice()) {
      P.t += dt; P.pos.addScaledVector(P.vel, dt); P.mesh.position.copy(P.pos);
      if (!P.dropped && Math.hypot(P.pos.x - P.drop.x, P.pos.z - P.drop.z) < 14) {
        P.dropped = true;
        for (const s of this.drop('enemy', P.n, P.pos.x, P.pos.z, P.sq)) s.setRole('squad');
      }
      if (P.t > 11) this.dropPlane(P);
    }
  }
  // one soldier's descent (called instead of his usual update)
  stepSoldier(s, dt) {
    const E = this.game.enemies;
    s.pos.x += s.chute.vx * dt; s.pos.z += s.chute.vz * dt; s.pos.y -= SINK * dt;
    const gy = E.groundAny ? E.groundAny(s.pos.x, s.pos.z) : null;
    s.chuteMesh.position.set(s.pos.x, s.pos.y, s.pos.z);
    s.speed = 0;
    const wv = gy == null ? E.water(s.pos.x, s.pos.z) : null;
    if (gy != null && s.pos.y <= gy + 0.05) this.landSoldier(s, gy);
    else if (wv && s.pos.y <= wv.y + 0.2) this.landSoldier(s, wv.y);          // a soft landing in the water
    else if (s.pos.y < 2) this.landSoldier(s, s.pos.y);
    E.animate(s, dt);
  }
  landSoldier(s, gy) {
    const g = this.game, w = g.world;
    s.pos.y = gy; s.chute = null;
    this.air = this.air.filter((q) => q !== s);
    if (s.chuteMesh) { g.scene.remove(s.chuteMesh); s.chuteMesh = null; }
    const under = w.get(Math.floor(s.pos.x), Math.floor(gy - 0.5), Math.floor(s.pos.z));
    if (under === B.LEAVES || under === B.LOG) s.hp -= 25;
    else if (under === B.STONE || under === B.RUBBLE || under === B.FORT_WALL) s.hp -= 12;
    if (s.hp <= 0) g.enemies.kill(s, 'fall');
  }
  // the player's descent: steering, landing
  update(dt) {
    const g = this.game, p = g.player;
    for (const s of this.air.slice()) if (!s.alive) { this.air = this.air.filter((q) => q !== s); if (s.chuteMesh) { g.scene.remove(s.chuteMesh); s.chuteMesh = null; } }
    this.updatePlanes(dt);
    if (!p.chute) return;
    if (this.mine) this.mine.position.set(p.pos.x, p.pos.y + 0.4, p.pos.z);
    if (p.onGround || p.inWater) {
      p.chute = false;
      if (this.mine) { g.scene.remove(this.mine); this.mine = null; }
      const w = g.world, under = w.get(Math.floor(p.pos.x), Math.floor(p.pos.y - 0.4), Math.floor(p.pos.z));
      const tree = [B.LEAVES, B.LOG].includes(under) || [B.LEAVES, B.LOG].includes(w.get(Math.floor(p.pos.x), Math.floor(p.pos.y + 1), Math.floor(p.pos.z)));
      if (p.inWater) g.hud.toast(t('para.water'));
      else if (tree) { g.damage(18, 'fall'); g.hud.toast(t('para.tree'), 'warn'); }
      else if (under === B.STONE || under === B.RUBBLE || under === B.FORT_WALL) { g.damage(10, 'fall'); g.hud.toast(t('para.rock'), 'warn'); }
      else g.hud.toast(t('para.landed'));
      sfx.thump();
    }
  }
  airborne() { return this.air.length + (this.game.player.chute ? 1 : 0); }
  dispose() {
    for (const P of this.planes.slice()) this.dropPlane(P);
    for (const s of this.air) if (s.chuteMesh) this.game.scene.remove(s.chuteMesh);
    if (this.mine) this.game.scene.remove(this.mine);
  }
}
export { SOLID };
