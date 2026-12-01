# App Store screenshot lab (debug branch only — never merge)

The real App (web/) runs on mock data: `web/js/v2/direct-transport.js` is replaced by a mock that answers
every Bridge request from `web/public/_shots/data-<lang>.json`; `project_files` / `git_status` go to
`live.mjs` (port = Vite port + 1), which runs the real Bridge handlers on the fake HOME `h-mac`.

- `content.json` / `content-zh.json`: devices, projects, sessions, conversations (Claude JSONL is generated).
- `gen.mjs` (Node ≥ 22.15): fake HOME → real Bridge index/history/tool-details answers → `fx-<device>-<lang>.json`.
- `build.mjs <lang>`: merges fixtures, applies the statuses shown → `web/public/_shots/data-<lang>.json`.
- `make-repo.sh <dir>`: the storefront git repo the Git/Files screens read.
- `scenes.cjs`: what each screen does (route, pushes such as `permission_request`, terminal stream mock).
- `shoot.cjs <scene> <phone|ipad>`: raw App capture → `out/<lang>/<scene>-<form>.png` (env PORT, SHOT_LANG, BROWSER).
- `compose.cjs <lang> <form>`: App Store frame (headline from `copy.json`, device frame) → `final/<lang>-<form>/`.
- `run.sh <out>`: everything; `.github/workflows/store-shots.yml` runs it on macos-26 with WebKit
  (SF fonts, Apple emoji) for pushes to `debug/store-shots` and `debug/store-shots-*`.
