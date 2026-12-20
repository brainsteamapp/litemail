# Microsoft Store submission: copy and paste

Everything Partner Center asks for, in the order it asks. Screenshots are in this folder (1366×768 PNG).

## Properties
- **Category:** Productivity (no subcategory needed)
- **Privacy policy URL:** https://github.com/brainsteamapp/litemail#privacy  (works once the repository is public)
- **Website:** https://github.com/brainsteamapp/litemail
- **Support contact info:** https://github.com/brainsteamapp/litemail/issues
- **Product declarations:** leave the defaults. "This app depends on non-Microsoft drivers or NT services": No.
- **System requirements:** none needed beyond the defaults (Windows 10/11, x64).

## Age ratings questionnaire
- Category: **Utility, productivity, communication or other**.
- Does the app let users interact or exchange content with other users? **Yes** (it is an email client).
- Does it share the user's location with others? **No**
- Does it allow purchases of digital goods? **No**
- Unrestricted web/internet access (browsing)? **No** (it shows emails; it is not a web browser)
- Expected result: rated for all ages, possibly with an "Users Interact" note.

## Packages
Upload `LiteMail-<version>-store.appx` (from the **microsoft-store** artifact of the GitHub Actions run).

## Store listing (English, United States)

**Product name:** LiteMail

**Description:**

LiteMail is a fast, private email client for your desktop.

Your mail stays between you and your mail provider: LiteMail connects straight to your accounts over IMAP and SMTP,
keeps your mail and settings on your computer, and stores passwords with Windows' own encryption. There are no
LiteMail servers, no tracking and no ads.

The Smart Inbox puts the people you actually talk to first, and groups notifications and newsletters so they don't
bury what matters. Pin important threads, snooze the rest, and schedule messages to send later.

Works with Gmail (including Google sign-in), Outlook.com, iCloud, Yahoo, Fastmail and any IMAP email account, and
handles several accounts side by side, with moving and copying between them.

Optional Claude integration (bring your own Anthropic API key) summarises long threads, suggests replies and helps
you draft. It only sends an email to Claude when you ask it to.

**What's new in this version:** First release.

**Product features** (one per line):
- Smart Inbox: People first, notifications and newsletters grouped
- Several accounts side by side, with moving and copying between them
- Gmail, Outlook.com, iCloud, Yahoo, Fastmail and any IMAP account
- Pin, snooze and send later
- Contacts with autocomplete, built from the people you write to
- Print and save emails as PDF
- Keyboard shortcuts for everything
- Optional Claude summaries and reply drafts (your own API key)
- Light and dark themes
- Private: no LiteMail servers, mail stays on your computer

**Screenshots** (Desktop): upload in this order, with these captions:
1. `1-inbox-light.png`: The Smart Inbox puts people first
2. `2-inbox-dark.png`: Light and dark themes
3. `3-contacts.png`: Contacts built from the people you write to

**Search terms** (up to 7): email, mail client, IMAP, Gmail, Outlook, inbox, private email

**Copyright:** © 2026 LiteMail contributors

**App icon / logos:** taken from the package automatically; nothing to upload.

## Submission options
**Restricted capabilities: why does the app need runFullTrust?**

> LiteMail is a desktop email client built with Electron. It needs full trust to run its desktop executable, connect
> to the user's IMAP and SMTP mail servers, and store account passwords with Windows DPAPI. It does not install
> drivers or services and does not change system settings.

**Notes for certification:**

> No account is needed to test LiteMail. On the first screen, click "Try it with demo data" to load a sample mailbox
> with fake messages. Everything except actually sending mail and the optional Claude features (which need the user's own Anthropic API key) works in demo mode. To test with a real account, any IMAP account
> (for example an Outlook.com address and its password) can be added under "Add account".
