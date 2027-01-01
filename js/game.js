// One running world: owns the scene, world, player, rafts and per-frame logic.
import * as THREE from 'three';
import { CHUNK, SEA, DAY_SECONDS, QUALITY, SAVE_FORMAT, WORLD_H, BODY } from './config.js';
import { B, BLOCKS } from './blocks.js';
import { World } from './world.js';
import { generate, landFor, hasCoast, COAST } from './worldgen.js';
import { buildRoadMesh } from './roads.js';
import { M } from './modes.js';       // each game's own code (loaded before the game starts)
import { Collide } from './collide.js';
import { Battle } from './battle.js';
import { VehicleWar } from './vehiclewar.js';
import { COUNTRY, WEATHER } from './countries.js';
import { Bubbles } from './bubbles.js';
import { AimUse } from './aimuse.js';
import { UNIFORMS } from './nations.js';
import { buildChunk, skyAt } from './mesher.js';
import { buildAtlas, buildCracks, paintLand } from './textures.js';
import { Player } from './player.js';
import { Sky } from './sky.js';
import { Raft } from './raft.js';
import { Particles } from './particles.js';
import { ITEMS, RECIPES, WEAPON_IDS, recipesFor } from './items.js';
import { Animals } from './animals.js';
import { Injury, DEATH_LEN } from './injury.js';
import { ThirdPerson } from './thirdperson.js';
import { Fishing } from './fishing.js';
import { Pickups } from './pickups.js';
import { Campfires } from './campfire.js';
import { ViewModel } from './viewmodel.js';
import { Combat, WEAPONS } from './weapons.js';
import { Explosives } from './explosives.js';
import { Enemies } from './soldiers.js';
import { Flashlight } from './flashlight.js';
import { Forts } from './forts.js';
import { ScopeView } from './scope.js';
import { OrderWheel } from './orders.js';
import { Cabin } from './cabin.js';
import { ContextBar } from './context.js';
import { addStats, recordMission } from './stats.js';
import { setCharacterQuality } from './characters.js';
import { sfx, setRain, setMuffled } from './audio.js';
import { HUD } from './hud.js';
import { Record } from './record.js';
import { t } from './i18n.js';

const REACH = BODY.reach;
const AIR = 20;                       // seconds of air under water without scuba gear
const HUNGER_DAYS = 4;              // a full stomach empties in about 4 in-game days
const CRAFT_RANGE = 4.5;            // walk further than this from the fire and crafting stops

export class Game {
  constructor(app, save) {
    this.app = app;
    this.save = save;
    this.net = app.net || null;          // online play (net.js): set before the town (a guest's Siege runs differently)
    this.cfg = save.cfg;
    // Town Life runs on the same engine; War systems (forts, soldiers,
    // missions, orders) stay switched off there
    this.townMode = this.cfg.mode === 'town';
    // Time of day: full day/night cycle, or always daytime
    this.dayOnly = false;               // day and night always cycle
    document.body.classList.toggle('allies', this.cfg.sub === 'allies');
    document.body.classList.toggle('townlife', this.townMode);
    this.settings = app.settings;
    this.quality = QUALITY[this.settings.quality] || QUALITY.medium;
    setCharacterQuality(this.settings.quality);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 400);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    // world
    this.world = new World(this.cfg);
    if (this.townMode) { M.generateTown(this.world); if (this.cfg.siege && M.wipeForSiege) M.wipeForSiege(this.world); } else generate(this.world);
    this.season = () => (this.town ? this.town.season : 'summer');
    this.world.applyEdits(save.edits);
    // War: the roads' smooth surface (roads.js)
    this.roadMesh = this.townMode ? null : buildRoadMesh(this.world);
    if (this.roadMesh) this.scene.add(this.roadMesh);
    this.world.onSet = (x, y, z, old, id) => {
      if (old === B.CAMPFIRE) this.campfires.remove(x, y, z);
      if (id === B.CAMPFIRE) this.campfires.add(x, y, z);
    };

