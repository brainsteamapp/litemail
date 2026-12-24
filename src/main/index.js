const { app, BrowserWindow, ipcMain, shell, dialog, Notification, nativeTheme, Menu, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const store = require('./store');
const presets = require('./presets');
const { MailAccount } = require('./mail');
const { DemoAccount } = require('./demo');
const { createUpdater } = require('./updater');
const ai = require('./ai');
const oauth = require('./oauth');
const { Contacts } = require('./contacts');
const { createConnector } = require('./connector');
const { migrateFromOldName } = require('./migrate');

let win;
let accountsCfg = [];
const accounts = new Map(); // id -> MailAccount | DemoAccount
let state;
let secrets = {};
const aiRequests = new Map(); // reqId -> {abort}

const publicCfg = (a) => ({ id: a.id, name: a.name, email: a.email, color: a.color, demo: !!a.demo, provider: a.provider, oauth: !!a.oauth, ...(a.locked ? { locked: true } : {}) });
const lockedMsg = (a) => (a.oauth ? `Sign in to ${a.email} again (Settings → Accounts → Reconnect).` : `LiteMail needs the password for ${a.email} again (Settings → Accounts → Enter password).`);
const COLORS = ['#3478f6', '#e5484d', '#30a46c', '#f76b15', '#8e4ec6', '#0091ff', '#d6409f'];

function parseId(id) {
  const parts = id.split('|');
  return { accountId: parts[0], folder: parts.slice(1, -1).join('|'), uid: Number(parts[parts.length - 1]) };
}

let contacts;
function getContacts() {
  contacts ||= new Contacts({ load: store.loadContacts, save: store.saveContacts, selfEmails: () => accountsCfg.map((a) => a.email) });
  return contacts;
}

function startAccount(cfg) {
  if (cfg.locked) return null; // waits for the password; see accounts:unlock
  const acc = cfg.demo ? new DemoAccount(cfg) : new MailAccount(cfg, { onNewMail });
  accounts.set(cfg.id, acc);
  acc.watch();
  seedContacts(cfg.id);
  return acc;
}

// First time we see an account, learn contacts from its recent sent mail (in the background).
function seedContacts(accountId) {
  const c = getContacts();
  if (c.seeded[accountId]) return;
  setTimeout(async () => {
    const acc = accounts.get(accountId);
    if (!acc || c.seeded[accountId]) return;
    try {
      c.noteSentMessages(await acc.recentSent());
      c.seeded[accountId] = Date.now();
      c.persist();
    } catch {
      // Try again on the next start.
    }
  }, 4000);
}

let newMailTimer;
function onNewMail(accountId) {
  clearTimeout(newMailTimer);
  newMailTimer = setTimeout(async () => {
    win?.webContents.send('mail:changed', { accountId, reason: 'new' });
    if (!state.settings.notifications || !Notification.isSupported()) return;
    try {
      const msgs = applySenderCategories(await accounts.get(accountId).list('inbox', { limit: 5 }));
      const latest = msgs.filter((m) => !m.seen).sort((a, b) => b.date.localeCompare(a.date))[0];
      if (latest && latest.category === 'people') {
        const n = new Notification({ title: latest.from.name || latest.from.address, body: latest.subject, silent: false });
        n.on('click', () => { win.show(); win.webContents.send('mail:open', latest.id); });
        n.show();
      }
    } catch {}
  }, 1500);
}

const snoozedIds = () => new Set(state.snoozed.map((s) => s.id));

const CATEGORIES = ['people', 'notifications', 'newsletters'];
// Senders you've moved to another Smart Inbox section stay there.
function applySenderCategories(messages) {
  const map = state.senderCategories || {};
  for (const m of messages) {
    const c = map[(m.from?.address || '').toLowerCase()];
    if (c) { m.autoCategory = m.category; m.category = c; m.categoryFixed = true; }
  }
  return messages;
}

async function listView({ view, accountId, search, folder }) {
  if (view === 'folder') {
    const acc = accounts.get(accountId);
    const locked = accountsCfg.find((a) => a.id === accountId && a.locked);
    if (locked) return { messages: [], errors: [{ accountId, error: lockedMsg(locked) }] };
    if (!acc || !folder) return { messages: [], errors: [] };
    try {
      const hidden = snoozedIds();
      const messages = applySenderCategories(await acc.list(null, { search, path: folder })).filter((m) => !hidden.has(m.id));
      messages.sort((a, b) => b.date.localeCompare(a.date));
      return { messages, errors: [] };
    } catch (e) {
      return { messages: [], errors: [{ accountId, error: e.message || String(e) }] };
    }
  }
  if (view === 'snoozed') {
    return { messages: state.snoozed.filter((s) => !accountId || s.msg.accountId === accountId).map((s) => ({ ...s.msg, snoozedUntil: s.until })), errors: [] };
  }
  if (view === 'scheduled') {
    return {
      messages: state.scheduled
        .filter((s) => !accountId || s.accountId === accountId)
        .map((s) => ({
          id: `scheduled|${s.id}`, scheduledId: s.id, accountId: s.accountId, subject: s.msg.subject || '(no subject)',
          from: { name: 'To: ' + s.msg.to, address: s.msg.to }, to: [], date: new Date(s.sendAt).toISOString(),
          sendAt: s.sendAt, seen: true, flagged: false, snippet: (s.msg.text || '').slice(0, 200), category: 'people',
        })),
      errors: [],
    };
  }
  const role = view === 'pinned' ? 'inbox' : view;
  const targets = (accountId ? [accountId] : accountsCfg.map((a) => a.id)).filter((id) => accounts.has(id));
  const results = await Promise.allSettled(targets.map((id) => accounts.get(id).list(role, { search })));
  const errors = accountsCfg.filter((a) => a.locked && (!accountId || a.id === accountId)).map((a) => ({ accountId: a.id, error: lockedMsg(a) }));
  let messages = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') messages.push(...r.value);
    else errors.push({ accountId: targets[i], error: r.reason?.message || String(r.reason) });
  });
  applySenderCategories(messages);
  try {
    if (role === 'sent') getContacts().noteSentMessages(messages);
    else if (!search) getContacts().noteReceived(messages);
  } catch {}
  const hidden = snoozedIds();
  messages = messages.filter((m) => !hidden.has(m.id));
  if (view === 'pinned') messages = messages.filter((m) => m.flagged);
  messages.sort((a, b) => b.date.localeCompare(a.date));
  return { messages, errors };
}

