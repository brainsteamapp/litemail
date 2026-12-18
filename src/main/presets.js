// Server presets for common providers. Most require an "app password" when 2FA is on.
module.exports = {
  gmail: {
    label: 'Gmail',
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    help: 'Use an App Password: myaccount.google.com → Security → 2-Step Verification → App passwords.',
  },
  outlook: {
    label: 'Outlook / Microsoft 365',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    help: 'Personal Outlook.com accounts may require OAuth; if login fails, enable IMAP and an app password in account security settings.',
  },
  yahoo: {
    label: 'Yahoo',
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    help: 'Generate an app password under Account security.',
  },
  icloud: {
    label: 'iCloud',
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
    help: 'Create an app-specific password at appleid.apple.com. Username is your full iCloud address.',
  },
  fastmail: {
    label: 'Fastmail',
    imap: { host: 'imap.fastmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.fastmail.com', port: 465, secure: true },
    help: 'Create an app password in Settings → Privacy & Security.',
  },
  custom: {
    label: 'Other (IMAP)',
    imap: { host: '', port: 993, secure: true },
    smtp: { host: '', port: 465, secure: true },
    help: 'Enter your provider’s IMAP and SMTP settings.',
  },
};

// Development only: point the Gmail preset at a local test server, e.g. LITEMAIL_GMAIL_IMAP=127.0.0.1:1143:plain
for (const [env, key] of [['LITEMAIL_GMAIL_IMAP', 'imap'], ['LITEMAIL_GMAIL_SMTP', 'smtp']]) {
  if (process.env[env]) {
    const [host, port, mode] = process.env[env].split(':');
    module.exports.gmail[key] = { host, port: Number(port), secure: mode !== 'plain' };
  }
}
