// Google OAuth 2.0 for installed apps: loopback redirect + PKCE, then XOAUTH2 for IMAP/SMTP.
const http = require('http');
const crypto = require('crypto');
const { shell } = require('electron');

const GOOGLE = {
  // Overridable for testing against a local mock server.
  authUrl: process.env.LITEMAIL_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: process.env.LITEMAIL_GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  scope: 'https://mail.google.com/ openid email profile',
};

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function decodeJwtPayload(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
  } catch {
    return {};
  }
}

async function tokenRequest(params) {
  const res = await fetch(GOOGLE.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google sign-in failed: ${data.error_description || data.error || res.status}`);
  return data;
}

const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font:16px system-ui;display:grid;place-items:center;height:90vh;color:#1d1d1f">
<div style="text-align:center"><h2>${title}</h2><p>${body}</p></div></body>`;

let active = null; // only one sign-in at a time

// Opens the browser to Google's consent screen and resolves with account details and tokens.
function signInWithGoogle({ clientId, clientSecret, loginHint }) {
  if (!clientId) return Promise.reject(new Error('No Google OAuth client ID configured. Add one in Settings → Google sign-in.'));
  if (active) active.cancel(new Error('Sign-in restarted'));

  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));

  return new Promise((resolve, reject) => {
    let redirectUri;
    let finished = false;
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/') { res.writeHead(404).end(); return; }
      const err = url.searchParams.get('error');
      const code = url.searchParams.get('code');
      if (url.searchParams.get('state') !== state || (!code && !err)) {
        res.writeHead(400, { 'Content-Type': 'text/html' }).end(PAGE('Invalid request', 'Please try again from LiteMail.'));
        return;
      }
      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE('Sign-in cancelled', 'You can close this tab.'));
        return done(new Error(err === 'access_denied' ? 'Google sign-in was cancelled.' : `Google sign-in failed: ${err}`));
      }
      try {
        const tok = await tokenRequest({
          code,
          client_id: clientId,
          client_secret: clientSecret || '',
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        });
        if (!tok.refresh_token) throw new Error('Google did not return a refresh token. Remove LiteMail from your Google account’s third-party access and try again.');
        if (!String(tok.scope || '').includes('https://mail.google.com/')) throw new Error('Mail access was not granted. Tick the Gmail permission on the consent screen.');
        const id = decodeJwtPayload(tok.id_token || '');
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE('You’re signed in ✓', 'Return to LiteMail. You can close this tab.'));
        done(null, {
          email: id.email,
          name: id.name || '',
          oauth: {
            provider: 'google',
            clientId,
            clientSecret: clientSecret || '',
            refreshToken: tok.refresh_token,
            accessToken: tok.access_token,
            expires: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
          },
        });
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(PAGE('Sign-in failed', String(e.message).replace(/</g, '&lt;')));
        done(e);
      }
    });

    const timer = setTimeout(() => done(new Error('Google sign-in timed out.')), 5 * 60e3);
    function done(err, value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      active = null;
      setTimeout(() => server.close(), 500);
      err ? reject(err) : resolve(value);
    }
    active = { cancel: done };

    server.listen(0, '127.0.0.1', () => {
      redirectUri = `http://127.0.0.1:${server.address().port}`;
      const q = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: GOOGLE.scope,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline',
        prompt: 'consent',
        state,
      });
      if (loginHint) q.set('login_hint', loginHint);
      shell.openExternal(`${GOOGLE.authUrl}?${q}`);
    });
    server.on('error', done);
  });
}

function cancelSignIn() {
  if (active) active.cancel(new Error('Google sign-in was cancelled.'));
}

// Returns a valid access token, refreshing it when it is about to expire. Mutates `oauth`.
async function accessToken(oauth) {
  if (oauth.accessToken && oauth.expires > Date.now() + 60e3) return oauth.accessToken;
  const tok = await tokenRequest({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret || '',
    refresh_token: oauth.refreshToken,
    grant_type: 'refresh_token',
  });
  oauth.accessToken = tok.access_token;
  oauth.expires = Date.now() + (Number(tok.expires_in) || 3600) * 1000;
  if (tok.refresh_token) oauth.refreshToken = tok.refresh_token;
  return oauth.accessToken;
}

module.exports = { signInWithGoogle, cancelSignIn, accessToken };
