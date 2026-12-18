# Getting rid of the Windows "Windows protected your PC" warning

Windows SmartScreen warns about any downloaded program it doesn't recognize. Two things make it trust an app:
a **code signature** that says who published it, and **reputation**, which a signed publisher builds up as people
download and run the app without trouble. Since 2024 even expensive EV certificates no longer skip the reputation
step, so a brand-new signed app can still show the warning for a while.

There are two ways to get LiteMail to users without the warning.

## Option 1: Microsoft Store (free, no warning)
Apps installed from the Microsoft Store never show the SmartScreen warning, because Microsoft signs the Store package
itself. You don't need to buy a certificate, and registering as an individual developer is free.

1. Sign up at <https://storedeveloper.microsoft.com> with a personal Microsoft account and choose
   **Individual developer**. You'll verify your identity with an ID document.
2. In Partner Center, create a new app and **reserve the name "LiteMail"**. This also tells you right away whether
   the name is free in the Store.
3. Open the app's **Product identity** page and copy three values into the GitHub repository under
   **Settings → Secrets and variables → Actions → Variables**:

   | Variable | Partner Center field | Looks like |
   |---|---|---|
   | `MS_STORE_IDENTITY_NAME` | Package/Identity/Name | `12345YourName.LiteMail` |
   | `MS_STORE_PUBLISHER` | Package/Identity/Publisher | `CN=ABCD1234-...` |
   | `MS_STORE_PUBLISHER_DISPLAY_NAME` | Package/Properties/PublisherDisplayName | `Your Name` |

4. Run the release workflow. Download the **microsoft-store** artifact (`LiteMail-<version>-store.appx`) and upload
   it to a new submission in Partner Center, with a description, screenshots, an age rating and a privacy policy
   link (the README's *Privacy* section is a good start; put it on a web page, e.g. a GitHub Pages site).
5. Microsoft reviews it (usually a few days). Once it's live, link to the Store page from the README.

The app needs the "Run with full trust" capability (electron-builder adds it). Store reviewers accept that for
desktop apps, but expect a question about it.

## Option 2: Sign the installer you offer for download
This removes the "Unknown publisher" label and, after enough downloads, the warning. Choose one:

- **Azure Artifact Signing** (formerly Trusted Signing), about US$10 a month. Microsoft verifies your identity and
  signs in the cloud, which works directly from GitHub Actions. Individual developers can currently sign up only in
  the **USA and Canada**; companies in the USA, Canada, the EU and the UK.
  To use it:
  1. Create an Artifact Signing account and a certificate profile in the Azure portal.
  2. Create an app registration (service principal) with the *Artifact Signing Certificate Profile Signer* role.
  3. Add these to the GitHub repository:
     - Secrets: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.
     - Variables:
       - `AZURE_SIGNING_ENDPOINT` (e.g. `https://weu.codesigning.azure.net/`)
       - `AZURE_SIGNING_ACCOUNT`
       - `AZURE_SIGNING_PROFILE`
       - `AZURE_SIGNING_PUBLISHER` (the name exactly as on the certificate)

  The workflow then signs the installer and the app automatically.
- **A certificate from a certificate authority** (an "OV" code-signing certificate, from Certum, Sectigo, SSL.com,
  DigiCert and others; Certum has a lower-priced option for open-source developers). Since 2023 the private key must
  live on a hardware token or in the CA's cloud, so it can't be stored as a GitHub secret file. Either sign the
  release files on your own computer with the CA's tool before publishing, or use a CA that offers cloud signing
  with a command-line tool and add that step to the workflow.

## Until then
Unsigned builds work fine; users see the warning once and click **More info → Run anyway**. The README says so,
and `SHA256SUMS.txt` in each release lets careful users check that a download wasn't tampered with.
