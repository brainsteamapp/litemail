const { folderEntries } = require('./mail');
// In-memory demo account so the UI can be tried without real credentials.
const { categorize } = require('./categorize');

const now = Date.now();
const h = 3600e3;
const SEED = [
  ['Maya Chen', 'maya.chen@acme.io', 'Q1 roadmap review — can we move to Thursday?', 'Hey! Something came up on Wednesday afternoon. Would Thursday 2pm work for the roadmap review? I added the draft slides to the shared folder.', 0.3, '', false, true],
  ['GitHub', 'notifications@github.com', '[litemail] PR #42: Add snooze presets', 'jordan requested your review on: Add snooze presets. 3 files changed, +120 −14.', 1.2, 'List-Id: <litemail.github.com>\nList-Unsubscribe: <mailto:x@github.com>', false],
  ['Daniel Okafor', 'daniel@okafor.dev', 'Dinner Saturday?', "We're thinking of trying that new Ethiopian place on 5th. You in? 7:30-ish.", 2.5, '', false],
  ['The Morning Brew', 'newsletter@morningbrew.com', 'Markets wobble, chips rally, and a very good dog', "Good morning. Here's what you need to know today: tech stocks bounced back after a rough week…", 4, 'List-Unsubscribe: <https://x>\nPrecedence: bulk', true],
  ['Stripe', 'receipts@stripe.com', 'Your receipt from Linear #2048-1193', 'Amount paid $96.00 — Date paid Dec 9, 2026 — Payment method Visa ending 4242.', 6, 'Auto-Submitted: auto-generated', true],
  ['Priya Natarajan', 'priya@studio-np.com', 'Re: Logo concepts v3', "Attached the three directions we discussed. I'm leaning toward B, but curious what you think. Feedback by Friday would be ideal.", 9, '', false, false, true],
  ['Slack', 'no-reply@slack.com', 'You have 4 unread messages in #design', 'Maya Chen: can someone review the new onboarding flow? Jordan: on it after lunch…', 12, '', true],
  ['Substack — Lenny', 'lenny@substack.com', 'How the best PMs run weekly reviews', 'This week: a deep dive into weekly review rituals from 30 top product leaders…', 20, 'List-Unsubscribe: <https://x>', false],
  ['Mom', 'linda.k@family.net', 'Photos from Thanksgiving 📷', "Finally uploaded them! The one of grandpa with the pie is my favourite. Call me this weekend? Love, Mom", 26, '', true, true],
  ['Google', 'no-reply@accounts.google.com', 'Security alert: new sign-in on Linux', 'A new sign-in to your Google Account was detected on a Linux device. If this was you, you don\'t need to do anything.', 30, '', true],
  ['Jordan Lee', 'jordan.lee@acme.io', 'Offsite agenda draft', "First pass at the offsite agenda. Day 1 is strategy, day 2 is hack day. Let me know if anything's missing.", 48, '', true],
  ['Product Hunt Daily', 'hello@digest.producthunt.com', "Today's top 5 launches", 'An AI that names your variables, a calendar for dogs, and three other things you didn\'t know you needed.', 50, 'List-Unsubscribe: <https://x>\nPrecedence: bulk', true],
];

