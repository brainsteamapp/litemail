/* global icon, hydrateIcons */
'use strict';

/* global api */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
// Shortcut labels: Ctrl on Windows/Linux, ⌘ on a Mac (the handlers accept both everywhere).
const IS_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);
const kb = (t) => (IS_MAC
  ? t.replace(/Ctrl \/ Shift\+click/g, '⌘ / ⇧-click').replace(/Ctrl\+click/g, '⌘-click').replace(/Shift\+click/g, '⇧-click').replace(/hold Ctrl/g, 'hold ⌥')
    .replace(/Ctrl\+Shift\+/g, '⇧⌘').replace(/Ctrl\+/g, '⌘').replace(/Shift\+/g, '⇧')
  : t);

const S = {
  accounts: [],
  settings: {},
  presets: {},
  counts: { snoozed: 0, scheduled: 0 },
  view: 'inbox',
  accountFilter: null,
  search: '',
  messages: [],
  errors: [],
  loading: false,
  selectedId: null,
  visibleIds: [],
  expanded: { notifications: false, newsletters: false },
  current: null, // {msg, body}
  inboxUnread: 0,
  remoteOnce: new Set(),
  secretsStatus: {},
  summaries: new Map(), // message id -> summary text
  folder: null, // {accountId, path} when viewing one of the account's own folders
  folders: {}, // accountId -> [{path, name, delimiter, specialUse, noselect, role}] (null if it failed to load)
  dragIds: null,
  selection: new Set(), // ids picked for a bulk action (empty = normal one-message mode)
  selAnchor: null, // where a Shift+click range starts
};

const VIEWS = {
  inbox: { title: 'Inbox', icon: 'inbox' },
  pinned: { title: 'Pinned', icon: 'pin' },
  snoozed: { title: 'Snoozed', icon: 'clock' },
  scheduled: { title: 'Send Later', icon: 'sendLater' },
  sent: { title: 'Sent', icon: 'send' },
  drafts: { title: 'Drafts', icon: 'file' },
  archive: { title: 'Archive', icon: 'archive' },
  trash: { title: 'Trash', icon: 'trash' },
  junk: { title: 'Spam', icon: 'spam' },
};

/* ---------- helpers ---------- */
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const PALETTE = ['#3478f6', '#e5484d', '#30a46c', '#f76b15', '#8e4ec6', '#0091ff', '#d6409f', '#12a594', '#ad7f58', '#5b5bd6'];
function colorFor(str) {
  let h = 0;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}
function initials(from) {
  const n = (from?.name || from?.address || '?').replace(/["']/g, '').trim();
  const parts = n.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
}
const senderName = (f) => f?.name || f?.address || 'Unknown';
const accountOf = (id) => S.accounts.find((a) => a.id === id);

/* ---------- folders ---------- */
const ROLE_LABEL = { inbox: 'Inbox', sent: 'Sent', drafts: 'Drafts', archive: 'Archive', trash: 'Trash', junk: 'Spam' };
const ROLE_ICON = { inbox: 'inbox', sent: 'send', drafts: 'file', archive: 'archive', trash: 'trash', junk: 'spam' };
const folderInfo = (accountId, path) => (S.folders[accountId] || []).find((f) => f.path === path);
const folderLabel = (accountId, path) => {
  const f = folderInfo(accountId, path);
  return f ? ROLE_LABEL[f.role] || f.name : path;
};
let foldersLoading = null;
function loadFolders(refresh = false) {
  if (!S.accounts.length) return Promise.resolve();
  foldersLoading ||= api
    .folders({ refresh })
    .then((res) => { S.folders = res || {}; })
    .catch(() => {})
    .finally(() => { foldersLoading = null; renderNav(); });
  return foldersLoading;
}
// The account's own folders (no Inbox/Sent/Trash/...), in tree order with a nesting depth.
function userFolders(accountId) {
  const list = (S.folders[accountId] || []).filter((f) => !f.role && !f.specialUse && !f.noselect);
  const set = new Set(list.map((f) => f.path));
  return list
    .map((f) => {
      const parts = f.path.split(f.delimiter || '/');
      let depth = 0;
      for (let i = 1; i < parts.length; i++) if (set.has(parts.slice(0, i).join(f.delimiter || '/'))) depth++;
      return { ...f, parts: parts.map((x) => x.toLowerCase()), depth };
    })
    .sort((a, b) => {
      for (let i = 0; i < Math.min(a.parts.length, b.parts.length); i++) {
        if (a.parts[i] !== b.parts[i]) return a.parts[i].localeCompare(b.parts[i]);
      }
      return a.parts.length - b.parts.length;
    });
}
// Folders offered as a destination: Inbox and Archive, the account's own folders, then Spam and Trash.
function destinationFolders(accountId) {
  const all = S.folders[accountId] || [];
  const byRole = (r) => all.find((f) => f.role === r && !f.noselect);
  const pick = (r) => { const f = byRole(r); return f ? [{ ...f, label: ROLE_LABEL[r], icon: ROLE_ICON[r], depth: 0 }] : []; };
  return [
    ...pick('inbox'), ...pick('archive'),
    ...userFolders(accountId).map((f) => ({ ...f, label: f.name, icon: 'folder' })),
    ...pick('junk'), ...pick('trash'),
  ];
}

function fmtDate(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  if (now - d < 6 * 864e5 && d < now) return d.toLocaleDateString([], { weekday: 'short' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}
const fmtFull = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
function fmtWhen(ts) {
  const d = new Date(ts);
  const now = new Date();
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `Today ${t}`;
  const tm = new Date(now);
  tm.setDate(now.getDate() + 1);
  if (d.toDateString() === tm.toDateString()) return `Tomorrow ${t}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${t}`;
}
function fmtSize(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(0)} KB`;
  return `${(b / 1048576).toFixed(1)} MB`;
}
const fmtAddrs = (list) => (list || []).map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ');

/* ---------- Claude helpers ---------- */
const aiHandlers = new Map();
let aiSeq = 0;
// Streams a Claude request; onText receives each chunk. Returns {promise, cancel}.
function aiStream(kind, payload, onText) {
  const reqId = `r${++aiSeq}`;
  aiHandlers.set(reqId, onText);
  const promise = api.aiRun({ reqId, kind, payload }).finally(() => aiHandlers.delete(reqId));
  return { promise, cancel: () => { aiHandlers.delete(reqId); api.aiCancel(reqId); } };
}
const aiOn = () => S.settings.aiEnabled !== false;
function emailForAI() {
  const { msg: m, body } = S.current;
  return { from: m.from, to: m.to, date: m.date, subject: m.subject, text: body?.text || (body?.html ? htmlToText(body.html) : m.snippet || '') };
}
const meFor = (accountId) => { const a = accountOf(accountId); return a ? (a.name ? `${a.name} <${a.email}>` : a.email) : 'me'; };
const textToHtml = (t) => t.trim().split(/\n{2,}/).map((p) => `<div>${esc(p).replace(/\n/g, '<br>')}</div>`).join('<div><br></div>');

/* ---------- toasts, modals, popovers ---------- */
function toast(text, { error = false, action, onAction, timeout = 4000 } = {}) {
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button>${esc(action)}</button>` : ''}`;
  $('#toasts').appendChild(el);
  let done = false;
  const close = () => { if (!done) { done = true; el.remove(); } };
  if (action) el.querySelector('button').onclick = () => { close(); onAction && onAction(); };
  setTimeout(close, timeout);
  return close;
}

function openModal(html, { onClose, cls = '' } = {}) {
  closePopover();
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${cls}">${html}</div>`;
  $('#modalRoot').appendChild(ov);
  hydrateIcons(ov);
  const close = () => { ov.remove(); $$('.ac-pop').forEach((x) => x.remove()); onClose && onClose(); };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  $$('[data-close]', ov).forEach((b) => (b.onclick = close));
  ov._close = close;
  return { el: ov.firstElementChild, close };
}
const topModal = () => $('#modalRoot').lastElementChild;

function closePopover() { $('#popoverRoot').innerHTML = ''; }
function openPopover(anchor, html) {
  closePopover();
  const p = document.createElement('div');
  p.className = 'popover';
  p.innerHTML = html;
  $('#popoverRoot').appendChild(p);
  hydrateIcons(p);
  const r = anchor.getBoundingClientRect();
  const pw = p.offsetWidth, ph = p.offsetHeight;
  let left = Math.min(r.left, innerWidth - pw - 10);
  let top = r.bottom + 6;
  if (top + ph > innerHeight - 10) top = Math.max(10, r.top - ph - 6);
  p.style.left = Math.max(10, left) + 'px';
  p.style.top = top + 'px';
  // A field marked data-autofocus gets focus right away, so typing straight after the shortcut lands in it.
  const auto = p.querySelector('[data-autofocus]');
  if (auto) auto.focus();
  else setTimeout(() => p.querySelector('.opt')?.focus(), 0);
  return p;
}
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.popover') && !e.target.closest('[data-popover-anchor]')) closePopover();
});

/* ---------- time presets (snooze / send later) ---------- */
function at(daysAhead, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}
function timePresets(kind) {
  const now = new Date();
  const out = [];
  if (kind === 'send') out.push({ label: 'In 1 hour', ts: Date.now() + 3600e3 });
  else out.push({ label: 'Later today', ts: Date.now() + 3 * 3600e3 });
  if (now.getHours() < 17) out.push({ label: 'This evening', ts: at(0, 18) });
  out.push({ label: 'Tomorrow morning', ts: at(1, 8) });
  const dow = now.getDay();
  if (dow >= 1 && dow <= 4 && kind === 'snooze') out.push({ label: 'This weekend', ts: at(6 - dow, 9) });
  out.push({ label: 'Next week', ts: at(((8 - dow) % 7) || 7, 8) });
  if (kind === 'snooze') out.push({ label: 'In a month', ts: at(30, 8) });
  return out;
}
function pickTime(anchor, kind, onPick) {
  const title = kind === 'snooze' ? 'Snooze until…' : 'Send later…';
  const presets = timePresets(kind);
  const defVal = new Date(at(1, 9) - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  const p = openPopover(
    anchor,
    `<div class="ptitle">${title}</div>
     ${presets.map((o, i) => `<button class="opt" data-i="${i}">${esc(o.label)}<span class="when">${esc(fmtWhen(o.ts))}</span></button>`).join('')}
     <div class="custom"><input type="datetime-local" value="${defVal}"><button class="primary">Set</button></div>`
  );
  $$('.opt', p).forEach((b) => (b.onclick = () => { closePopover(); onPick(presets[b.dataset.i].ts); }));
  $('.custom .primary', p).onclick = () => {
    const v = $('.custom input', p).value;
    const ts = new Date(v).getTime();
    if (!v || ts <= Date.now()) return toast('Pick a time in the future', { error: true });
    closePopover();
    onPick(ts);
  };
}

/* ---------- navigation ---------- */
function renderNav() {
  const items = ['inbox', 'pinned', 'snoozed', 'scheduled', 'sent', 'drafts', 'archive', 'trash', 'junk'];
  const count = (v) => (v === 'inbox' ? S.inboxUnread : v === 'snoozed' ? S.counts.snoozed : v === 'scheduled' ? S.counts.scheduled : 0);
  $('#nav').innerHTML = items
    .map((v) => {
      const c = count(v);
      const active = S.view === v && !S.search ? ' active' : '';
      return `<button class="nav-item${active}" data-view="${v}">${icon(VIEWS[v].icon)}<span>${VIEWS[v].title}</span>${c ? `<span class="count">${c}</span>` : ''}</button>`;
    })
    .join('');
  $$('#nav .nav-item').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $$('#nav .nav-item').forEach((b) => {
    const role = b.dataset.view === 'junk' ? 'junk' : b.dataset.view;
    if (['inbox', 'archive', 'trash', 'junk'].includes(role)) makeDropTarget(b, (ids, copy) => dropOnRole(ids, role, copy));
  });

  const accs = S.accounts;
  $('#accountNav').innerHTML =
    (accs.length > 1
      ? `<button class="nav-item${!S.accountFilter ? ' active' : ''}" data-acc="">${icon('layers')}<span>All accounts</span></button>`
      : '') +
    accs
      .map(
        (a) =>
          `<button class="nav-item${S.accountFilter === a.id ? ' active' : ''}" data-acc="${esc(a.id)}" title="${esc(a.email)}"><span class="acc-dot" style="background:${esc(a.color)}"></span><span class="acc-email">${esc(a.email)}</span></button>`
      )
      .join('') +
    `<button class="nav-item" id="addAccNav">${icon('plus')}<span>Add account</span></button>`;
  $$('#accountNav [data-acc]').forEach(
    (b) => (b.onclick = () => {
      S.accountFilter = b.dataset.acc || null;
      if (accs.length === 1) S.accountFilter = null;
      setView(S.view === 'folder' ? 'inbox' : S.view);
    })
  );
  $('#addAccNav').onclick = () => addAccountModal();
  $$('#accountNav [data-acc]').forEach((b) => {
    const accId = b.dataset.acc;
    if (!accId) return;
    makeDropTarget(b, (ids, copy) => {
      const inbox = (S.folders[accId] || []).find((f) => f.role === 'inbox')?.path || 'INBOX';
      transferTo(ids, accId, inbox, copy);
    });
  });
  renderFolderNav();
}

function renderFolderNav() {
  const el = $('#folderNav');
  const accs = S.accountFilter ? S.accounts.filter((a) => a.id === S.accountFilter) : S.accounts;
  const groups = accs.map((a) => ({ a, list: userFolders(a.id) })).filter((g) => g.list.length);
  const multi = S.accounts.length > 1;
  el.innerHTML =
    `<div class="side-section-title folder-title"><span>Folders</span><button class="icon-btn mini" id="newFolderBtn" data-popover-anchor title="New folder">${icon('plus', 15)}</button></div>` +
    (groups.length
      ? groups
          .map(
            ({ a, list }) =>
              (multi ? `<div class="folder-acc"><span class="acc-dot" style="background:${esc(a.color)}"></span>${esc(a.email)}</div>` : '') +
              list
                .map((f) => {
                  const active = S.view === 'folder' && S.folder?.accountId === a.id && S.folder.path === f.path && !S.search;
                  return `<button class="nav-item folder-item${active ? ' active' : ''}" data-facc="${esc(a.id)}" data-fpath="${esc(f.path)}" title="${esc(f.path)}" style="padding-left:${10 + f.depth * 14}px">${icon('folder')}<span class="acc-email">${esc(f.name)}</span></button>`;
                })
                .join('')
          )
          .join('')
      : `<div class="folder-empty">${Object.keys(S.folders).length ? 'No folders yet' : 'Loading…'}</div>`);
  $$('.folder-item', el).forEach((b) => {
    const accountId = b.dataset.facc, path = b.dataset.fpath;
    b.onclick = () => setView('folder', { accountId, path });
    makeDropTarget(b, (ids, copy) => transferTo(ids, accountId, path, copy));
  });
  $('#newFolderBtn').onclick = (e) => newFolderFlow(e.currentTarget);
}

function newFolderFlow(anchor, { accountId, onCreated } = {}) {
  const accs = accountId ? [accountOf(accountId)] : S.accounts.filter((a) => !S.accountFilter || a.id === S.accountFilter);
  if (!accs.length || !accs[0]) return;
  const parentOpts = (id) =>
    `<option value="">Top level</option>` + userFolders(id).map((f) => `<option value="${esc(f.path)}">${'\u00a0\u00a0'.repeat(f.depth)}${esc(f.name)}</option>`).join('');
  const p = openPopover(
    anchor,
    `<div class="ptitle">New folder</div>
     <div class="fp-form">
       <input class="fp-name" placeholder="Folder name" maxlength="200" data-autofocus>
       ${accs.length > 1 ? `<label>Account<select class="fp-acc">${accs.map((a) => `<option value="${esc(a.id)}">${esc(a.email)}</option>`).join('')}</select></label>` : ''}
       <label>Inside<select class="fp-parent">${parentOpts(accs[0].id)}</select></label>
       <button class="primary">Create</button>
     </div>`
  );
  const accSel = $('.fp-acc', p);
  const curAcc = () => (accSel ? accSel.value : accs[0].id);
  if (accSel) accSel.onchange = () => ($('.fp-parent', p).innerHTML = parentOpts(curAcc()));
  const input = $('.fp-name', p);
  const create = async () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    const btn = $('.primary', p);
    btn.disabled = true;
    try {
      const id = curAcc();
      const path = await api.createFolder({ accountId: id, name, parent: $('.fp-parent', p).value || undefined });
      closePopover();
      await loadFolders();
      toast(`Created folder “${name}”`);
      onCreated && onCreated(id, path);
    } catch (e) {
      btn.disabled = false;
      toast(e.message, { error: true });
    }
  };
  $('.primary', p).onclick = create;
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } };
}