function groupByAccountFolder(ids) {
  const groups = new Map();
  for (const id of ids) {
    const p = parseId(id);
    const key = `${p.accountId}|${p.folder}`;
    if (!groups.has(key)) groups.set(key, { ...p, uids: [] });
    groups.get(key).uids.push(p.uid);
  }
  return [...groups.values()];
}

async function action({ ids, action }) {
  for (const g of groupByAccountFolder(ids)) {
    const acc = accounts.get(g.accountId);
    if (!acc) continue;
    switch (action) {
      case 'archive': await acc.move(g.folder, g.uids, 'archive'); break;
      case 'trash': await acc.move(g.folder, g.uids, 'trash'); break;
      case 'spam': await acc.move(g.folder, g.uids, 'junk'); break;
      case 'inbox': await acc.move(g.folder, g.uids, 'inbox'); break;
      case 'read': await acc.flag(g.folder, g.uids, '\\Seen', true); break;
      case 'unread': await acc.flag(g.folder, g.uids, '\\Seen', false); break;
      case 'pin': await acc.flag(g.folder, g.uids, '\\Flagged', true); break;
      case 'unpin': await acc.flag(g.folder, g.uids, '\\Flagged', false); break;
      default: throw new Error('Unknown action ' + action);
    }
  }
  if (['archive', 'trash', 'spam'].includes(action)) {
    const set = new Set(ids);
    state.snoozed = state.snoozed.filter((s) => !set.has(s.id));
    store.saveState(state);
  }
}

