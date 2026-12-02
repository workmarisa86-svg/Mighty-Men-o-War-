// App bootstrap: renderer, menus, game lifecycle and the main loop.
import * as THREE from 'three';
import { GAME_VERSION, SAVE_FORMAT, QUALITY, WAR_SIZE, TOWN_SIZE, TOWN_LAYOUT } from './config.js';
import { loadSettings, saveSettings, readSave, writeSave, deleteSave, loadTown, deleteTown, townNewStory, loadSiege, deleteSiege } from './storage.js';
import { M, loadMode, loadWar } from './modes.js';
import { BATTLE, COUNTRY, WEATHER, LANDS } from './countries.js';
import { startFolk, stopFolk, setFolk } from './folk.js';
import { setLang, setDevice, t, applyI18n, onLang } from './i18n.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { Game } from './game.js';
import { Net } from './net.js';
import { initAudio, setVolume, sfx } from './audio.js';
import { startMusic, stopMusic, setMusic, preloadMusic } from './music.js';

class App {
  constructor() {
    this.version = GAME_VERSION;
    this.settings = loadSettings();
    this.townNewStory = townNewStory();       // once: the old Town Life world is cleared for a new story
    onLang(() => applyI18n());
    // phones/tablets and computers get their own control descriptions
    setDevice(matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window ? 'touch' : 'pc');
    setLang(this.settings.lang);
    document.body.classList.add('tb-' + (this.settings.touchSize || 'm'));
    this.canvas = document.getElementById('game');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x14160f);
    this.input = new Input(this.canvas, document.getElementById('touch'));
    this.input.onUnlock = () => { if (this.game && !this.game.paused && !this.game.overlay) this.pause(); };
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement === this.canvas && this.game) { this.game.paused = false; this.ui.hide(); }
    });
    this.ui = new UI(this);
    this.game = null;
    this.applySettings();
    this.ui.show('start');
    // an invite link (?join=CODE&from=Name): straight to "Ana invites you", no code to type
    try {
      const q = new URLSearchParams(location.search), code = q.get('join'), from = (q.get('from') || '').slice(0, 16);
      if (code && /^[A-Za-z]{4}$/.test(code)) {
        q.delete('join'); q.delete('from');
        history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : ''));         // (a reload doesn't ask again)
        this.ui.show('netinvited', { code: code.toUpperCase(), from });
      }
    } catch { /* an odd link: the start screen */ }

    addEventListener('resize', () => this.resize());
    // the menu music downloads after the page (and the splash art) have loaded
    addEventListener('load', () => setTimeout(() => preloadMusic(), 300));
    // audio may only start after the first tap or click; menu music then fades in
    addEventListener('pointerdown', () => { initAudio(); setMusic(this.settings.music, this.settings.musicMute); setFolk(this.settings.music, this.settings.musicMute); if (!this.game) this.menuMusic(); }, { capture: true });
    addEventListener('keydown', (e) => {
      initAudio();
      if (!this.game) return;
      if (this.game.overlay && (e.code === 'Escape' || (e.code === 'KeyI' && this.game.overlay === 'inventory') || (e.code === 'KeyK' && this.game.overlay === 'craft') || (e.code === 'KeyQ' && this.game.overlay === 'orders'))) {
        e.preventDefault(); this.closePanel();
      } else if (this.game.overlay === 'orders' && this.ui.orderKeys) this.ui.orderKeys(e.code);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.game) { this.saveGame(true); if (!this.game.paused) this.pause(); }
    });
    addEventListener('pagehide', () => { if (this.game) this.saveGame(true); });
    this.resize();
    this.last = performance.now();
    requestAnimationFrame((t) => this.loop(t));
  }

  applySettings() {
    saveSettings(this.settings);
    setVolume(this.settings.volume);
    setMusic(this.settings.music, this.settings.musicMute);
    setFolk(this.settings.music, this.settings.musicMute);
    const q = QUALITY[this.settings.quality] || QUALITY.medium;
    this.resAuto = { win: 0, frames: 0, good: 0 };
    this.res = this.resTarget();
    this.renderer.setPixelRatio(this.res);
    applyI18n();
    document.body.classList.remove('tb-s', 'tb-m', 'tb-l'); document.body.classList.add('tb-' + (this.settings.touchSize || 'm'));
    if (this.game) { this.game.settings = this.settings; this.game.quality = q; this.game.hud.dirtyHotbar = true; this.game.queueTimer = 0; this.game.hud.minimap.applySettings(); }
  }

  // Sharpness: how many pixels the 3D view is drawn with, as a share of the
  // screen's own (phones have 2 to 3 per point). Sharp is the screen's full
  // detail (up to 2x), Balanced about 1.3x, Fast 0.85x (blurrier, lightest).
  // Auto starts sharp and lowers it only while the frame rate drops below
  // about 40 fps, raising it again when there is room.
  resMax() { return Math.min(2, window.devicePixelRatio || 1); }
  resTarget() {
    const m = this.resMax(), r = this.settings.res || 'auto';
    if (r === 'sharp') return m;
    if (r === 'balanced') return Math.min(m, 1.3);
    if (r === 'fast') return Math.min(m, 0.85);
    return Math.min(m, this.input.touch ? 1.6 : m);            // auto: a sharp start, then adapt
  }
  adaptRes(dt) {
    if ((this.settings.res || 'auto') !== 'auto' || !this.game || this.game.paused || this.inTravel) return;
    const A = this.resAuto; A.win += dt; A.frames++;
    if (A.win < 1.5) return;
    const fps = A.frames / A.win; A.win = 0; A.frames = 0;
    let r = this.res;
    if (fps < 40) { r = Math.max(0.7, r - (fps < 28 ? 0.25 : 0.15)); A.good = 0; }      // too slow: fewer pixels
    else if (fps > 55 && ++A.good >= 3 && r < this.resMax()) { r = Math.min(this.resMax(), r + 0.1); A.good = 0; }   // room to spare: sharper
    if (Math.abs(r - this.res) > 0.01) { this.res = r; this.renderer.setPixelRatio(r); }
  }

  // menus: the War music, except on the Town Life menu (folk tunes)
  menuMusic() {
    const town = this.ui.current && this.ui.current.name === 'town';
    if (town) { stopMusic(); startFolk(); } else { stopFolk(); startMusic(); }
  }

  // Town Life: one persistent world (no save slots)
  startTown(fresh = false) {
    if (fresh) deleteTown();
    const L = fresh ? null : loadTown();
    this.townRebuilt = false;
    if (L && (L.state.layout || 1) < TOWN_LAYOUT) {
      // an older town layout: keep coins, honor, belongings and stats; the
      // world, the farm, the people and where you stand are made anew
      const s = L.state, tw = s.town || {};
      L.state = { v: s.v, layout: TOWN_LAYOUT, seed: s.seed, time: s.time, weather: s.weather, inv: s.inv, stats: s.stats,
        town: { money: tw.money, honor: tw.honor, bounty: 0, st: tw.st, livestock: (tw.livestock || []).map((a) => ({ type: a.type })) } };
      L.edits = null; this.townRebuilt = true;
    }
    const cfg = { mode: 'town', sub: 'town', difficulty: 'medium', timeMode: 'cycle', gameType: 'open', size: TOWN_SIZE, seed: L ? L.state.seed : (Math.random() * 2 ** 31) | 0 };
    const save = L ? Object.assign({ id: 'town', name: 'Town Life' }, L.state, { cfg, edits: L.edits }) : { id: 'town', name: 'Town Life', cfg };
    this.townRestored = !!(L && L.restored);
    stopFolk();
    this.startGame(save);
  }

  // Siege: a fresh Town Life map, never saved (your Town Life game is left alone)
  // (fresh: a new Siege; otherwise the saved one, if there is one)
  startSiege(fresh = false) {
    if (fresh) deleteSiege();
    const L = fresh ? null : loadSiege();
    const cfg = { mode: 'town', sub: 'town', siege: true, difficulty: 'medium', timeMode: 'cycle', gameType: 'open', size: TOWN_SIZE, seed: L ? L.state.seed : (Math.random() * 2 ** 31) | 0 };
    this.townRebuilt = false; this.townRestored = false;
    stopFolk();
    this.startGame(L ? Object.assign({ id: 'siege', name: 'Siege' }, L.state, { cfg, edits: L.edits }) : { id: 'siege', name: 'Siege', cfg });
  }

  // Online (Siege): you host your Siege (a code for your friends), or join a friend's with theirs
  // (War: a new battle world made for playing together, co-op or versus; never a saved campaign)
  async hostOnline({ name, pvp, mode = 'siege', coop = true, battle = null, side = 'allies' }) {
    if (this.net) { this.net.close(); this.net = null; }
    const net = new Net(this);
    const code = await net.startHost({ name, pvp, mode, coop });
    this.net = net;
    if (mode === 'war') await this.newGame(battle === 'open' ? { side, difficulty: 'medium', name: t('net.onlineWorld'), gameType: 'open' } : { side, difficulty: 'medium', name: 'Online', gameType: 'battle', battle });
    else this.startSiege(false);
    return code;
  }
  async joinOnline({ name, code }) {
    if (this.net) { this.net.close(); this.net = null; }
    const net = new Net(this);
    try {
      const m = await net.startJoin({ name, code });
      this.net = net;
      if (m.mode === 'war') {
        // a friend's battle: the same world, on your team's side
        await loadWar();
        stopFolk();
        const other = (s) => (s === 'axis' ? 'allies' : 'axis'), side = m.team === 'enemy' ? other(m.cfg.side) : m.cfg.side, now = Date.now();
        await this.startGame({ v: SAVE_FORMAT, id: m.cfg.gameType === 'battle' ? 'battle' : 'online-world', name: 'Online', created: now, updated: now, followers: 0, cfg: Object.assign({}, m.cfg, { side }), edits: m.edits,
          player: { x: m.spawn.x, y: m.spawn.y, z: m.spawn.z, yaw: 0, pitch: 0, health: 100, hunger: 100 } });
        return;
      }
      const cfg = { mode: 'town', sub: 'town', siege: true, difficulty: 'medium', timeMode: 'cycle', gameType: 'open', size: TOWN_SIZE, seed: m.save.seed };
      this.townRebuilt = false; this.townRestored = false;
      stopFolk();
      await this.startGame(Object.assign({ id: 'siege-online', name: 'Online' }, m.save, { cfg, edits: m.edits }));
    } catch (e) { net.close(); this.net = null; throw e; }
  }
  // (guest, online open world) the host left for another country: the same trip here
  async netTravel(m) {
    const net = this.net;
    if (!net || !net.guest) return;
    const g = this.game;
    // what you carry, your health and hunger come with you on the trip
    const keep = g ? { inv: JSON.parse(JSON.stringify(g.inv)), health: Math.max(1, g.player.health), hunger: g.player.hunger } : null;
    if (g && !g.net) { try { writeSave(g.toSave()); } catch { /* (your own War, kept as it is) */ } }
    net.leaveMap();
    if (g) { g.dispose(); this.game = null; }
    document.body.classList.remove('ingame'); this.input.enabled = false; this.input.exitLock(); this.ui.hide();
    const other = (s) => (s === 'axis' ? 'allies' : 'axis'), side = net.team === 'enemy' ? other(m.cfg.side) : m.cfg.side, now = Date.now();
    net.spawn = null; net.arrived = null;
    // the same trip as the host: the film (it ends when the host lands), then you arrive together
    this.inNetTravel = true;
    try { await this.travelScene({ by: m.by === 'boat' ? 'boat' : 'plane', to: m.cfg.country, side, n: 1, tod: 0.3, dateText: M.warDate ? M.warDate(m.time || 0) : '', weather: WEATHER[COUNTRY[m.cfg.country].climate] }); } catch { /* no film: straight on */ }
    this.inNetTravel = false;
    if (!net.arrived) this.ui.show('loading', { town: false });
    await new Promise((res) => { const tick = () => (net.arrived || this.net !== net ? res() : setTimeout(tick, 200)); tick(); });
    if (this.net !== net) return;
    const a = net.arrived, at = { x: a.x + 2, y: a.y, z: a.z + 2 };
    await this.startGame({ v: SAVE_FORMAT, id: 'online-world', name: 'Online', created: now, updated: now, followers: 0, cfg: Object.assign({}, m.cfg, { side }), edits: m.edits,
      inv: keep ? keep.inv : undefined,
      player: { x: at.x, y: at.y, z: at.z, yaw: 0, pitch: 0, health: keep ? keep.health : 100, hunger: keep ? keep.hunger : 100 } });
    net.snapT = 0;
    const g2 = this.game;
    if (!g2) return;
    if (!net.ownHq()) net.giveKit();               // (your side holds no HQ here, so no armory: you get your kit)
    // by plane: you jump beside the host (they are on their way down too); by boat or to HQ: beside them on the ground
    if (a.chute && g2.paratroops && net.team === 'ally') g2.paratroops.playerJump(at.x, at.z);
    else if (net.team === 'ally') net.placeSafe(at);
    else net.snapT = 60;                          // (versus, the other side: your own HQ)
  }
  // (a friend) the host left and you stayed: this country becomes your own War, offline
  async netStay() {
    const g = this.game;
    if (!g) { this.stopOnline(); return; }
    const s = g.toSave(), now = Date.now();
    Object.assign(s, { id: 'w' + now.toString(36), name: t('net.keptWar', { name: t('cname.' + g.cfg.country) }), created: now, updated: now, followers: 0, vets: [] });
    // still linked to the host in the background: when they come back here you can join them again
    const net = this.net;
    if (net) { net.away = true; net.leaveMap(); }
    g.dispose(); this.game = null;
    document.body.classList.remove('ingame'); this.input.enabled = false; this.input.exitLock(); this.ui.hide();
    await this.startGame(s);
    if (this.game) this.game.hud.toast(t('net.stayed'));
    if (net && this.net === net) net.showAway(true);
  }
  stopOnline() { if (this.net) { this.net.close(); this.net = null; } }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight, false);
    if (this.game) this.game.resize();
  }

  // War: side ('allies' | 'axis'), difficulty; day and night always cycle
  // Open World: a campaign across 14 countries, starting in your side's
  // home country. Battles: one real battle, started fresh and never saved.
  async newGame({ side = 'allies', difficulty = 'medium', name, gameType = 'open', battle = null }) {
    await loadWar();                     // War's own code (campaign, travel scenes...) loads now, not with the menus
    const size = WAR_SIZE, mode = 'war', sub = 'allies', timeMode = 'cycle', mission = null;
    const now = Date.now(), seed = (Math.random() * 2 ** 31) | 0;
    if (gameType === 'battle' && BATTLE[battle]) {
      const b = BATTLE[battle];
      if (side === b.att && (b.by === 'boat' || b.by === 'plane')) {
        // the attacker arrives by boat or plane: the scene plays first, in the battle's own opening weather
        this.ui.hide();
        this.travelScene({ by: b.by, to: b.c, side, n: 14, tod: 0.3, dateText: t('battle.' + battle) + ' · ' + b.date, weather: WEATHER[b.w[0][1]], normandy: battle === 'dday' })
          .then(() => this.startGame({ v: SAVE_FORMAT, id: 'battle', name: t('battle.' + battle), created: now, updated: now,
            cfg: { seed, size, mode, sub, side, difficulty, timeMode, gameType: 'battle', battle, country: b.c, mission } }));
        return;
      }
      this.startGame({ v: SAVE_FORMAT, id: 'battle', name: t('battle.' + battle), created: now, updated: now,
        cfg: { seed, size, mode, sub, side, difficulty, timeMode, gameType: 'battle', battle, country: BATTLE[battle].c, mission } });
      return;
    }
    if (gameType === 'tanks' || gameType === 'air') {
      this.lastVwar = { side, difficulty, gameType };
      this.startGame({ v: SAVE_FORMAT, id: 'battle', name: t(gameType === 'tanks' ? 'vw.tankTitle' : 'vw.airTitle'), created: now, updated: now, followers: 0,
        cfg: { seed, size, mode, sub, side, difficulty, timeMode, gameType, mission, country: M.startCountry(side) } });
      return;
    }
    this.startGame({
      v: SAVE_FORMAT, id: 'w' + now.toString(36), name, created: now, updated: now, followers: 4,
      cfg: { seed, size, mode, sub, side, difficulty, timeMode, gameType: 'open', mission, country: M.startCountry(side) },
    });
  }
  // Travel to another country (from the officer's room): this country is
  // stored as a small record, the chosen soldiers come along, a short boat
  // or plane scene plays (Skip ends it) and the new country loads.
  async travel({ to, by, n }) {
    const g = this.game;
    if (!g || !g.campaign || to === g.cfg.country) return;
    g.flushStats();
    const s = g.toSave(), C = g.campaign, side = g.cfg.side;
    const worlds = Object.assign({}, s.worlds);
    worlds[g.cfg.country] = { edits: s.edits, forts: s.forts, pickups: s.pickups, rafts: s.rafts, cars: s.cars };
    const take = Math.max(0, Math.min(n, C.here.gar[side] || 0));
    const followerNations = g.enemies.followers().map((f) => f.nation).filter(Boolean);
    C.here.gar[side] -= take;
    C.rec(to).gar[side] = (C.rec(to).gar[side] || 0) + take;
    const W = worlds[to] || {};
    delete worlds[to];
    const next = Object.assign({}, s, {
      cfg: Object.assign({}, s.cfg, { country: to }), edits: W.edits || null, forts: W.forts || null, pickups: W.pickups || [], rafts: W.rafts || [], cars: W.cars || null,
      player: null, followers: Math.min(take, 30), arrival: { by }, worlds, campaign: C.state, weather: null,
    });
    writeSave(Object.assign({}, next, { arrival: { by: 'hq' } }));
    if (this.net && this.net.host) { this.net.sendTravel(next); this.net.leaveMap(); }      // (online: your friends come along)
    g.dispose(); this.game = null;
    document.body.classList.remove('ingame');
    this.input.enabled = false; this.input.exitLock();
    this.ui.hide();
    await this.travelScene({ by, to, side, n: take + 1, tod: g.time % 1, dateText: M.warDate(g.time), weather: WEATHER[COUNTRY[to].climate], nations: followerNations });
    this.startGame(next);
  }
  // the boat or plane scene (travel.js), with the squad's nations, the
  // destination's weather and time of day, and its WWII name and date
  async travelScene({ by, to, side, n, tod, dateText, weather, nations = [], normandy = false }) {
    stopMusic(); stopFolk();
    await loadWar();
    const C = COUNTRY[to], pac = ['cn', 'au', 'in', 'us'].includes(to);
    // who rides along: the soldiers following you, else the side's nations that fought there
    const fill = side === 'axis' ? (pac ? ['jp'] : to === 'gr' || to === 'it' ? ['de', 'it'] : ['de'])
      : to === 'jp' ? ['us'] : to === 'su' ? ['su'] : to === 'cn' ? ['cn', 'us'] : ['us', 'uk', 'ca', 'uk'];
    if (side === 'axis' && pac) nations = nations.filter((x) => x === 'jp');
    if (!nations.length) nations = fill;
    const GROUND = { grass: 0x55663e, snow: 0xc8ccc8, lush: 0x4a6a34, red: 0x8a5a3a, jungle: 0x3a5a2a, dry: 0x8a8050, ash: 0x4a4640 };
    const land = LANDS[C.land] || {};
    this.inTravel = true;
    return M.playTravel({ by, renderer: this.renderer, toName: t('cname.' + to), dateText, tod, weather, nations, n, side,
      touch: this.input.touch, quality: this.settings.quality, normandy, groundColor: GROUND[land.ground] })
      .catch((e) => console.error(e)).finally(() => { this.inTravel = false; });
  }
  loadGame(id) {
    const s = readSave(id);
    if (!s) return;
    // worlds from earlier stages: keep the name and settings, rebuild the world
    if ((s.v || 1) < SAVE_FORMAT) return;    // old War saves can't be converted (cleared from the War menu)
    this.startGame(s);
  }
  async startGame(save) {
    stopMusic();
    this.ui.show('loading', { town: save.cfg && save.cfg.mode === 'town' });
    await new Promise((r) => setTimeout(r, 30));
    // only this game's own code is loaded (War or Town Life), the first time it is played
    try { await loadMode(save.cfg.mode); } catch (e) { console.error(e); this.ui.show('main'); return; }
    this.game = new Game(this, save);
    if (this.net && !this.net.away) this.net.attach(this.game);
    if (save.cfg.mode !== 'town') startFolk('war');          // War: marches while you play (Town Life starts its own tunes)
    if (save.cfg.gameType === 'battle') this.lastBattleSide = { side: save.cfg.side, difficulty: save.cfg.difficulty };
    document.body.classList.add('ingame');
    this.game.resize();
    this.game.update(0);
    const total = Math.max(1, this.game.buildQueue.length);
    while (this.game.updateChunks(0, 25) > 0) {
      this.ui.setLoading(1 - this.game.buildQueue.length / total);
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.input.enabled = true;
    this.saveGame(true);
    if (this.game.town && this.townRestored) this.game.hud.toast(t('town.restored'), 'warn');
    if (this.game.town && this.townRebuilt) this.game.hud.bigMessage(t('town.rebuiltTitle'), t('town.rebuilt'));
    if (this.input.touch) this.resume(); else this.ui.show('clickToPlay');
  }

  resume() {
    if (!this.game) return;
    initAudio();
    if (this.input.touch) { this.game.paused = false; this.ui.hide(); return; }
    this.input.requestLock();
  }
  pause() {
    if (!this.game) return;
    this.game.paused = true;
    this.ui.show('pause');
  }
  openPanel(name, params = {}) {
    this.game.overlay = name;
    this.ui.invPick = null;
    this.input.exitLock();
    this.ui.show(name, params);
  }
  closePanel() {
    if (!this.game) return;
    this.game.overlay = null;
    this.ui.hide();
    if (!this.input.touch) {
      this.input.requestLock();
      if (!document.pointerLockElement) { this.game.paused = true; this.ui.show('clickToPlay'); }
    }
  }

  saveGame(quiet) {
    if (!this.game) return;
    if (this.game.battle || this.game.vwar) return;     // battles, tank battles and dogfights are never saved
    if (this.game.net && this.game.net.guest && !this.game.town) return;      // (a friend's War world is theirs to save)
    this.game.flushStats();
    const ok = this.game.town ? this.game.town.save() : writeSave(this.game.toSave());
    if (!quiet || !ok) this.game.hud.toast(t(ok ? 'hud.saved' : 'hud.saveFail'));
    if (!quiet && ok) sfx.done();
  }
  // Play Alone starvation: the run is over and the save is removed.
  gameOver() {
    if (!this.game) return;
    const days = Math.floor(this.game.time) + 1;
    const id = this.game.save.id;
    this.game.dispose();
    this.game = null;
    deleteSave(id);
    document.body.classList.remove('ingame');
    this.input.enabled = false;
    this.input.exitLock();
    this.ui.show('gameover', { days });
    stopFolk(); startMusic();
  }
  quitToMenu(silent) {
    if (!this.game) return;
    this.game.flushStats();
    this.saveGame(true);
    const town = !!this.game.town, battle = !!this.game.battle, online = !!this.net;
    this.stopOnline();
    this.game.dispose();
    this.game = null;
    document.body.classList.remove('ingame');
    this.input.enabled = false;
    this.input.exitLock();
    if (!silent) { this.ui.show(online ? 'start' : town ? 'town' : battle ? 'battles' : 'main', battle ? this.lastBattleSide : {}); this.menuMusic(); }
  }

  loop(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    requestAnimationFrame((t) => this.loop(t));
    this.adaptRes(dt);
    try {
      if (this.inClip) { /* a short film is playing (Town Life: a night in jail) */ }
      else if (this.game) {
        if (this.input.thit('pause') && !this.game.paused) this.pause();
        this.game.update(dt);
        if (this.game) this.game.render(this.renderer); // the run may have just ended
      } else if (!this.inTravel) {
        this.renderer.clear();
      }
    } catch (e) {
      console.error(e); // keep the game running; log the problem
    }
    this.input.endFrame();
  }
}