/* ---------- drag and drop ---------- */
function makeDropTarget(el, onDrop) {
  el.addEventListener('dragover', (e) => {
    if (!S.dragIds) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
    el.classList.add('drop-hover');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-hover'));
  el.addEventListener('drop', (e) => {
    el.classList.remove('drop-hover');
    if (!S.dragIds) return;
    e.preventDefault();
    const ids = S.dragIds;
    S.dragIds = null;
    onDrop(ids, e.ctrlKey || e.metaKey || e.altKey);
  });
}

function dropOnRole(ids, role, copy) {
  const msgs = ids.map(findMsg).filter(Boolean);
  if (!msgs.length) return;
  const accountId = msgs[0].accountId;
  const dest = (S.folders[accountId] || []).find((f) => f.role === role)?.path;
  if (copy || (dest && msgs.every((m) => m.accountId === accountId))) {
    if (!dest) return toast(`This account has no ${ROLE_LABEL[role]} folder`, { error: true });
    return transferTo(ids, accountId, dest, copy);
  }
  // Folders not loaded (or several accounts): fall back to the plain actions.
  return doAction(ids, role === 'junk' ? 'spam' : role);
}


const viewTitle = () => (S.view === 'folder' ? folderLabel(S.folder.accountId, S.folder.path) : VIEWS[S.view].title);

function setView(view, folder = null) {
  if (view === 'folder' && !folder) view = 'inbox';
  S.view = view;
  S.folder = view === 'folder' ? folder : null;
  S.selection.clear();
  S.selAnchor = null;
  if (S.accounts.some((a) => !(a.id in S.folders))) loadFolders();
  S.search = '';
  $('#searchInput').value = '';
  S.selectedId = null;
  S.messages = [];
  S.expanded = { notifications: false, newsletters: false };
  showReaderEmpty();
  renderNav();
  load();
}

/* ---------- loading ---------- */
let loadSeq = 0;
async function load({ quiet = false } = {}) {
  if (!S.accounts.length) return;
  const seq = ++loadSeq;
  S.loading = true;
  $('#refreshBtn').classList.add('spinning');
  if (!quiet && !S.messages.length) renderListSkeleton();
  try {
    const view = S.search ? (S.view === 'snoozed' || S.view === 'scheduled' || S.view === 'pinned' ? 'inbox' : S.view) : S.view;
    const res =
      view === 'folder'
        ? await api.list({ view, accountId: S.folder.accountId, folder: S.folder.path, search: S.search || undefined })
        : await api.list({ view, accountId: S.accountFilter, search: S.search || undefined });
    if (seq !== loadSeq) return;
    S.messages = res.messages;
    S.errors = res.errors;
    if (S.selection.size) {
      const have = new Set(res.messages.map((m) => m.id));
      [...S.selection].forEach((id) => { if (!have.has(id)) S.selection.delete(id); });
      if (!S.selection.size) showReaderEmpty();
    }
    if (view === 'inbox' && !S.search) S.inboxUnread = res.messages.filter((m) => !m.seen).length;
  } catch (e) {
    if (seq !== loadSeq) return;
    S.errors = [{ error: e.message }];
  } finally {
    if (seq === loadSeq) {
      S.loading = false;
      $('#refreshBtn').classList.remove('spinning');
    }
  }
  if (seq !== loadSeq) return;
  renderList();
  renderNav();
}

async function refreshCounts() {
  const init = await api.init();
  S.counts = init.counts;
  renderNav();
}

/* ---------- message list ---------- */
function renderListSkeleton() {
  $('#list').innerHTML = Array.from({ length: 8 }, () => '<div class="skeleton"></div>').join('');
}

function msgHTML(m) {
  const acc = accountOf(m.accountId);
  const showAcc = S.accounts.length > 1 && acc;
  const unread = !m.seen;
  const isSent = S.view === 'sent' || S.view === 'drafts';
  const who = isSent ? 'To: ' + ((m.to || []).map((t) => t.name || t.address).join(', ') || '—') : senderName(m.from);
  const avatarSeed = isSent ? m.to?.[0] : m.from;
  const extra = m.snoozedUntil
    ? `<div class="snooze-tag">${icon('clock')}Until ${esc(fmtWhen(m.snoozedUntil))}</div>`
    : m.sendAt
    ? `<div class="snooze-tag">${icon('sendLater')}Sends ${esc(fmtWhen(m.sendAt))}</div>`
    : '';
  const actions = m.scheduledId
    ? ''
    : `<div class="hover-actions">
        <button data-act="archive" title="Archive (E)">${icon('archive')}</button>
        <button data-act="trash" title="Delete (D)">${icon('trash')}</button>
        <button data-act="moveTo" data-popover-anchor title="Move to folder (V)">${icon('folderInput')}</button>
        <button data-act="snooze" data-popover-anchor title="Snooze (H)">${icon('clock')}</button>
        <button data-act="pin" title="Pin (P)">${icon('pin')}</button>
        <button data-act="toggleRead" title="Mark read/unread (U)">${icon(unread ? 'mailOpen' : 'mail')}</button>
      </div>`;
  const checked = S.selection.has(m.id);
  const cls = `${unread ? ' unread' : ''}${checked ? ' checked' : ''}${S.selectedId === m.id ? (S.selection.size ? ' cursor' : ' selected') : ''}`;
  return `<div class="msg${cls}" data-id="${esc(m.id)}"${m.scheduledId ? '' : ' draggable="true"'}>
    ${unread ? '<span class="unread-dot"></span>' : ''}
    <div class="avatar" style="background:${colorFor(avatarSeed?.address || avatarSeed?.name || '?')}">${esc(initials(avatarSeed))}${
      showAcc ? `<span class="acc-badge" style="background:${esc(acc.color)}" title="${esc(acc.email)}"></span>` : ''
    }${m.scheduledId ? '' : `<span class="check" title="Select (X)">${icon('check', 18)}</span>`}</div>
    <div class="msg-main">
      <div class="msg-top"><span class="msg-from">${esc(who)}</span>
        <span class="msg-flags">${m.flagged ? `<span class="pinned">${icon('pin')}</span>` : ''}${m.attachments ? icon('paperclip') : ''}${m.answered ? icon('reply') : ''}</span>
        <span class="msg-date">${esc(fmtDate(m.date))}</span></div>
      <div class="msg-subject">${esc(m.subject)}</div>
      <div class="msg-snippet">${esc(m.snippet)}</div>
      ${extra}
    </div>
    ${actions}
  </div>`;
}

function sectionHead(iconName, title, list, extra = '') {
  const unread = list.filter((m) => !m.seen).length;
  return `<div class="section-head">${icon(iconName)}<span>${title}</span>${unread ? `<span class="unread-pill">${unread}</span>` : ''}${extra}</div>`;
}

function renderList() {
  const list = $('#list');
  const title = S.search ? `Search: “${S.search}”` : viewTitle();
  const acc = (S.view === 'folder' && S.accounts.length > 1 && accountOf(S.folder.accountId)) || (S.accountFilter && accountOf(S.accountFilter));
  $('#viewTitle').textContent = acc ? `${title} · ${acc.email.split('@')[0]}` : title;

  const eb = $('#errorBar');
  if (S.errors.length) {
    eb.classList.remove('hidden');
    eb.textContent = S.errors.map((e) => `${accountOf(e.accountId)?.email || 'Error'}: ${e.error}`).join(' • ');
  } else eb.classList.add('hidden');

  const msgs = S.messages;
  S.visibleIds = [];
  if (!msgs.length) {
    const emptyMsg = {
      inbox: ['🎉', 'Inbox zero. Nicely done.'],
      pinned: ['📌', 'Pin important emails to find them here.'],
      snoozed: ['⏰', 'Nothing snoozed. Press H on a message to snooze it.'],
      scheduled: ['🕑', 'No emails scheduled. Use “Send later” in the composer.'],
    }[S.view] || ['📭', 'No messages here.'];
    list.innerHTML = S.loading ? '' : `<div class="list-empty"><div class="big">${S.search ? '🔍' : emptyMsg[0]}</div>${S.search ? 'No results.' : emptyMsg[1]}</div>`;
    return;
  }

  let html = '';
  const smart = S.view === 'inbox' && !S.search && S.settings.smartInbox !== false;
  if (smart) {
    const pinned = msgs.filter((m) => m.flagged);
    const rest = msgs.filter((m) => !m.flagged);
    const people = rest.filter((m) => m.category === 'people');
    const notif = rest.filter((m) => m.category === 'notifications');
    const news = rest.filter((m) => m.category === 'newsletters');
    const add = (arr) => { arr.forEach((m) => S.visibleIds.push(m.id)); return arr.map(msgHTML).join(''); };

    if (pinned.length) html += sectionHead('pin', 'Pins', pinned) + add(pinned);
    if (people.length) html += sectionHead('users', 'People', people) + add(people);
    for (const [key, ic, label, arr] of [
      ['notifications', 'bell', 'Notifications', notif],
      ['newsletters', 'newspaper', 'Newsletters', news],
    ]) {
      if (!arr.length) continue;
      const open = S.expanded[key];
      const shown = open ? arr : arr.slice(0, 3);
      const unreadIds = arr.filter((m) => !m.seen).map((m) => m.id);
      html += sectionHead(ic, label, arr, unreadIds.length ? `<button class="more" data-markread="${key}">Mark all read</button>` : '');
      html += `<div class="group-card">${add(shown)}${
        arr.length > 3 ? `<button class="group-footer" data-expand="${key}">${open ? 'Show less' : `Show all ${arr.length}`}</button>` : ''
      }</div>`;
    }
  } else {
    S.visibleIds = msgs.map((m) => m.id);
    html = msgs.map(msgHTML).join('');
  }
  list.innerHTML = html;

  $$('.msg', list).forEach((el) => {
    el.onclick = (e) => {
      const btn = e.target.closest('[data-act]');
      const id = el.dataset.id;
      if (btn) {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'snooze') return snoozeFlow([id], btn);
        if (act === 'moveTo') return pickFolder(btn, [id], false);
        if (act === 'pin') return togglePin(id);
        if (act === 'toggleRead') return toggleRead(id);
        return doAction([id], act);
      }
      if (findMsg(id)?.scheduledId && S.selection.size) { clearSelection({ quiet: true }); renderList(); return select(id); }
      if (e.target.closest('.avatar')) { e.stopPropagation(); return e.shiftKey ? selectRange(id) : toggleSelect(id, { withOpen: false }); }
      if (e.shiftKey) return selectRange(id);
      if (e.ctrlKey || e.metaKey) return toggleSelect(id, { withOpen: true });
      if (S.selection.size) { clearSelection({ quiet: true }); S.selectedId = id; renderList(); }
      select(id);
    };
    if (el.draggable) {
      el.addEventListener('dragstart', (e) => {
        S.dragIds = S.selection.has(el.dataset.id) ? [...S.selection] : [el.dataset.id];
        e.dataTransfer.effectAllowed = 'copyMove';
        e.dataTransfer.setData('text/plain', findMsg(el.dataset.id)?.subject || '');
        if (S.dragIds.length > 1) {
          const ghost = document.createElement('div');
          ghost.className = 'drag-ghost';
          ghost.textContent = `${S.dragIds.length} messages`;
          document.body.appendChild(ghost);
          e.dataTransfer.setDragImage(ghost, 20, 16);
          setTimeout(() => ghost.remove(), 0);
          $$('#list .msg.checked').forEach((x) => x.classList.add('dragging'));
        }
        el.classList.add('dragging');
        document.body.classList.add('dragging-mail');
      });
      el.addEventListener('dragend', () => {
        $$('#list .msg.dragging').forEach((x) => x.classList.remove('dragging'));
        document.body.classList.remove('dragging-mail');
        $$('.drop-hover').forEach((x) => x.classList.remove('drop-hover'));
        setTimeout(() => (S.dragIds = null), 0);
      });
    }
  });
  $$('[data-expand]', list).forEach((b) => (b.onclick = () => { S.expanded[b.dataset.expand] = !S.expanded[b.dataset.expand]; renderList(); }));
  $$('[data-markread]', list).forEach(
    (b) => (b.onclick = () => {
      const ids = S.messages.filter((m) => !m.flagged && m.category === b.dataset.markread && !m.seen).map((m) => m.id);
      markRead(ids, true);
    })
  );
  if (S.selection.size) renderBulk();
}

const findMsg = (id) => S.messages.find((m) => m.id === id) || (S.current?.msg.id === id ? S.current.msg : null);

/* ---------- actions ---------- */
function removeFromList(ids) {
  const set = new Set(ids);
  if (S.selection.size) {
    // After a bulk action, go back to the list rather than opening the next message.
    S.messages = S.messages.filter((m) => !set.has(m.id));
    ids.forEach((id) => S.selection.delete(id));
    if (set.has(S.selectedId)) S.selectedId = null;
    if (!S.selection.size) showReaderEmpty();
    renderList();
    return;
  }
  const idx = S.visibleIds.findIndex((id) => set.has(id));
  S.messages = S.messages.filter((m) => !set.has(m.id));
  const removedSelected = set.has(S.selectedId);
  renderList();
  if (removedSelected) {
    const next = S.visibleIds[Math.min(idx, S.visibleIds.length - 1)];
    if (next) select(next);
    else { S.selectedId = null; showReaderEmpty(); }
  }
}

const ACTION_LABEL = { archive: 'Archived', trash: 'Deleted', spam: 'Moved to Spam', inbox: 'Moved to Inbox' };
async function doAction(ids, act) {
  if (!ids.length) return;
  const removing = ['archive', 'trash', 'spam', 'inbox'].includes(act) && !(act === 'inbox' && S.view === 'inbox');
  const snapshot = S.messages;
  if (removing) removeFromList(ids);
  try {
    await api.action({ ids, action: act });
    if (removing) {
      toast(`${ACTION_LABEL[act]}${ids.length > 1 ? ` ${ids.length} messages` : ''}`);
      if (S.view === 'snoozed') refreshCounts();
    }
    if (act === 'archive' || act === 'trash') refreshCounts().catch(() => {});
  } catch (e) {
    toast(e.message, { error: true });
    S.messages = snapshot;
    renderList();
  }
  updateInboxUnread();
}

function updateInboxUnread() {
  if (S.view === 'inbox' && !S.search) S.inboxUnread = S.messages.filter((m) => !m.seen).length;
  renderNav();
}

async function markRead(ids, read) {
  ids.forEach((id) => { const m = findMsg(id); if (m) m.seen = read; });
  renderList();
  updateInboxUnread();
  try {
    await api.action({ ids, action: read ? 'read' : 'unread' });
  } catch (e) {
    toast(e.message, { error: true });
  }
}
const toggleRead = (id) => { const m = findMsg(id); if (m) markRead([id], !m.seen); };

async function togglePin(id) {
  const m = findMsg(id);
  if (!m || m.scheduledId) return;
  m.flagged = !m.flagged;
  renderList();
  if (S.current?.msg.id === id) renderReaderToolbar();
  try {
    await api.action({ ids: [id], action: m.flagged ? 'pin' : 'unpin' });
    if (S.view === 'pinned' && !m.flagged) removeFromList([id]);
  } catch (e) {
    m.flagged = !m.flagged;
    renderList();
    toast(e.message, { error: true });
  }
}

/* ---------- Smart Inbox: choose a sender's section ---------- */
const SECTIONS = [
  ['people', 'users', 'People'],
  ['notifications', 'bell', 'Notifications'],
  ['newsletters', 'newspaper', 'Newsletters'],
];
const sectionLabel = (c) => SECTIONS.find((s) => s[0] === c)?.[2] || c;

function sortSenderFlow(ids, anchor) {
  const msgs = ids.map(findMsg).filter((m) => m && !m.scheduledId && m.from?.address);
  if (!msgs.length) return;
  const senders = [...new Map(msgs.map((m) => [m.from.address.toLowerCase(), m.from])).values()];
  const cats = new Set(msgs.map((m) => m.category));
  const current = cats.size === 1 ? [...cats][0] : null;
  const fixed = msgs.some((m) => m.categoryFixed);
  const who = senders.length === 1 ? esc(senderName(senders[0])) : `these ${senders.length} senders`;
  const p = openPopover(
    anchor,
    `<div class="ptitle">Show mail from ${who} in…</div>
     ${SECTIONS.map(([c, ic, label], i) => `<button class="opt" data-c="${c}"${i === 0 ? ' data-autofocus' : ''}>${icon(ic)}${label}${current === c ? `<span class="when">${icon('check')}</span>` : ''}</button>`).join('')}
     ${fixed ? `<button class="opt" data-c="">${icon('refresh')}Sort automatically</button>` : ''}`
  );
  $$('.opt', p).forEach((b) => (b.onclick = () => { closePopover(); setSenderSection(senders, b.dataset.c || null); }));
}

async function setSenderSection(senders, category) {
  const addrs = senders.map((s) => s.address.toLowerCase());
  const set = new Set(addrs);
  const before = await api.setSenderCategory({ addresses: addrs, category });
  const apply = () => load({ quiet: true });
  // Update what's on screen right away; the next refresh confirms it.
  for (const m of S.messages) {
    if (!set.has((m.from?.address || '').toLowerCase())) continue;
    if (category) { if (!m.categoryFixed) m.autoCategory = m.category; m.category = category; m.categoryFixed = true; }
    else if (m.categoryFixed) { m.category = m.autoCategory || m.category; m.categoryFixed = false; }
  }
  if (S.selection.size) clearSelection({ quiet: true });
  renderList();
  if (S.current) renderReaderToolbar();
  const who = senders.length === 1 ? senderName(senders[0]) : `${senders.length} senders`;
  toast(category ? `Mail from ${who} will show in ${sectionLabel(category)}` : `Mail from ${who} is sorted automatically again`, {
    action: 'Undo',
    onAction: async () => { await api.restoreSenderCategories(before); apply(); },
  });
  apply();
}

function snoozeFlow(ids, anchor) {
  const msgs = ids.map(findMsg).filter((m) => m && !m.scheduledId);
  if (!msgs.length) return;
  pickTime(anchor, 'snooze', async (until) => {
    const clean = msgs.map(({ snoozedUntil, ...m }) => m);
    await api.snooze({ msgs: clean, until });
    if (S.view !== 'snoozed') removeFromList(ids);
    else load({ quiet: true });
    toast(`Snoozed until ${fmtWhen(until)}`, {
      action: 'Undo',
      onAction: async () => { await api.unsnooze(ids); refreshCounts(); load({ quiet: true }); },
    });
    refreshCounts();
  });
}

/* ---------- multi-select ---------- */
// The messages an action applies to: the selection if there is one, else the open message.
const targets = () => (S.selection.size ? S.visibleIds.filter((id) => S.selection.has(id)).concat([...S.selection].filter((id) => !S.visibleIds.includes(id))) : S.selectedId ? [S.selectedId] : []);

function toggleSelect(id, { withOpen = false } = {}) {
  if (!findMsg(id) || findMsg(id).scheduledId) return;
  if (!S.selection.size && withOpen && S.selectedId && S.selectedId !== id && !findMsg(S.selectedId)?.scheduledId) S.selection.add(S.selectedId);
  if (S.selection.has(id)) S.selection.delete(id);
  else S.selection.add(id);
  S.selAnchor = id;
  afterSelectionChange(id);
}

function selectRange(id) {
  const ids = S.visibleIds;
  const from = ids.indexOf(S.selAnchor ?? S.selectedId);
  const to = ids.indexOf(id);
  if (from < 0 || to < 0) return toggleSelect(id);
  const [a, b] = from < to ? [from, to] : [to, from];
  ids.slice(a, b + 1).forEach((x) => { if (!findMsg(x)?.scheduledId) S.selection.add(x); });
  afterSelectionChange(id);
}

function selectAll() {
  S.visibleIds.forEach((x) => { if (!findMsg(x)?.scheduledId) S.selection.add(x); });
  if (S.selection.size) afterSelectionChange(S.selectedId);
}

function clearSelection({ quiet = false } = {}) {
  if (!S.selection.size) return;
  S.selection.clear();
  S.selAnchor = null;
  if (quiet) return;
  renderList();
  if (S.selectedId && findMsg(S.selectedId)) select(S.selectedId);
  else showReaderEmpty();
}

function afterSelectionChange(cursorId) {
  if (!S.selection.size) return clearSelection();
  if (cursorId) S.selectedId = cursorId;
  closePopover();
  renderList(); // also redraws the bulk panel
}

function renderBulk() {
  const ids = targets();
  const msgs = ids.map(findMsg).filter(Boolean);
  const n = msgs.length;
  S.current = null;
  openSeq++; // drop any message body still loading
  $('#readerEmpty').classList.add('hidden');
  const rc = $('#readerContent');
  rc.classList.remove('hidden');
  const anyUnread = msgs.some((m) => !m.seen);
  const allPinned = n && msgs.every((m) => m.flagged);
  const accts = new Set(msgs.map((m) => m.accountId)).size;
  const inArchive = S.view === 'trash' || S.view === 'junk' || S.view === 'archive';
  const btn = (r, ic, label, extra = '') => `<button class="bulk-btn" data-b="${r}" ${extra}>${icon(ic, 20)}<span>${label}</span></button>`;
  rc.innerHTML = `
    <div class="bulk">
      <div class="bulk-stack"><span>${n}</span></div>
      <h2>${n} message${n === 1 ? '' : 's'} selected</h2>
      ${accts > 1 ? `<p class="bulk-note">From ${accts} accounts</p>` : ''}
      <div class="bulk-grid">
        ${inArchive ? btn('inbox', 'inbox', 'Inbox') : btn('archive', 'archive', 'Archive')}
        ${btn('trash', 'trash', 'Delete')}
        ${btn('spam', 'spam', 'Spam')}
        ${btn('moveTo', 'folderInput', 'Move to…', 'data-popover-anchor')}
        ${btn('copyTo', 'copy', 'Copy to…', 'data-popover-anchor')}
        ${btn(anyUnread ? 'read' : 'unread', anyUnread ? 'mailOpen' : 'mail', anyUnread ? 'Mark read' : 'Mark unread')}
        ${btn(allPinned ? 'unpin' : 'pin', 'pin', allPinned ? 'Unpin' : 'Pin')}
        ${btn('snooze', 'clock', 'Snooze', 'data-popover-anchor')}
        ${S.view !== 'sent' && S.view !== 'drafts' ? btn('sortSender', 'users', 'Show in…', 'data-popover-anchor') : ''}
      </div>
      <div class="bulk-links">
        ${S.visibleIds.some((x) => !S.selection.has(x)) ? `<button data-b="all">Select all ${S.visibleIds.length}</button><span>·</span>` : ''}
        <button data-b="clear">Clear selection</button>
      </div>
      <p class="bulk-tip">${kb('Ctrl+click or Shift+click to change the selection. Drag the messages onto a folder to move them (hold Ctrl to copy).')}</p>
    </div>`;
  $$('[data-b]', rc).forEach((b) => (b.onclick = () => bulkAction(b.dataset.b, b)));
}

function bulkAction(r, anchor) {
  const ids = targets();
  if (!ids.length) return;
  switch (r) {
    case 'archive': case 'trash': case 'spam': case 'inbox': return doAction(ids, r);
    case 'moveTo': return pickFolder(anchor, ids, false);
    case 'copyTo': return pickFolder(anchor, ids, true);
    case 'read': return markRead(ids, true);
    case 'unread': return markRead(ids, false);
    case 'pin': case 'unpin': return setPinned(ids, r === 'pin');
    case 'snooze': return snoozeFlow(ids, anchor);
    case 'sortSender': return sortSenderFlow(ids, anchor);
    case 'all': return selectAll();
    case 'clear': return clearSelection();
  }
}

async function setPinned(ids, on) {
  const msgs = ids.map(findMsg).filter((m) => m && !m.scheduledId && m.flagged !== on);
  if (!msgs.length) return;
  msgs.forEach((m) => (m.flagged = on));
  renderList();
  try {
    await api.action({ ids: msgs.map((m) => m.id), action: on ? 'pin' : 'unpin' });
    if (S.view === 'pinned' && !on) removeFromList(msgs.map((m) => m.id));
  } catch (e) {
    msgs.forEach((m) => (m.flagged = !on));
    renderList();
    toast(e.message, { error: true });
  }
}

/* ---------- move / copy to folder ---------- */
let closeMoveToast = null; // only the latest move keeps its Undo button
async function transferTo(ids, accountId, dest, copy) {
  const msgs = ids.map(findMsg).filter((m) => m && !m.scheduledId);
  if (!msgs.length) return;
  const cross = msgs.some((m) => m.accountId !== accountId);
  const destAcc = accountOf(accountId);
  const name = folderLabel(accountId, dest) + (cross && destAcc ? ` (${destAcc.email})` : '');
  const todo = msgs.filter((m) => !(m.accountId === accountId && m.folder === dest));
  if (!todo.length) return toast(`Already in ${name}`);
  const todoIds = todo.map((m) => m.id);
  const n = todoIds.length > 1 ? ` ${todoIds.length} messages` : '';
  const snapshot = S.messages;
  if (!copy) removeFromList(todoIds);
  // Between accounts every message is downloaded and uploaded again, which can take a moment.
  const busy = cross ? toast(`${copy ? 'Copying' : 'Moving'}${n} to ${name}…`, { timeout: 600000 }) : null;
  try {
    const res = await api.transfer({ ids: todoIds, accountId, dest, copy });
    busy?.();
    closeMoveToast?.();
    if (res.error) {
      // Some went, some didn't: say so, and reload to show where everything really is.
      toast(`${copy ? 'Copied' : 'Moved'} ${res.done} of ${res.total}. ${res.error}`, { error: true, timeout: 10000 });
      load({ quiet: true });
    } else {
      closeMoveToast = toast(`${copy ? 'Copied' : 'Moved'}${n} to ${name}`, {
        timeout: res.undo ? 6000 : 4000,
        ...(res.undo && {
          action: 'Undo',
          onAction: async () => {
            const t = cross ? toast('Undoing…', { timeout: 600000 }) : null;
            try {
              await api.undoTransfer(res.undo);
            } catch (e) {
              toast(e.message, { error: true });
            } finally {
              t?.();
              load({ quiet: true });
              refreshCounts().catch(() => {});
            }
          },
        }),
      });
      // Copies can show up in the list being viewed (a different account's inbox, the target folder).
      if (cross || (copy && S.view === 'folder' && S.folder.path === dest)) load({ quiet: true });
    }
    if (!copy) refreshCounts().catch(() => {});
  } catch (e) {
    busy?.();
    toast(e.message, { error: true });
    if (!copy) { S.messages = snapshot; renderList(); }
  }
  updateInboxUnread();
}

function pickFolder(anchor, ids, copy) {
  const msgs = ids.map(findMsg).filter((m) => m && !m.scheduledId);
  if (!msgs.length) return;
  const srcAccounts = [...new Set(msgs.map((m) => m.accountId))];
  if (S.accounts.some((a) => !(a.id in S.folders))) {
    const t = toast('Loading folders…');
    return loadFolders(true).then(() => {
      t();
      if (S.accounts.every((a) => a.id in S.folders)) pickFolder(anchor, ids, copy);
      else toast("Couldn't load your folders", { error: true });
    });
  }
  // The messages' own account first, then every other account (moving there copies the message across).
  const order = [...srcAccounts, ...S.accounts.map((a) => a.id).filter((id) => !srcAccounts.includes(id))].filter((id) => S.folders[id]);
  if (!order.length) return toast("Couldn't load this account's folders", { error: true });
  const multi = S.accounts.length > 1;
  const onlyHere = srcAccounts.length === 1 ? srcAccounts[0] : null;
  const here = new Set(msgs.map((m) => `${m.accountId}|${m.folder}`));
  const dests = [];
  for (const accId of order) {
    for (const f of destinationFolders(accId)) {
      if (here.size === 1 && here.has(`${accId}|${f.path}`)) continue;
      dests.push({ ...f, accountId: accId });
    }
  }
  let html = '';
  let lastAcc = null;
  dests.forEach((f, i) => {
    if (multi && f.accountId !== lastAcc) {
      const a = accountOf(f.accountId);
      html += `<div class="fp-acc" data-acc="${esc(f.accountId)}"><span class="acc-dot" style="background:${esc(a?.color || '#888')}"></span>${esc(a?.email || '')}</div>`;
      lastAcc = f.accountId;
    }
    html += `<button class="opt" data-i="${i}" style="padding-left:${10 + f.depth * 14}px">${icon(f.icon)}<span class="fp-label">${esc(f.label)}</span></button>`;
  });
  const p = openPopover(
    anchor,
    `<div class="ptitle">${copy ? 'Copy' : 'Move'}${msgs.length > 1 ? ` ${msgs.length} messages` : ''} to…</div>
     <div class="fp-search"><input placeholder="${onlyHere ? 'Find or create a folder' : 'Find a folder'}" spellcheck="false" data-autofocus></div>
     <div class="fp-list">${html}<div class="fp-none hidden">No matching folder</div></div>
     <button class="opt fp-create hidden">${icon('folderPlus')}<span></span></button>`
  );
  p.classList.add('folder-pop');
  const input = $('.fp-search input', p);
  const opts = $$('.fp-list .opt', p);
  opts.forEach((b) => (b.onclick = () => {
    const f = dests[b.dataset.i];
    closePopover();
    transferTo(ids, f.accountId, f.path, copy);
  }));
  const createBtn = $('.fp-create', p);
  const filter = () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    const accHits = new Set();
    opts.forEach((b) => {
      const f = dests[b.dataset.i];
      const email = (accountOf(f.accountId)?.email || '').toLowerCase();
      const hit = !q || f.label.toLowerCase().includes(q) || f.path.toLowerCase().includes(q) || (multi && email.includes(q));
      b.classList.toggle('hidden', !hit);
      // Indentation only makes sense for the full tree.
      b.style.paddingLeft = q ? '10px' : `${10 + f.depth * 14}px`;
      if (hit) { shown++; accHits.add(f.accountId); }
    });
    $$('.fp-acc', p).forEach((h) => h.classList.toggle('hidden', !accHits.has(h.dataset.acc)));
    $('.fp-none', p).classList.toggle('hidden', shown > 0 || !q);
    const exact = dests.some((f) => f.accountId === onlyHere && (f.label.toLowerCase() === q || f.path.toLowerCase() === q));
    const isAccount = multi && S.accounts.some((a) => a.email.toLowerCase().includes(q));
    createBtn.classList.toggle('hidden', !onlyHere || !q || exact || isAccount);
    const where = multi && onlyHere ? ` in ${accountOf(onlyHere)?.email}` : '';
    $('span', createBtn).textContent = `Create “${input.value.trim()}”${where} and ${copy ? 'copy' : 'move'}`;
  };
  input.oninput = filter;
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $$('.opt:not(.hidden)', p)[0]?.click();
    }
  };
  createBtn.onclick = async () => {
    const name = input.value.trim();
    createBtn.disabled = true;
    try {
      const path = await api.createFolder({ accountId: onlyHere, name });
      closePopover();
      await loadFolders();
      transferTo(ids, onlyHere, path, copy);
    } catch (e) {
      createBtn.disabled = false;
      toast(e.message, { error: true });
    }
  };
}