// Move or copy messages to a folder on any account (`accountId` is the destination account).
// Within one account the server moves them; between accounts each message is downloaded and
// uploaded, and the original goes to the source account's Trash, so nothing is lost if a step fails.
// Returns the messages' new ids and, when every step reported where things went, the steps to undo it.
async function transfer({ ids, accountId, dest, copy = false }) {
  const destAcc = accounts.get(accountId);
  if (!destAcc) throw new Error('Account not found');
  const newIds = [];
  const undo = [];
  const doneIds = [];
  let canUndo = !copy;
  let failure = null;
  for (const g of groupByAccountFolder(ids)) {
    const src = accounts.get(g.accountId);
    if (!src) continue;
    if (g.accountId === accountId) {
      try {
        const res = await destAcc.transfer(g.folder, g.uids, dest, { copy });
        const mine = res.uids && res.uids.length === g.uids.length ? res.uids.map((u) => `${accountId}|${dest}|${u}`) : null;
        if (mine) { newIds.push(...mine); undo.push({ op: 'move', accountId, ids: mine, dest: g.folder }); } else canUndo = false;
        doneIds.push(...g.uids.map((u) => `${g.accountId}|${g.folder}|${u}`));
      } catch (e) {
        failure = e;
        break;
      }
      continue;
    }
    // Between accounts: one message at a time, each fully copied before the original is touched.
    const copied = [];
    const copiedSrc = [];
    for (const uid of g.uids) {
      try {
        const m = await src.exportMessage(g.folder, uid);
        const newUid = await destAcc.importMessage(dest, m.raw, m.flags, m.date);
        if (newUid) copied.push(newUid); else canUndo = false;
        copiedSrc.push(uid);
      } catch (e) {
        failure = e;
        break;
      }
    }
    const destIds = copied.map((u) => `${accountId}|${dest}|${u}`);
    newIds.push(...destIds);
    if (!copy && copiedSrc.length) {
      try {
        const r = await src.removeMessages(g.folder, copiedSrc, { toTrash: true });
        if (r.trash && r.uids && r.uids.length === copiedSrc.length) {
          undo.push({ op: 'move', accountId: g.accountId, ids: r.uids.map((u) => `${g.accountId}|${r.trash}|${u}`), dest: g.folder });
        } else canUndo = false;
      } catch (e) {
        failure ||= new Error(`Copied to ${destAcc.cfg.email}, but couldn't remove the originals from ${src.cfg.email}: ${e.message}`);
      }
    }
    if (destIds.length) undo.push({ op: 'delete', accountId, ids: destIds });
    doneIds.push(...copiedSrc.map((u) => `${g.accountId}|${g.folder}|${u}`));
    if (failure) break;
  }
  if (!copy && doneIds.length) {
    const set = new Set(doneIds);
    if (state.snoozed.some((s) => set.has(s.id))) {
      state.snoozed = state.snoozed.filter((s) => !set.has(s.id));
      store.saveState(state);
    }
  }
  if (failure && !doneIds.length) throw failure;
  return {
    newIds,
    done: doneIds.length,
    total: ids.length,
    error: failure ? failure.message : null,
    undo: canUndo && !failure ? undo : null,
  };
}

// Reverse a transfer: put originals back first, then remove the copies made in the other account.
async function undoTransfer(steps) {
  const ordered = [...(steps || [])].sort((a, b) => (a.op === 'delete') - (b.op === 'delete'));
  for (const step of ordered) {
    const acc = accounts.get(step.accountId);
    if (!acc) throw new Error('Account not found');
    for (const g of groupByAccountFolder(step.ids)) {
      if (step.op === 'move') await acc.transfer(g.folder, g.uids, step.dest);
      else if (step.op === 'delete') await acc.removeMessages(g.folder, g.uids, { toTrash: false });
    }
  }
  return true;
}

async function folderLists({ accountId, refresh } = {}) {
  const ids = accountId ? [accountId] : [...accounts.keys()];
  const out = {};
  await Promise.all(
    ids.map(async (id) => {
      try { out[id] = await accounts.get(id).folderList({ refresh }); } catch { out[id] = null; }
    })
  );
  return out;
}

async function sendNow(accountId, msg) {
  const acc = accounts.get(accountId);
  if (!acc) throw new Error('Account not found');
  const res = await acc.send(msg);
  try { getContacts().noteSent(msg); } catch {}
  return res;
}

// Snooze wake-ups and scheduled sends.
async function tick() {
  const t = Date.now();
  let changed = false;
  const due = state.snoozed.filter((s) => s.until <= t);
  if (due.length) {
    state.snoozed = state.snoozed.filter((s) => s.until > t);
    changed = true;
    for (const s of due) {
      await action({ ids: [s.id], action: 'unread' }).catch(() => {});
      if (state.settings.notifications && Notification.isSupported()) {
        new Notification({ title: '⏰ Snoozed email is back', body: `${s.msg.from.name || s.msg.from.address}: ${s.msg.subject}` }).show();
      }
    }
  }
  for (const s of state.scheduled.filter((x) => x.sendAt <= t && !x.sending)) {
    s.sending = true;
    try {
      await sendNow(s.accountId, s.msg);
      state.scheduled = state.scheduled.filter((x) => x.id !== s.id);
    } catch (e) {
      s.sending = false;
      s.sendAt = t + 5 * 60e3; // retry in 5 minutes
      s.lastError = e.message;
    }
    changed = true;
  }
  if (changed) {
    store.saveState(state);
    win?.webContents.send('mail:changed', { reason: 'tick' });
  }
}

