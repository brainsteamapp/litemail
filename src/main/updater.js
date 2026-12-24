'use strict';
// Updates from GitHub Releases.
//
// "auto": electron-updater downloads the new version in the background and installs it on restart. Used by the
//   Windows installer, the Linux AppImage and .deb, and Mac builds that are signed (unsigned Mac apps can't be
//   replaced by an updater: macOS refuses to run the result).
// "notify": we only look up the latest release and offer a Download button. Windows zip, unsigned Mac, other Linux.
// "source" / "store": nothing to do (git pull / the Microsoft Store updates it).

const fs = require('fs');
const path = require('path');
const { app, net, shell } = require('electron');

const REPO = 'brainsteamapp/litemail';
const RELEASES = `https://github.com/${REPO}/releases/latest`;
const FIRST_CHECK = 20e3;
const EVERY = 4 * 3600e3;

let pkg = {};
try { pkg = require('../../package.json'); } catch {}

function detectMode() {
  if (process.env.LITEMAIL_UPDATE_FEED) return 'auto'; // local testing against a test server
  if (!app.isPackaged) return 'source';
  if (process.platform === 'win32') {
    if (process.windowsStore) return 'store';
    return fs.existsSync(path.join(path.dirname(process.execPath), `Uninstall ${app.getName()}.exe`)) ? 'auto' : 'notify';
  }
  if (process.platform === 'darwin') return pkg.litemailMacSigned ? 'auto' : 'notify';
  if (process.env.APPIMAGE) return 'auto';
  try {
    if (fs.readFileSync(path.join(process.resourcesPath, 'package-type'), 'utf8').trim() === 'deb') return 'auto';
  } catch {}
  return 'notify';
}

// 1.10.0 > 1.9.3; pre-releases ("1.3.0-beta.1") sort before the release.
function newer(a, b) {
  const p = (v) => String(v).replace(/^v/, '').split('-');
  const [ma, pa] = p(a), [mb, pb] = p(b);
  const x = ma.split('.').map(Number), y = mb.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  if (pa && !pb) return false;
  if (!pa && pb) return true;
  return (pa || '') > (pb || '');
}

const notesText = (n) => {
  if (Array.isArray(n)) n = n.map((x) => x.note || '').join('\n');
  return String(n || '')
    .replace(/<li[^>]*>/gi, '\n- ').replace(/<br\s*\/?>|<\/p>|<\/h\d>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/^#+\s*/gm, '').replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n').trim();
};

function createUpdater({ settings, send, beforeInstall, log = () => {} }) {
  const mode = detectMode();
  let status = { mode, state: 'idle', current: app.getVersion() };
  let au = null;
  let timer = null;
  const set = (patch) => { status = { ...status, ...patch }; send(status); };

  if (mode === 'auto') {
    ({ autoUpdater: au } = require('electron-updater'));
    au.logger = { info: (m) => log('update', m), warn: (m) => log('update', m), error: (m) => log('update', m), debug: () => {} };
    au.autoDownload = true;
    au.autoInstallOnAppQuit = true; // downloaded but not restarted yet: install when the user quits
    au.allowPrerelease = false;
    if (process.env.LITEMAIL_UPDATE_FEED) {
      au.forceDevUpdateConfig = true;
      au.setFeedURL({ provider: 'generic', url: process.env.LITEMAIL_UPDATE_FEED });
    }
    au.on('checking-for-update', () => set({ state: 'checking', error: null }));
    au.on('update-not-available', () => set({ state: 'none', checkedAt: Date.now() }));
    au.on('update-available', (i) => set({ state: 'downloading', version: i.version, notes: notesText(i.releaseNotes), percent: 0, checkedAt: Date.now() }));
    au.on('download-progress', (p) => set({ state: 'downloading', percent: Math.round(p.percent || 0) }));
    au.on('update-downloaded', (i) => set({ state: 'ready', version: i.version, notes: notesText(i.releaseNotes) || status.notes, percent: 100 }));
    au.on('error', (e) => {
      const msg = String(e?.message || e);
      // The newest release has no update information (an older release, or files still uploading): nothing to do.
      if (/Cannot find latest.*\.yml|404/i.test(msg) && status.state !== 'downloading') return set({ state: 'none', checkedAt: Date.now() });
      set({ state: 'error', error: msg.split('\n')[0].slice(0, 300), checkedAt: Date.now() });
    });
  }

  // "notify": ask GitHub for the latest release (60 requests an hour without a key; we use 6 a day).
  async function lookUpLatest() {
    const url = process.env.LITEMAIL_UPDATE_API || `https://api.github.com/repos/${REPO}/releases/latest`;
    const res = await net.fetch(url, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'LiteMail-updater' } });
    if (res.status === 404) return null; // no published release yet
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const r = await res.json();
    return { version: String(r.tag_name || '').replace(/^v/, ''), notes: notesText(r.body), url: r.html_url || RELEASES };
  }

  async function check({ manual = false } = {}) {
    if (mode === 'source' || mode === 'store') return status;
    if (status.state === 'ready' || (status.state === 'downloading' && !manual)) return status;
    try {
      if (au) {
        await au.checkForUpdates();
      } else {
        set({ state: 'checking', error: null });
        const r = await lookUpLatest();
        if (r && r.version && newer(r.version, status.current)) set({ state: 'available', ...r, checkedAt: Date.now() });
        else set({ state: 'none', checkedAt: Date.now() });
      }
    } catch (e) {
      if (status.state !== 'none') set({ state: 'error', error: String(e?.message || e).split('\n')[0].slice(0, 300), checkedAt: Date.now() });
    }
    return status;
  }

  function schedule() {
    clearTimeout(timer);
    clearInterval(timer);
    if (mode === 'source' || mode === 'store' || settings().autoUpdate === false) return;
    timer = setTimeout(() => {
      check();
      timer = setInterval(() => check(), EVERY);
    }, FIRST_CHECK);
  }

  return {
    status: () => status,
    check,
    schedule,
    install() {
      if (status.state === 'ready' && au) {
        beforeInstall();
        // Windows: run the installer silently and reopen LiteMail afterwards.
        setImmediate(() => au.quitAndInstall(true, true));
        return true;
      }
      shell.openExternal(status.url || RELEASES);
      return false;
    },
    openReleases: () => shell.openExternal(status.url || RELEASES),
  };
}

module.exports = { createUpdater, newer, notesText, detectMode };