/* ---------- reader ---------- */
function showReaderEmpty() {
  S.current = null;
  $('#readerEmpty').classList.remove('hidden');
  $('#readerContent').classList.add('hidden');
  $('#readerContent').innerHTML = '';
}

let openSeq = 0;
async function select(id) {
  if (S.selection.size) {
    S.selectedId = id;
    renderList();
    $(`#list .msg[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  S.selectedId = id;
  $$('#list .msg').forEach((el) => el.classList.toggle('selected', el.dataset.id === id));
  $(`#list .msg[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  const msg = findMsg(id);
  if (!msg) return;
  const seq = ++openSeq;
  S.current = { msg, body: null };
  renderReader();
  if (msg.scheduledId) return;
  try {
    const body = await api.get(id);
    if (seq !== openSeq) return;
    S.current.body = body;
    if (!msg.seen) {
      msg.seen = true;
      renderList();
      updateInboxUnread();
    }
    renderReader();
  } catch (e) {
    if (seq !== openSeq) return;
    $('#bodyHost').innerHTML = `<div class="banner">Couldn’t load this message: ${esc(e.message)}</div>`;
  }
}

function renderReaderToolbar() {
  const m = S.current?.msg;
  const tb = $('#readerToolbar');
  if (!m || !tb) return;
  if (m.scheduledId) {
    tb.innerHTML = `<button class="tb" data-r="editScheduled">${icon('edit')}Edit</button>
      <button class="tb" data-r="cancelScheduled">${icon('x')}Cancel scheduled send</button>`;
  } else {
    const inTrash = S.view === 'trash' || S.view === 'junk' || S.view === 'archive';
    tb.innerHTML = `
      ${inTrash ? `<button class="tb" data-r="inbox" title="Move to Inbox">${icon('inbox')}Inbox</button>` : `<button class="tb" data-r="archive" title="Archive (E)">${icon('archive')}</button>`}
      <button class="tb" data-r="trash" title="Delete (D)">${icon('trash')}</button>
      <button class="tb" data-r="spam" title="Spam">${icon('spam')}</button>
      <button class="tb" data-r="moveTo" data-popover-anchor title="Move to folder (V)">${icon('folderInput')}</button>
      <button class="tb" data-r="copyTo" data-popover-anchor title="Copy to folder (Shift+V)">${icon('copy')}</button>
      <span class="sep"></span>
      <button class="tb${m.flagged ? ' on' : ''}" data-r="pin" title="Pin (P)">${icon('pin')}</button>
      <button class="tb" data-r="snooze" data-popover-anchor title="Snooze (H)">${icon('clock')}</button>
      ${m.snoozedUntil ? `<button class="tb" data-r="unsnooze">Unsnooze</button>` : ''}
      <button class="tb" data-r="unread" title="Mark unread (U)">${icon('mail')}</button>
      ${S.view !== 'sent' && S.view !== 'drafts' ? `<button class="tb" data-r="sortSender" data-popover-anchor title="Show this sender in People, Notifications or Newsletters (M)">${icon(SECTIONS.find((s) => s[0] === m.category)?.[1] || 'users')}</button>` : ''}
      ${aiOn() ? `<button class="tb ai-tb" data-r="summarize" title="Summarize with Claude (S)">${icon('sparkles')}Summarize</button>` : ''}
      <div class="right">
        <button class="tb" data-r="print" data-popover-anchor title="Print or save as PDF (${kb('Ctrl+P')})">${icon('printer')}</button>
        <button class="tb" data-r="reply" title="Reply (R)">${icon('reply')}</button>
        <button class="tb" data-r="replyAll" title="Reply all (A)">${icon('replyAll')}</button>
        <button class="tb" data-r="forward" title="Forward (F)">${icon('forward')}</button>
      </div>`;
  }
  $$('[data-r]', tb).forEach((b) => (b.onclick = () => readerAction(b.dataset.r, b)));
}

async function readerAction(r, anchor) {
  const m = S.current?.msg;
  if (!m) return;
  switch (r) {
    case 'archive': case 'trash': case 'spam': case 'inbox': return doAction([m.id], r);
    case 'pin': return togglePin(m.id);
    case 'moveTo': return pickFolder(anchor, [m.id], false);
    case 'copyTo': return pickFolder(anchor, [m.id], true);
    case 'snooze': return snoozeFlow([m.id], anchor);
    case 'unsnooze':
      await api.unsnooze([m.id]);
      toast('Back in your inbox');
      refreshCounts();
      return removeFromList([m.id]);
    case 'unread': markRead([m.id], false); return;
    case 'sortSender': return sortSenderFlow([m.id], anchor);
    case 'print': return printMenu(anchor);
    case 'summarize': return summarize();
    case 'reply': case 'replyAll': case 'forward': return openComposer(buildReply(r));
    case 'cancelScheduled': {
      await api.cancelScheduled(m.scheduledId);
      toast('Scheduled send cancelled');
      refreshCounts();
      return removeFromList([m.id]);
    }
    case 'editScheduled': {
      const s = await api.cancelScheduled(m.scheduledId);
      refreshCounts();
      removeFromList([m.id]);
      if (s) openComposer({ accountId: s.accountId, ...s.msg, bodyHtml: s.msg.html, fromScheduled: true });
    }
  }
}

function linkify(escaped) {
  return escaped.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank">${u}</a>`);
}

function renderReader() {
  const { msg: m, body } = S.current;
  $('#readerEmpty').classList.add('hidden');
  const rc = $('#readerContent');
  rc.classList.remove('hidden');
  const acc = accountOf(m.accountId);
  const fromLine = m.scheduledId
    ? `<div class="name">Scheduled from ${esc(acc?.email || '')}</div>`
    : `<div class="name">${esc(senderName(m.from))} <span class="addr">&lt;${esc(m.from.address)}&gt;</span></div>`;
  rc.innerHTML = `
    <div class="reader-toolbar" id="readerToolbar"></div>
    <div class="reader-scroll">
      <h2 class="reader-subject">${esc(m.subject)}</h2>
      <div class="reader-meta">
        <div class="avatar" style="background:${colorFor(m.from.address || m.from.name)}">${esc(initials(m.from))}</div>
        <div class="who">${fromLine}
          <div class="to">to ${esc(fmtAddrs(m.to) || (m.scheduledId ? m.from.address : '—'))}${m.cc?.length ? `, cc ${esc(fmtAddrs(m.cc))}` : ''}${S.accounts.length > 1 && acc ? ` · via ${esc(acc.email)}` : ''}</div>
        </div>
        <div class="date">${esc(fmtFull(m.date))}</div>
      </div>
      <div id="summaryHost"></div>
      <div id="bodyHost">${m.scheduledId ? `<div class="banner">${icon('sendLater')}Will be sent ${esc(fmtWhen(m.sendAt))}</div><div class="body-text">${esc(m.snippet)}</div>` : '<div class="skeleton" style="margin:0;height:160px"></div>'}</div>
    </div>
    ${m.scheduledId || S.view === 'sent' || S.view === 'drafts' ? '' : quickReplyHTML()}`;
  renderReaderToolbar();
  if (body) renderBody(body);
  wireQuickReply();
  if (S.summaries.has(m.id)) showSummary(S.summaries.get(m.id), false);
  else if (body && aiOn() && S.settings.aiAutoSummary && !m.scheduledId && m.category === 'people') summarize();
}

let summaryReq = null;
function showSummary(text, streaming) {
  const host = $('#summaryHost');
  if (!host) return;
  host.innerHTML = `<div class="ai-card"><div class="ai-head">${icon('sparkles', 15)}<span>Summary by Claude</span>${streaming ? '<span class="ai-dots"></span>' : ''}
    <button class="icon-btn" id="sumClose" title="Hide">${icon('x', 14)}</button></div><div class="ai-text">${esc(text)}</div></div>`;
  $('#sumClose').onclick = () => { summaryReq?.cancel(); host.innerHTML = ''; };
}
async function summarize() {
  const cur = S.current;
  if (!cur?.body) return toast('Wait for the message to load first');
  summaryReq?.cancel();
  let text = '';
  showSummary('', true);
  const req = aiStream('summarize', { email: emailForAI() }, (t) => {
    text += t;
    if (S.current === cur) showSummary(text, true);
  });
  summaryReq = req;
  try {
    const final = await req.promise;
    if (final == null) return;
    S.summaries.set(cur.msg.id, final);
    if (S.current === cur) showSummary(final, false);
  } catch (e) {
    if (S.current === cur) $('#summaryHost').innerHTML = `<div class="ai-card error">${icon('sparkles', 15)} ${esc(e.message)}</div>`;
  }
}

function quickReplyHTML() {
  return `<div class="quick-reply">
    <div class="qr-chips">
      <button class="chip" data-qr="Thanks!">Thanks!</button>
      <button class="chip" data-qr="Sounds good 👍">Sounds good 👍</button>
      <button class="chip" data-qr="Got it — I’ll take a look.">Got it — I’ll take a look.</button>
      <button class="chip" data-qr="Let me get back to you on this.">Let me get back to you</button>
      ${aiOn() ? `<button class="chip ai-chip" id="qrSuggest">${icon('sparkles', 14)}Suggest replies</button><button class="chip ai-chip" id="qrDraft">${icon('sparkles', 14)}Draft with Claude</button>` : ''}
    </div>
    <div class="qr-box"><textarea id="qrText" rows="1" placeholder="Quick reply to ${esc(senderName(S.current.msg.from))}…  (${kb('Ctrl+Enter')} to send)"></textarea>
      <button class="send-icon-btn" id="qrSend" title="Send" disabled>${icon('send', 16)}</button></div>
  </div>`;
}

function wireQuickReply() {
  const ta = $('#qrText');
  if (!ta) return;
  const btn = $('#qrSend');
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; btn.disabled = !ta.value.trim(); };
  ta.oninput = fit;
  $$('[data-qr]').forEach((c) => (c.onclick = () => { ta.value = c.dataset.qr; fit(); ta.focus(); }));
  const send = () => {
    const text = ta.value.trim();
    if (!text) return;
    const draft = buildReply('reply');
    const html = `<div>${esc(text).replace(/\n/g, '<br>')}</div>${signatureHTML(draft.accountId, { reply: true })}${draft.quoteHtml}`;
    queueSend(draft.accountId, {
      to: draft.to, cc: draft.cc, subject: draft.subject,
      html, text: htmlToText(html),
      inReplyTo: draft.inReplyTo, references: draft.references,
      replyToUid: draft.replyToUid, replyToFolder: draft.replyToFolder,
    }, null, () => openComposer({ ...draft, bodyHtml: esc(text).replace(/\n/g, '<br>') }));
    ta.value = '';
    fit();
  };
  btn.onclick = send;
  const sug = $('#qrSuggest');
  if (sug) sug.onclick = async () => {
    const cur = S.current;
    if (!cur?.body) return;
    sug.disabled = true;
    sug.innerHTML = `${icon('sparkles', 14)}Thinking…`;
    try {
      const replies = await api.aiSuggest({ email: emailForAI(), me: meFor(cur.msg.accountId) });
      if (S.current !== cur) return;
      if (!replies.length) { sug.innerHTML = `${icon('sparkles', 14)}No reply needed`; return; }
      const chips = $('.qr-chips');
      $$('[data-qr]', chips).forEach((c) => c.remove());
      sug.remove();
      replies.reverse().forEach((r) => {
        const c = document.createElement('button');
        c.className = 'chip suggested';
        c.title = r;
        c.textContent = r.length > 70 ? r.slice(0, 68) + '…' : r;
        c.onclick = () => { ta.value = r; fit(); ta.focus(); };
        chips.prepend(c);
      });
    } catch (e) {
      toast(e.message, { error: true });
      sug.disabled = false;
      sug.innerHTML = `${icon('sparkles', 14)}Suggest replies`;
    }
  };
  const dr = $('#qrDraft');
  if (dr) dr.onclick = () => {
    const draft = buildReply('reply');
    openComposer({ ...draft, aiEmail: emailForAI(), openClaude: true, bodyHtml: ta.value.trim() ? esc(ta.value.trim()).replace(/\n/g, '<br>') : '' });
  };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
}

function buildSrcdoc(html, inline, allowRemote) {
  let h = html;
  for (const i of inline || []) {
    h = h.split(`cid:${i.cid}`).join(i.dataUrl);
  }
  const remote = allowRemote ? ' https: http:' : '';
  const csp = `default-src 'none'; img-src data:${remote}; style-src 'unsafe-inline'${allowRemote ? ' https:' : ''}; font-src data:${allowRemote ? ' https:' : ''}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">
<style>html,body{margin:0;padding:0;background:#fff;color:#1d1d1f}body{font:14.5px/1.55 system-ui,-apple-system,"Segoe UI",Ubuntu,sans-serif;word-wrap:break-word;overflow-x:auto;overflow-y:hidden}
img{max-width:100%;height:auto}pre{white-space:pre-wrap}blockquote{margin:8px 0;padding-left:12px;border-left:3px solid #ddd;color:#555}a{color:#3478f6}</style></head><body>${h}</body></html>`;
}

// A printable page: the headers you see in the reader, then the email itself.
function printableHtml(m, body) {
  const allow = S.settings.loadRemoteImages || S.remoteOnce.has(m.id);
  const remote = allow ? ' https: http:' : '';
  const csp = `default-src 'none'; img-src data:${remote}; style-src 'unsafe-inline'${allow ? ' https:' : ''}; font-src data:${allow ? ' https:' : ''}`;
  let content;
  if (body?.html) {
    let h = body.html;
    for (const i of body.inline || []) h = h.split(`cid:${i.cid}`).join(i.dataUrl);
    // Drop anything that could run or pull in other pages; JavaScript is also off in the print window.
    h = h.replace(/<(script|iframe|object|embed|frame|frameset|meta|link|base)\b[\s\S]*?(<\/\1>|>)/gi, '');
    content = `<div class="email">${h}</div>`;
  } else {
    content = `<div class="email text">${esc(body?.text || m.snippet || '')}</div>`;
  }
  const acc = accountOf(m.accountId);
  const row = (label, v) => (v ? `<tr><th>${label}</th><td>${esc(v)}</td></tr>` : '');
  const atts = body?.attachments?.length ? body.attachments.map((a) => `${a.filename} (${fmtSize(a.size || 0)})`).join(', ') : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(m.subject || '(no subject)')}</title>
<style>
  @page { margin: 14mm 14mm 16mm; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font: 11.5pt/1.5 system-ui, -apple-system, "Segoe UI", Ubuntu, Arial, sans-serif; }
  .top { display: flex; justify-content: space-between; font-size: 9pt; color: #777; border-bottom: 1px solid #ccc; padding-bottom: 6px; margin-bottom: 14px; }
  h1 { font-size: 16pt; line-height: 1.3; margin: 0 0 10px; font-weight: 600; }
  table.meta { border-collapse: collapse; font-size: 10pt; margin-bottom: 14px; }
  table.meta th { text-align: left; color: #666; font-weight: 500; padding: 1px 12px 1px 0; vertical-align: top; white-space: nowrap; }
  table.meta td { padding: 1px 0; word-break: break-word; }
  hr { border: 0; border-top: 1px solid #ccc; margin: 0 0 16px; }
  .email { overflow-wrap: anywhere; }
  .email.text { white-space: pre-wrap; font-family: inherit; }
  .email img { max-width: 100% !important; height: auto !important; }
  .email table { max-width: 100% !important; }
  .email pre { white-space: pre-wrap; }
  blockquote { margin: 8px 0; padding-left: 12px; border-left: 3px solid #ccc; color: #555; }
  a { color: #1a55c4; }
</style></head><body>
<div class="top"><span>${esc(acc ? (acc.name ? `${acc.name} <${acc.email}>` : acc.email) : '')}</span><span>LiteMail</span></div>
<h1>${esc(m.subject || '(no subject)')}</h1>
<table class="meta">
  ${row('From', fmtAddrs([m.from]))}
  ${row('To', fmtAddrs(m.to))}
  ${row('Cc', fmtAddrs(m.cc))}
  ${row('Date', fmtFull(m.date))}
  ${row('Attachments', atts)}
</table>
<hr>
${content}
</body></html>`;
}

async function printCurrent(pdf = false) {
  const cur = S.current;
  if (!cur?.msg || cur.msg.scheduledId) return;
  if (!cur.body) return toast('The email is still loading. Try again in a moment.');
  try {
    const res = await api.print({ html: printableHtml(cur.msg, cur.body), title: cur.msg.subject, pdf });
    if (res?.error) toast(`Couldn’t print: ${res.error}`, { error: true });
    else if (res?.saved) toast('Saved as PDF', { action: 'Show file', onAction: () => api.showFile(res.saved) });
  } catch (e) {
    toast(e.message, { error: true });
  }
}

function printMenu(anchor) {
  const p = openPopover(anchor, `
    <button class="opt" data-p="print" data-autofocus>${icon('printer')}Print…<span class="when">${kb('Ctrl+P')}</span></button>
    <button class="opt" data-p="pdf">${icon('download')}Save as PDF…</button>`);
  $$('.opt', p).forEach((b) => (b.onclick = () => { closePopover(); printCurrent(b.dataset.p === 'pdf'); }));
}

function hasRemoteImages(html) {
  return /<img[^>]+src=["']?https?:/i.test(html) || /url\(["']?https?:/i.test(html);
}

function renderBody(body) {
  const host = $('#bodyHost');
  const m = S.current.msg;
  let pre = '';
  if (body.attachments?.length) {
    pre += `<div class="attachments">${body.attachments
      .map((a) => `<button class="att" data-att="${a.index}" title="Save ${esc(a.filename)}">${icon('paperclip', 16)}<span class="nm">${esc(a.filename)}</span><span class="sz">${fmtSize(a.size || 0)}</span>${icon('download', 15)}</button>`)
      .join('')}</div>`;
  }
  if (body.listUnsubscribe && /https?:|mailto:/.test(JSON.stringify(body.listUnsubscribe))) {
    pre += `<div class="banner">${icon('newspaper', 16)}This looks like a mailing list.<button id="unsubBtn">Unsubscribe</button></div>`;
  }
  if (body.html) {
    const allow = S.settings.loadRemoteImages || S.remoteOnce.has(m.id);
    if (!allow && hasRemoteImages(body.html)) {
      pre += `<div class="banner">${icon('image', 16)}Remote images are blocked to protect your privacy.<button id="loadImgs">Load images</button></div>`;
    }
    host.innerHTML = pre + `<div class="frame-wrap"><iframe class="body-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe></div>`;
    const frame = $('iframe', host);
    frame.srcdoc = buildSrcdoc(body.html, body.inline, allow);
    frame.onload = () => {
      const doc = frame.contentDocument;
      if (!doc) return;
      const fit = () => { frame.style.height = doc.documentElement.scrollHeight + 'px'; };
      fit();
      new ResizeObserver(fit).observe(doc.body);
      doc.addEventListener('click', (e) => {
        const a = e.target.closest('a[href]');
        if (!a) return;
        const href = a.getAttribute('href');
        e.preventDefault();
        if (/^mailto:/i.test(href)) openComposer(parseMailto(href));
        else if (/^https?:/i.test(href)) api.openExternal(href);
      });
      // Pass shortcuts up to the app, but leave Ctrl/Cmd combos (select all, copy) to the email text.
      doc.addEventListener('keydown', (e) => {
        const printKey = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p';
        if (printKey) e.preventDefault();
        if (printKey || (!e.ctrlKey && !e.metaKey)) document.dispatchEvent(new KeyboardEvent('keydown', e));
      });
    };
  } else {
    host.innerHTML = pre + `<div class="body-text">${linkify(esc(body.text || ''))}</div>`;
    $$('.body-text a', host).forEach((a) => (a.onclick = (e) => { e.preventDefault(); api.openExternal(a.href); }));
  }
  $$('[data-att]', host).forEach(
    (b) => (b.onclick = () => api.saveAttachment({ id: m.id, index: Number(b.dataset.att) }).catch((e) => toast(e.message, { error: true })))
  );
  const li = $('#loadImgs');
  if (li) li.onclick = () => { S.remoteOnce.add(m.id); renderBody(body); };
  const ub = $('#unsubBtn');
  if (ub) ub.onclick = () => unsubscribe(body.listUnsubscribe);
}

function unsubscribe(header) {
  const raw = typeof header === 'string' ? header : JSON.stringify(header);
  const urls = [...raw.matchAll(/<([^>]+)>/g)].map((x) => x[1]);
  const http = urls.find((u) => /^https?:/i.test(u));
  const mailto = urls.find((u) => /^mailto:/i.test(u));
  if (http) { api.openExternal(http); toast('Opened the unsubscribe page in your browser'); }
  else if (mailto) openComposer(parseMailto(mailto));
  else toast('No unsubscribe link found', { error: true });
}

function parseMailto(href) {
  const [addr, query = ''] = href.replace(/^mailto:/i, '').split('?');
  const p = new URLSearchParams(query);
  return { to: decodeURIComponent(addr), subject: p.get('subject') || '', cc: p.get('cc') || '', bodyHtml: esc(p.get('body') || '').replace(/\n/g, '<br>') };
}

/* ---------- composing ---------- */
/* ---------- signatures ---------- */
// settings.signatures = { default: html, accounts: { [id]: { mode: 'own' | 'none', html } }, replies, dashes }.
// The older single plain-text settings.signature is used as the default until the new setting is saved.
function sigConfig() {
  const s = S.settings.signatures;
  if (s) return { default: '', accounts: {}, replies: true, dashes: false, ...s, accounts: { ...(s.accounts || {}) } };
  const old = (S.settings.signature || '').trim();
  return { default: old ? esc(old).replace(/\n/g, '<br>') : '', accounts: {}, replies: true, dashes: !!old };
}
const sigHasContent = (html) => {
  if (!html) return false;
  const f = inertFragment(html);
  return !!f.querySelector('img') || f.textContent.trim() !== '';
};
function signatureFor(accountId, { reply = false } = {}) {
  const c = sigConfig();
  if (reply && !c.replies) return '';
  const own = c.accounts[accountId];
  const html = !own ? c.default : own.mode === 'none' ? '' : own.html;
  const clean = sanitizeSignature(html || '');
  return sigHasContent(clean) ? clean : '';
}
function signatureHTML(accountId, opts) {
  const sig = signatureFor(accountId, opts);
  return sig ? `<div class="sm-sig" style="margin-top:16px">${sigConfig().dashes ? '-- <br>' : ''}${sig}</div>` : '';
}

// Signatures are often pasted from websites or other mail apps, so keep only harmless formatting: no scripts,
// forms, frames, event handlers or style sheets, and only web, mailto: and tel: links.
const SIG_DROP = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'head', 'title', 'meta', 'link', 'base', 'form', 'input', 'button', 'select', 'textarea', 'option', 'video', 'audio', 'canvas', 'picture', 'source']);
const SIG_TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'br', 'p', 'div', 'span', 'font', 'img', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'col', 'colgroup', 'ul', 'ol', 'li', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'small', 'big', 'sup', 'sub', 'center', 'blockquote', 'pre', 'code']);
const SIG_ATTRS = new Set(['href', 'src', 'alt', 'title', 'width', 'height', 'style', 'align', 'valign', 'color', 'face', 'size', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'dir']);
const sigUrl = (u, img) => {
  const v = String(u || '').trim();
  return (img ? /^(https?:\/\/|data:image\/(png|jpe?g|gif|webp);base64,)/i : /^(https?:\/\/|mailto:|tel:)/i).test(v) ? v : '';
};
const sigStyle = (css) => css.split(';').map((x) => x.trim())
  .filter((x) => /^[a-z-]+\s*:/i.test(x) && !/url\s*\(|expression|javascript:|@import|behavior|binding|^\s*position\s*:/i.test(x))
  .join('; ');
// A <template>'s content is inert: nothing in it loads or runs, not even for a moment.
const inertFragment = (html) => { const t = document.createElement('template'); t.innerHTML = html || ''; return t.content; };
function sanitizeSignature(html) {
  // Drop on…= handler attributes before parsing, so the browser never even sees one; the walk below
  // then removes everything else that isn't allowed.
  const root = inertFragment(String(html || '').replace(/[\s/"']on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' '));
  const walk = (node) => {
    for (const el of [...node.childNodes]) {
      if (el.nodeType === Node.TEXT_NODE) continue;
      if (el.nodeType !== Node.ELEMENT_NODE) { el.remove(); continue; }
      const tag = el.tagName.toLowerCase();
      if (SIG_DROP.has(tag)) { el.remove(); continue; }
      walk(el);
      if (!SIG_TAGS.has(tag)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) {
        const n = a.name.toLowerCase();
        let v = SIG_ATTRS.has(n) ? a.value : '';
        if (n === 'href') v = tag === 'a' ? sigUrl(v, false) : '';
        else if (n === 'src') v = tag === 'img' ? sigUrl(v, true) : '';
        else if (n === 'style') v = sigStyle(v);
        if (v) el.setAttribute(a.name, v); else el.removeAttribute(a.name);
      }
      if (tag === 'img' && !el.getAttribute('src')) el.remove();
    }
  };
  walk(root);
  const out = document.createElement('div');
  out.append(root);
  return out.innerHTML.trim();
}

// Images picked from a file or pasted are shrunk to signature size and stored in the signature itself;
// they're sent as inline attachments, so they show up even where web images are blocked.
const SIG_IMG_MAX = { w: 600, h: 300 };
function imageFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|gif|webp)$/i.test(file.type)) return reject(new Error('Use a PNG, JPEG, GIF or WebP image'));
    if (file.size > 10 * 1024 * 1024) return reject(new Error('That image is over 10 MB; use a smaller one'));
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, SIG_IMG_MAX.w / img.naturalWidth, SIG_IMG_MAX.h / img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas');
      // Store at up to twice the shown size, so it stays sharp on high-resolution screens.
      const k2 = Math.min(2, img.naturalWidth / w);
      c.width = Math.round(w * k2); c.height = Math.round(h * k2);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const jpeg = /jpe?g/i.test(file.type);
      resolve({ src: c.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 0.9), width: w, height: h });
    };
    img.onerror = () => reject(new Error('Couldn’t read that image'));
    // Read as a data: address (the app's security policy doesn't allow blob: images).
    const fr = new FileReader();
    fr.onload = () => { img.src = fr.result; };
    fr.onerror = () => reject(new Error('Couldn’t read that image'));
    fr.readAsDataURL(file);
  });
}
const sigSize = (html) => new Blob([html]).size;