class DemoAccount {
  constructor(cfg) {
    this.cfg = cfg;
    this.id = cfg.id;
    this.folders = { inbox: 'INBOX', sent: 'Sent', drafts: 'Drafts', trash: 'Trash', archive: 'Archive', junk: 'Junk', all: [] };
    this.boxes = { INBOX: [], Sent: [], Trash: [], Archive: [], Drafts: [], Junk: [], Projects: [], 'Projects/Website': [], Receipts: [], Travel: [] };
    this.syncFolders();
    let uid = 1;
    for (const [name, address, subject, body, ago, hdrs, seen, flagged, att] of SEED.slice().reverse()) {
      const from = { name, address };
      this.boxes.INBOX.push({
        uid: uid++,
        messageId: `<demo-${uid}@demo>`,
        subject,
        from,
        to: [{ name: cfg.name, address: cfg.email }],
        cc: [],
        date: new Date(now - ago * h).toISOString(),
        seen: !!seen,
        flagged: !!flagged,
        answered: false,
        attachments: !!att,
        snippet: body.slice(0, 200),
        body,
        category: categorize(from, hdrs, cfg.email),
      });
    }
    // A little sent history, so the demo has contacts to suggest.
    const sent = [
      ['Maya Chen', 'maya.chen@acme.io', 'Re: Q1 roadmap', 6], ['Maya Chen', 'maya.chen@acme.io', 'Slides for Thursday', 30],
      ['Maya Chen', 'maya.chen@acme.io', 'Hiring plan', 80], ['Jordan Lee', 'jordan.lee@acme.io', 'Re: Offsite agenda draft', 20],
      ['Jordan Lee', 'jordan.lee@acme.io', 'Hack day ideas', 120], ['Daniel Okafor', 'daniel@okafor.dev', 'Re: Dinner Saturday?', 10],
      ['Priya Natarajan', 'priya@studio-np.com', 'Logo feedback', 50], ['Mom', 'linda.k@family.net', 'Christmas plans', 200],
      ['Sam Rivera', 'sam.rivera@gmail.com', 'Ski trip?', 300],
    ];
    for (const [name, address, subject, ago] of sent) {
      this.boxes.Sent.push({
        uid: uid++, messageId: `<demo-sent-${uid}@demo>`, subject, from: { name: cfg.name, address: cfg.email },
        to: [{ name, address }], cc: [], date: new Date(now - ago * h).toISOString(),
        seen: true, flagged: false, answered: false, attachments: false, snippet: '', body: '', category: 'people',
      });
    }
    this.nextUid = uid;
  }
  async test() {}
  async getFolders() { return this.folders; }
  syncFolders() {
    const roles = { INBOX: '\\Inbox', Sent: '\\Sent', Drafts: '\\Drafts', Trash: '\\Trash', Archive: '\\Archive', Junk: '\\Junk' };
    this.folders.all = Object.keys(this.boxes).map((p) => ({ path: p, name: p.split('/').pop(), delimiter: '/', specialUse: p === 'INBOX' ? null : roles[p] || null, noselect: false }));
  }
  async folderList() { return folderEntries(this.folders); }
  async createFolder(name, parent) {
    name = String(name || '').trim();
    if (!name) throw new Error('Folder name is empty');
    const path = parent ? `${parent}/${name}` : name;
    if (this.boxes[path]) throw new Error(`Couldn't create folder “${name}”: it already exists`);
    this.boxes[path] = [];
    this.syncFolders();
    return path;
  }
  async transfer(path, uids, dest, { copy = false } = {}) {
    if (dest === path) throw new Error('The message is already in that folder');
    if (!this.boxes[dest]) throw new Error(`Folder “${dest}” no longer exists`);
    const out = [];
    for (const u of uids) {
      const i = (this.boxes[path] || []).findIndex((m) => m.uid === Number(u));
      if (i < 0) continue;
      const m = copy ? { ...this.boxes[path][i] } : this.boxes[path].splice(i, 1)[0];
      m.uid = this.nextUid++;
      this.boxes[dest].push(m);
      out.push(m.uid);
    }
    if (!out.length) throw new Error('Those messages are no longer in this folder');
    return { dest, uids: out };
  }
  async recentSent() {
    return this.boxes.Sent.map((m) => ({ id: `${this.id}|Sent|${m.uid}`, messageId: m.messageId, date: m.date, to: m.to, cc: m.cc }));
  }
  async exportMessage(path, uid) {
    const m = this.find(path, uid);
    if (!m) throw new Error('That message is no longer in this folder. Refresh to see the latest.');
    const MailComposer = require('nodemailer/lib/mail-composer');
    const raw = await new MailComposer({
      from: m.from, to: m.to, cc: m.cc, subject: m.subject, text: m.body || m.snippet || '', date: new Date(m.date), messageId: m.messageId,
    }).compile().build();
    return { raw, flags: [m.seen && '\\Seen', m.flagged && '\\Flagged', m.answered && '\\Answered'].filter(Boolean), date: new Date(m.date) };
  }
  async importMessage(dest, raw, flags = []) {
    if (!this.boxes[dest]) throw new Error(`Folder “${dest}” no longer exists`);
    const { simpleParser } = require('mailparser');
    const p = await simpleParser(raw);
    const one = (a) => ({ name: a?.value?.[0]?.name || '', address: a?.value?.[0]?.address || '' });
    const all = (a) => (a?.value || []).map((x) => ({ name: x.name || '', address: x.address || '' }));
    const from = one(p.from);
    const text = p.text || '';
    const m = {
      uid: this.nextUid++, messageId: p.messageId || `<demo-${Date.now()}@demo>`, subject: p.subject || '(no subject)', from,
      to: all(p.to), cc: all(p.cc), date: (p.date || new Date()).toISOString(),
      seen: flags.includes('\\Seen'), flagged: flags.includes('\\Flagged'), answered: flags.includes('\\Answered'),
      attachments: (p.attachments || []).length > 0, snippet: text.slice(0, 200), body: text,
      category: categorize(from, (p.headerLines || []).map((h) => h.line).join('\n'), this.cfg.email),
    };
    this.boxes[dest].push(m);
    return m.uid;
  }
  async removeMessages(path, uids, { toTrash = true } = {}) {
    if (toTrash && path !== 'Trash') {
      const r = await this.transfer(path, uids, 'Trash');
      return { trash: 'Trash', uids: r.uids };
    }
    for (const u of uids) {
      const i = (this.boxes[path] || []).findIndex((m) => m.uid === Number(u));
      if (i >= 0) this.boxes[path].splice(i, 1);
    }
    return { trash: null, uids: null };
  }
  resolve(r) { return this.folders[r] || r; }
  async list(role, { search, path: exactPath } = {}) {
    const path = exactPath || this.resolve(role);
    let msgs = this.boxes[path] || [];
    if (search) {
      const q = search.toLowerCase();
      msgs = msgs.filter((m) => (m.subject + m.from.name + m.from.address + (m.to || []).map((a) => a.name + ' ' + a.address).join(' ') + m.body).toLowerCase().includes(q));
    }
    return msgs.map(({ body, ...m }) => ({ ...m, id: `${this.id}|${path}|${m.uid}`, accountId: this.id, folder: path }));
  }
  find(path, uid) { return (this.boxes[path] || []).find((m) => m.uid === Number(uid)); }
  async get(path, uid, { peek = false } = {}) {
    const m = this.find(path, uid);
    if (!m) throw new Error('Message not found');
    if (!peek) m.seen = true;
    const paras = m.body.split('\n').map((p) => `<p>${p.replace(/</g, '&lt;')}</p>`).join('');
    return {
      html: `<div style="font-family:system-ui;font-size:15px;line-height:1.55">${paras}<p style="color:#888">— ${m.from.name}</p></div>`,
      text: m.body,
      meta: { messageId: m.messageId || null, subject: m.subject, from: m.from, to: m.to || [], cc: m.cc || [], date: m.date },
      references: [],
      replyTo: [],
      listUnsubscribe: null,
      attachments: m.attachments ? [{ index: 0, filename: 'concepts-v3.pdf', size: 2483112, contentType: 'application/pdf' }] : [],
      inline: [],
    };
  }
  async attachment() { return { filename: 'concepts-v3.pdf', content: Buffer.from('%PDF-1.4\n% demo file\n') }; }
  async flag(path, uids, flag, on) {
    for (const u of uids) {
      const m = this.find(path, u);
      if (!m) continue;
      if (flag === '\\Seen') m.seen = on;
      if (flag === '\\Flagged') m.flagged = on;
      if (flag === '\\Answered') m.answered = on;
    }
  }
  async move(path, uids, role) {
    const dest = this.resolve(role);
    for (const u of uids) {
      const i = this.boxes[path].findIndex((m) => m.uid === Number(u));
      if (i < 0) continue;
      const [m] = this.boxes[path].splice(i, 1);
      if (!(role === 'trash' && path === dest)) this.boxes[dest].push(m);
    }
  }
  async send(msg) {
    this.boxes.Sent.push({
      uid: this.nextUid++,
      messageId: `<demo-sent-${Date.now()}@demo>`,
      subject: msg.subject,
      from: { name: this.cfg.name, address: this.cfg.email },
      to: [{ name: '', address: msg.to }],
      cc: [],
      date: new Date().toISOString(),
      seen: true, flagged: false, answered: false, attachments: false,
      snippet: (msg.text || '').slice(0, 200),
      body: msg.text || '',
      category: 'people',
    });
    return 'demo';
  }
  async watch() {}
  async close() {}
}

module.exports = { DemoAccount };
