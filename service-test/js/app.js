// wishlist service (stage 3): lists, items, tags, ticks + per-item name switch, pictures, account delete, import.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth, connectAuthEmulator, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, reauthenticateWithPopup,
  EmailAuthProvider, reauthenticateWithCredential, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, deleteUser, signInAnonymously, updateProfile
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { getFirestore, connectFirestoreEmulator } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import { firebaseConfig, GUESTS_ENABLED } from './config.js?v=20261218b';
import { getRate } from './rates.js?v=20261218b';
import {
  PRIORITIES, cleanName, validName, nameToEmail, nextItemId, itemFromForm, checkItemInput,
  groupItems, totalToGet, CURRENCIES, money, convertedRange, friendlyError, moveInOrder, isHttps, itemPics, picLinksOf,
  DEFAULT_PREFS, THEME_NAMES, themeVars, FONTS, TEXT_SIZES, sanitizePrefs, parseImport, IMPORT_MAX,
  searchHit, isNew, hlCount, storeName, hueOf, cdPills, cleanCountdown, CD_MAX } from './logic.js?v=20261218b';
import { tagHits, bigHits, allTags, normTag } from './tags.js?v=20261218b';
import { makeData } from './data.js?v=20261218b';
import { runEffect } from './effect.js?v=20261218b';
import { openViewer } from './viewer.js?v=20261218b';
import { stackThumb } from './stack.js?v=20261218b';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
// Testing only: on localhost with ?emu=1 talk to the local emulators, never the real project.
if (location.hostname === 'localhost' && new URLSearchParams(location.search).has('emu')) {
  connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8080);
}
const D = makeData(db);

// ---- state ------------------------------------------------------------------
// screen: loading | welcome | pickname | home | list      panel: list | edit | tags | account
const S = {
  imp: { text: '', rows: null, busy: false }, screen: 'loading', panel: 'list', user: null, profile: null,
  list: null, listId: null, ticks: [], msg: '', error: false, busy: false,
  mode: 'signin', tab: 'all', reorder: false, editId: null, warn: null, pics: {}, picIdx: {}, saving: {}, showAuth: false, copied: false, showLook: false, confirmFx: false, showRename: false,
  q: '', sheetId: null, cd: null, cdWarn: false      // v3: search text, open item popup, countdown editor draft, "public" warning
};
// ---- appearance: saved on this device only, applied by setting CSS variables ----
let fxStarted = false;
let prefs = DEFAULT_PREFS;
try { prefs = sanitizePrefs(JSON.parse(localStorage.getItem('sv_prefs'))); } catch (e) { /* defaults */ }
const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
function applyPrefs() {
  const root = document.documentElement, dark = prefs.theme === 'dark' || (prefs.theme === 'device' && darkMq.matches);
  if (prefs.theme === 'device') root.removeAttribute('data-theme'); else root.dataset.theme = prefs.theme;
  root.dataset.layout = prefs.layout;
  root.dataset.size = prefs.size;
  root.dataset.paper = prefs.paper;
  const v = themeVars(prefs.scheme, dark);
  const set = (k, val) => root.style.setProperty(k, val);
  set('--accent', v.accent); set('--accent-ink', v.accentInk); set('--on-accent', v.onAccent); set('--soft', v.soft);
  set('--touch', v.touch); set('--touch-soft', v.touchSoft); set('--extra', v.extra); set('--extra-soft', v.extraSoft);
  set('--font', prefs.layout === 'text' ? "'Courier Prime', 'Courier New', monospace" : FONTS[prefs.font]);
  set('--display', prefs.layout === 'text' ? "'Courier Prime', 'Courier New', monospace" : prefs.font === 'clean' ? "'Fraunces', Georgia, serif" : FONTS[prefs.font]);
  if (prefs.layout === 'app' && !document.getElementById('sv-display')) {          // App layout: big serif titles + typewriter labels. Georgia shows until loaded.
    document.head.append(h('link', { id: 'sv-display', rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,700;1,9..144,500&family=Courier+Prime:wght@400;700&display=swap' }));
  }
  if (!document.getElementById('sv-fonts')) {        // the other fonts load once (also used as samples on the Font buttons)
    document.head.append(h('link', { id: 'sv-fonts', rel: 'stylesheet',
      href: 'https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400;700&family=Dancing+Script:wght@500;700&family=Lora:wght@500;600&display=swap' }));
  }
}
function setPrefs(change) {
  prefs = sanitizePrefs({ ...prefs, ...change });
  try { localStorage.setItem('sv_prefs', JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  applyPrefs(); render();
  if (S.user && S.profile && !isGuest()) D.savePrefs(S.user.uid, prefs).catch(() => {});      // saved to the account too (quietly; the device copy still works)
}
darkMq.addEventListener('change', () => { applyPrefs(); });
const params = new URLSearchParams(location.search);
const sharedId = params.get('l');
try { S.cur = localStorage.getItem('sv_cur') || ''; } catch (e) { S.cur = ''; }
const isOwner = () => !!(S.user && S.list && S.list.ownerUid === S.user.uid);
const isGoogle = () => !!(S.user && S.user.providerData.some((p) => p.providerId === 'google.com'));
const NAME_RULE = 'Name: 3 to 20 letters, digits or _ (no spaces).';
const isGuest = () => !!(S.user && S.user.isAnonymous);
// Guests have no profile document. Their typed name lives on the sign-in itself (displayName).
const guestProfile = (user) => ({ name: (user.displayName || 'guest').slice(0, 20), guest: true, l0: '', l1: '', l2: '', prefs: {} });
// The guest door shows only on a shared list whose owner switched guests on.
const guestsOpen = () => GUESTS_ENABLED && !!sharedId && !!S.list && S.list.allowGuests === true && !S.user;
const shownName = () => (isGuest() ? (S.profile && S.profile.name) : prefs.shown || (S.profile && S.profile.name)) || '';
// Items I chose to sign with my name before ticking them (kept on this device, per list).

// ---- tiny DOM helper: text only, never innerHTML (names come from other people) ----
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const say = (msg, error = false) => { S.msg = msg; S.error = error; render(); };
// An error inside the item form: show it without rebuilding the page, so typed text and picked pictures stay.
function formSay(form, msg) {
  S.msg = msg; S.error = true;
  let el = document.querySelector('#app .msg');
  if (!el) { el = h('div', { class: 'msg error', role: 'status' }); form.parentElement.append(el); }
  el.className = 'msg error'; el.textContent = msg;
}
const go = (panel) => {
  if (S.panel === 'list' && panel !== 'list') {                           // remember the spot: the first tile/row on screen and how far down it is
    S.listY = window.scrollY;
    const first = [...document.querySelectorAll('#app .tile, #app .row')].find((el) => el.getBoundingClientRect().bottom > 0);
    S.listAnchor = first ? { id: first.dataset.id || first.id, top: first.getBoundingClientRect().top } : null;
  }
  S.panel = panel; S.msg = ''; if (panel !== 'list') S.sheetId = null;
  render();
  if (panel !== 'list') window.scrollTo(0, 0);                             // forms start at the top; the list goes back to its spot (render does it)
};

// ---- derived data ---------------------------------------------------------------
const itemsArr = () => S.list.order.filter((id) => S.list.items[id]).map((id) => ({ id, ...S.list.items[id] }));
const ctx = () => ({ items: itemsArr(), repTags: S.list.repTags || [], joints: S.list.joints || [] });
// Who ticked what. Named ticks carry the shown name, anonymous ones carry no name at all.
function claims() {
  const c = {};
  for (const t of S.ticks) for (const id of t.items || []) {
    if (!c[id]) c[id] = { by: t.uid, name: t.name, named: !!t.named, guest: !!t.guest, all: [] };
    c[id].all.push(t.uid);
  }
  return c;
}
const myTicks = (named) => {
  const t = S.ticks.find((x) => S.user && x.uid === S.user.uid && !!x.named === named);
  return t ? t.items.slice() : [];
};

// ---- loading ------------------------------------------------------------------
async function openList(id) {
  S.list = await D.getList(id); S.listId = S.list ? id : null; S.ticks = [];
  S.rate = null; S.rateErr = false;
  if (S.list && S.user && S.profile) { try { S.ticks = await D.loadTicks(id, isOwner()); } catch (e) { S.msg = friendlyError(e); S.error = true; } }
  if (S.list) loadRate();
}
// Decide which screen to show. The newest call wins, so a slow older one cannot overwrite it.
let routeSeq = 0;
async function route(user) {
  const mine = ++routeSeq;
  const next = { user, profile: null, screen: 'loading', msg: '', error: false };
  try {
    if (user) next.profile = await D.getProfile(user.uid);
    if (user && !next.profile && user.isAnonymous) next.profile = guestProfile(user);
    if (mine !== routeSeq) return;
    if (next.profile && !next.profile.guest) {      // the account's look wins; a new account starts with the defaults
      const p = next.profile.prefs;
      prefs = sanitizePrefs(p && Object.keys(p).length ? p : null);
      try { localStorage.setItem('sv_prefs', JSON.stringify(prefs)); } catch (e) { /* ignore */ }
      applyPrefs();
    }
    S.user = user; S.profile = next.profile; S.panel = 'list'; S.reorder = false; S.warn = null; S.showAuth = false;
    if (!user && !sharedId) { S.list = null; S.listId = null; S.ticks = []; }
    if (!user) S.mode = 'signin';
    if (sharedId) { await openList(sharedId); S.screen = user && !S.profile ? 'pickname' : 'list'; }
    else if (!user) S.screen = 'welcome';
    else if (!S.profile) S.screen = 'pickname';
    else if (S.profile.l0) { await openList(S.profile.l0); S.screen = 'list'; }
    else S.screen = 'home';
    S.msg = '';
  } catch (e) {
    if (mine !== routeSeq) return;
    S.user = user; S.profile = null; S.screen = user ? 'error' : 'welcome'; S.msg = friendlyError(e); S.error = true;
  }
  if (mine === routeSeq) render();
}
onAuthStateChanged(auth, (user) => { route(user); });

// ---- auth actions ---------------------------------------------------------------
async function googleSignIn() { try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { say(friendlyError(e), true); } }
async function guestAuth(form) {
  const name = form.gname.value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 20) return say('Type a name, 1 to 20 characters.', true);
  S.busy = true;
  try {
    const cred = await signInAnonymously(auth);
    await updateProfile(cred.user, { displayName: name });
    await route(auth.currentUser);
  } catch (e) { S.busy = false; return say(friendlyError(e), true); }
  S.busy = false;
}
async function passwordAuth(form) {
  const name = cleanName(form.name.value), pass = form.pass.value;
  if (!validName(name)) return say(NAME_RULE, true);
  S.busy = true;
  try {
    if (S.mode === 'signin') await signInWithEmailAndPassword(auth, nameToEmail(name), pass);
    else {
      const cred = await createUserWithEmailAndPassword(auth, nameToEmail(name), pass);
      try { await D.reserveName(cred.user, name); }
      catch (e) { await cred.user.delete(); throw e; }   // no half-made account
      await route(cred.user);
    }
  } catch (e) { S.busy = false; return say(friendlyError(e), true); }
  S.busy = false;
}
async function pickName(form) {
  const name = cleanName(form.name.value);
  if (!validName(name)) return say(NAME_RULE, true);
  try {
    await D.reserveName(S.user, name);
    const shown = sanitizePrefs({ shown: form.shown.value }).shown;
    if (shown) { try { await D.savePrefs(S.user.uid, sanitizePrefs({ ...prefs, shown })); } catch (e) { /* can be set later in Account */ } }
    await route(S.user);
  } catch (e) { say(e.code === 'permission-denied' ? 'That name is taken. Pick another.' : friendlyError(e), true); }
}

// ---- owner actions ------------------------------------------------------------
async function createMyList() {
  try { const id = await D.createList(S.user, S.profile); S.profile.l0 = id; await openList(id); S.screen = 'list'; say('List created.'); }
  catch (e) { say(friendlyError(e), true); }
}
async function saveItemForm(form, id) {
  const v = {
    name: form.name.value, price: form.price.value, priceMax: form.priceMax.value, approx: form.approx.checked,
    priority: form.priority.value, note: form.note.value, tags: form.tags.value, urls: form.urls.value,
    repeat: form.repeat.checked, got: form.got.checked, picUrls: form.picUrls.value, hl: form.hl ? form.hl.checked : undefined
  };
  const bad = checkItemInput(v);
  if (bad) return formSay(form, bad);
  if (v.hl && hlCount(itemsArr(), v.priority, id) >= prefs.hlMax) {
    return formSay(form, 'That section already has ' + prefs.hlMax + ' highlighted. Turn one off there first, or raise the limit in Appearance.');
  }
  const newId = id || nextItemId(S.list.items);
  if (!newId) return formSay(form, 'The list is full (100 items).');
  const wasGot = !!(id && S.list.items[id] && S.list.items[id].got);
  try {
    const item = itemFromForm(v, S.list.items[newId] || {});
    // two upload slots: slot 0 is stored as iNN, slot 1 as iNN_1; a new version number each time keeps caches fresh
    for (const [slot, field, rmField, verKey] of [[0, 'pic', 'removePic', 'picV'], [1, 'pic2', 'removePic2', 'picV1']]) {
      const file = form[field].files[0], key = slot ? newId + '_1' : newId;
      if (file) {
        const dataUrl = await shrinkImage(file);
        await D.savePic(S.listId, key, dataUrl);
        item[verKey] = Date.now();
      } else if (form[rmField] && form[rmField].checked && item[verKey]) {
        await D.deletePic(S.listId, key); item[verKey] = 0;
      }
    }
    await D.saveItem(S.listId, S.list, newId, item);
    if (item.got && !wasGot) S.fxNext = true;           // the list page shows a confetti burst after it draws
    S.panel = 'list'; say('Saved.');
  } catch (e) { formSay(form, friendlyError(e)); }
}
async function deleteItem(id) {
  try { await D.removeItem(S.listId, S.list, id); S.panel = 'list'; say('Deleted.'); } catch (e) { say(friendlyError(e), true); }
}
async function move(id, dir) {
  const order = moveInOrder(S.list, id, dir);
  if (!order) return;
  try { await D.saveOrder(S.listId, S.list, order); render(); } catch (e) { say(friendlyError(e), true); }
}
async function saveTags(rep, joints) {
  try { await D.saveTagSettings(S.listId, S.list, rep, joints); say('Tags saved.'); } catch (e) { say(friendlyError(e), true); }
}
async function importOld() {
  if (!confirm('Copy the items of the old wishlist page into this list?')) return;
  try {
    const res = await fetch(new URL('../wishlist.json', location.href));
    if (!res.ok) throw new Error('missing');
    const old = await res.json();
    const n = await D.importOld(S.listId, S.list, old, new URL('../', location.href).href, (a, b) => { S.msg = `Importing ${a}/${b}…`; S.error = false; render(); });
    say(`Imported ${n} items.`);
  } catch (e) { say(e.code ? friendlyError(e) : 'Could not read the old list.', true); }
}

// Shrink a photo to a small JPEG (about 40 KB). The rules allow at most 60,000 characters.
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  let side = 560, q = 0.72, out = '';
  for (let tries = 0; tries < 8; tries++) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    out = cv.toDataURL('image/jpeg', q);
    if (out.length <= 55000) return out;
    side = Math.round(side * 0.8); q = Math.max(0.4, q - 0.06);
  }
  throw new Error('This picture will not get small enough. Try another.');
}

// ---- copy the share link ----
async function copyLink() {
  const url = location.origin + location.pathname + '?l=' + S.listId;
  let done = false;
  try { await navigator.clipboard.writeText(url); done = true; }
  catch (e) {                                             // older browsers: select a hidden box and copy
    const t = h('textarea', { style: 'position:fixed;opacity:0' }, url);
    document.body.append(t); t.select();
    try { done = document.execCommand('copy'); } catch (e2) { /* ignore */ }
    t.remove();
  }
  if (!done) return say('Could not copy. Long-press the link to copy it.', true);
  S.copied = true; render();
  setTimeout(() => { S.copied = false; render(); }, 2000);
}

// ---- ticking --------------------------------------------------------------------
// My two tick docs, rebuilt from lists of item ids. Used to show a tick at once, before the network answers.
const withMine = (ticks, open, named) => {
  const mk = (items, flag) => items.length ? [{ uid: S.user.uid, name: flag ? shownName() : '', named: flag, v: 2, guest: isGuest(), items }] : [];
  return [...ticks.filter((t) => t.uid !== S.user.uid), ...mk(open, false), ...mk(named, true)];
};
const SLOW_MSG = 'Still saving. Your connection is slow. Keep this page open.';
let tickQueue = Promise.resolve();
// A network call that gives up after `ms` milliseconds, so a dead connection cannot leave "Saving…" on screen forever.
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no({ code: 'timeout' }), ms))]);
// Taps are handled one after another, so a fast second tap cannot undo or race the first.
// While a tap is waiting or being saved, S.saving[item.id] is set: the row shows a spinner and "Saving…".
function track(id, run) {
  S.saving[id] = (S.saving[id] || 0) + 1;
  tickQueue = tickQueue.then(run).finally(() => { if (!--S.saving[id]) delete S.saving[id]; render(); });
  return tickQueue;
}
const tickAction = (item, tick) => track(item.id, () => doTick(item, tick));
async function doTick(item, tick) {
  if (!S.user || !S.profile) return say('Sign in to tick items.', true);
  if (navigator.onLine === false) return say('No connection. Your change was not saved.', true);
  const confirmed = S.warnOk; S.warnOk = false;              // "Tick anyway" counts for this one tick only
  const before = S.ticks;                                    // kept so a failed save can put the screen back exactly as it was
  try {
    const c0 = claims();
    if (tick) {
      if (c0[item.id] && item.repeat !== 'item' && c0[item.id].by !== S.user.uid) return say('Someone just ticked that one.', true);
      const hits = bigHits(item, ctx(), c0, S.user.uid);
      if (hits.length && !confirmed) { S.warn = { item, hits }; return render(); }
    }
    S.warn = null;
    const change = (open, sur) => {                           // open = anonymous, sur = named
      if (tick) open.push(item.id);                          // a new tick is always "someone"; the switch on the item changes it
      else { open = open.filter((x) => x !== item.id); sur = sur.filter((x) => x !== item.id); }
      return [[...new Set(open)], [...new Set(sur)]];
    };
    S.ticks = withMine(S.ticks, ...change(myTicks(false), myTicks(true)));
    render();                                                 // the tick shows at once
    const fresh = await withTimeout(D.loadTicks(S.listId, false), 15000);   // then check against the real data: two people may tick together
    S.ticks = fresh;
    if (tick && claims()[item.id] && item.repeat !== 'item' && claims()[item.id].by !== S.user.uid) { render(); return say('Someone just ticked that one.', true); }
    const [open, sur] = change(myTicks(false), myTicks(true));
    // The browser queues this write if the connection is bad and sends it when the connection is back. So we keep showing
    // "Saving…" until it is really done, and after 15 seconds we say why it takes long (never "saved" before it is).
    const slow = setTimeout(() => say(SLOW_MSG), 15000);
    try { await D.writeMyTicks(S.listId, S.user, shownName(), open, sur); } finally { clearTimeout(slow); if (S.msg === SLOW_MSG) S.msg = ''; }
    S.ticks = withMine(fresh, open, sur); render();
    if (tick) celebrate(S.fxFrom);
  } catch (e) {
    // Show what the server really has. If the server cannot be reached either, go back to the screen from before the tap:
    // a tick that was never saved must not stay on screen, or a friend would think the gift is claimed.
    try { S.ticks = await withTimeout(D.loadTicks(S.listId, false), 8000); } catch (e2) { S.ticks = before; }
    say('Your change was not saved. ' + friendlyError(e), true);
  }
}
// The "Owner sees" switch on one ticked item: move it between my two docs (someone / my name).
const setNamed = (item, on) => track(item.id, () => setNamedRun(item, on));
async function setNamedRun(item, on) {
  const mineOpen = myTicks(false).includes(item.id), mineNamed = myTicks(true).includes(item.id);
  if (!mineOpen && !mineNamed || mineNamed === on) return;
  const before = S.ticks;
  S.ticks = withMine(S.ticks, on ? myTicks(false).filter((x) => x !== item.id) : [...myTicks(false), item.id],
    on ? [...myTicks(true), item.id] : myTicks(true).filter((x) => x !== item.id));
  render();                                                   // switch moves at once
  try {
    S.ticks = await D.loadTicks(S.listId, false);
    const open = myTicks(false).filter((x) => x !== item.id), named = myTicks(true).filter((x) => x !== item.id);
    (on ? named : open).push(item.id);
    await D.writeMyTicks(S.listId, S.user, shownName(), open, named);
    S.ticks = await D.loadTicks(S.listId, false); render();
  } catch (e) { S.ticks = before; say('Your change was not saved. ' + friendlyError(e), true); }
}
async function renameList(form) {
  const title = form.title.value.trim();
  if (!title || title.length > 80) return say('List name: 1 to 80 characters.', true);
  try { await D.saveTitle(S.listId, S.list, title); S.showRename = false; render(); } catch (e) { say(friendlyError(e), true); }
}