function googleClientId() {
  return state.settings.googleClientId || process.env.LITEMAIL_GOOGLE_CLIENT_ID || '';
}
function googleClientSecret() {
  return secrets.googleClientSecret || process.env.LITEMAIL_GOOGLE_CLIENT_SECRET || '';
}
function secretsStatus() {
  return {
    claudeKey: !!secrets.claudeApiKey,
    claudeEnvKey: !!process.env.ANTHROPIC_API_KEY,
    googleClientId: !!googleClientId(),
    googleClientSecret: !!googleClientSecret(),
  };
}

// ---- Claude connector ----
let connector;
const connectorFile = () => path.join(app.getPath('userData'), 'connector.json');
const connectorScript = () => path.join(app.getPath('userData'), 'connector', 'mcp-server.js');

function startConnector() {
  connector = createConnector({
    file: connectorFile(),
    scriptSrc: path.join(__dirname, '../connector/mcp-server.js'),
    scriptDest: connectorScript(),
    accounts,
    accountsCfg: () => accountsCfg.map(publicCfg),
    settings: () => state.settings,
    parseId,
    listView,
    action,
    transfer,
    folderLists,
    contacts: getContacts,
    sendNow,
    getMessage: async (id, opts) => {
      const p = parseId(id);
      const acc = accounts.get(p.accountId);
      if (!acc) throw new Error('Account not found');
      return acc.get(p.folder, p.uid, opts);
    },
    openDraft: (draft) => {
      if (!win) createWindow();
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      const sendIt = () => win.webContents.send('connector:draft', draft);
      if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(sendIt, 500)); else sendIt();
    },
    notify: (text) => win?.webContents.send('connector:notice', text),
    changed: () => win?.webContents.send('mail:changed', { reason: 'connector' }),
  });
  return connector.sync();
}

