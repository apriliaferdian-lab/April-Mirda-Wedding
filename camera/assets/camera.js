/* Disposable camera: viewfinder, capture, film development, offline upload queue. */
(function () {
  'use strict';
  const { CFG, Store, uuid, deviceId, api, toast, fmtDate, registerSW } = window.DC;
  const T = CFG.TEXT;
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const TEST = params.has('test');
  const KEY = TEST ? 'dc_test_' : 'dc_';
  const DEVICE = (TEST ? 'test-' : '') + deviceId();
  const TOTAL = CFG.SHOTS_PER_GUEST;

  const el = {
    stage: $('#stage'), vf: $('#viewfinder'), video: $('#video'), placeholder: $('#vfPlaceholder'),
    shutter: $('#shutter'), flip: $('#flip'), flash: $('#flash'), digits: $('#digits'),
    curtain: $('#curtain'), screenFlash: $('#screenFlash'), peek: $('#peek'), stamp: $('#vfStamp'),
    guestChip: $('#guestChip'), guestName: $('#guestName'), queue: $('#queueStatus'), testBadge: $('#testBadge'),
    welcome: $('#welcome'), nameInput: $('#nameInput'), startBtn: $('#startBtn'),
    closed: $('#closed'), closedMsg: $('#closedMsg'),
    done: $('#done'), doneMsg: $('#doneMsg'),
    denied: $('#denied'), retryBtn: $('#retryBtn'), fallbackBtn: $('#fallbackBtn'),
    fileInput: $('#fileInput'), demoBadge: $('#demoBadge'), zoom: $('#zoom'),
    cam: $('.cam'), top: $('.cam-top'), controls: $('.controls'), meta: $('.meta-row'),
  };

  let stream = null, facing = 'environment', flashOn = false, torchOK = false;
  let zoom = 1, zoomHW = false, zoomMax = 3, zoomPending = false;
  let busy = false, cameraWanted = false, usingFallback = false, wakeLock = null, audioCtx = null;
  let used = Number(Store.get(KEY + 'used', 0)) || 0;
  const left = () => Math.max(0, TOTAL - used);

  /* ---------------------------------------------------------------- utils */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const show = (node) => node.classList.remove('hidden');
  const hide = (node) => node.classList.add('hidden');
  const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };

  /* ------------------------------------------------------- upload queue */
  const Queue = {
    db: null, mem: new Map(),
    open() {
      return new Promise((resolve) => {
        try {
          const req = indexedDB.open('disposable-camera', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('shots', { keyPath: 'shotId' });
          req.onsuccess = () => { this.db = req.result; resolve(); };
          req.onerror = () => resolve();
        } catch (e) { resolve(); }
      });
    },
    _req(mode, fn) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction('shots', mode);
        const r = fn(tx.objectStore('shots'));
        tx.oncomplete = () => resolve(r && r.result);
        tx.onerror = () => reject(tx.error);
      });
    },
    async add(s) { if (!this.db) return this.mem.set(s.shotId, s); return this._req('readwrite', (st) => st.put(s)); },
    async remove(id) { if (!this.db) return this.mem.delete(id); return this._req('readwrite', (st) => st.delete(id)); },
    async all() { if (!this.db) return [...this.mem.values()]; return (await this._req('readonly', (st) => st.getAll())) || []; },
    async count() { if (!this.db) return this.mem.size; return (await this._req('readonly', (st) => st.count())) || 0; },
  };

  let pumping = false, failures = 0, retryTimer = null, sentSomething = false, lastError = '';
  const PERMANENT = ['limit_reached', 'bad_request', 'bad_image', 'too_large'];

  async function pump() {
    if (pumping) return;
    pumping = true; clearTimeout(retryTimer);
    try {
      const shots = (await Queue.all()).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
      for (const s of shots) {
        if (navigator.onLine === false) break;
        updateQueueUI('uploading', shots.length);
        try {
          await api.post({ action: 'upload', ...s });
          await Queue.remove(s.shotId);
          failures = 0; sentSomething = true; lastError = '';
        } catch (e) {
          lastError = describeError(e);
          console.warn('Upload failed:', lastError, e);
          if (PERMANENT.includes(e.code)) { await Queue.remove(s.shotId); continue; }
          failures++;
          break;
        }
      }
    } catch (e) { failures++; }
    pumping = false;
    const n = await Queue.count();
    updateQueueUI(n ? 'waiting' : 'idle', n);
    if (n) retryTimer = setTimeout(pump, Math.min(60000, 2500 * 2 ** Math.min(failures, 5)));
  }

  async function updateQueueUI(state, n) {
    if (n == null) n = await Queue.count();
    el.queue.classList.remove('is-up', 'is-wait', 'is-done');
    if (!n) {
      el.queue.textContent = sentSomething ? T.allSent : '';
      if (sentSomething) el.queue.classList.add('is-done');
      return;
    }
    if (state === 'uploading' && navigator.onLine !== false) {
      el.queue.textContent = T.uploading(n); el.queue.classList.add('is-up');
    } else {
      el.queue.textContent = T.waiting(n); el.queue.classList.add('is-wait');
    }
    if (TEST && lastError && state !== 'uploading') el.queue.textContent = `⚠ ${n} foto gagal terkirim: ${lastError}`;
  }

  /* Plain-language reason for a failed upload (shown on screen in ?test=1 mode). */
  function describeError(e) {
    const c = (e && (e.code || e.message)) || String(e);
    if (/Unexpected token|JSON/i.test(c)) return 'backend membalas halaman, bukan data — cek akses deployment "Anyone"';
    if (/Failed to fetch|NetworkError|Load failed/i.test(c)) return 'tidak bisa menghubungi backend — cek API_URL / akses "Anyone"';
    if (/setup/i.test(c)) return 'jalankan setup() di Apps Script';
    if (/^http_/.test(c)) return 'server error ' + c.slice(5);
    return c;
  }

  /* ------------------------------------------------------------ camera */
  async function startCamera() {
    cameraWanted = true;
    if (usingFallback) return;
    stopStream();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return enableFallback();
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 2560 }, height: { ideal: 1920 } },
      });
    } catch (e) {
      console.warn('getUserMedia failed', e);
      if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) { show(el.denied); return; }
      return enableFallback();
    }
    el.video.srcObject = stream;
    try { await el.video.play(); } catch (e) {}
    el.vf.classList.add('live');
    hide(el.placeholder);
    const track = stream.getVideoTracks()[0];
    const caps = track && track.getCapabilities ? track.getCapabilities() : {};
    torchOK = !!caps.torch;
    setupZoom(caps);
    requestWakeLock();
  }

  function stopStream() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    el.vf.classList.remove('live');
  }

  function enableFallback() {
    usingFallback = true;
    stopStream();
    hide(el.denied);
    el.placeholder.innerHTML = '<strong>Mode kamera HP</strong><span>Ketuk tombol rana untuk membuka kamera bawaan ponselmu.</span>';
    show(el.placeholder);
    el.flip.disabled = true; el.flash.disabled = true;
    el.zoom.classList.add('hidden');
  }

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null)); } } catch (e) {}
  }

  async function setTorch(on) {
    const track = stream && stream.getVideoTracks()[0];
    if (!track) return;
    try { await track.applyConstraints({ advanced: [{ torch: on }] }); } catch (e) {}
  }

  /* --------------------------------------------------------------- zoom */
  function setupZoom(caps) {
    const z = caps && caps.zoom;
    zoomHW = !!(z && z.max > 1);
    zoomMax = zoomHW ? Math.min(z.max, 5) : (facing === 'user' ? 2 : 3);
    zoom = 1;
    if (zoomHW) applyHWZoom(Math.max(1, z.min || 1));
    applyVideoTransform();
    updateZoomUI();
    el.zoom.classList.remove('hidden');
  }

  function setZoom(z) {
    zoom = Math.min(zoomMax, Math.max(1, Math.round(z * 10) / 10));
    if (zoomHW) applyHWZoom(zoom);
    applyVideoTransform();
    updateZoomUI();
  }

  function applyHWZoom(z) {
    if (zoomPending) return; // one constraint change at a time keeps pinching smooth
    const track = stream && stream.getVideoTracks()[0];
    if (!track) return;
    zoomPending = true;
    track.applyConstraints({ advanced: [{ zoom: z }] }).catch(() => {}).finally(() => {
      zoomPending = false;
      if (Math.abs(z - zoom) > 0.05 && zoom >= 1) applyHWZoom(zoom); // catch up with the latest pinch
    });
  }

  function applyVideoTransform() {
    const s = zoomHW ? 1 : zoom;
    const mx = facing === 'user' ? -s : s;
    el.video.style.transform = `scale(${mx}, ${s})`;
  }

  function updateZoomUI() {
    const presets = [1, 2, 3].filter((p) => p <= zoomMax + 0.01);
    const active = presets.filter((p) => p <= zoom + 0.05).pop();
    el.zoom.querySelectorAll('button').forEach((b) => {
      const p = Number(b.dataset.z);
      b.hidden = !presets.includes(p);
      const on = p === active;
      b.classList.toggle('on', on);
      b.textContent = on && Math.abs(zoom - p) > 0.05 ? `${zoom.toFixed(1)}×` : `${p}×`;
    });
  }

  function bindZoom() {
    el.zoom.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-z]');
      if (!b) return;
      setZoom(Number(b.dataset.z)); vibrate(8);
    });
    let d0 = 0, z0 = 1;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    el.vf.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) { d0 = dist(e.touches); z0 = zoom; }
    }, { passive: true });
    el.vf.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !d0) return;
      e.preventDefault();
      setZoom(z0 * dist(e.touches) / d0);
    }, { passive: false });
    el.vf.addEventListener('touchend', (e) => { if (e.touches.length < 2) d0 = 0; });
  }

  /* ------------------------------------------------------------ capture */
  /* Portrait layout: one equal gap between logo → frame → buttons → name/Galeri.
     The frame takes whatever height is left. */
  const GAP_MIN = 20, GAP_MAX = 64, GAP_RATIO = 0.09;   // raise GAP_RATIO for more space (smaller frame)
  const ROW_LAYOUT = window.matchMedia('(orientation: landscape) and (max-height: 540px)');

  function fitViewfinder() {
    const r = window.innerWidth > window.innerHeight ? 3 / 2 : 2 / 3;
    const cam = el.cam;
    let w, h;
    if (ROW_LAYOUT.matches) { // landscape phone: controls on the side, frame fills the middle
      cam.style.removeProperty('--gap'); cam.style.removeProperty('--lift');
      const W = el.stage.clientWidth, H = el.stage.clientHeight;
      if (!W || !H) return;
      if (W / H > r) { h = H; w = H * r; } else { w = W; h = W / r; }
    } else {
      const cs = getComputedStyle(cam);
      const inner = cam.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const qs = getComputedStyle(el.queue);
      const fixed = el.top.offsetHeight + el.controls.offsetHeight + el.meta.offsetHeight + el.queue.offsetHeight + parseFloat(qs.marginTop);
      const avail = inner - fixed;
      const W = el.stage.clientWidth;
      if (!W || avail <= 0) return;
      let g = Math.min(GAP_MAX, Math.max(GAP_MIN, avail * GAP_RATIO));
      h = Math.min(W / r, avail - 3 * g);
      const spare = avail - 3 * g - h;                     // only when the frame is already full width
      if (spare > 0) g += Math.min(spare / 3, Math.max(0, GAP_MAX - g));
      const lift = Math.max(0, avail - 3 * g - h);           // anything left pushes the whole camera down
      w = h * r;
      cam.style.setProperty('--gap', Math.floor(g) + 'px');
      cam.style.setProperty('--lift', Math.floor(lift) + 'px');
    }
    el.vf.style.width = Math.floor(w) + 'px';
    el.vf.style.height = Math.floor(h) + 'px';
  }

  function grabFrame() {
    const v = el.video, vw = v.videoWidth, vh = v.videoHeight;
    const r = el.vf.clientWidth / el.vf.clientHeight;
    let cw, ch;
    if (vw / vh > r) { ch = vh; cw = vh * r; } else { cw = vw; ch = vw / r; }
    if (!zoomHW && zoom > 1) { cw /= zoom; ch /= zoom; } // digital zoom = centre crop, matches the preview
    return drawToCanvas(v, (vw - cw) / 2, (vh - ch) / 2, cw, ch);
  }

  function drawToCanvas(src, sx, sy, sw, sh) {
    const scale = Math.min(1, CFG.MAX_EDGE / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    c.getContext('2d', { willReadFrequently: true }).drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  async function shoot() {
    if (busy) return;
    if (left() <= 0) return showDone();
    ensureAudio();
    if (usingFallback) { el.fileInput.click(); return; }
    if (!stream || el.video.readyState < 2 || !el.video.videoWidth) { toast(T.notReady); return; }
    busy = true; el.shutter.disabled = true;
    try {
      const torch = flashOn && torchOK && facing === 'environment';
      if (flashOn) {
        if (torch) { await setTorch(true); await sleep(450); }
        else { el.screenFlash.classList.add('on'); await sleep(260); }
      }
      const canvas = grabFrame();
      if (flashOn) { torch ? setTorch(false) : el.screenFlash.classList.remove('on'); }
      playShutter(); vibrate(25); curtain();
      await nextFrame(); await sleep(30);
      const dataUrl = await develop(canvas);
      await commitShot(dataUrl, canvas.width > canvas.height ? 'l' : 'p');
    } catch (e) {
      console.error(e); toast(T.shotFailed);
    } finally {
      busy = false; el.shutter.disabled = left() <= 0;
    }
  }

  async function shootFromFile(file) {
    if (!file || busy) return;
    busy = true;
    try {
      const img = await loadImage(file);
      const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
      const r = iw > ih ? 3 / 2 : 2 / 3;
      let cw, ch;
      if (iw / ih > r) { ch = ih; cw = ih * r; } else { cw = iw; ch = iw / r; }
      const canvas = drawToCanvas(img, (iw - cw) / 2, (ih - ch) / 2, cw, ch);
      playShutter(); curtain();
      const dataUrl = await develop(canvas);
      await commitShot(dataUrl, canvas.width > canvas.height ? 'l' : 'p');
    } catch (e) { console.error(e); toast(T.shotFailed); }
    finally { busy = false; }
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  async function commitShot(image, orient) {
    const shot = {
      shotId: uuid(), deviceId: DEVICE, guest: Store.get('dc_name', 'Tamu'),
      takenAt: new Date().toISOString(), orient, image, test: TEST,
    };
    await Queue.add(shot);
    used++; Store.set(KEY + 'used', used);
    const mine = Store.get('dc_mine', []); mine.push(shot.shotId); Store.set('dc_mine', mine);
    setDigits(left(), true);
    if (CFG.PEEK_PREVIEW) peek(image);
    const n = left();
    toast(n > 0 && n <= 3 ? T.lastFew(n) : T.saved(n));
    pump();
    if (n <= 0) setTimeout(showDone, 1400);
  }

  /* ------------------------------------------------- film "development" */
  const LUT = (() => {
    const r = new Uint8ClampedArray(256), g = new Uint8ClampedArray(256), b = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let x = i / 255;
      const s = x * x * (3 - 2 * x);
      x = x + (s - x) * 0.45;          // gentle S-curve contrast
      x = 0.05 + x * 0.92;             // lifted blacks, soft highlights (faded print)
      r[i] = 255 * Math.min(1, Math.pow(x, 0.92) * 1.025);   // warm highlights
      g[i] = 255 * Math.pow(x, 0.985);
      b[i] = 255 * (Math.pow(x, 1.08) * 0.91 + 0.04);         // cool-ish shadows, warm overall
    }
    return { r, g, b };
  })();
  const NOISE = (() => { const n = new Float32Array(65536); for (let i = 0; i < n.length; i++) n[i] = (Math.random() + Math.random() - 1); return n; })();

  async function develop(canvas) {
    const w = canvas.width, h = canvas.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const cx = w / 2, cy = h / 2, maxD = Math.hypot(cx, cy);
    const GRAIN = 16, SAT = 1.1, VIG = 0.42;
    for (let y = 0; y < h; y++) {
      const dy2 = (y - cy) * (y - cy);
      let ni = (Math.random() * 65536) | 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) << 2;
        let r = LUT.r[d[i]], g = LUT.g[d[i + 1]], b = LUT.b[d[i + 2]];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * SAT; g = l + (g - l) * SAT; b = l + (b - l) * SAT;
        const dist = Math.sqrt((x - cx) * (x - cx) + dy2) / maxD;
        const v = dist < 0.45 ? 1 : 1 - VIG * Math.pow((dist - 0.45) / 0.55, 1.7);
        const midtone = 1 - Math.abs(l - 128) / 160;          // grain strongest in midtones
        const n = NOISE[ni++ & 65535] * GRAIN * (0.45 + midtone);
        d[i] = r * v + n; d[i + 1] = g * v + n; d[i + 2] = b * v + n;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (Math.random() < CFG.LIGHT_LEAK_CHANCE) lightLeak(ctx, w, h);
    await dateStamp(ctx, w, h);
    return canvas.toDataURL('image/jpeg', CFG.JPEG_QUALITY);
  }

  function lightLeak(ctx, w, h) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const x = Math.random() < 0.5 ? -w * 0.05 : w * 1.05;
    const y = h * (0.15 + Math.random() * 0.7);
    const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.6);
    g.addColorStop(0, 'rgba(255,120,50,0.62)');
    g.addColorStop(0.3, 'rgba(255,70,40,0.26)');
    g.addColorStop(1, 'rgba(255,60,30,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  async function dateStamp(ctx, w, h) {
    const m = Math.min(w, h);
    const size = Math.round(m * 0.052);
    const font = `${size}px "Share Tech Mono", "Courier New", monospace`;
    try { await document.fonts.load(font); } catch (e) {}
    ctx.save();
    ctx.font = font; ctx.textAlign = 'right'; ctx.textBaseline = 'alphabetic';
    const x = w - m * 0.075, y = h - m * 0.075;
    ctx.shadowColor = 'rgba(255,80,0,0.9)'; ctx.shadowBlur = size * 0.7;
    ctx.fillStyle = 'rgba(255,128,40,0.85)'; ctx.fillText(CFG.DATE_STAMP, x, y);
    ctx.shadowBlur = size * 0.18; ctx.fillStyle = 'rgba(255,176,96,0.92)'; ctx.fillText(CFG.DATE_STAMP, x, y);
    ctx.restore();
  }

  /* ----------------------------------------------------------- feedback */
  function curtain() {
    el.curtain.classList.remove('snap'); void el.curtain.offsetWidth; el.curtain.classList.add('snap');
  }

  function peek(src) {
    el.peek.src = src;
    el.peek.classList.remove('show'); void el.peek.offsetWidth; el.peek.classList.add('show');
  }

  function setDigits(n, animate) {
    const txt = String(n).padStart(2, '0');
    if (!animate) { el.digits.textContent = txt; return; }
    el.digits.classList.remove('roll'); void el.digits.offsetWidth;
    el.digits.classList.add('roll');
    setTimeout(() => { el.digits.textContent = txt; }, 160);
    el.digits.parentElement.classList.toggle('low', n <= 3);
  }

  function ensureAudio() {
    if (!CFG.SOUND) return;
    try {
      if (!audioCtx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) audioCtx = new AC(); }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  }

  function noiseBurst(t, dur, freq, gain) {
    const sr = audioCtx.sampleRate, len = Math.max(1, Math.floor(sr * dur));
    const buf = audioCtx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = audioCtx.createBufferSource(); src.buffer = buf;
    const f = audioCtx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.9;
    const g = audioCtx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(audioCtx.destination);
    src.start(t);
  }

  function playShutter() {
    if (!audioCtx || !CFG.SOUND) return;
    const t = audioCtx.currentTime + 0.01;
    noiseBurst(t, 0.05, 3200, 0.9);           // shutter open
    noiseBurst(t + 0.065, 0.06, 2200, 0.7);   // shutter close
    for (let i = 0; i < 7; i++) noiseBurst(t + 0.32 + i * 0.045, 0.025, 1500 + (i % 2) * 500, 0.22); // film advance ratchet
  }

  /* -------------------------------------------------------------- sheets */
  function setGuest(name) { el.guestName.textContent = name; }

  function openWelcome() {
    el.nameInput.value = Store.get('dc_name', '');
    show(el.welcome);
    setTimeout(() => el.nameInput.focus(), 350);
  }

  function submitName() {
    const name = el.nameInput.value.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) { el.nameInput.classList.add('shake'); setTimeout(() => el.nameInput.classList.remove('shake'), 500); el.nameInput.focus(); return; }
    Store.set('dc_name', name); setGuest(name);
    el.nameInput.blur(); hide(el.welcome);
    ensureAudio();
    if (!stream && !usingFallback) startCamera();
  }

  function showDone() {
    el.doneMsg.textContent = T.done(Store.get('dc_name', 'kamu'));
    el.shutter.disabled = true;
    stopStream(); cameraWanted = false;
    show(el.done);
  }

  function cameraGate() {
    if (TEST) return null;
    const now = Date.now();
    if (CFG.CAMERA_OPEN_AT && now < Date.parse(CFG.CAMERA_OPEN_AT)) return T.notOpen(fmtDate(CFG.CAMERA_OPEN_AT));
    if (CFG.CAMERA_CLOSE_AT && now > Date.parse(CFG.CAMERA_CLOSE_AT)) return T.closed;
    return null;
  }

  /* --------------------------------------------------------------- init */
  function bind() {
    el.shutter.addEventListener('click', shoot);
    bindZoom();
    el.flip.addEventListener('click', () => {
      facing = facing === 'environment' ? 'user' : 'environment';
      el.flip.classList.add('spin'); setTimeout(() => el.flip.classList.remove('spin'), 450);
      startCamera();
    });
    el.flash.addEventListener('click', () => {
      flashOn = !flashOn;
      el.flash.setAttribute('aria-pressed', String(flashOn));
      toast(flashOn ? 'Flash nyala' : 'Flash mati', 1000);
    });
    el.guestChip.addEventListener('click', openWelcome);
    el.startBtn.addEventListener('click', submitName);
    el.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitName(); });
    el.retryBtn.addEventListener('click', () => { hide(el.denied); startCamera(); });
    el.fallbackBtn.addEventListener('click', enableFallback);
    el.fileInput.addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; shootFromFile(f); });
    document.addEventListener('keydown', (e) => {
      if ((e.code === 'Space' || e.key === 'Enter') && el.welcome.classList.contains('hidden') && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); shoot(); }
    });
    window.addEventListener('resize', fitViewfinder);
    window.addEventListener('orientationchange', () => setTimeout(fitViewfinder, 250));
    window.addEventListener('online', pump);
    window.addEventListener('offline', () => updateQueueUI('waiting'));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopStream(); }
      else { if (cameraWanted && !usingFallback) startCamera(); pump(); }
    });
  }

  async function init() {
    registerSW();
    el.stamp.textContent = CFG.DATE_STAMP;
    setDigits(left(), false);
    el.digits.parentElement.classList.toggle('low', left() <= 3);
    if (TEST) show(el.testBadge);
    if (api.demo) show(el.demoBadge);
    bind();
    fitViewfinder();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitViewfinder);
    await Queue.open();
    pump();

    const gate = cameraGate();
    if (gate) { el.closedMsg.textContent = gate; show(el.closed); el.shutter.disabled = true; return; }
    if (left() <= 0) return showDone();
    const name = Store.get('dc_name', '');
    if (!name) openWelcome();
    else { setGuest(name); startCamera(); }
  }

  init();
})();