function signatureEditor({ title, html, onSave }) {
  let source = false;
  const { el, close } = openModal(`
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close title="Cancel">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="editor-tools">
        <button data-scmd="bold" title="Bold (${kb('Ctrl+B')})">${icon('bold')}</button>
        <button data-scmd="italic" title="Italic (${kb('Ctrl+I')})">${icon('italic')}</button>
        <button data-scmd="underline" title="Underline (${kb('Ctrl+U')})">${icon('underline')}</button>
        <button data-scmd="createLink" title="Insert link">${icon('link')}</button>
        <button id="sigImg" title="Insert image" data-popover-anchor>${icon('image')}</button>
        <label class="sig-color" title="Text colour"><input type="color" id="sigColor" value="#1c1c1e"></label>
        <button data-scmd="removeFormat" title="Clear formatting" class="sig-txt">Clear</button>
        <button id="sigSrc" class="sig-txt sig-src" title="Edit the HTML directly">HTML</button>
      </div>
      <div class="sig-paper"><div class="editor sig-editor" id="sigEd" contenteditable="true" data-placeholder="Your name, title, phone, links… Paste a signature from a website or another email app, or design one here."></div>
      <textarea id="sigSrcBox" class="sig-src-box hidden" spellcheck="false"></textarea></div>
      <input type="file" id="sigFile" accept="image/png,image/jpeg,image/gif,image/webp" class="hidden">
      <small class="hint" id="sigHint">Click an image to resize or remove it.</small>
    </div>
    <div class="modal-foot">
      <span class="form-error" id="sigErr"></span>
      <button class="secondary" data-close>Cancel</button>
      <button class="primary" id="sigSave">Save</button>
    </div>`, { cls: 'sig-modal' });
  const ed = $('#sigEd', el);
  const box = $('#sigSrcBox', el);
  const err = $('#sigErr', el);
  ed.innerHTML = sanitizeSignature(html);
  const current = () => sanitizeSignature(source ? box.value : ed.innerHTML);
  const checkSize = () => {
    const kbs = Math.round(sigSize(current()) / 1024);
    err.textContent = kbs > 2048 ? `The signature is ${kbs} KB; remove an image or use smaller ones (2 MB at most).`
      : kbs > 400 ? `Heads-up: at ${kbs} KB, this signature adds that much to every email.` : '';
    err.classList.toggle('warn', kbs <= 2048 && kbs > 400);
    return kbs <= 2048;
  };
  let savedRange = null;
  const keepSel = () => { const s = getSelection(); if (s.rangeCount && ed.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); };
  const restoreSel = () => {
    ed.focus();
    const s = getSelection();
    s.removeAllRanges();
    if (savedRange) s.addRange(savedRange);
    else { const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); s.addRange(r); }
  };
  ed.addEventListener('keyup', keepSel);
  ed.addEventListener('mouseup', keepSel);
  ed.addEventListener('input', () => { keepSel(); checkSize(); });
  const insertHtml = (h) => { restoreSel(); document.execCommand('insertHTML', false, h); keepSel(); checkSize(); };
  const insertImage = async (file) => {
    try {
      const im = await imageFileToDataUrl(file);
      insertHtml(`<img src="${im.src}" width="${im.width}" height="${im.height}" alt="">`);
    } catch (e) { toast(e.message, { error: true }); }
  };
  // Pasting keeps the formatting (minus anything unsafe); pasted image files become embedded images.
  ed.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    const file = [...(cd?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); keepSel(); insertImage(file); return; }
    const h = cd?.getData('text/html');
    if (h) { e.preventDefault(); keepSel(); insertHtml(sanitizeSignature(h.replace(/<!--(Start|End)Fragment-->/g, ''))); }
  });
  ed.addEventListener('drop', (e) => {
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); insertImage(file); }
  });
  $$('[data-scmd]', el).forEach((b) => (b.onmousedown = (e) => {
    e.preventDefault();
    if (source) return;
    const cmd = b.dataset.scmd;
    if (cmd !== 'createLink') { document.execCommand(cmd); keepSel(); return; }
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !ed.contains(sel.anchorNode)) return toast('Select some text first, then add a link');
    const range = sel.getRangeAt(0);
    const p = openPopover(b, `<div class="ptitle">Link to</div><div class="custom" style="border:0"><input id="sigLink" placeholder="https://… or name@example.com" data-autofocus><button class="primary">Add</button></div>`);
    const input = $('#sigLink', p);
    const apply = () => {
      let url = input.value.trim();
      if (!url) return;
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url)) url = 'mailto:' + url;
      else if (/^\+?[\d\s().-]{6,}$/.test(url)) url = 'tel:' + url.replace(/[^\d+]/g, '');
      else if (!/^(https?|mailto|tel):/i.test(url)) url = 'https://' + url;
      closePopover();
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('createLink', false, url);
      keepSel();
    };
    $('.primary', p).onclick = apply;
    input.onkeydown = (ev) => { if (ev.key === 'Enter') apply(); };
  }));
  const color = $('#sigColor', el);
  color.onmousedown = keepSel;
  color.oninput = () => { if (source) return; restoreSel(); document.execCommand('foreColor', false, color.value); keepSel(); };
  $('#sigImg', el).onclick = (e) => {
    if (source) return;
    keepSel();
    const p = openPopover(e.currentTarget, `<button class="opt" id="sigImgFile">${icon('image')}From a file on this computer…</button>
      <div class="ptitle">Or from a web address</div>
      <div class="custom" style="border:0"><input id="sigImgUrl" placeholder="https://example.com/logo.png"><button class="primary">Add</button></div>
      <small class="hint" style="display:block;padding:0 10px 8px;max-width:300px">Images from a file are sent with each email, so they always show. Web images may be hidden until the reader allows them.</small>`);
    $('#sigImgFile', p).onclick = () => { closePopover(); $('#sigFile', el).click(); };
    const url = $('#sigImgUrl', p);
    const add = () => {
      const u = sigUrl(url.value.trim(), true);
      if (!/^https?:/i.test(u)) return toast('Enter an image address that starts with https://', { error: true });
      closePopover();
      insertHtml(`<img src="${esc(u)}" alt="" style="max-width:${SIG_IMG_MAX.w}px">`);
    };
    $('.primary', p).onclick = add;
    url.onkeydown = (ev) => { if (ev.key === 'Enter') add(); };
  };
  $('#sigFile', el).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) insertImage(f); };
  // Click an image to resize or remove it.
  ed.addEventListener('click', (e) => {
    const img = e.target.closest('img');
    if (!img) return;
    const w0 = Number(img.getAttribute('width')) || img.naturalWidth || img.width;
    const h0 = Number(img.getAttribute('height')) || img.naturalHeight || img.height;
    const p = openPopover(img, `<div class="ptitle">Image size</div>
      ${[['Small', 0.5], ['Medium', 0.75], ['Large', 1]].map(([l, k]) => `<button class="opt" data-k="${k}">${l}</button>`).join('')}
      <button class="opt danger" id="sigImgDel">${icon('trash')}Remove image</button>`);
    // Sizes are relative to the size the image had when it was added (kept on the element).
    img.dataset.w = img.dataset.w || w0; img.dataset.h = img.dataset.h || h0;
    $$('[data-k]', p).forEach((b) => (b.onclick = () => {
      const k = Number(b.dataset.k);
      img.setAttribute('width', Math.round(img.dataset.w * k));
      img.setAttribute('height', Math.round(img.dataset.h * k));
      closePopover();
    }));
    $('#sigImgDel', p).onclick = () => { img.remove(); closePopover(); checkSize(); };
  });
  $('#sigSrc', el).onclick = () => {
    source = !source;
    if (source) { box.value = sanitizeSignature(ed.innerHTML); } else { ed.innerHTML = sanitizeSignature(box.value); }
    box.classList.toggle('hidden', !source);
    ed.classList.toggle('hidden', source);
    $('#sigSrc', el).classList.toggle('on', source);
    $('#sigHint', el).textContent = source ? 'Paste or edit HTML here. Scripts, forms and style sheets are removed when you save; inline styles are kept.' : 'Click an image to resize or remove it.';
    (source ? box : ed).focus();
  };
  box.addEventListener('input', checkSize);
  $('#sigSave', el).onclick = () => {
    if (!checkSize()) return;
    const out = current().replace(/\sdata-[wh]="[^"]*"/g, '');
    close();
    onSave(sigHasContent(out) ? out : '');
  };
  checkSize();
  setTimeout(() => {
    ed.focus();
    const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
  }, 0);
}

