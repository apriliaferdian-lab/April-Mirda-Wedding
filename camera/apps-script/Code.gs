/**
 * Disposable Wedding Camera — Google Apps Script backend
 * ------------------------------------------------------
 * Saves every photo to a Google Drive folder and logs it in a Google Sheet.
 * Serves the live gallery list.
 *
 * Setup (once):
 *   1. Create a new Google Sheet → Extensions → Apps Script → paste this file.
 *   2. Project Settings → Time zone: (GMT+07:00) Jakarta.
 *   3. Select the function `setup` → Run → allow permissions.
 *   4. Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone → copy the /exec URL.
 *   5. Paste that URL into assets/config.js → API_URL.
 *
 * Moderation: tick the "hidden" checkbox on any row in the Photos sheet to remove it from the gallery.
 */

const CONFIG = {
  FOLDER_NAME: 'Aprilia & Mirda — Disposable Camera',
  SHOTS_PER_GUEST: 15,           // keep in sync with assets/config.js
  GRACE_SHOTS: 2,                // tolerance for retries
  MAX_BYTES: 8 * 1024 * 1024,    // per photo
  LIST_CACHE_SECONDS: 15,        // gallery list cache (protects quota when many guests watch)
};

const SHEET = { PHOTOS: 'Photos' };
const COL = { takenAt: 1, uploadedAt: 2, guest: 3, shotId: 4, fileId: 5, deviceId: 6, hidden: 7, url: 8, orient: 9 };
const HEADERS = ['takenAt', 'uploadedAt', 'guest', 'shotId', 'fileId', 'deviceId', 'hidden', 'url', 'orient'];

/* ============================== one-time setup ============================== */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();
  props.setProperty('SPREADSHEET_ID', ss.getId());

  let photos = ss.getSheetByName(SHEET.PHOTOS) || ss.insertSheet(SHEET.PHOTOS);
  photos.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#efe8da');
  photos.setFrozenRows(1);
  // No pre-filled checkboxes here: they count as filled rows and push new photos to the bottom.
  photos.getRange(2, COL.takenAt, 5000, 2).setNumberFormat('dd/MM HH:mm:ss');
  photos.setColumnWidth(COL.url, 280);

  const def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);

  let folderId = props.getProperty('FOLDER_ID');
  let folder;
  try { folder = folderId && DriveApp.getFolderById(folderId); } catch (e) { folder = null; }
  if (!folder) {
    folder = DriveApp.createFolder(CONFIG.FOLDER_NAME);
    props.setProperty('FOLDER_ID', folder.getId());
  }
  try { folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {
    Logger.log('Could not share folder publicly (Workspace policy?): ' + e);
  }
  Logger.log('✅ Setup done. Drive folder: ' + folder.getUrl());
  Logger.log('Now: Deploy → New deployment → Web app → Execute as Me, Anyone → copy /exec URL into config.js');
}

/* Run once if photos were landing at the bottom of the sheet (row 5000+).
   Moves every photo row back up under the header and removes the empty checkboxes. */
function repairSheet() {
  const sheet = sheet_(SHEET.PHOTOS);
  const last = sheet.getLastRow();
  if (last < 2) { Logger.log('Nothing to repair.'); return; }
  const range = sheet.getRange(2, 1, last - 1, HEADERS.length);
  const rows = range.getValues().filter((r) => r[COL.fileId - 1]);
  range.clearContent().clearDataValidations();
  if (rows.length) {
    sheet.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
    sheet.getRange(2, COL.hidden, rows.length, 1).setDataValidation(checkbox_());
  }
  Logger.log('✅ Repaired. ' + rows.length + ' photo rows now start at row 2.');
}

/* ================================ endpoints ================================= */
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || '';
  try {
    if (action === 'list') return out_(listJson_());
    if (action === 'ping') return out_({ ok: true, at: Date.now() });
    return out_({ ok: true, service: 'disposable-camera' });
  } catch (err) {
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (body.action === 'upload') return out_(upload_(body));
    return out_({ ok: false, error: 'bad_request' });
  } catch (err) {
    console.error(err);
    return out_({ ok: false, error: String((err && err.message) || err) });
  }
}

