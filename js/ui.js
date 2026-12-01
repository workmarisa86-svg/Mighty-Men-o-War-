// Menus and panels: main menu, new game setup, load, settings, pause,
// inventory and field crafting.
import { siegeBest } from './siege.js';
import { loadSiege } from './storage.js';
const hasSiege = () => !!loadSiege();
import { t, setLang, getLang } from './i18n.js';
import { DIFFICULTIES, SAVE_FORMAT, SEA } from './config.js';
import { listSaves, deleteSave, deleteAllSaves, loadTown } from './storage.js';
import { itemIcon, ITEMS, MATERIALS, RECIPES, RECIPE_CATS } from './items.js';
import { sfx } from './audio.js';
import { MANUAL, MANUAL_CATS, MANUAL_DEVICE } from './manual.js';
import { getDevice } from './i18n.js';
import { POWERS, POWER_IDS } from './powers.js';
// online join codes: a four-letter word in capitals (net.js makes them)
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '');
import { TIER, needFor, titleKey } from './record.js';
import { BATTLES } from './countries.js';
import { SIDE_NATIONS, flagURL } from './nations.js';
import { loadStats, resetStats, bestMedal } from './stats.js';
import { OWNER_COLORS } from './minimap.js';
import { installTownUI } from './townui.js';
import { installFrontierUI } from './frontierui.js';
import { installWarUI } from './warui.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Pre-rendered title art (img/, made by tools/render-art.mjs from art/*.svg).
export function heroArt() {
  return `<picture class="art"><source type="image/webp" sizes="(min-aspect-ratio: 155/100) 161vh, 100vw"
    srcset="img/mightyman-hero-640.webp 640w, img/mightyman-hero-1280.webp 1280w, img/mightyman-hero-1920.webp 1920w">
    <img src="img/mightyman-hero-1280.jpg" width="1280" height="796" alt="Mighty Men o' War — No one left behind" decoding="async"></picture>`;
}

