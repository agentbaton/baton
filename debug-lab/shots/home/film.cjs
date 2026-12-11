// node film.cjs <en|zh> <framesRoot> <out.mp4> — the homepage demo film: Apple bezels (env BEZELS dir, never committed)
// around the recorded App frames, the Claude Code terminal on the MacBook, captions, the agents and the end card.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const pw = require('../tools/node_modules/playwright');

const [lang = 'en', root, outFile] = process.argv.slice(2);
const FPS = 30, DUR = 47.2, TOTAL = Math.round(DUR * FPS);
const REPO = path.resolve(__dirname, '../../..');
const B = process.env.BEZELS;
// The homepage's own colours (home/index.html :root, light in prefers-color-scheme:light); the App keeps its dark palette.
const THEME = process.env.THEME || 'dark';
const P = { dark: { bg: '#0d1117', text: '#e6edf3', muted: '#8b949e', accent: '#58a6ff', accent2: '#a371f7', glow: 'rgba(56,139,253,.18)', glow2: 'rgba(163,113,247,.12)',
    surface: '#161b22', border: '#30363d', shadow: 'rgba(0,0,0,.5)', mono: 'brightness(0) invert(.92)' },
  light: { bg: '#ffffff', text: '#1f2328', muted: '#59636e', accent: '#0969da', accent2: '#8250df', glow: 'rgba(9,105,218,.10)', glow2: 'rgba(130,80,223,.08)',
    surface: '#f6f8fa', border: '#d0d7de', shadow: 'rgba(31,35,40,.2)', mono: 'brightness(0) invert(.12)' } }[THEME];
const png = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
const svg = (f) => 'data:image/svg+xml;base64,' + fs.readFileSync(f).toString('base64');
const HOME = fs.readFileSync(path.join(REPO, 'home/index.html'), 'utf8');
const SYMBOLS = ['logo', 'p-apple', 'p-android', 'p-mac', 'p-win', 'p-linux']
  .map((id) => HOME.match(new RegExp(`<symbol id="${id}"[\\s\\S]*?</symbol>`))[0]).join('');
const ICON = png(path.join(REPO, 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));
const A = (f) => svg(path.join(REPO, 'web/public/assets', f));
const RUNTIMES = [['claude-code.svg'], ['codex.svg', 1], ['runtime-dsh.svg'], ['runtime-agy.svg'], ['runtime-opencode.svg', 1],
  ['runtime-hermes.svg', 1], ['runtime-kiro.svg'], ['runtime-pi.svg'], ['runtime-grok.svg', 1]];
// Bezels: natural size, screen hole and the logical screen (pt) inside it.
const DEV = {
  mac: { file: 'mac.png', w: 3860, h: 2540, hole: [418, 288, 3024, 1964], pt: [1512, 982], body: [362, 232, 3135, 2278], full: [27, 232, 3805, 2297], s: 0.3381, r: 24 }, // body = lid, full = with the base
  phone: { file: 'iphone.png', w: 1350, h: 2760, hole: [72, 69, 1206, 2622], pt: [402, 874], body: [24, 21, 1302, 2717], s: 0.3092, r: 160 },
  ipad: { file: 'ipad.png', w: 2640, h: 1880, hole: [110, 106, 2420, 1668], pt: [1210, 834], body: [19, 15, 2602, 1850], s: 0.4074, r: 70 },
  duoIn: { file: 'duo-inner.png', w: 3093, h: 2247, hole: [120, 120, 2853, 2007], pt: [951, 669], body: [58, 70, 2977, 2107], s: 0.3561, r: 110 },
  duoOut: { file: 'duo-outer.png', w: 1574, h: 2194, hole: [88, 80, 1398, 2034], pt: [466, 678], body: [11, 24, 1524, 2138], s: 0.3929, r: 130 },
};
// FORMAT=wide (1920×1080: caption column left, device right) or portrait (1080×1350 phone cut: caption on top, one
// device large below it, zoomed so App text is ≥ 1.75 video px per pt, i.e. ~9.5 CSS px for 15 pt text at 390 px wide).
const PORTRAIT = process.env.FORMAT === 'portrait';
const W = PORTRAIT ? 1080 : 1920, H = PORTRAIT ? 1350 : 1080;
if (!PORTRAIT) DEV.mac.s *= 0.97;
if (PORTRAIT) { const k = 1.75; for (const [d, b] of [['mac', 2], ['phone', 3], ['ipad', 2], ['duoIn', 3], ['duoOut', 3]]) DEV[d].s = k / b; }
const CX = PORTRAIT ? 540 : 1185, CY = PORTRAIT ? 808 : 540;
// The MacBook's windows (pt): the terminal at the start and in the relay, and the Baton window.
const WIN = PORTRAIT ? { open: [376, 166, 760, 680], baton: [356, 125] } : { open: [356, 206, 800, 600], baton: [40, 52] };
const BW = PORTRAIT ? [800, 720] : [1212, 858]; // the Baton window's App viewport (record.cjs FORMS.mac, mac-narrow)
const center = (d) => [d.body[0] + d.body[2] / 2, d.body[1] + d.body[3] / 2];
const ptAt = (d, x, y) => [d.hole[0] + x * d.hole[2] / d.pt[0], d.hole[1] + y * d.hole[3] / d.pt[1]];
// Keyframes per device: t, focus point (bezel px), scale, canvas point, opacity.
const K = (t, d, o = 1, dx = 0, f = null, sm = 1) => ({ t, f: f || center(DEV[d]), s: DEV[d].s * sm, x: CX + dx, y: CY, o });
const BWC = ptAt(DEV.mac, WIN.baton[0] + BW[0] / 2, WIN.baton[1] + (BW[1] + 41) / 2); // the Baton window's centre
const BWS = Math.min(1030 / (BW[0] * 2), 890 / ((BW[1] + 41) * 2)); // 4:5: the whole Baton window, between the caption and the bottom fade
const BWY = 312 + 445; // its centre
const INW = (x, y) => ptAt(DEV.mac, WIN.baton[0] + x, WIN.baton[1] + 41 + y); // a point of the App inside it (pt)
const UNFOLD = [20.15, 20.55]; // the inner display opens from the hinge leftwards
const fold = (sIn) => { const D = DEV.duoIn, hinge = D.body[0] + D.body[2] / 2, right = (hinge + D.body[0] + D.body[2]) / 2;
  const sOut = sIn * D.body[3] / DEV.duoOut.body[3], at = { f: center(DEV.duoOut), s: sOut, x: CX + (right - hinge) * sIn, y: CY };
  return [{ t: 20.15, ...at, o: 1 }, { t: 20.33, ...at, o: 1 }, { t: 20.34, ...at, o: 0 }]; };
