# Chrome Web Store submission pack

Everything needed to fill out the Web Store developer console listing for the
**Amalit Chrome Extension**. Copy-paste the fields below; complete the checklist
at the end.

- **Next submission:** `0.3.0`, as a **new** store item. The text below is for that version.
- **Published version:** `0.2.1` (the old Hadron item, now unlisted; read from its Details on 2026-12-25). Update this line when an upload goes live; `test/release.test.mjs` keeps `manifest.json` ahead of it.
- **Store listing and extension ID:** none yet for the new item. The store assigns the ID on the first upload; record both here
  and in `README.md`. The OAuth redirect `https://<id>.chromiumapp.org/` is registered automatically (DCR).
- **Old Hadron item:** https://chromewebstore.google.com/detail/enmjdbkfbgakhgkbaihkjjdajdbpbood (retire it once the new one is live)
- **Visibility:** Public
- **Category:** Productivity
- **Language:** English (United States)
- **Contact email:** help@baragaun.com
- **Privacy policy URL:** https://docs.amalit.ai/legal/chrome-extension-privacy/
- **Package:** built by `scripts/package.sh` → `dist/amalit-chrome-extension-<version>.zip`

---

## Store listing

**Name**

```
Amalit Chrome Extension
```

**Short description** (≤132 characters)

```
Send any web page's URL or content to your Amalit memory in one click — optionally handing it to an Amalit App task.
```

**Detailed description**

```
The Amalit Chrome Extension saves web pages straight into your Amalit memory.

Viewing something you want to keep or process? Click the extension and send the
current page to Amalit as a node — either just its URL, or its full page content.
Because it reads the page you're already viewing, it also works on content behind
a login you're signed into.

Features
• One-click capture of the current page's URL or full HTML content.
• Sign in with your Amalit account (OAuth) — the same login as the Amalit CLI and
  macOS app.
• Work with more than one Amalit server: add a server by its address, sign in to each
  with its own account, and switch between them.
• Choose the target memory and set the node's name and location (LOC/URN).
• Optionally hand the captured page to an Amalit App task for background
  processing.

Privacy
The extension reads a page's content only when you click Import, and sends it only
to the Amalit server you have selected, to create the node you asked for. That is
Amalit US unless you add and select another server, which may be run by someone
else. The extension does not track your browsing, show ads, or share your data. Your sign-in token is stored locally on your device.
Full policy: https://docs.amalit.ai/legal/chrome-extension-privacy/

You need an Amalit account to use this extension.
```

**Single purpose** (review form)

```
Capture the web page the user is currently viewing — its URL or content — and
save it as a memory node to the user's account on the Amalit server they
selected, optionally triggering an Amalit App task to process it.
```

---

## Permission justifications (review form)

Provide a justification for each requested permission. Suggested text:

- **`identity`**
  ```
  Used to run the OAuth 2.1 sign-in flow so the user can authenticate to their
  Amalit account (launchWebAuthFlow). No other use.
  ```
- **`activeTab`**
  ```
  Used to show the URL and title of the tab the user is actively viewing when they
  open the extension, and to read its content (when the user selects "Full HTML")
  only at the moment they click Import.
  ```
- **`scripting`**
  ```
  Used to run a one-shot capture script in the active tab that returns the page's
  URL, title, and rendered HTML when the user clicks Import.
  ```
- **`storage`**
  ```
  Used to store, locally on the device, the user's list of Amalit servers, the
  sign-in token and OAuth client registration for each, and their import settings,
  so they don't have to sign in or choose them again on every use.
  ```
- **Host permission `https://api-us.amalit.ai/*`**
  ```
  The API and OAuth endpoints of the default Amalit server. The extension sends
  captured pages and authentication requests only to this host, unless the user
  adds and selects another Amalit server.
  ```
- **Optional host permission `https://*/*`**
  ```
  Amalit servers are run by different organizations on their own domains, so their
  addresses are not known in advance. Nothing is granted at install. When the user
  enters a server's address on the "Manage servers" page, the extension requests
  access to that single host, uses it for that server's API and OAuth endpoints,
  and gives it up when the user removes the server. It never requests all sites.
  ```
- **Remote code:** No. All code is bundled in the package; nothing is fetched and
  executed at runtime.

---

## Privacy practices / data disclosures (review form)

Declare the data the extension handles and certify usage:

- **Data collected:**
  - _Authentication information_ — the Amalit sign-in token (stored locally on the
    device; transmitted only to the Amalit server that issued it, as the auth header).
  - _Website content_ — the URL and, when the user opts in, the HTML of the page
    the user explicitly chooses to import, or the local file they choose, transmitted
    to the Amalit server they selected to create the node.
- **Not collected:** personally identifiable information beyond the above, health,
  financial, location, personal communications, or web-browsing history.
- **Certifications (check all):**
  - I do not sell or transfer user data to third parties, outside of the approved
    use cases.
  - I do not use or transfer user data for purposes unrelated to the item's single
    purpose.
  - I do not use or transfer user data to determine creditworthiness or for
    lending purposes.

---

## Assets

- **Store icon 128×128** — `icons/icon-128.png` (already in the package). ✅
- **Screenshots** — at least one required; **1280×800** or **640×400** PNG/JPEG.
  Recommended set (capture the real popup on a page):
  1. Signed-in capture form with the URL/HTML toggle, memory picker, and LOC.
     Include the "Manage servers" page in the set: it explains the optional host permission.
  2. The App → task selection expanded.
  3. A success state ("Saved node …").
- **Small promo tile (optional)** — 440×280.
- **Marquee promo (optional)** — 1400×560.

> Screenshots must be captured from the running extension — load it unpacked
> (`chrome://extensions` → Load unpacked), open the popup on a real page, and grab
> the popup at 1280×800. These can't be pre-generated here.

---

## Submission checklist

- [ ] Register a Chrome Web Store developer account (one-time $5 fee).
- [ ] Bump `version` in `manifest.json` if re-uploading.
- [ ] **First publish the updated privacy policy** (it must cover servers the user adds). The reviewer reads it.
- [ ] Build the package: `scripts/package.sh` → upload `dist/amalit-chrome-extension-0.3.0.zip`.
- [ ] Paste name, short + detailed description, single purpose.
- [ ] Set category (Productivity), language, and contact email (help@baragaun.com).
- [ ] Set privacy policy URL (https://docs.amalit.ai/legal/chrome-extension-privacy/).
- [ ] Fill permission justifications and the privacy/data-usage declarations above.
- [ ] Upload the 128×128 icon (in package) and ≥1 screenshot (1280×800).
- [ ] Set visibility to Public and submit for review.
- [ ] After approval, note the store-assigned extension ID (OAuth still works via
      DCR, so no config change is required).
