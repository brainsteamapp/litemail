// Local persistence: accounts (passwords encrypted with the OS keyring via safeStorage) and app state.
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

const dir = () => app.getPath('userData');
const file = (n) => path.join(dir(), n);

function readJSON(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSON(name, data) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = file(name) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file(name));
}

const canEncrypt = () => {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
};

function encrypt(pass) {
  if (canEncrypt()) return { enc: safeStorage.encryptString(pass).toString('base64') };
  return { plain: Buffer.from(pass).toString('base64') };
}

function decrypt(p) {
  if (!p) return '';
  if (p.enc) return safeStorage.decryptString(Buffer.from(p.enc, 'base64'));
  return Buffer.from(p.plain || '', 'base64').toString();
}

// A password the keyring can no longer decrypt (e.g. after the app was renamed, or the keyring was reset)
// leaves the account in place, marked `locked`, so the user can type the password again or sign in again.
function loadAccounts() {
  return readJSON('accounts.json', []).map((a) => {
    let locked = !!a.locked;
    const open = (v) => {
      try { return decrypt(v); } catch { locked = true; return ''; }
    };
    const out = {
      ...a,
      pass: open(a.pass),
      oauth: a.oauth ? { ...a.oauth, refreshToken: open(a.oauth.refreshToken), clientSecret: open(a.oauth.clientSecret) } : undefined,
    };
    if (locked) out.locked = true; else delete out.locked;
    return out;
  });
}

function saveAccounts(accounts) {
  writeJSON(
    'accounts.json',
    accounts.map((a) => ({
      ...a,
      pass: a.pass ? encrypt(a.pass) : undefined,
      // Access tokens are short-lived and stay in memory only.
      oauth: a.oauth
        ? { provider: a.oauth.provider, clientId: a.oauth.clientId, clientSecret: encrypt(a.oauth.clientSecret || ''), refreshToken: encrypt(a.oauth.refreshToken) }
        : undefined,
    }))
  );
}

// Small encrypted key/value store for app-level secrets (Claude API key, Google OAuth client secret).
function loadSecrets() {
  const raw = readJSON('secrets.json', {});
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    try { out[k] = decrypt(v); } catch { /* keyring changed; drop */ }
  }
  return out;
}

function saveSecrets(secrets) {
  const out = {};
  for (const [k, v] of Object.entries(secrets)) if (v) out[k] = encrypt(v);
  writeJSON('secrets.json', out);
}

const DEFAULT_STATE = {
  snoozed: [], // {id, until, msg}
  senderCategories: {}, // address -> 'people' | 'notifications' | 'newsletters' (your choice beats the automatic sorting)
  scheduled: [], // {id, accountId, sendAt, msg, preview}
  settings: {
    signature: '', notifications: true, theme: 'system', loadRemoteImages: true, demo: false, smartInbox: true,
    aiEnabled: true, aiModel: 'claude-opus-5-5', aiAutoSummary: false, googleClientId: '', connectorEnabled: false, connectorAllowSend: false,
    autoUpdate: true,
  },
};

function loadState() {
  const s = readJSON('state.json', {});
  return { ...DEFAULT_STATE, ...s, settings: { ...DEFAULT_STATE.settings, ...(s.settings || {}) } };
}

function saveState(state) {
  writeJSON('state.json', state);
}

const loadContacts = () => readJSON('contacts.json', null);
const saveContacts = (data) => writeJSON('contacts.json', data);

module.exports = { loadAccounts, saveAccounts, loadState, saveState, loadSecrets, saveSecrets, canEncrypt, loadContacts, saveContacts };
