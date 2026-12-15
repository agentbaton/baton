// Pinned npm files on demand from jsDelivr or npmmirror (fast in mainland China, slow elsewhere): the first
// load of a page fetches one small file both serve, and every library comes from the host that answered first.
// That file is never cached, so each race measures the network. Classic scripts reach it as window.batonLibUrl.
const HOSTS = {
  jsdelivr: (pkg, ver, path) => `https://cdn.jsdelivr.net/npm/${pkg}@${ver}/${path}`,
  npmmirror: (pkg, ver, path) => `https://registry.npmmirror.com/${pkg}/${ver}/files/${path}`,
};
let picked = null;

export async function libUrl(pkg, ver, path) {
  if (!picked) {
    picked = Promise.any(Object.entries(HOSTS).map(([name, url]) => fetch(url('katex', '0.18.1', 'package.json'), { cache: 'no-store' })
      .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.arrayBuffer(); })
      .then(() => name)));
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

window.batonLibUrl = libUrl;