// The Signature part of Settings.
function renderSignatureSettings(box) {
  let target = box.dataset.target || 'default';
  if (target !== 'default' && !accountOf(target)) target = 'default';
  const c = sigConfig();
  const save = async (patch) => {
    const next = { ...sigConfig(), ...patch };
    S.settings = await api.setSettings({ signatures: next });
    renderSignatureSettings(box);
  };
  const preview = (html) => html
    ? `<div class="sig-paper sig-preview">${sanitizeSignature(html)}</div>`
    : '<div class="sig-empty">No signature yet.</div>';
  const accs = S.accounts.filter((a) => !a.demo || S.accounts.length === 1);
  const label = (a) => {
    const own = c.accounts[a.id];
    return `${a.email}: ${!own ? 'default signature' : own.mode === 'none' ? 'no signature' : 'its own signature'}`;
  };
  const own = target === 'default' ? null : c.accounts[target];
  const mode = target === 'default' ? 'default' : !own ? 'inherit' : own.mode;
  const html = target === 'default' ? c.default : own?.mode === 'own' ? own.html : '';
  box.innerHTML = `
    ${accs.length > 1 || target !== 'default' ? `<div class="field"><label>Signature for</label><select id="sSigFor">
      <option value="default"${target === 'default' ? ' selected' : ''}>Default (all accounts)</option>
      ${accs.map((a) => `<option value="${esc(a.id)}"${a.id === target ? ' selected' : ''}>${esc(label(a))}</option>`).join('')}
    </select></div>` : ''}
    ${target !== 'default' ? `<div class="field"><select id="sSigMode">
      <option value="inherit"${mode === 'inherit' ? ' selected' : ''}>Use the default signature</option>
      <option value="own"${mode === 'own' ? ' selected' : ''}>Use a different signature for this account</option>
      <option value="none"${mode === 'none' ? ' selected' : ''}>No signature for this account</option>
    </select></div>` : ''}
    ${mode === 'inherit' ? preview(c.default) : mode === 'none' ? '' : `${preview(html)}
      <div class="row sig-actions"><button class="secondary" id="sSigEdit">${html ? 'Edit signature…' : 'Create signature…'}</button>
      ${html ? '<button class="danger-link" id="sSigDel">Remove</button>' : ''}</div>`}
    <label class="check"><input type="checkbox" id="sSigReplies" ${c.replies ? 'checked' : ''}> Add the signature to replies and forwards</label>
    <label class="check"><input type="checkbox" id="sSigDashes" ${c.dashes ? 'checked' : ''}> Put a “--” line above the signature</label>`;
  box.dataset.target = target;
  const forSel = $('#sSigFor', box);
  if (forSel) forSel.onchange = () => { box.dataset.target = forSel.value; renderSignatureSettings(box); };
  const modeSel = $('#sSigMode', box);
  if (modeSel) modeSel.onchange = () => {
    const accounts = { ...c.accounts };
    if (modeSel.value === 'inherit') delete accounts[target];
    else accounts[target] = { mode: modeSel.value, html: accounts[target]?.html || (modeSel.value === 'own' ? c.default : '') };
    save({ accounts });
  };
  const setHtml = (h) => {
    if (target === 'default') return save({ default: h });
    save({ accounts: { ...c.accounts, [target]: { mode: 'own', html: h } } });
  };
  const edit = $('#sSigEdit', box);
  if (edit) edit.onclick = () => signatureEditor({
    title: target === 'default' ? 'Signature' : `Signature for ${accountOf(target).email}`,
    html,
    onSave: setHtml,
  });
  const del = $('#sSigDel', box);
  if (del) del.onclick = () => { if (confirm('Remove this signature?')) setHtml(''); };
  $('#sSigReplies', box).onchange = (e) => save({ replies: e.target.checked });
  $('#sSigDashes', box).onchange = (e) => save({ dashes: e.target.checked });
}

// Plain-text version of an email body: block elements (paragraphs, table rows, list items) start new lines.
const TEXT_BLOCKS = /^(DIV|P|TR|LI|TABLE|UL|OL|H[1-6]|BLOCKQUOTE|PRE|HR|CENTER)$/;
function htmlToText(html) {
  let out = '';
  const nl = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { out += n.textContent.replace(/[ \t\r\n]+/g, ' '); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = n.tagName;
      if (tag === 'BR') { out += '\n'; continue; }
      if (tag === 'IMG') { if (n.alt) out += n.alt; continue; }
      if (tag === 'STYLE' || tag === 'SCRIPT') continue;
      const block = TEXT_BLOCKS.test(tag);
      if (block) nl();
      walk(n);
      if (tag === 'TD' || tag === 'TH') out += '  ';
      if (block) nl();
    }
  };
  walk(inertFragment(html));
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function buildReply(kind) {
  const { msg: m, body } = S.current;
  const acc = accountOf(m.accountId);
  const me = (acc?.email || '').toLowerCase();
  const strip = (s) => s.replace(/^((re|fwd?|aw|wg)\s*:\s*)+/i, '');
  const base = strip(m.subject || '');
  const text = body?.text || (body?.html ? htmlToText(body.html) : m.snippet || '');
  const quoted = esc(text).replace(/\n/g, '<br>');
  const draft = { accountId: m.accountId, inReplyTo: m.messageId, references: [...(body?.references || []), m.messageId].filter(Boolean), replyToUid: m.uid, replyToFolder: m.folder };
  if (kind === 'forward') {
    return {
      accountId: m.accountId,
      to: '', cc: '',
      subject: `Fwd: ${base}`,
      quoteHtml: `<br><div>---------- Forwarded message ----------<br>From: ${esc(fmtAddrs([m.from]))}<br>Date: ${esc(fmtFull(m.date))}<br>Subject: ${esc(m.subject)}<br>To: ${esc(fmtAddrs(m.to))}</div><br><div>${quoted}</div>`,
    };
  }
  const replyTarget = body?.replyTo?.length ? body.replyTo : [m.from];
  let to = replyTarget.filter((a) => a.address !== me);
  if (!to.length) to = m.to; // replying to own sent mail
  let cc = [];
  if (kind === 'replyAll') {
    const seen = new Set([me, ...to.map((a) => a.address)]);
    for (const a of [...(m.to || []), ...(m.cc || [])]) {
      if (!seen.has(a.address)) { seen.add(a.address); cc.push(a); }
    }
  }
  return {
    ...draft,
    to: fmtAddrs(to),
    cc: fmtAddrs(cc),
    subject: /^re:/i.test(m.subject || '') ? m.subject : `Re: ${base}`,
    quoteHtml: `<br><div>On ${esc(fmtFull(m.date))}, ${esc(senderName(m.from))} wrote:</div><blockquote>${quoted}</blockquote>`,
    aiEmail: emailForAI(),
  };
}

let pendingSend = null;
function queueSend(accountId, msg, sendAt, reopen) {
  if (sendAt) {
    api.send({ accountId, msg, sendAt })
      .then(() => { toast(`Scheduled for ${fmtWhen(sendAt)}`); refreshCounts(); if (S.view === 'scheduled') load({ quiet: true }); })
      .catch((e) => { toast(e.message, { error: true }); reopen && reopen(); });
    return;
  }
  // Undo send: hold for 5 seconds.
  let cancelled = false;
  const closeToast = toast('Sending…', {
    action: 'Undo', timeout: 5000,
    onAction: () => { cancelled = true; reopen && reopen(); },
  });
  pendingSend = setTimeout(async () => {
    if (cancelled) return;
    closeToast();
    try {
      await api.send({ accountId, msg });
      toast('Message sent');
      if (msg.replyToUid) {
        const m = S.messages.find((x) => x.uid === msg.replyToUid && x.folder === msg.replyToFolder && x.accountId === accountId);
        if (m) { m.answered = true; renderList(); }
      }
      if (S.view === 'sent') load({ quiet: true });
    } catch (e) {
      toast(`Send failed: ${e.message}`, { error: true, timeout: 8000, action: 'Edit', onAction: reopen });
    }
  }, 5000);
}

