# Vendored DWG reader

`dist/libredwg-web.js` and `wasm/libredwg-web.{js,wasm}` are copied unmodified from
**@mlightcad/libredwg-web 0.10.2** (https://github.com/mlightcad/libredwg-web), which
packages **GNU LibreDWG** (https://www.gnu.org/software/libredwg/) compiled to
WebAssembly with Emscripten.

- Licence: GPL-3.0 (see the repository LICENSE). LibreDWG is GPL-3.0; distributing this
  build with the app makes the combined work GPL-3.0.
- Version: 0.10.2, published 2026-12-28.
- Built with `--disable-json` and write support enabled, which is why
  `dwg_write_dxf` (used here as the DWG → DXF translator) is available.
- Nothing is loaded from a CDN at runtime: the `.wasm` is served from this directory
  and cached by the service worker for offline use.

Do not edit these files. To update, install the npm package and copy the same three
files (`dist/libredwg-web.js`, `wasm/libredwg-web.js`, `wasm/libredwg-web.wasm`).
