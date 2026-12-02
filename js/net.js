// Online play (Siege): Host and Join with a code.
//
// The browsers talk straight to each other (WebRTC). PeerJS, a free public
// service, only introduces them at the start (the code names the host); the
// game itself never goes through it. The host's game is the real one: its
// world, its outlaws and waves, and the bags the fallen leave behind. Each
// player sends where they are and what they hold a dozen times a second;
// every block anyone places, digs or blows up goes to everyone. Players can
// hurt each other only when the host chose Free for all.
//
// Messages (JSON strings; long ones go in pieces):
//   guest -> host: hello, st (your state), bl (blocks), hitMan, pvp, died, bag, take, boom
//   host -> guest: welcome, refuse, ps (everyone's state), bl, men (outlaws, wave, time),
//                  hurt, give, bags, boom, join, leave, msg, bye
import * as THREE from 'three';
import { Character } from './characters.js';
import { hasGunModel } from './gunmodels.js';
import { GAME_VERSION } from './config.js';
import { t } from './i18n.js';
import { COUNTRY, CAMP } from './countries.js';
import { sfx } from './audio.js';
import { ITEMS } from './items.js';
import { saveSiege } from './storage.js';
import { titleOf, titleKey } from './record.js';
import { WEAPON_IDS } from './items.js';
import { B, SOLID } from './blocks.js';

const PREFIX = 'mmow-g4-';
// join codes: a short word in capitals (no numbers), e.g. WOLF
const WORDS = ['WOLF', 'BEAR', 'HAWK', 'DEER', 'LION', 'BULL', 'CROW', 'DOVE', 'DUCK', 'FROG', 'GOAT', 'LAMB', 'MOLE', 'MULE', 'SEAL', 'SWAN', 'TOAD', 'WORM', 'CRAB', 'FISH', 'COLT', 'MARE', 'PONY', 'HARE', 'MINK', 'LYNX', 'PUMA', 'KITE', 'WREN', 'LARK', 'OWLS', 'IBIS', 'NEWT', 'MOTH', 'WASP', 'FLEA', 'ROCK', 'SAND', 'DUST', 'CLAY', 'IRON', 'GOLD', 'ZINC', 'LEAD', 'TINS', 'ROPE', 'BELT', 'BOOT', 'COAT', 'CAPE', 'HELM', 'FORT', 'KEEP', 'WALL', 'GATE', 'DOOR', 'ROAD', 'PATH', 'HILL', 'PEAK', 'DALE', 'GLEN', 'VALE', 'LAKE', 'POND', 'POOL', 'COVE', 'REEF', 'ISLE', 'TREE', 'PINE', 'OAKS', 'ELMS', 'FERN', 'MOSS', 'REED', 'ROSE', 'LILY', 'SAGE', 'MINT', 'CORN', 'RICE', 'BEAN', 'PEAR', 'PLUM', 'LIME', 'FIGS', 'FIRE', 'COAL', 'SMOG', 'MIST', 'RAIN', 'SNOW', 'HAIL', 'WIND', 'GALE', 'CALM', 'DAWN', 'NOON', 'DUSK', 'STAR', 'MOON', 'SUNS', 'DRUM', 'HORN', 'BELL', 'FLAG', 'MAST', 'SAIL', 'OARS', 'SHIP', 'BOAT', 'RAFT', 'CART', 'JEEP', 'TANK', 'GUNS', 'BOMB', 'MINE', 'KING', 'DUKE', 'LORD', 'HERO', 'CAMP', 'BASE', 'TENT', 'HUTS', 'BARN', 'SILO', 'MILL', 'FARM', 'BLUE', 'GREY', 'GRAY', 'TEAL', 'JADE', 'RUBY', 'ONYX', 'OPAL', 'RUST', 'NAVY', 'BOLD', 'DARK', 'DEEP', 'FAST', 'FREE', 'GLAD', 'GOOD', 'HIGH', 'KEEN', 'KIND', 'LONG', 'LOUD', 'SAFE', 'SURE', 'TALL', 'TRUE', 'WARM', 'WISE', 'WILD'];
const newCode = () => WORDS[Math.floor(Math.random() * WORDS.length)];
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '');
const SEND_HZ = 12, MEN_HZ = 8, AN_HZ = 5, AN_RANGE = 140, PIECE = 60000, MAX_PLAYERS = 8;
const HIDES = ['hide', 'wolf_hide', 'bear_hide'];
// player against player: how much each weapon takes (of 100; a bar is 10). Head shots count the same.
const PVP = { revolver: 5, lever: 10, sniper: 15, knife: 10, tknife: 10 };
// War, player against player (versus): a little gentler than against soldiers
const PVP_WAR = { pistol: 15, spistol: 12, rifle: 34, sniper: 50, smg: 9, knife: 20, tknife: 20 };
// what a fallen player leaves in their bag: food, skins and medkits
export function dropsOf(counts) {
  const out = {};
  for (const [id, n] of Object.entries(counts)) {
    if (!n || n === Infinity) continue;
    if ((ITEMS[id] && ITEMS[id].food) || HIDES.includes(id) || id === 'medkit') out[id] = n;
  }
  return out;
}

// the connection library (only loaded when you go online)
let lib = null;
function loadLib() {
  if (lib) return lib;
  lib = new Promise((res, rej) => {
    const got = () => (window.peerjs && window.peerjs.Peer) || window.Peer;
    if (got()) { res(got()); return; }
    const s = document.createElement('script');
    s.src = 'js/vendor/peerjs.min.js';
    s.onload = () => (got() ? res(got()) : rej(new Error('peerjs')));
    s.onerror = () => { lib = null; rej(new Error('load')); };
    document.head.appendChild(s);
  });
  return lib;
}
// (?peer=host:port uses your own PeerJS server instead of the free public one)
function peerOpts() {
  const q = new URLSearchParams(location.search).get('peer');
  if (!q) return { debug: 0 };
  const [host, port] = q.split(':');
  return { host, port: +port || 9000, path: '/', secure: false, debug: 0, config: { iceServers: [] } };
}
const r2 = (x) => Math.round(x * 100) / 100;

export class Net {
  constructor(app) {
    this.app = app; this.role = null; this.peer = null;
    this.conns = new Map();          // (host) player id -> connection
    this.hostConn = null;            // (guest) the line to the host
    this.players = new Map();        // everyone else: id -> { id, name, st, pos, av }
    this.myId = null; this.name = 'Player'; this.pvp = false; this.code = '';
    this.game = null; this.out = []; this.sendT = 0; this.menT = 0;
    this.bags = []; this.bagMeshes = new Map(); this.bagSeq = 1;
    this.parts = {}; this.nextId = 1; this.closed = false; this.waiting = [];
    this.lastBy = null; this.friendsT = 0;
    this.anT = 0; this.shimList = []; this.chat = [];
    this.mode = 'siege'; this.coop = true; this.team = 'ally';     // (War: co-op or versus; your team, as the host's game names it)
  }
  get host() { return this.role === 'host'; }
  get guest() { return this.role === 'guest'; }