function openComposer(opts = {}) {
  const accs = S.accounts;
  if (!accs.length) return addAccountModal();
  const accountId = opts.accountId || S.accountFilter || accs[0].id;
  const attachments = [...(opts.attachments || [])];
  const showCc = !!(opts.cc || opts.bcc);
  const { el, close } = openModal(
    `<div class="modal-head"><h2>${esc(opts.subject ? opts.subject : 'New message')}</h2><button class="icon-btn" data-close title="Discard (Esc)">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="cfield"><label>From</label><select id="cFrom">${accs.map((a) => `<option value="${esc(a.id)}"${a.id === accountId ? ' selected' : ''}>${esc(a.name ? `${a.name} <${a.email}>` : a.email)}</option>`).join('')}</select></div>
      <div class="cfield"><label>To</label><input id="cTo" value="${esc(opts.to || '')}" placeholder="name@example.com, …" autocomplete="off"><button class="toggle" id="cCcToggle">Cc/Bcc</button></div>
      <div class="cfield ${showCc ? '' : 'hidden'}" id="cCcRow"><label>Cc</label><input id="cCc" value="${esc(opts.cc || '')}"></div>
      <div class="cfield ${showCc ? '' : 'hidden'}" id="cBccRow"><label>Bcc</label><input id="cBcc" value="${esc(opts.bcc || '')}"></div>
      <div class="cfield"><label>Subject</label><input id="cSubject" value="${esc(opts.subject || '')}"></div>
      <div class="editor-tools">
        <button data-cmd="bold" title="Bold (${kb('Ctrl+B')})">${icon('bold')}</button>
        <button data-cmd="italic" title="Italic (${kb('Ctrl+I')})">${icon('italic')}</button>
        <button data-cmd="underline" title="Underline (${kb('Ctrl+U')})">${icon('underline')}</button>
        <button data-cmd="insertUnorderedList" title="Bullet list">${icon('list')}</button>
        <button data-cmd="createLink" title="Insert link">${icon('link')}</button>
        <button id="cAttach" title="Attach files">${icon('paperclip')}</button>
        ${aiOn() ? `<button id="cClaude" class="ai-tool" data-popover-anchor title="Write with Claude">${icon('sparkles')}<span>Claude</span></button>` : ''}
      </div>
      <div class="editor" id="cBody" contenteditable="true" data-placeholder="Write your message…"></div>
      <div class="compose-atts" id="cAtts"></div>
    </div>
    <div class="modal-foot">
      <span class="form-error" id="cErr"></span>
      <small style="color:var(--text-3)">${kb('Ctrl+Enter')} to send</small>
      <div class="split"><button class="primary" id="cSend">${'Send'}</button><button class="primary" id="cLater" data-popover-anchor title="Send later">${icon('sendLater', 16)}</button></div>
    </div>`,
    { cls: 'composer' }
  );
  const ed = $('#cBody', el);
  // The editable body is the user's text, followed by a tail holding the signature and quoted message.
  const isReply = !!(opts.quoteHtml || opts.inReplyTo);
  const tailHtml = opts.fromScheduled ? '' : signatureHTML(accountId, { reply: isReply }) + (opts.quoteHtml || '');
  ed.innerHTML = `<div>${opts.bodyHtml || '<br>'}</div>` + (tailHtml ? `<div class="sm-tail">${tailHtml}</div>` : '');
  const userNodes = () => { const out = []; for (const n of ed.childNodes) { if (n.classList?.contains('sm-tail')) break; out.push(n); } return out; };
  const userText = () => { const d = document.createElement('div'); userNodes().forEach((n) => d.appendChild(n.cloneNode(true))); return htmlToText(d.innerHTML); };
  const setUserHtml = (html) => {
    userNodes().forEach((n) => ed.removeChild(n));
    const holder = document.createElement('div');
    holder.innerHTML = html || '<div><br></div>';
    ed.prepend(...holder.childNodes);
  };
  // Switching the From account swaps in that account's signature.
  $('#cFrom', el).addEventListener('change', (e) => {
    const next = signatureHTML(e.target.value, { reply: isReply });
    const cur = ed.querySelector('.sm-sig, .signature');
    if (cur) {
      if (next) cur.outerHTML = next; else cur.remove();
    } else if (next) {
      let tail = ed.querySelector('.sm-tail');
      if (!tail) { tail = document.createElement('div'); tail.className = 'sm-tail'; ed.appendChild(tail); }
      tail.insertAdjacentHTML('afterbegin', next);
    }
  });
  const claudeBtn = $('#cClaude', el);
  let aiReq = null;
  const runClaude = async (kind, payload) => {
    const before = userNodes().map((n) => n.outerHTML ?? esc(n.textContent)).join('');
    let text = '';
    ed.contentEditable = 'false';
    ed.classList.add('ai-writing');
    claudeBtn.innerHTML = `${icon('x')}<span>Stop</span>`;
    aiReq = aiStream(kind, payload, (t) => { text += t; setUserHtml(textToHtml(text) + '<div class="ai-caret"></div>'); });
    try {
      const final = await aiReq.promise;
      const out = final ?? text;
      setUserHtml(out.trim() ? textToHtml(out) : before);
      if (final != null) toast('Claude updated your draft', { action: 'Undo', onAction: () => setUserHtml(before), timeout: 6000 });
    } catch (e) {
      setUserHtml(before);
      toast(e.message, { error: true, timeout: 7000 });
    } finally {
      aiReq = null;
      ed.contentEditable = 'true';
      ed.classList.remove('ai-writing');
      claudeBtn.innerHTML = `${icon('sparkles')}<span>Claude</span>`;
      ed.focus();
    }
  };
  const claudeMenu = () => {
    if (aiReq) { aiReq.cancel(); return; }
    const hasDraft = !!userText().trim();
    const p = openPopover(claudeBtn, `
      <div class="ptitle">${opts.aiEmail ? 'Reply with Claude' : 'Write with Claude'}</div>
      <div class="ai-prompt"><textarea rows="3" placeholder="${opts.aiEmail ? 'e.g. Say yes to Thursday and ask for the agenda' : 'e.g. Ask the team for their Q1 priorities by Friday'}"></textarea>
        <button class="primary" id="aiWrite">${hasDraft ? 'Rewrite' : 'Write'}</button></div>
      ${hasDraft ? `<div class="ptitle">Edit my draft</div>
        <button class="opt" data-mode="improve">Improve writing</button>
        <button class="opt" data-mode="shorter">Make shorter</button>
        <button class="opt" data-mode="formal">More formal</button>
        <button class="opt" data-mode="friendly">Friendlier</button>
        <button class="opt" data-mode="fix">Fix spelling &amp; grammar</button>` : ''}`);
    p.classList.add('ai-pop');
    const ta = $('textarea', p);
    setTimeout(() => ta.focus(), 0);
    const write = () => {
      const instruction = ta.value.trim();
      if (!instruction) return ta.focus();
      closePopover();
      runClaude('draft', { instruction, email: opts.aiEmail, draft: userText(), me: meFor($('#cFrom', el).value) });
    };
    $('#aiWrite', p).onclick = write;
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); write(); } };
    $$('[data-mode]', p).forEach((b) => (b.onclick = () => { closePopover(); runClaude('rewrite', { mode: b.dataset.mode, draft: userText() }); }));
  };
  if (claudeBtn) claudeBtn.onclick = claudeMenu;

  const renderAtts = () => {
    $('#cAtts', el).innerHTML = attachments
      .map((a, i) => `<span class="att">${icon('paperclip', 14)}<span class="nm">${esc(a.filename)}</span><span class="sz">${fmtSize(a.size || 0)}</span><button data-rm="${i}" title="Remove">${icon('x', 14)}</button></span>`)
      .join('');
    $$('[data-rm]', el).forEach((b) => (b.onclick = () => { attachments.splice(Number(b.dataset.rm), 1); renderAtts(); }));
  };
  renderAtts();

  $('#cCcToggle', el).onclick = () => { $('#cCcRow', el).classList.toggle('hidden'); $('#cBccRow', el).classList.toggle('hidden'); };
  const allRecipients = () => ['#cTo', '#cCc', '#cBcc'].map((x) => $(x, el).value).join(',');
  ['#cTo', '#cCc', '#cBcc'].forEach((x) => attachContactAutocomplete($(x, el), allRecipients));
  $$('[data-cmd]', el).forEach(
    (b) => (b.onmousedown = (e) => {
      e.preventDefault();
      const cmd = b.dataset.cmd;
      if (cmd === 'createLink') {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) return toast('Select some text first, then add a link');
        const range = sel.getRangeAt(0);
        const p = openPopover(b, `<div class="ptitle">Link URL</div><div class="custom" style="border:0"><input id="linkUrl" placeholder="https://"><button class="primary">Add</button></div>`);
        const input = $('#linkUrl', p);
        input.focus();
        const apply = () => {
          let url = input.value.trim();
          if (!url) return;
          if (!/^(https?|mailto):/i.test(url)) url = 'https://' + url;
          closePopover();
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('createLink', false, url);
        };
        $('.primary', p).onclick = apply;
        input.onkeydown = (ev) => { if (ev.key === 'Enter') apply(); };
        return;
      }
      document.execCommand(cmd);
    })
  );
  $('#cAttach', el).onclick = async () => { attachments.push(...(await api.pickAttachments())); renderAtts(); };

  const collect = () => {
    const to = $('#cTo', el).value.trim();
    if (!to || !/@/.test(to)) { $('#cErr', el).textContent = 'Add at least one recipient'; $('#cTo', el).focus(); return null; }
    const html = ed.innerHTML;
    return {
      accountId: $('#cFrom', el).value,
      msg: {
        to,
        cc: $('#cCc', el).value.trim(),
        bcc: $('#cBcc', el).value.trim(),
        subject: $('#cSubject', el).value.trim(),
        html: `<div style="font-family:system-ui,sans-serif;font-size:14px">${html}</div>`,
        text: htmlToText(html),
        attachments,
        inReplyTo: opts.inReplyTo,
        references: opts.references,
        replyToUid: opts.replyToUid,
        replyToFolder: opts.replyToFolder,
      },
    };
  };
  const reopenWith = (c) => () =>
    openComposer({ ...opts, accountId: c.accountId, to: c.msg.to, cc: c.msg.cc, bcc: c.msg.bcc, subject: c.msg.subject, attachments: c.msg.attachments, bodyHtml: ed.innerHTML, quoteHtml: '', fromScheduled: true });
  const send = (sendAt) => {
    if (aiReq) return toast('Wait for Claude to finish, or press Stop');
    const c = collect();
    if (!c) return;
    close();
    queueSend(c.accountId, c.msg, sendAt, reopenWith(c));
  };
  $('#cSend', el).onclick = () => send(null);
  $('#cLater', el).onclick = (e) => pickTime(e.currentTarget, 'send', (ts) => send(ts));
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(null); }
  });
  setTimeout(() => {
    if (opts.openClaude && claudeBtn) return claudeMenu();
    if (!opts.to) $('#cTo', el).focus();
    else {
      ed.focus();
      const r = document.createRange();
      r.setStart(ed, 0);
      r.collapse(true);
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
    }
  }, 0);
}

/* ---------- contacts ---------- */
const fmtContact = (c) => {
  const name = (c.name || '').replace(/"/g, '').trim();
  if (!name) return c.email;
  return /[,;<>@()\[\]:\\.]/.test(name) ? `"${name}" <${c.email}>` : `${name} <${c.email}>`;
};
const emailsIn = (text) => (String(text).match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || []).map((e) => e.toLowerCase());
const foldText = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Suggest contacts while typing in a recipients field. With nothing typed yet it lists your frequent contacts.
function attachContactAutocomplete(input, allFieldsText) {
  let pop = null;
  let items = [];
  let active = -1;
  let seq = 0;
  let timer = null;
  const tokenRange = () => {
    const v = input.value;
    const pos = input.selectionStart ?? v.length;
    const before = v.slice(0, pos);
    const start = Math.max(before.lastIndexOf(','), before.lastIndexOf(';')) + 1;
    const next = v.slice(pos).search(/[,;]/);
    const end = next < 0 ? v.length : pos + next;
    return { start, end, token: v.slice(start, end).trim() };
  };
  const close = () => { pop?.remove(); pop = null; items = []; active = -1; };
  const paint = () => pop && $$('.ac-item', pop).forEach((x, i) => x.classList.toggle('active', i === active));
  const place = () => {
    const r = input.getBoundingClientRect();
    pop.style.left = `${Math.min(r.left, innerWidth - pop.offsetWidth - 10)}px`;
    pop.style.minWidth = `${Math.min(Math.max(r.width, 300), 440)}px`;
    const below = r.bottom + 4;
    pop.style.top = `${below + pop.offsetHeight > innerHeight - 8 ? Math.max(8, r.top - pop.offsetHeight - 4) : below}px`;
  };
  const render = (header) => {
    if (!items.length) return close();
    if (!pop) {
      pop = document.createElement('div');
      pop.className = 'ac-pop';
      pop.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the field
      document.body.appendChild(pop);
    }
    pop.innerHTML =
      (header ? `<div class="ac-head">${header}</div>` : '') +
      items
        .map(
          (c, i) => `<div class="ac-item${i === active ? ' active' : ''}" data-i="${i}">
            <span class="avatar sm" style="background:${colorFor(c.email)}">${esc(initials({ name: c.name, address: c.email }))}</span>
            <span class="ac-text"><span class="ac-name">${esc(c.name || c.email)}${c.favorite ? `<span class="ac-fav">${icon('star', 12)}</span>` : ''}</span>${c.name ? `<span class="ac-email">${esc(c.email)}</span>` : ''}</span>
          </div>`
        )
        .join('');
    $$('.ac-item', pop).forEach((x) => {
      x.onclick = () => pick(items[x.dataset.i]);
      // mousemove, not mouseenter: a list opening under a resting pointer shouldn't pick that row.
      x.onmousemove = () => { if (active !== Number(x.dataset.i)) { active = Number(x.dataset.i); paint(); } };
    });
    place();
  };
  const update = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (document.activeElement !== input) return close();
      const { token } = tokenRange();
      const my = ++seq;
      let res;
      try {
        res = await api.contactsSearch({ q: token, limit: token ? 8 : 6, exclude: emailsIn(allFieldsText()) });
      } catch {
        return close();
      }
      if (my !== seq || document.activeElement !== input) return;
      items = res;
      active = token ? 0 : -1;
      render(token ? '' : 'Frequent contacts');
    }, 60);
  };
  const pick = (c) => {
    const { start, end } = tokenRange();
    const v = input.value;
    const insert = (start > 0 ? ' ' : '') + fmtContact(c) + ', ';
    const after = v.slice(end).replace(/^\s*[,;]\s*/, '');
    input.value = v.slice(0, start) + insert + after;
    const caret = start + insert.length;
    input.setSelectionRange(caret, caret);
    close();
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', update);
  input.addEventListener('click', update);
  input.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(); });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 120));
  input.addEventListener('keydown', (e) => {
    if (!pop) {
      if (e.key === 'ArrowDown') { e.preventDefault(); update(); }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length + (active < 0 && e.key === 'ArrowUp' ? 1 : 0)) % items.length;
      paint();
    } else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
      if (active >= 0) { e.preventDefault(); e.stopPropagation(); pick(items[active]); } else close();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // close the list, not the composer
      close();
    }
  });
}

function searchFor(text) {
  setView('inbox');
  $('#searchInput').value = text;
  S.search = text;
  renderNav();
  load();
}

// The Contacts window: everyone you've emailed or who has written to you, plus contacts you've added.
async function contactsModal() {
  let all = [];
  let filter = 'all';
  let sort = 'freq';
  let editing = null;
  const { el, close } = openModal(
    `<div class="modal-head"><h2>Contacts</h2><span class="ct-count" id="ctCount"></span>
       <button class="secondary ct-add-btn" id="ctAddBtn">${icon('plus', 15)}Add contact</button>
       <button class="icon-btn" data-close>${icon('x')}</button></div>
     <div class="modal-body ct-body">
       <form class="ct-add hidden" id="ctAdd">
         <input id="ctAddName" placeholder="Name" autocomplete="off">
         <input id="ctAddEmail" placeholder="name@example.com" autocomplete="off">
         <button class="primary" type="submit">Save</button><button class="secondary" type="button" id="ctAddCancel">Cancel</button>
       </form>
       <div class="ct-tools">
         <div class="ct-search">${icon('search', 16)}<input id="ctSearch" placeholder="Search contacts" autocomplete="off" data-autofocus></div>
         <div class="seg"><button data-f="all" class="on">All</button><button data-f="fav">${icon('star', 13)}Favorites</button></div>
         <select id="ctSort"><option value="freq">Most contacted</option><option value="name">Name</option><option value="recent">Recent</option></select>
       </div>
       <div class="ct-list" id="ctList"><div class="ct-empty">Loading…</div></div>
     </div>`,
    { cls: 'contacts-modal' }
  );
  const fmtLast = (t) => (t ? fmtDate(new Date(t).toISOString()) : '');
  const statLine = (c) =>
    [c.sent ? `You wrote ${c.sent}×` : '', c.recv ? `They wrote ${c.recv}×` : '', c.last ? `Last ${fmtLast(c.last)}` : '', !c.sent && !c.recv ? 'Added by you' : '']
      .filter(Boolean)
      .join(' · ');
  const reload = async () => {
    all = await api.contacts();
    draw();
  };
  const draw = () => {
    const q = foldText($('#ctSearch', el).value.trim());
    let list = all.filter((c) => (filter === 'fav' ? c.favorite : true) && (!q || q.split(/\s+/).every((t) => foldText(`${c.name} ${c.email}`).includes(t))));
    if (sort === 'name') list = [...list].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
    else if (sort === 'recent') list = [...list].sort((a, b) => (b.last || 0) - (a.last || 0));
    $('#ctCount', el).textContent = all.length ? `${all.length}` : '';
    const shown = list.slice(0, 300);
    const box = $('#ctList', el);
    if (!all.length) {
      box.innerHTML = `<div class="ct-empty"><div class="big">👥</div>No contacts yet. People you email, and people who email you, show up here automatically.</div>`;
      return;
    }
    if (!list.length) {
      box.innerHTML = `<div class="ct-empty">${filter === 'fav' && !q ? 'No favorites yet. Click the ☆ next to someone to add them. Favorites come first in suggestions.' : 'No matching contacts.'}</div>`;
      return;
    }
    box.innerHTML =
      shown
        .map((c) =>
          editing === c.email
            ? `<form class="ct-row editing" data-email="${esc(c.email)}">
                 <span class="avatar" style="background:${colorFor(c.email)}">${esc(initials({ name: c.name, address: c.email }))}</span>
                 <div class="ct-edit"><input name="name" value="${esc(c.name)}" placeholder="Name"><input name="email" value="${esc(c.email)}" placeholder="Email"></div>
                 <div class="ct-actions"><button class="primary" type="submit">Save</button><button class="secondary" type="button" data-a="cancel">Cancel</button></div>
               </form>`
            : `<div class="ct-row" data-email="${esc(c.email)}">
                 <span class="avatar" style="background:${colorFor(c.email)}">${esc(initials({ name: c.name, address: c.email }))}</span>
                 <div class="ct-main"><div class="ct-name">${esc(c.name || c.email)}</div>${c.name ? `<div class="ct-email">${esc(c.email)}</div>` : ''}<div class="ct-stats">${esc(statLine(c))}</div></div>
                 <div class="ct-actions">
                   <button class="ct-star${c.favorite ? ' on' : ''}" data-a="fav" title="${c.favorite ? 'Remove from favorites' : 'Add to favorites'}">${icon('star', 17)}</button>
                   <button data-a="write" title="Write to ${esc(c.name || c.email)}">${icon('send', 17)}</button>
                   <button data-a="find" title="Find emails">${icon('search', 17)}</button>
                   <button data-a="edit" title="Edit">${icon('edit', 17)}</button>
                   <button data-a="del" title="Remove">${icon('trash', 17)}</button>
                 </div>
               </div>`
        )
        .join('') + (list.length > shown.length ? `<div class="ct-empty">Showing ${shown.length} of ${list.length}. Search to find others.</div>` : '');
    $$('.ct-row', box).forEach((row) => {
      const c = all.find((x) => x.email === row.dataset.email);
      if (row.tagName === 'FORM') {
        $('input[name=name]', row).focus();
        row.onsubmit = async (e) => {
          e.preventDefault();
          try {
            await api.saveContact({ original: c.email, email: $('input[name=email]', row).value, name: $('input[name=name]', row).value });
            editing = null;
            await reload();
          } catch (err) {
            toast(err.message, { error: true });
          }
        };
        $('[data-a=cancel]', row).onclick = () => { editing = null; draw(); };
        row.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); editing = null; draw(); } };
        return;
      }
      row.ondblclick = (e) => { if (!e.target.closest('button')) { editing = c.email; draw(); } };
      $$('[data-a]', row).forEach((b) => (b.onclick = async () => {
        const a = b.dataset.a;
        try {
          if (a === 'fav') {
            const r = await api.saveContact({ email: c.email, favorite: !c.favorite });
            Object.assign(c, r);
            draw();
          } else if (a === 'write') {
            close();
            openComposer({ to: fmtContact(c) });
          } else if (a === 'find') {
            close();
            searchFor(c.email);
          } else if (a === 'edit') {
            editing = c.email;
            draw();
          } else if (a === 'del') {
            const before = await api.removeContact(c.email);
            all = all.filter((x) => x !== c);
            draw();
            toast(`Removed ${c.name || c.email}`, { action: 'Undo', onAction: async () => { await api.restoreContact(before); reload(); } });
          }
        } catch (err) {
          toast(err.message, { error: true });
        }
      }));
    });
  };
  $('#ctSearch', el).oninput = draw;
  $('#ctSearch', el).focus();
  $('#ctSort', el).onchange = (e) => { sort = e.target.value; draw(); };
  $$('.seg [data-f]', el).forEach((b) => (b.onclick = () => {
    filter = b.dataset.f;
    $$('.seg [data-f]', el).forEach((x) => x.classList.toggle('on', x === b));
    draw();
  }));
  const addForm = $('#ctAdd', el);
  $('#ctAddBtn', el).onclick = () => { addForm.classList.remove('hidden'); $('#ctAddName', el).focus(); };
  $('#ctAddCancel', el).onclick = () => addForm.classList.add('hidden');
  addForm.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const c = await api.saveContact({ email: $('#ctAddEmail', el).value, name: $('#ctAddName', el).value });
      addForm.reset();
      addForm.classList.add('hidden');
      toast(`Saved ${c.name || c.email}`);
      await reload();
    } catch (err) {
      toast(err.message, { error: true });
    }
  };
  try {
    await reload();
  } catch (e) {
    $('#ctList', el).innerHTML = `<div class="ct-empty">${esc(e.message)}</div>`;
  }
}