// ---- delete account ---------------------------------------------------------------
async function deleteAccount(form) {
  if (cleanName(form.confirm.value) !== S.profile.name) return say('Type your name exactly to confirm.', true);
  try {
    if (isGoogle()) await reauthenticateWithPopup(S.user, new GoogleAuthProvider());
    else await reauthenticateWithCredential(S.user, EmailAuthProvider.credential(nameToEmail(S.profile.name), form.pass.value));
  } catch (e) { return say(friendlyError(e), true); }
  try {
    await D.deleteMyData(S.user, S.profile, isOwner() ? S.list : null, (t) => { S.msg = t + '…'; S.error = false; render(); });
    await deleteUser(S.user);
    location.href = location.pathname;
  } catch (e) { say(friendlyError(e), true); }
}

// A guest leaves: ticks are removed first, then the guest sign-in. (A guest cannot sign in again to the same account later.)
async function leaveGuest() {
  try { await D.deleteMyTicks(S.user); } catch (e) { return say(friendlyError(e), true); }
  try { await deleteUser(S.user); } catch (e) { await signOut(auth); }   // too old to delete: just sign out
  location.href = location.pathname + location.search;
}
async function removeClaim(item) {
  try { await D.clearClaims(S.listId, item.id); S.ticks = await D.loadTicks(S.listId, true); S.clearClaim = null; say('The claim on "' + item.name + '" was removed.'); }
  catch (e) { S.clearClaim = null; say(friendlyError(e), true); }
}
async function toggleGuests() {
  try { await D.saveGuests(S.listId, S.list, !S.list.allowGuests); render(); } catch (e) { say(friendlyError(e), true); }
}

// ---- pieces -----------------------------------------------------------------------
const lookBtn = () => h('button', { class: 'link', on: { click: () => { S.showLook = true; render(); } } }, 'Appearance');
// Logo: a small list card (a ticked line, two open lines) with a heart badge. Drawn in the accent color; a small gap in the page color separates the heart from the card.
function logo() {
  const wrap = document.createElement('span'); wrap.className = 'logo'; wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = '<svg viewBox="0 0 32 32" width="30" height="30"><rect x="3" y="2" width="22" height="28" rx="5" fill="none" stroke="currentColor" stroke-width="2.4"/>'
    + '<path d="M7.5 10.5l2 2 3.5-4" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 10.5h5.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
    + '<circle cx="10" cy="17.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 17.5h5.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
    + '<circle cx="10" cy="23.5" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 23.5h3.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
    + '<g transform="translate(18.3 16.8) scale(.556)"><path d="M12 21C12 21 3 14.5 3 8.5C3 5.5 5.2 3.5 7.8 3.5C9.6 3.5 11.2 4.5 12 6C12.8 4.5 14.4 3.5 16.2 3.5C18.8 3.5 21 5.5 21 8.5C21 14.5 12 21 12 21Z" style="fill:var(--bg);stroke:var(--bg)" stroke-width="4.2" stroke-linejoin="round"/><path d="M12 21C12 21 3 14.5 3 8.5C3 5.5 5.2 3.5 7.8 3.5C9.6 3.5 11.2 4.5 12 6C12.8 4.5 14.4 3.5 16.2 3.5C18.8 3.5 21 5.5 21 8.5C21 14.5 12 21 12 21Z" fill="currentColor"/></g></svg>';
  return wrap;                      // fixed markup written here, no outside text
}
const topBar = (right) => h('header', { class: 'top' }, h('span', { class: 'wordmark' }, logo(), h('span', {}, 'wishlist')), h('span', { class: 'topr' }, lookBtn(), right || ''));
const msgBox = () => S.msg ? h('div', { class: 'msg' + (S.error ? ' error' : ''), role: 'status' }, S.msg) : '';
const field = (label, name, attrs) => h('label', { class: 'field' }, label, h('input', { name, ...attrs }));
const textarea = (label, name, value, rows) => h('label', { class: 'field' }, label, h('textarea', { name, rows: rows || 3 }, value || ''));
const check = (label, name, on) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked: !!on }), ' ' + label);
const signOutBtn = () => h('button', { class: 'link', on: { click: () => signOut(auth) } }, 'Sign out');
const backBtn = (to) => h('button', { class: 'link', on: { click: () => go(to || 'list') } }, '‹ Back');

