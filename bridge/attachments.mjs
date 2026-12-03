import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { plainSize, transfer } from './transfer-store.mjs';

const MAX_BYTES = 512 * 1024 * 1024;

export function attachmentPreviewText(text) {
  return text.replace(/\[([^\]\r\n]*)\]\((?:baton-file:([0-9a-f]{32}(?:\.[a-z0-9]{1,16})?)|<[^<>\r\n]*[\\/]\.baton-bridge[\\/]attachments[\\/]([0-9a-f]{32}(?:\.[a-z0-9]{1,16})?)>)\)/g,
    (reference, label) => {
      try { return decodeURIComponent(label); } catch { return reference; }
    });
}

// GETs an attachment; `save(size, write)` decides where it goes, `write(file, mode)` streams it into a new file.
async function fetchAttachment(key, options, save) {
  if (!/^[0-9a-f]{32}(?:\.[a-z0-9]{1,16})?$/.test(key)) throw new Error('Invalid attachment key');
  const store = options.store || transfer;
  const fetchFn = options.fetchFn || fetch;
  // The GET's own headers give the size and sealed mark, so no HEAD comes first.
  const response = await fetchFn(await store.url(key, { plain: true }), { signal: AbortSignal.timeout(30 * 60_000) });
  if (response.status === 404 || response.status === 403) throw new Error('Attachment is unavailable. Upload it again.');
  if (!response.ok || !response.body) throw new Error('Failed to download attachment');
  const stored = Number(response.headers.get('content-length'));
  const sealed = response.headers.get('x-amz-meta-sealed') === '1';
  const size = sealed ? plainSize(stored) : stored;
  try {
    if (!Number.isSafeInteger(stored) || stored < 0 || size > MAX_BYTES) throw new Error('Invalid attachment size');
    if (!sealed && await store.plainRefused?.()) throw new Error('Attachment is not sealed. Update Baton on the sending device and send it again.');
    return await save(size, async (file, mode) => {
      let received = 0;
      const counted = new Transform({
        transform(chunk, encoding, callback) { received += chunk.length; callback(null, chunk); },
      });
      await pipeline(sealed ? Readable.from(store.openBody(key, stored, response.body)) : Readable.fromWeb(response.body),
        counted, fs.createWriteStream(file, { flags: 'wx', mode }));
      if (received !== size) throw new Error('Attachment download is incomplete');
    });
  } finally {
    response.body.cancel().catch(() => {});
  }
}

export function downloadAttachment(key, options = {}) {
  return fetchAttachment(key, options, async (size, write) => {
    const directory = path.join(options.home || os.homedir(), '.baton-bridge', 'attachments');
    const localPath = path.join(directory, key);
    await fs.promises.mkdir(path.dirname(localPath), { recursive: true, mode: 0o700 });
    const existing = await fs.promises.lstat(localPath).catch(() => null);
    if (existing?.isFile() && existing.size === size) return localPath;
    const temporary = `${localPath}.${crypto.randomUUID()}.part`;
    try {
      await write(temporary, 0o600);
      await fs.promises.rename(temporary, localPath);
      return localPath;
    } finally {
      await fs.promises.rm(temporary, { force: true });
    }
  });
}

// Downloads a crash or restart left behind, after a day.
async function sweepStaging(staging) {
  const names = await fs.promises.readdir(staging).catch(() => []);
  await Promise.all(names.filter((name) => name.startsWith('upload-')).map(async (name) => {
    const file = path.join(staging, name);
    const stat = await fs.promises.stat(file).catch(() => null);
    if (stat && Date.now() - stat.mtimeMs > 86_400_000) await fs.promises.rm(file, { force: true });
  }));
}

// "name.ext", "name 2.ext", "name 3.ext", … as Finder's Keep Both.
function numberedName(name, n) {
  if (n === 1) return name;
  const extension = name.startsWith('.') && name.indexOf('.', 1) < 0 ? '' : path.extname(name);
  return `${name.slice(0, name.length - extension.length)} ${n}${extension}`;
}

// Saves an attachment as `directory/name`. An existing file is replaced (`replace`), kept beside a
// numbered copy (`keep`), or left alone (`null` is returned). Returns the name written. The download
// waits in the Bridge's own folder, so the user's folder never holds a partial file.
export function saveAttachmentAs(key, directory, name, conflict, options = {}) {
  return fetchAttachment(key, options, async (size, write) => {
    const staging = path.join(options.home || os.homedir(), '.baton-bridge', 'tmp');
    await fs.promises.mkdir(staging, { recursive: true, mode: 0o700 });
    await sweepStaging(staging);
    const temporary = path.join(staging, `upload-${crypto.randomUUID()}`);
    // On another disk the file is copied beside the target first, so the target appears only complete.
    let beside = null;
    const besideCopy = async () => {
      beside = path.join(directory, `.baton-${crypto.randomBytes(4).toString('hex')}.tmp`);
      await fs.promises.copyFile(temporary, beside, fs.constants.COPYFILE_EXCL);
      return beside;
    };
    try {
      await write(temporary, 0o666);
      if (conflict === 'replace') {
        const target = path.join(directory, name);
        if ((await fs.promises.lstat(target).catch(() => null))?.isDirectory()) {
          throw new Error(`A folder named "${name}" already exists`);
        }
        await fs.promises.rename(temporary, target).catch(async (error) => {
          if (error.code !== 'EXDEV') throw error;
          await fs.promises.rename(await besideCopy(), target);
        });
        return name;
      }
      for (let n = 1; n < 10_000; n++) {
        const target = path.join(directory, numberedName(name, n));
        try {
          // A link never replaces a file that appeared meanwhile; a disk without links gets a plain copy.
          await fs.promises.link(beside || temporary, target).catch(async (error) => {
            if (error.code === 'EEXIST') throw error;
            if (!beside && error.code === 'EXDEV') {
              try { return await fs.promises.link(await besideCopy(), target); } catch (again) { if (again.code === 'EEXIST') throw again; }
            }
            return fs.promises.copyFile(beside || temporary, target, fs.constants.COPYFILE_EXCL);
          });
          return path.basename(target);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          if (conflict !== 'keep') return null;
        }
      }
      throw new Error('Too many copies of this name');
    } finally {
      await fs.promises.rm(temporary, { force: true });
      if (beside) await fs.promises.rm(beside, { force: true });
    }
  });
}

export async function resolveBridgeAttachments(text, options) {
  const pattern = /\[([^\]\r\n]*)\]\(baton-file:([0-9a-f]{32}(?:\.[a-z0-9]{1,16})?)\)/g;
  let resolved = text;
  const paths = new Map();
  for (const match of text.matchAll(pattern)) {
    if (!paths.has(match[2])) paths.set(match[2], await downloadAttachment(match[2], options));
    resolved = resolved.replace(match[0], () => `[${match[1]}](<${paths.get(match[2])}>)`);
  }
  return resolved;
}
