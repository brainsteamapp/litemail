// Local address book. Contacts are learned from mail you send (a strong signal) and from people who write
// to you, plus any you add yourself. Stored in contacts.json next to the app's other data.
const addressparser = require('nodemailer/lib/addressparser');

// Senders that are machines, not people: never learned from incoming mail.
const MACHINE = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?|news(letter)?s?|updates?|digest|automated|auto-?confirm)([._+-]|$)/i;
const MAX_COUNTED = 20000; // message ids already counted, so re-listing a folder doesn't count twice
const DAY = 864e5;

const lc = (s) => String(s || '').trim().toLowerCase();
// Lowercase without accents, so "zoe" finds "Zoë" and "jose" finds "José".
const fold = (s) => lc(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const validEmail = (e) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(e);

function parseList(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.flatMap(parseList);
  if (typeof v === 'object') return v.address ? [{ name: v.name || '', address: v.address }] : [];
  const out = [];
  const walk = (list) => list.forEach((a) => (a.group ? walk(a.group) : a.address && out.push({ name: a.name || '', address: a.address })));
  walk(addressparser(String(v)));
  return out;
}

class Contacts {
  // load() -> saved object or null; save(obj) persists it; selfEmails() -> your own addresses (never contacts)
  constructor({ load, save, selfEmails = () => [] }) {
    this._save = save;
    this.selfEmails = selfEmails;
    const d = load() || {};
    this.contacts = new Map(Object.entries(d.contacts || {}));
    this.counted = d.counted || [];
    this.countedSet = new Set(this.counted);
    this.seeded = d.seeded || {};
    this.timer = null;
  }

  persist() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 1500);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    this._save({ v: 1, contacts: Object.fromEntries(this.contacts), counted: this.counted, seeded: this.seeded });
  }

  isSelf(email) {
    return this.selfEmails().some((e) => lc(e) === email);
  }

  touch(addr, { name, sent = 0, recv = 0, at = Date.now(), unhide = false }) {
    const email = lc(addr);
    if (!validEmail(email) || this.isSelf(email)) return null;
    let c = this.contacts.get(email);
    if (!c) {
      c = { email, name: '', sent: 0, recv: 0, lastSent: 0, lastRecv: 0, favorite: false, manual: false, hidden: false, nameSet: false };
      this.contacts.set(email, c);
    }
    const n = String(name || '').trim().replace(/^["']|["']$/g, '');
    // A name you typed yourself wins; otherwise keep the most recent real name seen.
    if (n && !c.nameSet && lc(n) !== email) c.name = n;
    if (sent) { c.sent += sent; c.lastSent = Math.max(c.lastSent, at); }
    if (recv) { c.recv += recv; c.lastRecv = Math.max(c.lastRecv, at); }
    if (unhide) c.hidden = false;
    return c;
  }

  markCounted(key) {
    if (!key || this.countedSet.has(key)) return false;
    this.countedSet.add(key);
    this.counted.push(key);
    if (this.counted.length > MAX_COUNTED) this.countedSet.delete(this.counted.shift());
    return true;
  }

  // You sent a message: everyone on it is a contact (and comes back even if you removed them).
  noteSent(msg, at = Date.now()) {
    for (const a of [...parseList(msg.to), ...parseList(msg.cc), ...parseList(msg.bcc)]) this.touch(a.address, { name: a.name, sent: 1, at, unhide: true });
    this.persist();
  }

  // Messages found in your Sent folder (first-run seeding, or viewing Sent).
  noteSentMessages(msgs) {
    let changed = false;
    for (const m of msgs) {
      if (!this.markCounted('s:' + (m.messageId || m.id))) continue;
      const at = Date.parse(m.date) || Date.now();
      for (const a of [...parseList(m.to), ...parseList(m.cc)]) this.touch(a.address, { name: a.name, sent: 1, at });
      changed = true;
    }
    if (changed) this.persist();
  }

  // Messages you received: only people (not newsletters, notifications or no-reply robots).
  noteReceived(msgs) {
    let changed = false;
    for (const m of msgs) {
      const from = m.from && m.from.address;
      if (!from || m.category !== 'people' || MACHINE.test(from.split('@')[0])) continue;
      if (!this.markCounted('r:' + (m.messageId || m.id))) continue;
      this.touch(from, { name: m.from.name, recv: 1, at: Date.parse(m.date) || Date.now() });
      changed = true;
    }
    if (changed) this.persist();
  }

  score(c, now = Date.now()) {
    const last = Math.max(c.lastSent || 0, c.lastRecv || 0);
    const age = last ? (now - last) / DAY : 3650;
    // Sending to someone counts 4x as much as hearing from them; old contact fades out over months.
    return (c.sent * 4 + c.recv + (c.manual ? 2 : 0)) / (1 + age / 45) + (c.favorite ? 1000 : 0);
  }

  // Autocomplete. Every word typed must start a word of the name, or start the address or its domain.
  search(q, { limit = 8, exclude = [] } = {}) {
    const skip = new Set(exclude.map(lc));
    const tokens = fold(q).split(/[\s,;<>"]+/).filter(Boolean);
    const now = Date.now();
    const out = [];
    for (const c of this.contacts.values()) {
      if (c.hidden || skip.has(c.email) || this.isSelf(c.email)) continue;
      // Only show addresses you've had a real exchange with (or saved): one stray message isn't enough.
      if (!c.manual && !c.favorite && c.sent === 0 && c.recv < 2) continue;
      let quality = 1;
      if (tokens.length) {
        const name = fold(c.name);
        const words = name.split(/[\s.,'"()-]+/).filter(Boolean);
        const [local, domain = ''] = c.email.split('@');
        let ok = true;
        let best = 0;
        for (const t of tokens) {
          if (c.email.startsWith(t) || words.some((w) => w.startsWith(t)) || name.startsWith(t)) best = Math.max(best, 3);
          else if (local.split(/[._+-]/).some((p) => p.startsWith(t)) || domain.startsWith(t)) best = Math.max(best, 2);
          else if (t.length >= 3 && c.email.includes(t)) best = Math.max(best, 1);
          else { ok = false; break; }
        }
        if (!ok) continue;
        quality = best;
      }
      out.push({ c, quality, score: this.score(c, now) });
    }
    out.sort((a, b) => b.quality - a.quality || b.score - a.score);
    return out.slice(0, limit).map(({ c }) => this.view(c));
  }

  view(c) {
    return { email: c.email, name: c.name, favorite: c.favorite, manual: c.manual, sent: c.sent, recv: c.recv, last: Math.max(c.lastSent || 0, c.lastRecv || 0) || null };
  }

  // Everything for the Contacts window, most contacted first.
  list() {
    const now = Date.now();
    return [...this.contacts.values()]
      .filter((c) => !c.hidden && !this.isSelf(c.email) && (c.manual || c.favorite || c.sent > 0 || c.recv > 0))
      .sort((a, b) => this.score(b, now) - this.score(a, now))
      .map((c) => this.view(c));
  }

  // Add or edit. `email` may change (from `original`): the history moves with it.
  save({ email, name, favorite, original }) {
    const e = lc(email);
    if (!validEmail(e)) throw new Error('That doesn’t look like an email address');
    if (this.isSelf(e)) throw new Error('That’s one of your own accounts');
    const from = original ? lc(original) : e;
    let c = this.contacts.get(from);
    if (from !== e) {
      if (this.contacts.has(e) && !this.contacts.get(e).hidden) throw new Error(`${e} is already in your contacts`);
      this.contacts.delete(from);
      if (c) c.email = e;
    }
    if (!c) c = this.contacts.get(e) || { email: e, name: '', sent: 0, recv: 0, lastSent: 0, lastRecv: 0, favorite: false, manual: true, hidden: false, nameSet: false };
    c.manual = true;
    c.hidden = false;
    if (name !== undefined) { c.name = String(name).trim(); c.nameSet = true; }
    if (favorite !== undefined) c.favorite = !!favorite;
    this.contacts.set(e, c);
    this.persist();
    return this.view(c);
  }

  // Removed contacts stay hidden (so they aren't re-learned from incoming mail) until you email them again.
  remove(email) {
    const c = this.contacts.get(lc(email));
    if (!c) return null;
    const before = { ...c };
    c.hidden = true;
    c.favorite = false;
    c.manual = false;
    this.persist();
    return before;
  }

  restore(saved) {
    if (!saved || !saved.email) return;
    this.contacts.set(lc(saved.email), { ...saved, hidden: false });
    this.persist();
  }
}

module.exports = { Contacts, parseList };