function authBlock() {
  const signup = S.mode === 'signup';
  const guest = guestsOpen() ? [
    h('form', { class: 'guestform', on: { submit: (e) => { e.preventDefault(); guestAuth(e.target); } } },
      h('h2', {}, h('span', {}, 'Just tick an item')),
      field('Your name (the owner can see it if you choose)', 'gname', { maxlength: 20, required: true, autocomplete: 'nickname' }),
      h('button', { class: 'primary', type: 'submit', disabled: S.busy }, 'Continue as guest'),
      h('p', { class: 'warn' }, 'No password. If you clear your browser data, you cannot untick later.')),
    h('hr'), h('p', { class: 'muted' }, 'Or sign in:')] : [];
  return [
    ...guest,
    h('button', { class: guest.length ? 'secondary' : 'primary', on: { click: googleSignIn } }, 'Continue with Google'),
    h('p', { class: 'warn' }, 'Google is needed to own a list. Friends can use a name + password.'),
    h('hr'),
    h('form', { on: { submit: (e) => { e.preventDefault(); passwordAuth(e.target); } } },
      field('Name', 'name', { autocomplete: 'username', autocapitalize: 'none', required: true }),
      field('Password', 'pass', { type: 'password', autocomplete: signup ? 'new-password' : 'current-password', required: true, minlength: 6 }),
      signup ? h('p', { class: 'warn' }, 'No password reset. If you forget it, the account is lost.') : '',
      h('button', { class: 'primary', type: 'submit', disabled: S.busy }, signup ? 'Create account' : 'Sign in'),
      h('button', { class: 'link', type: 'button', on: { click: () => { S.mode = signup ? 'signin' : 'signup'; S.msg = ''; render(); } } },
        signup ? 'I already have an account' : 'New here? Press here to create new account'))
  ];
}

function welcome() {
  return [topBar(), h('h1', {}, 'wishlist'),
    h('p', { class: 'muted' }, 'Make a list. Friends tick what they will buy. You never see who.'), ...authBlock(), msgBox()];
}
function pickNameScreen() {
  return [topBar(signOutBtn()), h('h1', {}, 'Pick a name'),
    h('p', { class: 'muted' }, 'Your username. Others see it. It cannot be changed later.'),
    h('form', { on: { submit: (e) => { e.preventDefault(); pickName(e.target); } } },
      field('Name (a-z, 0-9, _)', 'name', { autocapitalize: 'none', required: true }),
      field('Name the owner sees when you choose "Show my name" (optional)', 'shown', { maxlength: 20 }),
      h('p', { class: 'warn' }, 'When you turn on "Show my name" for an item, the list owner sees this name. Leave it empty to use your username. You can change it later in Account.'),
      h('button', { class: 'primary', type: 'submit' }, 'Save name')), msgBox()];
}
function homeNoList() {
  if (isGuest()) return [topBar(), h('h1', {}, 'Hi ' + S.profile.name),
    h('p', { class: 'muted' }, 'You are a guest. Open the link your friend sent to tick items on their list.'),
    h('hr'), h('button', { class: 'link', on: { click: () => go('account') } }, 'Account'), msgBox()];
  const out = [topBar(signOutBtn()), h('h1', {}, 'Hi ' + S.profile.name)];
  if (isGoogle()) out.push(h('p', { class: 'muted' }, 'You do not have a list yet.'), h('button', { class: 'primary', on: { click: createMyList } }, 'Create my list'));
  else out.push(h('p', { class: 'muted' }, 'Name + password accounts can tick items on a friend’s list. Open the link your friend sent. To own a list, sign in with Google.'));
  out.push(h('hr'), h('button', { class: 'link', on: { click: () => go('account') } }, 'Account'), msgBox());
  return out;
}

// One list row: picture on the left, text in the middle. Friends tick on the right, the owner sees a plain circle on the left.
// The tick button (or the owner's claim mark) for one item. Shared by list rows, tiles and the item popup.
function leadFor(it, c, owner) {
  const claim = c[it.id], mine = !!(S.user && claim && claim.all.includes(S.user.uid));
  const taken = !!claim && !mine && it.repeat !== 'item';
  let lead;
  if (owner) {
    lead = claim ? h('button', { class: 'tick', 'aria-label': 'Remove the claim on ' + it.name, on: { click: () => { S.clearClaim = it; S.msg = ''; render(); } } }, h('span', { class: 'on-other' }))
      : h('span', { class: 'tick', 'aria-hidden': 'true' }, h('span', {}));
  } else if (!S.user || !S.profile) {
    lead = h('button', { class: 'tick', 'aria-label': 'Sign in to tick ' + it.name, on: { click: () => { S.msg = ''; S.showAuth = true; render(); } } }, h('span'));
  } else if (taken) {
    lead = h('span', { class: 'tick', role: 'img', 'aria-label': 'Taken by someone' }, h('span', { class: 'on-other' }));
  } else {
    lead = h('button', { class: 'tick', 'aria-label': (mine ? 'Untick ' : 'Tick ') + it.name, on: { click: (e) => { S.fxFrom = e.currentTarget.getBoundingClientRect(); tickAction(it, !mine); } } },
      h('span', { class: (mine ? 'on-mine' : '') + (S.saving[it.id] ? ' saving' : '') }));
  }
  return { lead, claim, mine, taken };
}
// The small swipeable picture stack (iMessage style, loop ring at the ends). Plain text rows and List lines use it.
// No picture: a letter tile in a soft color from the name.
function stackFor(it, pics) {
  const picKey = S.listId + it.id;
  if (!pics.length) {
    const ph = h('span', { class: 'pic ph', 'aria-hidden': 'true' }, (Array.from(it.name.trim())[0] || '?').toUpperCase());
    ph.style.setProperty('--h', hueOf(it.name));
    return ph;
  }
  const thumb = stackThumb({
    pics: pics.map((p) => ({ load: () => picSrc(it, p) })), start: S.picIdx[picKey] || 0,
    label: pics.length > 1 ? `Show ${pics.length} pictures of ${it.name}` : 'Show picture of ' + it.name,
    onChange: (i) => { S.picIdx[picKey] = i; },
    onOpen: (i) => { const el = document.querySelector(`[data-pk="${picKey}"]`); showPics(it, i, (j) => { S.picIdx[picKey] = j; if (el && el.setIndex) el.setIndex(j); }); }
  });
  thumb.dataset.pk = picKey;
  return thumb;
}
function rowFor(it, c, ctxNow, owner) {
  const { lead, claim, mine, taken } = leadFor(it, c, owner);
  const meta = [];
  if (it.tags.length) meta.push(it.tags.join(' · '));
  if (it.repeat === 'item') meta.push('can be bought many times');
  let status = '';
  if (S.saving[it.id] && !owner) status = h('div', { class: 'status saving', role: 'status' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Saving…');
  else if (mine) status = h('div', { class: 'status mine' }, 'You are buying this');
  else if (claim && !owner && it.repeat !== 'item') status = h('div', { class: 'status' }, 'Someone is buying this');
  else if (owner && claim) status = h('div', { class: 'status mine' }, claim.named && claim.name ? claim.name + (claim.guest ? ' (guest)' : '') + ' is buying this' : 'Someone is buying this');
  const named = mine && myTicks(true).includes(it.id);
  const sw = mine ? h('div', { class: 'ownersees' }, h('span', {}, 'Owner sees'),
    h('span', { class: 'seg2', role: 'group', 'aria-label': 'What the owner sees' },
      h('button', { type: 'button', 'aria-pressed': String(!named), on: { click: () => setNamed(it, false) } }, 'someone'),
      h('button', { type: 'button', 'aria-pressed': String(named), on: { click: () => setNamed(it, true) } }, shownName()))) : '';
  const note = !owner && S.user && S.profile && !taken && !mine ? smallNote(it, ctxNow, c) : null;
  const body = h('div', { class: 'body' },
    h('div', { class: 'name' + (it.got || taken ? ' dim' : '') }, it.name),
    h('div', { class: 'price' }, priceLabel(it, '~'), meta.length ? h('span', { class: 'meta' }, ' · ' + meta.join(' · ')) : ''),
    it.note ? h('div', { class: 'note' }, it.note) : '',
    status, sw,
    it.urls.filter(isHttps).length ? h('div', { class: 'meta links' }, it.urls.filter(isHttps).map((u) => h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, '↗ ' + linkLabel(u) + ' '))) : '',
    note ? h('div', { class: 'note soft' }, note) : '',
    owner ? h('div', { class: 'acts' },
      S.reorder ? [h('button', { class: 'link', 'aria-label': 'Move up', on: { click: () => move(it.id, -1) } }, '▲'),
        h('button', { class: 'link', 'aria-label': 'Move down', on: { click: () => move(it.id, 1) } }, '▼')] : '',
      h('button', { class: 'link', on: { click: () => { S.editId = it.id; go('edit'); } } }, 'Edit')) : '');
  const pics = itemPics(it);
  const thumb = stackFor(it, pics);
  if (prefs.layout === 'text') {
    const must = it.priority === 'must' || it.priority === 'essential';
    const plabel = (PRIORITIES.find((x) => x[0] === it.priority) || [0, it.priority])[1];
    const price = priceLabel(it, 'around ');
    const rowsD = [];
    if (it.note) rowsD.push(['Detail', it.note]);
    rowsD.push(['Priority', plabel]);
    if (it.tags.length) rowsD.push(['Tag', h('span', {}, it.tags.map((t) => h('span', { class: 'tagchip' }, t)))]);
    if (it.repeat === 'item') rowsD.push(['Repeat', 'can be bought many times']);
    const ls = it.urls.filter(isHttps);
    if (ls.length) rowsD.push(['Links', h('span', {}, ls.map((u) => h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, '↗ ' + linkLabel(u) + ' ')))]);
    const st = body.querySelector('.status');
    if (st) rowsD.push(['Buying', st.textContent.replace('Saving…', '').trim() || (S.saving[it.id] ? 'Saving…' : '')]);
    const tb = h('div', { class: 'tbody' },
      h('div', { class: 'line' }, owner ? starBtn(it) : it.hl ? h('span', { class: 'tstar', 'aria-label': 'highlighted' }, '★') : '',
        h('span', { class: 'name' + (must && !it.got && !taken ? ' mark' : '') + (it.got || taken ? ' dim' : '') }, it.name), isNew(it) ? h('span', { class: 'newtag' }, 'new') : '',
        h('span', { class: 'lead', 'aria-hidden': 'true' }), price ? h('span', { class: 'price' }, price) : ''),
      pics.length ? thumb : '',
      h('dl', { class: 'details' }, rowsD.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      sw, body.querySelector('.acts') || '');
    return h('div', { class: 'row tx' + (owner ? ' owner' : ''), 'data-id': it.id }, lead, tb);
  }
  return h('div', { class: 'row' + (owner ? ' owner' : ''), 'data-id': it.id }, lead, thumb, body);
}
const linkLabel = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return 'link'; } };
// ---- money: the list has one currency (set by the owner). A friend may view prices in another one: shown as a rough range. ----
const listCur = () => (S.list && S.list.currency) || 'THB';
const viewCur = () => (isOwner() || !CURRENCIES[S.cur] ? listCur() : S.cur);
const converting = () => !!S.rate && S.rate.from === listCur() && S.rate.to === viewCur() && viewCur() !== listCur();
function priceLabel(it, around) {
  if (!it.price) return '';
  const lc = listCur(), own = money(it.price, lc) + (it.priceMax > it.price ? '–' + money(it.priceMax, lc) : '');
  if (!converting()) return (it.approx ? around : '') + own;
  return 'around ' + convertedRange(it.price, it.priceMax, S.rate.rate, viewCur()) + ' (' + own + ')';
}
function loadRate() {
  const from = listCur(), to = viewCur();
  S.rate = null; S.rateErr = false;
  if (isOwner() || from === to) return;
  getRate(from, to).then((r) => { if (listCur() === from && viewCur() === to) { S.rate = { ...r, from, to }; render(); } })
    .catch(() => { if (listCur() === from && viewCur() === to) { S.rateErr = true; render(); } });
}
function setCur(code) {
  S.cur = code; try { localStorage.setItem('sv_cur', code); } catch (e) { /* ignore */ }
  loadRate(); render();
}
// A friend's budget (in the shown currency). Items with no price always stay. Without a rate we cannot compare, so nothing is hidden.
function underBudget(it) {
  const b = Number(S.budget);
  if (isOwner() || !(b > 0) || !it.price) return true;
  const rate = viewCur() === listCur() ? 1 : converting() ? S.rate.rate : 0;
  return !rate || it.price * rate <= b;
}
function moneyBox() {
  const lc = listCur(), vc = viewCur();
  const sel = h('select', { name: 'cur', 'aria-label': 'Show prices in', on: { change: (e) => setCur(e.target.value) } },
    Object.keys(CURRENCIES).map((c) => h('option', { value: c, selected: c === vc }, c + (c === lc ? ' (list currency)' : ''))));
  const out = [h('label', { class: 'field' }, 'Show prices in', sel)];
  if (vc !== lc) {
    out.push(h('p', { class: 'warn', role: 'note' }, converting()
      ? 'Prices on this list are in ' + lc + ' (set by the owner). Converted prices are rough guesses, about 5% either way, from an exchange rate' + (S.rate.date ? ' of ' + S.rate.date : '') + '. The shop’s real price will be different. Check the shop before you buy.'
      : S.rateErr ? 'Could not get the exchange rate. Showing the owner’s prices in ' + lc + '.' : 'Getting the exchange rate…'));
  }
  out.push(h('label', { class: 'field' }, 'Budget, optional (' + vc + ')',
    h('input', { name: 'budget', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: S.budget || '', placeholder: 'Show items up to…',
      on: { change: (e) => { S.budget = e.target.value; render(); } } })));
  return h('div', { class: 'moneybox' }, out);
}