/* ================================== upload ================================== */
function upload_(b) {
  const shotId = clean_(b.shotId, 64);
  const deviceId = clean_(b.deviceId, 80);
  const guest = clean_(b.guest, 40) || 'Tamu';
  const orient = b.orient === 'l' ? 'l' : 'p';
  const isTest = b.test === true || /^test-/.test(deviceId);
  if (!shotId || !deviceId || typeof b.image !== 'string') return { ok: false, error: 'bad_request' };

  const m = b.image.match(/^data:image\/jpeg;base64,(.+)$/);
  if (!m) return { ok: false, error: 'bad_image' };

  const cache = CacheService.getScriptCache();
  const dup = cache.get('shot_' + shotId);
  if (dup) return { ok: true, duplicate: true, id: dup };

  const sheet = sheet_(SHEET.PHOTOS);

  // Per-guest roll limit (server-side, so clearing the browser doesn't give infinite film).
  const cachedCount = cache.get('dev_' + deviceId);
  let count = cachedCount != null ? Number(cachedCount) : countDevice_(sheet, deviceId);
  if (!isTest && count >= CONFIG.SHOTS_PER_GUEST + CONFIG.GRACE_SHOTS) return { ok: false, error: 'limit_reached' };

  // Slower duplicate check for retries after the cache expired.
  if (findRow_(sheet, COL.shotId, shotId)) return { ok: true, duplicate: true };

  const bytes = Utilities.base64Decode(m[1]);
  if (bytes.length > CONFIG.MAX_BYTES) return { ok: false, error: 'too_large' };

  const taken = parseDate_(b.takenAt);
  const name = Utilities.formatDate(taken, Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss') +
    '_' + guest.replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').slice(0, 24) + '_' + shotId.slice(0, 6) + '.jpg';
  const file = folder_().createFile(Utilities.newBlob(bytes, 'image/jpeg', name));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* inherits folder */ }
  file.setDescription('Taken by ' + guest);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    sheet.appendRow([taken, new Date(), guest, shotId, file.getId(), deviceId, isTest, file.getUrl(), orient]);
    sheet.getRange(sheet.getLastRow(), COL.hidden).setDataValidation(checkbox_()); // tickable "hidden" box, keeps its value
  } finally {
    lock.releaseLock();
  }

  cache.put('shot_' + shotId, file.getId(), 21600);
  cache.put('dev_' + deviceId, String(count + 1), 21600);
  return { ok: true, id: file.getId() };
}

/* =================================== list =================================== */
function listJson_() {
  const cache = CacheService.getScriptCache();
  const cached = getChunked_(cache, 'list');
  if (cached) return cached;

  const sheet = sheet_(SHEET.PHOTOS);
  const last = sheet.getLastRow();
  let photos = [];
  if (last >= 2) {
    const rows = sheet.getRange(2, 1, last - 1, HEADERS.length).getValues();
    photos = rows
      .filter((r) => r[COL.fileId - 1] && r[COL.hidden - 1] !== true)
      .map((r) => ({
        id: r[COL.fileId - 1],
        shotId: r[COL.shotId - 1],
        guest: r[COL.guest - 1],
        t: r[COL.takenAt - 1] instanceof Date ? r[COL.takenAt - 1].getTime() : Date.parse(r[COL.takenAt - 1]) || 0,
        orient: r[COL.orient - 1] === 'l' ? 'l' : 'p',
      }));
  }
  const json = JSON.stringify({ ok: true, photos: photos, at: Date.now() });
  putChunked_(cache, 'list', json, CONFIG.LIST_CACHE_SECONDS);
  return json;
}

/* ================================== helpers ================================= */
function out_(obj) {
  return ContentService.createTextOutput(typeof obj === 'string' ? obj : JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Run setup() first — missing sheet ' + name);
  return s;
}

function folder_() {
  const id = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  if (!id) throw new Error('Run setup() first — missing FOLDER_ID');
  return DriveApp.getFolderById(id);
}

function findRow_(sheet, col, value) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const hit = sheet.getRange(2, col, last - 1, 1).createTextFinder(value).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : 0;
}

function countDevice_(sheet, deviceId) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  return sheet.getRange(2, COL.deviceId, last - 1, 1).createTextFinder(deviceId).matchEntireCell(true).findAll().length;
}

function checkbox_() {
  return SpreadsheetApp.newDataValidation().requireCheckbox().build();
}

function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
}

function parseDate_(s) {
  const d = new Date(s);
  const now = new Date();
  return isNaN(d.getTime()) || Math.abs(d - now) > 3 * 86400000 ? now : d;
}

function putChunked_(cache, key, str, ttl) {
  const size = 90000, parts = {}, n = Math.ceil(str.length / size);
  for (let i = 0; i < n; i++) parts[key + '_' + i] = str.substr(i * size, size);
  parts[key + '_n'] = String(n);
  try { cache.putAll(parts, ttl); } catch (e) { /* cache is best-effort */ }
}

function getChunked_(cache, key) {
  const n = Number(cache.get(key + '_n'));
  if (!n) return null;
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(key + '_' + i);
  const got = cache.getAll(keys);
  let s = '';
  for (let i = 0; i < n; i++) { if (got[keys[i]] == null) return null; s += got[keys[i]]; }
  return s;
}
