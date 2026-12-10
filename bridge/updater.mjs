import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { claudeHookEndpoint } from './claude-hook.mjs';

// The running Bridge's release-key.mjs (written by the deploy, scripts/sign-bridge.mjs) names the only key a new
// package may be signed with, over its version and SHA-256. A Bridge without one (older, or a dev copy) takes it unsigned.
const releaseKey = () => {
  try { return fs.readFileSync(new URL('./release-key.mjs', import.meta.url), 'utf8').match(/RELEASE_KEY = '([\w+/=]+)'/)?.[1]; } catch { return null; }
};
const builtAt = (dir) => {
  try { return Number(fs.readFileSync(path.join(dir, 'version.mjs'), 'utf8').match(/BRIDGE_BUILT = (\d+)/)?.[1] ?? 0); } catch { return 0; }
};

export function verifyPackage(archive, version, signature, key = releaseKey()) {
  if (!key) return;
  const digest = crypto.createHash('sha256').update(archive).digest('hex');
  const message = Buffer.from(`baton-bridge\n${version}\n${digest}`);
  if (!signature || !crypto.verify(null, message, { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }, Buffer.from(signature, 'base64'))) {
    throw new Error('package is not signed with this Bridge\'s release key');
  }
}

// After verifyPackage: an older signed package served again (a downgrade) is refused by its signed build time.
export function verifyNewer(stage, current = fileURLToPath(new URL('.', import.meta.url)), key = releaseKey()) {
  if (key && builtAt(stage) <= builtAt(current)) throw new Error('package is not newer than this Bridge');
}

function removable(target) {
  try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
}

export function cleanupStagedBridge(bridgeHome) {
  let entries;
  try { entries = fs.readdirSync(bridgeHome); } catch { return; }
  const prefixes = ['.update-stage-', '.update-backup-', '.node_modules-next-', '.node_modules-old-'];
  for (const entry of entries) {
    if (prefixes.some((prefix) => entry.startsWith(prefix))) {
      removable(path.join(bridgeHome, entry));
    }
  }
}

function isInside(parent, target) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

export function createUpdateWorkspace(bridgeHome, tempRoot = os.tmpdir()) {
  if (isInside(bridgeHome, tempRoot)) {
    throw new Error('update workspace must be outside the Bridge home');
  }
  fs.mkdirSync(tempRoot, { recursive: true });
  const root = fs.mkdtempSync(path.join(tempRoot, 'baton-bridge-update-'));
  const stage = path.join(root, 'stage');
  fs.mkdirSync(stage);
  return {
    root,
    stage,
    archive: path.join(root, 'bridge.tar.gz'),
  };
}

export function cleanupUpdateWorkspace(workspace) {
  removable(workspace?.root);
}

export function installStagedBridge(stage, bridgeHome) {
  const token = `${process.pid}-${Date.now()}`;
  const backupDir = path.join(bridgeHome, `.update-backup-${token}`);
  const nextModules = path.join(bridgeHome, `.node_modules-next-${token}`);
  const oldModules = path.join(bridgeHome, `.node_modules-old-${token}`);
  const sourceEntries = fs.readdirSync(stage, { withFileTypes: true })
    .filter((entry) => (
      entry.isFile() && (
        entry.name.endsWith('.mjs')
        || entry.name === 'package.json'
        || entry.name === 'package-lock.json'
      )
    ) || (entry.isDirectory() && entry.name === 'project'));
  const newlyAdded = [];
  let modulesInstalled = false;

  fs.mkdirSync(backupDir, { recursive: true });
  for (const entry of sourceEntries) {
    const current = path.join(bridgeHome, entry.name);
    if (fs.existsSync(current)) {
      fs.cpSync(current, path.join(backupDir, entry.name), { recursive: true });
    }
    else newlyAdded.push(current);
  }

  const stagedModules = path.join(stage, 'node_modules');
  if (fs.existsSync(stagedModules)) {
    fs.cpSync(stagedModules, nextModules, { recursive: true });
  }

  try {
    for (const entry of sourceEntries) {
      const source = path.join(stage, entry.name);
      const current = path.join(bridgeHome, entry.name);
      if (entry.isDirectory()) removable(current);
      fs.cpSync(source, current, { recursive: true });
    }
    if (fs.existsSync(stagedModules)) {
      const currentModules = path.join(bridgeHome, 'node_modules');
      if (fs.existsSync(currentModules)) fs.renameSync(currentModules, oldModules);
      fs.renameSync(nextModules, currentModules);
      modulesInstalled = true;
    }
  } catch (error) {
    for (const entry of sourceEntries) {
      const current = path.join(bridgeHome, entry.name);
      const backup = path.join(backupDir, entry.name);
      removable(current);
      if (fs.existsSync(backup)) {
        fs.cpSync(backup, current, { recursive: true });
      }
    }
    for (const target of newlyAdded) removable(target);
    const currentModules = path.join(bridgeHome, 'node_modules');
    if (fs.existsSync(oldModules)) {
      removable(currentModules);
      fs.renameSync(oldModules, currentModules);
    } else if (modulesInstalled) {
      removable(currentModules);
    }
    throw error;
  } finally {
    removable(backupDir);
    removable(nextModules);
    removable(oldModules);
  }
}

// The `>=x.y.z` floor of a staged package's engines.node when the running Node is below it.
export function unmetNodeFloor(stage, current = process.versions.node) {
  const range = JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8')).engines?.node || '';
  const floor = /^>=\s*(\d+\.\d+\.\d+)$/.exec(range.trim())?.[1];
  const rank = (v) => v.split('.').reduce((sum, part) => sum * 1000 + Number(part), 0);
  return floor && rank(current) < rank(floor) ? floor : null;
}

export function updateMessage(result) {
  switch (result?.state) {
    case 'current': return [0, `Baton Bridge ${result.version} is up to date.`];
    case 'updating': return [0, `Updating Baton Bridge ${result.from} → ${result.version}; it restarts now.`];
    case 'in_progress': return [0, 'A Baton Bridge update check is already running; run `baton update` again in a minute.'];
    case 'busy': return [1, `Baton Bridge ${result.version} waits for ${result.turns} running turn(s); \`baton update --now\` updates now and ends them.`];
    case 'skipped': return [1, `Baton Bridge update skipped: ${result.reason}`];
    default: return [1, 'The Baton Bridge did not answer.'];
  }
}

// `baton update [--now]`: the running Bridge runs its own update check (bridge.mjs checkUpdate) and answers here.
export function runUpdate(now = false, endpoint = claudeHookEndpoint()) {
  return new Promise((resolve) => {
    const socket = net.createConnection(endpoint);
    let buffer = '';
    let connected = false;
    let settled = false;
    const finish = (result, error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      const [code, text] = connected ? updateMessage(result)
        : ['EACCES', 'EPERM'].includes(error?.code) ? [1, 'Cannot reach the Baton Bridge (permission denied); run this from an elevated terminal.']
          : [1, 'The Baton Bridge is not running (or is still starting).'];
      (code ? console.error : console.log)(text);
      resolve(code);
    };
    socket.setEncoding('utf8');
    socket.on('connect', () => { connected = true; socket.write(`${JSON.stringify({ type: 'bridge_update', now })}\n`); });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf('\n');
      if (newline === -1) return;
      let result = null;
      try { result = JSON.parse(buffer.slice(0, newline)); } catch {}
      finish(result);
    });
    socket.on('end', () => finish(null));
    socket.on('error', (error) => finish(null, error));
  });
}