// Small note: some (not all) of this item's tags are already picked.
function smallNote(it, ctxNow, c) {
  const hits = tagHits(it, ctxNow, c, S.user.uid).filter((x) => !x.big);
  if (!hits.length) return '';
  const x = hits[0];
  return (x.mine ? 'you are buying a ' : 'someone is buying a ') + x.name + ' item with the same ' + x.tags.join(', ') + ' tag';
}

// One picture as an <img>: a link shows straight away, an uploaded one is loaded from Firestore (cached on the device).
function picSrc(it, p) {
  if (p.url) return Promise.resolve(p.url);
  const key = S.listId + it.id + '_' + p.slot + ':' + p.v;
  let cached = ''; try { cached = localStorage.getItem('sv_pic_' + key) || ''; } catch (e) { /* ignore */ }
  if (cached) return Promise.resolve(cached);
  return D.loadPic(S.listId, p.slot ? it.id + '_1' : it.id).then((d) => {
    if (!d.startsWith('data:image/')) return '';
    try { localStorage.setItem('sv_pic_' + key, d); } catch (e) { /* storage full: fine */ }
    return d;
  });
}
function showPics(it, start, onClose) { openViewer(itemPics(it).map((p) => ({ load: () => picSrc(it, p) })), start, it.name + ' pictures', onClose); }

// =============================================================================================
// App layout (v3 look): big serif title, progress ticks, tabs + search, a grid of picture tiles.
// Tapping a tile opens the item popup. The Plain text layout keeps using listScreenText() unchanged.
// =============================================================================================
const motionOk = () => !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

// Pictures: remember each address once it is known, so a redraw shows it at once (no flicker).
const srcMem = new Map();
function setPicSrc(img, it, p) {
  const k = p.url || S.listId + it.id + '_' + p.slot + ':' + p.v;
  if (srcMem.has(k)) { img.src = srcMem.get(k); return; }
  picSrc(it, p).then((src) => { if (src) { srcMem.set(k, src); img.src = src; } }).catch(() => {});
}
const firstLink = (it) => it.urls.find(isHttps) || '';

// One tile. The whole tile is a button that opens the item popup; the tick sits in the top-right corner.
function tileFor(it, c, owner) {
  const { lead, claim, mine, taken } = leadFor(it, c, owner);
  const pics = itemPics(it);
  const ph = h('span', { class: 'ph' });
  if (pics.length > 1 && !(owner && S.reorder)) {           // more than one picture: swipe left/right on the tile, dots show which one
    const at = Math.min(S.picIdx[it.id] || 0, pics.length - 1);
    const strip = h('div', { class: 'tstrip', 'data-i': at });
    pics.forEach((p, i) => { const img = h('img', { alt: '', decoding: 'async', loading: Math.abs(i - at) <= 1 ? 'eager' : 'lazy', draggable: 'false' }); setPicSrc(img, it, p); strip.append(img); });
    const dots = h('span', { class: 'dots', 'aria-hidden': 'true' }, pics.map((_, i) => h('i', { class: i === at ? 'on' : '' })));
    strip.addEventListener('scroll', () => {
      const i = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth));
      if (i === S.picIdx[it.id]) return;
      S.picIdx[it.id] = i;                                       // remembered, so a redraw keeps the same picture
      dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    }, { passive: true });
    ph.append(strip, dots);
  } else if (pics.length) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async' });
    setPicSrc(img, it, pics[0]);
    ph.append(img);
  } else {                                                   // no picture: a soft color from the name + its first letter
    ph.classList.add('noimg');
    ph.style.setProperty('--h', hueOf(it.name));
    ph.append(h('span', { class: 'none', 'aria-hidden': 'true' }, (Array.from(it.name.trim())[0] || '?').toUpperCase()));
  }
  const badge = it.got ? ['got', 'got it'] : owner && claim ? ['mine', 'claimed'] : mine ? ['mine', 'you’re buying']
    : taken ? ['taken', 'taken'] : it.priority === 'must' ? ['', 'must have'] : null;
  if (badge) ph.append(h('span', { class: 'badge ' + badge[0] }, badge[1]));
  if (it.hl && !owner) ph.append(h('span', { class: 'hlmark', 'aria-label': 'highlighted' }, '★'));
  if (isNew(it)) ph.append(h('span', { class: 'newmark' }, 'new'));
  const store = storeName(firstLink(it));
  const price = priceLabel(it, '~');
  const openIt = () => { S.sheetId = it.id; S.msg = ''; render(); };
  const open = h('div', { class: 'open', role: 'button', tabindex: '0', 'aria-label': it.name + (badge ? ', ' + badge[1] : '') + (pics.length > 1 ? ', ' + pics.length + ' pictures' : ''),
    on: { click: openIt, keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } } } },
    ph, h('span', { class: 'tname' }, it.name),
    price || store ? h('span', { class: 'tprice' }, [price, store].filter(Boolean).join(' · ')) : '');
  const li = h('li', { class: 'tile' + (it.got ? ' got' : '') + (taken ? ' taken' : '') + (it.hl ? ' hl' : '') + (owner && S.reorder ? ' dragmode' : ''), 'data-id': it.id },
    open, owner ? (S.reorder ? dragHandle() : starBtn(it)) : lead);   // friends tick; the owner gets the star (or the ⠿ sign in Reorder)
  if (owner) armDrag(li);
  return li;
}

// A short note at the bottom of the screen (for taps far down the page, where the top message box can't be seen).
let toastTimer;
function toast(text) {
  let el = document.getElementById('toast');
  if (!el) { el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

// Owner only: ☆ on every picture. Tap = highlight (show bigger), tap ★ again = back to normal.
function starBtn(it) {
  return h('button', { type: 'button', class: 'star' + (it.hl ? ' on' : ''), 'aria-pressed': String(!!it.hl),
    'aria-label': (it.hl ? 'Remove highlight from ' : 'Highlight ') + it.name, disabled: !!S.saving['hl' + it.id],
    on: { click: () => toggleHl(it) } }, it.hl ? '★' : '☆');
}
async function toggleHl(it) {
  const turnOn = !it.hl;
  if (turnOn && hlCount(itemsArr(), it.priority, it.id) >= prefs.hlMax) {
    return toast(`That section already has ${prefs.hlMax} highlighted. Tap a ★ there to remove one, or raise the limit in Appearance.`);
  }
  const { id, ...item } = it;                                  // the saved item has no id field
  S.saving['hl' + id] = true; render();
  try { await D.saveItem(S.listId, S.list, id, { ...item, hl: turnOn }); S.msg = ''; }
  catch (e) { toast(friendlyError(e)); }
  delete S.saving['hl' + id]; render();
}

// ---- drag to reorder (owner). Works on tiles, list lines and Plain text rows, with or without Reorder on. ----
// Finger: hold an item ~0.3 s to pick it up (a quick swipe still scrolls or flips pictures). Mouse: press and move.
// The item floats under the finger, a dashed gap shows where it lands; letting go saves once. Moves stay within a section.
// Reorder mode only makes it obvious (wiggle, ⠿, a tap does nothing); holding works without it too.
const priName = (k) => (PRIORITIES.find((p) => p[0] === k) || [k, k])[1];
function dragHandle() { return h('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'); }
const HOLD_MS = 300, SLOP = 10;
const NO_DRAG = 'a, button, input, select, textarea, summary, label';   // these keep their own taps
function armDrag(el) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || S.dragging) return;
    if (e.target.closest(NO_DRAG) && !e.target.closest('.open')) return;
    const sx = e.clientX, sy = e.clientY, touch = e.pointerType !== 'mouse';
    let timer = 0;
    const off = () => { el.removeEventListener('pointermove', early); el.removeEventListener('pointerup', cancel); el.removeEventListener('pointercancel', cancel); };
    const cancel = () => { clearTimeout(timer); el.classList.remove('arming'); off(); };
    const early = (ev) => {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) <= (touch ? SLOP : 6)) return;
      cancel();                                                 // moved before the hold finished: a scroll or swipe, not a drag
      if (!touch) startDrag(el, ev, sx, sy);                    // mouse: moving while pressed is the drag
    };
    el.addEventListener('pointermove', early); el.addEventListener('pointerup', cancel); el.addEventListener('pointercancel', cancel);
    if (touch) {
      el.classList.add('arming');
      timer = setTimeout(() => { off(); el.classList.remove('arming'); if (navigator.vibrate) navigator.vibrate(10); startDrag(el, e, sx, sy); }, HOLD_MS);
    }
  });
  el.addEventListener('contextmenu', (e) => { if (e.pointerType !== 'mouse') e.preventDefault(); });   // no "save image" menu on a long press
  // After a drag (or any tap on the item while Reorder is on) the click does not open the popup.
  el.addEventListener('click', (e) => {
    if (el.dataset.dragged || (S.reorder && !e.target.closest(NO_DRAG))) { e.preventDefault(); e.stopPropagation(); }
    delete el.dataset.dragged;
  }, true);
  el.addEventListener('touchmove', (e) => { if (S.dragging) e.preventDefault(); }, { passive: false });   // iPhone: no page scroll while dragging
}
function startDrag(el, e, sx, sy) {
  const box = el.parentElement, r = el.getBoundingClientRect(), before = [...box.children].map((x) => x.dataset.id).filter(Boolean);
  try { el.setPointerCapture(e.pointerId); } catch (er) { /* pointer already gone */ }
  S.dragging = true; el.dataset.dragged = '1';
  const gap = document.createElement(el.tagName);
  gap.className = (el.classList.contains('tile') ? 'tile ' : '') + 'gap' + (el.classList.contains('hl') ? ' hl' : '');
  gap.style.height = r.height + 'px';
  el.after(gap);
  Object.assign(el.style, { width: r.width + 'px', height: r.height + 'px', left: r.left + 'px', top: r.top + 'px' });
  el.classList.add('dragging');
  const off = { x: sx - r.left, y: sy - r.top };
  let x = e.clientX, y = e.clientY, raf = 0;
  const follow = () => {
    el.style.transform = `translate(${x - off.x - r.left}px, ${y - off.y - r.top}px) scale(1.03)`;
    const hit = document.elementFromPoint(x, y);
    const over = hit?.closest('[data-id]'), head = hit?.closest('.sec');
    const inList = (b) => b && b.dataset.pri && b.parentElement === box.parentElement;   // a section box of this same list
    if (over && over !== gap && inList(over.parentElement)) {
      if (over.parentElement === gap.parentElement) {                     // same section: before/after the item under the finger
        const kids = [...gap.parentElement.children];
        if (kids.indexOf(gap) < kids.indexOf(over)) over.after(gap); else over.before(gap);
      } else {                                                            // another section: top or bottom half of that item
        const o = over.getBoundingClientRect();
        if (y < o.top + o.height / 2) over.before(gap); else over.after(gap);
      }
    } else if (head && inList(head.nextElementSibling) && head.nextElementSibling !== gap.parentElement) {
      head.nextElementSibling.prepend(gap);                               // over a section title: first in that section
    }
    box.parentElement.querySelectorAll('[data-pri]').forEach((b) => b.classList.toggle('dropsec', b === gap.parentElement && b !== box));
  };
  const tick = () => {                                                    // near the top/bottom edge: scroll the page
    const edge = 80;
    if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 6));
    else if (y > innerHeight - edge) window.scrollBy(0, Math.ceil((y - innerHeight + edge) / 6));
    follow(); raf = requestAnimationFrame(tick);
  };
  const move = (ev) => { x = ev.clientX; y = ev.clientY; };
  const end = async () => {
    cancelAnimationFrame(raf);
    el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end);
    const toBox = gap.parentElement;
    gap.replaceWith(el); el.classList.remove('dragging'); el.removeAttribute('style');
    box.parentElement.querySelectorAll('.dropsec').forEach((b) => b.classList.remove('dropsec'));
    S.dragging = false;
    setTimeout(() => { delete el.dataset.dragged; }, 400);               // a touch drag may not be followed by a click
    const id = el.dataset.id, pri = toBox.dataset.pri;
    const shownIds = [...box.parentElement.querySelectorAll('[data-pri] > [data-id]')].map((t) => t.dataset.id);
    const moved = pri !== box.dataset.pri;
    if (!moved && [...box.children].map((t) => t.dataset.id).filter(Boolean).join() === before.join()) { if (S.renderLater) { S.renderLater = false; render(); } return; }
    // The items on screen keep their slots in the full list, in their new on-screen sequence.
    const slots = new Set(shownIds), seq = [...shownIds];
    const order = S.list.order.map((x) => (slots.has(x) ? seq.shift() : x));
    try {
      if (!moved) await D.saveOrder(S.listId, S.list, order);
      else {                                                              // dropped in another section: it takes that section's priority
        const item = { ...S.list.items[id], priority: pri };
        let note = 'Moved to ' + priName(pri);
        if (item.hl && hlCount(itemsArr(), pri, id) >= prefs.hlMax) { item.hl = false; note += ' (highlight removed: that section already has ' + prefs.hlMax + ')'; }
        await D.moveToSection(S.listId, S.list, id, item, order);
        toast(note);
      }
    } catch (er) { toast(friendlyError(er)); }
    S.renderLater = false; render();
  };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  raf = requestAnimationFrame(tick);
}

