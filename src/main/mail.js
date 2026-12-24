// IMAP/SMTP account wrapper: list, read, flag, move, search, send, watch for new mail.
const { ImapFlow } = require('imapflow');
const { embedDataImages } = require('./signature');
const nodemailer = require('nodemailer');
const { simpleParser } = require('mailparser');
const { categorize } = require('./categorize');
const { accessToken } = require('./oauth');

const LIST_LIMIT = 150;

function decodeQP(str) {
  const bytes = [];
  const s = str.replace(/=\r?\n/g, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) {
      bytes.push(parseInt(s.substr(i + 1, 2), 16));
      i += 2;
    } else bytes.push(s.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

function decodePart(buf, encoding, charset) {
  let raw = buf;
  const enc = (encoding || '').toLowerCase();
  if (enc === 'base64') raw = Buffer.from(buf.toString('ascii'), 'base64');
  else if (enc === 'quoted-printable') raw = decodeQP(buf.toString('binary'));
  try {
    return new TextDecoder(charset || 'utf-8').decode(raw);
  } catch {
    return raw.toString('utf8');
  }
}

function toSnippet(text, isHtml) {
  let t = text;
  if (isHtml) {
    t = t
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"');
  }
  return t.replace(/\s+/g, ' ').trim().slice(0, 200);
}

// Find the best part for a preview snippet in a BODYSTRUCTURE tree.
function findTextPart(node) {
  if (!node) return null;
  if (node.childNodes && node.childNodes.length) {
    let html = null;
    for (const c of node.childNodes) {
      const found = findTextPart(c);
      if (found && !found.html) return found;
      if (found && !html) html = found;
    }
    return html;
  }
  if (node.disposition === 'attachment') return null;
  if (node.type === 'text/plain') return { part: node.part || '1', enc: node.encoding, cs: node.parameters?.charset };
  if (node.type === 'text/html') return { part: node.part || '1', enc: node.encoding, cs: node.parameters?.charset, html: true };
  return null;
}

function hasAttachments(node) {
  if (!node) return false;
  if (node.disposition === 'attachment') return true;
  return (node.childNodes || []).some(hasAttachments);
}

function addr(a) {
  if (!a) return [];
  return a.map((x) => ({ name: x.name || '', address: (x.address || '').toLowerCase() }));
}

// Turn low-level IMAP/SMTP errors into messages that say what actually went wrong.
function explain(e, cfg, kind = 'IMAP') {
  if (!e || e.explained) return e;
  const srv = kind === 'SMTP' ? cfg.smtp : cfg.imap;
  const where = `${srv?.host}:${srv?.port}`;
  const server = (e.responseText || e.response || '').toString().replace(/^\d{3}[ -]?/, '').trim();
  let msg;
  if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') msg = `Can't find the ${kind} server "${srv?.host}". Check the server name.`;
  else if (e.code === 'ECONNREFUSED') msg = `The ${kind} server ${where} refused the connection. Check the port number.`;
  else if (e.code === 'ETIMEDOUT' || e.code === 'ESOCKET' || e.code === 'ECONNECTION' || e.code === 'NoConnection')
    msg = `Couldn't connect to the ${kind} server ${where}. Check the port and the SSL/TLS setting.`;
  else if (e.authenticationFailed || e.code === 'EAUTH' || /AUTHENTICATIONFAILED|authentication failed|invalid credentials/i.test(server))
    msg = `${kind} login failed${server ? ` (server said: "${server}")` : ''}. Check the username and use an app-specific password, not your normal password.`;
  else if (/wrong version number|certificate|SSL|TLS/i.test(e.message)) msg = `Secure connection to ${where} failed: ${e.message}. Check the port and the SSL/TLS setting.`;
  else msg = server ? `${kind} server error: ${server}` : `${kind} error: ${e.message}`;
  const out = new Error(msg);
  out.explained = true;
  out.authenticationFailed = !!e.authenticationFailed;
  return out;
}

const ROLES = ['inbox', 'sent', 'drafts', 'archive', 'trash', 'junk'];
// Flags that make sense to carry over when a message is copied to another account.
const KEEP_FLAGS = new Set(['\\Seen', '\\Flagged', '\\Answered', '\\Draft']);

// Flatten the folder map into a list for the UI: [{path, name, delimiter, specialUse, noselect, role}]
function folderEntries(folders) {
  const roleOf = new Map();
  for (const r of ROLES) if (folders[r] && !roleOf.has(folders[r])) roleOf.set(folders[r], r);
  const all = folders.all.length ? folders.all : ROLES.filter((r) => folders[r]).map((r) => ({ path: folders[r], name: folders[r], delimiter: '/', specialUse: null, noselect: false }));
  return all.map((f) => ({ ...f, role: roleOf.get(f.path) || (f.path.toUpperCase() === 'INBOX' ? 'inbox' : null) }));
}

// An error whose message is already written for the user (explain() passes it through unchanged).
function userError(msg) {
  const e = new Error(msg);
  e.explained = true;
  return e;
}

function splitPath(folders, path) {
  const f = folders?.all.find((x) => x.path === path);
  const d = f?.delimiter || '/';
  return path.split(d);
}

class MailAccount {
  constructor(cfg, { onNewMail } = {}) {
    this.cfg = cfg; // {id, name, email, imap:{host,port,secure}, smtp:{host,port,secure}, user, pass, color}
    this.id = cfg.id;
    this.client = null;
    this.watcher = null;
    this.folders = null;
    this.onNewMail = onNewMail;
    this.queue = Promise.resolve();
  }

  // Password accounts use LOGIN/PLAIN; OAuth accounts (Gmail sign-in) use XOAUTH2 with a fresh access token.
  async auth() {
    if (this.cfg.oauth) return { user: this.cfg.email, accessToken: await accessToken(this.cfg.oauth) };
    return { user: this.cfg.user, pass: this.cfg.pass };
  }

  async imapOptions() {
    return {
      host: this.cfg.imap.host,
      port: Number(this.cfg.imap.port),
      secure: !!this.cfg.imap.secure,
      auth: await this.auth(),
      logger: false,
      emitLogs: false,
    };
  }

  // Serialize operations on the shared connection (imapflow allows one mailbox lock at a time).
  run(fn) {
    const p = this.queue.then(async () => {
      await this.ensure();
      try {
        return await fn(this.client);
      } catch (e) {
        throw explain(e, this.cfg);
      }
    });
    this.queue = p.catch(() => {});
    return p;
  }

  async ensure() {
    if (this.client && this.client.usable) return;
    this.client = new ImapFlow(await this.imapOptions());
    this.client.on('error', () => {});
    try {
      await this.client.connect();
    } catch (e) {
      throw explain(e, this.cfg);
    }
    if (!this.folders) await this.loadFolders();
  }

  async loadFolders() {
    const list = await this.client.list();
    const f = { inbox: 'INBOX', all: [] };
    for (const box of list) {
      f.all.push({
        path: box.path,
        name: box.name,
        delimiter: box.delimiter || '/',
        specialUse: box.specialUse || null,
        noselect: !!(box.flags && (box.flags.has('\\Noselect') || box.flags.has('\\NonExistent'))),
      });
      const su = box.specialUse;
      if (su === '\\Sent') f.sent = box.path;
      else if (su === '\\Drafts') f.drafts = box.path;
      else if (su === '\\Trash') f.trash = box.path;
      else if (su === '\\Junk') f.junk = box.path;
      else if (su === '\\Archive') f.archive = box.path;
      else if (su === '\\All' && !f.archive) f.archive = box.path;
    }
    const byName = (re) => list.find((b) => re.test(b.name))?.path;
    f.sent ||= byName(/^sent( items| mail)?$/i);
    f.drafts ||= byName(/^drafts?$/i);
    f.trash ||= byName(/^(trash|deleted( items| messages)?|bin)$/i);
    f.junk ||= byName(/^(junk|spam)( e-?mail)?$/i);
    f.archive ||= byName(/^archive$/i);
    this.folders = f;
  }

  async test() {
    const c = new ImapFlow(await this.imapOptions());
    c.on('error', () => {});
    try {
      await c.connect();
      await c.logout();
    } catch (e) {
      throw explain(e, this.cfg, 'IMAP');
    }
    const t = await this.transport();
    try {
      await t.verify();
    } catch (e) {
      throw explain(e, this.cfg, 'SMTP');
    } finally {
      t.close();
    }
  }

  async getFolders() {
    await this.run(async () => {});
    return this.folders;
  }

  // Every folder on the account, with its role (inbox, sent, archive, ...) when it has one.
  async folderList({ refresh = false } = {}) {
    return this.run(async (client) => {
      if (refresh || !this.folders) await this.loadFolders();
      return folderEntries(this.folders);
    });
  }

  async createFolder(name, parent) {
    name = String(name || '').trim();
    if (!name) throw userError('Folder name is empty');
    return this.run(async (client) => {
      let res;
      try {
        res = await client.mailboxCreate(parent ? [...splitPath(this.folders, parent), name] : name);
      } catch (e) {
        throw userError(`Couldn't create folder “${name}”: ${e.responseText || e.message}`);
      }
      if (res && res.created === false) throw userError(`A folder named “${name}” already exists`);
      await this.loadFolders();
      return res.path;
    });
  }

  // Move or copy messages to any folder (a real path). Returns the UIDs the messages got in the
  // destination, when the server reports them (UIDPLUS), so the move can be undone.
  async transfer(path, uids, dest, { copy = false } = {}) {
    if (!dest) throw new Error('No destination folder');
    if (dest === path) throw userError('The message is already in that folder');
    return this.run(async (client) => {
      if (this.folders && !this.folders.all.some((f) => f.path === dest)) await this.loadFolders();
      if (this.folders && !this.folders.all.some((f) => f.path === dest)) throw userError(`Folder “${dest}” no longer exists`);
      const lock = await client.getMailboxLock(path);
      try {
        const fn = copy ? 'messageCopy' : 'messageMove';
        const res = await client[fn](uids.join(','), dest, { uid: true });
        const map = res && res.uidMap instanceof Map ? res.uidMap : null;
        // No result, or the server mapped none of them: the messages were already gone.
        const uidplus = client.capabilities && client.capabilities.has('UIDPLUS');
        if (!res || (map && map.size === 0) || (!map && uidplus)) throw userError('That message is no longer in this folder. Refresh to see the latest.');
        return { dest, uids: map ? uids.map((u) => map.get(Number(u))).filter(Boolean) : null };
      } catch (e) {
        if (e.explained) throw e;
        throw userError(`Couldn't ${copy ? 'copy' : 'move'} to “${dest}”: ${e.responseText || e.message}`);
      } finally {
        lock.release();
      }
    });
  }

  resolve(folder) {
    // folder may be a role ('inbox','sent',...) or a real path
    return (this.folders && this.folders[folder]) || folder;
  }

  async list(folderRole, { limit = LIST_LIMIT, search, path: exactPath } = {}) {
    return this.run(async (client) => {
      const path = exactPath || this.resolve(folderRole);
      if (!path) return [];
      const lock = await client.getMailboxLock(path);
      try {
        const exists = client.mailbox.exists;
        if (!exists) return [];
        let range;
        let useUid = false;
        if (search) {
          const uids = await client.search(
            { or: [{ subject: search }, { from: search }, { to: search }, { body: search }] },
            { uid: true }
          );
          if (!uids || !uids.length) return [];
          range = uids.slice(-limit).join(',');
          useUid = true;
        } else {
          range = `${Math.max(1, exists - limit + 1)}:*`;
        }
        const msgs = [];
        for await (const m of client.fetch(
          range,
          {
            uid: true,
            flags: true,
            envelope: true,
            internalDate: true,
            bodyStructure: true,
            headers: ['list-unsubscribe', 'list-id', 'precedence', 'auto-submitted', 'x-auto-response-suppress', 'feedback-id'],
          },
          { uid: useUid }
        )) {
          msgs.push(m);
        }

        // Second pass: fetch preview text parts, grouped by part id.
        const want = new Map();
        for (const m of msgs) {
          const tp = findTextPart(m.bodyStructure);
          m._tp = tp;
          if (tp) {
            if (!want.has(tp.part)) want.set(tp.part, []);
            want.get(tp.part).push(m.uid);
          }
        }
        const snippets = new Map();
        for (const [part, uids] of want) {
          for await (const r of client.fetch(uids.join(','), { uid: true, bodyParts: [part] }, { uid: true })) {
            const buf = r.bodyParts?.get(part);
            if (!buf) continue;
            const m = msgs.find((x) => x.uid === r.uid);
            const head = buf.length > 20000 ? buf.subarray(0, 20000) : buf;
            snippets.set(r.uid, toSnippet(decodePart(head, m._tp.enc, m._tp.cs), m._tp.html));
          }
        }

        return msgs.map((m) => {
          const headers = (m.headers || Buffer.alloc(0)).toString();
          const from = addr(m.envelope.from)[0] || { name: '', address: '' };
          return {
            id: `${this.id}|${path}|${m.uid}`,
            accountId: this.id,
            folder: path,
            uid: m.uid,
            messageId: m.envelope.messageId,
            inReplyTo: m.envelope.inReplyTo,
            subject: m.envelope.subject || '(no subject)',
            from,
            to: addr(m.envelope.to),
            cc: addr(m.envelope.cc),
            date: (m.envelope.date || m.internalDate || new Date()).toISOString(),
            seen: m.flags.has('\\Seen'),
            flagged: m.flags.has('\\Flagged'),
            answered: m.flags.has('\\Answered'),
            attachments: hasAttachments(m.bodyStructure),
            snippet: snippets.get(m.uid) || '',
            category: categorize(from, headers, this.cfg.email),
          };
        });
      } finally {
        lock.release();
      }
    });
  }

  // `peek` reads the message without marking it read (used by the Claude connector).
  async get(path, uid, { peek = false } = {}) {
    return this.run(async (client) => {
      const lock = await client.getMailboxLock(path);
      try {
        const dl = await client.download(String(uid), undefined, { uid: true });
        if (!dl || !dl.content) throw userError('That message is no longer in this folder. Refresh to see the latest.');
        const parsed = await simpleParser(dl.content);
        if (!peek) await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
        return {
          meta: {
            messageId: parsed.messageId || null,
            subject: parsed.subject || '(no subject)',
            from: parsed.from ? addr(parsed.from.value)[0] || null : null,
            to: parsed.to ? addr([].concat(parsed.to).flatMap((x) => x.value)) : [],
            cc: parsed.cc ? addr([].concat(parsed.cc).flatMap((x) => x.value)) : [],
            date: (parsed.date || new Date()).toISOString(),
          },
          html: parsed.html || null,
          text: parsed.text || '',
          references: parsed.references || [],
          replyTo: parsed.replyTo ? addr(parsed.replyTo.value) : [],
          listUnsubscribe:
            (parsed.headerLines || []).find((h) => h.key === 'list-unsubscribe')?.line.replace(/^list-unsubscribe:\s*/i, '') || null,
          attachments: (parsed.attachments || [])
            .filter((a) => a.contentDisposition !== 'inline' || !a.cid)
            .map((a, i) => ({ index: i, filename: a.filename || `attachment-${i + 1}`, size: a.size, contentType: a.contentType })),
          inline: (parsed.attachments || [])
            .filter((a) => a.cid)
            .map((a) => ({ cid: a.cid, dataUrl: `data:${a.contentType};base64,${a.content.toString('base64')}` })),
        };
      } finally {
        lock.release();
      }
    });
  }

  async attachment(path, uid, index) {
    return this.run(async (client) => {
      const lock = await client.getMailboxLock(path);
      try {
        const { content } = await client.download(String(uid), undefined, { uid: true });
        const parsed = await simpleParser(content);
        const list = (parsed.attachments || []).filter((a) => a.contentDisposition !== 'inline' || !a.cid);
        const a = list[index];
        return a ? { filename: a.filename || `attachment-${index + 1}`, content: a.content } : null;
      } finally {
        lock.release();
      }
    });
  }

  async flag(path, uids, flag, on) {
    return this.run(async (client) => {
      const lock = await client.getMailboxLock(path);
      try {
        const fn = on ? 'messageFlagsAdd' : 'messageFlagsRemove';
        await client[fn](uids.join(','), [flag], { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async move(path, uids, destRole) {
    return this.run(async (client) => {
      let dest = this.resolve(destRole);
      if (!dest && destRole === 'archive') {
        await client.mailboxCreate('Archive').catch(() => {});
        this.folders.archive = dest = 'Archive';
      }
      if (!dest) throw new Error(`No ${destRole} folder on this account`);
      const lock = await client.getMailboxLock(path);
      try {
        if (destRole === 'trash' && path === dest) {
          await client.messageDelete(uids.join(','), { uid: true });
        } else {
          await client.messageMove(uids.join(','), dest, { uid: true });
        }
      } finally {
        lock.release();
      }
    });
  }

  // Recipients of your most recent sent mail (headers only), used to learn your contacts on first run.
  async recentSent(limit = 400) {
    return this.run(async (client) => {
      const path = this.folders.sent;
      if (!path) return [];
      const lock = await client.getMailboxLock(path);
      try {
        const exists = client.mailbox.exists;
        if (!exists) return [];
        const out = [];
        for await (const m of client.fetch(`${Math.max(1, exists - limit + 1)}:*`, { uid: true, envelope: true, internalDate: true })) {
          out.push({
            id: `${this.id}|${path}|${m.uid}`,
            messageId: m.envelope.messageId,
            date: (m.envelope.date || m.internalDate || new Date()).toISOString(),
            to: addr(m.envelope.to),
            cc: addr(m.envelope.cc),
          });
        }
        return out;
      } finally {
        lock.release();
      }
    });
  }

  // --- moving between accounts: download from one, upload to the other ---

  // The full original message (raw RFC 822 source), its flags and received date.
  async exportMessage(path, uid) {
    return this.run(async (client) => {
      const lock = await client.getMailboxLock(path);
      try {
        const m = await client.fetchOne(String(uid), { uid: true, source: true, flags: true, internalDate: true }, { uid: true });
        if (!m || !m.source) throw userError('That message is no longer in this folder. Refresh to see the latest.');
        return { raw: m.source, flags: [...(m.flags || [])].filter((f) => KEEP_FLAGS.has(f)), date: m.internalDate || undefined };
      } finally {
        lock.release();
      }
    });
  }

  // Upload a message into a folder. Returns its new UID when the server reports it (UIDPLUS).
  async importMessage(dest, raw, flags, date) {
    return this.run(async (client) => {
      if (!this.folders.all.some((f) => f.path === dest)) await this.loadFolders();
      if (!this.folders.all.some((f) => f.path === dest)) throw userError(`Folder “${dest}” no longer exists`);
      let res;
      try {
        res = await client.append(dest, raw, flags, date);
      } catch (e) {
        throw userError(`Couldn't add the message to “${dest}” on ${this.cfg.email}: ${e.responseText || e.message}`);
      }
      if (!res) throw userError(`${this.cfg.email} didn't accept the message`);
      return res.uid || null;
    });
  }

  // Take messages out of a folder: into Trash (recoverable) when asked and possible, else delete them.
  // Returns where they went in Trash, so the move can be undone.
  async removeMessages(path, uids, { toTrash = true } = {}) {
    return this.run(async (client) => {
      const trash = this.folders.trash;
      const lock = await client.getMailboxLock(path);
      try {
        if (toTrash && trash && trash !== path) {
          const res = await client.messageMove(uids.join(','), trash, { uid: true });
          const map = res && res.uidMap instanceof Map ? res.uidMap : null;
          return { trash, uids: map ? uids.map((u) => map.get(Number(u))).filter(Boolean) : null };
        }
        await client.messageDelete(uids.join(','), { uid: true });
        return { trash: null, uids: null };
      } finally {
        lock.release();
      }
    });
  }

  async transport() {
    const a = await this.auth();
    return nodemailer.createTransport({
      host: this.cfg.smtp.host,
      port: Number(this.cfg.smtp.port),
      secure: !!this.cfg.smtp.secure,
      auth: a.accessToken ? { type: 'OAuth2', user: a.user, accessToken: a.accessToken } : a,
    });
  }

  async send(msg) {
    const { html, attachments: inline } = embedDataImages(msg.html);
    const mail = {
      from: { name: this.cfg.name || '', address: this.cfg.email },
      to: msg.to,
      cc: msg.cc || undefined,
      bcc: msg.bcc || undefined,
      subject: msg.subject,
      text: msg.text,
      html: msg.html ? html : undefined,
      inReplyTo: msg.inReplyTo || undefined,
      references: msg.references || undefined,
      attachments: [...(msg.attachments || []).map((a) => ({ filename: a.filename, path: a.path })), ...inline],
    };
    const t = await this.transport();
    let info;
    try {
      info = await t.sendMail(mail);
    } catch (e) {
      throw explain(e, this.cfg, 'SMTP');
    } finally {
      t.close();
    }
    // Gmail/Outlook store sent copies automatically; others need an APPEND.
    const host = this.cfg.smtp.host.toLowerCase();
    const autoSaves = /gmail|googlemail|office365|outlook|hotmail/.test(host);
    if (!autoSaves) {
      const MailComposer = require('nodemailer/lib/mail-composer');
      const raw = await new MailComposer({ ...mail, messageId: info.messageId }).compile().build();
      await this.run(async (client) => {
        if (this.folders.sent) await client.append(this.folders.sent, raw, ['\\Seen']);
      }).catch(() => {});
    }
    if (msg.inReplyTo && msg.replyToUid && msg.replyToFolder) {
      await this.flag(msg.replyToFolder, [msg.replyToUid], '\\Answered', true).catch(() => {});
    }
    return info.messageId;
  }

  // A second connection that IDLEs on INBOX and reports new mail.
  async watch() {
    try {
      this.watcher = new ImapFlow(await this.imapOptions());
      this.watcher.on('error', () => {});
      this.watcher.on('exists', (d) => {
        if (d.count > d.prevCount) this.onNewMail && this.onNewMail(this.id);
      });
      this.watcher.on('close', () => {
        if (!this.closed) setTimeout(() => this.watch(), 30000);
      });
      await this.watcher.connect();
      await this.watcher.mailboxOpen('INBOX');
    } catch {
      if (!this.closed) setTimeout(() => this.watch(), 60000);
    }
  }

  async close() {
    this.closed = true;
    await Promise.allSettled([this.client?.logout(), this.watcher?.logout()]);
  }
}

module.exports = { folderEntries, MailAccount };