/* ---------- ask Claude about the inbox ---------- */
function askModal() {
  if (!aiOn()) return toast('Turn on Claude in Settings first');
  const msgs = S.messages.filter((m) => !m.scheduledId).slice(0, 300);
  const where = S.search ? `search results for “${S.search}”` : viewTitle();
  let req = null;
  const { el } = openModal(`
    <div class="modal-head"><h2>${icon('sparkles', 17)} Ask Claude</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <p class="help">Claude reads the sender, subject and preview of the ${msgs.length} emails in <b>${esc(where)}</b> (not the full messages).</p>
      <div class="qr-chips">
        <button class="chip" data-q="What needs a reply from me?">What needs a reply from me?</button>
        <button class="chip" data-q="Summarize what's new today.">What's new today?</button>
        <button class="chip" data-q="Are there any deadlines or meetings mentioned?">Deadlines &amp; meetings</button>
      </div>
      <div class="qr-box"><textarea id="askQ" rows="2" placeholder="Ask anything about these emails…"></textarea>
        <button class="send-icon-btn" id="askGo">${icon('send', 16)}</button></div>
      <div id="askOut" class="ai-answer hidden"></div>
    </div>`, { onClose: () => req?.cancel() });
  const q = $('#askQ', el);
  const out = $('#askOut', el);
  const go = async () => {
    const question = q.value.trim();
    if (!question || !msgs.length) return;
    req?.cancel();
    let text = '';
    out.classList.remove('hidden', 'error');
    out.innerHTML = '<span class="ai-dots"></span>';
    req = aiStream('ask', {
      question,
      messages: msgs.map((m) => ({ date: fmtFull(m.date), from: senderName(m.from), subject: m.subject, snippet: m.snippet, seen: m.seen, flagged: m.flagged })),
    }, (t) => { text += t; out.textContent = text; });
    try {
      const final = await req.promise;
      if (final != null) out.textContent = final;
    } catch (e) {
      out.classList.add('error');
      out.textContent = e.message;
    }
  };
  $('#askGo', el).onclick = go;
  q.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } };
  $$('[data-q]', el).forEach((c) => (c.onclick = () => { q.value = c.dataset.q; go(); }));
  setTimeout(() => q.focus(), 0);
}

/* ---------- accounts & settings ---------- */
function addAccountModal() {
  const presets = S.presets;
  let provider = 'gmail';
  const { el, close } = openModal(`
    <div class="modal-head"><h2>Add an email account</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="providers">${Object.entries(presets).map(([k, p]) => `<button class="provider${k === provider ? ' active' : ''}" data-p="${k}">${esc(p.label)}</button>`).join('')}</div>
      <div id="aGoogle" class="google-box">
        <button class="google-btn" id="aGoogleBtn">${icon('google')}<span>Sign in with Google</span></button>
        <div id="aGoogleSetup" class="hidden">
          <p class="help">Google sign-in needs an OAuth client ID from your own Google Cloud project (one-time setup, see the README). Paste it here:</p>
          <div class="field"><label>OAuth client ID</label><input id="aGid" placeholder="1234-abc.apps.googleusercontent.com"></div>
          <div class="field"><label>Client secret</label><input id="aGsecret" type="password"></div>
        </div>
        <div class="or"><span>or use an app password</span></div>
      </div>
      <div class="help" id="aHelp"></div>
      <div class="field"><label>Your name</label><input id="aName" placeholder="Alex Rivera"></div>
      <div class="field"><label>Email address</label><input id="aEmail" type="email" placeholder="you@example.com"></div>
      <div class="field"><label>Password / app password</label><input id="aPass" type="password"></div>
      <details id="aAdv"><summary>Server settings</summary>
        <div class="field"><label>Username (if different from email)</label><input id="aUser"></div>
        <div class="row"><div class="field"><label>IMAP server</label><input id="aImapHost"></div><div class="field narrow"><label>Port</label><input id="aImapPort"></div></div>
        <label class="check"><input type="checkbox" id="aImapSecure"> IMAP uses SSL/TLS</label>
        <div class="row"><div class="field"><label>SMTP server</label><input id="aSmtpHost"></div><div class="field narrow"><label>Port</label><input id="aSmtpPort"></div></div>
        <label class="check"><input type="checkbox" id="aSmtpSecure"> SMTP uses SSL/TLS (off = STARTTLS)</label>
      </details>
    </div>
    <div class="modal-foot"><span class="form-error" id="aErr"></span><button class="secondary" data-close>Cancel</button><button class="primary" id="aSave">Add account</button></div>`);
  const fill = () => {
    const p = presets[provider];
    $('#aHelp', el).textContent = p.help;
    $('#aImapHost', el).value = p.imap.host;
    $('#aImapPort', el).value = p.imap.port;
    $('#aImapSecure', el).checked = p.imap.secure;
    $('#aSmtpHost', el).value = p.smtp.host;
    $('#aSmtpPort', el).value = p.smtp.port;
    $('#aSmtpSecure', el).checked = p.smtp.secure;
    $('#aAdv', el).open = provider === 'custom';
    $('#aGoogle', el).classList.toggle('hidden', provider !== 'gmail');
    $('#aGoogleSetup', el).classList.toggle('hidden', !!S.secretsStatus.googleClientId);
    $$('.provider', el).forEach((b) => b.classList.toggle('active', b.dataset.p === provider));
  };
  $$('.provider', el).forEach((b) => (b.onclick = () => { provider = b.dataset.p; fill(); }));
  $('#aGoogleBtn', el).onclick = () => googleSignIn(el, close, $('#aEmail', el).value.trim());
  $('#aEmail', el).addEventListener('change', () => {
    if (provider !== 'custom') return;
    const domain = $('#aEmail', el).value.split('@')[1];
    if (domain && !$('#aImapHost', el).value) { $('#aImapHost', el).value = `imap.${domain}`; $('#aSmtpHost', el).value = `smtp.${domain}`; }
  });
  fill();
  setTimeout(() => $('#aName', el).focus(), 0);
  $('#aSave', el).onclick = async () => {
    const email = $('#aEmail', el).value.trim();
    const pass = $('#aPass', el).value;
    const err = $('#aErr', el);
    if (!email || !pass) { err.textContent = 'Email and password are required'; return; }
    const cfg = {
      provider,
      name: $('#aName', el).value.trim(),
      email,
      user: $('#aUser', el).value.trim() || email,
      pass,
      imap: { host: $('#aImapHost', el).value.trim(), port: Number($('#aImapPort', el).value), secure: $('#aImapSecure', el).checked },
      smtp: { host: $('#aSmtpHost', el).value.trim(), port: Number($('#aSmtpPort', el).value), secure: $('#aSmtpSecure', el).checked },
    };
    const btn = $('#aSave', el);
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    err.textContent = '';
    try {
      const acc = await api.addAccount(cfg);
      S.accounts.push(acc);
      close();
      $('#welcome').classList.add('hidden');
      toast(`Added ${acc.email}`);
      setView('inbox');
    } catch (e) {
      err.textContent = e.message;
      btn.disabled = false;
      btn.textContent = 'Add account';
    }
  };
}

async function googleSignIn(el, close, loginHint) {
  const err = $('#aErr', el) || $('#sGErr', el);
  const btn = $('#aGoogleBtn', el) || $('#sGBtn', el);
  const gid = $('#aGid', el)?.value.trim();
  const gsec = $('#aGsecret', el)?.value.trim();
  if (gid) S.settings = await api.setSettings({ googleClientId: gid });
  if (gsec) S.secretsStatus = await api.setSecrets({ googleClientSecret: gsec });
  if (!S.settings.googleClientId && !S.secretsStatus.googleClientId) {
    $('#aGoogleSetup', el)?.classList.remove('hidden');
    if (err) err.textContent = 'Add your Google OAuth client ID first';
    return;
  }
  const label = btn.querySelector('span');
  label.textContent = 'Waiting for Google in your browser…';
  btn.disabled = true;
  if (err) err.textContent = '';
  const cancelToast = toast('Finish signing in in your browser', { action: 'Cancel', onAction: () => api.googleCancel(), timeout: 300000 });
  try {
    const acc = await api.googleSignIn({ loginHint: loginHint || undefined });
    cancelToast();
    S.secretsStatus.googleClientId = true;
    if (acc.reconnected) {
      S.accounts = S.accounts.map((a) => (a.id === acc.id ? acc : a));
      toast(`Reconnected ${acc.email}`);
    } else {
      S.accounts.push(acc);
      toast(`Added ${acc.email}`);
    }
    close();
    $('#welcome').classList.add('hidden');
    setView('inbox');
  } catch (e) {
    cancelToast();
    if (err) err.textContent = e.message;
    else toast(e.message, { error: true });
    label.textContent = 'Sign in with Google';
    btn.disabled = false;
  }
}

function settingsModal() {
  const st = S.settings;
  const { el } = openModal(`
    <div class="modal-head"><h2>Settings</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <div class="settings-section"><h3>Accounts</h3>
        <div id="sAccs"></div>
        <button class="secondary" id="sAdd" style="margin-top:10px">+ Add account</button>
      </div>
      <div class="settings-section"><h3>General</h3>
        <label class="check"><input type="checkbox" id="sSmart" ${st.smartInbox !== false ? 'checked' : ''}> Smart Inbox (group People, Notifications, Newsletters)</label>
        <label class="check"><input type="checkbox" id="sNotif" ${st.notifications ? 'checked' : ''}> Desktop notifications for new mail from people</label>
        <label class="check"><input type="checkbox" id="sImgs" ${st.loadRemoteImages ? 'checked' : ''}> Load remote images automatically</label>
        <div class="field"><label>Theme</label><select id="sTheme">${['system', 'light', 'dark'].map((t) => `<option ${st.theme === t ? 'selected' : ''} value="${t}">${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></div>
      </div>
      <div class="settings-section"><h3>Updates</h3><div id="sUpd"></div></div>
      <div class="settings-section"><h3>Claude</h3>
        <label class="check"><input type="checkbox" id="sAi" ${st.aiEnabled !== false ? 'checked' : ''}> Turn on Claude features (summaries, reply suggestions, writing help, Ask Claude)</label>
        <div class="field"><label>Anthropic API key</label>
          <div class="row"><input id="sKey" type="password" placeholder="${S.secretsStatus.claudeKey ? '•••••••• saved (type to replace)' : S.secretsStatus.claudeEnvKey ? 'Using ANTHROPIC_API_KEY from your environment' : 'sk-ant-…'}">
          <button class="secondary narrow" id="sKeyTest" style="flex:0 0 auto">Test</button></div>
          <small class="hint" id="sKeyMsg">Get a key at platform.claude.com → API keys. It’s stored encrypted in your keyring. Emails you ask Claude about are sent to Anthropic.</small></div>
        <div class="row">
          <div class="field"><label>Model</label><select id="sModel">${[['claude-opus-5-5', 'Claude Opus 5.5 (best)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (faster)'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (fastest, cheapest)']]
            .map(([v, l]) => `<option value="${v}" ${st.aiModel === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
        <label class="check"><input type="checkbox" id="sAuto" ${st.aiAutoSummary ? 'checked' : ''}> Summarize emails from people automatically when I open them</label>
      </div>
      <div class="settings-section"><h3>Claude connector</h3>
        <label class="check"><input type="checkbox" id="sConn" ${st.connectorEnabled ? 'checked' : ''}> Let Claude apps on this computer use LiteMail (Claude Code, Claude Desktop)</label>
        <small class="hint">Claude can then list, search and read your email, look up contacts, archive and move messages, and write drafts that open here for you to review. It only works while LiteMail is open, and only from this computer.</small>
        <div id="sConnBody"></div>
      </div>
      <div class="settings-section"><h3>Google sign-in</h3>
        <div class="field"><label>OAuth client ID</label><input id="sGid" value="${esc(st.googleClientId || '')}" placeholder="1234-abc.apps.googleusercontent.com"></div>
        <div class="field"><label>Client secret</label><input id="sGsecret" type="password" placeholder="${S.secretsStatus.googleClientSecret ? '•••••••• saved' : ''}"></div>
        <small class="hint">Create a “Desktop app” OAuth client in Google Cloud Console (steps in the README).</small>
      </div>
      <div class="settings-section"><h3>Signature</h3>
        <div id="sSigBody"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="primary" data-close>Done</button></div>`, {
    onClose: async () => {
      const key = $('#sKey', el).value.trim();
      const gsec = $('#sGsecret', el).value.trim();
      if (key || gsec) S.secretsStatus = await api.setSecrets({ ...(key ? { claudeApiKey: key } : {}), ...(gsec ? { googleClientSecret: gsec } : {}) });
      S.settings = await api.setSettings({
        aiEnabled: $('#sAi', el).checked,
        aiModel: $('#sModel', el).value,
        aiAutoSummary: $('#sAuto', el).checked,
        googleClientId: $('#sGid', el).value.trim(),
        smartInbox: $('#sSmart', el).checked,
        notifications: $('#sNotif', el).checked,
        loadRemoteImages: $('#sImgs', el).checked,
        theme: $('#sTheme', el).value,
      });
      S.secretsStatus = (await api.init()).secretsStatus;
      renderList();
      if (S.current) renderReader();
    },
  });
  $('#sKeyTest', el).onclick = async () => {
    const msg = $('#sKeyMsg', el);
    const key = $('#sKey', el).value.trim();
    if (key) S.secretsStatus = await api.setSecrets({ claudeApiKey: key });
    await api.setSettings({ aiEnabled: true, aiModel: $('#sModel', el).value });
    msg.textContent = 'Testing…';
    msg.className = 'hint';
    try {
      const model = await api.aiTest();
      msg.textContent = `✓ Connected to ${model}`;
      msg.className = 'hint ok';
    } catch (e) {
      msg.textContent = e.message;
      msg.className = 'hint bad';
    }
  };
  // ---- Claude connector ----
  const renderConn = async () => {
    const box = $('#sConnBody', el);
    if (!box) return;
    const c = await api.connectorStatus();
    if (!c.enabled) { box.innerHTML = ''; return; }
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : fmtFull(new Date(t).toISOString()); };
    const toolName = (t) => t.replace(/_/g, ' ');
    box.innerHTML = `
      <div class="conn-status ${c.running ? 'ok' : 'bad'}">${c.running ? '● Ready: Claude can connect while LiteMail is open.' : `● Not running${c.error ? `: ${esc(c.error)}` : ''}`}</div>
      <label class="check"><input type="checkbox" id="sConnSend" ${c.allowSend ? 'checked' : ''}> Allow Claude to send emails without my review</label>
      <small class="hint" style="display:block;margin:-6px 0 12px">Off: Claude’s emails open in the composer and you press Send. On: Claude can also send directly when you ask it to.</small>
      <div class="conn-setup">
        <div class="conn-label">Claude Code: run this once in a terminal <button class="secondary narrow" data-copy="claudeCode">Copy</button></div>
        <pre class="conn-code">${esc(c.setup.claudeCode)}</pre>
        ${c.setup.desktop ? `<div class="conn-label">Claude Desktop: merge this into its config file, then restart Claude <button class="secondary narrow" data-copy="desktopJson">Copy</button></div>
        <small class="hint conn-path">${esc(c.setup.desktopConfigPath)}</small>
        <pre class="conn-code">${esc(c.setup.desktopJson)}</pre>` : ''}
      </div>
      <div class="conn-label">Recent activity</div>
      <div class="conn-activity">${c.activity.length ? c.activity.map((a) => `<div class="${a.ok ? '' : 'bad'}"><span>${esc(toolName(a.tool))}${a.detail ? ` <em>${esc(a.detail)}</em>` : ''}${a.ok ? '' : ' (failed)'}</span><small>${esc(ago(a.t))}</small></div>`).join('') : '<small class="hint">Nothing yet.</small>'}</div>`;
    $('#sConnSend', box).onchange = async (e) => { S.settings = await api.setSettings({ connectorAllowSend: e.target.checked }); };
    $$('[data-copy]', box).forEach((b) => (b.onclick = async () => { await api.copyText(c.setup[b.dataset.copy]); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); }));
  };
  $('#sConn', el).onchange = async (e) => {
    S.settings = await api.setSettings({ connectorEnabled: e.target.checked, ...(e.target.checked ? {} : { connectorAllowSend: false }) });
    renderConn();
  };
  renderConn();

  const renderAccs = () => {
    $('#sAccs', el).innerHTML = S.accounts
      .map((a) => `<div class="acc-row"><span class="acc-dot" style="background:${esc(a.color)}"></span><div class="info">${esc(a.email)}<small class="${a.locked ? 'needs' : ''}">${a.locked ? (a.oauth ? 'Needs you to sign in again' : 'Needs your password again') : a.demo ? 'Demo account' : a.oauth ? 'Signed in with Google' : esc(S.presets[a.provider]?.label || 'IMAP')}</small></div>${a.oauth ? `<button class="${a.locked ? 'primary' : 'secondary'}" data-reconnect="${esc(a.email)}" style="padding:4px 10px;font-size:12.5px">Reconnect</button>` : ''}${a.locked && !a.oauth ? `<button class="primary" data-unlock="${esc(a.id)}" style="padding:4px 10px;font-size:12.5px">Enter password</button>` : ''}<button class="danger-link" data-rm="${esc(a.id)}">Remove</button></div>`)
      .join('') || '<small style="color:var(--text-2)">No accounts yet.</small>';
    $$('[data-reconnect]', el).forEach((b) => (b.onclick = () => {
      b.innerHTML = '<span>Waiting…</span>';
      b.id = 'sGBtn';
      googleSignIn(el, () => {}, b.dataset.reconnect).then(renderAccs);
    }));
    $$('[data-unlock]', el).forEach((b) => (b.onclick = () => unlockAccountModal(accountOf(b.dataset.unlock), renderAccs)));
    $$('[data-rm]', el).forEach(
      (b) => (b.onclick = async () => {
        const a = accountOf(b.dataset.rm);
        if (!confirm(`Remove ${a.email} from LiteMail? (Your mail stays on the server.)`)) return;
        await api.removeAccount(a.id);
        S.accounts = S.accounts.filter((x) => x.id !== a.id);
        if (S.accountFilter === a.id) S.accountFilter = null;
        renderAccs();
        if (!S.accounts.length) { topModal()?._close(); $('#welcome').classList.remove('hidden'); S.messages = []; renderList(); showReaderEmpty(); renderNav(); }
        else setView('inbox');
      })
    );
  };
  renderAccs();
  renderSignatureSettings($('#sSigBody', el));
  renderUpdateSettings($('#sUpd', el));
  S.onUpdateStatus = () => { if (el.isConnected) renderUpdateSettings($('#sUpd', el)); else S.onUpdateStatus = null; };
  $('#sAdd', el).onclick = () => addAccountModal();
  $('#sTheme', el).onchange = (e) => api.setSettings({ theme: e.target.value });
}

function shortcutsModal() {
  const rows = [
    ['C', 'Compose'], ['/', 'Search'], ['J / ↓', 'Next message'], ['K / ↑', 'Previous message'],
    ['E', 'Archive'], ['D / Del', 'Delete'], ['P', 'Pin / unpin'], ['H', 'Snooze'],
    ['V', 'Move to folder'], ['Shift+V', 'Copy to folder'],
    ['X', 'Select message'], ['Shift+J / K', 'Extend selection'], ['Ctrl+A', 'Select all'], ['Ctrl / Shift+click', 'Select several'], ['Drag', 'Move to a sidebar folder (hold Ctrl to copy)'],
    ['U', 'Toggle read'], ['M', 'Show sender in People / Notifications / Newsletters'], ['S', 'Summarize with Claude'], ['R', 'Reply'], ['A', 'Reply all'], ['F', 'Forward'], ['Ctrl+P', 'Print'], ['Ctrl+Shift+P', 'Save as PDF'],
    ['G then I', 'Go to Inbox'], ['G then C', 'Contacts'], ['G then S', 'Go to Sent'], ['Ctrl+Enter', 'Send'], ['Esc', 'Close / clear'],
  ];
  openModal(`<div class="modal-head"><h2>Keyboard shortcuts</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body"><div class="shortcuts">${rows.map(([k, d]) => `<kbd>${kb(k)}</kbd><span>${kb(d)}</span>`).join('')}</div></div>`);
}

/* ---------- keyboard ---------- */
let gPrefix = false;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('#popoverRoot').children.length) return closePopover();
    const m = topModal();
    if (m) return m._close();
    if (S.selection.size) return clearSelection();
    if (S.search) { $('#searchInput').value = ''; S.search = ''; renderNav(); return load(); }
    return;
  }
  const t = e.target;
  const pop = $('#popoverRoot .popover');
  if (pop && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && (t.matches?.('.opt') || t.closest?.('.fp-search'))) {
    const opts = $$('.opt:not(.hidden)', pop);
    if (!opts.length) return;
    e.preventDefault();
    const i = opts.indexOf(t);
    const n = i < 0 ? (e.key === 'ArrowDown' ? 0 : opts.length - 1) : Math.max(0, Math.min(opts.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    opts[n].focus();
    return;
  }
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (pop && t.closest?.('.popover')) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'p' && !topModal()) {
    e.preventDefault();
    return printCurrent(e.shiftKey);
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a' && !topModal()) {
    e.preventDefault();
    return selectAll();
  }
  if (topModal() || e.ctrlKey || e.metaKey || e.altKey) return;
  const id = S.selectedId;
  const k = e.key;
  if (gPrefix) {
    gPrefix = false;
    if (k.toLowerCase() === 'c') { e.preventDefault(); return contactsModal(); }
    const map = { i: 'inbox', s: 'sent', p: 'pinned', z: 'snoozed', a: 'archive', d: 'drafts', t: 'trash' };
    if (map[k.toLowerCase()]) { e.preventDefault(); return setView(map[k.toLowerCase()]); }
  }
  const move = (d) => {
    const ids = S.visibleIds;
    if (!ids.length) return;
    const i = ids.indexOf(id);
    const n = i < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, i + d));
    select(ids[n]);
  };
  // Shift+J/K or Shift+arrows: grow the selection while moving.
  if (e.shiftKey && ['J', 'K', 'ArrowDown', 'ArrowUp'].includes(k)) {
    e.preventDefault();
    const ids = S.visibleIds;
    if (!ids.length) return;
    const i = ids.indexOf(id);
    const n = i < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, i + (k === 'J' || k === 'ArrowDown' ? 1 : -1)));
    if (id && !findMsg(id)?.scheduledId) S.selection.add(id);
    if (!findMsg(ids[n])?.scheduledId) S.selection.add(ids[n]);
    S.selAnchor ??= id || ids[n];
    return afterSelectionChange(ids[n]);
  }
  const tg = targets();
  const multi = S.selection.size > 0;
  switch (k) {
    case 'j': case 'ArrowDown': e.preventDefault(); move(1); break;
    case 'k': case 'ArrowUp': e.preventDefault(); move(-1); break;
    case 'x': if (id) toggleSelect(id); break;
    case 'c': e.preventDefault(); openComposer(); break;
    case '/': e.preventDefault(); $('#searchInput').focus(); break;
    case '?': shortcutsModal(); break;
    case 'g': gPrefix = true; setTimeout(() => (gPrefix = false), 1200); break;
    case 'e': if (tg.length) doAction(tg, S.view === 'archive' ? 'inbox' : 'archive'); break;
    case 'd': case 'Delete': case '#': if (tg.length) doAction(tg, 'trash'); break;
    case 'p': if (multi) setPinned(tg, !tg.map(findMsg).every((m) => m?.flagged)); else if (id) togglePin(id); break;
    case 'm': if (tg.length && S.view !== 'sent' && S.view !== 'drafts') sortSenderFlow(tg, multi ? $('#readerContent [data-b="sortSender"]') : $('#readerToolbar [data-r="sortSender"]') || $(`#list .msg[data-id="${CSS.escape(id)}"]`)); break;
    case 'u': if (multi) markRead(tg, tg.map(findMsg).some((m) => m && !m.seen)); else if (id) toggleRead(id); break;
    case 's': if (S.current?.body && aiOn()) summarize(); break;
    case 'v': case 'V':
      if (tg.length) {
        e.preventDefault();
        const anchor = multi ? $(`#readerContent [data-b="${k === 'V' ? 'copyTo' : 'moveTo'}"]`) : $('#readerToolbar [data-r="moveTo"]');
        pickFolder(anchor || $(`#list .msg[data-id="${CSS.escape(id || tg[0])}"]`), tg, k === 'V');
      }
      break;
    case 'h': if (tg.length) snoozeFlow(tg, multi ? $('#readerContent [data-b="snooze"]') : $(`#list .msg[data-id="${CSS.escape(id)}"]`) || $('#readerToolbar')); break;
    case 'r': if (S.current?.body) openComposer(buildReply('reply')); break;
    case 'a': if (S.current?.body) openComposer(buildReply('replyAll')); break;
    case 'f': if (S.current?.body) openComposer(buildReply('forward')); break;
  }
});