const TRACKS = PORTRAIT ? (() => {
  const A = (t, d, o, f, sAbs, dx = 0) => ({ t, f, s: sAbs, x: CX + dx, y: CY, o });
  const whole = (d) => center(DEV[d]), sw = (d) => Math.min(854 / DEV[d].body[2], 843 / DEV[d].body[3]);
  // iPad and the open Duo: whole, as wide as the frame (4:5 side fades are narrow, see render)
  const swL = (d) => Math.min(1015 / DEV[d].body[2], 843 / DEV[d].body[3]);
  // iPhone close-up: the whole bottom of the phone (bezel, both corners) inside the frame, the top in the soft fade
  const PHONE = [DEV.phone.body[0] + DEV.phone.body[2] / 2, DEV.phone.body[1] + DEV.phone.body[3] - (1185 - CY) / 0.46];
  
  // MacBook (both moments): the whole device, the base end to end, as wide as the frame
  const MAC = [DEV.mac.full[0] + DEV.mac.full[2] / 2, DEV.mac.full[1] + DEV.mac.full[3] / 2], MS = 1015 / DEV.mac.full[2];
  // relay: from the whole MacBook to the whole screen (four bezels, notch centred), the base dropping into the bottom fade
  const MREL = [DEV.mac.body[0] + DEV.mac.body[2] / 2, 1110], SREL = 995 / DEV.mac.body[2];
  // lock screen: the whole phone, its bottom where the close-up's is
  const LS = 800 / DEV.phone.body[3], LOCK = [PHONE[0], DEV.phone.body[1] + DEV.phone.body[3] - (1185 - CY) / LS];
  // Hand-overs: one device fades out, then the next fades in (no translucent overlap).
  return {
    mac: [A(0, 'mac', 0, MAC, MS), A(0.35, 'mac', 1, MAC, MS), A(0.9, 'mac', 1, MAC, MS), A(1.9, 'mac', 1, MREL, SREL), A(5.2, 'mac', 1, MREL, SREL), A(5.45, 'mac', 0, MREL, SREL),
      A(23.05, 'mac', 0, MAC, MS), A(23.35, 'mac', 1, MAC, MS), A(24.6, 'mac', 1, MAC, MS),
      // the whole Baton window (both panes), as large as the frame allows
      { t: 25.4, f: BWC, s: BWS, x: CX, y: BWY, o: 1 }, { t: 38.95, f: BWC, s: BWS, x: CX, y: BWY, o: 1 }, { t: 39.2, f: BWC, s: BWS, x: CX, y: BWY, o: 0 }],
    phone: [A(5.45, 'phone', 0, LOCK, LS), A(5.75, 'phone', 1, LOCK, LS), A(7.3, 'phone', 1, LOCK, LS), A(7.9, 'phone', 1, PHONE, 0.46),
      A(12.75, 'phone', 1, PHONE, 0.46), A(13.0, 'phone', 0, PHONE, 0.46)],
    ipad: [A(12.8, 'ipad', 0, whole('ipad'), swL('ipad')), A(13.1, 'ipad', 1, whole('ipad'), swL('ipad')), A(19.4, 'ipad', 1, whole('ipad'), swL('ipad')),
      A(19.6, 'ipad', 0, whole('ipad'), swL('ipad'))],
    duoOut: [A(19.6, 'duoOut', 0, whole('duoOut'), sw('duoOut')), A(19.8, 'duoOut', 1, whole('duoOut'), sw('duoOut')), A(19.95, 'duoOut', 1, whole('duoOut'), sw('duoOut')),
      ...fold(swL('duoIn'))],
    duoIn: [A(20.13, 'duoIn', 0, whole('duoIn'), swL('duoIn')), A(20.15, 'duoIn', 1, whole('duoIn'), swL('duoIn')), A(22.85, 'duoIn', 1, whole('duoIn'), swL('duoIn')),
      A(23.05, 'duoIn', 0, whole('duoIn'), swL('duoIn'))],
  };
})() : {
  mac: [K(0, 'mac', 0, 0), K(0.35, 'mac'), K(5.2, 'mac'), K(5.45, 'mac', 0, -150), K(23.05, 'mac', 0, 150), K(23.35, 'mac'), K(24.0, 'mac'),
    { t: 25.0, f: BWC, s: 1150 / (BW[0] * 2), x: CX + 90, y: CY, o: 1 }, { t: 38.95, f: BWC, s: 1150 / (BW[0] * 2), x: CX + 90, y: CY, o: 1 },
    { t: 39.2, f: BWC, s: 1150 / (BW[0] * 2), x: CX + 90, y: CY, o: 0 }],
  phone: [K(5.45, 'phone', 0, 150), K(5.75, 'phone'), K(12.75, 'phone'), K(13.0, 'phone', 0, -150)],
  ipad: [K(12.8, 'ipad', 0, 150), K(13.1, 'ipad'), K(19.4, 'ipad'), K(19.6, 'ipad', 0, -150)],
  duoOut: [K(19.6, 'duoOut', 0, 150), K(19.8, 'duoOut'), K(19.95, 'duoOut'), ...fold(DEV.duoIn.s)],
  duoIn: [K(20.13, 'duoIn', 0), K(20.15, 'duoIn'), K(22.85, 'duoIn'), K(23.05, 'duoIn', 0, -150)],
};
// App frames: film time of each recording's frame 0.
const START = { phone: 7.6, ipad: 12.75, duoIn: 20.45, mac: 23.2 };
const DIRS = { phone: 'phone', ipad: 'ipad', duoIn: 'duo', mac: PORTRAIT ? 'mac-narrow' : 'mac', duoOut: 'duo-outer' };
const meta = Object.fromEntries(Object.entries(DIRS).map(([k, d]) => [k, JSON.parse(fs.readFileSync(path.join(root, d, 'taps.json')))]));
const SEG = [[0, 5.2], [5.2, 12.8], [12.8, 23.0], [23.0, 25.0], [25.0, 28.9], [28.9, 32.9], [32.9, 39.2], [39.2, 42.6]];
const CAP = {
  en: [['Start on', 'your computer'], ['Pick it up and', 'approve anywhere'], ['Terminal, files', 'and Git'], ['Back at your desk,', 'right where<br>you left off'],
    ['Agents hand work', 'to other agents'], ['The agent call tree,', 'at a glance'], ['Watch them work,', 'side by side'], ['Works with the agents', 'you already use']],
  zh: [['在电脑上', '开始'], ['手机上接着用', '随时审批'], ['终端', '文件和 Git'], ['回到电脑', '从断点继续'], ['Agent 把任务', '交给 Agent'], ['Agent 调用树', '一目了然'],
    ['侧边实时查看', '每个 Agent'], ['支持你正在用的', '各种 Agent']],
}[lang];
const L = {
  en: { commit: 'Yes, commit and push it.', done1: 'Fixed. checkout() now waits for the gateway to confirm the charge. Shall I commit this to fix/checkout and push it?', away: 'Away from desk', now: 'now', date: 'Wednesday, December 3', needs: 'Needs input', tag: 'No sign-up · End-to-end encrypted',
    pushed: 'Pushed <code>fix/checkout</code>. Shall I open a pull request?', reply: 'Yes, open a PR.', intro: 'Opening a pull request for <code>fix/checkout</code>.',
    done: 'Opened PR #42: <b>Wait for the payment confirmation</b>.', desk: 'Add a changelog entry too.', deskReply: 'Adding it under 1.4.1.',
    computers: ['MacBook Pro', 'Build Server', 'Gaming PC'], tab2: 'Upgrade to React Native 0.80' },
  zh: { commit: '好的，提交并推送。', done1: 'Fixed. checkout() now waits for the gateway to confirm the charge. Shall I commit this to fix/checkout and push it?', away: '离开电脑', now: '现在', date: '12月3日 星期三', needs: '需要输入', tag: '无需注册 · 端到端加密',
    pushed: '已推送 <code>fix/checkout</code>。要我开个 PR 吗？', reply: '好的，开个 PR。', intro: '我来为 <code>fix/checkout</code> 开一个 PR。',
    done: '已开好 PR #42：<b>Wait for the payment confirmation</b>。', desk: '再补一条更新日志。', deskReply: '我把它加到 1.4.1 下面。',
    computers: ['MacBook Pro', 'Build Server', 'Gaming PC'], tab2: 'Upgrade to React Native 0.80' },
}[lang];
const SID = '6f1c2b9e-1a7d-4c3e-9b2f-5d8e0a4c7b11';
const PROMPT = '<span class="pp">~/code/storefront</span> <span class="pb">fix/checkout</span> <span class="pg">❯</span> ';
// Terminal lines: [appear at, html]; a typed line is [start, end, prefix, text].
const OPEN = [
  [0, '<div class="cw"><b>✻</b> Welcome to Claude Code!<p>/help for help, /status for your current setup</p><p>cwd: ~/code/storefront</p></div>'],
  [0, '<div class="cu">&gt; The checkout test fails about one run in five. Find out why and fix it.</div>'],
  [0, '<div class="cl ok"><b>Read</b>(src/checkout.test.ts)</div><div class="cr">Read 9 lines</div>'],
  [0, '<div class="cl err"><b>Bash</b>(npm test -- checkout)</div><div class="cr"><span class="red">1 failed</span>, 41 passed</div>'],
  [0, '<div class="cl ok"><b>Update</b>(src/checkout.ts)</div><div class="cr">Updated src/checkout.ts with 3 additions and 2 removals</div>'],
  [2.0, '<div class="cl ok"><b>Bash</b>(npm test -- checkout, 20 runs)</div><div class="cr"><span class="grn">20 × 42 passed</span></div>'],
  [3.95, '<div class="cl">Fixed. <span class="cc">checkout()</span> now waits for the gateway to confirm the charge. Shall I commit this to <span class="cc">fix/checkout</span> and push it?</div>'],
];
const RELAY = [
  [32.1, '<div class="cw"><b>✻</b> Welcome to Claude Code!<p>/help for help, /status for your current setup</p><p>cwd: ~/code/storefront</p></div>'],
  [32.1, '<div class="cl">Fixed. <span class="cc">checkout()</span> now waits for the gateway to confirm the charge. Shall I commit this to <span class="cc">fix/checkout</span> and push it?</div>'],
  [32.1, `<div class="cu ph">&gt; ${L.commit}</div>`],
  [32.1, '<div class="cl ok ph"><b>Bash</b>(git commit -m "Wait for the payment confirmation before marking an order paid")</div><div class="cr ph">[fix/checkout f2f0766] 1 file changed, 3 insertions(+), 2 deletions(-)</div>'],
  [32.1, '<div class="cl ok ph"><b>Bash</b>(git push origin fix/checkout)</div><div class="cr ph">To github.com:alex/storefront.git<br> * [new branch] fix/checkout -&gt; fix/checkout</div>'],
  [32.1, `<div class="cl ph">${L.pushed.replace(/<code>/g, '<span class="cc">').replace(/<\/code>/g, '</span>')}</div>`],
  [32.1, `<div class="cu ph">&gt; ${L.reply}</div>`],
  [32.1, `<div class="cl ph">${L.intro.replace(/<code>/g, '<span class="cc">').replace(/<\/code>/g, '</span>')}</div>`],
  [32.1, '<div class="cl ok ph"><b>Bash</b>(gh pr create --fill)</div><div class="cr ph">https://github.com/alex/storefront/pull/42</div>'],
  [32.1, `<div class="cl ph">${L.done}</div>`],
  [33.3, `<div class="cu">&gt; ${L.desk}</div>`],
  [33.7, `<div class="cl">${L.deskReply}</div>`],
  [34.05, '<div class="cl ok"><b>Update</b>(CHANGELOG.md)</div><div class="cr">Updated CHANGELOG.md with 2 additions</div>'],
];
const KEYS = [['QWERTYUIOP'], ['ASDFGHJKL'], ['⇧', 'ZXCVBNM', '⌫']];
const KBD = `<div class="kbd" id="kbd"><div class="sug">${lang === 'zh' ? '<span id="cand"></span><span>的</span><span>了</span>' : '<span>“I”</span><span>The</span><span>I’m</span>'}</div>`
  + `<div class="row">${[...'QWERTYUIOP'].map((c) => `<span class="k" data-k="${c}">${c.toLowerCase()}</span>`).join('')}</div>`
  + `<div class="row">${[...'ASDFGHJKL'].map((c) => `<span class="k" data-k="${c}">${c.toLowerCase()}</span>`).join('')}</div>`
  + `<div class="row"><span class="k s w">⇧</span>${[...'ZXCVBNM'].map((c) => `<span class="k" data-k="${c}">${c.toLowerCase()}</span>`).join('')}<span class="k s w">⌫</span></div>`
  + `<div class="row"><span class="k s w">123</span><span class="k s w">${lang === 'zh' ? '中' : '🙂'}</span><span class="k sp" data-k=" ">${lang === 'zh' ? '空格' : 'space'}</span><span class="k s rt">${lang === 'zh' ? '换行' : 'return'}</span></div>`
  + '<div class="bot"><svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4.2" ry="9.5"/><path d="M2.5 12h19M4.2 7h15.6M4.2 17h15.6"/></svg>'
  + '<svg width="27" height="27" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="8.5" y="2.5" width="7" height="12" rx="3.5" fill="currentColor"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5"/></svg></div></div>';