// Title words in masks, so they can rise in once when the page first opens.
function bigTitle(text) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const el = h('h1', { class: 'apptitle', 'aria-label': text });
  words.forEach((w, i) => { el.append(h('span', { class: 'mask', 'aria-hidden': 'true' }, h('span', { class: 'w', style: '--i:' + i }, w))); if (i < words.length - 1) el.append(' '); });
  if (S.titleDone !== text && motionOk()) { el.classList.add('rise'); S.titleDone = text; }
  return el;
}

async function shareList() {
  const url = location.origin + location.pathname + '?l=' + S.listId;
  if (navigator.share) {
    try { await navigator.share({ title: S.list.title, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  copyLink();                                               // no share sheet (most computers): copy the link instead
}

// Tag filter: a dropdown of every tag on the list (with how many items still to get have it). "All tags" = no filter.
function tagPicker(arr) {
  const tags = allTags(arr);
  if (!tags.length) { S.tagF = ''; return ''; }
  if (S.tagF && !tags.some((t) => t.key === S.tagF)) S.tagF = '';      // that tag is gone (renamed or deleted)
  const count = (k) => arr.filter((i) => !i.got && i.tags.some((t) => normTag(t) === k)).length;
  return h('label', { class: 'tagpick' + (S.tagF ? ' on' : '') }, h('span', { class: 'vh' }, 'Filter by tag'),
    h('select', { name: 'tagf', on: { change: (e) => { S.tagF = e.target.value; render(); } } },
      h('option', { value: '', selected: !S.tagF }, 'All tags'),
      tags.map((t) => h('option', { value: t.key, selected: t.key === S.tagF }, `#${t.label} (${count(t.key)})`))));
}
function listScreen() { return prefs.layout === 'text' ? listScreenText() : listScreenApp(); }

function listScreenApp() {
  const owner = isOwner();
  if (!S.list) return [topBar(S.user ? signOutBtn() : signInBtn()), h('h1', {}, 'List not found'), h('p', { class: 'muted' }, 'Check the link.'), msgBox()];
  const right = S.user
    ? h('span', {}, h('button', { class: 'link', on: { click: () => go('account') } }, 'Account'), isGuest() ? '' : signOutBtn())
    : signInBtn();
  const t = totalToGet(S.list), cNow = claims(), arr = itemsArr();
  const out = [topBar(right)];

  // hero: title, count line, one tick per item (filled = got), countdown pills
  const n = Math.min(t.count, 80), on = t.count ? Math.round(t.got / t.count * n) : 0;
  out.push(h('section', { class: 'hero' },
    bigTitle(S.list.title),
    h('p', { class: 'sub' }, t.count ? `${t.count} wants · ${t.got} got · ${listCur()}` : 'Nothing here yet.'),
    n ? h('div', { class: 'ticks', role: 'progressbar', 'aria-label': 'Items got', 'aria-valuemin': 0, 'aria-valuemax': t.count, 'aria-valuenow': t.got },
      Array.from({ length: n }, (_, i) => h('i', { class: i < on ? 'on' : '', style: '--i:' + i }))) : '',
    cdBox(),
    owner ? '' : h('p', { class: 'muted friendline' }, 'List by ' + (S.list.ownerName || 'someone') + '. Tick what you are buying, so nobody buys it twice.')));

  // owner tools: the two things used most stay in view; the rest folds away (phone first)
  if (owner) {
    out.push(h('div', { class: 'ownerbar' },
      h('button', { class: 'primary', on: { click: () => { S.editId = null; go('edit'); } } }, 'Add an item'),
      shareBtn('Share list')));
    const more = h('details', { class: 'ownertools' }, h('summary', {}, 'List settings'),
      h('button', { class: 'secondary', on: { click: () => { S.showRename = true; render(); } } }, 'Rename list'),
      h('div', { class: 'seg' },
        h('button', { 'aria-pressed': String(S.reorder), on: { click: () => { S.reorder = !S.reorder; render(); } } }, 'Reorder'),
        h('button', { on: { click: () => go('tags') } }, 'Tags')),
      cdBtn(),
      h('button', { class: 'secondary', on: { click: copyLink } }, S.copied ? 'Link copied ✓' : 'Copy share link'),
      h('label', { class: 'field' }, 'List currency (prices are typed in this)',
        h('select', { name: 'listcur', on: { change: (e) => D.saveCurrency(S.listId, S.list, e.target.value).then(render, (er) => say(friendlyError(er), true)) } },
          Object.keys(CURRENCIES).map((c) => h('option', { value: c, selected: c === listCur() }, c)))),
      GUESTS_ENABLED ? h('button', { class: 'secondary', 'aria-pressed': String(S.list.allowGuests === true), on: { click: toggleGuests } },
        'Guests can tick without an account: ' + (S.list.allowGuests === true ? 'ON' : 'OFF')) : '',
      h('button', { class: 'secondary', on: { click: () => { S.imp = { text: '', rows: null, busy: false }; go('import'); } } }, 'Import items'),
      t.count ? '' : h('button', { class: 'secondary', on: { click: importOld } }, 'Import my old wishlist'));
    if (S.toolsOpen || S.reorder) more.open = true;
    more.addEventListener('toggle', () => { S.toolsOpen = more.open; });
    out.push(more);
  } else {
    out.push(h('div', { class: 'ownerbar' }, shareBtn('Share this list')));
  }
  out.push(S.showAuth && !S.user ? '' : msgBox());
  if (!owner && S.list.items && S.list.order.length) {
    const mw = h('details', { class: 'moneywrap' }, h('summary', {}, 'Prices and budget' + (Number(S.budget) > 0 ? ': up to ' + S.budget : '')), moneyBox());
    if (S.moneyOpen) mw.open = true;
    mw.addEventListener('toggle', () => { S.moneyOpen = mw.open; });
    out.push(mw);
  }
  if (!owner && S.user && S.profile) {
    out.push(h('p', { class: 'muted small' }, isGuest()
      ? 'You are a guest. The owner sees "someone" on items you tick. You can switch an item to your name (' + shownName() + ', marked as guest) in its popup.'
      : 'The owner sees "someone" on items you tick. You can switch an item to your name (' + shownName() + ') in its popup.'));
  }

  const tabs = listTabs(arr);
  out.push(filterBar(arr, tabs, false));
  const { shown, hidden } = visibleItems(arr);
  const list = h('div', { class: 'grid-list' + (prefs.view === 'list' ? ' as-lines' : '') });
  for (const g of groupItems({ order: shown.map((i) => i.id), items: Object.fromEntries(shown.map((i) => [i.id, i])) })) {
    list.append(h('div', { class: 'sec' }, h('h2', {}, g.title), h('span', { class: 'n' }, String(g.items.length)), h('span', { class: 'r' })),
      h('ul', { class: 'grid' + (prefs.view === 'list' ? ' lines' : ''), 'data-pri': g.key }, g.items.map((it) => (prefs.view === 'list' ? lineFor : tileFor)(it, cNow, owner))));
  }
  if (S.reorder && owner) out.push(reorderBar());
  out.push(list, hiddenNote(hidden));
  if (!shown.length && !hidden) out.push(h('p', { class: 'muted empty' }, emptyText(arr, owner)));
  return out;
}

// =============================================================================================
// Shared by BOTH layouts (App and Plain text), so a feature added here reaches both:
// tabs, tag filter, search, which items show, highlight-first order, countdowns, Share, Reorder bar.
// =============================================================================================
function listTabs(arr) {
  const anyHl = arr.some((i) => i.hl && !i.got);
  const tabs = [['all', 'All'], ...(anyHl ? [['featured', '★ Featured']] : []), ...PRIORITIES.filter(([k]) => arr.some((i) => !i.got && i.priority === k)), ['got', 'Got']];
  if (!tabs.some(([k]) => k === S.tab)) S.tab = 'all';
  return tabs;
}
const tabCount = (arr, k) => (k === 'got' ? arr.filter((i) => i.got) : k === 'featured' ? arr.filter((i) => i.hl && !i.got)
  : arr.filter((i) => !i.got && (k === 'all' || i.priority === k))).length;
function filterBar(arr, tabs, counts) {
  return h('div', { class: 'tools' },
    h('nav', { class: 'tabs', 'aria-label': 'Filter' }, tabs.map(([k, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(S.tab === k), on: { click: () => { S.tab = k; render(); } } }, counts ? label + ' (' + tabCount(arr, k) + ')' : label))),
    tagPicker(arr),
    h('label', { class: 'search' }, h('span', { class: 'vh' }, 'Search'),
      h('input', { type: 'search', name: 'q', 'data-keep': 'q', placeholder: 'Search', value: S.q, autocomplete: 'off', enterkeyhint: 'search',
        on: { input: (e) => { S.q = e.target.value; render(); } } })),
    prefs.layout === 'app' ? h('div', { class: 'seg viewseg', role: 'group', 'aria-label': 'View' },
      h('button', { type: 'button', 'aria-pressed': String(prefs.view !== 'list'), on: { click: () => setPrefs({ view: 'grid' }) } }, 'Grid'),
      h('button', { type: 'button', 'aria-pressed': String(prefs.view === 'list'), on: { click: () => setPrefs({ view: 'list' }) } }, 'List')) : '');
}
// Items that show: the tab, then search + tag, then the friend's budget. Highlighted first in each section
// (display only: the saved order stays, so un-highlighting puts an item back). Not while Reorder is on, so ▲ ▼ move what you see.
function visibleItems(arr) {
  const inTab = S.tab === 'got' ? arr.filter((i) => i.got)
    : S.tab === 'featured' ? arr.filter((i) => i.hl && !i.got)
    : arr.filter((i) => !i.got && (S.tab === 'all' || i.priority === S.tab));
  const found = inTab.filter((i) => searchHit(i, S.q) && (!S.tagF || i.tags.some((t) => normTag(t) === S.tagF)));
  const shown = found.filter(underBudget);
  if (!S.reorder) shown.sort((a, b) => (b.hl ? 1 : 0) - (a.hl ? 1 : 0));
  return { shown, hidden: found.length - shown.length };
}
const hiddenNote = (hidden) => (hidden ? h('p', { class: 'muted' }, hidden + (hidden === 1 ? ' item is' : ' items are') + ' over your budget and hidden. ',
  h('button', { class: 'link', on: { click: () => { S.budget = ''; render(); } } }, 'Show all')) : '');
const emptyText = (arr, owner) => (S.q && S.tagF ? 'No item matches that search and tag.' : S.tagF ? 'No item in this tab has that tag.'
  : S.q ? 'No item matches that search.' : arr.length ? 'Nothing in this tab.' : owner ? 'Your list is empty. Tap Add an item.' : 'This list is empty.');
function cdBox() {
  const pills = cdPills(S.list.countdown);
  return pills.length ? h('div', { class: 'cds' }, pills.map((p) => h('span', { class: 'cd' }, p))) : '';
}
const shareBtn = (label) => h('button', { class: 'secondary', on: { click: shareList } }, S.copied ? 'Link copied ✓' : label);
const cdBtn = () => h('button', { class: 'secondary', on: { click: openCd } }, 'Countdowns' + (S.list.countdown && S.list.countdown.on ? ': ON' : ''));
const reorderBar = () => h('div', { class: 'reorderbar' }, h('span', {}, 'Hold an item, then drag it (into another section to change its priority)'),
  h('button', { class: 'primary', on: { click: () => { S.reorder = false; render(); } } }, 'Done'));

// List view (App layout): one line per item, names first, for a quick overview. Same tap, star, tick and drag as tiles.
function lineFor(it, c, owner) {
  const { lead, claim, mine, taken } = leadFor(it, c, owner);
  const flag = it.got ? ['got', 'got it'] : owner && claim ? ['mine', 'claimed'] : mine ? ['mine', 'you’re buying'] : taken ? ['taken', 'taken'] : null;
  const store = storeName(firstLink(it)), price = priceLabel(it, '~');
  const openIt = () => { S.sheetId = it.id; S.msg = ''; render(); };
  const open = h('div', { class: 'open', role: 'button', tabindex: '0', 'aria-label': it.name + (flag ? ', ' + flag[1] : ''),
    on: { click: openIt, keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } } } },
    h('span', { class: 'lname' }, it.name, it.priority === 'must' && !it.got ? h('span', { class: 'lmust' }, ' must') : '', isNew(it) ? h('span', { class: 'newmark inl' }, 'new') : ''),
    h('span', { class: 'lmeta' }, [price, store].filter(Boolean).join(' · '), flag ? h('span', { class: 'lflag ' + flag[0] }, flag[1]) : ''));
  const li = h('li', { class: 'tile line' + (it.got ? ' got' : '') + (taken ? ' taken' : '') + (it.hl ? ' hlline' : ''), 'data-id': it.id },
    stackFor(it, itemPics(it)), open, owner ? starBtn(it) : (it.hl ? h('span', { class: 'lstar', 'aria-label': 'highlighted' }, '★') : ''), owner ? '' : lead);
  if (owner) armDrag(li);
  return li;
}

// The popup's close button: an icon (not a font letter), so it looks the same in every font.
function sxBtn(close) {
  const b = h('button', { class: 'sx', type: 'button', 'aria-label': 'Close', on: { click: close } });
  b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  return b;
}
// ---- the item popup: pictures on top, then the same details, tick, name switch and Edit as the list row ----
function sheetDialog() {
  if (!S.sheetId || S.screen !== 'list' || S.panel !== 'list' || prefs.layout === 'text') return '';
  if (!S.list || !S.list.items[S.sheetId]) { S.sheetId = null; return ''; }
  const it = { id: S.sheetId, ...S.list.items[S.sheetId] }, owner = isOwner(), c = claims();
  const close = () => { S.sheetId = null; render(); };
  const pics = itemPics(it);
  const gal = pics.length ? h('div', { class: 'gal' }, h('div', { class: 'strip', 'data-i': Math.min(S.picIdx[it.id] || 0, pics.length - 1) }, pics.map((p, i) => {
    const img = h('img', { alt: it.name + (pics.length > 1 ? ` (${i + 1} of ${pics.length})` : ''), tabindex: '0', role: 'button',
      on: { click: () => showPics(it, i), keydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showPics(it, i); } } } });
    setPicSrc(img, it, p); return img;
  })), pics.length > 1 ? h('span', { class: 'cnt' }, pics.length + ' pics · tap to zoom') : h('span', { class: 'cnt' }, 'tap to zoom')) : '';
  // one clear button for friends, instead of a small circle
  const { mine, taken } = leadFor(it, c, owner);
  let act = '';
  if (!owner) {
    if (!S.user || !S.profile) act = h('button', { class: 'primary', on: { click: () => { S.showAuth = true; render(); } } }, 'Sign in to tick this');
    else if (taken) act = '';                           // the details above already say someone is buying it
    else act = h('button', { class: mine ? 'secondary' : 'primary', disabled: !!S.saving[it.id],
      on: { click: (e) => { S.fxFrom = e.currentTarget.getBoundingClientRect(); tickAction(it, !mine); } } },
      S.saving[it.id] ? 'Saving…' : mine ? 'Untick (I’m not buying it)' : 'I’ll buy this');
  }
  const store = storeName(firstLink(it));
  return h('div', { class: 'scrim', on: { click: (e) => { if (e.target === e.currentTarget) close(); } } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': it.name, tabindex: '-1' },
      sxBtn(close),
      gal, rowFor(it, c, ctx(), owner),
      store ? h('p', { class: 'muted small' }, 'Shop: ' + store) : '',
      h('div', { class: 'actions' }, act, h('button', { class: 'secondary', on: { click: close } }, 'Close'))));
}

