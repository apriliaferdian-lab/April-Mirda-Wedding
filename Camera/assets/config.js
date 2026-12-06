/* =========================================================================
   DISPOSABLE WEDDING CAMERA — CONFIG
   This is the only file you need to edit for a new event.
   ========================================================================= */
window.CAMERA_CONFIG = {
  /* Paste your Google Apps Script Web App URL here (ends with /exec).
     Leave empty "" to run in DEMO mode (nothing is uploaded). */
  API_URL: "https://script.google.com/macros/s/AKfycbyjJUNzrwlt8ZzNDAHoOwBllbwrsbeLO_gZD54SQvUGU3Lg0II2SZz90vPy2kVXSqvh/exec",

  /* --- Couple & event --------------------------------------------------- */
  COUPLE: "Aprilia & Mirda",
  /* Monogram: assets/monogram.png (white on transparent). The pages recolour it automatically. */
  DATE_LABEL: "26 · 12 · 2026 — Garpoo Batam",
  DATE_STAMP: "26 12 '26",          // orange date imprint burned into every photo
  CAMERA_URL: "https://aprilandmirda.madebycura.co/Camera/",   // used for QR codes
  INVITE_URL: "https://aprilandmirda.madebycura.co/",

  /* --- Film roll -------------------------------------------------------- */
  SHOTS_PER_GUEST: 15,              // keep in sync with SHOTS_PER_GUEST in Code.gs
  MAX_EDGE: 1800,                   // long edge of saved photos, px
  JPEG_QUALITY: 0.86,
  LIGHT_LEAK_CHANCE: 0.3,           // 0–1, chance of a warm light leak on a frame
  PEEK_PREVIEW: true,               // show a tiny thumbnail for 1.5s after each shot
  SOUND: true,                      // shutter + film-advance sound

  /* --- Opening hours (ISO with timezone, or null) ------------------------
     Before CAMERA_OPEN_AT the camera shows a "not open yet" screen.
     Add ?test=1 to the URL to bypass (test photos are hidden from gallery). */
  CAMERA_OPEN_AT: "2026-12-26T09:00:00+07:00",
  CAMERA_CLOSE_AT: "2026-12-27T23:59:00+07:00",

  /* Gallery: null = live gallery (photos appear as they come in).
     Set a date to keep photos secret until then, like real film being developed.
     Add ?preview=1 to the gallery URL to peek anyway. */
  GALLERY_OPEN_AT: null,

  POLL_SECONDS: 25,                 // how often the gallery checks for new photos
  TV_SLIDE_SECONDS: 7,              // projector slideshow (gallery.html?tv=1)

  /* --- Dynamic copy (Bahasa Indonesia) --------------------------------- */
  TEXT: {
    saved: (n) => n > 0 ? `Tersimpan · sisa ${n} foto` : "Foto terakhir tersimpan",
    lastFew: (n) => `Tinggal ${n} foto lagi — pilih momen terbaik ✦`,
    uploading: (n) => `Mengirim ${n} foto…`,
    waiting: (n) => `${n} foto menunggu sinyal — akan terkirim otomatis`,
    allSent: "Semua foto sudah terkirim ✓",
    notReady: "Kamera belum siap, tunggu sebentar…",
    shotFailed: "Gagal mengambil foto, coba lagi",
    notOpen: (d) => `Kamera akan dibuka pada ${d}. Sampai jumpa di hari bahagia kami!`,
    closed: "Kamera sudah ditutup. Terima kasih atas semua jepretanmu!",
    done: (name) => `Terima kasih, ${name}! Semua jepretanmu sudah kami simpan sebagai kenangan.`,
    galleryLocked: (d) => `Foto sedang "dicuci" dan akan dibuka pada ${d}.`,
    stats: (p, g) => `${p} foto dari ${g} tamu`,
    by: (name) => `oleh ${name}`,
    offline: "Sedang offline — mencoba lagi…",
  },
};