const status = (w, cls) => `<div class="sb ${cls}"><span class="tm">9:41</span><span class="ic">
  <svg width="19" height="12" viewBox="0 0 19 12"><rect x="0" y="7.5" width="3" height="4.5" rx=".7"/><rect x="5" y="5" width="3" height="7" rx=".7"/><rect x="10" y="2.5" width="3" height="9.5" rx=".7"/><rect x="15" y="0" width="3" height="12" rx=".7"/></svg>
  <svg width="17" height="12" viewBox="0 0 17 12"><path d="M8.5 2.3c2.3 0 4.4.9 6 2.4l1.2-1.2A10.2 10.2 0 0 0 8.5.6 10.2 10.2 0 0 0 1.3 3.5l1.2 1.2a8.5 8.5 0 0 1 6-2.4Zm0 3.4c1.4 0 2.6.5 3.6 1.4l1.2-1.2a6.8 6.8 0 0 0-9.6 0l1.2 1.2c1-.9 2.2-1.4 3.6-1.4Zm0 3.4c.5 0 .9.2 1.2.5L8.5 11 7.3 9.6c.3-.3.7-.5 1.2-.5Z"/></svg>
  <svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" opacity=".5"/></svg></span></div>`;
const rel = (d) => path.relative(root, path.join(root, d));
DEV.duoInL = DEV.duoIn; // the inner display's left half while it unfolds
const devHtml = (k, inner) => { const d = DEV[k]; return `<div class="dev" id="${k}" style="width:${d.w}px;height:${d.h}px">
  <canvas class="ul" width="${d.w}" height="${d.h}" data-x="${d.hole[0] + d.hole[2] / 2}" data-y="${d.hole[1] + d.hole[3] / 2}" style="position:absolute;left:0;top:0;width:100%;height:100%"></canvas>
  <div class="scr" style="left:${d.hole[0]}px;top:${d.hole[1]}px;width:${d.hole[2]}px;height:${d.hole[3]}px;border-radius:${d.r}px">
  <div class="pt" style="width:${d.pt[0]}px;height:${d.pt[1]}px;transform:scale(${d.hole[2] / d.pt[0]})">${inner}</div></div>
  <img class="bz" src="${png(path.join(B, d.file))}"></div>`; };