// ---- countdowns (owner only, optional). Edited as a draft; saved with one button. ----
function openCd() {
  const cd = S.list.countdown || { on: false, items: [] };
  S.cd = { on: !!cd.on, items: cd.items.map((e) => ({ ...e })) };
  if (!S.cd.items.length) S.cd.items.push({ label: 'my birthday', date: '', yearly: true });
  render();
}
async function saveCd(skipWarn) {
  const clean = cleanCountdown(S.cd);
  if (clean.on && !clean.items.length) return say('Pick a date for at least one countdown, or switch countdowns off.', true);
  if (clean.on && !prefs.cdOk && !skipWarn) { S.cdWarn = true; return render(); }       // first time: "this is public"
  try { await D.saveCountdown(S.listId, S.list, clean); S.cd = null; S.cdWarn = false; say('Countdowns saved.'); }
  catch (e) { say(friendlyError(e), true); }
}
function cdDialog() {
  if (!S.cd) return '';
  const d = S.cd;
  const rows = d.items.map((e, i) => h('div', { class: 'cdrow' },
    field('What for', 'cdl' + i, { value: e.label, maxlength: 40, placeholder: 'my birthday', on: { change: (ev) => { e.label = ev.target.value; } } }),
    field('Date', 'cdd' + i, { type: 'date', value: e.date, on: { change: (ev) => { e.date = ev.target.value; } } }),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!e.yearly, on: { change: (ev) => { e.yearly = ev.target.checked; } } }), ' Every year'),
    h('button', { class: 'link danger', type: 'button', on: { click: () => { d.items.splice(i, 1); render(); } } }, 'Remove')));
  return h('div', { class: 'overlay', role: 'dialog', 'aria-label': 'Countdowns' },
    h('div', { class: 'dialog' },
      h('h1', {}, 'Countdowns'),
      h('p', { class: 'warn' }, 'Optional. Up to ' + CD_MAX + '. They show under your list title, soonest first. A yearly date moves to next year after it passes; a one-time date disappears.'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: d.on, on: { change: (ev) => { d.on = ev.target.checked; } } }), ' Show countdowns'),
      rows,
      d.items.length < CD_MAX ? h('button', { class: 'secondary', type: 'button', on: { click: () => { d.items.push({ label: '', date: '', yearly: true }); render(); } } }, 'Add a countdown') : '',
      h('button', { class: 'primary', on: { click: () => saveCd(false) } }, 'Save'),
      h('button', { class: 'secondary', on: { click: () => { S.cd = null; render(); } } }, 'Cancel'),
      msgBox()));
}
function cdWarnDialog() {
  if (!S.cdWarn) return '';
  return h('div', { class: 'overlay', role: 'alertdialog', 'aria-label': 'Countdowns are public' },
    h('div', { class: 'dialog' },
      h('h1', {}, 'Countdowns are public'),
      h('p', { class: 'bigtext' }, 'Anyone with your share link can see the countdown labels and dates.'),
      h('p', { class: 'warn' }, 'Use labels you are happy for friends to see, like "my birthday".'),
      h('button', { class: 'primary', on: { click: () => { S.cdWarn = false; setPrefs({ cdOk: true }); saveCd(true); } } }, 'OK, save them'),
      h('button', { class: 'secondary', on: { click: () => { S.cdWarn = false; render(); } } }, 'Cancel')));
}

// ---- a small confetti burst (a friend ticks an item, or the owner marks one as got) ----
function celebrate(r) {
  if (!motionOk() || !Element.prototype.animate) return;
  const box = r || { left: innerWidth / 2 - 20, top: innerHeight / 2 - 20, width: 40, height: 40 };
  const layer = h('div', { class: 'confetti', 'aria-hidden': 'true' });
  document.body.append(layer);
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const cols = ['#FF8FCB', '#FFD166', '#6EC5B8', '#7AA2D6', '#B79CED', '#FF9F68'];
  for (let i = 0; i < 28; i++) {
    const p = h('i'), w = 6 + Math.random() * 5, ht = 8 + Math.random() * 8;
    p.style.cssText = `left:${cx}px;top:${cy}px;width:${w}px;height:${ht}px;background:${cols[i % cols.length]}`;
    layer.append(p);
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3, v = 90 + Math.random() * 150;
    const dx = Math.cos(a) * v, dy = Math.sin(a) * v, rot = (Math.random() - 0.5) * 720;
    p.animate([
      { transform: 'translate(-50%,-50%)', opacity: 1 },
      { transform: `translate(${dx}px,${dy}px) rotate(${rot / 2}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx * 1.3}px,${dy + 220 + Math.random() * 120}px) rotate(${rot}deg)`, opacity: 0 }
    ], { duration: 1000 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' });
  }
  setTimeout(() => layer.remove(), 1700);
}

// ---- back to top: a round button after scrolling down a few screens (lives outside render) ----
const toTop = h('button', { class: 'totop', type: 'button', 'aria-label': 'Back to top', hidden: true,
  on: { click: () => window.scrollTo({ top: 0, behavior: motionOk() ? 'smooth' : 'auto' }) } });
toTop.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
document.body.append(toTop);
const onScroll = () => {
  toTop.hidden = !(window.scrollY > 900 && S.screen === 'list' && S.panel === 'list');
  document.documentElement.classList.toggle('scrolled', window.scrollY > 240);
};
window.addEventListener('scroll', onScroll, { passive: true });

// Esc closes the item popup (the picture viewer handles its own Esc first).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || document.getElementById('viewer')) return;   // the viewer handled it
  if (S.cdWarn) { S.cdWarn = false; render(); } else if (S.cd) { S.cd = null; render(); } else if (S.sheetId) { S.sheetId = null; render(); }
});

// Tiles slide up once, the first time they come into view (never again on a redraw).
const seenTiles = new Set();
const io = 'IntersectionObserver' in window ? new IntersectionObserver((list) => {
  for (const en of list) if (en.isIntersecting) { en.target.classList.add('in'); seenTiles.add(en.target.dataset.id); io.unobserve(en.target); }
}, { rootMargin: '0px 0px -8% 0px' }) : null;
function revealTiles(root) {
  const tiles = root.querySelectorAll('.tile');
  if (!io || !motionOk()) { tiles.forEach((t) => seenTiles.add(t.dataset.id)); return; }
  io.disconnect();
  tiles.forEach((t) => { if (!seenTiles.has(t.dataset.id)) { t.classList.add('rv'); io.observe(t); } });
}

function listScreenText() {
  const owner = isOwner();
  const out = [], side = [];
  if (!S.list) return [topBar(S.user ? signOutBtn() : signInBtn()), h('h1', {}, 'List not found'), h('p', { class: 'muted' }, 'Check the link.'), msgBox()];
  const right = S.user
    ? h('span', {}, h('button', { class: 'link', on: { click: () => go('account') } }, 'Account'), isGuest() ? '' : signOutBtn())
    : signInBtn();
  const t = totalToGet(S.list), cNow = claims(), cx = ctx();
  const pct = t.count ? Math.round(100 * t.got / t.count) : 0;
  side.push(h('h1', {}, S.list.title), owner ? h('button', { class: 'link', on: { click: () => { S.showRename = true; render(); } } }, 'Rename list') : h('p', { class: 'muted friendline' }, 'List by ' + (S.list.ownerName || 'someone') + '. Tick what you are buying, so nobody buys it twice.'),
    h('div', { class: 'stat' }, h('span', { class: 'big' }, `${t.got} of ${t.count}`), h('span', { class: 'muted small' }, ' items got')),
    h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': t.count, 'aria-valuenow': t.got },
      h('div', { style: 'width:' + pct + '%' }), h('i', { style: 'left:calc((100% - 10px) * ' + (pct / 100) + ')' })),
    cdBox(), shareBtn(owner ? 'Share list' : 'Share this list'));
  if (owner) {                                            // owner tools at the top
    side.push(h('button', { class: 'primary', on: { click: () => { S.editId = null; go('edit'); } } }, 'Add an item'),
      h('div', { class: 'seg' },
        h('button', { 'aria-pressed': String(S.reorder), on: { click: () => { S.reorder = !S.reorder; render(); } } }, 'Reorder'),
        h('button', { on: { click: () => go('tags') } }, 'Tags')),
      h('button', { class: 'secondary', on: { click: copyLink } }, S.copied ? 'Link copied ✓' : 'Copy share link'), cdBtn());
    side.push(h('label', { class: 'field' }, 'List currency (prices are typed in this)',
      h('select', { name: 'listcur', on: { change: (e) => D.saveCurrency(S.listId, S.list, e.target.value).then(render, (er) => say(friendlyError(er), true)) } },
        Object.keys(CURRENCIES).map((c) => h('option', { value: c, selected: c === listCur() }, c)))));
    if (GUESTS_ENABLED) side.push(h('button', { class: 'secondary', 'aria-pressed': String(S.list.allowGuests === true), on: { click: toggleGuests } },
      'Guests can tick without an account: ' + (S.list.allowGuests === true ? 'ON' : 'OFF')));
    side.push(h('button', { class: 'secondary', on: { click: () => { S.imp = { text: '', rows: null, busy: false }; go('import'); } } }, 'Import items'));
    if (!t.count) side.push(h('button', { class: 'secondary', on: { click: importOld } }, 'Import my old wishlist'));
  }
  side.push(S.showAuth && !S.user ? '' : msgBox());
  if (!owner && S.list.items && S.list.order.length) side.push(moneyBox());
  if (!owner && S.user && S.profile) {
    side.push(h('p', { class: 'muted small' }, isGuest()
      ? 'You are a guest. The owner sees "someone" on items you tick. After you tick an item you can switch it to your name (' + shownName() + ', marked as guest), item by item. To leave and remove your ticks, use Account.'
      : 'The owner sees "someone" on items you tick. After you tick an item you can switch it to your name (' + shownName() + '), item by item. Change that name in Account.'));
  }
  const arr = itemsArr();
  out.push(filterBar(arr, listTabs(arr), true));
  if (S.reorder && owner) out.push(reorderBar());
  const { shown, hidden } = visibleItems(arr);
  for (const g of groupItems({ order: shown.map((i) => i.id), items: Object.fromEntries(shown.map((i) => [i.id, i])) })) {
    out.push(h('div', { class: 'sec' }, h('span', { class: 'badge b-' + g.key }, g.title), h('span', { class: 'muted small' }, g.items.length + (g.items.length === 1 ? ' item' : ' items')), h('span', { class: 'rule' })));
    out.push(h('div', { class: 'secrows', 'data-pri': g.key }, g.items.map((it) => { const row = rowFor(it, cNow, cx, owner); if (owner) armDrag(row); return row; })));
  }
  out.push(hiddenNote(hidden));
  if (!shown.length && !hidden) out.push(h('p', { class: 'muted' }, emptyText(arr, owner)));
  return [topBar(right), h('div', { class: 'cols' }, h('aside', {}, side), h('div', { class: 'main' }, out))];
}

