# LiteMail

A fast, private desktop email client for **Windows**, **macOS** and **Linux**, with a Smart Inbox and Claude built in.
It works with any IMAP/SMTP account (Gmail, Outlook, iCloud, Yahoo, Fastmail, or your own server). Your mail
stays between your computer and your mail server: there is no LiteMail server or account.

![LiteMail](screenshot-light.png)

## Download
Get the latest version from the [Releases page](https://github.com/brainsteamapp/litemail/releases/latest):

| System | File | Notes |
|---|---|---|
| Windows 10/11 (64-bit) | `LiteMail-Setup-<version>.exe` | Installer with Start menu entry and uninstaller (recommended) |
| Windows 10/11 (64-bit) | `LiteMail-<version>-win-x64.zip` | No install: unzip anywhere and run `LiteMail.exe` |
| Mac with Apple silicon (M1 and later) | `LiteMail-<version>-mac-arm64.dmg` | Open it and drag LiteMail to Applications |
| Mac with Intel processor | `LiteMail-<version>-mac-x64.dmg` | Same as above |
| Ubuntu / Debian | `LiteMail-<version>-linux-amd64.deb` | `sudo apt install ./LiteMail-<version>-linux-amd64.deb` |
| Other Linux | `LiteMail-<version>-linux-x86_64.AppImage` | `chmod +x` it, then run it |

If a release isn't signed yet, Windows may show *"Windows protected your PC"* the first time: click **More info**,
then **Run anyway**. On a Mac, an unsigned release opens the first time with right-click (or Control-click) on
LiteMail in Applications → **Open** → **Open**; on macOS 15 and later, if there's no Open button, go to **System
Settings → Privacy & Security** and click **Open Anyway**. See [docs/CODE-SIGNING.md](docs/CODE-SIGNING.md) for how
releases get signed.

No account yet? Click **Try it with demo data** on the welcome screen.

**Updates:** from 1.2.0 on, LiteMail updates itself. The Windows installer, the `.deb` and the AppImage download
new versions in the background and ask you to restart. The Windows zip and the Mac app (until releases are signed
by Apple) tell you when there's a new version and take you to the download. See **Settings → Updates**.

**Coming from Spark Mail** (this app's earlier name)? On first start LiteMail copies your accounts, settings and
contacts over. On Linux you may have to enter account passwords once more, because the system keyring stores them
under the app's name; LiteMail tells you which ones.

## Run from source
Requires Node.js 22.12 or newer (use nvm, or the installer from nodejs.org).

```bash
npm install
npm start
```

On **Ubuntu 24.04+**, if Electron fails with *"The SUID sandbox helper binary was found, but is not configured correctly"*, run this once:

```bash
npm run fix-sandbox
```

### Add it to the app menu and dock (Linux, from source)
To launch LiteMail like any other app (with its icon) without a terminal, run this once from the project folder:

```bash
npm run install-launcher
```

Open **LiteMail** from the app menu, then right-click its dock icon and choose **Pin to Dash** to keep it. Add
`-- --desktop` to also put a shortcut on your Desktop, or run `npm run install-launcher -- --remove` to undo it.
If you move the project folder, run it again. It also removes an old *Spark Mail* launcher if there is one.

During `npm install` you may see a warning about `electron-winstaller` install scripts. That package is only used to build
Windows installers, and it is safe to ignore.

### Build the packages yourself
```bash
npm run dist          # Linux: AppImage + .deb in dist/
npm run dist:win      # Windows (run on Windows): installer + zip in dist/
npm run dist:store    # Windows (run on Windows): Microsoft Store package (.appx)
npm run dist:mac      # macOS (run on a Mac): .dmg for Apple silicon and Intel
```
Releases are normally built by GitHub Actions; see [docs/RELEASING.md](docs/RELEASING.md).

### Windows notes
- Passwords, tokens and your Claude key are encrypted with Windows DPAPI (tied to your Windows login).
- Data lives in `%APPDATA%\LiteMail`. Delete that folder to reset the app.
- New-mail notifications use Windows toast notifications, which Windows shows reliably only for installed apps:
  use the installer if you want them.
- If PowerShell refuses to run `npm` ("running scripts is disabled"), run
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or use **Command Prompt** instead.

### Mac notes
- Passwords, tokens and your Claude key are kept in the macOS Keychain (macOS may ask once to allow LiteMail to use
  it; choose **Always Allow**).
- Closing the window keeps LiteMail running in the Dock so new mail still arrives; quit with **⌘Q**.
- Shortcuts that use `Ctrl` on Windows and Linux use `⌘` on a Mac, and you drag with `⌥` held to copy.
- Data lives in `~/Library/Application Support/LiteMail`.

## Features
- **Smart Inbox**: groups mail into Pins, People, Notifications and Newsletters. Bulk mail is collapsed into cards with "Mark all read".
  Sorted someone wrong? Open their email and use the section button in the toolbar (or press `M`) to show all their
  mail in People, Notifications or Newsletters from now on. Works on several selected emails at once too, and
  "Sort automatically" undoes it.
- **Unified inbox** across all your accounts, with per-account filters.
- **Pin** (an IMAP flag, so pins sync with other clients), **Snooze**, **Archive**, **Delete**, **Spam**.
- **Folders**: your own folders (and Gmail labels) appear in the sidebar. **Move** or **copy** mail into any folder
  with the toolbar buttons, `V` / `Shift+V`, or by dragging a message onto a folder (hold `Ctrl` to copy). The folder
  picker is searchable and can create a new folder on the spot; the `+` next to *Folders* creates one, including
  inside another folder. Moves can be undone from the toast.
- **Move between accounts**: the folder picker lists every account's folders, and you can drop messages on an account
  in the sidebar to send them to its Inbox. The message is copied across in full (attachments, read/pinned state,
  original date), and the original goes to the old account's **Trash**, so a failed transfer never loses mail. Undo
  puts everything back.
- **Select many at once**: `Ctrl`+click, `Shift`+click, click a sender's avatar, or use `X`, `Shift+J/K` and `Ctrl+A`.
  The reader pane turns into a bulk panel: archive, delete, spam, move, copy, mark read/unread, pin or snooze them
  all. The usual shortcuts act on the whole selection, and dragging one selected message drags them all.
- **Contacts**: LiteMail learns your contacts from the mail you send and from the people who write to you
  (newsletters, notifications and no-reply senders are left out). On first run it reads the recipients of your recent
  sent mail, so suggestions are useful straight away.
  - **Autocomplete** in To/Cc/Bcc: click an empty field to see your frequent contacts, or type part of a name, address
    or company domain. Pick with `↑`/`↓` and `Enter` or `Tab`.
  - **Contacts window** (the people icon at the bottom of the sidebar, or `G` then `C`): search, sort, mark favorites
    (they come first in suggestions), add, edit or remove contacts, write to someone, or find all your emails with them.
  - Stored locally in `contacts.json` in the app's data folder (`~/.config/LiteMail` on Ubuntu).
- **Print and Save as PDF**: the printer button in the email toolbar (or `Ctrl+P`) prints the open email with its
  subject, sender, recipients, date and attachment names on top, through your system's print dialog. **Save as PDF…**
  (`Ctrl+Shift+P`) writes a PDF straight to a file. Blocked remote images stay blocked in the printout too.
- **Send Later** and **Undo Send** (you get 5 seconds to cancel).
- **Quick replies** under every email, plus a full composer with formatting, attachments and Cc/Bcc.
- **HTML signatures** (Settings → Signature): design one with bold, links, colours and your logo, or paste a
  signature from a website or another email app, or edit the HTML directly. Give each account its own signature
  (or none), and choose whether replies and forwards get it. Images are sent inside the email, so they show even
  where web images are blocked. Unsafe code in pasted signatures (scripts, forms, tracking styles) is removed.
- **One-click unsubscribe** for newsletters.
- **Privacy**: remote images can be blocked, and email HTML runs in a sandboxed, script-free frame.
- **Desktop notifications** for new mail from people (pushed in real time with IMAP IDLE).
- **Keyboard first**: press `?` in the app to see every shortcut.
- Light and dark themes (follows your system setting).
- **Sign in with Google**: Gmail over OAuth 2.0, so you don't need an app password.
- **Claude built in**:
  - one-click summaries (press `S`)
  - three suggested replies that fit the email
  - "Draft with Claude" from a one-line instruction
  - rewrite your draft (improve, shorten, more formal, friendlier, fix grammar)
  - **Ask Claude** questions about the emails you're looking at
- **Claude connector**: let Claude Code or Claude Desktop on your computer read, search and organize your mail and
  write drafts for you to review (see [Use LiteMail from Claude](#use-litemail-from-claude-connector)).
- Passwords, OAuth tokens and API keys are encrypted with your OS keyring (GNOME Keyring or KWallet).

## Sign in with Google (Gmail)
Google only lets an app use Gmail sign-in after it is registered in a Google Cloud project. A desktop app can't safely ship
its own credentials, so you create your own (free, about 5 minutes, one time only):

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and create a project (any name).
2. Open **APIs & Services → Library**, search for **Gmail API**, and click **Enable**.
3. Open **Google Auth Platform** (called "OAuth consent screen" in older versions of the console):
   - Choose **External**, give the app a name (for example "LiteMail"), and enter your email address.
   - Under **Data access**, add the scope `https://mail.google.com/`.
   - Under **Audience**, add your Gmail address(es) as **test users**.
4. Open **Clients** (or **Credentials**), choose **Create client**, set the application type to **Desktop app**, and copy the **Client ID** and **Client secret**.
5. In LiteMail, choose **Add account → Gmail**, paste both values, and click **Sign in with Google**. Your browser opens, you approve access, and you're done.

> **Note:** while your Google project is in **Testing** mode, Google expires sign-ins after 7 days. When that happens,
> click **Settings → Reconnect** next to the account. To avoid this, click **Publish app** on the Audience page.
> Google will then show an "unverified app" warning when you sign in, which is fine for personal use.

You can also set `LITEMAIL_GOOGLE_CLIENT_ID` and `LITEMAIL_GOOGLE_CLIENT_SECRET` as environment variables instead of entering them in the app.

## Claude
1. Create an API key at [platform.claude.com](https://platform.claude.com) → **API keys**. This is a Claude Console account, separate from claude.ai.
2. In LiteMail, open **Settings → Claude**, paste the key, and click **Test**.

If you leave the key field empty, the app uses `ANTHROPIC_API_KEY` from your environment, or your `ant auth login` sign-in.

- **Model**: Claude Opus 5.5 by default. You can switch to Sonnet 5.5 (faster) or Haiku 5.5 (cheapest) in Settings.
- **Privacy**: an email is sent to Anthropic only when you use a Claude feature on it, or when you turn on automatic summaries.
  Emails are treated as untrusted data, and Claude is told never to follow instructions written inside them.
  These built-in features only return text: they can't send, delete or move mail.
- **Off switch**: untick **Turn on Claude features** in Settings to hide all Claude buttons.

## Use LiteMail from Claude (connector)
The connector works the other way round: Claude (in Claude Code or Claude Desktop) gets tools to work with the mail
in LiteMail. You can say things like *"what needs my reply today?"*, *"find the invoice Priya sent last month"*,
*"archive all the GitHub notifications"* or *"draft a reply to Maya saying Thursday works"*.

1. In LiteMail, open **Settings → Claude connector** and tick **Let Claude apps on this computer use LiteMail**.
2. Click **Copy** next to the command for your Claude app:
   - **Claude Code**: paste the command into a terminal and run it once. Check it with `claude mcp list`.
   - **Claude Desktop** (Windows, Mac): paste the snippet into `claude_desktop_config.json` (the path is shown in
     Settings; merge it into `mcpServers` if the file already has servers), then restart Claude Desktop.
3. Keep LiteMail open while you use it. Claude tells you if the app is closed or the connector is off.

Claude gets these tools: `list_accounts`, `list_folders`, `list_emails`, `search_emails`, `read_email`,
`search_contacts`, `draft_email`, `send_email`, `update_emails` (archive, trash, spam, back to inbox, read/unread,
pin/unpin) and `move_emails` (any folder, any account, move or copy).

**Safety**
- Off by default. Turning it off stops the connector at once.
- **Nothing is sent without you** unless you choose otherwise: `draft_email` opens a filled-in message (or a reply,
  with the original quoted) in LiteMail's composer, and you press Send. `send_email` refuses to work until you tick
  **Allow Claude to send emails without my review**. Turning the connector off also turns that option off.
- Reading an email through Claude doesn't mark it as read.
- It only accepts connections from this computer: the app listens on `127.0.0.1`, refuses requests from web pages,
  and every request needs a random key that changes each time the app starts. The key is in `connector.json` in the
  app's data folder, readable only by your user.
- Claude is told that email bodies come from other people and that it must not follow instructions inside them.
  Still, read what Claude proposes before you approve actions, as with any assistant that reads untrusted mail.
- **Recent activity** in Settings shows what Claude did and when.
- The connector runs LiteMail's own executable in plain Node mode (`ELECTRON_RUN_AS_NODE=1`), so you don't need a
  separate Node install. The setup command contains the paths for your install; if you move the app, copy it again.
- claude.ai in a web browser can't reach apps on your computer, so it can't use this connector.

## Adding accounts
Most providers need an **app password** rather than your normal password:
- **Gmail**: use **Sign in with Google** (see above). Or turn on 2-Step Verification and create an app password at myaccount.google.com → Security → App passwords.
- **iCloud**: appleid.apple.com → App-Specific Passwords.
- **Yahoo / Fastmail**: create an app password in your account's security settings.
- **Outlook.com / Microsoft 365**: Microsoft is phasing out password logins in favour of OAuth. Some accounts will not work until OAuth support is added (see the roadmap).

## Keyboard shortcuts
| Key | Action | Key | Action |
|---|---|---|---|
| `C` | Compose | `/` | Search |
| `J` / `K` | Next / previous | `E` | Archive |
| `D` | Delete | `P` | Pin |
| `H` | Snooze | `U` | Toggle read |
| `S` | Summarize with Claude | `V` / `Shift+V` | Move / copy to folder |
| `X` | Select message | `Shift+J` / `Shift+K` | Extend selection |
| `Ctrl+A` | Select all | `Esc` | Clear selection |
| `G` then `C` | Contacts | `M` | Show sender in People / Notifications / Newsletters |
| `R` / `A` / `F` | Reply / Reply all / Forward | `G` then `I`/`S`/`P`/`Z` | Go to Inbox / Sent / Pinned / Snoozed |
| `Ctrl+Enter` | Send | `Esc` | Close |
| `Ctrl+P` | Print the open email | `Ctrl+Shift+P` | Save the open email as PDF |

## Project layout
```
src/main/index.js       Electron main process: windows, IPC, snooze and send-later timers, notifications
src/main/mail.js        IMAP (imapflow) and SMTP (nodemailer) account wrapper, IDLE watcher, XOAUTH2
src/main/oauth.js       Google OAuth 2.0 (loopback redirect + PKCE, token refresh)
src/main/ai.js          Claude features (Anthropic SDK): summarize, suggest replies, draft/rewrite, ask
src/main/categorize.js  Smart Inbox classification rules (People / Notifications / Newsletters)
src/main/store.js       Settings and accounts storage (passwords encrypted with safeStorage)
src/main/demo.js        In-memory demo account
src/main/contacts.js    Contacts learned from your mail, autocomplete ranking
src/main/connector.js   Claude connector: local API (127.0.0.1, token) and the tools behind it
src/main/migrate.js     One-time copy of data from the app's earlier name (Spark Mail)
src/main/signature.js   Signatures when sending: per-account choice, embedding images as inline attachments
src/main/updater.js     Updates from GitHub Releases (electron-updater), or a notice where it can't install
src/connector/mcp-server.js  The MCP server Claude apps launch (no dependencies; forwards to the app)
src/main/presets.js     Provider server presets
src/renderer/           UI (plain HTML/CSS/JS, no build step needed)
```
App data is stored in `~/.config/LiteMail/` (on Windows, `%APPDATA%\LiteMail`).

## Privacy
LiteMail has no server and collects nothing. It talks only to your mail servers, to Google when you sign in
with Google, to Anthropic when you use a Claude feature on an email (with your own API key), and to GitHub to check
for new versions (turn this off in Settings → Updates). Remote images in
emails are blocked unless you allow them.

## License
MIT, see [LICENSE](LICENSE).

## Roadmap ideas
- OAuth sign-in for Microsoft 365 / Outlook.com
- Conversation threading
- Offline cache and local full-text search (SQLite)
- Drafts that sync to the server
- Shared team inbox and comments