const rings = (k) => meta[k].taps.map((_, i) => `<div class="ring" id="${k}-r${i}"></div>`).join('');
const html = `<!doctype html><html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:${W}px;height:${H}px;overflow:hidden;position:relative;color:${P.text};--bg:${P.bg};font-family:-apple-system,"SF Pro Display","PingFang SC","Noto Sans CJK SC",sans-serif;
  background:radial-gradient(${PORTRAIT ? 620 : 1000}px 560px at 50% 46%,${P.glow},transparent 70%),radial-gradient(${PORTRAIT ? 400 : 700}px 420px at ${PORTRAIT ? 58 : 64}% 52%,${P.glow2},transparent 70%),${P.bg}}
#stage{position:absolute;inset:0;-webkit-mask-image:linear-gradient(90deg,transparent 8%,#000 10.5%,#000 ${PORTRAIT ? '89.5%,transparent 92%' : '95%,transparent 97.5%'}),linear-gradient(180deg,transparent ${PORTRAIT ? '23%' : '8%'},#000 ${PORTRAIT ? '27%' : '10.5%'},#000 89.5%,transparent 92%);-webkit-mask-composite:source-in;mask-composite:intersect}
.cap{position:absolute;left:170px;width:470px;top:0;height:1080px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;
  font-weight:800;font-size:76px;line-height:1.1;letter-spacing:-.02em;opacity:0;z-index:5;white-space:nowrap}
.cap.top{left:0;width:${W}px;height:auto;top:${PORTRAIT ? 120 : 150}px}
.cap em,.end h2 em{font-style:normal;background:linear-gradient(100deg,${P.accent} 10%,${P.accent2} 90%);-webkit-background-clip:text;color:transparent}
.dev{position:absolute;left:0;top:0;transform-origin:0 0;opacity:0;filter:drop-shadow(0 40px 60px ${P.shadow})}
.dev .scr{position:absolute;overflow:hidden;background:#000}
.dev .pt{position:absolute;left:0;top:0;transform-origin:0 0;overflow:hidden;background:#0d1117}
#phonetop{position:absolute;left:0;top:0;width:402px;height:150px;overflow:hidden;z-index:1}#phonetop img{width:402px;height:874px}
.dev .pt>img.app{position:absolute;left:0;top:0;width:100%;height:100%}
/* iOS keyboard (dark), drawn where the App's shrunk viewport ends, like the lock screen */
.kbd{position:absolute;left:0;width:402px;height:336px;background:#2b2b2d;z-index:7;padding:6px 3px 0;font:400 22px -apple-system,"SF Pro Text",sans-serif;color:#fff}
.kbd .sug{display:flex;height:40px;margin:0 3px 6px;align-items:center;color:#e6e6e6;font-size:17px}
.kbd .sug span{flex:1;text-align:center;border-right:1px solid #48484a}.kbd .sug span:last-child{border:0}
.kbd .row{display:flex;justify-content:center;gap:6px;margin:0 0 11px}
.kbd .k{width:33px;height:43px;border-radius:5px;background:#6b6b6e;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 0 rgba(0,0,0,.4)}
.kbd .k.s{background:#464649;font-size:16px}.kbd .k.w{width:45px}.kbd .k.sp{width:188px;font-size:16px}.kbd .k.rt{width:88px;font-size:16px}
.kbd .k.on{background:#a6a6a9}
.kbd .bot{display:flex;justify-content:space-between;padding:6px 26px 0;color:#d0d0d0}
.dev img.bz{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none}
.ring{position:absolute;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(255,255,255,.35);box-shadow:0 0 0 2px rgba(255,255,255,.8),0 0 10px 2px rgba(0,0,0,.45);opacity:0;z-index:9}
.sb{position:absolute;left:0;right:0;top:0;display:flex;justify-content:space-between;align-items:center;color:#fff;fill:#fff;font-weight:600;z-index:8}
.sb .ic{display:flex;gap:6px;align-items:center}
.sb.ph{height:62px;padding:8px 32px 0 52px;font-size:17px}
.sb.ip{height:24px;padding:0 22px 0 26px;font-size:14px}
.home-ind{position:absolute;left:50%;bottom:8px;width:140px;height:5px;margin-left:-70px;border-radius:3px;background:#f0f6fc;z-index:8}
.lock{position:absolute;inset:0;color:#fff;background:radial-gradient(120% 80% at 30% 10%,#3a3f8f 0%,#1b1f4a 45%,#0b0d1f 100%);z-index:6}
.lock .date{position:absolute;top:98px;width:100%;text-align:center;font-size:20px;font-weight:600;opacity:.9}
.lock .big{position:absolute;top:116px;width:100%;text-align:center;font-size:104px;font-weight:700;letter-spacing:-2px;font-family:"SF Pro Rounded",-apple-system,sans-serif}
.note{position:absolute;left:12px;right:12px;top:560px;display:grid;grid-template-columns:38px 1fr;gap:4px 10px;padding:13px 14px;border-radius:24px;
  background:rgba(60,64,96,.62);-webkit-backdrop-filter:blur(30px);backdrop-filter:blur(30px);box-shadow:0 10px 30px rgba(0,0,0,.35);font-size:15px;line-height:1.3;transform-origin:50% 50%}
.note img{grid-row:1/4;width:38px;height:38px;border-radius:9px;align-self:center}
.note .h{display:flex;justify-content:space-between;font-weight:600}.note .h span{font-weight:400;opacity:.65}
.note .b{opacity:.92;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.mscr{position:absolute;inset:0;background:linear-gradient(160deg,#283a6b 0%,#3b2d64 45%,#151a33 100%)}
.menubar{position:absolute;left:0;right:0;top:0;height:30px;display:flex;align-items:center;gap:22px;padding:0 18px;font-size:14px;color:#fff;
  background:rgba(20,22,35,.45);-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px);z-index:4}
.menubar svg{width:16px;height:16px;fill:#fff}.menubar b{font-weight:700}.menubar .r{margin-left:auto;display:flex;gap:16px}
.win{position:absolute;border-radius:12px;overflow:hidden;box-shadow:0 22px 70px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.1)}
.term{display:flex;flex-direction:column;background:#0c0e12;font:${PORTRAIT ? 18 : 15}px/1.5 ui-monospace,"SF Mono",SFMono-Regular,Menlo,monospace;color:#e6edf3}
.bar{flex:none;display:flex;align-items:center;gap:8px;height:34px;padding:0 14px;border-bottom:1px solid #1d2128;background:#14171c;color:#8b949e;font:13px -apple-system,sans-serif}
.bar i{width:12px;height:12px;border-radius:50%}.bar i:nth-child(1){background:#ff5f57}.bar i:nth-child(2){background:#febc2e}.bar i:nth-child(3){background:#28c840}
.bar span{flex:1;text-align:center;margin-right:52px}
.tb{flex:1;min-height:0;display:flex;flex-direction:column;padding:10px 18px}
.tlog{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;justify-content:flex-end}
.tlog>*{flex:none;margin-top:.7em}
.cw{border:1px solid #d77757;border-radius:6px;padding:.45em 1.1em .5em}.cw b{color:#d77757;font-weight:400}
.cw p{margin:.5em 0 0;padding-left:2ch;color:#8b949e}.cw p+p{margin-top:.1em}
.cu{color:#8b949e}
.cl{position:relative;padding-left:2ch;white-space:pre-wrap;overflow-wrap:anywhere}
.cl:before{content:"";position:absolute;left:.15ch;top:.5em;width:.62em;height:.62em;border-radius:50%;background:var(--d,#e6edf3)}
.cl.ok{--d:#4eba65}.cl.err{--d:#ff6b80}
.cl b,.cu b{font-weight:700}
.cr{position:relative;padding-left:5ch;color:#8b949e;white-space:pre-wrap;overflow-wrap:anywhere}
.cr:before{content:"";position:absolute;left:2.4ch;top:-.05em;width:.9ch;height:.85em;border:solid #6e7681;border-width:0 0 1px 1px}
.red{color:#ff6b80}.grn{color:#4eba65}.cc{color:#b1b9f9}.a{color:#6e7681}
.ph{border-radius:4px}
.perm{border:1px solid #b1b9f9;border-radius:8px;padding:.5em 1.2em .6em}.perm .pt1{color:#b1b9f9;font-weight:700}
.perm .pc{margin:.4em 0 .5em 2ch}.perm .pc span{color:#8b949e}.perm .po{margin-top:.3em}.perm .po b{color:#b1b9f9;font-weight:400}
.tsp{flex:none;height:1.5em;margin-top:.6em;color:#d77757;visibility:hidden}.tsp span{color:#6e7681}
.tin{flex:none;margin-top:.5em;padding:.35em 1ch;border:1px solid #6e7681;border-radius:6px;white-space:nowrap;overflow:hidden}
.tin>b{font-weight:400;color:#8b949e;margin-right:1ch}
.cur{display:inline-block;width:.6em;height:1.15em;vertical-align:-.22em;background:#e6edf3}
.hint{flex:none;padding:.3em 2ch 0;color:#6e7681;font-size:.9em}
.shell{flex:1;min-height:0;padding:12px 18px;white-space:pre-wrap;word-break:break-all}
.pp{color:#58a6ff;font-weight:700}.pb{color:#bc8cff}.pg{color:#3fb950;font-weight:700}
.dim{position:absolute;inset:0;background:#000;opacity:0;z-index:6}
.away{position:absolute;left:756px;top:${PORTRAIT ? 878 : 846}px;transform:translate(-50%,-50%);padding:12px 26px;border-radius:999px;background:rgba(255,255,255,.12);
  color:#e6edf3;font-size:24px;font-weight:600;opacity:0;z-index:7;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.bwin{background:#0d1117}
.tabs{height:41px;display:flex;align-items:flex-end;gap:2px;padding:0 10px 0 86px;background:#0b0e13;position:relative;font:13px -apple-system,sans-serif}
.tabs .tl{position:absolute;left:16px;top:14px;display:flex;gap:8px}.tabs .tl i{width:12px;height:12px;border-radius:50%}
.tabs .tl i:nth-child(1){background:#ff5f57}.tabs .tl i:nth-child(2){background:#febc2e}.tabs .tl i:nth-child(3){background:#28c840}
.tab{display:flex;align-items:center;gap:7px;height:32px;padding:0 14px;border-radius:9px 9px 0 0;color:#8b949e;max-width:260px;white-space:nowrap;overflow:hidden}
.tab.on{background:#161b22;color:#e6edf3}.tab svg{width:14px;height:14px;fill:currentColor;flex:none}
.tabs .plus{color:#8b949e;font-size:18px;padding:0 10px 6px}
.bwin img{display:block;width:${BW[0]}px;height:${BW[1]}px}.bwin .rg{position:absolute;left:0;top:41px;width:${BW[0]}px;height:${BW[1]}px}
.layer{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;opacity:0;z-index:4}
.tiles{display:flex;gap:${PORTRAIT ? 16 : 22}px;margin-top:150px}
.tiles .t{width:${PORTRAIT ? 84 : 120}px;height:${PORTRAIT ? 84 : 120}px;padding:${PORTRAIT ? 17 : 24}px;border-radius:32px;background:${P.surface};box-shadow:inset 0 0 0 1px ${P.border}}
.tiles img{display:block;width:100%;height:100%;object-fit:contain}.tiles img.mono{filter:${P.mono}}
.pcs{display:flex;gap:26px;margin-top:64px;flex-wrap:wrap;justify-content:center;max-width:${W - 200}px}
.pc2{display:flex;align-items:center;gap:14px;padding:16px 26px;border-radius:18px;background:${P.surface};box-shadow:inset 0 0 0 1px ${P.border};color:${P.text};font-size:26px;font-weight:600}
.pc2 svg{width:34px;height:34px;color:${P.muted};fill:currentColor}.pc2 i{width:11px;height:11px;border-radius:50%;background:#3fb950;margin-left:4px}
.end .icon{width:210px;height:210px;border-radius:48px;box-shadow:0 0 0 1px ${P.border},0 24px 60px ${P.shadow}}
.end h2{margin-top:30px;font-size:96px;font-weight:800;letter-spacing:-.02em}
.end p{margin-top:16px;font-size:36px;font-weight:600;color:${P.accent}}
.plats{display:flex;gap:18px;margin-top:48px;flex-wrap:wrap;justify-content:center;max-width:${W - 200}px}
.plat{display:flex;align-items:center;gap:10px;padding:12px 22px;border-radius:14px;background:${P.bg};box-shadow:inset 0 0 0 1px ${P.border};font-size:24px;font-weight:600;color:${P.muted}}
.plat svg{width:28px;height:28px;color:${P.text};fill:currentColor}
</style></head><body>
<svg width="0" height="0" style="position:absolute">${SYMBOLS}</svg>
${CAP.map(([a, b], i) => `<div class="cap${i === 7 || PORTRAIT ? ' top' : ''}" id="c${i}"><div>${a}</div><div><em>${b}</em></div></div>`).join('')}
<div id="stage">
${devHtml('mac', `<div class="mscr"></div>
  <div class="menubar"><svg viewBox="0 0 24 24"><use href="#p-apple"/></svg><b id="mapp">Terminal</b><span>File</span><span>Edit</span><span>View</span><span>Window</span><span>Help</span>
    <span class="r"><span>${lang === 'zh' ? '12月3日 周三 9:41' : 'Wed Dec 3  9:41 AM'}</span></span></div>
  <div class="win bwin" id="bwin" style="left:${WIN.baton[0]}px;top:${WIN.baton[1]}px;width:${BW[0]}px;height:${BW[1] + 41}px;opacity:0;z-index:3"><div class="tabs"><div class="tl"><i></i><i></i><i></i></div>
    <div class="tab on"><svg viewBox="0 0 720 720"><use href="#logo"/></svg>Fix the flaky checkout test</div><div class="tab"><svg viewBox="0 0 720 720"><use href="#logo"/></svg>${L.tab2}</div><span class="plus">+</span></div>
    <img id="macapp"></div>
  <div class="win term" id="twin" style="left:356px;top:206px;width:800px;height:600px"><div class="bar"><i></i><i></i><i></i><span id="ttitle">storefront — claude</span></div>
    <div class="tb" id="tbody"><div class="tlog" id="tlog"></div><div class="tsp" id="tsp">✻ Thinking… <span>(esc to interrupt)</span></div>
    <div class="tin"><b>&gt;</b><span id="ttype"></span><span class="cur"></span></div><div class="hint">? for shortcuts</div></div>
    <div class="shell" id="tshell" style="display:none"></div></div>
  <div class="dim" id="mdim"></div><div class="away" id="maway">${L.away}</div>`)}
${devHtml('phone', `<img class="app" id="phoneapp"><div id="phonetop"><img id="phonetopimg"></div>${KBD}${status(402, 'ph')}<div class="home-ind"></div>
  <div class="lock" id="lock"><div class="date">${L.date}</div><div class="big">9:41</div>
    <div class="note" id="note"><img src="${ICON}"><div class="h">storefront<span>${L.now}</span></div><div><b>Fix the flaky checkout test</b></div>
    <div class="b">✅ Done · ${L.done1}</div></div></div>${rings('phone')}<div class="ring" id="note-r"></div>`)}
${devHtml('ipad', `<img class="app" id="ipadapp">${status(1210, 'ip').replace('<span class="tm">9:41</span>', `<span class="tm">9:41&nbsp;&nbsp;${lang === 'zh' ? '12月3日周三' : 'Wed Dec 3'}</span>`)}${rings('ipad')}`)}
${devHtml('duoInL', `<img class="app" id="duoInLapp">`)}
${devHtml('duoIn', `<img class="app" id="duoInapp"><svg class="clk" style="position:absolute;left:0;top:0" width="951" height="669"><text x="903" y="45.3" text-anchor="middle" font-size="15.6" font-weight="600" fill="#fff" font-family="-apple-system,SF Pro Text,sans-serif">9:41</text></svg>${rings('duoIn')}`)}
${devHtml('duoOut', `<img class="app" id="duoOutapp"><svg class="clk" style="position:absolute;left:0;top:0" width="466" height="678"><text x="418" y="98" text-anchor="middle" font-size="15.6" font-weight="600" fill="#fff" font-family="-apple-system,SF Pro Text,sans-serif">9:41</text></svg>`)}
</div>
<div class="win bwin" id="fwin" style="position:absolute;left:0;top:0;width:${BW[0]}px;height:${BW[1] + 41}px;opacity:0;z-index:3;transform-origin:0 0;box-shadow:0 30px 80px ${P.shadow},0 0 0 1px rgba(127,127,127,.25)"><div class="tabs"><div class="tl"><i></i><i></i><i></i></div>
  <div class="tab on"><svg viewBox="0 0 720 720"><use href="#logo"/></svg>Fix the flaky checkout test</div><div class="tab"><svg viewBox="0 0 720 720"><use href="#logo"/></svg>${L.tab2}</div><span class="plus">+</span></div>
  <img id="fwinapp"><div class="rg">${rings('mac')}</div></div>
<div class="layer" id="agents"><div class="tiles">${RUNTIMES.map(([f, m]) => `<span class="t"><img class="${m ? 'mono' : ''}" src="${A(f)}"></span>`).join('')}</div>
  <div class="pcs">${[['p-mac', L.computers[0]], ['p-linux', L.computers[1]], ['p-win', L.computers[2]]].map(([s, n]) => `<div class="pc2"><svg viewBox="0 0 24 24"><use href="#${s}"/></svg>${n}<i></i></div>`).join('')}</div></div>
<div class="layer end" id="end"><img class="icon" src="${ICON}"><h2>Baton</h2><p${lang === 'en' ? ' lang="en"' : ''}>${L.tag}</p>
  <div class="plats">${[['p-apple', 'iOS'], ['p-android', 'Android'], ['p-mac', 'Mac'], ['p-win', 'Windows'], ['p-linux', 'Linux']].map(([s, n]) => `<div class="plat"><svg viewBox="0 0 24 24"><use href="#${s}"/></svg>${n}</div>`).join('')}</div></div>
<script>
const WIN = ${JSON.stringify(WIN)}, DEV = ${JSON.stringify(DEV)}, TRACKS = ${JSON.stringify(TRACKS)}, START = ${JSON.stringify(START)}, META = ${JSON.stringify(Object.fromEntries(Object.entries(meta).map(([k, m]) => [k, { taps: m.taps, frames: m.frames, vh: m.vh, keys: m.keys, rowB: m.rowB, marks: m.marks }])))};
const PT = ${PORTRAIT}, UNFOLD = ${JSON.stringify(UNFOLD)}, DIRS = ${JSON.stringify(DIRS)}, SEG = ${JSON.stringify(SEG)}, OPEN = ${JSON.stringify(OPEN)}, RELAY = ${JSON.stringify(RELAY)}, PROMPT = ${JSON.stringify(PROMPT)};
const TYPED1 = 'Yes, commit and push it.', RESUME = 'claude --resume ${SID}', DESK = ${JSON.stringify(L.desk)};
const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => { x = clamp(x); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const lerp = (a, b, k) => a + (b - a) * k;
function track(k, t) {
  const tr = TRACKS[k]; if (t <= tr[0].t) return tr[0]; if (t >= tr[tr.length - 1].t) return tr[tr.length - 1];
  for (let i = 0; i < tr.length - 1; i++) if (t <= tr[i + 1].t) { const a = tr[i], b = tr[i + 1], e = ease((t - a.t) / (b.t - a.t));
    return { f: [lerp(a.f[0], b.f[0], e), lerp(a.f[1], b.f[1], e)], s: lerp(a.s, b.s, e), x: lerp(a.x, b.x, e), y: lerp(a.y, b.y, e), o: lerp(a.o, b.o, e) }; }
}
const imgs = {};
async function setImg(id, src) { const el = document.getElementById(id); if (el.getAttribute('src') !== src) { el.src = src; imgs[id] = el.decode().catch(() => {}); await imgs[id]; } }
function frameOf(k, t) { const n = Math.max(0, Math.min(META[k].frames - 1, Math.round((t - (START[k] || 0)) * 30))); return DIRS[k] + '/f' + String(n).padStart(4, '0') + '.png'; }
function ringsAt(k, t) { (META[k].taps || []).forEach((tp, i) => { const r = document.getElementById(k + '-r' + i); if (!r) return;
  const mk = META[k].marks || {}, send = tp.frame === mk.send || tp.frame === mk.send2, closes = tp.frame === mk.takeover || tp.frame === mk.yes || k === 'mac';
  const lead = send ? 13 : 9, dur = closes ? lead : lead + 7, q = ((t - START[k]) * 30 - tp.frame + lead) / dur, pan = k === 'phone' && META.phone.vh ? kbPan(META.phone.vh[phoneN(t)], phoneN(t)) : 0; r.style.left = tp.x + 'px'; r.style.top = (tp.y + pan) + 'px';
  r.style.opacity = q < 0 || q > 1 ? 0 : (q < .25 ? q / .25 : 1 - (q - .25) / .75) * .9; r.style.transform = 'scale(' + (send ? .9 + .8 * clamp(q) : .7 + .5 * clamp(q)) + ')'; }); }
const kbPan = (top, n) => { const rb = META.phone.rowB && META.phone.rowB[n]; return !rb || top >= 873 ? 0 : Math.min(0, top - 6 - rb); };
const phoneN = (t) => Math.max(0, Math.min(META.phone.frames - 1, Math.round((t - START.phone) * 30)));
function typed(s, t0, t1, t) { return s.slice(0, Math.round(s.length * clamp((t - t0) / (t1 - t0)))); }
window.render = async (t) => {
  // 4:5 phone close-up: a longer top fade, so no half line of chat ends on a hard edge.
  // iPad, the open Duo and the relay MacBook screen: narrower side fades, so they can be as wide as the frame.
  if (PT) { const k = Math.min(ease((t - 7.3) / .6), 1 - ease((t - 12.75) / .5)), a = 23 - 2 * k, b = 27 + 5 * k;
    // relay close-up: the frame ends exactly at the lid's bottom edge, so the base never shows half faded
    const l0 = 1.5, l1 = 3, z = 92;
    document.getElementById('stage').style.webkitMaskImage = 'linear-gradient(90deg,transparent ' + l0 + '%,#000 ' + l1 + '%,#000 ' + (100 - l1) + '%,transparent ' + (100 - l0) + '%),linear-gradient(180deg,transparent ' + a + '%,#000 ' + b + '%,#000 89.5%,transparent ' + z + '%)'; }
  SEG.forEach(([s, e], i) => { const el = document.getElementById('c' + i); const inn = i === 0 ? clamp(t / .4) : ease((t - (s - .1)) / .35), out = clamp((e + .05 - t) / .25);
    el.style.opacity = Math.min(inn, out); el.style.transform = 'translateY(' + (1 - inn) * 16 + 'px)'; });
  const waits = [];
  for (const k of Object.keys(TRACKS)) { const d = DEV[k], v = track(k, t), el = document.getElementById(k);
    el.style.opacity = v.o; el.style.visibility = v.o > 0.001 ? 'visible' : 'hidden';
    el.style.transform = 'translate(' + (v.x - v.f[0] * v.s) + 'px,' + (v.y - v.f[1] * v.s) + 'px) scale(' + v.s + ')';
    if (v.o > 0.001 && k !== 'mac') { waits.push(setImg(k + 'app', frameOf(k, t))); if (k === 'phone') waits.push(setImg('phonetopimg', frameOf(k, t))); } if (META[k]) ringsAt(k, t); }
  if (t >= 23.0) { waits.push(setImg('macapp', frameOf('mac', t))); waits.push(setImg('fwinapp', frameOf('mac', t))); }
  // Back at the desk: the Baton window is drawn on its own at the screen window's place, then the MacBook around it fades.
  { const v = track('mac', t), d = DEV.mac, k = v.s * d.hole[2] / d.pt[0], fw = document.getElementById('fwin'), on = t >= 23.0 && t < 39.25;
    fw.style.opacity = on ? v.o : 0; fw.style.visibility = on && v.o > .001 ? 'visible' : 'hidden';
    fw.style.transform = 'translate(' + (v.x - v.f[0] * v.s + (d.hole[0] + WIN.baton[0] * k / v.s) * v.s) + 'px,' + (v.y - v.f[1] * v.s + (d.hole[1] + WIN.baton[1] * k / v.s) * v.s) + 'px) scale(' + k + ')';
    if (t >= 23.0) { const g = 1 - ease((t - 25.2) / .6), el = document.getElementById('mac'); el.style.opacity = v.o * g; el.style.visibility = v.o * g > .001 ? 'visible' : 'hidden'; } }
  { const D = DEV.duoIn, O = DEV.duoOut, hx = D.body[0] + D.body[2] / 2, cy = D.body[1] + D.body[3] / 2, a = (t - UNFOLD[0]) / (UNFOLD[1] - UNFOLD[0]);
    const inn = document.getElementById('duoIn'), L = document.getElementById('duoInL'), out = document.getElementById('duoOut');
    const hinge = (x, y, deg) => ' translate(' + x + 'px,' + y + 'px) perspective(9000px) rotateY(' + deg + 'deg) translate(' + -x + 'px,' + -y + 'px)';
    const open = a > -0.1 && a < 1, p1 = ease(clamp(a / .45)), p2 = ease(clamp((a - .45) / .55));
    inn.style.clipPath = open ? 'inset(' + D.body[1] + 'px 0 ' + (D.h - D.body[1] - D.body[3]) + 'px ' + hx + 'px)' : 'none';
    if (open && a < .45) { out.style.transform += hinge(O.body[0], O.body[1] + O.body[3] / 2, -90 * p1); out.style.filter = 'brightness(' + (1 - .55 * p1) + ')'; } else out.style.filter = '';
    L.style.opacity = open && a >= .45 ? 1 : 0; L.style.visibility = open && a >= .45 ? 'visible' : 'hidden';
    if (open && a >= .45) { L.style.transform = inn.style.transform + hinge(hx, cy, 90 * (1 - p2)); L.style.clipPath = 'inset(' + D.body[1] + 'px ' + (D.w - hx) + 'px ' + (D.h - D.body[1] - D.body[3]) + 'px 0)';
      L.style.filter = 'brightness(' + (.45 + .55 * p2) + ')'; waits.push(setImg('duoInLapp', frameOf('duoIn', t))); } }
  // Phone keyboard: where the recorded viewport ended that frame; the key just typed lights up.
  { const n = Math.max(0, Math.min(META.phone.frames - 1, Math.round((t - START.phone) * 30))), kb = document.getElementById('kbd');
    const top = META.phone.vh ? META.phone.vh[n] : 874; kb.style.top = top + 'px'; document.getElementById('phoneapp').style.transform = 'translateY(' + kbPan(top, n) + 'px)'; kb.style.display = t >= START.phone && top < 873 ? 'block' : 'none';
    const ch = (META.phone.keys && META.phone.keys[n]) || ''; kb.querySelectorAll('.k').forEach((el) => el.classList.toggle('on', !!ch && el.dataset.k === ch.toUpperCase()));
    const cand = document.getElementById('cand'); if (cand && ch && /[\u4e00-\u9fff]/.test(ch)) cand.textContent = ch; }
  // Phone: lock screen and the push, then the App.
  const note = document.getElementById('note'), lock = document.getElementById('lock'), nin = ease((t - 6.0) / .45);
  note.style.transform = 'translateY(' + (1 - nin) * -60 + 'px) scale(' + (1 + .06 * ease((t - 7.2) / .4)) + ')'; note.style.opacity = nin;
  lock.style.opacity = 1 - ease((t - 7.25) / .35);
  const nr = document.getElementById('note-r'), q = (t - 6.95) / .55; nr.style.left = '201px'; nr.style.top = '612px';
  nr.style.opacity = q < 0 || q > 1 ? 0 : (q < .25 ? q / .25 : 1 - (q - .25) / .75) * .9; nr.style.transform = 'scale(' + (.7 + .5 * clamp(q)) + ')';
  // MacBook screen: the opening (terminal centred, then the user leaves), then the Baton window of the agent beat.
  const twin = document.getElementById('twin'), tlog = document.getElementById('tlog'), tbody = document.getElementById('tbody');
  const desk = t >= 23.0;
  document.getElementById('mdim').style.opacity = desk ? 0 : ease((t - 4.2) / .6) * .62;
  document.getElementById('maway').style.opacity = desk ? 0 : ease((t - 4.4) / .4);
  twin.style.display = desk ? 'none' : 'flex';
  { const [l, tp, w, h] = WIN.open; twin.style.left = l + 'px'; twin.style.top = tp + 'px'; twin.style.width = w + 'px'; twin.style.height = h + 'px'; if (PT) twin.style.fontSize = '21px'; }
  const lines = OPEN.filter(([a]) => t >= a).map(([, h]) => h).join('');
  if (tlog.__h !== lines) { tlog.innerHTML = lines; tlog.__h = lines; }
  { const top = tlog.getBoundingClientRect().top; for (const el of tlog.children) el.style.visibility = el.getBoundingClientRect().top < top - 0.5 ? 'hidden' : ''; }
  document.getElementById('ttype').textContent = '';
  document.getElementById('tsp').style.visibility = t < 3.95 ? 'visible' : 'hidden';
  document.getElementById('bwin').style.opacity = desk ? 1 : 0;
  document.getElementById('mapp').textContent = desk ? 'Baton' : 'Terminal';
  // The agents, then the end card.
  const ag = document.getElementById('agents'), en = document.getElementById('end');
  ag.style.opacity = Math.min(ease((t - 39.2) / .45), 1 - ease((t - 42.3) / .35));
  ag.querySelectorAll('.t').forEach((el, i) => { const k = ease((t - 39.3 - i * .06) / .35); el.style.opacity = k; el.style.transform = 'translateY(' + (1 - k) * 24 + 'px)'; });
  ag.querySelectorAll('.pc2').forEach((el, i) => { const k = ease((t - 40.15 - i * .12) / .4); el.style.opacity = k; el.style.transform = 'translateY(' + (1 - k) * 20 + 'px)'; });
  en.style.opacity = ease((t - 42.55) / .35);
  [...en.children].forEach((el, i) => { const k = ease((t - 42.6 - i * .1) / .4); el.style.opacity = k; el.style.transform = 'translateY(' + (1 - k) * 22 + 'px)' + (i === 0 ? ' scale(' + (.9 + .1 * k) + ')' : ''); });
  await Promise.all(waits);
  return ['duoOut', 'duoIn'].map((k) => { const d = DEV[k], v = track(k, t), [px, py] = k === 'duoOut' ? [418, 130] : [903, 72.7];
    const ox = v.x - v.f[0] * v.s, oy = v.y - v.f[1] * v.s;
    const a = (t - UNFOLD[0]) / (UNFOLD[1] - UNFOLD[0]), g = k === 'duoOut' ? (a > 0 ? 0 : 1) : clamp((a - .3) / .3);
    return { x: ox + (d.hole[0] + px * 3 - 80) * v.s, y: oy + (d.hole[1] + py * 3 - 60) * v.s, s: v.s, o: v.o * g }; });
};
</script></body></html>`;