function lookDialog() {
  if (!S.showLook) return '';
  const seg = (key, options) => h('div', { class: 'seg' }, options.map(([v, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(prefs[key] === v), on: { click: () => setPrefs({ [key]: v }) } }, label)));
  return h('div', { class: 'overlay', role: 'dialog', 'aria-label': 'Appearance' },
    h('div', { class: 'dialog' },
      h('button', { class: 'link close', on: { click: () => { S.showLook = false; render(); } } }, 'Done'),
      h('h1', {}, 'Appearance'),
      h('p', { class: 'warn' }, 'Only changes how you see the site. Saved to your account when you are signed in, and on this device.'),
      h('h2', {}, h('span', {}, 'Mode')), seg('theme', [['light', 'Light'], ['dark', 'Dark'], ['device', 'Follow device']]),
      h('h2', {}, h('span', {}, 'Color theme')),
      h('div', { class: 'themes' }, THEME_NAMES.map((name) => {
        const v = themeVars(name, false);
        return h('button', { type: 'button', class: 'themetile', 'aria-label': name, 'aria-pressed': String(prefs.scheme === name), on: { click: () => setPrefs({ scheme: name }) } },
          h('span', { class: 'dots' }, h('i', { style: 'background:' + v.accent }), h('i', { style: 'background:' + v.touch }), h('i', { style: 'background:' + v.extra })), name);
      })),
      h('h2', {}, h('span', {}, 'Font')),
      h('div', { class: 'seg' }, [['clean', 'Clean'], ['type', 'Typewriter'], ['cursive', 'Cursive'], ['serif', 'Serif']].map(([v, label]) =>
        h('button', { type: 'button', style: 'font-family:' + FONTS[v].replace(/"/g, "'"), 'aria-pressed': String(prefs.font === v), on: { click: () => setPrefs({ font: v }) } }, label))),
      h('h2', {}, h('span', {}, 'Text size')),
      h('div', { class: 'seg sizes' }, TEXT_SIZES.map(([v, label, px]) =>
        h('button', { type: 'button', style: 'font-size:' + px + 'px', 'aria-pressed': String(prefs.size === v), on: { click: () => setPrefs({ size: v }) } }, label))),
      h('h2', {}, h('span', {}, 'Layout')), seg('layout', [['app', 'App'], ['text', 'Plain text']]),
      prefs.layout === 'app' ? [h('h2', {}, h('span', {}, 'Paper (light mode)')), seg('paper', [['white', 'White'], ['cream', 'Cream']])] : '',
      isOwner() ? [h('h2', {}, h('span', {}, 'Highlighted items per section')),
        seg('hlMax', [1, 2, 3, 4, 5].map((k) => [k, String(k)])),
        h('p', { class: 'muted small' }, 'Highlighted items show bigger, with a ★, and get their own ★ Featured tab.')] : '',
      h('h2', {}, h('span', {}, 'Page build effect')),
      h('div', { class: 'seg' }, [[false, 'Off'], [true, 'On']].map(([v, label]) =>
        h('button', { type: 'button', 'aria-pressed': String(prefs.effect === v),
          on: { click: () => { if (v && !prefs.effect) { S.confirmFx = true; render(); } else if (!v) setPrefs({ effect: false }); } } }, label))),
      h('p', { class: 'muted small' }, 'Cursors build the page when it opens. It uses more data and battery, can feel confusing or slow, and may cause other display problems. Takes effect the next time you open the page.'),
      h('button', { class: 'secondary', on: { click: () => setPrefs({ ...DEFAULT_PREFS, shown: prefs.shown, cdOk: prefs.cdOk }) } }, 'Reset to Rose')));
}

function renameDialog() {
  if (!S.showRename || !S.list) return '';
  return h('div', { class: 'overlay', role: 'dialog', 'aria-label': 'Rename list' },
    h('div', { class: 'dialog' }, h('h1', {}, 'Rename list'),
      h('form', { on: { submit: (e) => { e.preventDefault(); renameList(e.target); } } },
        field('List name', 'title', { value: S.list.title, maxlength: 80, required: true }),
        h('button', { class: 'primary', type: 'submit' }, 'Save'),
        h('button', { class: 'secondary', type: 'button', on: { click: () => { S.showRename = false; render(); } } }, 'Cancel'))));
}
// Big warning before the owner removes someone's claim. The button stays off until the box is ticked.
function clearClaimDialog() {
  if (!S.clearClaim) return '';
  const it = S.clearClaim;
  const yes = h('button', { class: 'secondary danger', disabled: true, on: { click: () => removeClaim(it) } }, 'Remove the claim');
  const box = h('input', { type: 'checkbox', name: 'sure', on: { change: (e) => { yes.disabled = !e.target.checked; } } });
  return h('div', { class: 'overlay', role: 'alertdialog', 'aria-label': 'Remove a claim' },
    h('div', { class: 'dialog big' },
      h('h1', {}, 'Warning'),
      h('p', { class: 'bigtext' }, 'You are about to remove the claim on "' + it.name + '".'),
      h('ul', { class: 'bigtext' },
        h('li', {}, 'Nobody is told. The friend who ticked it will not know.'),
        h('li', {}, 'The item shows as free again. Someone else can pick it.'),
        h('li', {}, 'The first friend may still buy it. You may get the same gift twice.')),
      h('p', { class: 'bigtext' }, 'Only do this if you are sure the gift will not be bought.'),
      h('label', { class: 'check' }, box, ' I understand'),
      yes,
      h('button', { class: 'primary', on: { click: () => { S.clearClaim = null; render(); } } }, 'Keep it')));
}
function fxConfirm() {
  if (!S.confirmFx) return '';
  const close = () => { S.confirmFx = false; render(); };
  return h('div', { class: 'overlay', role: 'alertdialog', 'aria-label': 'Turn on page build effect' },
    h('div', { class: 'dialog' },
      h('h1', {}, 'Are you sure?'),
      h('ul', {}, h('li', {}, 'It uses more data and battery.'), h('li', {}, 'Parts of the page stay covered until a cursor builds them, which can feel confusing or slow.'),
        h('li', {}, 'It may cause other display problems. Turn it off if the page acts strange.')),
      h('button', { class: 'primary', on: { click: () => { S.confirmFx = false; setPrefs({ effect: true }); } } }, 'Yes, turn it on'),
      h('button', { class: 'secondary', on: { click: close } }, 'No, keep it off')));
}

// Sign-in popup for people who are not signed in (opened by the "Sign in" button or by tapping a tick).
const signInBtn = () => h('button', { class: 'pill', on: { click: () => { S.msg = ''; S.showAuth = true; render(); } } }, 'Sign in');
function authDialog() {
  if (!S.showAuth || S.user) return '';
  return h('div', { class: 'overlay', role: 'dialog', 'aria-label': 'Sign in' },
    h('div', { class: 'dialog' },
      h('button', { class: 'link close', 'aria-label': 'Close', on: { click: () => { S.showAuth = false; S.msg = ''; render(); } } }, 'Close'),
      h('h1', {}, 'Sign in'), ...authBlock(), msgBox()));
}

function warnBox() {
  if (!S.warn) return '';
  const { item, hits } = S.warn;
  return h('div', { class: 'overlay', role: 'alertdialog', 'aria-label': 'Same tag warning' },
    h('div', { class: 'dialog' },
      h('strong', {}, 'An item from the same category is already picked c:'),
      h('ul', {}, hits.map((x) => h('li', {}, x.name + (x.mine ? ' (you)' : '')))),
      h('button', { class: 'primary', on: { click: () => { S.warnOk = true; const it = item; S.warn = null; tickAction(it, true); } } }, 'Tick anyway'),
      h('button', { class: 'secondary', on: { click: () => { S.warn = null; render(); } } }, 'Go back')));
}

const hlInfo = (pri, id) => hlCount(itemsArr(), pri, id) + ' of ' + prefs.hlMax + ' highlights used in this section (limit set in Appearance).';
function editScreen() {
  const id = S.editId, it = id ? S.list.items[id] : null;
  const form = h('form', { on: { submit: (e) => { e.preventDefault(); saveItemForm(e.target, id); } } },
    field('Name', 'name', { required: true, maxlength: 120, value: it ? it.name : '' }),
    field('Price (' + (CURRENCIES[listCur()] || listCur() + ' ').trim() + ')', 'price', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: it && it.price ? it.price : '' }),
    field('Highest price (optional)', 'priceMax', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, value: it && it.priceMax ? it.priceMax : '' }),
    check('Price is about (~)', 'approx', it && it.approx),
    h('label', { class: 'field' }, 'Priority',
      h('select', { name: 'priority' }, PRIORITIES.map(([k, label]) => h('option', { value: k, selected: (it ? it.priority : 'want') === k }, label)))),
    field('Tags (comma, max 5)', 'tags', { value: it ? it.tags.join(', ') : '' }),
    textarea('Note', 'note', it ? it.note : '', 2),
    textarea('Links (one per line, must start with https://, max 3)', 'urls', it ? it.urls.join('\n') : '', 3),
    textarea('Picture links (one per line, must start with https://, max 8)', 'picUrls', it ? picLinksOf(it).join('\n') : '', 3),
    h('label', { class: 'field' }, 'Upload picture 1 (small)', h('input', { type: 'file', name: 'pic', accept: 'image/*' })),
    it && it.picV ? check('Remove uploaded picture 1', 'removePic', false) : '',
    h('label', { class: 'field' }, 'Upload picture 2 (small)', h('input', { type: 'file', name: 'pic2', accept: 'image/*' })),
    it && it.picV1 ? check('Remove uploaded picture 2', 'removePic2', false) : '',
    check('Can be bought many times', 'repeat', it && it.repeat === 'item'),
    check('Got it already', 'got', it && it.got),
    check('Highlight (show bigger, with a ★)', 'hl', it && it.hl),
    h('p', { class: 'warn hlinfo' }, hlInfo(it ? it.priority : 'want', id)),
    h('button', { class: 'primary', type: 'submit' }, 'Save'));
  form.priority.addEventListener('change', () => { form.querySelector('.hlinfo').textContent = hlInfo(form.priority.value, id); });
  return [topBar(backBtn()), h('h1', {}, it ? 'Edit item' : 'Add an item'), form,
    it ? h('button', { class: 'secondary danger', on: { click: () => { if (confirm('Delete this item?')) deleteItem(id); } } }, 'Delete item') : '', msgBox()];
}

// ---- import many items at once: paste text (Notes, chat), paste from Sheets, or pick a .csv / .txt file ----
function importScreen() {
  const I = S.imp, have = S.list.order.length, room = Math.max(0, IMPORT_MAX - have);
  const dup = new Set(itemsArr().map((i) => i.name.trim().toLowerCase()));
  const preview = () => {
    const seen = new Set(dup);                                                // same name twice in the paste: keep the first
    I.rows = parseImport(I.text).map((r) => { const k = r.name.toLowerCase(), d = seen.has(k); seen.add(k); return { ...r, use: !d, dup: d }; });
    let left = room; I.rows.forEach((r) => { if (r.use) { if (left > 0) left--; else { r.use = false; r.over = true; } } });
    S.msg = I.rows.length ? '' : 'Nothing found. Paste one item per line.'; S.error = !I.rows.length; render();
  };
  const ta = h('textarea', { name: 'text', rows: 8, placeholder: 'One item per line, for example:\nBlack backpack ฿2,500 https://shop.com/bag\nHeadphones around 3000\n\nOr paste cells from Google Sheets / Excel (columns: name, price, note, link, priority, tags).', on: { input: (e) => { I.text = e.target.value; } } }, I.text);
  const file = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', 'aria-label': 'Pick a file', on: { change: (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 500000) return say('That file is too big (max 500 KB).', true);
    f.text().then((t) => { I.text = t; preview(); }).catch(() => say('Could not read that file.', true));
  } } });
  const out = [topBar(backBtn('list')), h('h1', {}, 'Import items'),
    h('p', { class: 'muted' }, 'Move your list here in one go. Paste it or pick a file, check the preview, then add. Free space on this list: ' + room + ' items.'),
    h('label', { class: 'field' }, 'Paste your list', ta),
    h('label', { class: 'field' }, 'Or pick a file (.csv, .txt)', file),
    h('button', { class: 'primary', type: 'button', on: { click: preview } }, 'Preview'), msgBox()];
  if (I.rows && I.rows.length) {
    const n = I.rows.filter((r) => r.use).length;
    out.push(h('h2', {}, h('span', {}, 'Preview')), h('p', { class: 'warn' }, 'Untick what you do not want. Fix names and prices here. Items whose name is already on your list (or repeated here) are unticked.'));
    I.rows.forEach((r) => out.push(h('div', { class: 'improw' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: r.use, 'aria-label': 'Add ' + r.name, on: { change: (e) => { r.use = e.target.checked; const c = I.rows.filter((x) => x.use).length; const b = document.getElementById('impgo'); if (b) b.textContent = 'Add ' + c + ' items'; } } })),
      h('div', {},
        h('input', { class: 'impname', value: r.name, maxlength: 120, 'aria-label': 'Name', on: { input: (e) => { r.name = e.target.value.slice(0, 120); } } }),
        h('div', { class: 'impmeta' },
          h('input', { class: 'impprice', value: r.price || '', inputmode: 'numeric', placeholder: 'price', 'aria-label': 'Price', on: { input: (e) => { r.price = Number(String(e.target.value).replace(/[^\d]/g, '')) || 0; } } }),
          h('span', { class: 'muted small' }, [r.urls.length ? r.urls.length + ' link' + (r.urls.length > 1 ? 's' : '') : '', r.dup ? 'same name already added' : r.over ? 'list is full' : r.note ? r.note.slice(0, 40) : ''].filter(Boolean).join(' · ')))))));
    out.push(h('label', { class: 'field' }, 'Priority for all new items',
      h('select', { name: 'prio', on: { change: (e) => { I.prio = e.target.value; } } }, PRIORITIES.map(([k, l]) => h('option', { value: k, selected: (I.prio || 'want') === k }, l)))),
      h('button', { class: 'primary', id: 'impgo', type: 'button', disabled: I.busy, on: { click: runImport } }, 'Add ' + n + ' items'));
  }
  return out;
}
async function runImport() {
  const I = S.imp, rows = I.rows.filter((r) => r.use && r.name.trim());
  if (!rows.length) return say('Nothing ticked.', true);
  I.busy = true;
  try {
    const prio = I.prio || 'want';
    const items = rows.map((r) => ({ ...r, priority: r.priority && r.priority !== 'want' ? r.priority : prio }));
    const n = await D.importOld(S.listId, S.list, { items }, new URL('../', location.href).href, (a, b) => { S.msg = `Adding ${a}/${b}…`; S.error = false; render(); });
    I.busy = false; I.rows = null; I.text = ''; S.panel = 'list'; say(`Added ${n} items.`);
  } catch (e) { I.busy = false; say(e.code ? friendlyError(e) : 'Could not add the items.', true); }
}

