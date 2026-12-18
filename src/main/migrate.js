// One-time move from the app's old name ("Spark Mail") to LiteMail: on the first start with no LiteMail data,
// copy accounts, settings, contacts and the rest over. The old folder is left as it was.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const OLD_NAMES = ['Spark Mail'];
// Browser caches and per-run files are rebuilt by the app; the connector files are rewritten when it starts.
const SKIP = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'blob_storage',
  'Service Worker', 'Shared Dictionary', 'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile',
  'connector.json', 'connector',
]);

function migrateFromOldName() {
  try {
    const dest = app.getPath('userData');
    const hasData = (dir) => ['state.json', 'accounts.json'].some((f) => fs.existsSync(path.join(dir, f)));
    if (hasData(dest)) return null;
    const roots = process.env.LITEMAIL_MIGRATE_FROM ? [process.env.LITEMAIL_MIGRATE_FROM] : OLD_NAMES.map((n) => path.join(app.getPath('appData'), n));
    const src = roots.find((d) => d !== dest && hasData(d));
    if (!src) return null;
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(src, dest, {
      recursive: true,
      force: false,
      errorOnExist: false,
      filter: (p) => !SKIP.has(path.basename(p)),
    });
    fs.writeFileSync(path.join(dest, 'migrated-from.txt'), `${src}\n${new Date().toISOString()}\n`);
    return src;
  } catch (e) {
    console.error('Could not copy data from the old app folder:', e.message);
    return null;
  }
}

module.exports = { migrateFromOldName };