export class UI {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('screen');
    this.current = null;
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('button, .choice');
      if (b && !b.disabled) sfx.click();
    });
  }

  show(name, params = {}) {
    // the static splash (index.html) gives way to the first real screen
    const sp = document.getElementById('splash');
    if (sp) requestAnimationFrame(() => sp.remove());
    this.current = { name, params };
    this.root.hidden = false;
    this.root.className = 'screen ' + name;
    this.root.innerHTML = '';
    try { this['r_' + name](params); }
    catch (e) {
      // a screen that fails to build never leaves the game stuck behind it
      console.error('screen ' + name, e);
      if (this.app.game) { this.app.game.overlay = null; this.hide(); }
    }
    if (!this.app.game && (name === 'start' || name === 'main') && this.app.menuMusic) this.app.menuMusic();
  }
  hide() { this.root.hidden = true; this.root.innerHTML = ''; this.current = null; }
  rerender() { if (this.current) this.show(this.current.name, this.current.params); }

  panel(title, body, opts = {}) {
    this.root.innerHTML = `<div class="panel ${opts.wide ? 'wide' : ''}">
      <h2>${esc(title)}</h2><div class="body">${body}</div>
      ${opts.back !== false ? `<div class="row end"><button class="btn ghost" data-act="back">${t('menu.back')}</button></div>` : ''}
    </div>`;
    const back = this.root.querySelector('[data-act=back]');
    if (back) back.onclick = opts.onBack || (() => this.show('main'));
    return this.root.querySelector('.panel');
  }

  langSwitch() {
    return `<div class="lang"><button data-lang="en" class="${getLang() === 'en' ? 'on' : ''}">English</button><button data-lang="es" class="${getLang() === 'es' ? 'on' : ''}">Español</button></div>`;
  }
  bindLang(el) {
    el.querySelectorAll('[data-lang]').forEach((b) => b.onclick = () => {
      this.app.settings.lang = b.dataset.lang; setLang(b.dataset.lang); this.app.applySettings(); this.rerender();
    });
  }

  // ----------------------------------------------------------- start
  // Two games share this engine: War (Mighty Men o' War) and Town Life.
  // The card pictures are plain files: img/war-card.webp, img/town-card.webp.
  r_start() {
    this.root.classList.add('art-screen', 'start-screen');
    const card = (go, img, name, sub) => `<button class="gamecard" data-go="${go}">
        <img src="img/${img}" width="800" height="600" alt="" decoding="async"><b>${name}</b><span>${sub}</span></button>`;
    this.root.innerHTML = `<h1 class="sr-only">Mighty Men o' War</h1>
      <p class="pick">${t('start.pick')}</p>
      <div class="gamecards">${card('main', 'war-card.webp', "Mighty Men o' War", t('start.warSub'))}${card('town', 'town-card.webp', 'Town Life', t('start.townSub'))}</div>
      <div class="row siegerow">${hasSiege() ? `<button class="btn primary siegebtn" id="siegego">${t('siege.continue')}</button><button class="btn siegebtn" id="siegenew">${t('siege.new')}</button>` : `<button class="btn primary siegebtn" id="siegenew">${t('siege.start')}</button>`}<button class="btn siegebtn" id="onlinego">${t('net.play')}</button>${siegeBest() ? `<span class="muted small">${t('siege.bestShort', { n: siegeBest() })}</span>` : ''}</div>
      <div class="extras">${this.langSwitch()}
      <button class="installbtn" id="installbtn" hidden>${t('menu.install')}</button>
      ${this.speakerBtn()}</div>
      <p class="ver">v${this.app.version}</p>`;
    this.app.bindInstall(this.root.querySelector('#installbtn'));
    this.root.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => this.show(b.dataset.go));
    const sg = this.root.querySelector('#siegego'), sn = this.root.querySelector('#siegenew');
    if (sg) sg.onclick = () => this.app.startSiege(false);
    this.root.querySelector('#onlinego').onclick = () => this.show('online');
    if (sn) sn.onclick = () => (hasSiege() ? this.confirm(t('siege.newConfirm'), () => this.app.startSiege(true), () => this.show('start')) : this.app.startSiege(true));
    this.bindLang(this.root);
    this.bindSpeaker();
  }
  // Online (Siege): host your Siege and share the code, or join a friend's with theirs
  r_online({ msg = '', pvp = false, busy = false, mode = 'siege', battle = null, side = 'allies', coop = true } = {}) {
    const s = this.app.settings, name = s.netName || '';
    const seg = (id, opts, cur) => `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const bat = battle || BATTLES[0].id;
    // Siege: your Siege (or a new one). War: a new battle world for playing together, co-op or versus
    const open = mode === 'war' && bat === 'open';
    const hostOpts = mode === 'war'
      ? `<p class="muted small">${t(open ? 'net.openNote' : 'net.warNote')}</p>
         ${open ? '' : `<p class="label">${t('net.battle')}</p><select id="nbattle">${BATTLES.map((b) => `<option value="${b.id}" ${b.id === bat ? 'selected' : ''}>${esc(t('battle.' + b.id))}</option>`).join('')}</select>`}
         <p class="label">${t('net.yourSide')}</p>${seg('nside', [['allies', t('side.allies')], ['axis', t('side.axis')]], side)}
         ${seg('ncoop', [['1', t('net.coop')], ['0', t('net.versus')]], coop ? '1' : '0')}
         <p class="muted small">${t(coop ? 'net.coopNote' : 'net.versusNote')}</p>`
      : `<p class="muted small">${t(hasSiege() ? 'net.hostSaved' : 'net.hostNew')}</p>${seg('npvp', [['0', t('net.pvpOff')], ['1', t('net.pvpOn')]], pvp ? '1' : '0')}`;
    this.root.innerHTML = `<div class="panel narrow"><h2>${t('net.titleAll')}</h2>
      <p class="muted small">${t('net.intro')}</p>
      <p class="label">${t('net.name')}</p><input id="nname" maxlength="16" value="${esc(name)}" placeholder="${t('net.namePh')}">
      <h3>${t('net.hostTitle')}</h3>
      ${seg('nmode', [['siege', t('net.modeSiege')], ['war', t('net.modeWar')], ['open', t('net.modeOpen')]], mode === 'war' && bat === 'open' ? 'open' : mode)}
      ${hostOpts}
      <div class="menu"><button class="btn primary" id="nhost" ${busy ? 'disabled' : ''}>${t('net.host')}</button></div>
      <h3>${t('net.joinTitle')}</h3>
      <input id="ncode" maxlength="6" placeholder="WOLF" autocapitalize="characters" autocomplete="off">
      <div class="menu"><button class="btn primary" id="njoin" ${busy ? 'disabled' : ''}>${t('net.join')}</button></div>
      <p class="netmsg" id="nmsg">${esc(msg)}</p>
      <div class="menu"><button class="btn ghost" id="nback">${t('menu.back')}</button></div></div>`;
    const $ = (q) => this.root.querySelector(q);
    const st = { mode, pvp, battle: bat, side, coop };
    const keep = () => { if ($('#nbattle')) st.battle = $('#nbattle').value; };
    const bind = (id, fn) => this.root.querySelectorAll('#' + id + ' button').forEach((b) => b.onclick = () => { this.root.querySelectorAll('#' + id + ' button').forEach((x) => x.classList.toggle('on', x === b)); fn(b.dataset.v); });
    bind('nmode', (v) => {
      keep(); s.netName = $('#nname').value.trim().slice(0, 16);
      // War battle and Open world: the same War hosting, a battle or a new war across the countries
      const next = v === 'open' ? { mode: 'war', battle: 'open' } : v === 'war' ? { mode: 'war', battle: st.battle === 'open' ? BATTLES[0].id : st.battle } : { mode: v };
      this.show('online', Object.assign({}, st, next));
    });
    bind('npvp', (v) => { st.pvp = v === '1'; });
    bind('nside', (v) => { st.side = v; });
    bind('ncoop', (v) => { keep(); s.netName = $('#nname').value.trim().slice(0, 16); this.show('online', Object.assign({}, st, { coop: v === '1' })); });
    const who = () => { const n = $('#nname').value.trim().slice(0, 16) || t('net.player'); s.netName = n; this.app.applySettings(); return n; };
    const fail = (e) => {
      const m = String((e && e.message) || 'error'), [kind, why] = m.split(':');
      const key = ['nocode', 'version', 'full', 'timeout', 'load', 'server', 'link'].includes(kind) ? kind : 'error';
      this.show('online', Object.assign({}, st, { msg: t('net.err.' + key) + (why ? ` (${why})` : '') }));
    };
    $('#nhost').onclick = () => {
      keep(); const name = who(); $('#nmsg').textContent = t('net.connecting'); $('#nhost').disabled = $('#njoin').disabled = true;
      this.app.hostOnline({ name, pvp: st.pvp, mode: st.mode, coop: st.coop, battle: st.battle, side: st.side }).catch(fail);
    };
    $('#njoin').onclick = () => {
      const code = $('#ncode').value.trim();
      if (!/^[A-Z]{4}$/.test(cleanCode(code))) { $('#nmsg').textContent = t('net.err.badcode'); return; }
      const name = who(); $('#nmsg').textContent = t('net.joining'); $('#nhost').disabled = $('#njoin').disabled = true;
      this.app.joinOnline({ name, code: cleanCode(code) }).catch(fail);
    };
    $('#nback').onclick = () => this.show('start');
  }
  // Online: invite a friend: a link to send (share it, or copy it into a message)
  r_netinvite() {
    const net = this.app.game && this.app.game.net;
    if (!net) { this.show('pause'); return; }
    const link = net.inviteLink(), text = t('net.inviteText', { name: net.name, code: net.code });
    this.root.innerHTML = `<div class="panel narrow"><h2>${t('net.invite')}</h2>
      <p>${t('net.inviteHow')}</p>
      <input id="ilink" readonly value="${esc(link)}">
      <div class="menu">${navigator.share ? `<button class="btn primary" id="ishare">${t('net.share')}</button>` : ''}<button class="btn ${navigator.share ? '' : 'primary'}" id="icopy">${t('net.copyLink')}</button>
      <button class="btn ghost" id="iback">${t('menu.back')}</button></div><p class="netmsg" id="imsg"></p></div>`;
    const $ = (q) => this.root.querySelector(q);
    if ($('#ishare')) $('#ishare').onclick = () => navigator.share({ title: "Mighty Men o' War", text, url: link }).catch(() => {});
    $('#icopy').onclick = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(text + ' ' + link); ok = true; } catch { const i = $('#ilink'); i.select(); try { ok = document.execCommand('copy'); } catch { ok = false; } }
      $('#imsg').textContent = t(ok ? 'net.copied2' : 'net.copyFail');
    };
    $('#ilink').onclick = (e) => e.target.select();
    $('#iback').onclick = () => this.show('pause');
  }
  // you opened a friend's invite: accept (no code to type) or say no
  r_netinvited({ code, from }) {
    const s = this.app.settings;
    this.root.innerHTML = `<div class="panel narrow center"><h2>${t('net.invitedTitle')}</h2>
      <p class="big">${t('net.invitedBy', { name: esc(from || t('net.player')), code: esc(code) })}</p>
      <p class="label">${t('net.name')}</p><input id="vname" maxlength="16" value="${esc(s.netName || '')}" placeholder="${t('net.namePh')}">
      <div class="menu"><button class="btn primary" id="vyes">${t('net.accept')}</button><button class="btn ghost" id="vno">${t('net.decline')}</button></div>
      <p class="netmsg" id="vmsg"></p></div>`;
    const $ = (q) => this.root.querySelector(q);
    $('#vyes').onclick = () => {
      const name = $('#vname').value.trim().slice(0, 16) || t('net.player'); s.netName = name; this.app.applySettings();
      $('#vmsg').textContent = t('net.joining'); $('#vyes').disabled = true;
      this.app.joinOnline({ name, code: cleanCode(code) }).catch((e) => {
        const m = String((e && e.message) || 'error'), [kind, why] = m.split(':');
        const key = ['nocode', 'version', 'full', 'timeout', 'load', 'server', 'link'].includes(kind) ? kind : 'error';
        this.show('online', { msg: t('net.err.' + key) + (why ? ` (${why})` : '') });
      });
    };
    $('#vno').onclick = () => this.show('start');
  }
  // Online: a line to the other players (Enter or T opens it)
  r_chat() {
    const net = this.app.game && this.app.game.net;
    if (!net) { this.app.closePanel(); return; }
    this.root.innerHTML = `<div class="panel narrow"><h2>${t('net.chat')}</h2><div class="chatlog" id="clog"></div>
      <input id="cin" maxlength="120" placeholder="${t('net.chatPh')}" autocomplete="off">
      <div class="row end">${net.guest && this.app.game.campaign ? `<button class="btn" id="cmap">${t('net.mapBtn')}</button>` : ''}<button class="btn ghost" id="cback">${t('menu.back')}</button><button class="btn primary" id="csend">${t('net.send')}</button></div></div>`;
    const $ = (q) => this.root.querySelector(q), log = $('#clog');
    // (a friend in the host's open world: the world map from here, to ask the host to travel)
    if ($('#cmap')) $('#cmap').onclick = () => this.app.openPanel('worldmap', {});
    for (const l of net.chat.slice(-14)) { const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = l.name + ': '; d.append(b, l.s); log.append(d); }
    log.scrollTop = log.scrollHeight;
    const send = () => { net.say($('#cin').value); this.app.closePanel(); };
    $('#csend').onclick = send; $('#cback').onclick = () => this.app.closePanel();
    $('#cin').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') send(); else if (e.key === 'Escape') this.app.closePanel(); };
    setTimeout(() => $('#cin').focus(), 30);
  }
  // Siege: you fell
  r_siegeover({ wave = 0, best = 0, record = false } = {}) {
    this.root.innerHTML = `<div class="panel narrow center"><h2>${t('siege.overTitle')}</h2>
      <p>${t('siege.overText', { n: wave })}</p>${record ? `<p class="big">${t('siege.record')}</p>` : ''}<p class="big">${t('siege.best', { n: best })}</p>
      <div class="menu"><button class="btn primary" id="sagain">${t('siege.again')}</button>
      <button class="btn ghost" id="smenu">${t('over.menu')}</button></div></div>`;
    this.root.querySelector('#sagain').onclick = () => { this.app.quitToMenu(true); this.app.startSiege(true); };
    this.root.querySelector('#smenu').onclick = () => { this.app.quitToMenu(true); };
  }
  speakerBtn() {
    return `<button class="speaker ${this.app.settings.musicMute ? 'off' : ''}" id="spk" title="${t('set.musicMute')}" aria-label="${t('set.musicMute')}"><svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path class="w" d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2"/><path class="x" d="M16 9l6 6M22 9l-6 6" stroke="currentColor" stroke-width="2"/></svg></button>`;
  }
  bindSpeaker() {
    const spk = this.root.querySelector('#spk');
    if (spk) spk.onclick = () => { const s = this.app.settings; s.musicMute = !s.musicMute; this.app.applySettings(); spk.classList.toggle('off', s.musicMute); };
  }

  // ------------------------------------------------------------- War menu
  r_main() {
    // War saves from before the sides (Allies / Axis) can't be converted:
    // say so once, then clear them
    const old = listSaves().filter((m) => (m.v || 1) < SAVE_FORMAT);
    if (old.length) {
      for (const m of old) deleteSave(m.id);
      this.panel(t('menu.oldSavesTitle'), `<p>${t('menu.oldSaves', { n: old.length })}</p>`, { onBack: () => this.show('main') });
      return;
    }
    const hasSaves = listSaves().length > 0;
    this.root.classList.add('art-screen');
    this.root.innerHTML = `${heroArt()}
      <h1 class="sr-only">Mighty Men o' War</h1>
      <div class="menu-zone">
      <div class="menu">
        <button class="btn" data-go="newgame">${t('menu.new')}</button>
        <button class="btn" data-go="load" ${hasSaves ? '' : 'disabled'}>${t('menu.load')}</button>
        <button class="btn" data-go="settings">${t('menu.settings')}</button>
        <button class="btn" data-go="manual">${t('menu.manual')}</button>
        <button class="btn" data-go="stats">${t('menu.stats')}</button>
        <button class="btn ghost" data-go="start">${t('menu.games')}</button>
      </div>
      <div class="extras">${this.langSwitch()}
      <button class="installbtn" id="installbtn" hidden>${t('menu.install')}</button>
      ${this.speakerBtn()}</div>
      </div>
      <p class="ver">v${this.app.version}</p>`;
    this.app.bindInstall(this.root.querySelector('#installbtn'));
    this.root.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => this.show(b.dataset.go, { what: b.dataset.what, from: 'main' }));
    this.bindLang(this.root);
    this.bindSpeaker();
  }

  // Manual: search, sort A-Z / Z-A, filter by category, open/close entries.
  r_manual({ from, q = '', sort = 'cat', cat = 'all', open = [] }) {
    const L = getLang();
    const cats = Object.keys(MANUAL_CATS);
    const body = `<div class="man-tools">
        <input id="mq" type="search" placeholder="${t('man.search')}" value="${esc(q)}">
        <div class="seg" id="msort">${[['cat', t('man.byCat')], ['az', 'A–Z'], ['za', 'Z–A']].map(([v, l]) => `<button data-v="${v}" class="${sort === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="man-cats">${[['all', t('man.all')], ...cats.map((c) => [c, MANUAL_CATS[c][L] || MANUAL_CATS[c].en])].map(([v, l]) => `<button data-c="${v}" class="${cat === v ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
      <div class="man-list" id="mlist"></div>
      <div class="row"><button class="btn ghost small" id="mexp">${t('man.expand')}</button><button class="btn ghost small" id="mcol">${t('man.collapse')}</button></div>`;
    const panel = this.panel(t('menu.manual'), body, { wide: true, onBack: () => this.show(from === 'pause' ? 'pause' : from === 'town' ? 'town' : 'main') });
    panel.classList.add('manual');
    const state = { q, sort, cat, open: new Set(open) };
    const list = panel.querySelector('#mlist');
    const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const draw = () => {
      const words = norm(state.q).split(/\s+/).filter(Boolean);
      const dev = MANUAL_DEVICE[getDevice()] || {};
      let items = MANUAL.filter((m) => state.cat === 'all' || m.cat === state.cat).map((m) => {
        const base = m[L] || m.en, o = dev[m.id];
        return { m, x: o ? { title: base.title, text: o[L] || o.en } : base };
      })
        .filter(({ x }) => words.every((w) => norm(x.title + ' ' + x.text).includes(w)));
      if (state.sort === 'cat') items.sort((a, b) => cats.indexOf(a.m.cat) - cats.indexOf(b.m.cat));
      else items.sort((a, b) => a.x.title.localeCompare(b.x.title, L) * (state.sort === 'za' ? -1 : 1));
      let html = '', lastCat = null;
      for (const { m, x } of items) {
        if (state.sort === 'cat' && m.cat !== lastCat) { lastCat = m.cat; html += `<h4>${esc(MANUAL_CATS[m.cat][L] || MANUAL_CATS[m.cat].en)}</h4>`; }
        const on = state.open.has(m.id) || words.length > 0;
        html += `<div class="man-item${on ? ' open' : ''}" data-id="${m.id}"><button class="man-h"><span>${esc(x.title)}</span><i>${on ? '−' : '+'}</i></button>` +
          `<p>${esc(x.text)}</p></div>`;
      }
      list.innerHTML = html || `<p class="muted">${t('man.none')}</p>`;
      list.querySelectorAll('.man-h').forEach((b) => b.onclick = () => {
        const id = b.parentElement.dataset.id;
        if (state.open.has(id)) state.open.delete(id); else state.open.add(id);
        b.parentElement.classList.toggle('open'); b.querySelector('i').textContent = b.parentElement.classList.contains('open') ? '−' : '+';
      });
    };
    panel.querySelector('#mq').oninput = (e) => { state.q = e.target.value; draw(); };
    panel.querySelectorAll('#msort button').forEach((b) => b.onclick = () => { state.sort = b.dataset.v; panel.querySelectorAll('#msort button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
    panel.querySelectorAll('.man-cats button').forEach((b) => b.onclick = () => { state.cat = b.dataset.c; panel.querySelectorAll('.man-cats button').forEach((x) => x.classList.toggle('on', x === b)); draw(); });
    panel.querySelector('#mexp').onclick = () => { MANUAL.forEach((m) => state.open.add(m.id)); draw(); };
    panel.querySelector('#mcol').onclick = () => { state.open.clear(); draw(); };
    // remember the view if the language changes
    this.current.params = { from, get q() { return state.q; }, get sort() { return state.sort; }, get cat() { return state.cat; }, get open() { return [...state.open]; } };
    draw();
  }

  r_installHelp() {
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    this.panel(t('menu.install'), `<ol class="steps">${(ios ? ['install.ios1', 'install.ios2', 'install.ios3'] : ['install.mac1', 'install.mac2']).map((k) => `<li>${t(k)}</li>`).join('')}</ol>`, { onBack: () => this.show('main') });
  }

  r_soon({ what, from }) {
    this.panel(t(what), `<p class="muted">${t('menu.soon')}</p>`, { onBack: () => this.show(from || 'main') });
  }

  // -------------------------------------------------------------- new game
  // War: choose a side, then the difficulty, then Open World or Battles.
  r_newgame(p) {
    // War: your side, then the kind of war (infantry, a tank battle or a
    // dogfight), then the difficulty; infantry then picks Open World or Battles
    const st = Object.assign({ step: 'side', side: null, kind: 'infantry', difficulty: 'medium', gameType: 'open' }, p);
    const go = (patch) => this.show('newgame', Object.assign({}, st, patch));
    let body = '';
    if (st.step === 'side') {
      body = `<p class="label">${t('new.side')}</p><div class="choices sides">${['allies', 'axis'].map((sd) => `
        <div class="choice side-${sd}" data-side="${sd}"><div class="flags">${SIDE_NATIONS[sd].map((n) => `<img src="${flagURL(n)}" alt="" title="${t('nation.' + n)}">`).join('')}</div>
        <h3>${t('side.' + sd)}</h3><p>${t('side.' + sd + 'Desc')}</p></div>`).join('')}</div>`;
    } else if (st.step === 'kind') {
      body = `<p class="muted small">${t('side.' + st.side)}</p><p class="label">${t('new.kind')}</p><div class="choices">${['infantry', 'tanks', 'air'].map((k) => `
        <div class="choice small" data-kind="${k}"><h3>${t('new.kind.' + k)}</h3><p>${t('new.kind.' + k + 'Desc')}</p></div>`).join('')}</div>`;
    } else if (st.step === 'diff') {
      body = `<p class="muted small">${t('side.' + st.side)} · ${t('new.kind.' + st.kind)}</p><p class="label">${t('new.diff')}</p><div class="diffs">${DIFFICULTIES.map((d, i) => `
        <div class="choice small" data-d="${d}">
          <h3>${'▮'.repeat(i + 1)}<span class="dim">${'▮'.repeat(4 - i)}</span> ${t('diff.' + d)}</h3><p>${t('diff.' + d + 'Desc')}</p></div>`).join('')}</div>`;
    } else {
      const n = listSaves().length + 1;
      body = `<p class="muted small">${t('side.' + st.side)} · ${t('diff.' + st.difficulty)}</p>
        <p class="label">${t('new.type')}</p><div class="choices">
        <div class="choice small ${st.gameType === 'open' ? 'on' : ''}" data-gt="open"><h3>${t('new.type.open')}</h3><p>${t('new.type.openDesc')}</p></div>
        <div class="choice small" data-gt="battles"><h3>${t('new.type.battles')}</h3><p>${t('new.type.battlesDesc')}</p></div></div>
        <p class="label">${t('new.name')}</p><input id="wname" maxlength="32" value="${esc(t('new.defaultName', { n }))}">
        <div class="row end"><button class="btn primary" id="startbtn">${t('menu.start')}</button></div>`;
    }
    const prev = { side: 'main', kind: 'side', diff: 'kind', final: 'diff' }[st.step];
    const back = () => (prev === 'main' ? this.show('main', {}) : this.show('newgame', Object.assign({}, st, { step: prev })));
    const panel = this.panel(t('new.title'), body, { onBack: back, wide: true });
    panel.querySelectorAll('.choice[data-side]').forEach((c) => c.onclick = () => go({ step: 'kind', side: c.dataset.side }));
    panel.querySelectorAll('.choice[data-kind]').forEach((c) => c.onclick = () => go({ step: 'diff', kind: c.dataset.kind }));
    panel.querySelectorAll('.choice[data-d]').forEach((c) => c.onclick = () => {
      // a tank battle or a dogfight starts at once (never saved, like a battle)
      if (st.kind !== 'infantry') { this.app.newGame({ side: st.side, difficulty: c.dataset.d, gameType: st.kind }); return; }
      go({ step: 'final', difficulty: c.dataset.d });
    });
    panel.querySelectorAll('.choice[data-gt]').forEach((c) => c.onclick = () => { if (c.dataset.gt === 'battles') { this.show('battles', { side: st.side, difficulty: st.difficulty }); return; } go({ gameType: 'open' }); });
    const sb = panel.querySelector('#startbtn');
    if (sb) sb.onclick = () => {
      const name = panel.querySelector('#wname').value.trim() || t('new.defaultName', { n: 1 });
      this.app.newGame({ side: st.side, difficulty: st.difficulty, name, gameType: 'open' });
    };
  }

  // ------------------------------------------------------------------ load
  r_load() {
    const saves = listSaves();
    const modeLabel = (m) => `${t('mode.war')} · ${t('side.' + (m.side || 'allies'))} · ${t('diff.' + m.difficulty)}` +
      ' · ' + t('new.type.open') + (m.country ? ' · ' + t('cname.' + m.country) : '') + (m.owned != null ? ' · ' + t('load.owned', { n: m.owned }) : '');
    const body = saves.length ? `<div class="saves">${saves.map((m) => `
      <div class="save">
        <div><h3>${esc(m.name)}</h3><p>${modeLabel(m)} · ${t('load.day', { n: m.day })}</p>
        <p class="muted">${new Date(m.updated).toLocaleString(getLang())}${(m.v || 1) < SAVE_FORMAT ? ` · <b class="warn">${t('load.outdated')}</b>` : ''}</p></div>
        <div class="row"><button class="btn primary" data-play="${m.id}">${t('menu.play')}</button>
        <button class="btn ghost danger" data-del="${m.id}">${t('menu.delete')}</button></div>
      </div>`).join('')}</div>` : `<p class="muted">${t('load.empty')}</p>`;
    const panel = this.panel(t('load.title'), body + (saves.length ? `<div class="row"><button class="btn ghost danger" id="delall">${t('load.deleteAll')}</button></div>` : ''), { wide: true });
    const da = panel.querySelector('#delall');
    if (da) da.onclick = () => this.confirm(t('load.confirmDeleteAll', { n: saves.length }), () => { deleteAllSaves(); this.show('main'); }, () => this.show('load'));
    panel.querySelectorAll('[data-play]').forEach((b) => b.onclick = () => this.app.loadGame(b.dataset.play));
    panel.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
      const m = saves.find((s) => s.id === b.dataset.del);
      this.confirm(t('load.confirmDelete', { name: m.name }), () => { deleteSave(m.id); this.show(listSaves().length ? 'load' : 'main'); }, () => this.show('load'));
    });
  }

  confirm(msg, yes, no) {
    this.current = { name: 'confirm', params: {} };
    this.root.hidden = false;
    this.root.className = 'screen confirm';
    this.root.innerHTML = `<div class="panel"><p>${esc(msg)}</p><div class="row end">
      <button class="btn ghost" id="cno">${t('menu.cancel')}</button><button class="btn danger" id="cyes">${t('menu.confirm')}</button></div></div>`;
    this.root.querySelector('#cyes').onclick = yes;
    this.root.querySelector('#cno').onclick = no;
  }

  // -------------------------------------------------------------- settings
  r_settings({ from }) {
    const s = this.app.settings;
    const seg = (key, opts) => `<div class="seg" data-key="${key}">${opts.map(([v, label]) =>
      `<button data-v="${v}" class="${String(s[key]) === String(v) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
    const body = `
      <div class="field"><span>${t('set.lang')}</span>${seg('lang', [['en', 'English'], ['es', 'Español']])}</div>
      <div class="field"><span>${t('set.quality')}</span>${seg('quality', [['low', t('set.low')], ['medium', t('set.medium')], ['high', t('set.high')]])}</div>
      <p class="muted small">${t('set.qualityNote')}</p>
      <div class="field"><span>${t('set.render')} <b id="rdv">${s.renderDist}</b></span><input type="range" min="3" max="12" step="1" value="${s.renderDist}" data-range="renderDist"></div>
      <div class="field"><span>${t('set.volume')} <b id="volv">${Math.round(s.volume * 100)}%</b></span><input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-range="volume"></div>
      <div class="field"><span>${t('set.music')} <b id="musv">${Math.round(s.music * 100)}%</b></span><input type="range" min="0" max="1" step="0.05" value="${s.music}" data-range="music"></div>
      <div class="field"><span>${t('set.musicMute')}</span>${seg('musicMute', [[false, t('set.off')], [true, t('set.on')]])}</div>
      <div class="field"><span>${t('set.touchSize')}</span>${seg('touchSize', [['s', t('set.small')], ['m', t('set.mid')], ['l', t('set.large')]])}</div>
      <div class="field"><span>${t('set.sens')} <b id="sensv">${s.sensitivity.toFixed(2)}</b></span><input type="range" min="0.2" max="3" step="0.05" value="${s.sensitivity}" data-range="sensitivity"></div>
      <div class="field"><span>${t('set.invert')}</span>${seg('invertY', [[false, t('set.off')], [true, t('set.on')]])}</div>
      <div class="field"><span>${t('set.blood')}</span>${seg('blood', [[true, t('set.on')], [false, t('set.off')]])}</div>
      <div class="field"><span>${t('set.shake')}</span>${seg('shake', [['full', t('set.shakeFull')], ['reduced', t('set.shakeReduced')], ['off', t('set.off')]])}</div>
      <p class="muted small">${t('set.shakeNote')}</p>
      <div class="field"><span>${t('set.camera')}</span>${seg('camera', [['first', t('set.camFirst')], ['third', t('set.camThird')]])}</div>
      <div class="field"><span>${t('set.camDetail')}</span>${seg('camDetail', [['full', t('set.camFull')], ['low', t('set.camLow')]])}</div>
      <p class="muted small">${t('set.cameraNote')}</p>
      <div class="field"><span>${t('set.minimap')}</span>${seg('minimap', [[true, t('set.on')], [false, t('set.off')]])}</div>
      <div class="field"><span>${t('set.minimapSize')}</span>${seg('minimapSize', [['s', t('set.small')], ['m', t('set.mid')], ['l', t('set.large')]])}</div>
      <div class="field"><span>${t('set.awareness')}</span>${seg('awareness', [[true, t('set.on')], [false, t('set.off')]])}</div>
      <div class="field"><span>${t('set.res')}</span>${seg('res', [['auto', t('set.resAuto')], ['sharp', t('set.resSharp')], ['balanced', t('set.resBalanced')], ['fast', t('set.resFast')]])}</div>
      <p class="muted small">${t('set.resNote')}</p>
      <div class="field"><span>${t('set.version', { v: this.app.version })}</span><button class="btn small" id="chkupd">${t('set.checkUpdate')}</button></div>
      <p class="muted small" id="updmsg"></p>
      <div class="field"><span>${t('set.perf')}</span>${seg('perf', [['normal', t('set.perfNormal')], ['smooth', t('set.perfSmooth')]])}</div>
      <p class="muted small">${t('set.perfNote')}</p>`;
    const panel = this.panel(t('set.title'), body, { onBack: () => this.show(from === 'pause' ? 'pause' : from === 'town' ? 'town' : 'main') });
    const upBtn = panel.querySelector('#chkupd'), upMsg = panel.querySelector('#updmsg');
    upBtn.onclick = async () => {
      if (!window.checkForUpdate) { upMsg.textContent = t('set.upNone'); return; }
      upBtn.disabled = true; upMsg.textContent = t('set.upChecking');
      const r = await window.checkForUpdate();
      upMsg.textContent = t(r === 'ready' ? 'set.upReady' : r === 'offline' ? 'set.upOffline' : 'set.upLatest');
      upBtn.disabled = false;
    };
    panel.querySelectorAll('.seg').forEach((sg) => sg.querySelectorAll('button').forEach((b) => b.onclick = () => {
      const key = sg.dataset.key;
      let v = b.dataset.v;
      if (v === 'true') v = true; else if (v === 'false') v = false;
      s[key] = v;
      if (key === 'lang') setLang(v);
      this.app.applySettings();
      this.rerender();
    }));
    panel.querySelectorAll('[data-range]').forEach((r) => r.oninput = () => {
      const key = r.dataset.range;
      s[key] = key === 'renderDist' ? parseInt(r.value, 10) : parseFloat(r.value);
      panel.querySelector('#rdv').textContent = s.renderDist;
      panel.querySelector('#volv').textContent = Math.round(s.volume * 100) + '%';
      panel.querySelector('#sensv').textContent = s.sensitivity.toFixed(2);
      panel.querySelector('#musv').textContent = Math.round(s.music * 100) + '%';
      this.app.applySettings();
    });
  }

  // ----------------------------------------------------------------- pause
  r_pause() {
    const net = this.app.game && this.app.game.net;
    this.root.innerHTML = `<div class="panel narrow"><h2>${t('menu.paused')}</h2>${net ? `<p class="big" id="online-code">${t('net.code', { code: esc(net.code) })}</p><p class="muted small">${t(net.pvp ? 'net.pvpOn' : 'net.pvpOff')}</p><div class="menu"><button class="btn primary" id="pinvite">${t('net.invite')}</button></div>` : ''}<div class="menu">
      <button class="btn primary" id="presume">${t('menu.resume')}</button>
      <button class="btn" id="psave">${t('menu.save')}</button>
      <button class="btn" id="pmap">${t(this.app.game && this.app.game.town && !this.app.game.town.siege ? 'menu.townMap' : 'menu.map')}</button>
      ${this.app.game && this.app.game.town && this.app.game.town.trades.trade ? `<button class="btn" id="ptrade">${t('trade.title')}</button>` : ''}
      ${this.app.game && this.app.game.town ? `<button class="btn" id="pgoals">${t('goal.title')}</button>` : ''}
      ${net && net.guest ? `<button class="btn" id="pcopy">${t('net.copy')}</button>` : ''}
      <button class="btn" id="pset">${t('menu.settings')}</button>
      <button class="btn" id="pman">${t('menu.manual')}</button>
      <button class="btn ghost" id="pquit">${t(this.app.game && this.app.game.town ? 'town.quit' : 'menu.quit')}</button></div>
      <p class="muted small keys">${t(this.app.game && this.app.game.town ? 'help.townKeys' : 'help.keys')}</p></div>`;
    const $ = (s) => this.root.querySelector(s);
    $('#presume').onclick = () => this.app.resume();
    if ($('#pinvite')) $('#pinvite').onclick = () => this.show('netinvite', {});
    $('#psave').onclick = () => this.app.saveGame(false);
    $('#pmap').onclick = () => this.show('map', { from: 'pause' });
    if ($('#ptrade')) $('#ptrade').onclick = () => this.show('trades', { mode: 'info' });
    if ($('#pgoals')) $('#pgoals').onclick = () => this.show('goals', { from: 'pause' });
    $('#pset').onclick = () => this.show('settings', { from: 'pause' });
    if ($('#pcopy')) $('#pcopy').onclick = () => this.confirm(t('net.copyConfirm'), () => { net.copyWorld(); this.show('pause'); }, () => this.show('pause'));
    $('#pman').onclick = () => this.show('manual', { from: 'pause' });
    $('#pquit').onclick = () => this.app.quitToMenu();
  }

  // ------------------------------------------------------------- inventory
  r_inventory() {
    const g = this.app.game;
    if (g.powers && this.invTab === 'powers') return this.r_powers();
    if (g.record && this.invTab === 'record') return this.r_record();
    const sel = this.invPick;
    const owned = Object.keys(ITEMS).filter((id) => {
      const d = ITEMS[id];
      if (d.gear || d.armor) return false;
      return (d.tool && (id === 'shovel' || id === 'flint')) || g.count(id) > 0 || (!g.town && MATERIALS.includes(id));
    });
    const gear = ['flashlight', 'compass', 'binoculars'].concat(['helmet', 'vest', 'scuba'].filter((id) => g.has(id)));
    const cell = (id, cls = '') => {
      const d = ITEMS[id];
      const c = g.count(id);
      const showCount = !d.tool && !d.gear && !(d.armor) && !(d.weapon && c <= 1);
      const worn = d.armor ? ` <em>${t('inv.worn')}</em>` : '';
      return `<div class="cell ${cls} ${sel === id ? 'picked' : ''}" data-item="${id}" title="${t('item.' + id)}">
        <img src="${itemIcon(id)}" alt=""><b>${showCount ? (c === Infinity ? '∞' : c) : ''}</b><span>${t('item.' + id)}${worn}</span></div>`;
    };
    const money = g.town && !g.town.siege ? `<p class="coins-line">${t('shop.youHave', { n: g.town.money })} · ${t('town.honor')} ${Math.round(g.town.honor)}${g.town.bounty ? ' · ' + t('town.bounty', { n: g.town.bounty }) : ''}</p>` : '';
    const body = money + `<p class="muted small">${t('inv.hint')}</p>
      <p class="label">${t('inv.materials')}</p><div class="grid">${owned.map((id) => cell(id)).join('')}</div>
      ${gear.length ? `<p class="label">${t('inv.gear')}</p><div class="grid">${gear.map((id) => cell(id, 'gear')).join('')}</div>` : ''}
      <p class="label">1–9</p><div class="grid hb">${g.inv.hotbar.map((id, i) => `<div class="cell slot ${i === g.inv.sel ? 'sel' : ''}" data-slot="${i}"><i>${i + 1}</i>${id ? `<img src="${itemIcon(id)}" alt="">` : ''}</div>`).join('')}</div>`;
    const tabs = g.powers || g.record ? this.invTabs('items') : '';
    const panel = this.panel(t('inv.title'), tabs + body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { this.invTab = b.dataset.tab; this.rerender(); });
    panel.querySelectorAll('[data-item]').forEach((c) => c.onclick = () => {
      if (c.classList.contains('gear')) return;
      this.invPick = this.invPick === c.dataset.item ? null : c.dataset.item; this.rerender();
    });
    panel.querySelectorAll('[data-slot]').forEach((c) => c.onclick = () => {
      const i = +c.dataset.slot;
      if (this.invPick) {
        const prev = g.inv.hotbar.indexOf(this.invPick);
        if (prev >= 0) g.inv.hotbar[prev] = g.inv.hotbar[i];
        g.inv.hotbar[i] = this.invPick; this.invPick = null;
      } else g.inv.sel = i;
      g.hud.dirtyHotbar = true; this.rerender();
    });
  }

  invTabs(on) {
    const g = this.app.game, tab = (id, label) => `<button data-tab="${id}" class="${on === id ? 'on' : ''}">${label}</button>`;
    return `<div class="seg tabs">${tab('items', t('inv.title'))}${g.powers ? tab('powers', `${t('pw.tab')} (${g.powers.count()}/6)`) : ''}${g.record ? tab('record', t(g.record.war ? 'rec.tabWar' : 'rec.tab')) : ''}</div>`;
  }
  // Siege: your record: level, title, the way to the next level, medals and counts
  r_record() {
    const g = this.app.game, R = g.record, S = R.s, L = R.level, T = R.title(), war = R.war, MEDALS = R.medals(), TITLES = R.titles();
    const a = needFor(L), b = L < 50 ? needFor(L + 1) : a, k = L < 50 ? (S.pts - a) / (b - a) : 1;
    const next = TITLES.find((x) => x[0] > L);
    const medal = (id) => { const m = R.medal(id), M = MEDALS[id]; return `<div class="rmedal ${m >= 0 ? TIER[m] : 'none'}"><b>${m >= 0 ? t('rec.tier.' + TIER[m]) : '—'}</b><span>${t('rec.medal.' + id)}</span><em>${S[M.stat] || 0}${m < 4 ? ' / ' + M.at[m + 1] : ''}</em></div>`; };
    const body = `${this.invTabs('record')}
      <div class="rec-head"><h3 style="color:${T.color}">${t('rec.lv', { n: L })} · ${t(titleKey(T.id, war))}</h3>
      <div class="rec-bar"><i style="width:${Math.round(Math.max(0, Math.min(1, k)) * 100)}%"></i></div>
      <p class="small">${t('rec.points', { n: S.pts })}${L < 50 ? ' · ' + t('rec.toNext', { n: b - S.pts }) : ''}${next ? ' · ' + t(war ? 'rec.nextRank' : 'rec.nextTitle', { name: t(titleKey(next[1], war)), n: next[0] }) : ''}</p></div>
      <p class="label">${t('rec.medals')}</p><div class="rmedals">${Object.keys(MEDALS).map(medal).join('')}</div>
      <p class="label">${t('rec.counts')}</p>
      <p class="small">${war ? t('rec.countLineWar', { s: S.soldiers, o: S.officers, p: S.players, h: S.heads, k: S.knife, g: S.blast, l: S.longs, m: S.longest, f: S.forts, b: S.battles, x: S.deaths }) : t('rec.countLine', { o: S.outlaws, p: S.players, b: S.bosses, h: S.heads, k: S.knife, d: S.dyn, l: S.longs, m: S.longest, w: S.waves, a: S.animals, x: S.deaths })}</p>
      <p class="muted small">${t(war ? 'rec.hintWar' : 'rec.hint')}</p>`;
    const panel = this.panel(t(war ? 'rec.tabWar' : 'rec.tab'), body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-tab]').forEach((b2) => b2.onclick = () => { this.invTab = b2.dataset.tab; this.rerender(); });
  }
  // Siege: the abilities, earned by killing; two of them on screen at a time
  r_powers() {
    const g = this.app.game, W = g.powers;
    const card = (id) => {
      const P = POWERS[id], open = W.unlocked(id), on = W.s.slots.includes(id);
      return `<div class="pwcard ${open ? 'open' : 'locked'} ${on ? 'chosen' : ''}">
        <h3>${open ? '' : '🔒 '}${t('pw.' + id)}</h3><p>${t('pw.' + id + 'Desc', { n: P.dur })}</p>
        <p class="muted small">${open ? t('pw.rest', { n: P.cool }) + (P.pvp ? ' · ' + t('pw.pvpOnly') : '') : t('pw.earn') + ' ' + W.progress(id)}</p>
        ${open ? `<button class="btn small ${on ? '' : 'primary'}" data-pw="${id}" ${!on && W.s.slots.length >= W.maxSlots() ? 'disabled' : ''}>${t(on ? 'pw.remove' : 'pw.add')}</button>` : ''}</div>`;
    };
    const body = `${this.invTabs('powers')}
      <p class="muted small">${t('pw.hint')}</p>
      <p class="small">${t('pw.stats', { o: W.s.outlaws, p: W.s.players, b: W.s.bosses })}</p>
      <div class="pwgrid">${POWER_IDS.map(card).join('')}</div>`;
    const panel = this.panel(t('pw.tab'), body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { this.invTab = b.dataset.tab; this.rerender(); });
    panel.querySelectorAll('[data-pw]').forEach((b) => b.onclick = () => { const id = b.dataset.pw; W.setSlot(id, !W.s.slots.includes(id)); this.rerender(); });
  }

  // ----------------------------------------------------------------- craft
  r_craft() {
    const g = this.app.game;
    const fire = g.craftFire();
    const need = (r) => Object.entries(r.needs).map(([id, n]) => {
      const ok = g.has(id, n);
      const have = g.count(id) === Infinity ? '∞' : g.count(id);
      return `<span class="need ${ok ? 'ok' : 'miss'}"><img src="${itemIcon(id)}" alt="">${n} ${t('item.' + id)} <small>(${have})</small></span>`;
    }).join('');
    const banner = fire ? '' : `<div class="banner">🔥 ${t('craft.needFire')}</div>`;
    const busy = g.craft ? `<div class="banner ok">${t('hud.crafting', { item: t('item.' + g.craft.r.id), s: Math.max(0, g.craft.total - g.craft.t).toFixed(1) })}</div>` : '';
    let body = banner + busy + `<p class="muted small">${t('craft.exposed')}</p>`;
    for (const cat of RECIPE_CATS) {
      body += `<p class="label">${t('craft.cat.' + cat)}</p><div class="recipes">`;
      const list = g.recipes().filter((x) => x.cat === cat);
      if (!list.length) { body = body.slice(0, body.lastIndexOf('<p class="label">')); continue; }
      for (const r of list) {
        let state, label;
        if (r.later) { state = 'locked'; label = '🔒 ' + t('craft.later'); }
        else if (!g.hasMaterials(r)) { state = 'locked'; label = '🔒 ' + t('craft.locked'); }
        else if (!fire) { state = 'locked'; label = '🔒 ' + t('craft.noFire'); }
        else { state = ''; label = t(r.cook ? 'craft.cook' : 'craft.make'); }
        const out = r.out ? ` ×${r.out}` : '';
        body += `<div class="recipe ${state}"><img src="${itemIcon(r.id)}" alt="" class="ri">
          <div class="rinfo"><h3>${t('item.' + r.id)}${out}</h3><div>${need(r)}</div>
          <p class="muted small">⏱ ${t('craft.time', { s: r.time })}${t('craftDesc.' + r.id) !== 'craftDesc.' + r.id ? ' · ' + t('craftDesc.' + r.id) : ''}</p></div>
          <button class="btn ${state ? '' : 'primary'}" data-r="${r.id}" ${state || g.craft ? 'disabled' : ''}>${label}</button></div>`;
      }
      body += '</div>';
    }
    const panel = this.panel(t(fire ? 'craft.titleFire' : 'craft.title'), body, { wide: true, onBack: () => this.app.closePanel() });
    panel.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
      const r = g.recipes().find((x) => x.id === b.dataset.r) || RECIPES.find((x) => x.id === b.dataset.r);   // (the rod differs between the games)
      if (g.startCraft(r)) this.app.closePanel();
    });
  }

  // Orders for one allied soldier (aimed at), or for the whole squad.
  r_orders({ soldier }) {
    const g = this.app.game, E = g.enemies;
    const n = E.followers().length;
    let body, acts;
    if (soldier && soldier.alive) {
      const role = t('role.' + soldier.role);
      body = `<div class="who"><b>${esc(soldier.name)}</b><span class="muted small">${t('type.' + soldier.type)} · ${role} · ${t('order.weapon')}: ${soldier.weapon ? t('item.' + soldier.weapon) : '—'}</span></div>`;
      acts = [['follow', 'order.follow'], ['hold', 'order.hold'], ['defend', 'order.defend'], ['iron', 'order.iron'],
        ['knife', 'order.knife'], ['rifle', 'order.rifle'], ['grenade', 'order.grenades']];
    } else {
      body = `<p class="muted">${t('order.squadInfo', { n })}</p>`;
      acts = [['all-follow', 'order.allFollow'], ['all-hold', 'order.allHold'], ['all-defend', 'order.allDefend']];
    }
    body += `<div class="menu">${acts.map(([a, k], i) => `<button class="btn" data-a="${a}"><kbd>${i + 1}</kbd>${t(k)}</button>`).join('')}</div>
      <p class="muted small">${t('order.hint')}</p>`;
    const panel = this.panel(t(soldier ? 'order.title' : 'order.squad'), body, { onBack: () => this.app.closePanel() });
    this.root.classList.add('orders');
    const run = (a) => {
      if (a === 'follow' || a === 'hold' || a === 'defend') E.order(soldier, a);
      else if (a === 'iron') E.askIron(soldier);
      else if (['knife', 'rifle', 'grenade'].includes(a)) E.askItem(soldier, a);
      else { const k = E.orderAll(a.slice(4)); if (!k) g.hud.toast(t('order.nobody')); }
      this.app.closePanel();
    };
    panel.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => run(b.dataset.a));
    this.orderKeys = (code) => { const m = /^Digit(\d)$/.exec(code); if (m && acts[+m[1] - 1]) run(acts[+m[1] - 1][0]); };
  }

  // Cabin storage chest: choose what to carry and what to leave behind.
  r_chest({ box } = {}) {
    const g = this.app.game, C = box && g.town ? g.town.chestStore(box) : g.cabin;      // (a chest you bought and placed, or the house chest)
    const ids = Object.keys(ITEMS).filter((id) => !ITEMS[id].tool && !ITEMS[id].gear && !ITEMS[id].armor);
    const carry = ids.filter((id) => (g.inv.counts[id] || 0) > 0), kept = ids.filter((id) => (C.chest.counts[id] || 0) > 0);
    const row = (id, n0, act) => { const n = n0 === Infinity ? 64 : n0; return `<div class="chest-row"><img src="${itemIcon(id)}" alt=""><span>${t('item.' + id)}</span><b>${n0 === Infinity ? '∞' : n0}</b>
      <button class="btn small" data-a="${act}" data-id="${id}" data-n="1">${act === 'in' ? '→' : '←'}</button>${n > 1 ? `<button class="btn small" data-a="${act}" data-id="${id}" data-n="${n}">${act === 'in' ? '⇉' : '⇇'}</button>` : ''}</div>`; };
    const body = `<p class="muted small">${t('chest.hint')}</p><div class="chest">
      <div><p class="label">${t('chest.carry')}</p>${carry.map((id) => row(id, g.inv.counts[id], 'in')).join('') || `<p class="muted">—</p>`}</div>
      <div><p class="label">${t('chest.stored')}</p>${kept.map((id) => row(id, C.chest.counts[id], 'out')).join('') || `<p class="muted">—</p>`}</div></div>`;
    // (saved straight away: what you leave in a chest is there next time, whatever happens)
    const panel = this.panel(t('chest.title'), body, { wide: true, onBack: () => { this.app.closePanel(); this.app.saveGame(true); } });
    panel.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => {
      if (b.dataset.a === 'in') C.store(b.dataset.id, +b.dataset.n); else C.takeOut(b.dataset.id, +b.dataset.n);
      this.app.saveGame(true);
      this.rerender();
    });
  }



  // Statistics: totals, and War stats per difficulty
  // Town Life: the statistics of its one world
  townStats() {
    const L = loadTown();
    if (!L) return `<p class="label">Town Life</p><p class="muted small">${t('stats.townNone')}</p>`;
    const T = L.state.town || {}, st = T.st || {}, S = L.state.stats || {};
    const rows = [['tdays', Math.floor(L.state.time || 0) + 1], ['tearned', st.earned || 0], ['tjobs', (st.jobs ?? st.favors) || 0], ['animals', S.animals || 0], ['tharvest', st.harvested || 0], ['tjailed', st.jailed || 0], ['tmoney', T.money || 0], ['thonor', Math.round(T.honor ?? 50)],
      ['ttrade', T.trades && T.trades.trade ? t('trade.' + T.trades.trade) : '—'], ['tbounties', st.bounties || 0], ['talive', st.alive || 0], ['tduels', st.duels || 0]];
    return `<p class="label">Town Life</p><div class="stats-wrap"><table class="stats"><tbody>${rows.map(([k, v]) => `<tr><td>${t('stats.' + k)}</td><td>${v}</td></tr>`).join('')}</tbody></table></div>`;
  }
  r_stats({ from } = {}) {
    const S = loadStats();
    const rows = [['days', (v) => v.toFixed(1)], ['fortsCaptured'], ['fortsLost'], ['enemies'], ['animals'], ['countries'], ['battles'], ['played', (v) => `${Math.floor(v / 3600)}:${String(Math.floor(v / 60) % 60).padStart(2, '0')}`]];
    const val = (o, k, f) => k === 'medals' ? `<i class="medal gold"></i>${o.gold} <i class="medal silver"></i>${o.silver} <i class="medal bronze"></i>${o.bronze}` : f ? f(o[k] || 0) : (o[k] || 0);
    const diffs = DIFFICULTIES.filter((d) => S.byDiff[d]);
    const body = `<div class="stats-wrap"><table class="stats"><thead><tr><th></th><th>${t('stats.total')}</th>${diffs.map((d) => `<th>${t('diff.' + d)}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(([k, f]) => `<tr><td>${t('stats.' + k)}</td><td>${val(S.total, k, f)}</td>${diffs.map((d) => `<td>${val(S.byDiff[d], k, f)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div><p class="muted small">${t('stats.note')}</p>
      <div class="row"><button class="btn ghost danger" id="sreset">${t('stats.reset')}</button></div>` + this.townStats();
    const panel = this.panel(t('menu.stats'), body, { wide: true, onBack: () => this.show(from === 'town' ? 'town' : 'main') });
    panel.querySelector('#sreset').onclick = () => this.confirm(t('stats.confirmReset'), () => { resetStats(); this.show('stats'); }, () => this.show('stats'));
  }

  // War map: the whole world, forts by owner, you, the cabin, the objective
  r_map({ from }) {
    const g = this.app.game;
    if (g.town) { this.r_townmap({ from }); return; }
    const body = `<div class="warmap"><canvas id="wmap"></canvas></div>
      <div class="legend"><span><i style="background:${OWNER_COLORS.ally}"></i>${t('map.ally')}</span><span><i style="background:${OWNER_COLORS.enemy}"></i>${t('map.enemy')}</span>
      <span><i style="background:${OWNER_COLORS.none}"></i>${t('map.none')}</span><span><i class="you"></i>${t('map.you')}</span>${g.mission ? `<span><i class="obj"></i>${t('map.objective')}</span>` : ''}</div>`;
    const close = () => from === 'pause' ? this.show('pause') : this.app.closePanel();
    const panel = this.panel(g.cfg.country ? t('map.countryTitle', { name: t('cname.' + g.cfg.country) }) : t('menu.map'), body, { wide: true, onBack: close });
    panel.classList.add('mappanel');
    // a clear Close button; on phones tapping the map itself closes it too
    const x = document.createElement('button'); x.className = 'btn icon-close'; x.setAttribute('aria-label', t('map.close')); x.textContent = '✕';
    x.onclick = close; panel.appendChild(x);
    const back = panel.querySelector('[data-act=back]'); if (back) back.textContent = t('map.close');
    const cv = panel.querySelector('#wmap'), w = g.world;
    if (this.app.input.touch) cv.addEventListener('click', close);
    const S = this.mapSize(panel);
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = cv.height = S * dpr; cv.style.width = cv.style.height = S + 'px';
    const c = cv.getContext('2d');
    const sc = S * dpr / Math.max(w.W, w.D);
    c.imageSmoothingEnabled = false;
    c.drawImage(this.terrainImage(g), 0, 0, w.W * sc, w.D * sc);
    for (const f of g.forts.list) {
      const s = 13 * sc;
      c.fillStyle = OWNER_COLORS[f.owner] || OWNER_COLORS.none; c.strokeStyle = '#000'; c.lineWidth = 2 * dpr;
      c.fillRect(f.cx * sc - s / 2, f.cz * sc - s / 2, s, s); c.strokeRect(f.cx * sc - s / 2, f.cz * sc - s / 2, s, s);
      c.fillStyle = '#f0e8cc'; c.font = `${11 * dpr}px Oswald, Arial`; c.textAlign = 'center';
      c.fillText(f.name, f.cx * sc, f.cz * sc - s / 2 - 4 * dpr);
    }
    const cab = w.sites.find((s) => s.type === 'cabin');
    if (cab) { c.fillStyle = '#d8c890'; c.strokeStyle = '#000'; c.beginPath(); const X = cab.x * sc, Y = cab.z * sc, r = 7 * dpr; c.moveTo(X, Y - r); c.lineTo(X + r, Y); c.lineTo(X + r * 0.7, Y); c.lineTo(X + r * 0.7, Y + r); c.lineTo(X - r * 0.7, Y + r); c.lineTo(X - r * 0.7, Y); c.lineTo(X - r, Y); c.closePath(); c.fill(); c.stroke(); }
    // your soldiers, and enemies close enough to have been seen
    for (const s of g.enemies.list) {
      if (!s.alive || (s.faction === 'enemy' && s.pos.distanceTo(g.player.pos) > 45)) continue;
      c.fillStyle = OWNER_COLORS[s.faction]; c.beginPath(); c.arc(s.pos.x * sc, s.pos.z * sc, 2.4 * dpr, 0, Math.PI * 2); c.fill();
    }
    const mk = g.mission && g.mission.marker();
    if (mk) { c.strokeStyle = '#ffd040'; c.lineWidth = 3 * dpr; c.beginPath(); c.arc(mk.x * sc, mk.z * sc, 10 * dpr, 0, Math.PI * 2); c.stroke(); c.beginPath(); c.arc(mk.x * sc, mk.z * sc, 3 * dpr, 0, Math.PI * 2); c.fillStyle = '#ffd040'; c.fill(); }
    const p = g.player;
    c.save(); c.translate(p.pos.x * sc, p.pos.z * sc); c.rotate(-p.yaw);
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5 * dpr; const r = 8 * dpr;
    c.beginPath(); c.moveTo(0, -r); c.lineTo(r * 0.7, r * 0.7); c.lineTo(0, r * 0.3); c.lineTo(-r * 0.7, r * 0.7); c.closePath(); c.fill(); c.stroke(); c.restore();
  }

  // how big the map canvas is: on phones the panel fills the screen and the
  // map takes all the room left beside (or under) the legend
  mapSize(panel) {
    if (!this.app.input.touch) return Math.min(560, Math.floor(Math.min(innerWidth - 60, innerHeight - 240)));
    panel.classList.add('mapfull');
    const r = panel.querySelector('.warmap').getBoundingClientRect();
    return Math.max(140, Math.floor(Math.min(r.width, r.height) - 6));
  }
  // terrain shading for the maps, made once per world visit (paths and
  // fields show too)
  // plain: only land and water (Town Life's coordinate map: no roads, no buildings)
  terrainImage(g, plain = false) {
    if (plain && g.mapImagePlain) return g.mapImagePlain;
    if (!plain && g.mapImage) return g.mapImage;
    const w = g.world;
    const img = document.createElement('canvas'); img.width = w.W; img.height = w.D;
    const x2 = img.getContext('2d'), id = x2.createImageData(w.W, w.D);
    for (let z = 0; z < w.D; z++) for (let x = 0; x < w.W; x++) {
      const y = w.surfaceY(x, z), b = w.get(x, y, z), k = (x + z * w.W) * 4;
      let r, gg, bb;
      if (b === 10 || b === 25 || y < SEA) { r = 52; gg = 70; bb = 78; }
      else if (plain) { r = 128; gg = 116; bb = 78; }
      else if (b === 29) { r = 150; gg = 128; bb = 88; }
      else if (b === 28 || (b >= 31 && b <= 38)) { r = 112; gg = 88; bb = 52; }
      else { const h = Math.min(1, (y - SEA) / 18); r = 86 + h * 50; gg = 82 + h * 40; bb = 56 + h * 30; if (b === 6 || b === 4) { r -= 22; gg -= 8; bb -= 20; } }
      id.data[k] = r; id.data[k + 1] = gg; id.data[k + 2] = bb; id.data[k + 3] = 255;
    }
    x2.putImageData(id, 0, 0);
    if (plain) return (g.mapImagePlain = img);
    return (g.mapImage = img);
  }

  r_gameover({ days }) {
    this.root.innerHTML = `<div class="panel narrow center"><h2>${t('over.title')}</h2>
      <p>${t('over.starved')}</p><p class="big">${t('over.days', { n: days })}</p>
      <div class="menu"><button class="btn primary" id="gonew">${t('menu.new')}</button>
      <button class="btn ghost" id="gomenu">${t('over.menu')}</button></div></div>`;
    this.root.querySelector('#gonew').onclick = () => this.show('newgame');
    this.root.querySelector('#gomenu').onclick = () => this.show('main');
  }

  // War: the battlefield art; Town Life: the town picture from its card
  r_loading({ town = false } = {}) {
    this.root.classList.add('art-screen');
    if (town) this.root.classList.add('town-loading');
    const art = town ? `<picture class="art"><img src="img/town-card.webp" width="800" height="600" alt="Town Life" decoding="async"></picture>` : heroArt();
    this.root.innerHTML = `${art}<div class="menu-zone"><p class="loading-text">${t(town ? 'hud.loadingTown' : 'hud.loading')}</p><div class="loadbar"><div class="fill"></div></div></div>`;
  }
  setLoading(f) { const el = this.root.querySelector('.loadbar .fill'); if (el) el.style.width = Math.round(f * 100) + '%'; }

  r_clickToPlay() {
    this.root.innerHTML = `<div class="deploy"><button class="btn primary big" id="deploy">${t('menu.clickToPlay')}</button></div>`;
    this.root.querySelector('#deploy').onclick = () => this.app.resume();
  }
}

export { esc };

installTownUI(UI);
installFrontierUI(UI);
installWarUI(UI);
