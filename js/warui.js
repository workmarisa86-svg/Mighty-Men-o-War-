// War, Stage 2 screens: the world map (opened from the war-map table in
// the officer's room), the armory, the battle list and the end screens.
import { t } from './i18n.js';
import { COUNTRIES, COUNTRY, WEATHER, BATTLES, BATTLE, LANDS, CAMP } from './countries.js';
import { flagURL } from './nations.js';
import { OWNER_COLORS } from './minimap.js';
import { battlesDone } from './battle.js';
import { sfx } from './audio.js';
import { carryCap, titleKey } from './record.js';
import { ITEMS } from './items.js';
import { M, loadWar } from './modes.js';     // War's own code and the map shapes load with a War game

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ring = (str) => { const n = str.split(',').map(Number); let d = ''; for (let i = 0; i < n.length; i += 2) d += (i ? 'L' : 'M') + n[i] + ',' + n[i + 1]; return d + 'Z'; };
// a label point: the middle of the biggest outline
function labelAt(rings) {
  let best = null, bestA = -1;
  for (const r of rings) {
    const n = r.split(',').map(Number);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < n.length; i += 2) { x0 = Math.min(x0, n[i]); x1 = Math.max(x1, n[i]); y0 = Math.min(y0, n[i + 1]); y1 = Math.max(y1, n[i + 1]); }
    const a = (x1 - x0) * (y1 - y0);
    if (a > bestA) { bestA = a; best = [(x0 + x1) / 2, (y0 + y1) / 2]; }
  }
  return best;
}
export const wxName = (k) => t('wx.' + k);
// Europe is small on a world map: a closer view, and a row of country buttons
const EUROPE = ['uk', 'fr', 'de', 'it', 'pl', 'no', 'gr'];
const EU_BOX = '400 28 272 120';