// What to paste into Claude Code or Claude Desktop. The script is run by LiteMail's own executable in
// plain-Node mode, so no separate Node install (or nvm PATH) is needed.
function connectorSetup() {
  const command = process.env.APPIMAGE || process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const script = connectorScript();
  const env = { ELECTRON_RUN_AS_NODE: '1', LITEMAIL_CONNECTOR: connectorFile() };
  const win32 = process.platform === 'win32';
  const q = win32 ? (s) => `"${s}"` : (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const claudeCode = `claude mcp add litemail --scope user -e ELECTRON_RUN_AS_NODE=1 -e LITEMAIL_CONNECTOR=${q(env.LITEMAIL_CONNECTOR)} -- ${q(command)} ${q(script)}`;
  const desktopJson = JSON.stringify({ mcpServers: { 'litemail': { command, args: [script], env } } }, null, 2);
  const home = app.getPath('home');
  const desktopConfigPath = win32 ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
    : path.join(home, '.config', 'Claude', 'claude_desktop_config.json');
  return { claudeCode, desktopJson, desktopConfigPath, desktop: process.platform !== 'linux', command, script, env };
}

// ---- Printing ----
// The page is built by the renderer (headers + the email, under the same content policy as the reader)
// and shown in a hidden window with JavaScript off, then sent to the system print dialog or saved as PDF.
const usesLetter = () => ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'].includes((app.getLocaleCountryCode?.() || '').toUpperCase());

async function printEmail({ html, title, pdf }) {
  const safeTitle = String(title || 'Email').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Email';
  let target = null;
  if (pdf) {
    const res = await dialog.showSaveDialog(win, {
      title: 'Save email as PDF',
      defaultPath: path.join(app.getPath('documents'), `${safeTitle}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    target = /\.pdf$/i.test(res.filePath) ? res.filePath : res.filePath + '.pdf';
  }
  const tmp = path.join(app.getPath('temp'), `litemail-print-${crypto.randomBytes(8).toString('hex')}.html`);
  fs.writeFileSync(tmp, String(html || ''), { mode: 0o600 });
  const pw = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    title: safeTitle,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  pw.webContents.on('will-navigate', (e) => e.preventDefault());
  pw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    try { await pw.loadFile(tmp); } finally { fs.unlink(tmp, () => {}); } // loaded: the copy on disk isn't needed any more
    if (pdf) {
      const data = await pw.webContents.printToPDF({
        printBackground: true,
        pageSize: usesLetter() ? 'Letter' : 'A4',
        margins: { marginType: 'custom', top: 0.5, bottom: 0.5, left: 0.55, right: 0.55 },
      });
      fs.writeFileSync(target, data);
      return { saved: target };
    }
    return await new Promise((resolve) => {
      pw.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
        if (ok || /cancel/i.test(reason || '')) resolve({ printed: ok, canceled: !ok });
        else resolve({ error: reason || 'Printing failed' });
      });
    });
  } finally {
    pw.destroy();
  }
}

function registerIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, (_e, arg) => fn(arg));

  handle('app:init', async () => ({
    accounts: accountsCfg.map(publicCfg),
    settings: state.settings,
    presets,
    encryption: store.canEncrypt(),
    counts: { snoozed: state.snoozed.length, scheduled: state.scheduled.length },
    migratedFrom: migratedFrom && !state.migrationNoticeShown ? migratedFrom : null,
    secretsStatus: secretsStatus(),
  }));

  // ---- Google sign-in (OAuth 2.0 + XOAUTH2) ----
  handle('google:signin', async ({ loginHint } = {}) => {
    const clientId = googleClientId();
    const res = await oauth.signInWithGoogle({ clientId, clientSecret: googleClientSecret(), loginHint });
    if (!res.email) throw new Error('Google did not return an email address.');
    const existing = accountsCfg.find((a) => !a.demo && a.email.toLowerCase() === res.email.toLowerCase());
    const base = existing || {
      id: crypto.randomUUID(),
      color: COLORS[accountsCfg.length % COLORS.length],
      provider: 'gmail',
      name: res.name,
      email: res.email,
      user: res.email,
      imap: presets.gmail.imap,
      smtp: presets.gmail.smtp,
    };
    const cfg = { ...base, pass: '', oauth: res.oauth };
    delete cfg.locked;
    await new MailAccount(cfg).test();
    if (existing) {
      await accounts.get(existing.id)?.close();
      accountsCfg = accountsCfg.map((a) => (a.id === existing.id ? cfg : a));
    } else {
      accountsCfg.push(cfg);
    }
    store.saveAccounts(accountsCfg.filter((a) => !a.demo));
    startAccount(cfg);
    return { ...publicCfg(cfg), reconnected: !!existing };
  });
  handle('google:cancel', async () => oauth.cancelSignIn());

  handle('secrets:set', async (patch) => {
    secrets = { ...secrets, ...patch };
    store.saveSecrets(secrets);
    return secretsStatus();
  });

  // ---- Claude ----
  const aiOpts = () => {
    if (!state.settings.aiEnabled) throw new Error('Claude features are turned off in Settings.');
    return { apiKey: secrets.claudeApiKey || undefined, model: state.settings.aiModel || ai.DEFAULT_MODEL };
  };
  handle('ai:run', async ({ reqId, kind, payload }) => {
    const holder = {};
    aiRequests.set(reqId, holder);
    try {
      return await ai.run(kind, payload, {
        ...aiOpts(),
        signalHolder: holder,
        onText: (text) => win?.webContents.send('ai:chunk', { reqId, text }),
      });
    } finally {
      aiRequests.delete(reqId);
    }
  });
  handle('ai:cancel', async (reqId) => aiRequests.get(reqId)?.abort?.());
  handle('ai:suggest', async (payload) => ai.suggestReplies({ ...aiOpts(), ...payload }));
  handle('ai:test', async () => ai.testKey(aiOpts()));

  handle('accounts:test', async (cfg) => {
    const a = new MailAccount(cfg);
    await a.test();
    return true;
  });

  handle('accounts:add', async (cfg) => {
    const full = { ...cfg, id: crypto.randomUUID(), color: COLORS[accountsCfg.length % COLORS.length] };
    if (!full.demo) await new MailAccount(full).test();
    accountsCfg.push(full);
    store.saveAccounts(accountsCfg.filter((a) => !a.demo));
    startAccount(full);
    return publicCfg(full);
  });

  handle('migration:dismiss', async () => { state.migrationNoticeShown = true; store.saveState(state); return true; });
  handle('accounts:unlock', async ({ id, pass }) => {
    const cur = accountsCfg.find((a) => a.id === id);
    if (!cur) throw new Error('Account not found');
    const cfg = { ...cur, pass: String(pass || '') };
    delete cfg.locked;
    await new MailAccount(cfg).test();
    await accounts.get(id)?.close();
    accountsCfg = accountsCfg.map((a) => (a.id === id ? cfg : a));
    store.saveAccounts(accountsCfg.filter((a) => !a.demo));
    startAccount(cfg);
    return publicCfg(cfg);
  });

  handle('accounts:remove', async (id) => {
    await accounts.get(id)?.close();
    accounts.delete(id);
    accountsCfg = accountsCfg.filter((a) => a.id !== id);
    store.saveAccounts(accountsCfg.filter((a) => !a.demo));
    state.snoozed = state.snoozed.filter((s) => s.msg.accountId !== id);
    state.scheduled = state.scheduled.filter((s) => s.accountId !== id);
    if (!accountsCfg.some((a) => a.demo)) state.settings.demo = false;
    store.saveState(state);
    return true;
  });

  handle('demo:enable', async () => {
    if (accountsCfg.some((a) => a.demo)) return true;
    state.settings.demo = true;
    store.saveState(state);
    const cfg = { id: 'demo', demo: true, name: 'Alex Rivera', email: 'alex@example.com', color: '#8e4ec6' };
    accountsCfg.push(cfg);
    startAccount(cfg);
    return true;
  });

  handle('mail:list', listView);

  handle('mail:get', async (id) => {
    const p = parseId(id);
    return accounts.get(p.accountId).get(p.folder, p.uid);
  });

  handle('mail:action', action);
  handle('mail:print', printEmail);
  handle('file:show', async (p) => { if (typeof p === 'string' && fs.existsSync(p)) shell.showItemInFolder(p); });
  // Put every message from these senders in a Smart Inbox section (category null = back to automatic).
  handle('sender:setCategory', async ({ addresses, category }) => {
    if (category && !CATEGORIES.includes(category)) throw new Error('Unknown section');
    state.senderCategories ||= {};
    const before = {};
    for (const a of addresses || []) {
      const key = String(a || '').toLowerCase().trim();
      if (!key) continue;
      before[key] = state.senderCategories[key] || null;
      if (category) state.senderCategories[key] = category;
      else delete state.senderCategories[key];
    }
    store.saveState(state);
    return before;
  });
  handle('sender:restoreCategories', async (before) => {
    state.senderCategories ||= {};
    for (const [k, v] of Object.entries(before || {})) {
      if (v) state.senderCategories[k] = v; else delete state.senderCategories[k];
    }
    store.saveState(state);
    return true;
  });
  handle('mail:transfer', transfer);
  handle('contacts:search', ({ q, limit, exclude } = {}) => getContacts().search(q || '', { limit, exclude: exclude || [] }));
  handle('contacts:list', () => getContacts().list());
  handle('contacts:save', (c) => getContacts().save(c));
  handle('contacts:remove', (email) => getContacts().remove(email));
  handle('contacts:restore', (saved) => getContacts().restore(saved));
  handle('mail:undoTransfer', undoTransfer);
  handle('folders:list', folderLists);
  handle('folders:create', async ({ accountId, name, parent }) => {
    const acc = accounts.get(accountId);
    if (!acc) throw new Error('Account not found');
    return acc.createFolder(name, parent);
  });

  handle('mail:snooze', async ({ msgs, until }) => {
    const ids = new Set(msgs.map((m) => m.id));
    state.snoozed = state.snoozed.filter((s) => !ids.has(s.id));
    for (const m of msgs) state.snoozed.push({ id: m.id, until, msg: m });
    store.saveState(state);
    return true;
  });

  handle('mail:unsnooze', async (ids) => {
    const set = new Set(ids);
    state.snoozed = state.snoozed.filter((s) => !set.has(s.id));
    store.saveState(state);
    return true;
  });

  handle('mail:send', async ({ accountId, msg, sendAt }) => {
    if (sendAt && sendAt > Date.now() + 30e3) {
      state.scheduled.push({ id: crypto.randomUUID(), accountId, sendAt, msg });
      store.saveState(state);
      return { scheduled: true };
    }
    await sendNow(accountId, msg);
    return { sent: true };
  });

  handle('scheduled:cancel', async (id) => {
    const s = state.scheduled.find((x) => x.id === id);
    state.scheduled = state.scheduled.filter((x) => x.id !== id);
    store.saveState(state);
    return s ? { accountId: s.accountId, msg: s.msg } : null;
  });

  handle('attachment:save', async ({ id, index }) => {
    const p = parseId(id);
    const a = await accounts.get(p.accountId).attachment(p.folder, p.uid, index);
    if (!a) throw new Error('Attachment not found');
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('downloads'), a.filename),
    });
    if (canceled) return false;
    fs.writeFileSync(filePath, a.content);
    shell.showItemInFolder(filePath);
    return true;
  });

  handle('attachment:pick', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
    if (canceled) return [];
    return filePaths.map((p) => ({ path: p, filename: path.basename(p), size: fs.statSync(p).size }));
  });

  handle('settings:set', async (patch) => {
    state.settings = { ...state.settings, ...patch };
    if (patch.theme) nativeTheme.themeSource = patch.theme;
    store.saveState(state);
    if ('connectorEnabled' in patch) await connector?.sync();
    if ('autoUpdate' in patch) updater?.schedule();
    return state.settings;
  });

  handle('update:status', async () => updater?.status() || { mode: 'source', state: 'idle', current: app.getVersion() });
  handle('update:check', async () => updater?.check({ manual: true }));
  handle('update:install', async () => updater?.install());
  handle('update:releases', async () => updater?.openReleases());

  handle('connector:status', async () => ({
    ...(connector ? connector.status() : { running: false, activity: [] }),
    enabled: !!state.settings.connectorEnabled,
    allowSend: !!state.settings.connectorAllowSend,
    setup: connectorSetup(),
  }));
  handle('clipboard:write', async (text) => { clipboard.writeText(String(text || '')); return true; });

  handle('open:external', async (url) => {
    if (/^(https?|mailto):/i.test(url)) await shell.openExternal(url);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    title: 'LiteMail',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#ffffff',
    icon: path.join(__dirname, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, '../renderer/index.html'));

  // Never navigate the app window; open links from emails in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !e.url.startsWith('about:')) {
      e.preventDefault();
      if (/^(https?|mailto):/i.test(e.url)) shell.openExternal(e.url);
    }
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
  // On a Mac, closing the window keeps LiteMail running in the dock (new mail still arrives); ⌘Q quits.
  if (isMac) {
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      if (win.isFullScreen()) {
        win.once('leave-full-screen', () => win.hide());
        win.setFullScreen(false);
      } else win.hide();
    });
  }
}

// macOS needs an app menu: without one, ⌘C / ⌘V / ⌘Q and friends do nothing.
function macMenu() {
  return Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { label: 'LiteMail', accelerator: 'CmdOrCtrl+0', click: () => { win?.show(); win?.focus(); } },
        { role: 'close' },
        { role: 'front' },
      ],
    },
  ]);
}

// Windows shows notifications only for apps with an app ID that matches their Start menu shortcut.
if (process.platform === 'win32') app.setAppUserModelId('io.litemail.app');
const isMac = process.platform === 'darwin';
let quitting = false;
let updater = null;

const migratedFrom = migrateFromOldName();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(isMac ? macMenu() : null);
    state = store.loadState();
    secrets = store.loadSecrets();
    nativeTheme.themeSource = state.settings.theme || 'system';
    try {
      accountsCfg = store.loadAccounts();
    } catch {
      accountsCfg = [];
    }
    if (state.settings.demo) accountsCfg.push({ id: 'demo', demo: true, name: 'Alex Rivera', email: 'alex@example.com', color: '#8e4ec6' });
    accountsCfg.forEach(startAccount);
    updater = createUpdater({
      settings: () => state.settings,
      send: (s) => win?.webContents.send('update:status', s),
      beforeInstall: () => { quitting = true; },
    });
    registerIpc();
    createWindow();
    updater.schedule();
    startConnector().catch(() => {});
    setInterval(() => tick().catch(() => {}), 30e3);
    setInterval(() => win?.webContents.send('mail:changed', { reason: 'poll' }), 5 * 60e3);
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('activate', () => { if (win) { win.show(); win.focus(); } });
  app.on('will-quit', () => { try { connector?.stop(); } catch {} });
  process.on('exit', () => { try { connector?.stop(); } catch {} });
  app.on('window-all-closed', async () => {
    try { contacts?.flush(); } catch {}
    try { connector?.stop(); } catch {}
    await Promise.allSettled([...accounts.values()].map((a) => a.close()));
    app.quit();
  });
}