/* ---------- boot ---------- */
// Type an account's password again, e.g. when the keyring can't decrypt the saved one any more.
function unlockAccountModal(a, done) {
  if (!a) return;
  const { el, close } = openModal(`
    <div class="modal-head"><h2>Password for ${esc(a.email)}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <p class="hint" style="margin-top:0">LiteMail couldn’t read the saved password for this account, so it needs it once more. Use the same password (or app password) as before.</p>
      <div class="field"><label>Password</label><input id="uPass" type="password" autocomplete="current-password"></div>
      <span class="form-error" id="uErr"></span>
    </div>
    <div class="modal-foot"><button class="secondary" data-close>Cancel</button><button class="primary" id="uSave">Connect</button></div>`);
  const input = $('#uPass', el);
  setTimeout(() => input.focus(), 0);
  const go = async () => {
    const btn = $('#uSave', el);
    btn.disabled = true; btn.textContent = 'Connecting…';
    $('#uErr', el).textContent = '';
    try {
      const pub = await api.unlockAccount({ id: a.id, pass: input.value });
      S.accounts = S.accounts.map((x) => (x.id === a.id ? pub : x));
      close();
      toast(`${a.email} is connected again`);
      done && done();
      load({ quiet: true }); loadFolders(true);
    } catch (e) {
      $('#uErr', el).textContent = e.message;
      btn.disabled = false; btn.textContent = 'Connect';
    }
  };
  $('#uSave', el).onclick = go;
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
}

// First start after the rename: say where the data came from, and what still needs doing.
function migrationNotice(from) {
  const locked = S.accounts.filter((a) => a.locked);
  openModal(`
    <div class="modal-head"><h2>Spark Mail is now LiteMail</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body">
      <p>Your accounts, settings and contacts were copied over from <code>${esc(from)}</code>. That folder is untouched, so you can delete it once everything works.</p>
      ${locked.length ? `<p><strong>${locked.length === 1 ? 'One account needs' : `${locked.length} accounts need`} your password or sign-in once more</strong>, because the system keyring keeps saved passwords under the app’s name: ${locked.map((a) => esc(a.email)).join(', ')}. Open <em>Settings → Accounts</em> to do it.</p>` : ''}
      <p>Using the Claude connector? Turn it on again in <em>Settings → Claude connector</em> and run the new setup command once (and remove the old one with <code>claude mcp remove spark-mail -s user</code>).</p>
      <p class="hint">If you saved a Claude API key or a Google client secret in Settings, you may need to enter it again too.</p>
    </div>
    <div class="modal-foot">${locked.length ? '<button class="secondary" id="mnSettings">Open Settings</button>' : ''}<button class="primary" data-close>OK</button></div>`, { onClose: () => api.dismissMigrationNotice() });
  const b = $('#mnSettings');
  if (b) b.onclick = () => { topModal()?._close(); settingsModal(); };
}

async function boot() {
  hydrateIcons();
  const init = await api.init();
  Object.assign(S, { accounts: init.accounts, settings: init.settings, presets: init.presets, counts: init.counts, secretsStatus: init.secretsStatus });
  if (init.migratedFrom) setTimeout(() => migrationNotice(init.migratedFrom), 400);
  else if (S.accounts.some((a) => a.locked)) setTimeout(() => toast(`${S.accounts.filter((a) => a.locked).map((a) => a.email).join(', ')} needs your password again`, { action: 'Settings', onAction: settingsModal, timeout: 10000 }), 800);
  api.on('ai:chunk', ({ reqId, text }) => aiHandlers.get(reqId)?.(text));
  $('#askBtn').onclick = askModal;
  $('#composeBtn').onclick = () => openComposer();
  $('#settingsBtn').onclick = settingsModal;
  $('#helpBtn').onclick = shortcutsModal;
  $('#contactsBtn').onclick = contactsModal;
  $('#refreshBtn').onclick = () => { load(); loadFolders(true); };
  $('#markAllReadBtn').onclick = () => {
    const ids = S.messages.filter((m) => !m.seen && !m.scheduledId).map((m) => m.id);
    if (ids.length) markRead(ids, true);
  };
  let searchTimer;
  $('#searchInput').oninput = (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      S.search = e.target.value.trim();
      S.messages = [];
      renderNav();
      load();
    }, 350);
  };
  $('#welcomeAdd').onclick = () => addAccountModal();
  $('#welcomeDemo').onclick = async () => {
    await api.enableDemo();
    S.accounts = (await api.init()).accounts;
    $('#welcome').classList.add('hidden');
    setView('inbox');
  };
  api.on('mail:changed', () => load({ quiet: true }));
  // Drafts written by Claude through the connector open in the composer for review.
  api.on('connector:draft', (d) => {
    const quoteHtml = d.quote && d.quote.text
      ? `<br><div>On ${esc(d.quote.date ? fmtFull(d.quote.date) : '')}, ${esc(d.quote.from || '')} wrote:</div><blockquote>${esc(d.quote.text).replace(/\n/g, '<br>')}</blockquote>`
      : '';
    openComposer({
      accountId: S.accounts.some((a) => a.id === d.accountId) ? d.accountId : undefined,
      to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject,
      bodyHtml: d.bodyText ? textToHtml(d.bodyText) : '',
      quoteHtml,
      inReplyTo: d.inReplyTo, references: d.references, replyToUid: d.replyToUid, replyToFolder: d.replyToFolder,
    });
    toast('Claude wrote a draft. Review it, then send.');
  });
  api.on('connector:notice', (text) => toast(text, { timeout: 6000 }));
  api.on('mail:open', (id) => { if (S.view !== 'inbox') setView('inbox'); setTimeout(() => select(id), 600); });

  api.on('update:status', (u) => { S.update = u; renderUpdateCard(); S.onUpdateStatus?.(u); });
  api.updateStatus().then((u) => { S.update = u; renderUpdateCard(); });

  renderNav();
  if (!S.accounts.length) $('#welcome').classList.remove('hidden');
  else { load(); loadFolders(); }
}

/* ---------- updates ---------- */
// A small card above the sidebar footer when a new version is ready (or, where LiteMail can't install it
// itself, available to download). "Later" hides it until the next version.
function renderUpdateCard() {
  const card = $('#updateCard');
  const u = S.update;
  const show = u && (u.state === 'ready' || u.state === 'available') && localStorage.getItem('updateLater') !== u.version;
  card.classList.toggle('hidden', !show);
  if (!show) { card.innerHTML = ''; return; }
  const ready = u.state === 'ready';
  card.innerHTML = `
    <div class="uc-title">${icon('download', 15)}<span>LiteMail ${esc(u.version)} ${ready ? 'is ready' : 'is available'}</span></div>
    <div class="uc-actions">
      <button class="primary" id="ucGo">${ready ? 'Restart to update' : 'Download'}</button>
      ${u.notes ? '<button class="ghost" id="ucNotes">What’s new</button>' : ''}
      <button class="ghost" id="ucLater" title="Hide until the next version">Later</button>
    </div>`;
  $('#ucGo', card).onclick = () => installUpdate();
  if (u.notes) $('#ucNotes', card).onclick = () => updateNotesModal(u);
  $('#ucLater', card).onclick = () => { localStorage.setItem('updateLater', u.version); renderUpdateCard(); };
}
async function installUpdate() {
  const u = S.update;
  if (u?.state === 'ready') {
    if (pendingSend) return toast('Wait a few seconds for the message you just sent to go out, then restart.');
    toast('Restarting to finish the update…', { timeout: 10000 });
  }
  await api.installUpdate();
}
function updateNotesModal(u) {
  openModal(`<div class="modal-head"><h2>What’s new in LiteMail ${esc(u.version)}</h2><button class="icon-btn" data-close>${icon('x')}</button></div>
    <div class="modal-body"><div class="update-notes">${esc(u.notes || 'No details for this version.')}</div></div>
    <div class="modal-foot"><button class="secondary" data-close>Close</button>
      <button class="primary" id="unGo">${u.state === 'ready' ? 'Restart to update' : u.state === 'available' ? 'Download' : 'OK'}</button></div>`);
  $('#unGo').onclick = () => { topModal()?._close(); if (u.state === 'ready' || u.state === 'available') installUpdate(); };
}
function updateStatusText(u) {
  if (!u) return '';
  const at = u.checkedAt ? new Date(u.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  switch (u.state) {
    case 'checking': return 'Checking for updates…';
    case 'none': return `You’re up to date${at ? ` (checked ${at})` : ''}.`;
    case 'downloading': return `Downloading LiteMail ${u.version}… ${u.percent || 0}%`;
    case 'ready': return `LiteMail ${u.version} is downloaded. Restart LiteMail to finish updating.`;
    case 'available': return `LiteMail ${u.version} is available.`;
    case 'error': return `Couldn’t check for updates: ${u.error || 'unknown error'}`;
    default: return '';
  }
}
function renderUpdateSettings(box) {
  const u = S.update || { mode: 'source', state: 'idle', current: '' };
  const how = {
    auto: 'New versions download in the background and install when you restart LiteMail.',
    notify: IS_MAC
      ? 'LiteMail tells you when there’s a new version, and you download and install it. (Installing by itself needs a signed Mac app.)'
      : `LiteMail tells you when there’s a new version, and you download and install it. ${/Win/i.test(navigator.platform) ? 'Install with LiteMail-Setup.exe' : 'Use the AppImage or the .deb package'} to get automatic updates.`,
    source: 'You’re running LiteMail from its source code: to update, run git pull in the LiteMail folder, then restart it.',
    store: 'The Microsoft Store keeps LiteMail up to date.',
  }[u.mode] || '';
  const active = u.mode === 'auto' || u.mode === 'notify';
  const btn = u.state === 'ready' ? 'Restart to update' : u.state === 'available' ? 'Download' : 'Check now';
  box.innerHTML = `
    <div class="upd-row"><div><b>LiteMail ${esc(u.current || '')}</b><small class="hint upd-status ${u.state === 'error' ? 'bad' : ''}">${esc(updateStatusText(u))}</small></div>
      ${active ? `<button class="${u.state === 'ready' || u.state === 'available' ? 'primary' : 'secondary'}" id="sUpdGo" ${u.state === 'checking' ? 'disabled' : ''}>${btn}</button>` : ''}</div>
    <small class="hint" style="display:block;margin:6px 0 10px">${esc(how)}</small>
    ${active ? `<label class="check"><input type="checkbox" id="sUpdAuto" ${S.settings.autoUpdate !== false ? 'checked' : ''}> Check for updates automatically</label>` : ''}
    ${u.notes && (u.state === 'ready' || u.state === 'available' || u.state === 'downloading') ? '<button class="danger-link upd-notes-link" id="sUpdNotes">What’s new</button>' : ''}`;
  const go = $('#sUpdGo', box);
  if (go) go.onclick = () => (u.state === 'ready' || u.state === 'available' ? installUpdate() : api.checkForUpdates());
  const auto = $('#sUpdAuto', box);
  if (auto) auto.onchange = async () => { S.settings = await api.setSettings({ autoUpdate: auto.checked }); };
  const notes = $('#sUpdNotes', box);
  if (notes) notes.onclick = () => updateNotesModal(u);
}

boot();
