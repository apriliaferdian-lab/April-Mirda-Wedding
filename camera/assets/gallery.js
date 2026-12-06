/* Live guest gallery, lightbox and projector slideshow (?tv=1). */
(function () {
  'use strict';
  const { CFG, Store, api, attachImg, photoUrl, downloadUrl, fmtTime, fmtDate, registerSW, toast } = window.DC;
  const T = CFG.TEXT;
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const TV = params.has('tv');
  const PREVIEW = params.has('preview');

  let photos = [];
  let view = [];
  let sort = 'new';
  const nodes = new Map();
  const mine = new Set(Store.get('dc_mine', []));
  let lbIndex = -1;
  let pollTimer = null;

  /* ---------------------------------------------------------- data */
  async function refresh() {
    clearTimeout(pollTimer);
    try {
      const j = await api.list();
      photos = (j.photos || []).filter((p) => p && p.id);
      $('#net').classList.add('hidden');
      TV ? tvUpdate() : render();
    } catch (e) {
      console.warn(e);
      const n = $('#net'); n.textContent = T.offline; n.classList.remove('hidden');
    }
    if (!document.hidden) pollTimer = setTimeout(refresh, CFG.POLL_SECONDS * 1000);
  }

  /* ------------------------------------------------------- grid */
  function sorted() {
    let list = photos.slice();
    if (sort === 'mine') list = list.filter((p) => mine.has(p.shotId));
    list.sort((a, b) => b.t - a.t);
    return list;
  }

  function makeCard(p) {
    const card = document.createElement('article');
    card.className = 'card';
    card.innerHTML = `
      <div class="ph ${p.orient === 'l' ? 'l' : 'p'}" role="button" tabindex="0" aria-label="Lihat foto"><img alt="" loading="lazy" decoding="async"></div>
      <div class="cap"><div class="who"></div></div>`;
    const img = card.querySelector('img');
    img.addEventListener('load', () => img.classList.add('ok'));
    attachImg(img, p.id, 700);
    const who = card.querySelector('.who');
    who.textContent = p.guest || 'Tamu';
    const when = document.createElement('span'); when.className = 'when'; when.textContent = fmtTime(p.t); who.appendChild(when);
    const ph = card.querySelector('.ph');
    const open = () => openLightbox(view.findIndex((x) => x.shotId === p.shotId));
    ph.addEventListener('click', open);
    ph.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    return card;
  }

  function render() {
    const grid = $('#grid');
    view = sorted();
    const guests = new Set(photos.map((p) => (p.guest || '').toLowerCase())).size;
    $('#stats').textContent = photos.length ? T.stats(photos.length, guests) : '';
    const keep = new Set(view.map((p) => p.shotId));
    for (const [id, node] of nodes) if (!keep.has(id)) node.remove();
    view.forEach((p, i) => {
      let node = nodes.get(p.shotId);
      if (!node) { node = makeCard(p); nodes.set(p.shotId, node); }
      if (grid.children[i] !== node) grid.insertBefore(node, grid.children[i] || null);
    });
    const empty = $('#empty');
    if (!view.length) {
      $('#emptyMsg').textContent = sort === 'mine'
        ? 'Foto yang kamu ambil dari ponsel ini akan muncul di sini.'
        : 'Jadilah yang pertama! Ambil foto dari sudut pandangmu dan bagikan momen bahagia ini.';
      empty.classList.remove('hidden');
    } else empty.classList.add('hidden');
    if (lbIndex >= 0) syncLightbox();
  }

  /* --------------------------------------------------- lightbox */
  function openLightbox(i) {
    if (i < 0) return;
    lbIndex = i;
    $('#lb').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    syncLightbox();
  }
  function closeLightbox() { lbIndex = -1; $('#lb').classList.add('hidden'); document.body.style.overflow = ''; }
  function stepLightbox(d) { if (!view.length) return; lbIndex = (lbIndex + d + view.length) % view.length; syncLightbox(); }
  function syncLightbox() {
    const p = view[lbIndex];
    if (!p) return closeLightbox();
    const img = $('#lbImg');
    if (img.dataset.id !== p.id) { img.dataset.id = p.id; img.removeAttribute('data-fb'); img.style.opacity = .3; img.onload = () => (img.style.opacity = 1); attachImg(img, p.id, 1800); }
    $('#lbCount').textContent = `${lbIndex + 1} / ${view.length}`;
    $('#lbWho').textContent = p.guest || 'Tamu';
    const s = document.createElement('small'); s.textContent = fmtTime(p.t) + ' WIB'; $('#lbWho').appendChild(s);
    $('#lbDownload').href = downloadUrl(p.id);
    // preload neighbours
    [1, -1].forEach((d) => { const q = view[(lbIndex + d + view.length) % view.length]; if (q) new Image().src = photoUrl(q.id, 1800); });
  }

  function bindLightbox() {
    $('#lbClose').addEventListener('click', closeLightbox);
    $('#lbPrev').addEventListener('click', () => stepLightbox(-1));
    $('#lbNext').addEventListener('click', () => stepLightbox(1));
    document.addEventListener('keydown', (e) => {
      if (lbIndex < 0) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowRight') stepLightbox(1);
      if (e.key === 'ArrowLeft') stepLightbox(-1);
    });
    let sx = 0, sy = 0;
    const st = $('#lbStage');
    st.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    st.addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) stepLightbox(dx < 0 ? 1 : -1);
      else if (dy > 90) closeLightbox();
    });
  }

  /* -------------------------------------------- projector slideshow */
  const tv = { seen: new Set(), cur: null, layer: 0, timer: null, started: false };

  function renderQR(target, text) {
    if (typeof window.qrcode !== 'function') return;
    const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    target.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 0, scalable: true });
  }

  function loadScript(src) {
    return new Promise((res) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = res; document.head.appendChild(s); });
  }

  function tvPick() {
    const fresh = photos.filter((p) => !tv.seen.has(p.shotId)).sort((a, b) => b.t - a.t);
    if (fresh.length) return { p: fresh[0], isNew: tv.started && tv.seen.size > 0 };
    if (!photos.length) return null;
    // all seen: random replay, avoid repeating current
    let p; let guard = 0;
    do { p = photos[(Math.random() * photos.length) | 0]; } while (photos.length > 1 && tv.cur && p.shotId === tv.cur.shotId && guard++ < 10);
    return { p, isNew: false };
  }

  async function tvShow() {
    clearTimeout(tv.timer);
    const pick = tvPick();
    $('#tvEmpty').classList.toggle('hidden', !!pick);
    if (!pick) { tv.timer = setTimeout(tvShow, 5000); return; }
    const { p, isNew } = pick;
    const layers = [$('#tvA'), $('#tvB')];
    const next = layers[tv.layer ^ 1], prev = layers[tv.layer];
    const img = next.querySelector('img');
    const url = photoUrl(p.id, 2000);
    img.removeAttribute('data-fb');
    try {
      attachImg(img, p.id, 2000);
      await img.decode();
    } catch (e) { /* show anyway */ }
    next.querySelector('.bg').style.backgroundImage = `url("${img.src || url}")`;
    next.classList.remove('on'); void next.offsetWidth; next.classList.add('on');
    prev.classList.remove('on');
    tv.layer ^= 1; tv.cur = p; tv.seen.add(p.shotId); tv.started = true;
    $('#tvCap').textContent = `${T.by(p.guest || 'Tamu')} · ${fmtTime(p.t)}`;
    $('#tvNew').classList.toggle('show', isNew);
    tv.timer = setTimeout(tvShow, CFG.TV_SLIDE_SECONDS * 1000);
  }

  function tvUpdate() {
    $('#tvCount').textContent = photos.length ? T.stats(photos.length, new Set(photos.map((p) => (p.guest || '').toLowerCase())).size) : '';
    if (!tv.cur) tvShow();
  }

  async function startTV() {
    document.body.style.overflow = 'hidden';
    $('#tv').classList.remove('hidden');
    await loadScript('assets/qrcode.js');
    renderQR($('#tvQr'), CFG.CAMERA_URL);
    document.addEventListener('click', () => { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });
    try { await navigator.wakeLock.request('screen'); } catch (e) {}
  }

  /* --------------------------------------------------------- init */
  function init() {
    registerSW();
    if (CFG.GALLERY_OPEN_AT && Date.now() < Date.parse(CFG.GALLERY_OPEN_AT) && !PREVIEW) {
      $('#lockedMsg').textContent = T.galleryLocked(fmtDate(CFG.GALLERY_OPEN_AT));
      $('#locked').classList.remove('hidden');
      $('#tabs').classList.add('hidden');
      return;
    }
    if (TV) { startTV(); }
    $('#tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-sort]');
      if (!b) return;
      sort = b.dataset.sort;
      document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
      render();
    });
    bindLightbox();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    refresh();
  }

  init();
})();
