# Latch

A local PIN lock for websites and individual Google files. No account, server, build step or subscription.

## Install on this computer

1. Open **chrome://extensions** in Chrome or **opera://extensions** in Opera GX.
2. Turn on **Developer mode**, choose **Load unpacked**, and select the [Latch](./Latch/) folder containing [manifest.json](./Latch/manifest.json). If using the ZIP, extract it first and select the folder containing the manifest. Keep that folder in place.
3. Pin Latch to your toolbar. Allow it to run on **all sites** so it can intercept protected pages before they open. If site access is restricted by your browser, protection may not work there.
4. Open Latch and create a **4–12 digit PIN**. Use a long, unique PIN; there is no PIN recovery feature.
5. Install and configure it separately in each browser and profile you use. Private/incognito windows are not covered unless you enable the extension there and verify it works.

**Updating an existing install?** Save any open work, update the files in the same Latch folder and click **Reload** on its extensions card. Do not remove the extension first; that would erase your PIN and rules.

## Use it

- **Website:** Unlock settings, then click **Lock** next to the current site, or choose **Add → Website** and enter a domain or link. A leading www is removed. A rule for example.com includes all its subdomains; a rule for mail.example.com does not lock the whole of example.com.
- **One Google Doc:** Open the document and click **Lock** in Latch, or use **Add → Google Docs** and paste its link. Add a nickname to recognize it. A standard Docs, Sheets, Slides or Drive file link is matched by its case-sensitive ID, not its title. Other files stay accessible unless you also block the domain.
- **Unlock a tab:** Enter your PIN on the lock page. Keep using the protected site or document without a fixed time limit. Leaving that site or file, closing the tab, or restarting the browser ends its unlock. An individual file rule takes priority over a broad site unlock.
- **Choose the idle time:** Unlock the toolbar popup, click **Lock after inactivity**, select a preset or enter a whole number of minutes (1–1,440), and click **Save timer**. The default is **5 minutes**. Changes apply to all unlocked tabs using each tab's last interaction. Reducing the interval can lock an already idle tab immediately.
- **What counts as activity?** Typing, clicking, moving the pointer, using the scroll wheel or trackpad, and touch gestures in the active tab reset its timer. Another tab does not get extra time. Reading without interacting, watching a video, or leaving the tab in the background lets the timer run out. The browser may delay alarms during sleep. Choose enough time for reading or reviewing your work.
- **Step away:** Click **Lock all now** in the toolbar popup. This ends temporary access and locks settings. When the browser reports a locked computer, Latch also attempts to relock. Locking replaces open pages, so save edits first.
- **Manage:** Unlock the popup to see your protected list. Use the trash icon and **Remove** to stop protecting an item. **Change PIN** requires the current PIN and locks all protected tabs. Closing the popup hides settings; an open settings session expires after two minutes. Five failed PIN attempts start a 30-second delay, increasing with further failures.

## Privacy and limits

Latch is a deterrent to casual snooping, **not encryption or an operating-system lock**. Someone controlling your computer can disable or remove the extension, inspect the browser profile, or use another browser. Press **Windows + L** when you leave your computer. Use separate OS accounts and Google sharing permissions for sensitive information.

Latch protects regular HTTP/HTTPS browsing, not every way to obtain a file. History, URLs, tab previews, recent-file lists, downloads, offline copies, published copies with different IDs, APIs, and previews inside another page can still expose information. Browser-restricted pages aren't covered. Test a non-sensitive page in each browser before relying on it.

The PIN is stored as a randomly salted PBKDF2-SHA-256 verifier (600,000 iterations), not plaintext. Short PINs are easier to guess. Domains, file IDs and labels are kept locally, not encrypted. Latch checks tab URLs and uses network rules to redirect protected pages and block matching embedded frames. It can briefly hide an open page before replacing it. The lock page keeps the original URL in its fragment to return you to the right location. The activity listener reports only an interaction timestamp to the extension, not keystrokes, pointer coordinates or document contents. Latch sends no browsing history or PIN to a service. Uninstalling removes its local settings and protections.

## Verification

Tested with Chrome for Testing 159 on Windows. Opera GX uses Chromium extensions but was not locally available for testing. To rerun the checks with Node.js 22.12+:

```text
node tests/rules.mjs
node tests/browser.mjs "path/to/chrome-for-testing/chrome.exe"
```

The browser test uses a fresh temporary profile, synthetic Google links, and a local HTTP server. It checks the default and custom timers, keyboard and wheel activity, an embedded editor, and per-tab isolation. It advances the stored deadline to exercise the expiry handler immediately. Set the environment variable REAL_TIME=1 to also run a live one-minute idle test with two tabs.
