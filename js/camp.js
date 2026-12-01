// War (open world): a training camp in the courtyard of every headquarters.
// Six recruits of the side that holds it drill together (jumping jacks,
// push-ups, squats, running on the spot) while a drill sergeant watches.
// Aim at the sergeant to open the camp (in an HQ your side holds): the food
// store, how fast recruits train, and promotions for your squad. The numbers
// (food, recruits, men called from other countries) live in campaign.js;
// this file only shows the camp. The figures are built only when you are
// near an HQ, and taken down when you leave.
import * as THREE from 'three';
import { Character } from './characters.js';
import { t } from './i18n.js';
import { sfx } from './audio.js';

// local (door faces +lz) -> world offset (as in forts.js)
function rot(side, lx, lz) {
  if (side === 's') return [lx, lz];
  if (side === 'n') return [-lx, -lz];
  if (side === 'e') return [lz, -lx];
  return [-lz, lx];
}
const DRILLS = ['jacks', 'pushup', 'squat', 'run'];
const DRILL_SECS = 14;
const NEAR = 55, FAR = 70;

export class TrainCamp {
  constructor(game) {
    this.game = game;
    this.camps = new Map();          // fort id -> { f, owner, men: [{ rig, pos, yaw }], sarge }
    this.checkT = 0; this.t = 0;
  }
  // world point and facing for a spot in a fort's courtyard
  spot(f, lx, lz, flx = 0, flz = 1) {
    const [ox, oz] = rot(f.side, lx, lz), [fx, fz] = rot(f.side, flx, flz);
    return { pos: new THREE.Vector3(f.cx + ox + 0.5, f.base, f.cz + oz + 0.5), yaw: Math.atan2(-fx, -fz) };
  }
  build(f) {
    const g = this.game, faction = f.owner;
    const nation = g.enemies && g.enemies.nationFor ? g.enemies.nationFor(faction) : 'us';
    const men = [];
    // two rows of three, facing the sergeant (toward the rooms at the back)
    for (const lz of [3, 5]) for (const lx of [3, 5, 7]) {
      const s = this.spot(f, lx, lz, 0, -1), rig = new Character(nation, 'rifleman', Math.floor(Math.random() * 3));
      rig.setWeapon(null); g.scene.add(rig.root);
      men.push({ rig, ...s, hip0: rig.hips.position.y });
    }
    const ss = this.spot(f, 5, 1, 0, 1), sr = new Character(nation, 'officer', 1);
    sr.setWeapon(null); g.scene.add(sr.root);
    const camp = { f, owner: faction, men, sarge: { rig: sr, ...ss, hip0: sr.hips.position.y } };
    this.camps.set(f.id, camp);
    return camp;
  }
  drop(id) {
    const c = this.camps.get(id);
    if (!c) return;
    for (const m of [...c.men, c.sarge]) { m.rig.root.parent && m.rig.root.parent.remove(m.rig.root); if (m.rig.dispose) m.rig.dispose(); }
    this.camps.delete(id);
  }
  update(dt) {
    const g = this.game, p = g.player.pos;
    if (!g.forts) return;
    this.t += dt;
    this.checkT -= dt;
    if (this.checkT <= 0) {
      this.checkT = 0.5;
      for (const f of g.forts.list) {
        const d = Math.hypot(f.cx - p.x, f.cz - p.z), c = this.camps.get(f.id);
        const held = f.owner === 'ally' || f.owner === 'enemy';
        if (c && (d > FAR || !held || c.owner !== f.owner)) this.drop(f.id);      // (taken: the new owner's recruits)
        if (!this.camps.has(f.id) && d < NEAR && held) this.build(f);
      }
    }
    const drill = DRILLS[Math.floor(this.t / DRILL_SECS) % DRILLS.length];
    const beat = (Math.sin(this.t * Math.PI * 2 * (drill === 'pushup' ? 0.55 : 0.9)) + 1) / 2;
    for (const c of this.camps.values()) {
      for (const m of c.men) this.drillPose(m, drill, beat, dt);
      // the sergeant: hands behind his back, now and then an arm up to call the count
      const S = c.sarge;
      S.rig.pose({ speed: 0 }, dt);
      const call = Math.sin(this.t * 0.9) > 0.85;
      S.rig.armL.rotation.set(0.5, 0, 0.25); S.rig.elbowL.rotation.x = -1.6;
      if (call) { S.rig.armR.rotation.set(-2.6, 0, 0.2); S.rig.elbowR.rotation.x = 0; } else { S.rig.armR.rotation.set(0.5, 0, -0.25); S.rig.elbowR.rotation.x = -1.6; }
      S.rig.place(S.pos, S.yaw, S.pos.y);
    }
  }
  drillPose(m, drill, k, dt) {
    const R = m.rig;
    R.pose(drill === 'run' ? { speed: 3, run: true } : { speed: 0 }, dt);
    const B = R.body;
    if (drill === 'jacks') {
      R.armL.rotation.set(0, 0, -0.15 - 2.7 * k); R.armR.rotation.set(0, 0, 0.15 + 2.7 * k);
      R.elbowL.rotation.x = 0; R.elbowR.rotation.x = 0;
      R.legL.rotation.set(0, 0, -0.04 - 0.3 * k); R.legR.rotation.set(0, 0, 0.04 + 0.3 * k);
      B.position.y = 0.08 * Math.abs(Math.sin(k * Math.PI));
    } else if (drill === 'squat') {
      R.hips.position.y = m.hip0 - 0.42 * k;
      R.legL.rotation.set(1.35 * k, 0, -0.08); R.legR.rotation.set(1.35 * k, 0, 0.08);
      R.kneeL.rotation.x = -2.2 * k; R.kneeR.rotation.x = -2.2 * k;
      R.spine.rotation.x = 0.35 * k;
      R.armL.rotation.set(1.5, 0, 0); R.armR.rotation.set(1.5, 0, 0); R.elbowL.rotation.x = 0; R.elbowR.rotation.x = 0;
    } else if (drill === 'pushup') {
      // face down on straight legs, the arms push the body up and let it down
      B.rotation.x = -(Math.PI / 2 - 0.16);
      B.position.y = 0.2 + 0.25 * k;
      R.legL.rotation.set(0, 0, 0); R.legR.rotation.set(0, 0, 0); R.kneeL.rotation.x = 0; R.kneeR.rotation.x = 0;
      R.armL.rotation.set(1.45 - 0.5 * (1 - k), 0, -0.1); R.armR.rotation.set(1.45 - 0.5 * (1 - k), 0, 0.1);
      R.elbowL.rotation.x = 1.2 * (1 - k); R.elbowR.rotation.x = 1.2 * (1 - k);
      R.head.rotation.x = -0.6;
      R.shadow.visible = false;
    }
    R.place(m.pos, m.yaw, m.pos.y);
  }
  // aimed at a drill sergeant (close by): the camp
  aimTarget(eye, dir) {
    let best = null;
    const v = new THREE.Vector3();
    for (const c of this.camps.values()) {
      v.set(c.sarge.pos.x, c.sarge.pos.y + 1.3, c.sarge.pos.z).sub(eye);
      const along = v.dot(dir);
      if (along < 0 || along > 5) continue;
      const off = Math.sqrt(Math.max(0, v.lengthSq() - along * along));
      if (off < 0.6 && (!best || along < best.along)) best = { along, c };
    }
    if (!best) return null;
    const g = this.game, f = best.c.f;
    return { a: 'camp', label: t('use.camp'), run: () => {
      if (f.owner !== 'ally') { g.hud.toast(t('hq.notYours')); sfx.error(); return; }
      if (g.net && g.net.guest) { g.hud.toast(t('camp2.hostOnly')); return; }
      g.app.openPanel('camp', {});
    } };
  }
  dispose() { for (const id of [...this.camps.keys()]) this.drop(id); }
}