export function installWarUI(UI) {
  const P = UI.prototype;

  // ---- the world map ---------------------------------------------------------
  P.r_worldmap = function ({ focus = null, defend = false, view = null } = {}) {
    const g = this.app.game, C = g.campaign;
    if (!C) { this.app.closePanel(); return; }
    const me = C.side, here = C.id;
    if (!M.war) { loadWar().then(() => this.show('worldmap', { focus, defend, view })); return; }
    const { MAP_W, MAP_H, MAP_SHAPES } = M.mapdata;
    M.prepareTravel(me, g.enemies.followers().map((f) => f.nation));      // build the travel scene's textures ahead
    const sel = focus || this.mapSel || here;
    this.mapSel = sel;
    const eu = (view || this.mapView || (EUROPE.includes(sel) ? 'eu' : 'world')) === 'eu';
    this.mapView = eu ? 'eu' : 'world';
    const fill = (id) => (C.rec(id).owner === me ? OWNER_COLORS.ally : OWNER_COLORS.enemy);
    const shapes = COUNTRIES.map((c) => `<g class="ctry ${c.id === sel ? 'sel' : ''}" data-c="${c.id}">${MAP_SHAPES[c.id].map((r) => `<path d="${ring(r)}" fill="${fill(c.id)}"/>`).join('')}</g>`).join('');
    // online: everyone plays in the host's country (they travel together): marked with the players' names
    const net = g.net, players = net ? [net.name, ...[...net.players.values()].map((P) => P.name)].filter(Boolean) : [];
    const labels = COUNTRIES.map((c) => { const [x, y] = labelAt(MAP_SHAPES[c.id]); return `<text x="${x}" y="${y}" class="${c.id === here ? 'here' : ''} ${EUROPE.includes(c.id) ? 'eu-l' : ''}">${esc(t('cname.' + c.id))}${c.id === here ? ' ★' : ''}${c.id === here && players.length > 1 ? ' 👥' + players.length : ''}</text>`; }).join('');
    const land = MAP_SHAPES.land.map((r) => `<path d="${ring(r)}"/>`).join('');
    const svg = `<svg class="wmap ${eu ? 'eu' : ''}" viewBox="${eu ? EU_BOX : `0 0 ${MAP_W} ${MAP_H}`}" preserveAspectRatio="xMidYMid meet"><rect width="${MAP_W}" height="${MAP_H}" class="sea"/><g class="neutral">${land}</g>${shapes}<g class="labels">${labels}</g></svg>`;
    // the chosen country's panel
    const c = COUNTRY[sel], r = C.rec(sel), wx = WEATHER[c.climate];
    const mine = r.owner === me;
    const hqMine = sel === here ? g.forts.list.filter((f) => f.owner === 'ally').length : r.hq ? r.hq.filter((s) => s === me).length : mine ? c.hqs : 0;
    // who comes along: your squad only, or your squad plus other allies in this
    // country who are not in it (garrisons, soldiers in the field)
    const avail = C.available(), squadN = g.enemies.followers().length;
    if (this.mapAll == null || this.mapAllFor !== here) { this.mapAll = squadN === 0; this.mapAllFor = here; }
    const all = this.mapAll && avail > squadN;
    const lo = all ? Math.max(squadN, Math.min(10, avail)) : squadN, hi = all ? Math.max(lo, Math.min(30, avail)) : squadN;
    const n = Math.max(lo, Math.min(hi, this.mapN || Math.min(20, hi)));
    const go = sel !== here;
    // men of yours in another country can be called here (and left here)
    const callN = net && net.guest ? 0 : C.callable(sel), incoming = C.camp.incoming.filter((m) => m.to === here);
    const info = `<div class="cinfo">
      <div class="chead"><img src="${flagURL(c.id)}" alt=""><h3>${esc(t('cname.' + sel))}</h3>
        <span class="wx" title="${esc(wxName(c.climate))}">${wx.icon}</span><span class="muted small">${esc(wxName(c.climate))}</span></div>
      <p>${t('wm.owner')}: <b class="${mine ? 'ally' : 'enemy'}">${t('side.' + r.owner)}</b>${sel === here ? ` · <i>${t('wm.youAreHere')}</i>` : ''}</p>
      <p>${t('wm.garrison')}: ${t('side.allies')} <b>${r.gar.allies}</b> · ${t('side.axis')} <b>${r.gar.axis}</b></p>
      <p>${t('wm.hqs', { n: c.hqs, mine: hqMine })} · ${esc(t('land.' + c.land))}</p>
      ${go ? `<div class="bring"><div class="seg tabs"><button data-who="squad" class="${all ? '' : 'on'}">${t('wm.squadOnly', { n: squadN })}</button><button data-who="all" class="${all ? 'on' : ''}" ${avail > squadN ? '' : 'disabled'}>${t('wm.withAllies')}</button></div>
        <label>${t('wm.bring')}: <b id="nval">${n}</b></label>
        <input type="range" id="nrange" min="${lo}" max="${hi}" value="${n}" ${hi <= lo ? 'disabled' : ''}>
        <p class="muted small">${t(all ? 'wm.withAlliesHint' : 'wm.squadOnlyHint')}</p>
        <p class="muted small">${t('wm.restStay', { n: Math.max(0, (C.here.gar[me] || 0) - n) })}</p></div>
      <div class="row"><button class="btn primary" data-go="plane">✈ ${t('wm.plane')}</button>
        <button class="btn" data-go="boat" ${c.coast ? '' : 'disabled'}>⚓ ${t('wm.boat')}</button></div>
      ${c.coast ? '' : `<p class="muted small">${t('wm.noCoast')}</p>`}` : ''}
      ${callN > 0 ? `<div class="bring"><p><b>${t('wm.callTitle')}</b></p><label>${t('wm.callN')}: <b id="cval">${Math.min(10, callN)}</b></label>
        <input type="range" id="crange" min="1" max="${callN}" value="${Math.min(10, callN)}"><p class="muted small">${t('wm.callHint', { s: CAMP.callSecs })}</p>
        <div class="row"><button class="btn" id="callmen">${t('wm.callGo', { name: t('cname.' + here) })}</button></div></div>` : ''}
      ${sel === here && incoming.length ? `<p class="small">${incoming.map((m) => t('wm.incoming', { n: m.n, from: t('cname.' + m.from), s: Math.ceil(m.t) })).join('<br>')}</p>` : ''}
      ${sel === here && players.length > 1 ? `<p class="small">👥 ${t('wm.playersHere', { names: players.map(esc).join(', ') })}</p>` : ''}
      ${defend ? `<p class="warn small">${t('wm.defendHint')}</p>` : ''}
    </div>`;
    const chips = `<div class="seg tabs wview"><button data-v="world" class="${eu ? '' : 'on'}">${t('wm.world')}</button><button data-v="eu" class="${eu ? 'on' : ''}">${t('wm.europe')}</button></div>
      <div class="cchips">${COUNTRIES.map((k) => `<button class="cchip ${k.id === sel ? 'on' : ''} ${C.rec(k.id).owner === me ? 'ally' : 'enemy'}" data-pick="${k.id}"><img src="${flagURL(k.id)}" alt="">${esc(t('cname.' + k.id))}</button>`).join('')}</div>`;
    const panel = this.panel(t('wm.title'), `${chips}<div class="wmapwrap">${svg}</div>${info}`, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => this.show('worldmap', { focus: sel, defend, view: b.dataset.v }));
    panel.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => this.show('worldmap', { focus: b.dataset.pick, defend }));
    panel.classList.add('worldpanel');
    panel.querySelectorAll('.ctry').forEach((el) => el.addEventListener('click', () => { this.show('worldmap', { focus: el.dataset.c, defend }); }));
    panel.querySelectorAll('[data-who]').forEach((b) => b.onclick = () => { this.mapAll = b.dataset.who === 'all'; this.mapN = null; this.show('worldmap', { focus: sel, defend, view: this.mapView }); });
    const cr = panel.querySelector('#crange');
    if (cr) {
      cr.oninput = () => { panel.querySelector('#cval').textContent = cr.value; };
      panel.querySelector('#callmen').onclick = () => { const n = C.callMen(sel, +cr.value); if (n) { g.hud.toast(t('wm.called', { n, from: t('cname.' + sel), s: CAMP.callSecs })); sfx.done(); } this.show('worldmap', { focus: here, view: this.mapView }); };
    }
    const rg = panel.querySelector('#nrange');
    if (rg) rg.oninput = () => { this.mapN = +rg.value; panel.querySelector('#nval').textContent = rg.value; };
    panel.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => {
      const take = rg ? +rg.value : n;
      // online, a friend: the host decides; ask them to go there
      if (g.net && g.net.guest) { g.net.send({ t: 'travelReq', to: sel, by: b.dataset.go }); g.hud.toast(t('net.travelAsked', { name: t('cname.' + sel) })); this.app.closePanel(); return; }
      this.app.game.overlay = null;
      this.app.travel({ to: sel, by: b.dataset.go, n: take });
    });
  };

  // ---- the armory: weapons, grenades and explosives -------------------------
  P.r_armory = function () {
    const g = this.app.game;
    const stock = [['rifle', 1], ['smg', 1], ['pistol', 1], ['spistol', 1], ['sniper', 1], ['grenade', 4], ['smoke', 2], ['gasbomb', 2], ['gasmask', 1], ['tnt', 3], ['helmet', 1], ['vest', 1]];
    const rows = stock.map(([id, k]) => `<div class="shop-row"><span>${t('item.' + id)} ×${k}</span><b>${g.count(id)} / ${carryCap(id, g.record ? g.record.level : 1)}</b>
      <button class="btn small primary" data-take="${id}" data-k="${k}">${t('hq.take')}</button></div>`).join('');
    // what you can carry grows with your War rank (record.js)
    const L = g.record ? g.record.level : 1, capOf = (id) => carryCap(id, L);
    const carry = `<p class="small">${t('hq.carry', { rank: g.record ? t(titleKey(g.record.title().id, true)) : '', g: capOf('grenade'), s: capOf('smoke'), x: capOf('tnt') })}</p>`;
    const panel = this.panel(t('hq.armory'), `<p class="muted small">${t('hq.armoryNote')}</p>${carry}<div class="menu"><button class="btn primary" id="rearm">${t('hq.rearm')}</button></div><div class="shop">${rows}</div>`, { wide: true, onBack: () => this.app.closePanel() });
    // Re-arm: everything at once, up to what you can carry (after a death, one tap)
    panel.querySelector('#rearm').onclick = () => { for (const [id] of stock) { const cap = capOf(id); if (g.count(id) < cap) g.give(id, cap - g.count(id), true); } g.hud.dirtyHotbar = true; sfx.done(); this.show('armory'); };
    panel.querySelectorAll('[data-take]').forEach((b) => b.onclick = () => {
      const id = b.dataset.take, k = +b.dataset.k;
      const cap = capOf(id);
      if (g.count(id) >= cap) { g.hud.toast(t('hq.full')); sfx.error(); return; }
      g.give(id, Math.min(k, cap - g.count(id))); g.hud.dirtyHotbar = true; sfx.pickup ? sfx.pickup() : sfx.done();
      this.show('armory');
    });
  };

  // ---- the training camp (aim at the drill sergeant in an HQ of yours) -------
  P.r_camp = function (params = {}) {
    const g = this.app.game, C = g.campaign;
    if (!C) { this.app.closePanel(); return; }
    if (g.net && g.net.guest) { this.campGuest(params); return; }
    const me = C.side, K = C.camp, here = C.id;
    const h = C.hqsHeld(here, me), gar = C.here.gar[me] || 0, cap = h * CAMP.cap;
    const rate = C.trainRate(here, me), fed = K.food[me] >= 1;
    const mins = rate ? (1 / rate / 60).toFixed(1) : null;
    const prog = Math.round((((K.prog[here] || {})[me]) || 0) * 100);
    const food = Math.floor(K.food[me] || 0);
    // food you carry that the camp's cooks take (cooked meat feeds most)
    const foods = Object.keys(g.inv.counts).filter((id) => g.count(id) > 0 && ITEMS[id] && ITEMS[id].food);
    const worth = (id) => Math.max(1, Math.round(ITEMS[id].food / 9));
    const give = foods.length ? `<div class="shop">${foods.map((id) => `<div class="shop-row"><span>${t('item.' + id)} ×${g.count(id)}</span><b>+${worth(id) * g.count(id)}</b><button class="btn small primary" data-give="${id}">${t('camp2.give')}</button></div>`).join('')}</div>` : `<p class="muted small">${t('camp2.noFood')}</p>`;
    const squad = g.enemies.followers();
    const promo = squad.length ? `<div class="shop">${squad.map((s, i) => { const v = s.vet || 0, cost = CAMP.promote[v]; return `<div class="shop-row"><span>${esc(s.name)}</span><b>${'★'.repeat(v) || '—'}</b>${v < 3 ? `<button class="btn small" data-pro="${i}" ${food >= cost ? '' : 'disabled'}>${t('camp2.promoteBtn', { n: cost })}</button>` : `<span class="muted small">${t('camp2.max')}</span>`}</div>`; }).join('')}</div>` : `<p class="muted small">${t('camp2.noSquad')}</p>`;
    const R = g.record, rankLine = R && R.war ? `<p class="small">${t('camp2.rankNow', { rank: t(titleKey(R.title().id, true)), s: Math.round(R.speedMul() * 100), d: Math.round(R.dmgMul() * 100) })}</p>` : '';
    const body = `<p class="muted small">${t('camp2.intro')}</p>${rankLine}<p class="muted small">${t('camp2.rangeHint')}</p>
      <p>${t('camp2.status', { hq: h, men: gar, cap })}</p>
      <p>${rate ? t('camp2.rate', { m: mins }) + ' · ' + t(fed ? 'camp2.fed' : 'camp2.hungry') : t('camp2.full')}</p>
      <div style="height:8px;background:rgba(255,255,255,.12);border-radius:4px;overflow:hidden;margin:4px 0 10px"><i style="display:block;height:100%;width:${prog}%;background:#8fd26a"></i></div>
      <h4>${t('camp2.foodTitle')}: ${food} / ${CAMP.foodMax}</h4><p class="muted small">${t('camp2.foodHint')}</p>${give}
      <h4>${t('camp2.promoteTitle')}</h4><p class="muted small">${t('camp2.promoteHint')}</p>${promo}
      <p class="muted small">${t('camp2.trained', { n: K.trained[me] || 0 })}</p>`;
    const panel = this.panel(t('camp2.title'), body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-give]').forEach((b) => b.onclick = () => {
      const id = b.dataset.give, n = g.count(id);
      K.food[me] = Math.min(CAMP.foodMax, (K.food[me] || 0) + worth(id) * n);
      g.take(id, n); g.hud.dirtyHotbar = true; sfx.done();
      this.show('camp');
    });
    panel.querySelectorAll('[data-pro]').forEach((b) => b.onclick = () => {
      const s = squad[+b.dataset.pro], cost = CAMP.promote[s.vet || 0];
      if (!s || !s.alive || (K.food[me] || 0) < cost) return;
      K.food[me] -= cost; g.enemies.promote(s);
      g.hud.toast(t('camp2.promoted', { name: s.name })); sfx.done();
      this.show('camp');
    });
  };

  // (a friend online) your side's camp: the host's game keeps the numbers; you ask and it answers (net.js)
  P.campGuest = function ({ data = null } = {}) {
    const g = this.app.game, net = g.net;
    if (!data) { net.send({ t: 'campQ' }); this.panel(t('camp2.title'), `<p class="muted">${t('net.joining')}</p>`, { wide: true, onBack: () => this.app.closePanel() }); return; }
    const mins = data.rate ? (1 / data.rate / 60).toFixed(1) : null, cap = data.hq * CAMP.cap;
    const foods = Object.keys(g.inv.counts).filter((id) => g.count(id) > 0 && ITEMS[id] && ITEMS[id].food);
    const worth = (id) => Math.max(1, Math.round(ITEMS[id].food / 9));
    const give = foods.length ? `<div class="shop">${foods.map((id) => `<div class="shop-row"><span>${t('item.' + id)} ×${g.count(id)}</span><b>+${worth(id) * g.count(id)}</b><button class="btn small primary" data-give="${id}">${t('camp2.give')}</button></div>`).join('')}</div>` : `<p class="muted small">${t('camp2.noFood')}</p>`;
    const promo = data.squad.length ? `<div class="shop">${data.squad.map(([id, name, v]) => `<div class="shop-row"><span>${esc(name)}</span><b>${'★'.repeat(v) || '—'}</b>${v < 3 ? `<button class="btn small" data-pro="${id}" ${data.food >= CAMP.promote[v] ? '' : 'disabled'}>${t('camp2.promoteBtn', { n: CAMP.promote[v] })}</button>` : `<span class="muted small">${t('camp2.max')}</span>`}</div>`).join('')}</div>` : `<p class="muted small">${t('camp2.noSquad')}</p>`;
    const R = g.record, rankLine = R && R.war ? `<p class="small">${t('camp2.rankNow', { rank: t(titleKey(R.title().id, true)), s: Math.round(R.speedMul() * 100), d: Math.round(R.dmgMul() * 100) })}</p>` : '';
    const body = `<p class="muted small">${t('camp2.intro')}</p>${rankLine}<p class="muted small">${t('camp2.rangeHint')}</p>
      <p>${t('camp2.status', { hq: data.hq, men: data.men, cap })}</p>
      <p>${data.rate ? t('camp2.rate', { m: mins }) + ' · ' + t(data.food >= 1 ? 'camp2.fed' : 'camp2.hungry') : t('camp2.full')}</p>
      <div style="height:8px;background:rgba(255,255,255,.12);border-radius:4px;overflow:hidden;margin:4px 0 10px"><i style="display:block;height:100%;width:${Math.round(data.prog * 100)}%;background:#8fd26a"></i></div>
      <h4>${t('camp2.foodTitle')}: ${data.food} / ${CAMP.foodMax}</h4><p class="muted small">${t('camp2.foodHint')}</p>${give}
      <h4>${t('camp2.promoteTitle')}</h4><p class="muted small">${t('camp2.promoteHint')}</p>${promo}
      <p class="muted small">${t('camp2.trained', { n: data.trained })}</p>`;
    const panel = this.panel(t('camp2.title'), body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-give]').forEach((b) => b.onclick = () => { const id = b.dataset.give, n = g.count(id); net.send({ t: 'campFood', n: worth(id) * n }); g.take(id, n); g.hud.dirtyHotbar = true; sfx.done(); });
    panel.querySelectorAll('[data-pro]').forEach((b) => b.onclick = () => { net.send({ t: 'campPro', id: +b.dataset.pro }); sfx.done(); });
  };

  // ---- the end of the war ----------------------------------------------------
  P.r_warEnd = function ({ win }) {
    const g = this.app.game, st = g.stats;
    const body = `<p class="big">${t(win ? 'camp.victory' : 'camp.defeat')}</p><p>${t(win ? 'camp.victorySub' : 'camp.defeatSub')}</p>
      <ul class="steps"><li>${t('stats.countries')}: ${st.countries || 0}</li><li>${t('stats.enemies')}: ${st.enemies || 0}</li></ul>
      <div class="menu"><button class="btn primary" id="wemenu">${t('over.menu')}</button>${win ? `<button class="btn" id="wego">${t('camp.keepPlaying')}</button>` : ''}</div>`;
    this.panel(t(win ? 'camp.victoryTitle' : 'camp.defeatTitle'), body, { back: false });
    this.root.querySelector('#wemenu').onclick = () => this.app.quitToMenu();
    const k = this.root.querySelector('#wego'); if (k) k.onclick = () => this.app.closePanel();
  };

  // ---- battles ---------------------------------------------------------------------
  P.r_battles = function ({ side = 'allies', difficulty = 'medium' } = {}) {
    const done = battlesDone();
    const list = BATTLES.filter((b) => b.d === difficulty);
    const cards = list.map((b) => {
      const role = side === b.att ? 'attack' : 'defend';
      const wx = b.w.map(([, k]) => `<span title="${esc(wxName(k))}">${WEATHER[k].icon}</span>`).join(' → ');
      return `<div class="choice battle" data-b="${b.id}">
        <div class="bhead"><img src="${flagURL(b.c)}" alt=""><h3>${esc(t('battle.' + b.id))}</h3>${done[b.id] ? `<span class="done">✓ ${t('battle.completed')}</span>` : ''}</div>
        <p class="muted small">${esc(b.date)} · ${esc(t('cname.' + b.c))} · ${t('diff.' + b.d)}</p>
        <p><b>${t('battle.role.' + role)}</b> — ${t('battle.goal.' + role, { n: Math.min(2, COUNTRY[b.c].hqs) })}</p>
        <p class="small">${t('battle.by.' + (role === 'attack' ? b.by : 'hold'))} · ${t('battle.weather')}: ${wx}</p>
      </div>`;
    }).join('');
    const panel = this.panel(t('battle.title'), `<p class="muted small">${t('side.' + side)} · ${t('diff.' + difficulty)}</p><p class="muted small">${t('battle.note')}</p><div class="choices battles">${cards}</div>`,
      { wide: true, onBack: () => this.show('newgame', { step: 'final', side, difficulty }) });
    panel.querySelectorAll('[data-b]').forEach((c) => c.onclick = () => this.app.newGame({ side, difficulty, gameType: 'battle', battle: c.dataset.b }));
  };
  // the end of a tank battle or a dogfight
  P.r_vwarEnd = function ({ win, kills, mode, why }) {
    const g = this.app.game, cfg = g.cfg;
    const body = `<p class="big">${t(win ? 'vw.won' : why === 'crash' ? 'vw.crashed' : mode === 'tank' ? 'vw.tankLost' : 'vw.shotDown')}</p><p>${t('vw.kills', { n: kills })}</p>
      <div class="menu"><button class="btn primary" id="vagain">${t('battle.replay')}</button><button class="btn" id="vmenu">${t('vw.menu')}</button></div>`;
    this.panel(t(win ? 'battle.wonTitle' : 'battle.lostTitle'), body, { back: false });
    this.root.querySelector('#vagain').onclick = () => { this.app.quitToMenu(true); this.app.newGame({ side: cfg.side, difficulty: cfg.difficulty, gameType: cfg.gameType }); };
    this.root.querySelector('#vmenu').onclick = () => this.app.quitToMenu();
  };
  P.r_battleEnd = function ({ win, id }) {
    const g = this.app.game, cfg = g.cfg;
    const body = `<p class="big">${t(win ? 'battle.won' : 'battle.lost')}</p><p>${esc(t('battle.' + id))}</p>
      <div class="menu"><button class="btn primary" id="breplay">${t('battle.replay')}</button><button class="btn" id="blist">${t('battle.list')}</button></div>`;
    this.panel(t(win ? 'battle.wonTitle' : 'battle.lostTitle'), body, { back: false });
    this.root.querySelector('#breplay').onclick = () => { this.app.quitToMenu(true); this.app.newGame({ side: cfg.side, difficulty: cfg.difficulty, gameType: 'battle', battle: id }); };
    this.root.querySelector('#blist').onclick = () => this.app.quitToMenu();
  };
}
export { LANDS, BATTLE };
