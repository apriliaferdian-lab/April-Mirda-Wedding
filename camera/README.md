# Disposable Wedding Camera · Aprilia & Mirda

A mobile-first "kamera sekali pakai" for guests. They scan a QR code and get 24 film-style shots. Every photo goes to your Google Drive and shows up in a live guest gallery.

No server, no monthly cost: **GitHub Pages** (frontend) + **Google Apps Script** (backend) + **Google Drive / Sheets** (storage).

## What's inside

| File | What it does |
|---|---|
| `index.html` | The camera guests use |
| `gallery.html` | Live guest gallery with tabs for Newest / My photos |
| `gallery.html?tv=1` | Full-screen projector slideshow with a QR code. New photos show up first |
| `qr.html` | Printable table cards, 4 per A4 page |
| `assets/monogram.png` | Your A&M monogram (white on transparent). Every page recolours it to fit |
| `assets/config.js` | **The only file you edit**: names, dates, shot count, API URL |
| `apps-script/Code.gs` | The backend. Paste it into Apps Script |
| `sw.js`, `manifest.webmanifest` | Offline app shell and "Add to Home Screen" |

## Setup (about 15 minutes)

### 1. Backend: Google Sheet + Apps Script
1. Create a new Google Sheet and name it something like "A&M Disposable Camera".
2. **Extensions → Apps Script.** Delete the sample code and paste in all of `apps-script/Code.gs`.
3. **Project Settings (gear icon) → Time zone → (GMT+07:00) Jakarta.**
4. In the function dropdown, choose **`setup`** and press **Run**. Grant the permissions it asks for ("Advanced → Go to project" is normal).
   This creates the `Photos` sheet and a Drive folder named *Aprilia & Mirda — Disposable Camera* that's shared as view-only by link.
5. **Deploy → New deployment → ⚙ Web app**
   - Execute as: **Me**
   - Who has access: **Anyone**
   Then copy the **Web app URL**. It ends in `/exec`.

### 2. Frontend
1. Open `assets/config.js` and paste the URL into `API_URL`.
2. Check `CAMERA_URL`. This is the address that goes into the QR codes. Recommended: put this folder at `/camera/` in your existing invitation repo so the camera lives at `https://aprilandmirda.madebycura.co/camera/`.
3. Commit and push. GitHub Pages serves it over HTTPS, which browsers require for camera access.

### 3. Test before the day
- Open `…/camera/?test=1`. This skips the opening-time lock. Test photos are saved to Drive but marked **hidden**, so they never appear in the gallery, and they use a separate film counter.
- Test on **one iPhone (Safari) and one Android (Chrome)**.
- Open `…/camera/gallery.html?tv=1` on the laptop you'll connect to the projector. Click once to go full screen.
- Open `qr.html` and press **Cetak** to print the table cards.

> ⚠️ If you change `Code.gs` later: **Deploy → Manage deployments → ✏️ → Version: New version → Deploy.** This keeps the same URL. If you choose "New deployment" instead, the URL changes.
> After changing frontend files, bump `VERSION` in `sw.js` so phones pick up the update.

## Guest experience
- **Name first**, then the live viewfinder. The preview has a warm film tone and shows the orange `26 12 '26` date imprint.
- **24 shots, no delete, no retake.** A mechanical-style counter counts down, with a shutter click, film-wind sound and a little haptic buzz.
- **Flash:** uses the phone's torch on the back camera where the phone supports it, and a white-screen fill light for selfies.
- **Every frame is "developed":** S-curve contrast, faded blacks, warm highlights, grain, vignette, sometimes a light leak, and the burned-in date stamp.
- **Weak signal is fine.** Photos wait on the phone (IndexedDB) and upload automatically when signal comes back, even if the guest closes the tab and opens it again later.
- **Camera blocked?** Guests can tap "Pakai kamera bawaan HP" to use their phone's own camera. Those photos still get the film treatment.

## On the day: moderation
- **Hide a photo:** tick the `hidden` checkbox on its row in the **Photos** sheet. It disappears from the gallery within about 15 seconds.
- **All originals** are in the Drive folder. Right-click it → Download to get everything as a zip.

## Options in `config.js`
- `SHOTS_PER_GUEST`: if you change it, also change `SHOTS_PER_GUEST` in `Code.gs`. The server enforces the limit too, so clearing the browser doesn't give a guest unlimited film.
- `CAMERA_OPEN_AT` / `CAMERA_CLOSE_AT`: when the camera opens and closes.
- `GALLERY_OPEN_AT`: set a date to hide all photos until then, like waiting for real film to be developed. Leave it `null` to show photos live during the event.
- `LIGHT_LEAK_CHANCE`, `PEEK_PREVIEW`, `SOUND`, `MAX_EDGE`, `JPEG_QUALITY`.

## Limits (plenty for ~200 guests)
- Each photo is about 350–600 KB at 1200×1800. 200 guests × 24 shots ≈ 2–3 GB of Drive space.
- Apps Script handles about 30 requests at the same time. Uploads retry with backoff, and the gallery list is cached for 15 seconds, so peak moments (like the first dance) queue up instead of failing.
- On a Google **Workspace** account, an admin policy might block "anyone with link" sharing. If photos don't load in the gallery, use a personal Gmail account for the backend.

QR library: qrcode-generator © Kazuhiko Arase (MIT).
