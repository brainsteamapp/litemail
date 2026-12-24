'use strict';
// Signatures on the sending side: picking the right one for an account (for emails Claude sends through the
// connector) and turning pasted/embedded images into proper inline attachments, which every mail app shows.
//
// settings.signatures = {
//   default: '<html>',                                   used by every account without its own
//   accounts: { [accountId]: { mode: 'own' | 'none', html } },
//   replies: true,                                        also add it to replies and forwards
//   dashes: false,                                        put a "-- " line above it
// }
// Older versions had one plain-text settings.signature; it is used as the default until signatures exists.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function config(settings = {}) {
  if (settings.signatures) return { default: '', accounts: {}, replies: true, dashes: false, ...settings.signatures };
  const old = String(settings.signature || '').trim();
  return { default: old ? esc(old).replace(/\n/g, '<br>') : '', accounts: {}, replies: true, dashes: !!old };
}

function signatureFor(settings, accountId, { reply = false } = {}) {
  const c = config(settings);
  if (reply && !c.replies) return '';
  const own = c.accounts?.[accountId];
  const html = !own ? c.default : own.mode === 'none' ? '' : own.html;
  return hasContent(html) ? String(html) : '';
}

const hasContent = (html) => !!html && (/<img\b/i.test(html) || htmlToText(html).trim() !== '');

function htmlToText(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(div|p|tr|li|h[1-6]|blockquote|table|ul|ol|center)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n')
    .trim();
}

// The signature block as it goes into an email, plus its plain-text version.
function block(settings, accountId, opts) {
  const html = signatureFor(settings, accountId, opts);
  if (!html) return null;
  const dashes = config(settings).dashes;
  return {
    html: `<div class="sm-sig" style="margin-top:16px">${dashes ? '-- <br>' : ''}${html}</div>`,
    text: `${dashes ? '-- \n' : ''}${htmlToText(html)}`,
  };
}

// data: images (pasted logos, images picked from a file) become inline cid: attachments. Gmail and others
// refuse to show data: images in received mail, but always show inline attachments.
function embedDataImages(html) {
  const attachments = [];
  const seen = new Map();
  const out = String(html || '').replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/=\s]+)\2/gi,
    (_m, pre, q, type, b64) => {
      const data = b64.replace(/\s+/g, '');
      let cid = seen.get(data);
      if (!cid) {
        const n = attachments.length + 1;
        cid = `image${n}.${Date.now().toString(36)}@litemail`;
        seen.set(data, cid);
        const ext = type.split('/')[1].toLowerCase().replace('jpeg', 'jpg');
        attachments.push({ cid, filename: `image${n}.${ext}`, content: Buffer.from(data, 'base64'), contentType: type.toLowerCase(), contentDisposition: 'inline' });
      }
      return `${pre}${q}cid:${cid}${q}`;
    }
  );
  return { html: out, attachments };
}

module.exports = { config, signatureFor, block, embedDataImages, htmlToText, hasContent };