    // materials (a War country repaints its ground: snow, desert, jungle...)
    this.atlas = buildAtlas();
    this.land = this.townMode ? null : landFor(this.cfg);
    paintLand(this.land ? this.land.ground : null);
    const tex = new THREE.CanvasTexture(this.atlas.canvas);
    tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
    this.tex = tex;
    this.matSolid = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, alphaTest: 0.5 });
    this.matWater = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    // warm self-light for fort lamps and fort interiors (always on, strongest at night)
    this.glowUniform = { value: 1 };
    for (const m of [this.matSolid, this.matWater]) {
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uGlow = this.glowUniform;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;\nattribute float sky;\nvarying float vSky;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;\nvSky = sky;');
        // sky light only dims sun, moon and sky (directional + ambient/hemisphere),
        // never the flashlight, campfires or fort lamps
        const begin = THREE.ShaderChunk.lights_fragment_begin.replace(
          'getDirectionalLightInfo( directionalLight, directLight );',
          'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= vSky;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vGlow;\nuniform float uGlow;\nvarying float vSky;')
          .replace('#include <lights_fragment_begin>', begin)
          .replace('#include <lights_fragment_end>', '#if defined( RE_IndirectDiffuse )\n\tirradiance *= vSky;\n#endif\n#include <lights_fragment_end>')
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow * uGlow * diffuseColor.rgb * vec3(1.0, 0.78, 0.52);');
      };
    }
    this.chunks = new Map();
    this.buildQueue = [];
    this.queueTimer = 0;

    this.sky = new Sky(this.scene, this.quality);
    this.particles = new Particles(this.scene);
    this.particles.density = this.quality.particles;

    // flashlight (standard gear, always available)
    this.flashlight = new Flashlight(this.camera);
    this.lightOn = false;

    // target highlight + cracks
    this.highlight = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004)),
      new THREE.LineBasicMaterial({ color: 0x14120e, transparent: true, opacity: 0.7 }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);
    this.crackTex = buildCracks().map((c) => { const tx = new THREE.CanvasTexture(c); tx.magFilter = THREE.NearestFilter; tx.minFilter = THREE.NearestFilter; return tx; });
    this.crack = new THREE.Mesh(new THREE.BoxGeometry(1.006, 1.006, 1.006),
      new THREE.MeshBasicMaterial({ map: this.crackTex[0], transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }));
    this.crack.visible = false;
    this.scene.add(this.crack);

    // player
    this.player = new Player();
    const ps = save.player;
    if (ps) {
      this.player.pos.set(ps.x, ps.y, ps.z); this.player.yaw = ps.yaw; this.player.pitch = ps.pitch;
      this.player.health = ps.health; this.player.hunger = ps.hunger;
    } else {
      const s = this.world.spawn;
      this.player.pos.set(s.x, s.y, s.z);
    }
    this.breath = AIR;

    // inventory
    this.inv = save.inv ? JSON.parse(JSON.stringify(save.inv)) : this.defaultInventory();

    // rafts
    this.rafts = (save.rafts || []).map((r) => new Raft(this.scene, r.x, r.z, this.atlas));

    this.time = save.time ?? 0.3;
    this.weather = save.weather || { rain: 0, target: 0, timer: 90 };
    this.dig = { key: null, progress: 0, tick: 0 };
    this.placeCooldown = 0;
    this.craft = null;
    this.overlay = null;   // 'inventory' | 'craft' while a game panel is open
    this.paused = true;
    this.autosave = 60;
    this.scopeView = new ScopeView(this);
    this.orders = new OrderWheel(this);
    this.ctx = new ContextBar(this);

    this.stats = save.stats ? { ...save.stats } : { animals: 0, deaths: 0 };
    if (this.townMode) this.time = save.time ?? 6.5 / 24;   // the first morning of spring
    this.campfires = new Campfires(this);
    this.pickups = new Pickups(this, save.pickups || []);
    this.landName = !this.townMode && this.cfg.country && COUNTRY[this.cfg.country] ? COUNTRY[this.cfg.country].land : null;   // which War landscape (for wildlife)
    this.animals = new Animals(this);
    this.vm = new ViewModel();
    if (!this.townMode) this.vm.setUniform(UNIFORMS[(this.cfg.side || 'allies') === 'axis' ? 'de' : 'us'].tunic);
    this.combat = new Combat(this);
    this.explosives = new Explosives(this);
    // War, Stage 2: the Open World campaign (14 countries) or one battle
    this.campaign = !this.townMode && this.cfg.gameType === 'open' && this.cfg.country ? new M.Campaign(this, save.campaign) : null;
    this.battle = !this.townMode && this.cfg.gameType === 'battle' ? new Battle(this) : null;
    if (!this.townMode) this.record = new Record(this, true);       // War: your rank, points and medals (record.js)
    // War: a tank battle or a dogfight instead of the infantry war (vehiclewar.js)
    this.vwar = !this.townMode && (this.cfg.gameType === 'tanks' || this.cfg.gameType === 'air') ? new VehicleWar(this) : null;
    this.paratroops = this.townMode ? null : new M.Paratroops(this);
    this.camp = this.campaign && M.TrainCamp ? new M.TrainCamp(this) : null;       // training camps in the HQs (camp.js)
    this.trucks = this.campaign && M.Trucks ? new M.Trucks(this) : null;          // supply trucks on the roads (trucks.js)
    this.forts = new Forts(this, save.forts);
    this.cabin = new Cabin(this, save.cabin);
    this.enemies = new Enemies(this, { followers: save.followers, vets: save.vets });
    this.supplyT = 0;
    this.shake = 0;
    this.tntWarnT = 0;
    this.use = { item: null, t: 0 };
    this.hungerStage = this.player.hunger <= 0 ? 2 : this.player.hunger < 20 ? 1 : 0;

    if (this.stats.aloneSince == null) this.stats.aloneSince = this.time;
    this.statsFlushed = { ...this.stats, time: this.time };
    this.hud = new HUD(this);
    this.injury = new Injury(this);
    this.thirdPerson = new ThirdPerson(this);
    this.fishing = new Fishing(this);
    this.bubbles = new Bubbles(this);
    this.aimUse = new AimUse(this);
    this.mission = null;      // the old missions are gone (replaced by Battles)
    // arriving in a country: by boat (beach landing), by plane (parachute),
    // overland (battles) or straight into one of your headquarters
    if (!this.townMode && (save.arrival || !save.player) && (this.campaign || this.battle)) this.arrive(save.arrival || this.defaultArrival());
    if (this.campaign) this.campaign.arrived();
    this.horses = this.townMode ? new M.Horses(this, (save.town && save.town.horses) || {}) : null;
    this.vehicles = this.townMode ? null : new M.Vehicles(this, save.cars);      // army cars (War)
    this.town = this.townMode ? new M.TownLife(this, save.town || {}) : null;
    this.collide = new Collide(this);
    this.tmpV = new THREE.Vector3(); this.tmpD = new THREE.Vector3();
  }

  defaultInventory() {
    const inv = { counts: {}, hotbar: Array(9).fill(null), sel: 0 };
    inv.hotbar[0] = 'shovel'; inv.hotbar[1] = 'flint';
    return inv;
  }

  // ---------------------------------------------------------------- inventory
  count(id) { return this.inv.counts[id] || 0; }
  has(id, n = 1) { return this.count(id) >= n; }
  take(id, n = 1) { this.inv.counts[id] = Math.max(0, (this.inv.counts[id] || 0) - n); }
  armor() { return (this.has('helmet') ? ITEMS.helmet.armor : 0) + (this.has('vest') ? ITEMS.vest.armor : 0); }
  give(id, n = 1, quiet = false) {
    if (!id || n <= 0) return;
    if (id === 'foodcrate') { this.foodCrate(n); return; }
    this.inv.counts[id] = (this.inv.counts[id] || 0) + n;
    if (!this.inv.hotbar.includes(id)) {
      const free = this.inv.hotbar.indexOf(null);
      if (free >= 0) this.inv.hotbar[free] = id;
    }
    if (!quiet) this.hud.pickup(id, n);
    this.hud.dirtyHotbar = true;
  }
  selected() { return this.inv.hotbar[this.inv.sel]; }
  // a supply truck's crate (trucks.js): food for your training camp (a friend's game: food to eat)
  foodCrate(n = 1) {
    const C = this.campaign;
    if (C && !(this.net && this.net.guest)) { const K = C.camp; K.food[C.side] = Math.min(300, (K.food[C.side] || 0) + 40 * n); this.hud.toast(t('truck.crate', { n: 40 * n }), 'pick'); }
    else this.give('meat_cooked', 3 * n);
    sfx.done();
  }

  // -------------------------------------------------------------------- chunks
  chunkKey(cx, cz) { return cx + cz * this.world.cx; }
  rebuildChunk(key) {
    const cx = key % this.world.cx, cz = Math.floor(key / this.world.cx);
    const res = buildChunk(this.world, cx, cz, this.atlas.uvs, this.quality.ao);
    let ch = this.chunks.get(key);
    if (!ch) { ch = { solid: null, water: null }; this.chunks.set(key, ch); }
    for (const k of ['solid', 'water']) {
      if (ch[k]) { this.scene.remove(ch[k]); ch[k].geometry.dispose(); ch[k] = null; }
      if (res[k]) {
        const m = new THREE.Mesh(res[k], k === 'solid' ? this.matSolid : this.matWater);
        if (k === 'water') m.renderOrder = 1;
        m.matrixAutoUpdate = false;
        this.scene.add(m); ch[k] = m;
      }
    }
    ch.cx = cx; ch.cz = cz;
  }
  updateChunks(dt, budgetMs = 6) {
    const p = this.player.pos;
    const pcx = Math.floor(p.x / CHUNK), pcz = Math.floor(p.z / CHUNK);
    const R = this.renderDist();
    // edited chunks near the player rebuild right away
    for (const key of this.world.dirty) {
      if (this.chunks.has(key)) this.rebuildChunk(key);
      this.world.dirty.delete(key);
    }
    this.queueTimer -= dt;
    if (this.queueTimer <= 0) {
      this.queueTimer = 0.4;
      this.buildQueue = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        const cx = pcx + dx, cz = pcz + dz;
        if (cx < 0 || cz < 0 || cx >= this.world.cx || cz >= this.world.cz) continue;
        if (dx * dx + dz * dz > (R + 0.5) * (R + 0.5)) continue;
        const key = this.chunkKey(cx, cz);
        if (!this.chunks.has(key)) this.buildQueue.push({ key, d: dx * dx + dz * dz });
      }
      this.buildQueue.sort((a, b) => b.d - a.d);
      const lim = (R + 1.5) * (R + 1.5), far = (R + 4) * (R + 4);
      for (const [key, ch] of this.chunks) {
        const ddx = ch.cx - pcx, ddz = ch.cz - pcz, d2 = ddx * ddx + ddz * ddz;
        // well out of range: free its memory (rebuilt when you come back)
        if (d2 > far) { for (const k of ['solid', 'water']) if (ch[k]) { this.scene.remove(ch[k]); ch[k].geometry.dispose(); } this.chunks.delete(key); continue; }
        const vis = d2 <= lim;
        if (ch.solid) ch.solid.visible = vis;
        if (ch.water) ch.water.visible = vis;
      }
    }
    const start = performance.now();
    while (this.buildQueue.length && performance.now() - start < budgetMs) {
      this.rebuildChunk(this.buildQueue.pop().key);
    }
    return this.buildQueue.length;
  }
  // the Smooth performance setting keeps the view a little shorter
  renderDist() { return this.settings.perf === 'smooth' ? Math.min(4, this.settings.renderDist) : this.settings.renderDist; }
  // Called from the loading screen: build everything close to the player.
  prebuild() {
    this.queueTimer = 0;
    this.updateChunks(0, 1e9);
  }

  // ------------------------------------------------------------------- frame
  update(dt) {
    const input = this.app.input;
    const p = this.player;
    // dying: the world runs in slow motion while you fall
    this.realDt = dt;
    if (this.dying) {
      this.dying.t += dt;
      if (this.dying.t >= DEATH_LEN) { const c = this.dying.cause; this.dying = null; this.injury.endDeath(); this.dieNow(c); }
      else dt *= 0.3;
    }
    const playing = !this.paused && !this.overlay && !this.dying;
    const frozen = this.paused && !this.net;      // (online, the world never stops for a menu)

    this.time += dt / DAY_SECONDS;
    if (!this.paused) this.stats.played = (this.stats.played || 0) + dt;     // time played (seconds)
    this.shotT = Math.max(0, (this.shotT || 0) - dt);
    this.updateWeather(dt);

    if (playing) this.orders.update(dt, input); else if (this.orders.isOpen) this.orders.close();
    this.ctx.update(dt, input, playing);
    // what you aim at takes E and taps first; Town Life's nearby actions use the other keys
    this.townKey = this.aimUse.update(dt, input, playing) || (this.town ? this.town.updateContext(dt, input) : false);
    if (playing) this.handleLook(input);
    const still = (this.town && this.town.duels && this.town.duels.duel && this.town.duels.duel.phase !== 'draw') || this.knockT > 0;   // a duel's standoff, or knocked down
    const it = playing && !still ? this.intent(input) : { fwd: 0, strafe: 0, run: false, crouch: false, jump: false, jumpHeld: false, crouchHeld: false };
    if (playing) this.handleKeys(input);

    const inWire = [0.2, 1.0].some((dy) => this.world.get(Math.floor(p.pos.x), Math.floor(p.pos.y + dy), Math.floor(p.pos.z)) === B.WIRE);
    const env = { rain: this.weather.rain, speedMul: (inWire ? 0.4 : 1) * this.injury.limp * (this.record ? this.record.speedMul() : 1) };      // (War: your rank's pace, record.js)
    const wasDiving = p.diving;
    // on horseback the horse moves (and carries you); otherwise you walk
    // in a car the car moves (and carries you)
    const vw = this.vwar && this.vwar.active;
    p.boost = this.powers ? this.powers.speedMul() : 1;      // (Siege: Second wind)
    const res = vw ? (playing && this.vwar.drive(dt, it, input), { fallDamage: 0 }) : p.car ? (this.vehicles.drive(dt, it), { fallDamage: 0 }) : p.riding ? (this.horses.ride(dt, it), { fallDamage: 0 }) : p.update(dt, this.world, this.obstacles(), it, env);
    if (p.swimming && it.toggleDive && wasDiving !== p.diving) this.hud.toast(t(p.diving ? 'hud.diving' : 'hud.surface'));
    if (res.fallDamage > 0) this.damage(res.fallDamage);

    // air under water: about 20 s without scuba gear, unlimited with it;
    // when it runs out, health drains until you surface
    if (p.headInWater && !this.has('scuba')) {
      this.breath = Math.max(0, this.breath - dt);
      if (this.breath <= 0) { this.drownT = (this.drownT || 0) - dt; if (this.drownT <= 0) { this.drownT = 1; this.damage(8, 'drown'); } }
    } else this.breath = Math.min(AIR, this.breath + dt * 5);
    this.underwaterFx(dt, p.headInWater);

    if (playing && !p.riding && !p.car && !vw) { this.handleDig(dt, input); this.handleUse(dt, input); this.handlePlace(dt, input); }
    else { this.dig.key = null; this.crack.visible = false; this.use.t = 0; }
    // War: through binoculars, a click marks the enemy you look at for your squad (soldiers.js)
    if (playing && this.scopeView.kind === 'binoc' && this.scopeView.t > 0.5 && !this.townMode && this.enemies && this.enemies.enabled && input.mouse.leftPressed) { input.mouse.leftPressed = false; input.mouse.left = false; this.enemies.spot(); }
    this.combat.update(dt, input, playing && !vw);
    this.updateCraft(dt);
    if (!frozen) this.updateHunger(dt);

    for (const r of this.rafts) r.update(dt);
    this.particles.update(dt);
    if (!frozen) {
      this.animals.update(dt); this.pickups.update(dt); this.fishing.update(dt);
      if (!(this.vwar && this.vwar.mode === 'air')) this.enemies.update(dt);     // (no ground war under a dogfight)
      this.explosives.update(dt); this.forts.update(dt);
      if (this.mission) this.mission.update(dt);
      if (this.campaign) this.campaign.update(dt);
      if (this.battle) this.battle.update(dt);
      if (this.vwar) this.vwar.update(dt);
      if (this.paratroops) this.paratroops.update(dt);
      if (this.camp) this.camp.update(dt);
      if (this.trucks) this.trucks.update(dt);
      this.updateRoadCharges();
      if (this.horses) this.horses.update(dt);
      if (this.vehicles) this.vehicles.update(dt);
      this.collide.update();
      if (this.town) this.town.update(dt);
      this.supplyT -= dt;
      this.updateDefuse(dt);
    }
    this.campfires.update(dt);
    if (!frozen) this.injury.update(dt);
    if (this.town && frozen) this.town.update(dt);
    if (this.net) this.net.update(this.realDt);
    if (this.powers) this.powers.update(this.realDt, input, playing);
    this.bubbles.update(dt);

    // camera
    const eye = p.eye(this.tmpV);
    this.camera.position.copy(eye);
    if (p.raft instanceof Raft) this.camera.position.y += Math.sin(p.raft.t * 1.3) * 0.03;
    if (this.shake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.3;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.3;
      this.shake = Math.max(0, this.shake - this.realDt * 2.6);
    }
    this.camera.position.y += this.injury.bob(p.onGround && Math.hypot(p.vel.x, p.vel.z) > 0.5);
    this.scopeView.update(dt, input, playing);
    this.camera.rotation.set(p.pitch + this.scopeView.pitch, p.yaw + this.scopeView.yaw, 0);
    if (this.dying && !(this.thirdPerson && this.thirdPerson.deathThird)) {
      // the fall: down onto the knees first (an animal's kill), then over
      // backward (the view swings up to the sky) or forward (down at the ground)
      const D = this.dying, kn = D.knees ? Math.min(1, D.t / 0.7) : 0, kne = kn * kn * (3 - 2 * kn);
      const k = Math.max(0, Math.min(1, (D.t - (D.knees ? 0.8 : 0.12)) / 0.85)), e = k * k;     // (falling speeds up)
      const settle = D.t > (D.knees ? 1.65 : 0.97) ? Math.sin(Math.min(1, (D.t - (D.knees ? 1.65 : 0.97)) / 0.35) * Math.PI) * 0.06 : 0;
      this.camera.position.y -= kne * 0.62 + e * (p.eyeOffset - 0.25 - kne * 0.62) - settle;
      const pitch = D.back ? 1.05 : -1.2;
      this.camera.rotation.set(p.pitch * (1 - Math.max(e, kne * 0.5)) - 0.2 * kne * (1 - e) + pitch * e, p.yaw, (D.back ? 0.18 : -0.12) * e, 'YXZ');
    } else this.camera.rotation.order = 'YXZ';
    // knocked down (a wolf's pounce): the view drops to the ground and tips, then you get back up
    if (this.knockT > 0) {
      this.knockT = Math.max(0, this.knockT - this.realDt);
      const k = Math.min(1, this.knockT / 0.25, (this.knockLen - this.knockT) / 0.18), e = Math.max(0, k);
      this.camera.position.y -= e * (p.eyeOffset - 0.35);
      this.camera.rotation.set(p.pitch * (1 - e) + 0.35 * e, p.yaw, this.knockRoll * e, 'YXZ');
    }
    if (this.thirdPerson) this.thirdPerson.update(dt, this.dying);
    if (this.vwar) this.vwar.camera();
    const scoped = this.scopeView.ease() > 0.5;
    const targetFov = this.scopeView.fov(p.running && Math.hypot(p.vel.x, p.vel.z) > 5 ? 80 : 75) * (1 - 0.24 * (this.duelZoom || 0));   // a duel's standoff: the view slowly closes in
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 10);
      this.camera.updateProjectionMatrix();
    }
    this.camera.far = (this.renderDist() + 1.5) * CHUNK + 40;

    this.sky.update(dt, this.time % 1, this.weather.rain, this.camera.position, this.dayOnly);
    // how much daylight reaches the player's eyes (dark in tunnels)
    this.eyeSkyT = (this.eyeSkyT || 0) - dt;
    if (this.eyeSkyT <= 0) { this.eyeSkyT = 0.3; this.eyeSky = skyAt(this.world, eye.x, eye.y, eye.z); }
    this.glowUniform.value = 0.2 + 0.65 * (1 - this.sky.daylight);
    this.flashlight.on = this.lightOn;
    this.flashlight.update(1 - this.sky.daylight, this.weather.rain);

    this.updateChunks(dt);
    this.vm.set(scoped || this.dying ? null : this.selected());
    this.vm.knife = this.combat.knifePose();
    this.vm.update(dt, {
      moving: p.onGround && Math.hypot(p.vel.x, p.vel.z) > 0.5, sprint: p.running,
      light: Math.min(1, this.sky.daylight * (this.eyeSky ?? 1) + (this.lightOn ? 0.45 : 0) + (this.campfires.near(p.pos, 8) ? 0.3 : 0)), aim: false,
    });
    this.hud.update(dt);

    if (!this.paused) {
      this.autosave -= dt;
      if (this.autosave <= 0) { this.autosave = 60; this.app.saveGame(true); }
    }
  }

  updateWeather(dt) {
    const w = this.weather;
    if (!this.town && (this.campaign || this.battle)) { this.warWeather(dt); return; }
    w.timer -= dt;
    if (w.timer <= 0) {
      w.timer = 120 + Math.random() * 260;
      w.target = Math.random() < (this.town ? this.town.weatherChance() : 0.42) ? 0.45 + Math.random() * 0.55 : 0;
    }
    w.rain += Math.sign(w.target - w.rain) * Math.min(Math.abs(w.target - w.rain), dt * 0.04);
    const snow = !!(this.town && this.town.snowing());
    this.sky.snow = snow;
    setRain(this.paused || snow ? 0 : w.rain);
    if (!this.paused && !snow && w.rain > 0.75 && Math.random() < dt / 40 && (!this.town || this.town.season === 'summer' || this.town.season === 'spring')) sfx.thunder();
  }

  // War climates: in the Open World each country's weather never changes;
  // in a battle it follows the real battle in phases with smooth changes.
  // Rain and snow slow running a little and shorten long views; footsteps
  // and gunshots carry less far; fog and haze shorten the view; bright sun
  // gives harsher light.
  warWeather(dt) {
    const w = this.weather;
    let A, Bw = null, mix = 0;
    if (this.battle) { const bw = this.battle.weather(); A = bw.a; Bw = bw.b; mix = bw.mix; }
    else A = WEATHER[COUNTRY[this.cfg.country].climate];
    const lerp = (k) => (A[k] || 0) + ((Bw ? Bw[k] || 0 : A[k] || 0) - (A[k] || 0)) * mix;
    const cur = mix > 0.5 && Bw ? Bw : A;
    this.climateNow = cur;
    const amount = lerp('amount') * (cur.precip === 'none' ? 0 : 1);
    w.target = amount;
    w.rain += Math.sign(w.target - w.rain) * Math.min(Math.abs(w.target - w.rain), dt * 0.05);
    if (!this.weatherInit) { this.weatherInit = true; w.rain = w.target; }
    const snow = cur.precip === 'snow' || !!cur.ashfall;
    this.sky.snow = snow; this.sky.ash = !!cur.ashfall;
    this.sky.cloud = lerp('cloud'); this.sky.bright = cur.sun === 'bright';
    const tint = cur.dust ? 0xb89a70 : cur.smoke ? 0x6a6258 : cur.ashfall ? 0x6a6a68 : null;
    if (tint) { this.sky.tint = this.sky.tint || new THREE.Color(); this.sky.tint.setHex(tint); this.sky.tintK = 0.45; } else this.sky.tint = null;
    const fog = Math.min(0.85, lerp('fog') + w.rain * 0.25);
    const far = (this.renderDist() + 1.5) * CHUNK;
    if (fog > 0.03) {
      if (!this.scene.fog) this.scene.fog = new THREE.Fog(0x808080, 10, far);
      this.scene.fog.near = 6 + (1 - fog) * far * 0.35;
      this.scene.fog.far = Math.max(40, far * (1 - fog * 0.75));
    } else this.scene.fog = null;
    this.weatherSight = 1 - fog * 0.5;
    this.weatherHear = 1 - Math.min(0.4, w.rain * 0.35 + fog * 0.15);
    if (this.ashT === undefined) this.ashT = 0;
    setRain(this.paused || snow ? 0 : w.rain);
    if (!this.paused && cur.thunder && Math.random() < dt / 30) sfx.thunder();
  }

  // arrival in a country (see the travel scenes in main.js)
  defaultArrival() {
    if (this.battle) {
      const b = this.battle.b;
      if (this.battle.role === 'defend') return { by: 'hq' };
      return { by: b.by === 'boat' ? 'boat' : b.by === 'plane' ? 'plane' : 'land' };
    }
    return { by: 'hq' };
  }
  arrive(a) {
    const g = this, p = this.player, E = this.enemies, w = this.world;
    const own = this.forts.list.filter((f) => f.owner === 'ally');
    const followers = E.followers();
    const place = (x, z) => { const y = w.surfaceY(Math.floor(x), Math.floor(z)) + 1; p.pos.set(x, y, z); p.vel.set(0, 0, 0); };
    let by = a.by;
    if (by === 'hq' && !own.length) by = hasCoast(this.cfg) ? 'boat' : 'plane';
    if (by === 'hq') {
      const f = (this.battle && this.battle.home()) || own[Math.floor(Math.random() * own.length)];
      p.pos.set(f.cx + 0.5, f.base, f.cz + 0.5); p.vel.set(0, 0, 0);
    } else if (by === 'boat') {
      // the landing beach: barbed wire along it, enemy fire from inland
      const x = 40 + Math.random() * (w.W - 80);
      let z = w.D - COAST - 2;
      while (z > 10 && w.surfaceY(Math.floor(x), z) < SEA) z--;
      place(x + 0.5, z + 2.5);
      for (const s of followers) { s.pos.set(p.pos.x + (Math.random() - 0.5) * 14, p.pos.y, p.pos.z + 1 + Math.random() * 3); }
      const hostile = this.forts.list.some((f) => f.owner === 'enemy');
      if (hostile) {
        for (let k = 0; k < 70; k++) {
          const wx = Math.floor(x - 30 + Math.random() * 60), wz = Math.floor(z - 4 - Math.random() * 8);
          const y = w.surfaceY(wx, wz) + 1;
          if (y > SEA && w.get(wx, y, wz) === B.AIR && Math.abs(wx - x) > 1.5) w.set(wx, y, wz, B.WIRE);
        }
        const at = E.farSpot(28, 'enemy', { x, z: z - 34 }, 12);
        if (at) E.missionSquad('enemy', 5, at, { player: true, x: p.pos.x, z: p.pos.z });
      }
      this.hud.bigMessage(t('travel.ashore', { name: t('cname.' + this.cfg.country) }), hostile ? t('travel.ashoreSub') : '');
    } else if (by === 'plane') {
      // jump over open ground away from the enemy's headquarters
      let best = null;
      for (let k = 0; k < 40; k++) {
        const x = 30 + Math.random() * (w.W - 60), z = 30 + Math.random() * (w.D - 60 - (hasCoast(this.cfg) ? COAST : 0));
        const d = Math.min(...this.forts.list.filter((f) => f.owner === 'enemy').map((f) => Math.hypot(f.cx - x, f.cz - z)), 999);
        const score = -Math.abs(d - 75);
        if (!best || score > best.score) best = { x, z, score };
      }
      this.paratroops.playerJump(best.x, best.z);
      // your soldiers jump with you and land scattered around
      for (const s of followers) {
        const a2 = Math.random() * Math.PI * 2, r = 5 + Math.random() * 18;
        s.pos.set(best.x + Math.cos(a2) * r, M.DROP_Y - 2 - Math.random() * 6, best.z + Math.sin(a2) * r);
        s.chute = { vx: (Math.random() - 0.5) * 1.4, vz: (Math.random() - 0.5) * 1.4 };
        s.chuteMesh = null; this.paratroops.air.push(s);
        this.paratroops.attachCanopy(s);
      }
    } else {
      // overland: from the far edge of the country with your squad
      const x = 40 + Math.random() * (w.W - 80), z = 12;
      place(x + 0.5, z + 0.5);
      for (const s of followers) s.pos.set(p.pos.x + (Math.random() - 0.5) * 8, p.pos.y, p.pos.z + Math.random() * 4);
      this.hud.bigMessage(t('cname.' + this.cfg.country), this.battle ? t('battle.' + this.battle.b.id) : '');
    }
  }

  handleLook(input) {
    const s = this.settings.sensitivity * this.scopeView.sensitivity() * 0.0022;
    const p = this.player;
    p.yaw -= input.mouse.dx * s;
    p.pitch -= input.mouse.dy * s * (this.settings.invertY ? -1 : 1);
    p.pitch = Math.max(-1.55, Math.min(1.55, p.pitch));
  }

  intent(input) {
    const k = (c) => input.down(c);
    let fwd = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0) - input.move.y;
    let strafe = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0) + input.move.x;
    fwd = Math.max(-1, Math.min(1, fwd)); strafe = Math.max(-1, Math.min(1, strafe));
    if (input.thit('crouch')) this.touchCrouch = !this.touchCrouch;
    if (input.touch) { const cb = document.querySelector('[data-btn=crouch]'); if (cb) cb.classList.toggle('on', !!this.touchCrouch); }
    const swim = this.player.swimming;
    // phones: a tap on the screen jumps; a double tap turns running on or off (in deep water: dive / surface)
    let tapJump = false, tapDive = false;
    if (input.touch) {
      const now = performance.now();
      if (input.thit('tap') && !(this.aimUse && this.aimUse.target)) {
        // (the first tap jumps at once; a second one right after it switches running instead)
        if (this.tapT && now - this.tapT < 300) { this.tapT = 0; if (swim) tapDive = true; else { this.touchRun = !this.touchRun; this.hud.toast(t(this.touchRun ? 'touch.runOn' : 'touch.runOff')); } }
        else { this.tapT = now; this.jumpPulse = 0.18; }
      }
      if (this.jumpPulse > 0) { this.jumpPulse -= 1 / 60; tapJump = true; }
    }
    // in the water the CROUCH toggle is ignored on phones (DIVE is held instead)
    const crouch = k('KeyC') || k('ControlLeft') || (!!this.touchCrouch && !swim);
    const jumpHeld = k('Space') || tapJump;
    // double-tap Space / JUMP in deep water: dive under or swim at the surface
    let toggleDive = false;
    if (swim) {
      if (input.doubleSpace) toggleDive = true;
      if (tapDive) toggleDive = true;
    }
    if (input.touch && swim !== this.swimUi) { this.swimUi = swim; document.body.classList.toggle('swimming', swim); }
    return {
      fwd, strafe, run: k('ShiftLeft') || k('ShiftRight') || !!this.touchRun,
      crouch, crouchHeld: crouch, jump: jumpHeld, jumpHeld,
      dive: input.tdown('dive'), toggleDive,
    };
  }

  handleKeys(input) {
    const inv = this.inv;
    // in a tank or a plane: only the map here (its own keys: vehiclewar.js)
    if (this.vwar && this.vwar.active) { if (input.hit('KeyM')) this.app.openPanel('map', { from: 'game' }); return; }
    // in a car: only driving and the gun in your hands (E gets out, L or F the headlights)
    if (this.player.car) {
      // (not the same E press that just got you in)
      if (input.hit('KeyE') && !this.townKey && performance.now() - (this.vehicles.enteredAt || 0) > 400) this.vehicles.exit();
      else if (input.hit('KeyL') || input.hit('KeyF') || input.thit('light')) this.vehicles.toggleLights();
      if (input.hit('KeyM')) this.app.openPanel('map', { from: 'game' });
      return;
    }
    if (!this.orders.eatKeys) for (let i = 0; i < 9; i++) if (input.hit('Digit' + (i + 1))) { inv.sel = i; this.hud.dirtyHotbar = true; }
    if (input.mouse.wheel && this.scopeView.kind !== 'binoc') { inv.sel = (inv.sel + (input.mouse.wheel > 0 ? 1 : 8)) % 9; this.hud.dirtyHotbar = true; }
    if (input.hit('KeyF') || input.thit('light')) {
      this.lightOn = !this.lightOn; sfx.toggle();
      this.hud.toast(t(this.lightOn ? 'hud.lightOn' : 'hud.lightOff'));
    }
    if (input.hit('KeyI') || input.hit('Tab') || input.thit('inv')) this.app.openPanel('inventory');
    if (input.hit('KeyM')) this.app.openPanel('map', { from: 'game' });
    if (this.townKey) { /* E / tap used what you aim at (War) or a nearby action (Town Life) */ }
    else if (input.hit('KeyE') && this.useSupply()) { /* fort rations */ }
    else if (input.hit('KeyK') || input.thit('craft') || (input.hit('KeyE') && this.campfires.near(this.player.pos))) this.app.openPanel('craft');
  }

  // ------------------------------------------------------------ dig & place
  // War: the nation you fight for (your uniform in third person)
  playerNation() { return this.enemies && this.enemies.nationFor ? this.enemies.nationFor('ally') : (this.cfg.side === 'axis' ? 'de' : 'us'); }
  aim() {
    const eye = this.player.eye(this.tmpV.clone());
    if (this.thirdPerson) this.thirdPerson.aimOrigin(eye);
    const p = this.player, sv = this.scopeView;
    // the scope's breathing sway moves the point of aim too
    const yaw = p.yaw + sv.yaw, pitch = p.pitch + sv.pitch, cp = Math.cos(pitch);
    const dir = this.tmpD.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp);
    return { eye, dir };
  }
  targetRaft(eye, dir, max) {
    let best = null, bd = max;
    for (const r of this.rafts) { const d = r.hitTest(eye, dir, bd); if (d != null && d < bd) { bd = d; best = r; } }
    return best ? { raft: best, dist: bd } : null;
  }

  handleDig(dt, input) {
    const { eye, dir } = this.aim();
    const hit = this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
    const rh = this.targetRaft(eye, dir, hit ? hit.dist : REACH);
    if (hit && !rh) {
      this.highlight.visible = true;
      this.highlight.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else this.highlight.visible = false;

    const digging = (input.mouse.left || input.tdown('dig')) && !WEAPONS[this.selected()];
    if (!digging) { this.dig.key = null; this.dig.progress = 0; this.crack.visible = false; this.hud.digProgress = 0; return; }

    if (rh) { // pack up a raft
      const key = 'raft';
      if (this.dig.key !== key) { this.dig.key = key; this.dig.progress = 0; }
      this.dig.progress += dt / 1.2;
      this.hud.digProgress = this.dig.progress;
      if (this.dig.progress >= 1) {
        if (this.player.standingRaft([rh.raft])) return;
        rh.raft.dispose(); this.rafts = this.rafts.filter((r) => r !== rh.raft);
        this.give('raft', 1); sfx.breakBlock('wood'); this.hud.toast(t('hud.raftTaken'));
        this.dig.key = null; this.hud.digProgress = 0;
      }
      return;
    }
    if (!hit) { this.dig.key = null; this.crack.visible = false; this.hud.digProgress = 0; return; }
    const def = BLOCKS[hit.id];
    if (!isFinite(def.hard) || this.world.isLocked(hit.x, hit.y, hit.z)) { this.hud.digProgress = 0; return; }
    const key = hit.x + ',' + hit.y + ',' + hit.z;
    if (this.dig.key !== key) { this.dig.key = key; this.dig.progress = 0; this.dig.tick = 0; }
    let speed = BODY.digSpeed / def.hard;
    if (this.player.swimming) speed *= 0.5;
    this.dig.progress += dt * speed;
    this.dig.tick -= dt;
    if (this.dig.tick <= 0) { this.dig.tick = 0.25; sfx.dig(def.name); }
    this.hud.digProgress = this.dig.progress;
    this.crack.visible = true;
    this.crack.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    this.crack.material.map = this.crackTex[Math.min(4, Math.floor(this.dig.progress * 5))];
    if (this.dig.progress >= 1) {
      this.breakBlock(hit.x, hit.y, hit.z);
      this.dig.key = null; this.dig.progress = 0; this.crack.visible = false; this.hud.digProgress = 0;
    }
  }

  breakBlock(x, y, z) {
    const w = this.world;
    const id = w.get(x, y, z);
    const def = BLOCKS[id];
    if (id === B.LOG) { this.fellTree(x, y, z); return; }
    if (id === B.CHEST && this.town) this.town.chestBroken(x, y, z);
    if (this.town && this.town.extras) this.town.extras.onBreak(x, y, z, id);      // what was in it comes with it
    if (this.town && def.crop) { this.harvestCrop(x, y, z, def); return; }
    if (id === B.ICE) { w.set(x, y, z, B.WATER); sfx.breakBlock('stone'); this.particles.burst(x + 0.5, y + 0.8, z + 0.5, def.color, 10, 3, 0.6); return; }
    // still water: a block dug out from under water fills in place, nothing flows
    const above = w.get(x, y + 1, z);
    let sideWater = false;
    if (y < SEA) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (w.get(x + dx, y, z + dz) === B.WATER) sideWater = true;
    w.set(x, y, z, above === B.WATER || (sideWater && y === SEA - 1) ? B.WATER : B.AIR);
    if (def.drop) this.give(def.drop, 1);
    this.particles.burst(x + 0.5, y + 0.5, z + 0.5, def.color, 14, 4, 0.7);
    sfx.breakBlock(def.name);
  }

  // Town Life: digging up a crop harvests it (village fields: theft)
  harvestCrop(x, y, z, def) {
    const res = this.town.farm.harvest(x, y, z);
    this.world.set(x, y, z, B.AIR);
    this.particles.burst(x + 0.5, y + 0.4, z + 0.5, def.color, 8, 2, 0.5);
    sfx.breakBlock('leaves');
    if (!res) return;
    for (const [id, n] of res.items) { this.give(id, n); if (res.owner === 'v') this.town.stolen[id] = (this.town.stolen[id] || 0) + n; }
    if (res.owner === 'v') this.town.crime('theft', { value: 2 });
    else if (res.items.some(([id]) => !id.startsWith('seed_'))) this.town.st.harvested++;
  }

  fellTree(x, y, z) {
    const w = this.world;
    const logs = [];
    const seen = new Set();
    const stack = [[x, y, z]];
    while (stack.length && logs.length < 80) {
      const [cx, cy, cz] = stack.pop();
      const k = cx + ',' + cy + ',' + cz;
      if (seen.has(k)) continue;
      seen.add(k);
      if (w.get(cx, cy, cz) !== B.LOG) continue;
      logs.push([cx, cy, cz]);
      for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (dx || dy || dz) stack.push([cx + dx, cy + dy, cz + dz]);
      }
    }
    for (const [lx, ly, lz] of logs) {
      w.set(lx, ly, lz, B.AIR);
      this.particles.burst(lx + 0.5, ly + 0.5, lz + 0.5, BLOCKS[B.LOG].color, 5, 3, 0.8);
    }
    // the crown comes down with the trunk
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = 0;
    for (const [lx, ly, lz] of logs) { minX = Math.min(minX, lx); maxX = Math.max(maxX, lx); minZ = Math.min(minZ, lz); maxZ = Math.max(maxZ, lz); minY = Math.min(minY, ly); maxY = Math.max(maxY, ly); }
    for (let yy = minY; yy <= maxY + 3; yy++) for (let zz = minZ - 3; zz <= maxZ + 3; zz++) for (let xx = minX - 3; xx <= maxX + 3; xx++) {
      if (w.get(xx, yy, zz) === B.LEAVES) {
        w.set(xx, yy, zz, B.AIR);
        if (Math.random() < 0.15) this.particles.burst(xx + 0.5, yy + 0.5, zz + 0.5, BLOCKS[B.LEAVES].color, 3, 2, 1.2, 6);
      }
    }
    this.give('wood', logs.length);
    sfx.fell();
  }

  blockOverlapsBodies(x, y, z) {
    const p = this.player.pos, h = this.player.height;
    const hw = BODY.halfWidth;
    if (x + 1 > p.x - hw && x < p.x + hw && z + 1 > p.z - hw && z < p.z + hw && y + 1 > p.y && y < p.y + h) return true;
    for (const r of this.rafts) {
      const b = r.box();
      if (x + 1 > b.minX && x < b.maxX && z + 1 > b.minZ && z < b.maxZ && y + 1 > b.minY && y < b.maxY) return true;
    }
    return false;
  }

  // First open water-surface cell along the aim (for bridges and rafts),
  // skipping cells the player or a raft occupies. Null if solid ground is closer.
  surfaceAim(eye, dir) {
    const w = this.world;
    const solid = w.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
    const max = solid ? solid.dist : REACH;
    for (let d = 0.05; d < max; d += 0.05) {
      const x = Math.floor(eye.x + dir.x * d), y = Math.floor(eye.y + dir.y * d), z = Math.floor(eye.z + dir.z * d);
      if (w.get(x, y, z) === B.WATER && w.get(x, y + 1, z) === B.AIR && !this.blockOverlapsBodies(x, y, z)) {
        return { x, y, z, id: B.WATER, nx: 0, ny: 1, nz: 0, dist: d };
      }
    }
    return null;
  }

  handlePlace(dt, input) {
    this.placeCooldown -= dt;
    if (this.townKey) return;              // that press used what you aim at
    const want = input.mouse.rightPressed || input.thit('place') || ((input.mouse.right || input.tdown('place')) && this.placeCooldown <= 0);
    if (!want) return;
    this.placeCooldown = 0.25;
    // a ration crate or the cabin chest: right-click / USE works like E
    if ((input.mouse.rightPressed || input.thit('place')) && this.useSupply()) return;
    const item = this.selected();
    if (!item) return;
    const def = ITEMS[item];
    if (def.weapon || def.throwable || def.food || def.heal) return;  // handled by combat / handleUse
    const { eye, dir } = this.aim();
    if (item === 'flint') { this.useFlint(eye, dir); return; }
    // the fishing rod reacts to a fresh press only (cast, then reel in)
    if (item === 'rod') return;          // the rod is used through its Cast / Reel in prompt (aimuse.js)
    if (this.town && this.townUse(item, def, eye, dir)) return;
    const hit = this.surfaceAim(eye, dir) || this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
    if (def.place === 'watchtower') { this.placeWatchtower(hit); return; }
    if (def.place === 'bed') { if (this.town) this.town.placeBed(hit); return; }

    if (def.place === 'raft') {
      if (!this.has('raft')) { this.hud.toast(t('hud.cantPlace', { item: t('item.raft') })); sfx.error(); return; }
      if (!hit || hit.id !== B.WATER) { this.hud.toast(t('hud.raftNeedWater')); sfx.error(); return; }
      const cx = hit.x + 0.5, cz = hit.z + 0.5;
      if (!Raft.fits(this.world, cx, cz) || this.rafts.some((r) => Math.abs(r.x - cx) < 3 && Math.abs(r.z - cz) < 3)) {
        this.hud.toast(t('hud.raftNeedWater')); sfx.error(); return;
      }
      this.take('raft');
      this.rafts.push(new Raft(this.scene, cx, cz, this.atlas));
      sfx.splash(); this.hud.toast(t('hud.raftPlaced')); this.hud.dirtyHotbar = true;
      return;
    }
    if (def.block == null || !hit) return;
    if (!this.has(item)) { this.hud.toast(t('hud.cantPlace', { item: t('item.' + item) })); sfx.error(); return; }
    let x, y, z;
    if (hit.id === B.WATER) { x = hit.x; y = hit.y; z = hit.z; }   // bridges: build right on the water
    else { x = hit.x + hit.nx; y = hit.y + hit.ny; z = hit.z + hit.nz; }
    const cur = this.world.get(x, y, z);
    if (!this.world.inside(x, y, z) || y >= WORLD_H - 1) return;
    if (cur !== B.AIR && cur !== B.WATER && cur !== B.LEAVES) return;
    if (this.blockOverlapsBodies(x, y, z)) return;
    if (this.forts.protectedCell(x, y, z)) { this.hud.toast(t('fort.noBuild')); sfx.error(); return; }
    if (def.block !== B.TNT && this.world.overRoad(x, y, z)) { this.hud.toast(t('road.noBuild')); sfx.error(); return; }      // (War roads: only TNT)
    this.world.set(x, y, z, def.block);
    if (def.block === B.TNT && this.world.overRoad(x, y, z)) this.roadCharge(x, y, z);      // (shown on the road's surface)
    if (this.town && this.town.extras) this.town.extras.onPlace(x, y, z, def.block);
    // a door is two blocks high
    if (def.block === B.DOOR && this.world.get(x, y + 1, z) === B.AIR) this.world.set(x, y + 1, z, B.DOOR);
    if (this.campaign) this.campaign.noteBuilt(def.block);
    this.take(item);
    sfx.place();
    this.hud.dirtyHotbar = true;
  }

  // Town Life: seeds, buckets
  townUse(item, def, eye, dir) {
    const T = this.town, w = this.world;
    if (def.seed) {
      const hit = w.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
      if (T.farm.plant(hit, def.seed) !== 'ok') { this.hud.toast(t('farm.plantWhere')); sfx.error(); return true; }
      this.take(item); sfx.place(); this.hud.dirtyHotbar = true;
      return true;
    }
    if (item === 'bucket') {
      const water = this.surfaceAim(eye, dir) || w.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH, true);
      if (!water || water.id !== B.WATER) { this.hud.toast(t('farm.fillWhere')); sfx.error(); return true; }
      this.take('bucket'); this.give('bucket_water', 1, true); sfx.splash(); this.selectItem('bucket_water');
      return true;
    }
    if (item === 'bucket_water') {
      const hit = w.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
      if (!hit) return true;
      const y = BLOCKS[hit.id].crop ? hit.y : hit.y + 1;
      const n = T.farm.water(hit.x, y, hit.z);
      if (!n) { this.hud.toast(t('farm.waterWhere')); sfx.error(); return true; }
      this.take('bucket_water'); this.give('bucket', 1, true); sfx.splash(); this.selectItem('bucket');
      this.particles.burst(hit.x + 0.5, y + 0.3, hit.z + 0.5, [0.4, 0.55, 0.7], 10, 2, 0.5);
      this.hud.toast(t('farm.watered', { n }));
      return true;
    }
    return false;
  }
  // keep the same hotbar slot when an item turns into another (full/empty bucket)
  selectItem(id) {
    const inv = this.inv, i = inv.sel, other = inv.hotbar.indexOf(id);
    if (other >= 0 && other !== i) inv.hotbar[other] = null;
    inv.hotbar[i] = id; this.hud.dirtyHotbar = true;
  }

  // Flint and steel: light a campfire from 3 wood (firewood) on solid ground.
  useFlint(eye, dir) {
    const hit = this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
    // light a TNT crate: instant, but you have to be right next to it
    if (hit && hit.id === B.TNT) {
      this.explosives.igniteTNT(hit.x, hit.y, hit.z, 4, 'player');
      this.vm.doSwing(); this.hud.toast(t('hud.tntLit'), 'warn');
      return;
    }
    if (!hit || hit.ny !== 1) { this.hud.toast(t('hud.fireWhere')); sfx.error(); return; }
    const x = hit.x, y = hit.y + 1, z = hit.z;
    if (this.world.get(x, y, z) !== B.AIR || hit.id === B.WATER || hit.id === B.WIRE) { this.hud.toast(t('hud.fireWhere')); sfx.error(); return; }
    // inside a fort the only thing you may place is a campfire (for crafting)
    if (this.forts.protectedCell(x, y, z) && !this.forts.interiorCell(x, y, z)) { this.hud.toast(t('fort.noBuild')); sfx.error(); return; }
    if (!this.has('wood', 3)) { this.hud.toast(t('hud.fireWood')); sfx.error(); return; }
    this.take('wood', 3);
    this.world.set(x, y, z, B.CAMPFIRE);
    this.vm.doSwing();
    sfx.ignite();
    this.particles.burst(x + 0.5, y + 0.3, z + 0.5, [1, 0.7, 0.3], 10, 2, 0.5, 4);
    this.hud.toast(t('hud.fireLit'));
    this.hud.dirtyHotbar = true;
  }

  // A small wooden lookout: corner ladder trunk, platform, half railing.
  placeWatchtower(hit) {
    if (!hit || hit.ny !== 1 || hit.id === B.WATER) { this.hud.toast(t('hud.towerWhere')); sfx.error(); return; }
    if (!this.has('watchtower')) { this.hud.toast(t('hud.cantPlace', { item: t('item.watchtower') })); sfx.error(); return; }
    const w = this.world, cx = hit.x, by = hit.y + 1, cz = hit.z;
    if (this.forts.protectedCell(cx, by, cz) || this.forts.protectedCell(cx + 1, by, cz + 1) || this.forts.protectedCell(cx - 1, by, cz - 1)) { this.hud.toast(t('fort.noBuild')); sfx.error(); return; }
    for (let y = by; y <= by + 6; y++) for (let z = cz - 1; z <= cz + 1; z++) for (let x = cx - 1; x <= cx + 1; x++) {
      const b = w.get(x, y, z);
      if (!w.inside(x, y, z) || (b !== B.AIR && b !== B.LEAVES) || this.blockOverlapsBodies(x, y, z)) { this.hud.toast(t('hud.towerSpace')); sfx.error(); return; }
    }
    for (let y = by; y <= by + 4; y++) w.set(cx - 1, y, cz - 1, B.LADDER);       // ladder up the corner
    for (const [x, z] of [[cx + 1, cz - 1], [cx - 1, cz + 1], [cx + 1, cz + 1]]) for (let y = by; y < by + 4; y++) w.set(x, y, z, B.WOOD);
    for (let z = cz - 1; z <= cz + 1; z++) for (let x = cx - 1; x <= cx + 1; x++) if (!(x === cx - 1 && z === cz - 1)) w.set(x, by + 4, z, B.WOOD);
    for (const [x, z] of [[cx + 1, cz - 1], [cx + 1, cz], [cx + 1, cz + 1], [cx, cz + 1], [cx - 1, cz + 1]]) w.set(x, by + 5, z, B.WOOD);
    this.take('watchtower');
    sfx.place(); this.hud.dirtyHotbar = true;
  }

  // Eating (food) and medkits: hold the use button.
  handleUse(dt, input) {
    const id = this.selected();
    const def = ITEMS[id];
    const holding = input.mouse.right || input.tdown('place');
    if (!def || !(def.food || def.heal) || !holding || !this.has(id)) {
      if (this.use.t > 0) this.hud.digProgress = 0;
      this.use.t = 0; return;
    }
    const total = def.heal ? 1.6 : 1.2;
    if (this.use.t === 0) { if (def.food) sfx.eat(); this.vm.doSwing(); }
    this.use.t += dt;
    this.hud.digProgress = this.use.t / total;
    if (this.use.t >= total) {
      this.use.t = 0; this.hud.digProgress = 0;
      this.take(id);
      const p = this.player;
      if (def.food) {
        p.hunger = Math.min(100, p.hunger + def.food);
        if (p.hunger > 20) this.hungerStage = 0;
        this.hud.toast(t(id === 'meat_raw' ? 'hud.ateRaw' : 'hud.ate'));
      } else {
        p.health = Math.min(100, p.health + def.heal); this.injury.stopBleeding();
        sfx.heal(); this.hud.toast(t('hud.healed'));
      }
      this.hud.dirtyHotbar = true;
    }
  }

  updateHunger(dt) {
    const p = this.player;
    const rate = 100 / (HUNGER_DAYS * DAY_SECONDS) * (p.running ? 1.5 : 1);
    p.hunger = Math.max(0, p.hunger - rate * dt);
    if (p.hunger < 20 && this.hungerStage < 1) { this.hungerStage = 1; this.hud.toast(t('hud.veryHungry'), 'warn'); sfx.warn(); }
    if (p.hunger <= 0) {
      if (this.hungerStage < 2) { this.hungerStage = 2; this.hud.toast(t('hud.sick'), 'warn'); sfx.warn(); }
      // sick from hunger: about one more in-game day before it kills
      p.health -= 100 / DAY_SECONDS * dt;
      if (p.health <= 0) this.die('starve');
    } else if (p.hunger > 50 && p.health < 100) {
      p.health = Math.min(100, p.health + 0.35 * dt); // slow recovery when fed
    }
  }

  // Where the player comes back: an allied fort; with allies but no forts,
  // a random spot with 4-5 allies; alone, the cabin (spawn point).
  respawn() {
    const p = this.player;
    p.vel.set(0, 0, 0); p.chute = false;
    if (this.cfg.sub === 'allies') {
      const own = this.forts.list.filter((f) => f.owner === 'ally');
      if (own.length) {
        const f = own[Math.floor(Math.random() * own.length)];
        p.pos.set(f.cx + 0.5, f.base, f.cz + 0.5);
        return;
      }
      const at = this.enemies.farSpot(50, 'ally') || this.world.spawn;
      p.pos.set(at.x, at.y, at.z);
      this.enemies.rallyAround(p.pos, 4 + Math.floor(Math.random() * 2));
      this.hud.toast(t('hud.regroup'), 'warn');
      return;
    }
    // alone: wake up beside the cabin bed
    const s = this.cabin.on ? this.cabin.bedSpot() : this.world.spawn;
    p.pos.set(s.x, s.y, s.z);
  }

  // enemies landing by land or sea: an alert with their direction; a mark on the radar's rim for a while
  warnLanding(x, z) {
    const p = this.player.pos, a = Math.atan2(x - p.x, -(z - p.z)), i = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
    const DIRS = ['dir.n', 'dir.ne', 'dir.e', 'dir.se', 'dir.s', 'dir.sw', 'dir.w', 'dir.nw'];
    (this.landings || (this.landings = [])).push({ x, z, until: performance.now() + 30000 });
    this.hud.alert(t('land.incoming', { dir: t(DIRS[i]) }));
  }
  // TNT set on a road: the block sits under the smooth surface, so a charge is shown on top of it
  roadCharge(x, y, z) {
    const s = this.world.roadSurface(x + 0.5, z + 0.5);
    if (s == null) return;
    const geo = new THREE.BoxGeometry(0.8, 0.8, 0.8);
    const m = new THREE.Mesh(geo, [0, 1, 2, 3, 4, 5].map((i) => new THREE.MeshLambertMaterial({ color: i === 2 || i === 3 ? 0x7a2a1e : 0xb43424 })));
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.16, 0.82), new THREE.MeshLambertMaterial({ color: 0x2a2420 })); m.add(band);
    m.position.set(x + 0.5, s + 0.4, z + 0.5); this.scene.add(m);
    (this.roadCharges || (this.roadCharges = [])).push({ m, x, y, z });
  }
  updateRoadCharges() {
    if (!this.roadCharges || !this.roadCharges.length) return;
    for (const c of this.roadCharges.slice()) if (this.world.get(c.x, c.y, c.z) !== B.TNT) { c.m.removeFromParent(); this.roadCharges = this.roadCharges.filter((q) => q !== c); }
  }

  // Ration crates in the player's own forts: unlimited food.
  useSupply(at = null) {
    const { eye, dir } = this.aim();
    const hit = at || this.world.raycast(eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, REACH);
    if (!hit || hit.id !== B.SUPPLY) return false;
    if (this.cabin.isChest(hit.x, hit.y, hit.z)) { this.app.openPanel('chest'); return true; }
    const f = this.forts.fortAt(new THREE.Vector3(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5));
    if (!f || f.owner !== 'ally') { this.hud.toast(t('fort.notYours')); sfx.error(); return true; }
    this.supplyT = 0;                  // the HQ's food storeroom never runs out (and never makes you wait)
    this.give('meat_cooked', 2);
    this.player.hunger = 100;
    sfx.done();
    return true;
  }

  // Solid things the player collides with besides blocks.
  obstacles() {
    const tank = this.enemies && this.enemies.tank;
    const o = tank ? [...this.rafts, tank] : this.rafts;
    // Town Life: beds, tables, sofas and cupboards nearby are solid
    return this.town && this.town.furniture ? o.concat(this.town.furniture.obstacles(this.player.pos)) : o;
  }

  // Lit TNT: approaching it is risky; touching it (staying next to it)
  // pulls the wires and defuses it.
  updateDefuse(dt) {
    const p = this.player.pos;
    this.defusing = null;
    for (const l of this.explosives.lit.values()) {
      if (l.owner === 'chain' || l.owner === 'shot') continue;
      const d = Math.hypot(l.x + 0.5 - p.x, l.z + 0.5 - p.z);
      if (Math.abs(l.y - p.y) > 2.5) continue;
      if (d < 5 && !l.rolled) { l.rolled = true; if (l.owner === 'enemy' && Math.random() < 0.15) l.t = Math.min(l.t, 0.35); }
      if (d < 1.6) {
        l.defuse += dt;
        this.defusing = l;
        if (l.defuse >= 1.3) {
          this.explosives.unlight(this.world.idx(l.x, l.y, l.z));
          sfx.defuse(); this.hud.toast(t('hud.defused'));
        }
        break;
      } else l.defuse = 0;
    }
    this.hud.defuseProgress = this.defusing ? this.defusing.defuse / 1.3 : 0;
  }
  onEnemyTNT(x, y, z) {
    if (Math.hypot(x - this.player.pos.x, z - this.player.pos.z) < 40) {
      // danger: alarm tone, on-screen warning, flashing radar marker (no voices)
      this.hud.toast(t('hud.tntWarn'), 'warn'); this.hud.alert(t('hud.tntWarn')); sfx.alert();
    }
  }

  // ------------------------------------------------------------------ crafting
  // Crafting needs a lit campfire nearby.
  craftFire() { return this.campfires.near(this.player.pos); }
  hasMaterials(r) { return Object.entries(r.needs).every(([id, n]) => this.has(id, n)); }
  canCraft(r) { return !r.later && !!this.craftFire() && this.hasMaterials(r); }
  recipes() { return recipesFor(this.townMode); }
  startCraft(r) {
    if (this.craft) { this.hud.toast(t('craft.busy')); sfx.error(); return false; }
    if (this.player.car) { this.hud.toast(t('car.noCraft')); sfx.error(); return false; }
    if (r.id === 'car' && (!this.vehicles || !this.vehicles.canAdd())) { this.hud.toast(t('car.cap'), 'warn'); sfx.error(); return false; }
    if (!this.canCraft(r)) { sfx.error(); return false; }
    for (const [id, n] of Object.entries(r.needs)) this.take(id, n);
    const fire = this.craftFire();
    const at = fire === true ? this.player.pos.clone() : new THREE.Vector3(fire.x + 0.5, fire.y, fire.z + 0.5);
    this.craft = { r, t: 0, total: r.time, at, tick: 0 };
    this.hud.dirtyHotbar = true;
    return true;
  }
  updateCraft(dt) {
    const c = this.craft;
    if (!c) return;
    const fireGone = !this.campfires.near(c.at, 0.8);
    if (Math.hypot(this.player.pos.x - c.at.x, this.player.pos.z - c.at.z) > CRAFT_RANGE || fireGone) {
      for (const [id, n] of Object.entries(c.r.needs)) this.give(id, n, true); // materials returned
      this.craft = null; this.hud.toast(t('hud.craftCancel')); sfx.error(); return;
    }
    c.t += dt;
    c.tick -= dt;
    if (c.tick <= 0) { c.tick = 0.6; sfx.craftTick(); }
    if (c.t >= c.total) {
      if (c.r.id === 'car') {
        // a car is not carried: it rolls out next to the fire
        if (!this.vehicles.spawnAt(c.at)) { for (const [id, n] of Object.entries(c.r.needs)) this.give(id, n, true); this.hud.toast(t('car.noRoom'), 'warn'); sfx.error(); this.craft = null; return; }
        this.hud.toast(t('car.built'), 'pick'); sfx.done(); this.craft = null; return;
      }
      this.give(c.r.id, c.r.out || 1, true);
      this.hud.toast(t('hud.crafted', { item: t('item.' + c.r.id) }));
      sfx.done();
      this.craft = null;
    }
  }

  damage(n, cause = 'hurt', from = null, opts = {}) {
    if (this.dead || this.dying || n <= 0) return;
    if (cause === 'combat') this.shotAtT = performance.now();       // (shot at: the radar shows the enemy for a while, minimap.js)
    if (this.player.car && cause === 'combat') n = this.vehicles.absorb(n);     // the car takes most of it
    if (this.vwar && this.vwar.active) {                                       // your tank or plane takes it
      n = this.vwar.absorb(n, cause);
      if (n <= 0) return;
      this.player.health = Math.max(0, this.player.health - n); this.hud.flash();
      if (this.player.health <= 0) this.vwar.lose();
      return;
    }
    n *= 1 - this.armor();
    if (this.powers) n *= this.powers.damageMul();        // (Siege: Iron skin)
    this.player.health = Math.max(0, this.player.health - n);
    this.hud.flash();
    if (from) {
      const ang = Math.atan2(-(from.x - this.player.pos.x), -(from.z - this.player.pos.z)) - this.player.yaw;
      this.hud.damageFrom(ang);
    }
    this.lastHit = { cause, x: from ? from.x : null, z: from ? from.z : null };     // (how the death fall goes: see die())
    this.injury.hit(n, from, { heavy: opts.heavy || cause === 'fall' || n >= 20, bleed: opts.bleed || cause === 'combat' || cause === 'shot' });
    if (this.player.health <= 0) this.die(cause);
  }

  // Death rules. Starving alone ends the game; starving with allies costs one
  // weapon; any other death loses every carried weapon.
  // knocked to the ground for a moment (no button mashing: you get up by yourself)
  knockDown(sec = 1, from = null) {
    if (this.dying || this.player.riding || this.player.car) return;
    this.knockT = this.knockLen = sec;
    this.knockRoll = (from && ((from.x - this.player.pos.x) * Math.cos(this.player.yaw) - (from.z - this.player.pos.z) * Math.sin(this.player.yaw)) > 0 ? -1 : 1) * 0.55;
    this.player.vel.set(0, 0, 0); this.scopeView.close();
  }
  // Every death starts with the slow-motion fall (see injury.js); then dieNow.
  die(cause) {
    if (this.dead || this.dying) return;
    this.inv.counts.gasmask = 0; this.hud.dirtyHotbar = true;      // (a gas mask is lost when you die: make another at a campfire)
    if (this.player.car) this.vehicles.exit(true);
    if (this.player.riding && this.horses) this.horses.dismount(true);
    this.scopeView.close();
    this.player.vel.set(0, 0, 0);
    // the fall, as in the films: shot from in front you are thrown back, from
    // behind you pitch forward; killed by an animal you sink to your knees first,
    // then go down on your back or your chest
    const H = this.lastHit || {}, p = this.player.pos;
    let back = true;
    if (H.x != null) back = (-Math.sin(this.player.yaw) * (H.x - p.x) - Math.cos(this.player.yaw) * (H.z - p.z)) >= 0;   // the blow came from in front
    const animal = cause === 'wolf' || cause === 'bear';
    this.dying = { t: 0, cause, back, knees: animal || cause === 'starve' || cause === 'hunger' };
    if (this.thirdPerson) this.thirdPerson.deathThird = !!this.thirdPerson.on;    // die in third person: see your body fall
    this.injury.startDeath();
  }
  dieNow(cause) {
    if (this.dead) return;
    this.stats.deaths = (this.stats.deaths || 0) + 1;
    const alone = this.cfg.sub === 'alone';
    if (this.town) { this.scopeView.close(); this.craft = null; this.breath = AIR; this.town.onDeath(cause); return; }
    if (this.record) { const L = this.net && this.net.lastBy && performance.now() - this.net.lastBy.at < 12000 ? this.net.lastBy : null; this.record.died(cause, L && L.id ? Object.assign({ player: true }, L.how || {}) : null); }    // (War: points off, by how)
    if (cause === 'starve' && alone) { this.flushStats(); this.dead = true; this.app.gameOver(); return; }
    if (this.mission) this.mission.playerDied();
    if (this.battle) { this.battle.playerDied(); this.player.health = 100; return; }
    this.stats.aloneSince = this.time;
    this.inv.counts.scuba = 0;          // scuba gear is lost every time you are defeated
    const carried = WEAPON_IDS.filter((w) => this.inv.counts[w] > 0);
    let lost = [];
    if (cause === 'starve') {
      if (carried.length) { const w = carried[Math.floor(Math.random() * carried.length)]; this.inv.counts[w]--; lost = [w]; }
      this.player.hunger = 20; this.hungerStage = 0;      // (starved: just enough to go and find food; any other death keeps your hunger as it was)
    } else {
      for (const w of carried) this.inv.counts[w] = 0;
      lost = carried;
    }
    this.respawn();
    if (this.net && this.net.mode === 'war') { this.net.died({}, this.player.pos); if (!this.net.ownHq()) this.net.giveKit(); }      // (online: the kill goes round; no HQ, so your kit back)
    this.player.health = 100; this.breath = AIR;
    this.scopeView.close();
    this.enemies.playerDied();
    this.craft = null;
    this.hud.dirtyHotbar = true;
    this.hud.bigMessage(t(cause === 'starve' ? 'hud.diedStarve' : 'hud.died'),
      lost.length ? t('hud.lostWeapons', { list: lost.map((w) => t('item.' + w)).join(', ') }) : '');
  }

  // ----------------------------------------------------------------- saving
  // Under water: blue tint (HUD), short murky view, bubbles, muffled sound.
  underwaterFx(dt, under) {
    if (!this.scene.fog) this.scene.fog = new THREE.Fog(0x1d4656, 1e5, 2e5);   // invisible until you dive
    const f = this.scene.fog;
    if (under !== this.wasUnder) {
      this.wasUnder = under;
      setMuffled(under);
      if (under) { f.near = 0.5; f.far = 20; } else { f.near = 1e5; f.far = 2e5; }
    }
    if (under) {
      f.color.setRGB(0.07 + 0.08 * this.sky.daylight, 0.18 + 0.14 * this.sky.daylight, 0.24 + 0.16 * this.sky.daylight);
      this.bubbleT = (this.bubbleT || 0) - dt;
      if (this.bubbleT <= 0) {
        this.bubbleT = this.has('scuba') ? 0.35 : 0.8;
        const e = this.player.eye(this.tmpV.clone()), d = this.player.lookDir(this.tmpD.clone());
        this.particles.burst(e.x + d.x * 0.8, e.y - 0.25, e.z + d.z * 0.8, [0.75, 0.88, 0.95], 3, 0.4, 0.9, -6);
      }
    }
  }

  // push this world's progress into the lifetime statistics
  flushStats() {
    if (this.town) return;            // Town Life keeps its own statistics
    const f = this.statsFlushed, s = this.stats, d = {};
    for (const k of ['fortsCaptured', 'fortsLost', 'enemies', 'animals', 'countries', 'battles', 'played']) d[k] = (s[k] || 0) - (f[k] || 0);
    d.days = Math.max(0, this.time - (f.time || 0));
    const maxes = this.cfg.sub === 'alone' ? { longestAlone: this.time - (s.aloneSince || 0) } : {};
    addStats(this.cfg.difficulty, d, maxes);
    this.statsFlushed = { ...this.stats, time: this.time };
  }
  missionEnded(result) {
    this.flushStats();
    if (result.ok) recordMission(this.cfg.difficulty, this.mission.id, result.medal);
    sfx[result.ok ? 'done' : 'warn']();
    this.app.saveGame(true);
    this.app.openPanel('missionEnd', result);
  }

  toSave() {
    if (this.town) return this.town.toSave();
    const p = this.player;
    return {
      v: SAVE_FORMAT, id: this.save.id, name: this.save.name, created: this.save.created, updated: Date.now(),
      cfg: this.cfg, time: this.time, weather: this.weather,
      player: { x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw, pitch: p.pitch, health: p.health, hunger: p.hunger },
      inv: this.inv, stats: this.stats, pickups: this.pickups.toSave(),
      forts: this.forts.toSave(), followers: this.enemies.followers().length, vets: this.enemies.followers().map((f) => f.vet || 0),
      rafts: this.rafts.map((r) => ({ x: r.x, z: r.z })), cars: this.vehicles ? this.vehicles.toSave() : undefined,
      edits: this.world.serializeEdits(), cabin: this.cabin.toSave(), mission: this.mission ? this.mission.toSave() : null,
      campaign: this.campaign ? this.campaign.state : undefined, worlds: this.save.worlds || {},
    };
  }

  render(renderer) { renderer.render(this.scene, this.camera); if (!this.vm.hidden) this.vm.render(renderer); }

  resize() { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); this.vm.resize(); }

  dispose() {
    setRain(0);
    paintLand(null); this.scene.fog = null;
    if (this.horses) this.horses.dispose();
    if (this.vehicles) this.vehicles.dispose();
    if (this.vwar) this.vwar.dispose();
    if (this.paratroops) this.paratroops.dispose();
    if (this.camp) this.camp.dispose();
    if (this.trucks) this.trucks.dispose();
    if (this.roadMesh) { this.roadMesh.removeFromParent(); this.roadMesh.geometry.dispose(); this.roadMesh.material.dispose(); }
    for (const c of this.roadCharges || []) c.m.removeFromParent();
    if (this.campaign) this.campaign.dispose();
    if (this.town) this.town.dispose();
    this.bubbles.dispose(); if (this.aimUse) this.aimUse.dispose();
    document.body.classList.remove('townlife');
    for (const ch of this.chunks.values()) for (const k of ['solid', 'water']) if (ch[k]) ch[k].geometry.dispose();
    this.rafts.forEach((r) => r.dispose());
    this.animals.dispose(); this.injury.dispose(); this.fishing.dispose(); if (this.thirdPerson) this.thirdPerson.dispose(); this.pickups.dispose(); this.campfires.dispose(); this.combat.dispose();
    this.explosives.dispose(); this.enemies.dispose(); this.forts.dispose(); this.cabin.dispose(); document.body.classList.remove('scoped');
    this.world.onSet = null;
    if (this.powers) { this.powers.dispose(); this.powers = null; }
    this.tex.dispose(); this.matSolid.dispose(); this.matWater.dispose();
    this.crackTex.forEach((x) => x.dispose());
    this.hud.dispose();
  }
}

export { RECIPES };
