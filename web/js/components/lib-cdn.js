// Pinned npm files on demand from jsDelivr or npmmirror (fast in mainland China, slow elsewhere). The first
// load fetches its entry file from both, keeps the first complete one's host for a day and aborts the other;
// every later file of every library comes from that host. Classic scripts reach it as window.batonLibUrl.
const HOSTS = {
  jsdelivr: (pkg, ver, path) => `https://cdn.jsdelivr.net/npm/${pkg}@${ver}/${path}`,
  npmmirror: (pkg, ver, path) => `https://registry.npmmirror.com/${pkg}/${ver}/files/${path}`,
};
const KEY = 'baton-lib-host';
const DAY = 24 * 3600 * 1000;
let picked = null;

function saved() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    if (value && HOSTS[value.host] && Date.now() - value.at < DAY) return value.host;
  } catch {}
  return null;
}

function race(pkg, ver, entry) {
  return new Promise((resolve, reject) => {
    const aborts = {};
    let failed = 0;
    for (const name of Object.keys(HOSTS)) {
      aborts[name] = new AbortController();
      fetch(HOSTS[name](pkg, ver, entry), { signal: aborts[name].signal })
        .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.arrayBuffer(); })
        .then(() => {
          for (const other in aborts) if (other !== name) aborts[other].abort();
          try { localStorage.setItem(KEY, JSON.stringify({ host: name, at: Date.now() })); } catch {}
          resolve(name);
        })
        .catch(error => { if (++failed === 2) reject(error); });
    }
  });
}

// `entry` is the file the race downloads (the library's first file, so the winner's copy is reused).
export async function libUrl(pkg, ver, path, entry = path) {
  if (!picked) {
    const host = saved();
    picked = host ? Promise.resolve(host) : race(pkg, ver, entry);
    picked.catch(() => { picked = null; });
  }
  return HOSTS[await picked](pkg, ver, path);
}

// A package npmmirror may not serve yet (its unpkg allowlist) falls back to jsDelivr.
export async function importLib(pkg, ver, path) {
  const url = await libUrl(pkg, ver, path);
  const fallback = HOSTS.jsdelivr(pkg, ver, path);
  return url === fallback ? import(/* @vite-ignore */ url)
    : import(/* @vite-ignore */ url).catch(() => import(/* @vite-ignore */ fallback));
}

// A library that failed to load from the remembered host races again on its next try.
export function libFailed() {
  picked = null;
  try { localStorage.removeItem(KEY); } catch {}
}

window.batonLibUrl = libUrl;
window.batonLibFailed = libFailed;