  // ---- starting ----------------------------------------------------------------------------
  openPeer(P, id) {
    return new Promise((res, rej) => {
      const peer = id ? new P(id, peerOpts()) : new P(peerOpts());
      const fail = (e) => { try { peer.destroy(); } catch { /* gone */ } rej(e); };
      peer.once('open', () => {
        peer.off('error', fail); this.peer = peer;
        peer.on('error', (e) => this.onError(e));
        peer.on('disconnected', () => { if (!this.closed) try { peer.reconnect(); } catch { /* gone */ } });
        res();
      });
      peer.once('error', fail);
    });
  }
  // you host: your Siege, a code for your friends
  async startHost({ name, pvp, mode = 'siege', coop = true }) {
    let P;
    try { P = await loadLib(); } catch { throw new Error('load'); }
    this.role = 'host'; this.name = name; this.pvp = !!pvp; this.myId = 'H';
    this.mode = mode; this.coop = !!coop; if (mode === 'war') this.pvp = !coop;
    for (let k = 0; k < 12; k++) {
      const code = newCode();
      try { await this.openPeer(P, PREFIX + code.toLowerCase()); this.code = code; break; }
      catch (e) { if (e.type !== 'unavailable-id' || k === 11) throw new Error('server:' + ((e && e.type) || 'error')); }
    }
    this.peer.on('connection', (c) => this.accept(c));
    return this.code;
  }
  // you join a friend's game with their code: resolves with their world
  async startJoin({ name, code }) {
    let P;
    try { P = await loadLib(); } catch { throw new Error('load'); }
    this.role = 'guest'; this.name = name;
    this.code = cleanCode(code);
    try { await this.openPeer(P, null); } catch (e) { throw new Error('server:' + ((e && e.type) || 'error')); }      // (this device can't reach the connection service)
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.joinFail = null; rej(new Error(this.hostConn && this.hostConn.open ? 'timeout' : 'link:timeout')); }, 25000);
      this.joinFail = (why) => { clearTimeout(timer); this.joinFail = null; rej(new Error(why)); };
      this.onWelcome = (m) => { clearTimeout(timer); this.joinFail = null; res(m); };
      const c = this.peer.connect(PREFIX + this.code.toLowerCase(), { reliable: true, serialization: 'raw' });
      this.hostConn = c;
      c.on('open', () => this.sendTo(c, { t: 'hello', name, v: GAME_VERSION }));
      c.on('data', (raw) => this.recv(c, raw));
      c.on('close', () => this.lost());
      c.on('error', () => this.lost());
    });
  }
  onError(e) {
    if (this.joinFail) { const ty = (e && e.type) || 'error'; this.joinFail(ty === 'peer-unavailable' ? 'nocode' : /network|server-error|socket/.test(ty) ? 'server:' + ty : 'link:' + ty); return; }
    console.warn('net', e && e.type);
  }
  // the game is up: hook into it
  attach(game) {
    this.game = game; game.net = this;
    const w = game.world, prev = w.onSet;
    w.onSet = (x, y, z, old, id) => { if (prev) prev(x, y, z, old, id); if (!this.applying) this.out.push([x, y, z, id]); };
    const E = game.explosives, ex = E.explode.bind(E);
    E.explode = (x, y, z, o) => { ex(x, y, z, o); if (!this.inBoom && o.owner !== 'remote') this.send({ t: 'boom', x: r2(x), y: r2(y), z: r2(z), r: o.radius, p: o.power, o: o.owner || 'player', from: this.myId }); };
    if (!this.bar) this.setupDom();
    const fresh = !this.started; this.started = true;
    if (this.guest && this.mode === 'war' && this.spawn) this.placeSafe(this.spawn);
    else if (this.guest && fresh) this.placeSafe(game.player.pos);           // (Siege: never inside a wall of the host's fort)
    // online War: everyone starts armed (attackers hold no HQ to arm at); after a trip, friends come to you
    if (this.mode === 'war' && fresh) this.giveKit();
    if (this.guest && this.mode === 'war' && !fresh) { this.snapT = 60; this.snapped = false; }
    // (host) you have arrived in the new country: your friends end their film and arrive with you (by parachute if you jumped)
    if (this.host && this.mode === 'war' && !fresh) { const p = game.player.pos; this.toAll({ t: 'arrived', by: game.save && game.save.arrival ? game.save.arrival.by : 'hq', x: r2(p.x), y: r2(p.y), z: r2(p.z), chute: !!game.player.chute }); }
    for (const [c, m] of this.waiting) this.handle(c, m);
    this.waiting = [];
  }
  setupDom() {
    this.bar = document.createElement('div'); this.bar.id = 'netbar'; document.body.appendChild(this.bar);
    this.chatEl = document.createElement('div'); this.chatEl.id = 'netchat'; document.body.appendChild(this.chatEl);
    this.chatBtn = document.createElement('button'); this.chatBtn.id = 'netchatbtn'; this.chatBtn.textContent = t('net.chat');
    this.chatBtn.onclick = () => this.openChat(); document.body.appendChild(this.chatBtn);
    // Enter or T: write to the others
    this.onKey = (e) => {
      const gm = this.game;
      if (!gm || gm.overlay || gm.paused || e.code !== 'Enter' || /INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || '')) return;
      e.preventDefault(); this.openChat();
    };
    addEventListener('keydown', this.onKey);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.host) this.toAll({ t: 'bye' });
    setTimeout(() => { try { this.peer && this.peer.destroy(); } catch { /* gone */ } }, 200);
    for (const P of this.players.values()) this.dropAvatar(P);
    for (const m of this.bagMeshes.values()) m.removeFromParent();
    for (const d of this.decoyList()) this.dropDecoy(d);
    this.bagMeshes.clear();
    if (this.bar) this.bar.remove();
    if (this.chatEl) this.chatEl.remove();
    if (this.chatBtn) this.chatBtn.remove();
    if (this.onKey) removeEventListener('keydown', this.onKey);
    if (this.game) this.game.net = null;
    this.game = null;
  }
  // (guest) the host is gone
  lost() {
    if (this.closed) return;
    if (this.away) { const app = this.app; this.close(); app.net = null; if (app.game) app.game.hud.toast(t('net.lost')); return; }      // (you were on your own already: just keep playing)
    if (this.joinFail) { this.joinFail('link:closed'); return; }
    const app = this.app;
    this.close(); app.net = null;
    if (app.game) app.quitToMenu(true);
    app.ui.show('online', { msg: t('net.lost') });
  }

  // ---- the wire ----------------------------------------------------------------------------
  sendTo(c, obj) {
    if (!c || !c.open) return;
    const s = JSON.stringify(obj);
    try {
      if (s.length <= PIECE) { c.send(s); return; }
      const id = Math.random().toString(36).slice(2), n = Math.ceil(s.length / PIECE);
      for (let i = 0; i < n; i++) c.send(JSON.stringify({ t: '_p', id, i, n, d: s.slice(i * PIECE, (i + 1) * PIECE) }));
    } catch (e) { console.warn('net send', e); }
  }
  toAll(obj, except) { for (const [id, c] of this.conns) if (id !== except) this.sendTo(c, obj); }
  send(obj) { if (this.host) this.toAll(obj); else this.sendTo(this.hostConn, obj); }
  recv(c, raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.t === '_p') {
      const P = this.parts[m.id] || (this.parts[m.id] = { n: m.n, got: 0, d: [] });
      if (P.d[m.i] == null) { P.d[m.i] = m.d; P.got++; }
      if (P.got < P.n) return;
      delete this.parts[m.id];
      try { m = JSON.parse(P.d.join('')); } catch { return; }
    }
    // (a friend who stayed behind: only the host's trips matter until you join them again)
    if (this.away) { if (['travel', 'arrived', 'bye'].includes(m.t)) { try { this.handle(c, m); } catch (e) { console.error('net', m.t, e); } } return; }
    if (!this.game && !['welcome', 'refuse', 'arrived', 'travel', 'bye'].includes(m.t)) { this.waiting.push([c, m]); return; }     // (between maps: the trip's own messages still get through)
    try { this.handle(c, m); } catch (e) { console.error('net', m.t, e); }
  }
  accept(c) {
    c.on('data', (raw) => this.recv(c, raw));
    c.on('close', () => this.dropConn(c));
    c.on('error', () => this.dropConn(c));
  }
  dropConn(c) {
    const id = c.pid;
    if (!id || !this.conns.has(id)) return;
    this.conns.delete(id);
    const P = this.players.get(id);
    if (P) { this.dropAvatar(P); this.players.delete(id); this.toAll({ t: 'leave', id }); this.toast(t('net.left', { name: P.name })); }
  }

  handle(c, m) {
    const g = this.game;
    switch (m.t) {
      // -- the host hears
      case 'hello': {
        if (m.v !== GAME_VERSION) { this.sendTo(c, { t: 'refuse', why: 'version' }); return; }
        if (this.players.size + 1 >= MAX_PLAYERS) { this.sendTo(c, { t: 'refuse', why: 'full' }); return; }
        const id = 'g' + this.nextId++, name = String(m.name || 'Player').slice(0, 16);
        c.pid = id; this.conns.set(id, c);
        // War: co-op, everyone on your side; versus, friends go to whichever team is smaller (the other side first)
        let team = 'ally';
        if (this.mode === 'war' && !this.coop) { const n = { ally: 1, enemy: 0 }; for (const P of this.players.values()) n[P.team || 'ally']++; team = n.enemy <= n.ally ? 'enemy' : 'ally'; }
        this.players.set(id, { id, name, st: null, team });
        const war = this.mode === 'war' ? { mode: 'war', coop: this.coop, team, cfg: g.cfg, spawn: this.teamSpawn(team), bt: g.battle ? g.battle.t : 0, forts: g.forts.list.map((f) => f.owner) } : {};
        this.sendTo(c, { t: 'welcome', id, pvp: this.pvp, code: this.code, ...war, save: this.welcomeSave(), edits: g.world.serializeEdits(), bags: this.bags,
          players: [{ id: 'H', name: this.name }, ...[...this.players.values()].filter((P) => P.id !== id).map((P) => ({ id: P.id, name: P.name }))] });
        this.toAll({ t: 'join', id, name }, id);
        this.toast(t('net.joined', { name })); sfx.bell && sfx.bell(0.5);
        return;
      }
      case 'st': { const P = this.players.get(c.pid); if (P) { P.st = m.s; P.seen = performance.now(); P.team = m.s[10] === 1 ? 'enemy' : 'ally'; } return; }
      case 'hitMan': if (g.town && g.town.siege) g.town.siege.netHitMan(m.id, m.dmg, !!m.head, c.pid, m.how); return;
      case 'pvp':
        if (!this.pvp) return;
        if (!this.canHurtPair(c.pid, m.to)) return;
        if (m.to === 'H') this.gotHurt({ dmg: m.dmg, by: this.nameOf(c.pid), byId: c.pid, from: m.from, how: m.how });
        else this.sendTo(this.conns.get(m.to), { t: 'hurt', dmg: m.dmg, by: this.nameOf(c.pid), byId: c.pid, from: m.from, how: m.how });
        return;
      case 'died': this.feed(this.nameOf(c.pid), m.by); if (g.town && g.town.siege) g.town.siege.remoteDied(c.pid); if (m.byId) this.credit(m.byId, 'player', false, m.how); return;
      case 'bag': this.addBag(this.nameOf(c.pid), m.items, m.at); return;
      case 'hitAn': { const a = g.animals.byNetId(m.id); if (a) { g.animals.fp = g.animals.pickFocus(a.pos.x, a.pos.z); g.animals.hurt(a, m.dmg, !!m.silent); g.animals.fp = null; } return; }
      case 'skin': {
        const A = g.animals, a = A.byNetId(m.id);
        if (!a || a.state !== 'dead' || a.skinned) return;
        const items = { meat_raw: a.T.meat }; if (a.T.hide) items[a.T.hide] = a.T.hides || 1;
        a.skinned = true; a.dead = Math.max(a.dead, 1e9); A.remove(a);
        this.sendTo(c, { t: 'give', items, kind: 'skin' });
        return;
      }
      case 'take': {
        const b = this.bags.find((x) => x.id === m.id);
        if (!b) return;
        this.bags = this.bags.filter((x) => x !== b);
        this.sendTo(c, { t: 'give', items: b.items, name: b.name });
        this.toAll({ t: 'bags', b: this.bags });
        return;
      }
      // -- both
      case 'bl':
        this.applyBlocks(m.c);
        if (this.host) this.toAll(m, c.pid);          // (on to everyone else)
        return;
      case 'boom':
        if (this.host) this.toAll(m, c.pid);
        this.inBoom = true;
        // does it hurt you? a player's blast: if they may hurt you; a soldier's: if he is on the other team
        this.boomFrom = m.from || 'H'; this.boomTeam = this.teamOf(this.boomFrom);      // (War, host: whose blast, for the soldiers it hurts and the kills it makes)
        this.boomOk = m.o === 'player' || !m.o ? this.canHurt(m.from || 'H') : this.mode === 'war' ? m.o !== this.team : this.pvp;
        try { g.explosives.explode(m.x, m.y, m.z, { radius: m.r, power: m.p, destroy: false, owner: 'remote' }); } finally { this.inBoom = false; }
        return;
      // -- the guest hears
      case 'welcome':
        this.myId = m.id; this.pvp = !!m.pvp; this.bags = m.bags || [];
        this.mode = m.mode || 'siege'; this.coop = m.coop !== false; this.team = m.team || 'ally'; this.spawn = m.spawn || null;
        this.flip = this.mode === 'war' && this.team === 'enemy';      // (versus, on the host's other team: their allies are your enemies)
        for (const p of m.players || []) this.players.set(p.id, { id: p.id, name: p.name, st: null });
        if (this.onWelcome) this.onWelcome(m);
        return;
      case 'refuse': if (this.joinFail) this.joinFail(m.why); return;
      case 'join': this.players.set(m.id, { id: m.id, name: m.name, st: null }); this.toast(t('net.joined', { name: m.name })); return;
      case 'leave': { const P = this.players.get(m.id); if (P) { this.dropAvatar(P); this.players.delete(m.id); this.toast(t('net.left', { name: P.name })); } return; }
      case 'ps':
        for (const e of m.p) {
          const [id, name, ...s] = e;
          if (id === this.myId) continue;
          let P = this.players.get(id);
          if (!P) { P = { id, name, st: null }; this.players.set(id, P); }
          P.name = name; P.st = s; P.seen = performance.now();
        }
        return;
      case 'men': if (g.town && g.town.siege) g.town.siege.netMen(m); return;
      case 'an': if (g.animals.proxy) g.animals.netAnimals(m.a); return;
      // War: the host's soldiers, the battle's clock and forts, the end
      case 'sol': if (g.enemies && g.enemies.proxy) g.enemies.netSoldiers(m.s, this.flip); return;
      case 'trk': if (g.trucks && g.trucks.proxy) g.trucks.netSet(m.l, this.flip); return;
      case 'hitTrk': { if (!this.host || !g.trucks) return; const T = g.trucks.byId(m.id); if (T && T.owner !== this.teamOf(c.pid)) g.trucks.hurt(T, Math.min(400, +m.d || 0), 'remote'); return; }
      case 'war':
        if (g.battle) g.battle.t = m.bt;
        if (Math.abs(g.time - m.time) > 0.002) g.time = m.time;
        if (g.forts) g.forts.netOwners(m.forts, this.flip);
        return;
      case 'travel': this.travelChoice(m); return;
      case 'warFinal': g.hud.bigMessage(t('war.final', { side: t('side.' + m.side) }), t(m.win === this.team ? 'war.finalWin' : 'war.finalLose')); sfx.siren && sfx.siren(); return;
      case 'warEnd': if (g.campaign) g.campaign.state.over = 'done'; g.app.openPanel('warEnd', { win: m.win === this.team }); return;
      case 'travelReq': if (this.host) this.travelAsk(c.pid, m.to, m.by); return;
      case 'rejoin': if (this.host) this.rejoin(c, m); return;
      // a friend's training camp and night raids: the host's game keeps the numbers (campaign.js)
      case 'campQ': case 'campFood': case 'campPro': case 'raid': {
        const C = g.campaign; if (!this.host || !C) return;
        const team = this.teamOf(c.pid), side = C.sideOf(team), K = C.camp;
        if (m.t === 'campFood') K.food[side] = Math.min(CAMP.foodMax, (K.food[side] || 0) + Math.max(0, Math.min(400, +m.n || 0)));
        if (m.t === 'campPro') { const s = g.enemies.byNetId(m.id), cost = s ? CAMP.promote[s.vet || 0] : 0; if (s && s.alive && s.leaderId === c.pid && (s.vet || 0) < 3 && (K.food[side] || 0) >= cost) { K.food[side] -= cost; g.enemies.promote(s); this.sendTo(c, { t: 'campNote', k: 'camp2.promoted', name: s.name }); } }
        if (m.t === 'raid') {
          const f = g.forts.list[m.fort];
          if (!f || f.owner === team || f.owner === 'none' || !g.enemies.isNight()) return;
          if (C.sabotaged(f)) { this.sendTo(c, { t: 'campNote', k: 'raid.already' }); return; }
          (K.sab || (K.sab = {}))[C.id + ':' + f.id] = (g.time || 0) + 1;
          this.sendTo(c, { t: 'campNote', k: 'raid.done', name: f.name, big: true });
          return;
        }
        this.sendTo(c, { t: 'campA', d: C.campInfo(side, c.pid) });
        return;
      }
      case 'campA': if (g.overlay === 'camp') this.app.ui.show('camp', { data: m.d }); return;
      case 'campNote': if (m.big) { g.hud.bigMessage(t(m.k, { name: m.name || '' }), t('raid.doneSub')); if (g.record) g.record.add(30, t('rec.why.raid')); } else g.hud.toast(t(m.k, { name: m.name || '' })); sfx.done && sfx.done(); return;
      case 'arrived': this.arrived = m; if (this.app.inNetTravel) { const sk = document.getElementById('tskip'); if (sk) sk.click(); } return;
      case 'wend': {
        const win = this.team === 'ally' ? m.allyWin : !m.allyWin;
        if (win && g.record) g.record.battle();
        if (g.battle) g.battle.done = true;
        g.app.openPanel('battleEnd', { win, id: g.cfg.battle });
        return;
      }
      case 'hitSol': { const s = g.enemies && g.enemies.byNetId(m.id); if (s && s.alive) { s.hitBy = c.pid; s.hitHow = m.how || null; g.enemies.hurt(s, m.dmg, { head: !!m.head, silent: !!m.silent, by: 'remote' }); } return; }
      case 'hurt': this.gotHurt(m); return;
      case 'give': this.giveItems(m.items, m.name, m.kind); return;
      case 'chat':
        if (this.host) { const n = this.nameOf(c.pid), s2 = String(m.s || '').slice(0, 120); if (!s2.trim()) return; this.toAll({ t: 'chat', n, s: s2 }, c.pid); this.addChat(n, s2); }
        else this.addChat(m.n, m.s);
        return;
      case 'bags': this.bags = m.b || []; return;
      // War: a soldier's loot, shared with friends on your side
      case 'loot': if (g.pickups && !g.pickups.byNet(m.id)) { g.pickups.spawn(m.i, m.n, m.x, m.y, m.z); g.pickups.list[g.pickups.list.length - 1].net = m.id; } return;
      // War: a friend's order to their own squad (the host's game runs the soldiers)
      case 'order': { const n = g.enemies ? g.enemies.remoteOrder(c.pid, this.teamOf(c.pid), m.cmd, { point: m.point, fortIdx: m.fort }) : 0; this.sendTo(c, { t: 'orderAck', n, cmd: m.cmd }); return; }
      case 'orderAck': this.toast(m.n > 0 ? t('net.orderOk', { n: m.n }) : t(m.n === -1 ? 'order.noFort' : m.n === -2 ? 'order.noBase' : 'order.nobody')); if (m.n > 0) sfx.toggle && sfx.toggle(); return;
      case 'lootGone': { const it = g.pickups && g.pickups.byNet(m.id); if (it) g.pickups.removeItem(it); return; }
      case 'lootTake': {
        const it = g.pickups && g.pickups.byNet(m.id);
        if (!it) return;                                   // (someone was quicker)
        g.pickups.removeItem(it);
        this.sendTo(c, { t: 'give', items: { [it.id]: it.n }, kind: 'pick' });
        this.toAll({ t: 'lootGone', id: m.id });
        return;
      }
      // another player shoots, swings, throws: you see and hear it
      case 'fx': {
        if (this.host) this.toAll(m, c.pid);
        const P = this.players.get(m.id);
        if (!P || m.id === this.myId) return;
        if (m.k === 'shot') {
          P.firedT = 0.25;
          const d = P.pos ? P.pos.distanceTo(g.player.pos) : 50, snd = { revolver: 'revolver', lever: 'rifle', sniper: 'sniper' }[m.w] || 'pistol';
          sfx.shot(snd, Math.max(0, 1 - d / 110));
          if (P.av && d < 90) { const mz = P.av.muzzle(new THREE.Vector3()); g.particles.burst(mz.x, mz.y, mz.z, [1, 0.8, 0.35], 6, 1.2, 0.12, 0); }
        } else if (m.k === 'swing') { P.throwT = 0.3; P.throwLen = 0.3; sfx.swish && sfx.swish(); }
        else { P.throwT = 0.6; P.throwLen = 0.6; if (m.k === 'knife' && m.p) g.combat.ghostKnife(m.p, m.v); }
        return;
      }
      case 'proj': if (this.host) this.toAll(m, c.pid); g.explosives.throw(m.k, new THREE.Vector3(...m.p), new THREE.Vector3(...m.v), 'remote'); return;
      // another player's dynamite went off: the blast (and, in Free for all, its hurt) reaches you
      case 'tblast': {
        if (this.host) this.toAll(m, c.pid);
        const T = g.town, by = this.host ? c.pid : m.from || null;
        if (!T) return;
        T.boom(m.x, m.y, m.z);
        if (this.host) { T.blastBy = by; try { T.blastHurt(m.x, m.y, m.z, m.R || 4.5, true); } finally { T.blastBy = null; } }     // (the outlaws and animals here take it, and the kill is theirs)
        const p = g.player.pos, pd = Math.hypot(p.x - m.x, p.y + 1 - m.y, p.z - m.z);
        if (this.pvp && pd < 4.5) {
          this.lastBy = { name: this.nameOf(by || 'H'), id: by || 'H', how: { w: 'dynamite' }, at: performance.now() };
          g.damage(Math.min(25, Math.round(10 + 30 * (1 - pd / 4.5))), 'blast', new THREE.Vector3(m.x, m.y, m.z));
        }
        return;
      }
      case 'credit': this.gotCredit(m); return;
      case 'decoy':
        if (this.host) this.toAll(m, c.pid);
        if (m.id !== this.myId) this.addDecoy(m);
        return;
      case 'msg': this.toast(t(m.k, m.p)); return;
      case 'bye': this.lost(); return;
    }
  }
  nameOf(id) { if (id === 'H') return this.name; const P = this.players.get(id); return P ? P.name : '?'; }
  toast(s) { if (this.game) this.game.hud.toast(s); }

  // the world a joining friend gets: the host's Siege as it is now (not the host's own things)
  welcomeSave() {
    const g = this.game, p = g.player.pos;
    if (this.mode === 'war') return { seed: g.cfg.seed };       // (a battle: the same world from the same settings; no saved history)
    const T = g.town, s = T.toSave();
    delete s.inv; s.stats = {}; s.pickups = []; s.rafts = [];
    s.player = Object.assign({}, s.player, { x: p.x + 1.5, y: p.y + 0.5, z: p.z + 1.5, health: 100, hunger: 100 });
    return s;
  }
  applyBlocks(list) {
    const w = this.game.world;
    this.applying = true;
    try { for (const [x, y, z, id] of list) w.set(x, y, z, id); } finally { this.applying = false; }
  }

  // ---- every frame ---------------------------------------------------------------------------
  update(dt) {
    const g = this.game;
    if (!g || this.closed) return;
    // online War: your side holds no HQ in this country (no armory, no map): unlimited supplies until it takes one
    if (this.mode === 'war' && g.forts && !g.town) {
      this.supT = (this.supT || 0) - dt;
      if (this.supT <= 0) {
        this.supT = 2;
        const none = !this.ownHq();
        if (none) { this.fullKit(); if (!this.supNoted) { this.supNoted = true; g.hud.toast(t('net.noHqSupply'), 'warn'); } }
        else if (this.supNoted) { this.supNoted = false; g.hud.toast(t('net.hqTaken')); }
      }
      if (this.host) this.finalCheck();
    }
    if (this.out.length) { const c = this.out; this.out = []; this.send({ t: 'bl', c }); }
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = 1 / SEND_HZ;
      const s = this.myState();
      if (this.host) {
        if (this.conns.size) {
          const p = [['H', this.name, ...s]];
          for (const P of this.players.values()) if (P.st) p.push([P.id, P.name, ...P.st]);
          this.toAll({ t: 'ps', p });
        }
      } else this.sendTo(this.hostConn, { t: 'st', s });
    }
    if (this.host && this.conns.size && this.mode === 'war' && g.enemies && !g.town) {
      // War: the soldiers near each friend, and the battle (clock, forts) now and then
      this.menT -= dt;
      if (this.menT <= 0) {
        this.menT = 1 / MEN_HZ;
        for (const [id, c] of this.conns) { const P = this.players.get(id); if (P && P.pos) this.sendTo(c, { t: 'sol', s: g.enemies.netList(P.pos, 170) }); }
      }
      // each friend gets a squad of their own, as you start with yours (soldiers.js giveSquad)
      for (const P of this.players.values()) if (P.pos && P.st && !(P.st[6] & 4) && g.enemies.enabled && (g.campaign || g.battle) && !(g.enemies.rsqGiven && g.enemies.rsqGiven.has(P.id))) g.enemies.giveSquad(P.id, this.teamOf(P.id), P.pos);
      this.warT = (this.warT || 0) - dt;
      if (this.warT <= 0) { this.warT = 1; this.toAll({ t: 'war', bt: g.battle ? g.battle.t : 0, time: g.time, forts: g.forts.list.map((f) => f.owner) }); }
      // the supply trucks on the roads (trucks.js)
      this.trkT = (this.trkT || 0) - dt;
      if (this.trkT <= 0 && g.trucks) { this.trkT = 0.25; const l = g.trucks.netList(); if (l.length || this.trkAny) this.toAll({ t: 'trk', l }); this.trkAny = l.length > 0; }
    }
    if (this.host && this.conns.size && g.town && g.town.siege) {
      this.menT -= dt;
      if (this.menT <= 0) { this.menT = 1 / MEN_HZ; this.toAll(g.town.siege.netSnapshot()); }
    }
    if (this.host && this.conns.size) {
      this.anT -= dt;
      if (this.anT <= 0) {
        this.anT = 1 / AN_HZ;
        for (const [id, c] of this.conns) { const P = this.players.get(id); if (P && P.pos) this.sendTo(c, { t: 'an', a: g.animals.netList(P.pos, AN_RANGE) }); }
      }
    }
    if (this.snapT > 0) {
      // (after a trip: you arrive beside the host, or at your side's HQ in versus)
      this.snapT -= dt;
      const H = this.players.get('H');
      // (while the host is still landing, up to a minute: until you move off on your own)
      if (this.team === 'ally' && Math.hypot(g.player.vel.x, g.player.vel.z) > 1.5 && this.snapped) this.snapT = 0;
      else if (this.team === 'ally' && H && H.st && Math.hypot(H.st[0] - g.player.pos.x, H.st[2] - g.player.pos.z) > 12) { this.placeSafe({ x: H.st[0] + 1.5, y: H.st[1], z: H.st[2] + 1.5 }); this.snapped = true; }
      else if (this.team !== 'ally' && g.forts) { const f = g.forts.list.find((x) => x.owner === 'ally'); if (f) { this.placeSafe({ x: f.center.x, y: f.base + 1, z: f.center.z }); this.snapT = 0; } }
    }
    this.updateAvatars(dt);
    this.updateDecoys(dt);
    this.updateShims();
    this.updateBags();
    this.updateChat();
    this.barT = (this.barT || 0) - dt;
    if (this.barT <= 0) { this.barT = 0.5; this.updateBar(); }
  }
  myState() {
    const g = this.game, p = g.player;
    const W = g.powers;
    const fl = (p.crouch ? 1 : 0) | (p.running ? 2 : 0) | (g.dying || g.dead ? 4 : 0) | (W && W.on('shadow') ? 8 : 0) | (W && W.on('ghost') ? 16 : 0) | (g.lightOn ? 32 : 0) | (g.maskOn ? 64 : 0);
    return [r2(p.pos.x), r2(p.pos.y), r2(p.pos.z), r2(p.yaw), r2(p.pitch), g.selected() || '', fl, r2(Math.hypot(p.vel.x, p.vel.z)), Math.round(p.health), g.record ? g.record.level : 1, this.team === 'enemy' ? 1 : 0];
  }
  updateBar() {
    if (!this.bar) return;
    const lv = (n) => ' ' + t('rec.lv', { n: n || 1 });
    const names = [this.name + lv(this.game.record && this.game.record.level) + ' (' + t('net.you') + ')', ...[...this.players.values()].map((P) => P.name + lv(P.st && P.st[9]))];
    const rule = this.mode === 'war' ? (this.coop ? t('net.coop') : t('net.versusTeam', { side: t('side.' + (this.game.cfg.side || 'allies')) })) : t(this.pvp ? 'net.pvpOn' : 'net.pvpOff');
    this.bar.textContent = `${t('net.online')} · ${this.code} · ${rule} · ${names.join(', ')}`;
    this.bar.hidden = !document.body.classList.contains('ingame');
  }

  // ---- the other players' bodies ---------------------------------------------------------------
  updateAvatars(dt) {
    const g = this.game, now = performance.now();
    for (const P of this.players.values()) {
      if (!P.st) continue;
      const [x, y, z, yaw, pitch, sel, fl, spd] = P.st;
      if (!P.av) {
        let h = 0; for (const ch of P.id) h = (h * 31 + ch.charCodeAt(0)) | 0;
        // War: the uniform of their side (as you see it: your team's, or the other side's); Siege: frontier clothes
        const war = this.mode === 'war' && g.enemies;
        P.av = war ? new Character(g.enemies.nationFor(this.teamOf(P.id) === this.team ? 'ally' : 'enemy'), 'rifleman', Math.abs(h) % 3) : new Character('civ', 'player', Math.abs(h) % 5);
        g.scene.add(P.av.root);
        P.pos = new THREE.Vector3(x, y, z); P.yaw = yaw; P.wpn = undefined;
        P.tag = nameTag(P.name); g.scene.add(P.tag); P.tagLv = 0;
      }
      const lv = P.st[9] || 1;
      if (lv !== P.tagLv) { const war = this.mode === 'war', T = titleOf(lv, war); P.tag.removeFromParent(); P.tag.material.map.dispose(); P.tag.material.dispose(); P.tag = nameTag(P.name + ' · ' + t('rec.lv', { n: lv }) + ' ' + t(titleKey(T.id, war)), T.color); g.scene.add(P.tag); P.tagLv = lv; }
      const stale = now - (P.seen || now) > 6000, ghost = !!(fl & 16);
      P.stale = stale;
      P.av.root.visible = !stale && (!ghost || Math.sin(now / 70) > 0.93);       // (Ghost: only a flicker now and then)
      P.tag.visible = !stale && !ghost && this.mode !== 'war';      // (War: no names over other players' heads)
      P.av.setMask(!!(fl & 64));
      this.lamp(P, !stale && !!(fl & 32) && !(fl & 4), pitch);
      const k = Math.min(1, dt * 12);
      if (Math.hypot(x - P.pos.x, z - P.pos.z) > 8) P.pos.set(x, y, z);
      else { P.pos.x += (x - P.pos.x) * k; P.pos.y += (y - P.pos.y) * k; P.pos.z += (z - P.pos.z) * k; }
      let dy = yaw - P.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); P.yaw += dy * k;
      const wpn = sel && hasGunModel(sel) ? sel : null;
      if (wpn !== P.wpn) { P.wpn = wpn; P.av.setWeapon(wpn); }
      if (fl & 4) { P.deadT = (P.deadT || 0) + dt; P.av.pose({ dead: Math.min(1, P.deadT * 1.5), fallDir: 1 }, dt); }
      else {
        P.deadT = 0; P.firedT = Math.max(0, (P.firedT || 0) - dt); P.throwT = Math.max(0, (P.throwT || 0) - dt);
        P.av.pose({ speed: spd, run: !!(fl & 2), crouch: !!(fl & 1), aim: (!!wpn && wpn !== 'knife') || P.firedT > 0, look: 0, pitch: pitch * 0.6, fired: P.firedT > 0.2, throwT: P.throwT > 0 ? P.throwT / (P.throwLen || 0.6) : null }, dt);
      }
      P.av.place(P.pos, P.yaw, P.pos.y);
      P.tag.position.set(P.pos.x, P.pos.y + ((fl & 4) ? 0.7 : (fl & 1) ? 1.75 : 2.2), P.pos.z);
    }
  }
  // another player's flashlight: seen only while it is on (a beam and its light)
  lamp(P, on, pitch) {
    if (!on) { if (P.lamp) P.lamp.visible = false; return; }
    if (!P.lamp) {
      const L = new THREE.Group();
      const spot = new THREE.SpotLight(0xfff2d6, 18, 40, 0.45, 0.5, 1); spot.position.set(0, 0, 0); spot.target.position.set(0, 0, -5); L.add(spot, spot.target);
      const geo = new THREE.ConeGeometry(Math.tan(0.42) * 9, 9, 20, 1, true); geo.translate(0, -4.5, 0); geo.rotateX(Math.PI / 2);
      const cone = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffe6b8, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      L.add(cone); this.game.scene.add(L); P.lamp = L;
    }
    P.lamp.visible = true;
    P.lamp.position.set(P.pos.x - Math.sin(P.yaw) * 0.3, P.pos.y + 1.35, P.pos.z - Math.cos(P.yaw) * 0.3);
    P.lamp.rotation.set(pitch || 0, P.yaw, 0, 'YXZ');
  }
  dropAvatar(P) {
    if (P.lamp) { P.lamp.removeFromParent(); P.lamp = null; }
    if (P.av) { P.av.dispose(); P.av = null; }
    if (P.tag) { P.tag.removeFromParent(); P.tag.material.map.dispose(); P.tag.material.dispose(); P.tag = null; }
  }
  // the other players, for the outlaws (host): where each one is
  targets() {
    const out = [];
    for (const P of this.players.values()) if (P.st && P.pos && !(P.st[6] & 4) && performance.now() - (P.seen || 0) < 6000) out.push({ id: P.id, pos: P.pos, crouch: !!(P.st[6] & 1), alive: true });
    return out;
  }
  // your shot or knife along a ray: the nearest other player it meets
  raycast(eye, dir, maxD) {
    let best = null;
    for (const P of this.players.values()) {
      if (!P.av || !P.st || (P.st[6] & 4) || P.stale) continue;
      const ox = eye.x - P.pos.x, oz = eye.z - P.pos.z;
      const a = dir.x * dir.x + dir.z * dir.z, b = 2 * (ox * dir.x + oz * dir.z), c = ox * ox + oz * oz - 0.38 * 0.38;
      const disc = b * b - 4 * a * c;
      if (a < 1e-6 || disc < 0) continue;
      const t0 = (-b - Math.sqrt(disc)) / (2 * a), t1 = (-b + Math.sqrt(disc)) / (2 * a);
      const tt = t0 >= 0 ? t0 : t1;
      if (tt < 0 || tt > maxD) continue;
      const hy = eye.y + dir.y * tt - P.pos.y, h = (P.st[6] & 1) ? 1.35 : 1.8;
      if (hy < 0 || hy > h) continue;
      if (!best || tt < best.dist) best = { remote: P.id, dist: tt, head: hy > h - 0.3, point: new THREE.Vector3(eye.x + dir.x * tt, eye.y + dir.y * tt, eye.z + dir.z * tt) };
    }
    return best;
  }

  // ---- hurting -----------------------------------------------------------------------------
  // you hit another player (only in Free for all)
  hitPlayer(id, dmg, head, weapon, dist = 0) {
    dmg = (this.mode === 'war' ? PVP_WAR[weapon] : PVP[weapon]) ?? 10;
    const how = { w: weapon, head: !!head };
    if (!this.canHurt(id)) {
      if (performance.now() - this.friendsT > 4000) { this.friendsT = performance.now(); this.toast(t(this.mode === 'war' ? 'net.sameTeam' : 'net.friendsOnly')); }
      return false;
    }
    const p = this.game.player.pos, from = [r2(p.x), r2(p.z)];
    if (this.host) this.sendTo(this.conns.get(id), { t: 'hurt', dmg, by: this.name, byId: 'H', from, how });
    else this.sendTo(this.hostConn, { t: 'pvp', to: id, dmg, from, how });
    void dist;
    return true;
  }
  // ---- War: teams --------------------------------------------------------------------------
  // a player's team as the host's game names it: 'ally' (the host's side) or 'enemy'
  // a player's team, kept for good (a trip wipes their position, never their side)
  teamOf(id) { if (id === this.myId) return this.team; if (id === 'H') return 'ally'; const P = this.players.get(id); if (!P) return 'ally'; if (P.st) P.team = P.st[10] === 1 ? 'enemy' : 'ally'; return P.team || 'ally'; }
  canHurt(id) { return this.canHurtPair(this.myId, id); }
  canHurtPair(a, b) { return this.mode === 'war' ? !this.coop && this.teamOf(a) !== this.teamOf(b) : this.pvp; }
  // (host) the other players, for the soldiers: where each is and on which team
  warTargets() {
    if (this.mode !== 'war') return [];
    const out = [];
    for (const P of this.players.values()) if (P.st && P.pos && !(P.st[6] & 4) && performance.now() - (P.seen || 0) < 6000) out.push({ id: P.id, pos: P.pos, team: P.st[10] === 1 ? 'enemy' : 'ally', crouch: !!(P.st[6] & 1) });
    return out;
  }
  // (guest) your shot or knife hit one of the host's soldiers
  hitSoldier(id, dmg, head, silent, how) { this.sendTo(this.hostConn, { t: 'hitSol', id, dmg, head, silent, how }); }
  // you died in an online battle: your guns are gone (re-arm at your HQ's armory), and back at your side's HQ
  warDied() {
    const g = this.game, p = g.player;
    this.died({}, p.pos);
    for (const w of WEAPON_IDS) if (g.inv.counts[w] > 0) g.inv.counts[w] = 0;
    if (!this.ownHq()) this.giveKit();                // (no HQ on your side, so no armory: you get your kit back)
    const own = g.forts ? g.forts.list.filter((f) => f.owner === 'ally') : [];
    const f = own.sort((a, b) => Math.hypot(a.cx - p.pos.x, a.cz - p.pos.z) - Math.hypot(b.cx - p.pos.x, b.cz - p.pos.z))[0];
    const at = f ? { x: f.center.x, y: f.base + 1, z: f.center.z } : (this.spawn || g.world.spawn);
    this.placeSafe(at);
    p.health = 100; g.breath = 20; g.hud.dirtyHotbar = true;
    g.hud.bigMessage(t('net.warDied'), t('net.warDiedSub'));
  }
  // a place you can stand: feet and head clear and ground under you (never inside a block or
  // a closed-in hole); searched outward from the wanted spot, else the top of the ground there
  safeSpot(at) {
    const w = this.game.world, ok = (x, y, z) => !SOLID[w.get(x, y, z)] && !SOLID[w.get(x, y + 1, z)] && SOLID[w.get(x, y - 1, z)] && w.get(x, y, z) !== B.WATER;
    const free = (x, y, z) => ok(x, y, z) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => !SOLID[w.get(x + dx, y, z + dz)] && !SOLID[w.get(x + dx, y + 1, z + dz)]);
    const x0 = Math.floor(at.x), y0 = Math.floor(at.y), z0 = Math.floor(at.z);
    for (let r = 0; r <= 8; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
      for (const dy of [0, 1, -1, 2, -2, 3, -3, 4]) { const x = x0 + dx, y = y0 + dy, z = z0 + dz; if (free(x, y, z)) return { x: x + 0.5, y, z: z + 0.5 }; }
    }
    const sy = w.surfaceY(x0, z0) + 1;
    return { x: x0 + 0.5, y: sy, z: z0 + 0.5 };
  }
  placeSafe(at) { const p = this.game.player, s = this.safeSpot(at); p.pos.set(s.x, s.y, s.z); p.vel.set(0, 0, 0); }
  // (guest, War) your order goes to the host's game, which commands your squad there
  sendOrder(cmd, at = {}) {
    const g = this.game, p = at.point;
    this.sendTo(this.hostConn, { t: 'order', cmd, point: p ? [r2(p.x), r2(p.y), r2(p.z)] : null, fort: at.fort && g.forts ? g.forts.list.indexOf(at.fort) : -1 });
    return 1;
  }
  // (host, War) a dead soldier's loot: shown to the friends on your side, for whoever grabs it first
  shareLoot(it, forTeam = 'ally') {
    if (!it || this.mode !== 'war') return;
    it.net = this.lootSeq = (this.lootSeq || 0) + 1;
    const m = { t: 'loot', id: it.net, i: it.id, n: it.n, x: r2(it.pos.x), y: r2(it.pos.y), z: r2(it.pos.z) };
    for (const [id, c] of this.conns) if (this.teamOf(id) === forTeam) this.sendTo(c, m);
  }
  // online War: a rifle, a pistol, a knife and two grenades
  giveKit() {
    const g = this.game;
    for (const [id, n] of [['rifle', 1], ['pistol', 1], ['knife', 1], ['grenade', 2]]) if (g.count(id) < n) g.give(id, n - g.count(id), true);
    g.hud.dirtyHotbar = true;
  }
  // everything a soldier carries, topped up (no HQ of your side here)
  fullKit() {
    const g = this.game;
    let gave = false;
    for (const [id, n] of [['rifle', 1], ['smg', 1], ['pistol', 1], ['sniper', 1], ['knife', 1], ['grenade', 8], ['smoke', 4], ['gasbomb', 3], ['gasmask', 1], ['tnt', 3], ['helmet', 1], ['vest', 1]]) if (g.count(id) < n) { g.give(id, n - g.count(id), true); gave = true; }
    if (g.combat && g.combat.mag) for (const k of Object.keys(g.combat.mag)) delete g.combat.mag[k];      // (full magazines)
    if (gave) g.hud.dirtyHotbar = true;
  }
  // (host, Versus open world) one side holds every country: the war ends when its enemies are killed
  finalCheck() {
    const g = this.game, C = g.campaign;
    if (!C || this.coop || !C.state.final || C.state.over) return;
    const win = C.state.final;                                // 'ally' or 'enemy' (as the host sees it)
    const foes = [['H', this.team, g.dead || g.dying], ...[...this.players.values()].map((P) => [P.id, this.teamOf(P.id), !!(P.st && (P.st[6] & 4))])].filter((x) => x[1] !== win);
    const K = C.state.finalKilled || (C.state.finalKilled = {});
    for (const [id, , dead] of foes) if (dead) K[id] = 1;
    if (foes.length && !foes.every(([id]) => K[id])) return;
    C.state.over = win === 'ally' ? 'win' : 'lose';
    this.toAll({ t: 'warEnd', win });
    g.app.openPanel('warEnd', { win: win === this.team });
  }
  ownHq() { const g = this.game; return !!(g.forts && g.forts.list.some((f) => f.owner === 'ally')); }
  // (friend) the host is leaving for another country: go with them, or stay and play this one on your own
  travelChoice(m) {
    if (this.away) { this.awayTravel(m); return; }
    const g = this.game;
    if (!g) { this.app.netTravel(m); return; }
    const old = document.getElementById('travelAsk'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'travelAsk';
    el.style.cssText = 'position:fixed;left:50%;top:90px;transform:translateX(-50%);z-index:30;background:rgba(20,18,14,.9);color:#f3e6c8;border:2px solid rgba(243,230,200,.5);border-radius:10px;padding:10px 14px;font:600 15px Oswald,sans-serif;text-align:center;max-width:calc(100vw - 32px)';
    const p = document.createElement('p'); p.textContent = t('net.hostLeaving', { to: t('cname.' + m.cfg.country) }); el.appendChild(p);
    const row = document.createElement('div'); row.className = 'row';
    const go = document.createElement('button'); go.className = 'btn small primary'; go.textContent = t('net.goWith');
    const stay = document.createElement('button'); stay.className = 'btn small'; stay.textContent = t('net.stayHere');
    row.append(go, stay); el.appendChild(row); document.body.appendChild(el);
    let done = false;
    const pick = (with_) => { if (done) return; done = true; el.remove(); if (with_) this.app.netTravel(m); else { this.hostAt = m.cfg.country; this.app.netStay(); } };
    go.onclick = () => pick(true); stay.onclick = () => pick(false);
    sfx.tick && sfx.tick();
  }
  // (a friend on their own) the host travels: back to your country? join them again, or keep playing alone
  awayTravel(m) {
    const app = this.app, mine = app.game && app.game.cfg.country;
    if (m.rejoin) { this.away = false; this.showAway(false); app.netTravel(m); return; }
    this.hostAt = m.cfg.country; this.showAway(true);
    if (m.cfg.country !== mine) return;
    const old = document.getElementById('travelAsk'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'travelAsk';
    el.style.cssText = 'position:fixed;left:50%;top:90px;transform:translateX(-50%);z-index:30;background:rgba(20,18,14,.9);color:#f3e6c8;border:2px solid rgba(243,230,200,.5);border-radius:10px;padding:10px 14px;font:600 15px Oswald,sans-serif;text-align:center;max-width:calc(100vw - 32px)';
    const p = document.createElement('p'); p.textContent = t('net.hostBack', { to: t('cname.' + m.cfg.country) }); el.appendChild(p);
    const row = document.createElement('div'); row.className = 'row';
    const join = document.createElement('button'); join.className = 'btn small primary'; join.textContent = t('net.joinAgain');
    const no = document.createElement('button'); no.className = 'btn small'; no.textContent = t('net.keepAlone');
    row.append(join, no); el.appendChild(row); document.body.appendChild(el);
    // (the HQs you took or lost on your own go with you: the host's world gets them first)
    join.onclick = () => { el.remove(); const G = app.game; this.send({ t: 'rejoin', country: G && G.cfg.country, forts: G && G.forts ? G.forts.list.map((f) => f.owner) : null }); };
    no.onclick = () => el.remove();
    sfx.tick && sfx.tick();
  }
  // the bar while you play on your own: where the host is, and that you can join them again
  showAway(on) {
    if (!this.bar) return;
    if (this.chatBtn) this.chatBtn.hidden = on;
    if (this.chatEl) this.chatEl.hidden = on;
    if (!on) return;
    this.bar.hidden = false;
    this.bar.textContent = t('net.awayBar', { to: t('cname.' + (this.hostAt || '')) });
  }
  // (host) a friend who stayed behind wants to join you again: your world as it is now, and where you are
  rejoin(c, m = {}) {
    const g = this.game;
    if (!g || this.mode !== 'war') return;
    // what changed while they played this country on their own: the HQs their side took or lost
    if (m.country === g.cfg.country && Array.isArray(m.forts) && g.forts) {
      const team = this.teamOf(c.pid), other = team === 'ally' ? 'enemy' : 'ally', P = this.players.get(c.pid);
      g.forts.list.forEach((f, i) => {
        const o = m.forts[i];
        if (!o || o === 'none') return;
        const now = o === 'ally' ? team : other;
        if (f.owner === now) return;
        // the old garrison was beaten in their game: it goes, and a garrison of the new side holds the HQ
        const E = g.enemies;
        for (const sd of E.list.slice()) if (sd.alive && sd.faction !== now && g.forts.inside(f, sd.pos)) E.remove(sd);
        g.forts.setOwnerQuiet(f, now);
        E.garrison(f, now, 4);
        g.hud.toast(t(now === team && team !== this.team ? 'net.tookAway' : 'net.changedAway', { name: P ? P.name : '?', hq: f.name }), 'warn');
      });
    }
    this.sendTo(c, { t: 'travel', cfg: g.cfg, edits: g.world.serializeEdits(), by: 'hq', time: g.time, rejoin: true });
    const p = g.player.pos;
    this.sendTo(c, { t: 'arrived', by: 'hq', x: r2(p.x), y: r2(p.y), z: r2(p.z), chute: false });
  }
  // (host) a friend asks to travel to another country: Go or Stay
  travelAsk(pid, to, by) {
    const g = this.game, P = this.players.get(pid);
    if (!g || !g.campaign || !to || to === g.cfg.country) return;
    const old = document.getElementById('travelAsk'); if (old) old.remove();
    const el = document.createElement('div'); el.id = 'travelAsk'; el.className = 'warAlertLike';
    el.style.cssText = 'position:fixed;left:50%;top:90px;transform:translateX(-50%);z-index:30;background:rgba(20,18,14,.88);color:#f3e6c8;border:2px solid rgba(243,230,200,.5);border-radius:10px;padding:10px 14px;font:600 15px Oswald,sans-serif;text-align:center';
    const nm = document.createElement('p'); nm.textContent = t('net.travelReq', { name: P ? P.name : '?', to: t('cname.' + to) }); el.appendChild(nm);
    const row = document.createElement('div'); row.className = 'row';
    const go = document.createElement('button'); go.className = 'btn small primary'; go.textContent = t('net.travelGo');
    const no = document.createElement('button'); no.className = 'btn small'; no.textContent = t('net.travelNo');
    row.append(go, no); el.appendChild(row); document.body.appendChild(el);
    const act = (yes) => { el.remove(); if (yes && this.game === g) this.app.travel({ to, by: by === 'boat' && COUNTRY[to] && COUNTRY[to].coast ? 'boat' : 'plane', n: g.enemies.followers().length }); };
    go.onclick = () => act(true); no.onclick = () => act(false);
    sfx.tick && sfx.tick();
    setTimeout(() => el.remove(), 20000);
  }
  // (host, open world) you leave for another country: your friends come with you
  sendTravel(next) { this.toAll({ t: 'travel', cfg: next.cfg, edits: next.edits || null, by: next.arrival && next.arrival.by, time: this.game ? this.game.time : 0 }); }
  // a trip (or the host's): the old map's things go; the next map attaches again
  leaveMap() {
    for (const P of this.players.values()) { this.dropAvatar(P); P.st = null; P.pos = null; P.seen = 0; }      // (positions from the old map mean nothing on the next)
    for (const m of this.bagMeshes.values()) m.removeFromParent();
    this.bagMeshes.clear(); this.bags = [];
    for (const d of this.decoyList()) this.dropDecoy(d);
    this.game = null; this.waiting = []; this.out = [];
  }
  // (host) where a joining friend starts: with you (co-op, your team), or at an HQ of the other side
  teamSpawn(team) {
    const g = this.game, p = g.player.pos;
    if (team === 'ally') return { x: p.x + 1.5, y: p.y + 0.5, z: p.z + 1.5 };
    const f = g.forts.list.filter((x) => x.owner === 'enemy').sort((a, b) => Math.hypot(b.cx - p.x, b.cz - p.z) - Math.hypot(a.cx - p.x, a.cz - p.z))[0];
    if (f) return { x: f.center.x, y: f.base + 1, z: f.center.z };
    const s = g.enemies.farSpot(90, 'enemy');
    return s ? { x: s.x, y: s.y + 1, z: s.z } : { x: p.x + 60, y: p.y + 2, z: p.z };
  }
  // (host) an outlaw hits another player
  hurtPlayer(id, dmg, cause, from, by) { this.sendTo(this.conns.get(id), { t: 'hurt', dmg, cause, by, from: [r2(from.x), r2(from.z)] }); }
  gotHurt(m) {
    const g = this.game, p = g.player;
    if (!g || g.dying || g.dead) return;
    const from = m.from ? { x: m.from[0], y: p.pos.y, z: m.from[1] } : null;
    this.lastBy = { name: m.by || null, id: m.byId || null, how: m.how || null, at: performance.now() };
    g.damage(m.dmg * (m.head ? 2 : 1), m.cause || 'shot', from);
  }
  // (guest) your hit on an outlaw: the host's outlaw takes it
  hitMan(id, dmg, head, how) { this.sendTo(this.hostConn, { t: 'hitMan', id, dmg, head, how }); }
  // you died: who did it goes round, and your things stay in a bag where you fell
  died(items, at) {
    const L = this.lastBy && performance.now() - this.lastBy.at < 12000 ? this.lastBy : null, by = L ? L.name : null, byId = L ? L.id : null, how = L ? L.how : null;
    this.lastBy = null;
    const pos = [r2(at.x), r2(at.y), r2(at.z)];
    if (this.host) { this.feed(this.name, by); if (byId) this.credit(byId, 'player', false, how); if (Object.keys(items).length) this.addBag(this.name, items, pos); }
    else { this.sendTo(this.hostConn, { t: 'died', by, byId, how }); if (Object.keys(items).length) this.sendTo(this.hostConn, { t: 'bag', items, at: pos }); }
  }
  feed(a, b) {
    const m = { t: 'msg', k: b ? 'net.killedBy' : 'net.died', p: { a, b } };
    this.toAll(m); this.toast(t(m.k, m.p));
  }
  // an outlaw's knife on the host: who did it, for the bag message
  // an invite: a link that opens the game on "<name> invites you", ready to join
  inviteLink() { return location.origin + location.pathname + '?join=' + encodeURIComponent(this.code) + '&from=' + encodeURIComponent(this.name); }
  fx(k, extra = {}) { this.send(Object.assign({ t: 'fx', id: this.myId, k }, extra)); }
  hurtBy(name) { this.lastBy = { name, id: null, at: performance.now() }; }
  // (host) a kill goes to whoever made it: the host's own abilities, or that player's
  credit(id, k, boss = false, how = null) {
    if (id === 'H') this.gotCredit({ k, boss, how });
    else this.sendTo(this.conns.get(id), { t: 'credit', k, boss, how });
  }
  // a kill (or a wave) of yours: your abilities and your record
  gotCredit(m) {
    const g = this.game;
    if (this.mode === 'war') {
      // War: your rank (soldiers, players, forts, battles won)
      if (!g.record) return;
      if (m.k === 'fort') g.record.fort(); else if (m.k === 'battle') g.record.battle(); else g.record.warKill(m.k === 'player' ? 'player' : 'soldier', m.how || {}, !!m.boss);
      return;
    }
    if (m.k === 'wave') { if (g.record) g.record.wave(); return; }
    if (g.powers) g.powers.addKill(m.k, !!m.boss);
    if (g.record) g.record.kill(m.k, m.how || {}, !!m.boss);
  }
  // ---- decoys (an ability): a false you on everyone's screen, radar and map ----------------
  sendDecoy(d, dur) { this.send({ t: 'decoy', id: this.myId, name: this.name, lv: this.game.record ? this.game.record.level : 1, x: r2(d.x), y: r2(d.y), z: r2(d.z), yaw: r2(d.yaw), dur }); }
  addDecoy(m) {
    const old = (this.decoys || (this.decoys = new Map())).get(m.id);
    if (old) this.dropDecoy(old);
    const g = this.game, R = new Character('civ', 'player', 2), T = titleOf(m.lv || 1), tag = nameTag((m.name || this.nameOf(m.id)) + ' · ' + t('rec.lv', { n: m.lv || 1 }) + ' ' + t('rec.title.' + T.id), T.color);
    g.scene.add(R.root); g.scene.add(tag);
    this.decoys.set(m.id, { id: m.id, name: m.name, pos: new THREE.Vector3(m.x, m.y, m.z), yaw: m.yaw, until: performance.now() + m.dur * 1000, rig: R, tag });
  }
  dropDecoy(d) { d.rig.dispose(); d.tag.removeFromParent(); d.tag.material.map.dispose(); d.tag.material.dispose(); this.decoys.delete(d.id); }
  decoyList() { return this.decoys ? [...this.decoys.values()] : []; }
  updateDecoys(dt) {
    for (const d of this.decoyList()) {
      if (performance.now() > d.until) { this.dropDecoy(d); continue; }
      d.rig.pose({ speed: 0, look: 0, pitch: 0 }, dt); d.rig.place(d.pos, d.yaw, d.pos.y);
      d.tag.position.set(d.pos.x, d.pos.y + 2.2, d.pos.z);
    }
  }

  // (host) the other players as the animals see them (net.shims: stand-ins with a position)
  updateShims() {
    const out = [];
    for (const P of this.players.values()) {
      if (!P.st || !P.pos || (P.st[6] & 4) || performance.now() - (P.seen || 0) > 6000) continue;
      const S = P.shim || (P.shim = { remote: P.id, pos: P.pos, vel: new THREE.Vector3(), flying: false });
      S.pos = P.pos; S.crouch = !!(P.st[6] & 1); S.running = !!(P.st[6] & 2);
      const sp = P.st[7] || 0; S.vel.set(Math.sin(-P.yaw) * sp, 0, -Math.cos(P.yaw) * sp);
      out.push(S);
    }
    this.shimList = out;
  }
  shims() { return this.shimList; }
  // (guest) your shot or knife hit one of the host's animals
  hitAnimal(id, dmg, silent) { this.sendTo(this.hostConn, { t: 'hitAn', id, dmg, silent }); }
  // the other players on the maps (blue)
  mapMarks() {
    const out = [];
    for (const P of this.players.values()) if (P.pos && P.st && !(P.st[6] & 8) && performance.now() - (P.seen || 0) < 6000) out.push({ x: P.pos.x, z: P.pos.z, name: P.name, dead: !!(P.st[6] & 4) });     // (Shadow: off the maps)
    for (const d of this.decoyList()) out.push({ x: d.pos.x, z: d.pos.z, name: d.name, dead: false });
    return out;
  }

  // ---- chat -------------------------------------------------------------------------------
  openChat() { if (this.game && !this.game.overlay) this.app.openPanel('chat', {}); }
  say(text) {
    const s = String(text || '').trim().slice(0, 120);
    if (!s) return;
    this.addChat(this.name, s);
    if (this.host) this.toAll({ t: 'chat', n: this.name, s }); else this.sendTo(this.hostConn, { t: 'chat', s });
  }
  addChat(name, s) {
    this.chat.push({ name, s, at: performance.now() });
    if (this.chat.length > 40) this.chat.shift();
    this.chatDirty = true;
    sfx.tick && sfx.tick();
  }
  updateChat() {
    if (!this.chatEl) return;
    const now = performance.now(), recent = this.chat.filter((l) => now - l.at < 15000).slice(-6);
    const key = recent.map((l) => l.at).join(',');
    if ((this.placeT = (this.placeT || 0) - 1) <= 0) { this.placeT = 30; this.placeChat(); }     // (the radar's size can change with the window)
    if (key === this.chatKey && !this.chatDirty) return;
    this.chatKey = key; this.chatDirty = false;
    this.chatEl.replaceChildren(...recent.map((l) => { const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = l.name + ': '; d.append(b, l.s); return d; }));
    const on = document.body.classList.contains('ingame');
    this.chatEl.hidden = !on || !recent.length; this.chatBtn.hidden = !on;
    this.placeChat();
  }
  // the Chat button: beside the radar, level with its lower edge (the space under the radar
  // is for the squad list and the ability buttons); the lines just under it, clear of the squad list
  placeChat() {
    const mm = document.getElementById('minimap'), r = mm && mm.offsetParent ? mm.getBoundingClientRect() : null;
    const ok = r && r.width && r.height;
    const top = ok ? Math.round(r.bottom - 42) : 12, left = ok ? Math.round(r.right + 10) : 12;
    if (this.chatTop === top && this.chatLeft === left) return;
    this.chatTop = top; this.chatLeft = left;
    this.chatBtn.style.top = top + 'px'; this.chatBtn.style.left = left + 'px';
    const cl = Math.max(left, 234);
    this.chatEl.style.top = (top + 50) + 'px'; this.chatEl.style.left = cl + 'px'; this.chatEl.style.maxWidth = Math.max(160, Math.min(420, innerWidth - cl - 16)) + 'px';
  }

  // ---- your own copy of the world ---------------------------------------------------------------
  // (guest) keep a copy of your friend's world on this device (as your Siege: Continue your Siege)
  copyWorld() {
    const g = this.game, T = g.town;
    if (!T || !T.siege) return false;
    const S = T.siege;
    for (const v of S.men || []) v.waveN = v.waveN || S.started;
    const ok = saveSiege(T.toSave(), g.world.serializeEdits());
    g.hud.toast(t(ok ? 'net.copied' : 'hud.saveFail')); if (ok) sfx.done();
    return ok;
  }

  // ---- bags -------------------------------------------------------------------------------
  addBag(name, items, at) {
    this.bags.push({ id: 'b' + this.bagSeq++, name, x: at[0], y: at[1], z: at[2], items });
    if (this.bags.length > 30) this.bags.shift();
    this.toAll({ t: 'bags', b: this.bags });
  }
  bagOptions(p) {
    const b = this.bags.find((x) => Math.hypot(x.x - p.x, x.z - p.z) < 2.5 && Math.abs(x.y - p.y) < 2.5);
    return b ? [{ a: 'netbag', label: t('net.takeBag', { name: b.name }), run: () => this.takeBag(b.id) }] : [];
  }
  takeBag(id) {
    const b = this.bags.find((x) => x.id === id);
    if (!b) return;
    if (this.host) { this.bags = this.bags.filter((x) => x !== b); this.giveItems(b.items, b.name); this.toAll({ t: 'bags', b: this.bags }); }
    else this.sendTo(this.hostConn, { t: 'take', id });
  }
  giveItems(items, name, kind) {
    const g = this.game;
    let n = 0;
    const plain = kind === 'skin' || kind === 'pick';
    for (const [id, k] of Object.entries(items || {})) if (ITEMS[id] && k > 0) { g.give(id, k, !plain); n += k; }
    g.hud.dirtyHotbar = true;
    if (plain) { if (kind === 'pick') sfx.click(); return; }          // (skinning: the usual "you got..." notes)
    g.hud.toast(t('net.tookBag', { name, n })); sfx.done();
  }
  updateBags() {
    const g = this.game, ids = new Set(this.bags.map((b) => b.id));
    for (const [id, m] of this.bagMeshes) if (!ids.has(id)) { m.removeFromParent(); this.bagMeshes.delete(id); }
    for (const b of this.bags) {
      if (this.bagMeshes.has(b.id)) continue;
      const m = new THREE.Mesh(BAG_GEO, BAG_MAT);
      m.position.set(b.x, b.y + 0.2, b.z); m.rotation.y = Math.random() * 6;
      g.scene.add(m); this.bagMeshes.set(b.id, m);
    }
  }
}
const BAG_GEO = new THREE.BoxGeometry(0.55, 0.38, 0.4);
const BAG_MAT = new THREE.MeshLambertMaterial({ color: 0x6b4a2a });

// a name over a player's head
function nameTag(name, color = '#f3e6c8') {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64;
  const x = c.getContext('2d');
  x.font = 'bold 30px Oswald, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = 'rgba(0,0,0,0.5)'; const w = Math.min(506, x.measureText(name).width + 24); x.fillRect(256 - w / 2, 10, w, 44);
  x.fillStyle = color; x.fillText(name, 256, 33);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  s.scale.set(2.6, 0.325, 1);
  return s;
}
