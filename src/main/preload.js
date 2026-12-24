const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => async (arg) => {
  try {
    return await ipcRenderer.invoke(ch, arg);
  } catch (e) {
    throw new Error(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  }
};

contextBridge.exposeInMainWorld('api', {
  init: call('app:init'),
  testAccount: call('accounts:test'),
  addAccount: call('accounts:add'),
  removeAccount: call('accounts:remove'),
  unlockAccount: call('accounts:unlock'),
  dismissMigrationNotice: call('migration:dismiss'),
  enableDemo: call('demo:enable'),
  list: call('mail:list'),
  get: call('mail:get'),
  action: call('mail:action'),
  print: call('mail:print'),
  showFile: call('file:show'),
  setSenderCategory: call('sender:setCategory'),
  restoreSenderCategories: call('sender:restoreCategories'),
  transfer: call('mail:transfer'),
  contactsSearch: call('contacts:search'),
  contacts: call('contacts:list'),
  saveContact: call('contacts:save'),
  removeContact: call('contacts:remove'),
  restoreContact: call('contacts:restore'),
  undoTransfer: call('mail:undoTransfer'),
  folders: call('folders:list'),
  createFolder: call('folders:create'),
  snooze: call('mail:snooze'),
  unsnooze: call('mail:unsnooze'),
  send: call('mail:send'),
  cancelScheduled: call('scheduled:cancel'),
  saveAttachment: call('attachment:save'),
  pickAttachments: call('attachment:pick'),
  setSettings: call('settings:set'),
  openExternal: call('open:external'),
  connectorStatus: call('connector:status'),
  updateStatus: call('update:status'),
  checkForUpdates: call('update:check'),
  installUpdate: call('update:install'),
  openReleases: call('update:releases'),
  copyText: call('clipboard:write'),
  googleSignIn: call('google:signin'),
  googleCancel: call('google:cancel'),
  setSecrets: call('secrets:set'),
  aiRun: call('ai:run'),
  aiCancel: call('ai:cancel'),
  aiSuggest: call('ai:suggest'),
  aiTest: call('ai:test'),
  on: (ch, fn) => {
    if (!['mail:changed', 'mail:open', 'ai:chunk', 'connector:draft', 'connector:notice', 'update:status'].includes(ch)) return;
    ipcRenderer.on(ch, (_e, data) => fn(data));
  },
});
