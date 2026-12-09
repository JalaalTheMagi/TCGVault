TCG VAULT PRO — ANDROID EDITION
================================

This is an Android-friendly installable web app (PWA), not a Windows program and not yet a Play Store APK. It runs in Chrome on Android and can be added to your Home screen.

WHAT IT DOES
- Uses the phone's rear camera through the "Take photo" control.
- Accepts multiple gallery photos for batch intake (one card per photo is recommended).
- Runs OCR to suggest a card name.
- Looks up catalog candidates/prices for Pokémon (TCGdex), Magic (Scryfall), and Yu-Gi-Oh! (YGOPRODeck).
- Lets you confirm a candidate or enter a name manually.
- Saves photos and collection records in browser IndexedDB on the phone.
- Shows a tracked value total and exports CSV.

IMPORTANT LIMITS
- OCR-assisted identification, not full visual card recognition.
- This build does not automatically crop several cards out of one photograph.
- Online OCR library and card catalog/price lookups need an internet connection.
- Live catalog/price lookup is currently implemented for Pokémon, Magic, and Yu-Gi-Oh! Other game choices allow photo capture, OCR, and manual saving, but do not yet have live catalog connections.
- Prices may be missing or stale; verify the exact printing, set, finish, language, and condition.
- Browser data is stored on this device/browser. Export CSV periodically. Clearing Chrome site data can remove the local collection.

INSTALL ON ANDROID
1. Upload the contents of this folder to an HTTPS website. A simple option is a GitHub Pages site; any HTTPS static host works.
2. On your Android phone, open the site's HTTPS address in Google Chrome.
3. Open Chrome's three-dot menu and choose "Add to Home screen" or "Install app" (wording varies).
4. Launch TCG Vault Pro from the new home-screen icon.
5. Allow camera/photo access when prompted.

WHY HTTPS IS REQUIRED
Android browsers restrict camera access and installable PWA features on ordinary file:// pages. The app must be served from HTTPS (localhost is the exception).

QUICK TEST
Open the hosted HTTPS page, choose "Take photo", photograph one card, wait for OCR, select the correct candidate if offered, and tap "Save to collection".

FILES
index.html       App screen
styles.css       Mobile layout
app.js           OCR, catalog lookups, IndexedDB, CSV export
manifest.webmanifest  Home-screen app metadata
sw.js            Offline shell cache
icon.svg         App icon
