# Releasing LiteMail

Releases are built and published by GitHub Actions (`.github/workflows/release.yml`) on GitHub's own Windows, Mac and
Linux machines, so you don't need Windows or a Mac locally.

## Make a release
Change the version on `main` and push. That's all:
```bash
npm version minor   # 1.2.0 → 1.3.0 (use patch for 1.2.0 → 1.2.1, major for 2.0.0); commits the change
git push
```
(`npm version` also makes a local tag. That's harmless; you don't need to push it. Editing `"version"` in
`package.json` by hand and committing it works the same.)

When `main` has a version that has no release yet, the **Release** workflow (about 15 minutes, on the **Actions**
tab):
1. builds every version of LiteMail,
2. creates the `v1.3.0` tag and a release named "LiteMail 1.3.0", with notes made from the commit messages since
   the last release (commits that only change the version number are left out),
3. publishes it. Copies of LiteMail that are already installed find the new version within 4 hours (or right away
   with **Settings → Updates → Check now**).

Pushes that don't change the version build nothing. The release has:
- `LiteMail-Setup-1.3.0.exe`: Windows installer
- `LiteMail-1.3.0-win-x64.zip`: Windows, no install
- `LiteMail-1.3.0-mac-arm64.dmg` / `LiteMail-1.3.0-mac-x64.dmg`: Mac (Apple silicon / Intel)
- `LiteMail-1.3.0-mac-arm64.zip` / `-x64.zip`: the same Mac app, used by the updater
- `LiteMail-1.3.0-linux-amd64.deb`: Ubuntu/Debian
- `LiteMail-1.3.0-linux-x86_64.AppImage`: other Linux
- `latest.yml`, `latest-mac.yml`, `latest-linux.yml` and `*.blockmap`: update information for installed copies.
  Don't delete these, or installed copies stop finding updates.
- `SHA256SUMS.txt`: checksums of the downloads

To fix a release's notes, edit it on the **Releases** page. To check releases by hand before anyone gets them,
set the repository variable `RELEASE_DRAFT` to `true` (Settings → Secrets and variables → Actions → Variables):
new releases then stay drafts until you press **Publish release**.

To try a build without releasing, use **Actions → Release → Run workflow**; the files are attached to that run as
downloadable artifacts.

## How installed copies update
Settings → **Updates** shows which of these applies, and lets you check now or turn the checks off.

| Installed from | What happens |
| --- | --- |
| Windows installer (`LiteMail-Setup.exe`) | Downloads in the background; **Restart to update** installs it (or it installs when you quit) |
| Ubuntu/Debian `.deb` | Same; asks for your password to install the package |
| Linux `.AppImage` | Same; the AppImage file is replaced |
| Mac, signed with an Apple Developer ID | Same |
| Mac, unsigned (the default) | Tells you about the new version; **Download** opens the release page |
| Windows `.zip` | Tells you about the new version; **Download** opens the release page |
| Microsoft Store | The Store updates it; LiteMail doesn't check |
| Run from source (`npm start`) | Doesn't check; update with `git pull` |

Copies check 20 seconds after starting and then every 4 hours. Each check reads one small file from GitHub, and
nothing about you or your mail is sent. Versions before 1.2.0 have no updater, so their users have to download
the new version once.

## Microsoft Store
Once the repository variables from [CODE-SIGNING.md](CODE-SIGNING.md#option-1-microsoft-store-free-no-warning) are
set, every run also builds `LiteMail-<version>-store.appx`. It is attached to the workflow run as the
**microsoft-store** artifact (not to the public release, since it is only installable through the Store). Download
it and upload it in Partner Center as a new submission.

## Before the first public release
- Take fresh screenshots if the UI changed (`screenshot-*.png` in the repository root; the README shows
  `screenshot-light.png`).