function tagsScreen() {
  const arr = itemsArr(), tags = allTags(arr);
  const rep = new Set(S.list.repTags || []);
  const joints = (S.list.joints || []).map((j) => ({ name: j.name, tags: j.tags.slice() }));
  const chip = (label, name, on) => { const l = check(label, name, on); l.className = 'chip'; return l; };
  const repBoxes = tags.map((t) => chip(t.label, 'rep', rep.has(t.key)));
  repBoxes.forEach((lab, i) => { lab.firstChild.value = tags[i].key; });
  const repForm = h('form', { on: { submit: (e) => { e.preventDefault();
    const keys = [...e.target.querySelectorAll('input[name=rep]:checked')].map((x) => x.value);
    saveTags(keys, S.list.joints || []); } } },
    h('h3', {}, 'Tags you can buy again and again'), h('p', { class: 'muted' }, 'Items with these tags can be bought many times. They never warn.'),
    tags.length ? h('div', { class: 'chips' }, repBoxes) : h('p', { class: 'muted' }, 'No tags yet.'),
    h('button', { class: 'primary', type: 'submit' }, 'Save repeatable tags'));
  const jointRows = joints.map((j, n) => h('div', { class: 'row-sm' }, h('span', {}, h('b', {}, j.name), h('span', { class: 'muted' }, ' = ' + j.tags.join(' + '))),
    h('button', { class: 'link', on: { click: () => saveTags([...rep], joints.filter((_, i) => i !== n)) } }, 'Remove')));
  const jointForm = h('form', { on: { submit: (e) => { e.preventDefault();
    const name = e.target.jname.value.trim().slice(0, 30);
    const picked = [...e.target.querySelectorAll('input[name=jt]:checked')].map((x) => x.value);
    if (!name || picked.length < 2) return say('Give it a name and pick at least 2 tags.', true);
    if (joints.length >= 20) return say('You can make up to 20 combined tags.', true);
    saveTags([...rep], [...joints, { name, tags: picked }]); } } },
    h('h3', {}, 'Combined tags'),
    h('p', { class: 'muted' }, 'A combined tag is a hidden tag for items that have all of its tags. Friends never see it. It only decides which items count as the same kind.'),
    jointRows.length ? h('div', { class: 'jointlist' }, jointRows) : '',
    h('h4', {}, 'New combined tag'),
    field('Name', 'jname', { maxlength: 30, placeholder: 'e.g. big bag' }),
    h('p', { class: 'warn' }, 'Pick 2 or more tags'),
    h('div', { class: 'chips' }, tags.map((t) => { const lab = chip(t.label, 'jt', false); lab.firstChild.value = t.label; return lab; })),
    h('button', { class: 'primary', type: 'submit' }, 'Add combined tag'));
  return [topBar(backBtn()), h('h1', {}, 'Tags'),
    h('p', { class: 'muted' }, 'Tags warn your friends when two items are the same kind, so nobody buys both.'),
    repForm, h('hr'), jointForm, msgBox()];
}

function guestAccountScreen() {
  return [topBar(backBtn()), h('h1', {}, S.profile.name), h('p', { class: 'muted' }, 'You are a guest. No account, no password.'),
    h('h2', {}, h('span', {}, 'Leave')),
    h('p', { class: 'warn' }, 'Removes all your ticks, then signs you out. You cannot get back in to the same guest later.'),
    h('button', { class: 'secondary danger', on: { click: () => { if (confirm('Remove my ticks and leave?')) leaveGuest(); } } }, 'Remove my ticks and leave'), msgBox()];
}
function accountScreen() {
  if (isGuest()) return guestAccountScreen();
  const form = h('form', { on: { submit: (e) => { e.preventDefault(); if (confirm('Delete everything? This cannot be undone.')) deleteAccount(e.target); } } },
    h('h2', {}, h('span', {}, 'Delete my account')),
    h('p', { class: 'warn' }, 'Removes your ticks, your list, pictures and your name. Friends’ ticks on your list are left behind and no longer shown.'),
    field('Type your name to confirm', 'confirm', { autocapitalize: 'none', required: true }),
    isGoogle() ? '' : field('Password', 'pass', { type: 'password', required: true }),
    h('button', { class: 'secondary danger', type: 'submit' }, 'Delete my account'));
  const shownForm = h('form', { on: { submit: (e) => { e.preventDefault(); setPrefs({ shown: e.target.shown.value }); say('Saved.'); } } },
    h('h2', {}, h('span', {}, 'Name the owner sees')),
    field('Shown when you tick "Show my name" (empty = your username)', 'shown', { value: prefs.shown, maxlength: 20 }),
    h('p', { class: 'warn' }, 'This name is displayed to list owners on items where you turn on "Show my name". It is not unique and does not change your username.'),
    h('button', { class: 'primary', type: 'submit' }, 'Save shown name'));
  return [topBar(backBtn()), h('h1', {}, S.profile.name), h('p', { class: 'muted' }, isGoogle() ? 'Signed in with Google.' : 'Signed in with name + password.'), shownForm, form, msgBox()];
}

function render() {
  if (S.dragging) { S.renderLater = true; return; }
  const root = document.getElementById('app');
  let content;
  if (S.screen === 'welcome') content = welcome();
  else if (S.screen === 'error') content = [topBar(signOutBtn()), h('h1', {}, 'Could not load'), msgBox(), h('button', { class: 'primary', on: { click: () => route(S.user) } }, 'Try again')];
  else if (S.screen === 'pickname') content = pickNameScreen();
  else if (S.screen === 'home') content = S.panel === 'account' ? accountScreen() : homeNoList();
  else if (S.screen === 'list') {
    content = S.panel === 'edit' && isOwner() ? editScreen() : S.panel === 'tags' && isOwner() ? tagsScreen() : S.panel === 'import' && isOwner() ? importScreen()
      : S.panel === 'account' && S.profile ? accountScreen() : listScreen();
  } else content = [h('p', { class: 'loading' }, 'Loading…')];
  if (!(S.screen === 'list' && S.panel === 'list')) content = [h('div', { class: 'narrow' }, content)];   // forms stay narrow on wide screens
  content.push(sheetDialog(), cdDialog(), cdWarnDialog(), warnBox(), authDialog(), lookDialog(), fxConfirm(), renameDialog(), clearClaimDialog());
  if (prefs.effect && S.screen === 'list' && !fxStarted) { fxStarted = true; requestAnimationFrame(() => runEffect()); }
  const appList = S.screen === 'list' && S.panel === 'list' && prefs.layout === 'app';
  root.toggleAttribute('data-owner', isOwner());          // the owner can hold items to drag them (no image menu on long press)
  root.dataset.view = appList ? 'app' : S.screen === 'list' && S.panel === 'list' && isOwner() ? 'owner' : 'other';
  // The page is rebuilt on every change. Remember what must survive: the focused box (+ caret) and the popup's scroll.
  const act = document.activeElement, keep = act && act.dataset && act.dataset.keep;
  const caret = keep && typeof act.selectionStart === 'number' ? [act.selectionStart, act.selectionEnd] : null;
  const oldSheet = root.querySelector('.sheet'), sheetTop = oldSheet ? oldSheet.scrollTop : 0;
  root.replaceChildren(...content);
  if (keep) { const el = root.querySelector(`[data-keep="${keep}"]`); if (el) { el.focus({ preventScroll: true }); if (caret) try { el.setSelectionRange(...caret); } catch (e) { /* not a text box */ } } }
  const sheet = root.querySelector('.sheet');
  if (sheet) { if (oldSheet) sheet.scrollTop = sheetTop; else { sheet.classList.add('enter'); sheet.focus({ preventScroll: true }); } }
  document.documentElement.classList.toggle('lock', !!(sheet || root.querySelector('.overlay')));
  // Back on the list after a form (save, delete, Back): scroll to where you were, not the top.
  const onList = S.screen === 'list' && S.panel === 'list';
  if (onList && S.lastPanel && S.lastPanel !== 'list' && S.listY != null) {
    const y = S.listY; S.listY = null;
    root.querySelectorAll('.tile').forEach((t) => seenTiles.add(t.dataset.id));
    window.scrollTo(0, y);
    const a = S.listAnchor; S.listAnchor = null;                          // fine-tune: put that same item back at the same height
    const el = a && a.id && root.querySelector(`[data-id="${a.id}"]`);
    if (el) window.scrollBy(0, el.getBoundingClientRect().top - a.top);
  }
  S.lastPanel = onList ? 'list' : S.panel;
  // put each picture strip back on its remembered picture (tiles, and the popup when it first opens)
  root.querySelectorAll('.tstrip[data-i]').forEach((st) => { const i = +st.dataset.i; if (i) st.scrollLeft = i * st.clientWidth; });
  if (sheet && !oldSheet) { const st = sheet.querySelector('.strip[data-i]'); if (st && +st.dataset.i) st.scrollLeft = +st.dataset.i * st.clientWidth; }
  if (appList) revealTiles(root);
  if (S.fxNext && appList) { S.fxNext = false; requestAnimationFrame(() => celebrate()); }
  onScroll();
}
applyPrefs();
render();
