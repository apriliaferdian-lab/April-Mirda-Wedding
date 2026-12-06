/* Shared helpers: storage, ids, API client, formatting. */
(function () {
  'use strict';
  const CFG = window.CAMERA_CONFIG;
  const DEMO = !CFG.API_URL;

  const Store = {
    get(k, d) {
      try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }
      catch (e) { return d; }
    },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
  };

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    const b = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => (b[i] = Math.random() * 256));
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  function deviceId() {
    let id = Store.get('dc_device');
    if (!id) { id = uuid(); Store.set('dc_device', id); }
    return id;
  }

  class ApiError extends Error {
    constructor(code) { super(code); this.code = code; }
  }

  const api = {
    demo: DEMO,
    async list() {
      if (DEMO) return { ok: true, photos: Store.get('dc_demo_list', []), demo: true };
      const r = await fetch(`${CFG.API_URL}?action=list&t=${Date.now()}`, { cache: 'no-store' });
      if (!r.ok) throw new ApiError('http_' + r.status);
      const j = await r.json();
      if (!j.ok) throw new ApiError(j.error || 'unknown');
      return j;
    },
    async post(payload) {
      if (DEMO) {
        await new Promise((r) => setTimeout(r, 500));
        return { ok: true, demo: true };
      }
      // text/plain body = "simple" CORS request → no preflight, works with Apps Script.
      const r = await fetch(CFG.API_URL, { method: 'POST', body: JSON.stringify(payload) });
      if (!r.ok) throw new ApiError('http_' + r.status);
      const j = await r.json();
      if (!j.ok) throw new ApiError(j.error || 'unknown');
      return j;
    },
  };

  const photoUrl = (id, w) => `https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w${w}`;
  const fallbackUrl = (id, w) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${w}`;
  const downloadUrl = (id) => `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;

  function attachImg(img, id, w) {
    img.src = photoUrl(id, w);
    img.onerror = () => { if (!img.dataset.fb) { img.dataset.fb = 1; img.src = fallbackUrl(id, w); } };
  }

  function fmtTime(ms) {
    try {
      return new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date(ms));
    } catch (e) { return ''; }
  }
  function fmtDate(iso) {
    try {
      return new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' }).format(new Date(iso)) + ' WIB';
    } catch (e) { return iso; }
  }

  function fillConfigText() {
    document.querySelectorAll('[data-cfg]').forEach((el) => { el.textContent = CFG[el.dataset.cfg]; });
  }

  function registerSW() {
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  function toast(msg, ms = 2200) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  document.addEventListener('DOMContentLoaded', fillConfigText);

  window.DC = { CFG, Store, uuid, deviceId, api, ApiError, photoUrl, fallbackUrl, downloadUrl, attachImg, fmtTime, fmtDate, registerSW, toast };
})();
