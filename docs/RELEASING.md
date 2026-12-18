# Releasing LiteMail

Releases are built by GitHub Actions (`.github/workflows/release.yml`) on GitHub's own Windows and Linux machines,
so you don't need Windows or wine locally.

## Make a release
1. Update `"version"` in `package.json` (for example `1.0.1`) and commit it.
2. Tag the commit with the same version and push the tag:
   ```bash
   git tag v1.0.1
   git push origin v1.0.1
   ```
3. Open the repository's **Actions** tab and wait for the **Release** run to finish (about 10 minutes).
4. Open **Releases**. There is a new **draft** release with:
   - `LiteMail-Setup-1.0.1.exe`: Windows installer
   - `LiteMail-1.0.1-win-x64.zip`: Windows, no install
   - `LiteMail-1.0.1-linux-amd64.deb`: Ubuntu/Debian
   - `LiteMail-1.0.1-linux-x86_64.AppImage`: other Linux
   - `SHA256SUMS.txt`: checksums of all of the above

   Edit the notes if you like, then press **Publish release**.

To try a build without releasing, use **Actions → Release → Run workflow**; the files are attached to that run as
downloadable artifacts.

## Microsoft Store
Once the repository variables from [CODE-SIGNING.md](CODE-SIGNING.md#option-1-microsoft-store-free-no-warning) are
set, every run also builds `LiteMail-<version>-store.appx`. It is attached to the workflow run as the
**microsoft-store** artifact (not to the public release, since it is only installable through the Store). Download
it and upload it in Partner Center as a new submission.

## Before the first public release
- In `package.json`, set the `author` / `build.linux.maintainer` email (the .deb package shows it), for example your GitHub no-reply address.
- Take fresh screenshots if the UI changed (`screenshot-*.png` in the repository root; the README shows
  `screenshot-light.png`).
