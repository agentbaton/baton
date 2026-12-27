// Downloaded attachments kept in IndexedDB so reopening one skips the URL request and the download.
// A key never changes content (uploads mint a new key), so entries never go stale. Images and other
// files have separate size budgets, so one large PDF cannot evict every image; within each budget the
// oldest-written entries go first. Every failure just means a cache miss.
// Bytes are stored as ArrayBuffers, never as Blobs: macOS 15.5's WebKit kills the page when it reads a
// stored Blob back, even through a value cursor.
import { state } from '../state.js';
import { IMAGE_MIME_TYPES } from './image-type.js';

const DB_NAME = 'baton-attachments-v2';
const STORE = 'files';
// Decrypted media blocks (web/js/media/source.js) get up to 2 GB, at most a quarter of the quota.
const MAX_KIND_BYTES = { image: 500 * 1024 * 1024, file: 500 * 1024 * 1024, media: 2 * 1024 ** 3 };
globalThis.navigator?.storage?.estimate?.().then(({ quota }) => { if (quota) MAX_KIND_BYTES.media = Math.min(MAX_KIND_BYTES.media, quota / 4); }, () => {});
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const entryKind = key => key.includes('|media:') ? 'media'
  : Object.hasOwn(IMAGE_MIME_TYPES, (key || '').split('.').pop().toLowerCase()) ? 'image' : 'file';
let dbPromise = null;

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function database() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('IndexedDB is unavailable'));
  if (!dbPromise) {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('byLastAccess', ['lastAccessAt', 'size']);
    };
    indexedDB.deleteDatabase('agentpeek-attachments-v1'); // held Blobs
    dbPromise = done(request).catch(error => { dbPromise = null; throw error; });
  }
  return dbPromise;
}

async function store(mode) {
  return (await database()).transaction(STORE, mode).objectStore(STORE);
}

const scoped = key => state.SERVER + '|' + state.KEY + '|' + key;

// Files uploaded from this page, until their IndexedDB copy is written (a picked File stops
// reading once the original changes; the stored copy keeps the uploaded bytes).
const uploads = new Map();
// A copy goes through memory: one upload at a time, and larger files stay a reference to the picked File.
const MAX_UPLOAD_COPY = 32 * 1024 * 1024;
let copying = Promise.resolve();

export function rememberUpload(key, name, file) {
  if (file.size > MAX_FILE_BYTES || /^(video|audio)\//.test(file.type)) return;
  const id = scoped(key);
  uploads.set(id, { name, data: file });
  if (file.size > MAX_UPLOAD_COPY) return;
  copying = copying.then(() => cacheAttachment(key, name, file)).finally(() => uploads.delete(id));
}

async function cachedEntry(key) {
  const upload = uploads.get(scoped(key));
  if (upload) return upload;
  try {
    const files = await store('readonly');
    const entry = await done(files.get(scoped(key)));
    return entry || null;
  } catch {
    return null;
  }
}

// As a Blob, for callers that only need an object URL.
export async function cachedAttachmentBlob(key) {
  const entry = await cachedEntry(key);
  return entry && (entry.data instanceof Blob ? entry.data : new Blob([entry.data], { type: entry.type }));
}

export async function cachedAttachment(key) {
  const entry = await cachedEntry(key);
  try {
    return entry ? { name: entry.name, data: entry.data instanceof Blob ? await entry.data.arrayBuffer() : entry.data } : null;
  } catch {
    return null;
  }
}

// `data` is a Blob (an uploaded File) or an ArrayBuffer, copied at once because the viewer may
// transfer (detach) it while the database opens.
export function cacheAttachment(key, name, data) {
  const blob = data instanceof Blob ? data : new Blob([data]);
  if (blob.size > MAX_FILE_BYTES) return Promise.resolve();
  return (async () => {
    const bytes = await blob.arrayBuffer();
    const files = await store('readwrite');
    files.put({ key: scoped(key), name, size: blob.size, type: blob.type, lastAccessAt: Date.now(), data: bytes });
    // Newest first; everything past its kind's budget goes. The new entry is the newest, so it stays.
    const totals = { image: 0, file: 0, media: 0 };
    const cursor = files.index('byLastAccess').openKeyCursor(null, 'prev');
    await new Promise((resolve, reject) => {
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return resolve();
        const kind = entryKind(row.primaryKey);
        totals[kind] += row.key[1];
        if (totals[kind] > MAX_KIND_BYTES[kind]) files.delete(row.primaryKey);
        row.continue();
      };
    });
  })().catch(() => {});
}