// "Install app" on the main menu: the browser's own prompt where there is
// one (Chrome, Edge, Android), otherwise a short how-to (Safari, Firefox).
App.prototype.bindInstall = function (btn) {
  if (!btn) return;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || (/Macintosh/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent));
  btn.hidden = standalone || !(this.installPrompt || apple) || location.protocol === 'file:';
  btn.onclick = async () => {
    if (this.installPrompt) {
      const p = this.installPrompt; this.installPrompt = null;
      p.prompt();
      try { await p.userChoice; } catch { /* ignore */ }
      btn.hidden = true;
    } else this.ui.show('installHelp');
  };
};
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  App.prototype.installPrompt = e;          // also works before the app object exists
  if (window.app) window.app.bindInstall(document.getElementById('installbtn'));
});
addEventListener('appinstalled', () => { const b = document.getElementById('installbtn'); if (b) b.hidden = true; });

window.app = new App();

// Installable app / offline play. The worker's scope is this folder only.
// When a new version has been downloaded, offer a reload.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', async () => {
    try {
      let wantReload = false;
      const scope = new URL('./', location.href).href;
      // remove any worker of this game registered with a different scope
      // (other apps on this domain have their own scripts and are left alone)
      for (const r of await navigator.serviceWorker.getRegistrations()) {
        const script = (r.active || r.waiting || r.installing || {}).scriptURL || '';
        if (r.scope !== scope && script.startsWith(scope)) await r.unregister();
      }
      // caches from older versions of this game with other names
      if (window.caches) for (const k of await caches.keys()) if (k.startsWith('blocks-mmow-') && !k.startsWith('blocks-mmow-cache-')) await caches.delete(k);
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
      // Only a truly newer version is offered: the waiting worker is asked its
      // version and it must be above the one running. (The web host can briefly
      // hand out an older or identical copy of sw.js after a release; those used
      // to bring the offer back again and again.) The same version is taken
      // quietly; an older copy is ignored and replaced by the next check.
      const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
      const askVersion = (w) => new Promise((res) => {
        const ch = new MessageChannel(), to = setTimeout(() => res(null), 2000);
        ch.port1.onmessage = (e) => { clearTimeout(to); res(e.data); };
        try { w.postMessage('version', [ch.port2]); } catch { clearTimeout(to); res(null); }
      });
      let offered = null, closed = false;
      const notify = async (w) => {
        if (!w || !navigator.serviceWorker.controller || offered === w) return;
        const v = await askVersion(w);
        if (w !== reg.waiting) return;
        if (v && newer(v, GAME_VERSION)) {
          offered = w; closed = false;
          let el = document.getElementById('update');
          if (!el) { el = document.createElement('div'); el.id = 'update'; document.body.appendChild(el); }
          el.innerHTML = `<span>${t('app.update')} (${v})</span><button class="btn small primary">${t('app.reload')}</button><button class="btn small upclose" aria-label="Close">✕</button>`;
          el.querySelector('.primary').onclick = () => { wantReload = true; w.postMessage('skipWaiting'); };
          el.querySelector('.upclose').onclick = () => { closed = true; };
          place();
        } else if (v === GAME_VERSION) w.postMessage('skipWaiting');        // the same version: nothing to reload
        else setTimeout(() => reg.update().catch(() => {}), 60 * 1000);      // an old copy: the next check replaces it
      };
      // the offer never covers the game: it shows on the menus and the pause
      // menu (Reload saves your game first), and ✕ hides it until next time
      const place = () => {
        const el = document.getElementById('update');
        if (!el) return;
        const a = window.app, playing = a && a.game && !a.game.paused;
        el.style.display = closed || playing || a.inClip || a.inTravel || !offered || offered !== reg.waiting ? 'none' : '';
      };
      setInterval(place, 500);
      // a new version that is ready, or still downloading (the browser often
      // finds it while this page loads, before we start listening)
      const watch = (w) => { if (!w) return; if (w.state === 'installed') { notify(w); return; } w.addEventListener('statechange', () => { if (w.state === 'installed') notify(w); }); };
      if (reg.waiting) notify(reg.waiting);
      watch(reg.installing);
      reg.addEventListener('updatefound', () => watch(reg.installing));
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!wantReload) return; wantReload = false;   // only when the player asked for it
        if (window.app && window.app.game) window.app.saveGame(true);
        location.reload();
      });
      // look for a new version every 5 minutes, and whenever the app comes
      // back to the screen (a phone resumes it without reloading the page)
      const check = () => reg.update().catch(() => {});
      setInterval(check, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      addEventListener('focus', check);
      // Settings -> Check for updates: 'ready' (the Reload offer is shown), 'latest' or 'offline'
      window.checkForUpdate = async () => {
        try { await reg.update(); } catch { return 'offline'; }
        for (let i = 0; i < 40 && reg.installing; i++) await new Promise((r) => setTimeout(r, 250));
        if (reg.waiting) { await notify(reg.waiting); if (offered && offered === reg.waiting) { closed = false; place(); return 'ready'; } }
        return 'latest';
      };
    } catch (e) { console.warn('service worker', e); }
  });
}