(async () => {
  const tmp = path.join(root, `film-${lang}-${THEME}-${PORTRAIT ? 'p' : 'w'}.html`);
  fs.writeFileSync(tmp, html);
  const browser = await pw.chromium.launch({ args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: Number(process.env.DSF || 1) });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto('file://' + path.resolve(tmp));
  await page.evaluate(() => document.fonts.ready);
  // Black under each screen, exactly the bezel's screen opening (its see-through pixels connected to the screen's centre):
  // no page colour at the screen's corners, nothing past the bezel's rounded outline.
  await page.evaluate(async () => { for (const c of document.querySelectorAll('canvas.ul')) {
    const bz = c.parentElement.querySelector('img.bz'); await bz.decode(); const w = c.width, h = c.height;
    const t = new OffscreenCanvas(w, h).getContext('2d'); t.drawImage(bz, 0, 0); const a = t.getImageData(0, 0, w, h).data;
    const out = new ImageData(w, h), o = out.data, seen = new Uint8Array(w * h), st = new Int32Array(w * h); let n = 0;
    st[n++] = Math.round(+c.dataset.y) * w + Math.round(+c.dataset.x); seen[st[0]] = 1;
    while (n) { const i = st[--n]; o[i * 4 + 3] = 255; const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !seen[j]) { seen[j] = 1; if (a[j * 4 + 3] < 250) st[n++] = j; else o[j * 4 + 3] = 255; } }
    c.getContext('2d').putImageData(out, 0, 0); } });
  await page.evaluate(() => document.querySelectorAll('.cap').forEach((c) => { c.style.opacity = 1;
    const w = Math.max(...[...c.children].map((d) => { const r = document.createRange(); r.selectNodeContents(d); return r.getBoundingClientRect().width; }));
    const max = c.classList.contains('top') ? document.body.clientWidth - 220 : 440; if (w > max) c.style.fontSize = 76 * max / w + 'px'; c.style.opacity = 0; }));
  if (lang === 'en') await page.evaluate(() => { const p = document.querySelector('.end p'), row = document.querySelector('.end .plats');
    if (p.scrollWidth > row.offsetWidth) p.style.fontSize = parseFloat(getComputedStyle(p).fontSize) * row.offsetWidth / p.scrollWidth + 'px'; });
  const ff = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', process.env.CRF || '12',
    '-r', String(FPS), '-frames:v', String(TOTAL), '-an', outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
  const GF = [];
  const STILL = (process.env.STILLS || '').split(',').filter(Boolean).map(Number);
  const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
  for (let f = 0; f < TOTAL; f++) {
    if (only && !only.includes(f)) continue;
    GF.push(await page.evaluate((t) => window.render(t), f / FPS));
    const buf = await page.screenshot();
    if (STILL.includes(f) || only) fs.writeFileSync(outFile.replace(/\.mp4$/, `-f${String(f).padStart(4, '0')}.png`), buf);
    if (!only && !ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  await new Promise((r) => ff.on('close', r));
  await browser.close();
  // Where the Duo status glyphs go (pasted afterwards from an untracked simulator crop): canvas box per display.
  const glyph = (k, px, py, on) => { const d = DEV[k], v = TRACKS[k][1], s = v.s; const ox = v.x - v.f[0] * s, oy = v.y - v.f[1] * s;
    return { x: ox + (d.hole[0] + px * 3 - 80) * s, y: oy + (d.hole[1] + py * 3 - 60) * s, scale: s, fadeIn: [TRACKS[k][0].t, TRACKS[k][1].t], fadeOut: TRACKS[k].slice(-2).map((x) => x.t), on }; };
  fs.writeFileSync(outFile.replace(/\.mp4$/, '-film.json'), JSON.stringify({ duration: DUR, fps: FPS, segments: SEG, captions: CAP,
    glyphs: [glyph('duoOut', 418, 130), glyph('duoIn', 903, 72.7)], glyphFrames: GF.map((g) => g.map((b) => (b.o > 0.001 ? [+b.x.toFixed(1), +b.y.toFixed(1), +b.s.toFixed(4), +b.o.toFixed(3)] : null))) }));
})();
