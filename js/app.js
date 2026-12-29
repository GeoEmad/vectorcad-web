// VectorCAD web — UI wiring.
// Engine modules are ports of the iOS CADCore; this file is the phone-facing app.

import { Camera } from './camera.js';
import { BBox } from './geometry.js';
import { loadFromBytes, saveToString } from './dxf.js';
import { buildScene, coreExtents } from './scene.js';
import { renderScene, drawOverlay } from './render.js';
import { countBlocks, countOccurrences, blockNames, toCSV, totalCount } from './blocks.js';
import { measureDistance, measureContinuous } from './measure.js';
import { unitsSuffix, unitToMm, EntityType, Document, entityBounds } from './entities.js';
import { buildPlotSVG, PAPER_SIZES } from './svgplot.js';
import { dwgToDxf, dwgSignature, dwgVersionLabel, describeDwgError } from './dwg.js';
import { aciToHex } from './aci.js';
import { t, setLang, getLang, applyStatic } from './i18n.js';

const $ = (id) => document.getElementById(id);
const canvas = $('cad');
const ctx = canvas.getContext('2d');
const stage = $('stage');
const hud = $('hud');
const hudFile = $('hudFile');
const hudUnits = $('hudUnits');
const hudEnts = $('hudEnts');
const readout = $('readout');
const emptyEl = $('empty');
const sheet = $('sheet');
const sheetTitle = $('sheetTitle');
const sheetBody = $('sheetBody');
const toastEl = $('toast');
const fileInput = $('fileInput');
const printRoot = $('print-root');
const pageStyle = $('page-style');
const overlay = $('overlay');
const spinner = $('spinner');
const overlayText = $('overlayText');
const overlayDetail = $('overlayDetail');
const overlayClose = $('overlayClose');

const state = {
  doc: null,
  scene: null,
  coreBox: null,
  cam: new Camera(),
  dpr: 1,
  w: 0,
  h: 0,
  mode: 'view', // view | measure | window
  measureKind: 'dist', // dist | path | area
  points: [],
  window: null,
  highlight: null,
  snap: true,
  cursor: null,
  countRows: [],
  pickName: null,
  countMarks: [],
  countOpts: { view: false, layer: false, stacked: false },
  countLayer: null,
  countScope: null,
  countWindow: null,
  sheet: null,
  cat: null,
  exportFormat: 'pdf',
  print: { paper: 'a4', orientation: 'auto', colorMode: 'mono', scale: 'fit' },
};

/* ------------------------------------------------------------------ utils */

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

let toastTimer = null;
function toast(msg, isError = false) {
  toastEl.textContent = msg;
  toastEl.className = `toast${isError ? ' error' : ''}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, isError ? 5200 : 2600);
}

function showBusy(text) {
  overlay.hidden = false;
  spinner.hidden = false;
  overlayClose.hidden = true;
  overlayDetail.hidden = true;
  overlayDetail.textContent = '';
  overlayText.textContent = text;
}

function showError(title, detail) {
  overlay.hidden = false;
  spinner.hidden = true;
  overlayText.textContent = title;
  overlayDetail.textContent = detail || '';
  overlayDetail.hidden = !detail;
  overlayClose.hidden = false;
}

function hideOverlay() {
  overlay.hidden = true;
}

const nextPaint = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));

const fmtNum = (v, maxFrac = 2) =>
  Number.isFinite(v)
    ? v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: maxFrac })
    : '—';

const NEXT_UNIT = {
  1: { f: 1 / 12, s: 'ft' },      // inches -> feet
  2: { f: 1 / 5280, s: 'mi' },    // feet -> miles
  4: { f: 1 / 1000, s: 'm' },     // mm -> m
  5: { f: 1 / 100, s: 'm' },      // cm -> m
  6: { f: 1 / 1000, s: 'km' },    // m -> km
};

function lengthText(v, units) {
  const suf = unitsSuffix(units);
  const primary = `${fmtNum(v, 2)} ${suf}`;
  const next = NEXT_UNIT[units];
  let secondary = null;
  if (next) {
    const alt = v * next.f;
    if (Math.abs(alt) >= 1) secondary = `${fmtNum(alt, 2)} ${next.s}`;
  }
  return { primary, secondary };
}

function areaText(v, units) {
  const suf = unitsSuffix(units);
  const primary = `${fmtNum(v, 2)} ${suf}²`;
  let secondary = null;
  if (units === 4) secondary = `${fmtNum(v / 1e6, 2)} m²`;
  else if (units === 5) secondary = `${fmtNum(v / 1e4, 2)} m²`;
  else if (units === 6) secondary = `${fmtNum(v / 1e6, 2)} km²`;
  else if (units === 1) secondary = `${fmtNum(v / 144, 2)} ft²`;
  if (secondary && Math.abs(v) < 1e-9) secondary = null;
  return { primary, secondary };
}

function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* -------------------------------------------------------------- rendering */

let rafPending = false;
function requestRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; draw(); });
}

// Box the view fits to: the drawing core, not the min/max of everything. Stray
// objects stay in the scene and stay reachable by panning; they just do not
// decide the fit (see coreExtents in scene.js).
function entityCoreBox() {
  const ext = state.doc.extents(false);
  const boxes = [];
  for (const e of state.doc.entities) {
    if (!state.doc.isLayerVisible(e.layer)) continue;
    const b = entityBounds(e);
    if (b && b.isValid()) boxes.push(b);
  }
  return coreExtents(boxes, ext);
}

function rebuildScene() {
  if (!state.doc) { state.scene = null; state.coreBox = null; return; }
  const pre = entityCoreBox();
  const sym = Math.max(pre.width || 1, pre.height || 1) / 60;
  state.scene = buildScene(state.doc, {
    theme: 'dark',
    blockSymbolWorld: sym,
    highlight: state.highlight,
  });
  state.occurrences = state.scene.occurrences || [];
  state.coreBox = coreExtents(state.scene.map((p) => p.bbox), pre);
}

function draw() {
  if (!state.w || !state.h) return;
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  ctx.fillStyle = '#0b0e13';
  ctx.fillRect(0, 0, state.w, state.h);
  if (!state.doc) return;
  if (!state.scene) rebuildScene();
  renderScene(ctx, state.scene, state.cam, {
    width: state.w,
    height: state.h,
    dpr: state.dpr,
    background: '#0b0e13',
    units: state.doc.units,
  });
  if (state.countMarks && state.countMarks.length) {
    ctx.save();
    ctx.strokeStyle = '#ffc531';
    ctx.lineWidth = 2;
    for (const m of state.countMarks) {
      const sp = state.cam.toScreen({ x: m.x, y: m.y });
      if (sp.x < -20 || sp.y < -20 || sp.x > state.w + 20 || sp.y > state.h + 20) continue;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 7, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  drawOverlay(ctx, state.cam, {
    points: state.mode === 'measure' || state.points.length ? state.points : [],
    window: state.window,
    cursor: state.cursor,
    closePath: state.measureKind === 'area',
  }, { dpr: state.dpr });
}

function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (w === state.w && h === state.h && dpr === state.dpr) return;
  state.w = w;
  state.h = h;
  state.dpr = dpr;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  if (state.doc && !state.fitted) { fitView(); state.fitted = true; }
  requestRender();
}

function fitView() {
  if (!state.doc) return;
  if (!state.scene) rebuildScene();
  const box = state.coreBox && state.coreBox.isValid() ? state.coreBox : state.doc.extents(true);
  state.cam.fit(box.isValid() ? box : new BBox(0, 0, 100, 100), state.w, state.h, 0.09);
  requestRender();
}

function updateHud() {
  if (!state.doc) { hud.hidden = true; return; }
  hud.hidden = false;
  hudFile.textContent = state.doc.name;
  hudUnits.textContent = unitsSuffix(state.doc.units);
  const kind = state.doc.sourceKind === 'dwg' ? 'DWG' : 'DXF';
  hudEnts.textContent = kind;
}

/* ------------------------------------------------------------ interaction */

const pointers = new Map();
let drag = null;
let pinch = null;
let lastTap = { t: 0, x: 0, y: 0 };
let winStart = null;

const localPoint = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};

function snapPoint(world) {
  if (!state.snap || !state.doc) return { p: world, snapped: false };
  const aperture = 14 / state.cam.scale;
  let best = null;
  let bestD = aperture;
  const consider = (p) => {
    if (!p) return;
    const d = Math.hypot(p.x - world.x, p.y - world.y);
    if (d < bestD) { bestD = d; best = p; }
  };
  for (const e of state.doc.entities) {
    if (!state.doc.isLayerVisible(e.layer)) continue;
    if (e.type === EntityType.Line) {
      consider(e.start); consider(e.end);
      consider({ x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2 });
    } else if (e.type === EntityType.Polyline) {
      for (let i = 0; i < e.vertices.length; i++) {
        consider(e.vertices[i]);
        if (i + 1 < e.vertices.length) {
          const a = e.vertices[i];
          const b = e.vertices[i + 1];
          consider({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        }
      }
    } else if (e.type === EntityType.Circle || e.type === EntityType.Arc) {
      consider(e.center);
      consider({ x: e.center.x + e.radius, y: e.center.y });
      consider({ x: e.center.x - e.radius, y: e.center.y });
      consider({ x: e.center.x, y: e.center.y + e.radius });
      consider({ x: e.center.x, y: e.center.y - e.radius });
    } else {
      consider(e.center);
    }
  }
  return best ? { p: best, snapped: true } : { p: world, snapped: false };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!state.doc) return;
  canvas.setPointerCapture(e.pointerId);
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
    drag = null;
    winStart = null;
  } else if (pointers.size === 1) {
    drag = { x: p.x, y: p.y, tx: state.cam.tx, ty: state.cam.ty, moved: false, t0: performance.now() };
    if (state.mode === 'window') {
      winStart = state.cam.toWorld(p);
      state.window = BBox.fromCorners(winStart, winStart);
    }
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.doc) return;
  const p = localPoint(e);
  if (!pointers.has(e.pointerId)) {
    state.cursor = state.cam.toWorld(p);
    if (state.mode === 'measure') requestRender();
    return;
  }
  pointers.set(e.pointerId, p);

  if (pointers.size >= 2 && pinch) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pinch.dist > 0) {
      state.cam.zoomAt(mid, dist / pinch.dist);
      state.cam.pan(mid.x - pinch.mid.x, mid.y - pinch.mid.y);
    }
    pinch = { dist, mid };
    requestRender();
    return;
  }

  if (!drag) return;
  const dx = p.x - drag.x;
  const dy = p.y - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) > 6) drag.moved = true;

  if (state.mode === 'window' && winStart) {
    const now = state.cam.toWorld(p);
    state.window = BBox.fromCorners(winStart, now);
    updateReadout();
    requestRender();
    return;
  }
  if (drag.moved) {
    state.cam.tx = drag.tx + dx;
    state.cam.ty = drag.ty + dy;
    requestRender();
  }
  state.cursor = state.cam.toWorld(p);
});

function endPointer(e) {
  const had = pointers.has(e.pointerId);
  pointers.delete(e.pointerId);
  if (e.pointerType !== 'mouse') state.cursor = null;
  if (pointers.size < 2) pinch = null;
  if (!had) return;

  if (pointers.size === 0) {
    if (state.mode === 'window' && winStart) {
      const w = state.window;
      winStart = null;
      const minPx = 12;
      const small = !w || (w.width * state.cam.scale < minPx && w.height * state.cam.scale < minPx);
      if (small) {
        state.window = null;
        toast(t('hintWindow'));
      } else {
        runCount('window');
      }
      requestRender();
      return;
    }
    if (drag && !drag.moved && performance.now() - drag.t0 < 600) {
      const now = performance.now();
      const isDouble = now - lastTap.t < 320 && Math.hypot(drag.x - lastTap.x, drag.y - lastTap.y) < 32;
      lastTap = { t: now, x: drag.x, y: drag.y };
      if (isDouble && state.mode === 'view') {
        state.cam.zoomAt({ x: drag.x, y: drag.y }, 1.8);
        requestRender();
      } else if (state.mode === 'measure') {
        const world = state.cam.toWorld({ x: drag.x, y: drag.y });
        const { p } = snapPoint(world);
        addMeasurePoint(p);
      } else if (state.mode === 'count-pick') {
        const hit = pickOccurrenceAt({ x: drag.x, y: drag.y });
        if (!hit) {
          toast(t('countNone'), true);
        } else {
          state.pickName = hit.name;
          state.countLayer = hit.layer;
          state.countOpts = { view: false, layer: false, stacked: false };
          state.mode = 'view';
          runPickCount();
          openSheet('count');
        }
      }
    }
    drag = null;
  }
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('wheel', (e) => {
  if (!state.doc) return;
  e.preventDefault();
  const p = localPoint(e);
  const factor = Math.exp(-e.deltaY * 0.0016);
  state.cam.zoomAt(p, factor);
  requestRender();
}, { passive: false });

/* --------------------------------------------------------------- readout */

function addMeasurePoint(world) {
  if (state.measureKind === 'dist') {
    if (state.points.length >= 2) state.points = [world];
    else state.points = [...state.points, world];
  } else {
    state.points = [...state.points, world];
  }
  updateReadout();
  requestRender();
}

function clearMeasurement() {
  state.points = [];
  updateReadout();
  requestRender();
}

function updateReadout() {
  if (!state.doc) { readout.hidden = true; return; }
  const units = state.doc.units;
  const pts = state.points;

  if (state.mode === 'window') {
    const w = state.window;
    let sub = '';
    if (w && w.isValid() && (w.width > 0 || w.height > 0)) {
      const ww = lengthText(w.width, units).primary;
      const hh = lengthText(w.height, units).primary;
      sub = `${t('windowSize')}: ${ww} × ${hh}`;
    }
    readout.innerHTML = `
      <div class="ro-head"><span class="ro-title">${t('countWindow')}</span><button class="ro-done" data-ro-action="done">${t('done')}</button></div>
      <div class="ro-main" style="font-size:15px">${t('hintWindow')}</div>
      ${sub ? `<div class="ro-sub">${sub}</div>` : ''}`;
    readout.hidden = false;
    return;
  }

  if (state.mode !== 'measure' && !pts.length) { readout.hidden = true; return; }

  const kind = state.measureKind;
  const head = (title) => `<div class="ro-head"><span class="ro-title">${title}</span>
    <button class="ro-done" data-ro-action="${state.mode === 'measure' ? 'done' : 'clear'}">${state.mode === 'measure' ? t('done') : t('clear')}</button></div>`;

  let html = '';

  if (kind === 'dist') {
    if (pts.length === 1) {
      html = head(t('modeDist')) + `<div class="ro-main" style="font-size:15px">${t('hintDist')}</div>`;
    } else if (pts.length >= 2) {
      const m = measureDistance(pts[0], pts[1], units);
      const L = lengthText(m.distance, units);
      html = head(t('modeDist')) +
        `<div class="ro-main">${L.primary}</div>` +
        (L.secondary ? `<div class="ro-sub">${L.secondary}</div>` : '') +
        `<div class="ro-rows">
           <div class="ro-row"><span>${t('angle')}</span><span>${fmtNum(m.angleDeg, 1)}°</span></div>
           <div class="ro-row"><span>Δx</span><span>${lengthText(Math.abs(m.dx), units).primary}</span></div>
           <div class="ro-row"><span>Δy</span><span>${lengthText(Math.abs(m.dy), units).primary}</span></div>
         </div>`;
    } else {
      html = head(t('modeDist')) + `<div class="ro-main" style="font-size:15px">${t('hintDist')}</div>`;
    }
  } else if (kind === 'path') {
    if (pts.length < 2) {
      html = head(t('modePath')) + `<div class="ro-main" style="font-size:15px">${t('hintPath')}</div>`;
    } else {
      const res = measureContinuous(pts, units);
      const T = lengthText(res.totalLength, units);
      const last = res.segments[res.segments.length - 1];
      html = head(t('modePath')) +
        `<div class="ro-main">${T.primary}</div>` +
        (T.secondary ? `<div class="ro-sub">${T.secondary}</div>` : '') +
        `<div class="ro-rows">
           <div class="ro-row"><span>${t('lastSeg')}</span><span>${lengthText(last.length, units).primary}</span></div>
           <div class="ro-row"><span>${t('angle')}</span><span>${fmtNum(last.angleDeg, 1)}°</span></div>
           <div class="ro-row"><span>${t('segments')}</span><span>${res.segments.length}</span></div>
         </div>`;
    }
  } else {
    if (pts.length < 3) {
      html = head(t('modeArea')) + `<div class="ro-main" style="font-size:15px">${t('hintArea')}</div>`;
    } else {
      const res = measureContinuous(pts, units);
      const A = areaText(res.closedArea, units);
      const P = lengthText(res.closedPerimeter, units);
      html = head(t('modeArea')) +
        `<div class="ro-main">${A.primary}</div>` +
        (A.secondary ? `<div class="ro-sub">${A.secondary}</div>` : '') +
        `<div class="ro-rows">
           <div class="ro-row"><span>${t('perimeter')}</span><span>${P.primary}</span></div>
           <div class="ro-row"><span>${t('pointsN')}</span><span>${pts.length}</span></div>
         </div>`;
    }
  }

  readout.innerHTML = html;
  readout.hidden = false;
}

readout.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ro-action]');
  if (!btn) return;
  const action = btn.dataset.roAction;
  if (action === 'done') {
    if (state.mode === 'window') { state.mode = 'view'; }
    else { state.mode = 'view'; }
    updateReadout();
  } else if (action === 'clear') {
    clearMeasurement();
  }
});

/* ----------------------------------------------------------- file loading */


async function openFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await openBytes(file.name, bytes);
  } catch (err) {
    toast(t('errParse'), true);
  }
}

/** One entry point for both formats: binary DWG goes through LibreDWG, text goes straight to the codec. */
async function openBytes(name, bytes) {
  const sig = dwgSignature(bytes);
  if (sig) { await openDwg(name, bytes, sig); return; }
  loadBytes(bytes, name);
}

/**
 * LibreDWG holds roughly 45x the file size in the WebAssembly heap while it works
 * (measured: 12.7 MB -> about 570 MB, plus the 94 MB DXF it writes). Refuse the
 * files that cannot fit before allocating, so the tab is not killed.
 */
function dwgMemoryBudgetBytes() {
  const dm = typeof navigator !== 'undefined' && navigator.deviceMemory ? navigator.deviceMemory : 0;
  if (dm && dm <= 2) return 8 * 1024 * 1024;
  if (dm && dm <= 4) return 16 * 1024 * 1024;
  return 24 * 1024 * 1024;
}

async function openDwg(name, bytes, sig) {
  const versionLabel = `${sig} · ${dwgVersionLabel(sig)}`;
  const mb = (bytes.length / (1024 * 1024)).toFixed(1);
  if (bytes.length > dwgMemoryBudgetBytes()) {
    showError(t('dwgFailed'), `${versionLabel} · ${mb} MB\n\n${t('errTooBig', { mb })}`);
    return;
  }
  showBusy(t('dwgReading', { v: versionLabel, mb }));
  await nextPaint();
  // A Web Worker on iOS gets its own, smaller heap than the tab. A heavy drawing
  // that the page itself can still read is safer on the main thread, where the
  // memory belongs to the tab; normal drawings stay off the UI thread.
  const heavy = bytes.length > 8 * 1024 * 1024;
  try {
    let doc;
    if (heavy) {
      doc = await loadInline(name, bytes, sig);
    } else {
      try {
        doc = await loadInWorker(name, bytes, sig, versionLabel);
      } catch (err) {
        if (!err || (err.code !== 'worker' && err.code !== 'out-of-memory')) throw err;
        showBusy(t('progressRetry'));
        await nextPaint();
        doc = await loadInline(name, bytes, sig);
      }
    }
    doc.sourceKind = 'dwg';
    doc.formatVersion = `${sig} (DWG ${dwgVersionLabel(sig)})`;
    setDoc(doc);
    hideOverlay();
    if (!doc.entities.length) toast(t('dwgEmpty'), true);
    else toast(t('opened', { name }));
  } catch (err) {
    hideOverlay();
    if (err && err.code === 'out-of-memory') {
      showError(t('dwgFailed'), `${versionLabel}\n\n${t('errOOM')}`);
      return;
    }
    const d = describeDwgError(err);
    const detail = d.detail || (err && (err.stack || err.message)) || '';
    console.error('DWG open failed', err);
    showError(t('dwgFailed'), [versionLabel, d.summary, detail].filter(Boolean).join('\n\n'));
  }
}

/**
 * Runs the reader in a Web Worker so the page stays alive (and the progress
 * line keeps updating) while a large drawing is converted and parsed. Falls back
 * to the main thread where module workers are unavailable.
 */
/**
 * A document that came back from the worker is plain data: postMessage drops the
 * class prototype, so methods like extents() are gone. Give it the prototype
 * back (Map fields survive structured clone) before anything calls them.
 */
function reviveDocument(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const doc = Object.setPrototypeOf(raw, Document.prototype);
  if (!(doc.layers instanceof Map)) doc.layers = new Map(Object.entries(doc.layers || {}));
  if (!(doc.blocks instanceof Map)) doc.blocks = new Map(Object.entries(doc.blocks || {}));
  if (!(doc.skippedTypes instanceof Map)) doc.skippedTypes = new Map(Object.entries(doc.skippedTypes || {}));
  if (!Array.isArray(doc.entities)) doc.entities = [];
  return doc;
}

function loadInWorker(name, bytes, sig, versionLabel) {
  if (typeof Worker === 'undefined') return loadInline(name, bytes, sig);

  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker('js/dwg-worker.js', { type: 'module' });
    } catch (err) {
      resolve(loadInline(name, bytes, sig));
      return;
    }

    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      fn(value);
    };

    worker.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.type === 'progress') {
        if (msg.stage === 'wasm') showBusy(t('progressWasm'));
        else if (msg.stage === 'read') showBusy(t('progressRead', { mb: (bytes.length / (1024 * 1024)).toFixed(1) }));
        else if (msg.stage === 'parse') showBusy(t('progressParse'));
        return;
      }
      if (msg.type === 'done') { finish(resolve, reviveDocument(msg.doc)); return; }
      if (msg.type === 'error') {
        const err = new Error(msg.message || 'reader failed');
        err.code = msg.code;
        err.detail = msg.detail || '';
        err.signature = sig;
        finish(reject, err);
      }
    };
    worker.onerror = (event) => {
      const err = new Error((event && event.message) || 'worker crashed');
      err.code = 'worker';
      err.signature = sig;
      finish(reject, err);
    };

    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    worker.postMessage({ type: 'open', name, bytes: new Uint8Array(buffer), signature: sig, versionLabel }, [buffer]);
  });
}

/** Main-thread fallback for browsers without module workers. */
async function loadInline(name, bytes, sig) {
  showBusy(t('progressRead'));
  await nextPaint();
  if (sig) {
    const { bytes: dxfBytes } = await dwgToDxf(bytes);
    const doc = loadBytes(dxfBytes, name, true);
    if (!doc) {
      const err = new Error('parse failed');
      err.code = 'parse';
      err.signature = sig;
      throw err;
    }
    return doc;
  }
  const doc = loadBytes(bytes, name, true);
  if (!doc) {
    const err = new Error('parse failed');
    err.code = 'parse';
    throw err;
  }
  return doc;
}

function loadBytes(bytes, name, quiet) {
  const doc = new Document();
  doc.name = name;
  const res = loadFromBytes(bytes, doc);
  if (!res.success) {
    if (!quiet) toast(t('errParse'), true);
    return null;
  }
  setDoc(res.doc);
  if (!quiet) {
    if (!res.doc.entities.length) toast(t('emptyDoc'), true);
    else toast(t('opened', { name }));
  }
  return res.doc;
}

function setDoc(doc) {
  if (!doc.sourceKind) doc.sourceKind = 'dxf';
  state.doc = doc;
  state.scene = null;
  state.points = [];
  state.window = null;
  state.highlight = null;
  state.countRows = [];
  state.countScope = null;
  state.countWindow = null;
  state.mode = 'view';
  state.fitted = false;
  emptyEl.hidden = true;
  closeSheet();
  readout.hidden = true;
  updateHud();
  resizeCanvas();
  fitView();
  state.fitted = true;
  requestRender();
}

async function loadSample() {
  try {
    const r = await fetch('samples/MEP_FloorPlan_Sample.dxf');
    if (!r.ok) throw new Error('missing');
    loadBytes(new Uint8Array(await r.arrayBuffer()), 'MEP_FloorPlan_Sample.dxf');
  } catch (err) {
    toast(t('errParse'), true);
  }
}

$('btnOpen').addEventListener('click', () => fileInput.click());
$('btnOpen2').addEventListener('click', () => fileInput.click());
$('btnSample').addEventListener('click', loadSample);
fileInput.addEventListener('change', () => {
  const f = fileInput.files && fileInput.files[0];
  if (f) openFile(f);
  fileInput.value = '';
});

stage.addEventListener('dragover', (e) => { e.preventDefault(); });
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (f) openFile(f);
});

/* ----------------------------------------------------------------- sheets */

const app = $('app');
const shelf = $('shelf');
const catbar = $('catbar');

function openSheet(kind) {
  state.sheet = kind;
  sheetTitle.textContent = t(`${kind}Title`);
  sheetBody.innerHTML = '';
  sheetBody.appendChild(BUILDERS[kind]());
  sheet.hidden = false;
  setShelfShown(false);
}

function closeSheet() {
  state.sheet = null;
  sheet.hidden = true;
  renderShelf();
}

function refreshSheet() {
  if (!state.sheet) return;
  const top = sheetBody.scrollTop;
  sheetBody.innerHTML = '';
  sheetBody.appendChild(BUILDERS[state.sheet]());
  sheetBody.scrollTop = top;
}

$('sheetClose').addEventListener('click', closeSheet);

/* -------------------------------------------------------------- categories */
// Two rows at the bottom: fixed categories, and a shelf above them that swaps
// with the category. The shelf floats over the drawing so the canvas keeps its
// height, and it scrolls sideways because the Arabic labels are long.

const SHELF_ICONS = {
  dist: '<path d="M4 12h16M4 12l3.2-3.2M4 12l3.2 3.2M20 12l-3.2-3.2M20 12l-3.2 3.2"/>',
  path: '<path d="M4 18l5-9 5 5 6-9"/><circle cx="4" cy="18" r="1.5"/><circle cx="20" cy="5" r="1.5"/>',
  area: '<path d="M4 5h16v14H4z" stroke-dasharray="3 2.6"/><path d="M4 5l16 14"/>',
  clear: '<path d="M6 6l12 12M18 6L6 18"/>',
  options: '<path d="M4 8h16M4 16h16"/><circle cx="9.5" cy="8" r="2.2"/><circle cx="14.5" cy="16" r="2.2"/>',
  list: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  eye: '<path d="M2.5 12S6 6.5 12 6.5 21.5 12 21.5 12 18 17.5 12 17.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
  pick: '<path d="M12 3v4M12 17v4"/><rect x="4" y="9" width="16" height="6" rx="3"/>',
  blocks: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.3"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.3"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.3"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.3"/>',
  pdf: '<path d="M7 3.5h6.5L18 8v12.5H7z"/><path d="M13.5 3.5V8H18"/><path d="M9.5 16.5v-4h1.4a1.3 1.3 0 0 1 0 2.6H9.5"/>',
  image: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4.5 17.5l4.8-4 3.6 2.8 2.9-2.2 3.7 3.4"/>',
};

function shelfButton(item) {
  const b = el('button', 'shelf-btn');
  b.type = 'button';
  if (item.pressed !== undefined) b.setAttribute('aria-pressed', String(!!item.pressed));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = SHELF_ICONS[item.icon] || '';
  b.appendChild(svg);
  b.appendChild(el('span', null, t(item.label)));
  b.addEventListener('click', item.action);
  return b;
}

function shelfItems(cat) {
  if (cat === 'measure') {
    const items = [['dist', 'modeDist'], ['path', 'modePathShort'], ['area', 'modeArea']].map(([kind, key]) => ({
      icon: kind,
      label: key,
      pressed: state.mode === 'measure' && state.measureKind === kind,
      action: () => startMeasure(kind),
    }));
    if (state.points.length) {
      items.push({ icon: 'clear', label: 'clear', action: () => { clearMeasurement(); renderShelf(); } });
    }
    items.push({ icon: 'options', label: 'options', action: () => openSheet('measure') });
    return items;
  }
  if (cat === 'layers') {
    return [
      { icon: 'list', label: 'allLayers', action: () => openSheet('layers') },
      { icon: 'eye', label: 'showAll', action: showAllLayers },
    ];
  }
  if (cat === 'count') {
    return [
      { icon: 'pick', label: 'countByTap', action: startCountPick },
      { icon: 'blocks', label: 'allBlocks', action: () => runCount('all') },
    ];
  }
  if (cat === 'export') {
    return [
      { icon: 'pdf', label: 'exportPdf', action: () => openExport('pdf') },
      { icon: 'image', label: 'exportImage', action: () => openExport('png') },
    ];
  }
  return [];
}

function setShelfShown(shown) {
  shelf.hidden = !shown;
  app.classList.toggle('shelf-open', shown);
}

function renderShelf() {
  if (!state.cat || state.sheet) { setShelfShown(false); syncCats(); return; }
  shelf.innerHTML = '';
  for (const item of shelfItems(state.cat)) shelf.appendChild(shelfButton(item));
  setShelfShown(true);
  syncCats();
}

function syncCats() {
  catbar.querySelectorAll('.cat-btn').forEach((b) => {
    b.setAttribute('aria-pressed', String(!state.sheet && b.dataset.cat === state.cat));
  });
}

catbar.addEventListener('click', (e) => {
  const btn = e.target.closest('.cat-btn');
  if (!btn) return;
  if (!state.doc) { toast(t('noDoc'), true); return; }
  const cat = btn.dataset.cat;
  state.cat = state.cat === cat && !state.sheet ? null : cat;
  if (state.sheet) { state.sheet = null; sheet.hidden = true; }
  renderShelf();
});

/* ---------------------------------------------------------------- measure */

const TYPE_LABEL = {
  blockref: 'blocksWord',
  line: 'linesWord',
  polyline: 'polylinesWord',
  circle: 'circlesWord',
  arc: 'arcsWord',
  text: 'textsWord',
  mtext: 'textsWord',
  point: 'pointsWord',
};

function startMeasure(kind) {
  state.measureKind = kind;
  state.points = [];
  state.mode = 'measure';
  closeSheet();
  updateReadout();
  requestRender();
  renderShelf();
}

function measureBody() {
  const frag = document.createDocumentFragment();

  const seg = el('div', 'seg');
  for (const [kind, key] of [['dist', 'modeDist'], ['path', 'modePath'], ['area', 'modeArea']]) {
    const b = el('button', null, t(key));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state.measureKind === kind));
    b.addEventListener('click', () => startMeasure(kind));
    seg.appendChild(b);
  }
  frag.appendChild(seg);

  const hintKey = state.measureKind === 'dist' ? 'hintDist' : state.measureKind === 'path' ? 'hintPath' : 'hintArea';
  frag.appendChild(el('p', 'note', t(hintKey)));

  if (state.points.length) {
    const clear = el('button', 'btn-block', t('clear'));
    clear.type = 'button';
    clear.addEventListener('click', () => { clearMeasurement(); refreshSheet(); });
    frag.appendChild(clear);
  }

  const details = el('details', 'adv');
  const summary = el('summary', null, t('advanced'));
  details.appendChild(summary);
  const body = el('div', 'adv-body');

  const snapRow = el('div', 'row');
  const snapMain = el('div', 'row-main');
  snapMain.appendChild(el('span', 'row-title', t('snap')));
  snapRow.appendChild(snapMain);
  const sw = el('button', 'switch');
  sw.type = 'button';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', String(state.snap));
  sw.addEventListener('click', () => {
    state.snap = !state.snap;
    sw.setAttribute('aria-checked', String(state.snap));
  });
  snapRow.appendChild(sw);
  body.appendChild(snapRow);
  body.appendChild(el('p', 'note', t('snap') + ': ' + (state.snap ? 'On' : 'Off')));

  details.appendChild(body);
  frag.appendChild(details);
  return frag;
}

/* ------------------------------------------------------------------ count */

/** The block reference nearest the finger, nested ones included. */
function pickOccurrenceAt(screen) {
  const occ = state.occurrences || [];
  if (!occ.length) return null;
  const world = state.cam.toWorld(screen);
  const px = 18 / (state.cam.scale || 1);
  let best = null;
  let bestD = Infinity;
  for (const o of occ) {
    const d = Math.hypot(o.x - world.x, o.y - world.y);
    const reach = Math.max(px, (o.size || 0) * 0.75);
    if (d <= reach && d < bestD) { bestD = d; best = o; }
  }
  return best;
}

function visibleBox() {
  const a = state.cam.toWorld({ x: 0, y: 0 });
  const b = state.cam.toWorld({ x: state.w, y: state.h });
  return new BBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
}

function startCountPick() {
  if (!state.doc) { toast(t('noDoc'), true); return; }
  closeSheet();
  state.mode = 'count-pick';
  state.pickName = null;
  state.countMarks = [];
  updateReadout();
  requestRender();
  toast(t('countTapBlock'));
  renderShelf();
}

function runPickCount() {
  if (!state.doc || !state.pickName) return;
  const hits = countOccurrences(state.occurrences, state.pickName, {
    view: state.countOpts.view ? visibleBox() : null,
    layer: state.countOpts.layer ? state.countLayer : null,
    ignoreStacked: state.countOpts.stacked,
  });
  state.countMarks = hits;
  state.countRows = [{
    blockName: state.pickName,
    description: '',
    quantity: hits.length,
    instanceIds: hits.map((h) => h.id),
  }];
  requestRender();
}

function runCount(scope) {
  if (!state.doc) { toast(t('noDoc'), true); return; }
  if (scope === 'window' && !state.window) return;
  state.countRows = countBlocks(state.doc, scope === 'window' ? state.window : null);
  state.countScope = scope;
  state.countWindow = scope === 'window' ? state.window : null;
  state.mode = 'view';
  state.highlight = null;
  rebuildScene();
  updateReadout();
  openSheet('count');
  requestRender();
}

function countBody() {
  const frag = document.createDocumentFragment();

  if (!state.pickName) {
    frag.appendChild(el('p', 'note', t('countTapBlock')));
    const names = blockNames(state.occurrences || []).slice(0, 60);
    if (!names.length) {
      frag.appendChild(el('p', 'note', t('countNone')));
      return frag;
    }
    const list = el('div', 'count-list');
    for (const row of names) {
      const b = el('button', 'count-row');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.pickName === row.name));
      const left = el('div');
      left.appendChild(el('div', 'cr-name', row.name));
      b.appendChild(left);
      b.appendChild(el('div', 'cr-qty', String(row.quantity)));
      b.addEventListener('click', () => {
        state.pickName = row.name;
        state.countLayer = null;
        state.countOpts = { view: false, layer: false, stacked: false };
        runPickCount();
        refreshSheet();
      });
      list.appendChild(b);
    }
    frag.appendChild(list);
    return frag;
  }

  const head = el('div', 'count-total');
  head.appendChild(el('span', null, state.pickName));
  head.appendChild(el('b', null, String((state.countMarks || []).length)));
  frag.appendChild(head);

  const seg = el('div', 'seg');
  const chips = [
    ['view', t('countView')],
    ['layer', t('countLayer')],
    ['stacked', t('countStacked')],
  ];
  for (const [key, label] of chips) {
    const b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(!!state.countOpts[key]));
    b.addEventListener('click', () => {
      state.countOpts = { ...state.countOpts, [key]: !state.countOpts[key] };
      if (key === 'layer' && state.countOpts.layer && !state.countLayer) state.countLayer = null;
      runPickCount();
      refreshSheet();
    });
    seg.appendChild(b);
  }
  frag.appendChild(seg);

  if (state.countOpts.layer) {
    frag.appendChild(el('p', 'note', `${t('countLayer')}: ${state.countLayer || '—'}`));
  }

  const pick = el('button', 'btn-block', t('countPickAnother'));
  pick.type = 'button';
  pick.addEventListener('click', startCountPick);
  frag.appendChild(pick);

  const csv = el('button', 'btn-block', t('exportCsv'));
  csv.type = 'button';
  csv.addEventListener('click', () => {
    const blob = new Blob([toCSV(state.countRows || [])], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(state.doc && state.doc.name) || 'count'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
  frag.appendChild(csv);

  return frag;
}

function exportCsv() {
  if (!state.doc || !state.countRows.length) return;
  const csv = '\uFEFF' + toCSV(state.countRows);
  const base = (state.doc.name || 'drawing').replace(/\.dxf$/i, '');
  const suffix = state.countScope === 'window' ? '_window' : '';
  const name = `${base}_blocks${suffix}.csv`;
  download(name, csv, 'text/csv;charset=utf-8');
  toast(t('exported', { name }));
}

/* ----------------------------------------------------------------- layers */

function layerTypeSummary(layerName) {
  const counts = new Map();
  for (const e of state.doc.entities) {
    if (e.layer !== layerName) continue;
    const key = TYPE_LABEL[e.type] || 'entities';
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const parts = [];
  for (const [key, n] of counts) parts.push(`${n} ${t(key)}`);
  return parts.join(' · ');
}

function showAllLayers() {
  if (!state.doc) return;
  for (const layer of state.doc.layers.values()) {
    layer.isOn = true;
    layer.isFrozen = false;
  }
  rebuildScene();
  requestRender();
  refreshSheet();
  renderShelf();
}

function layersBody() {
  const frag = document.createDocumentFragment();
  const rows = el('div', 'rows');

  for (const layer of state.doc.layers.values()) {
    const row = el('div', 'row');
    const visible = state.doc.isLayerVisible(layer.name);
    row.dataset.off = String(!visible);

    const dot = el('span', 'dot');
    dot.style.background = aciToHex(layer.colorAci, 'dark');
    row.appendChild(dot);

    const main = el('div', 'row-main');
    main.appendChild(el('span', 'row-title', layer.name));
    const sub = el('span', 'row-sub');
    const bits = [layerTypeSummary(layer.name)];
    if (layer.isFrozen) bits.push(t('layerFrozen'));
    if (layer.isLocked) bits.push(t('layerLocked'));
    sub.textContent = bits.filter(Boolean).join(' · ');
    main.appendChild(sub);
    row.appendChild(main);

    const sw = el('button', 'switch');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(visible));
    sw.setAttribute('aria-label', layer.name);
    sw.addEventListener('click', () => {
      if (state.doc.isLayerVisible(layer.name)) {
        layer.isOn = false;
      } else {
        layer.isOn = true;
        layer.isFrozen = false;
      }
      rebuildScene();
      requestRender();
      refreshSheet();
    });
    row.appendChild(sw);
    rows.appendChild(row);
  }
  frag.appendChild(rows);

  const showAll = el('button', 'btn-block', t('showAll'));
  showAll.type = 'button';
  showAll.addEventListener('click', showAllLayers);
  showAll.style.marginTop = '10px';
  frag.appendChild(showAll);

  const details = el('details', 'adv');
  details.appendChild(el('summary', null, t('advanced')));
  const body = el('div', 'adv-body');
  const kv = el('div', 'kv');
  const addKv = (k, v) => {
    const r = el('div', 'kv-row');
    r.appendChild(el('span', null, k));
    r.appendChild(el('span', null, v));
    kv.appendChild(r);
  };
  addKv(t('formatLabel'), state.doc.formatVersion);
  addKv(t('source'), state.doc.sourceKind === 'dwg' ? 'DWG (LibreDWG → DXF)' : 'DXF');
  addKv(t('unitsLabel'), unitsSuffix(state.doc.units));
  addKv(t('entities'), String(state.doc.entities.length));
  addKv(t('layersN'), String(state.doc.layers.size));
  addKv(t('blocksN'), String(state.doc.blocks.size));
  if (state.doc.skippedTypes && state.doc.skippedTypes.size) {
    const parts = [...state.doc.skippedTypes.entries()].map(([k, n]) => `${k} ×${n}`);
    addKv(t('skippedNote'), parts.join(', '));
  }
  body.appendChild(kv);

  const exportBtn = el('button', 'btn-block', t('exportDxf'));
  exportBtn.type = 'button';
  exportBtn.style.marginTop = '10px';
  exportBtn.addEventListener('click', () => {
    const name = (state.doc.name || 'drawing').replace(/\.dxf$/i, '') + '_export.dxf';
    download(name, saveToString(state.doc), 'application/dxf');
    toast(t('exported', { name }));
  });
  body.appendChild(exportBtn);
  body.appendChild(el('p', 'note', t('dwgNote')));
  details.appendChild(body);
  frag.appendChild(details);
  return frag;
}

/* ------------------------------------------------------------------ print */

function printSummaryText() {
  const paper = PAPER_SIZES[state.print.paper];
  const orient = state.print.orientation === 'auto' ? t('auto') : t(state.print.orientation);
  const color = state.print.colorMode === 'color' ? t('color') : t('mono');
  const scale = state.print.scale === 'fit' ? t('fitPage') : `1:${state.print.scale}`;
  return `${paper.label} · ${orient} · ${color} · ${scale}`;
}

function openExport(fmt) {
  if (!state.doc) { toast(t('noDoc'), true); return; }
  state.exportFormat = fmt;
  openSheet('export');
}

function printOptions() {
  const frag = document.createDocumentFragment();
  const summary = el('p', 'note', printSummaryText());
  frag.appendChild(summary);

  const details = el('details', 'adv');
  details.appendChild(el('summary', null, t('advanced')));
  const body = el('div', 'adv-body');

  const mkSelect = (labelKey, options, current, onChange) => {
    const field = el('div', 'field');
    field.appendChild(el('label', null, t(labelKey)));
    const sel = el('select');
    for (const [value, text] of options) {
      const opt = el('option', null, text);
      opt.value = value;
      if (value === current) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => {
      onChange(sel.value);
      summary.textContent = printSummaryText();
    });
    field.appendChild(sel);
    return field;
  };

  body.appendChild(mkSelect('paper', Object.values(PAPER_SIZES).map((p) => [p.key, p.label]), state.print.paper, (v) => { state.print.paper = v; }));
  body.appendChild(mkSelect('orientation', [['auto', t('auto')], ['portrait', t('portrait')], ['landscape', t('landscape')]], state.print.orientation, (v) => { state.print.orientation = v; }));
  body.appendChild(mkSelect('colorMode', [['mono', t('mono')], ['color', t('color')]], state.print.colorMode, (v) => { state.print.colorMode = v; }));
  body.appendChild(mkSelect('scaleLabel', [['fit', t('fitPage')], ['20', '1:20'], ['50', '1:50'], ['100', '1:100'], ['200', '1:200']], state.print.scale, (v) => { state.print.scale = v; }));

  details.appendChild(body);
  frag.appendChild(details);
  return frag;
}

function exportBody() {
  const frag = document.createDocumentFragment();

  const seg = el('div', 'seg');
  for (const [fmt, key] of [['pdf', 'exportPdf'], ['png', 'exportImage']]) {
    const b = el('button', null, t(key));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state.exportFormat === fmt));
    b.addEventListener('click', () => { state.exportFormat = fmt; refreshSheet(); });
    seg.appendChild(b);
  }
  frag.appendChild(seg);

  if (state.exportFormat === 'pdf') {
    frag.appendChild(el('p', 'note', t('printNote')));
    frag.appendChild(printOptions());
  } else {
    frag.appendChild(el('p', 'note', t('imageNote')));
    const field = el('div', 'field');
    field.appendChild(el('label', null, t('colorMode')));
    const sel = el('select');
    for (const [value, key] of [['mono', 'mono'], ['color', 'color']]) {
      const opt = el('option', null, t(key));
      opt.value = value;
      if (value === state.print.colorMode) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => { state.print.colorMode = sel.value; });
    field.appendChild(sel);
    frag.appendChild(field);
  }

  const go = el('button', 'btn-block primary', state.exportFormat === 'pdf' ? t('printNow') : t('saveImage'));
  go.type = 'button';
  go.addEventListener('click', () => {
    if (state.exportFormat === 'pdf') doPrint();
    else exportPng();
  });
  frag.appendChild(go);

  const cancel = el('button', 'btn-block', t('cancel'));
  cancel.type = 'button';
  cancel.addEventListener('click', closeSheet);
  frag.appendChild(cancel);

  return frag;
}

async function saveBlob(name, blob) {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      toast(t('exported', { name }));
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast(t('exported', { name }));
}

/** A PNG of the whole drawing on white, long side 2400 px. */
async function exportPng() {
  if (!state.doc) { toast(t('noDoc'), true); return; }
  if (!state.scene) rebuildScene();
  const box = state.coreBox && state.coreBox.isValid() ? state.coreBox : state.doc.extents(true);
  if (!box.isValid()) { toast(t('emptyDoc'), true); return; }

  const mono = state.print.colorMode !== 'color';
  const sym = Math.max(box.width || 1, box.height || 1) / 60;
  const prims = buildScene(state.doc, { theme: mono ? 'mono' : 'light', blockSymbolWorld: sym });

  const long = 2400;
  const ratio = box.width > 0 && box.height > 0 ? box.width / box.height : 1.4;
  const w = Math.max(360, Math.round(ratio >= 1 ? long : long * ratio));
  const h = Math.max(360, Math.round(ratio >= 1 ? long / ratio : long));

  const target = document.createElement('canvas');
  target.width = w;
  target.height = h;
  const c2d = target.getContext('2d');
  if (!c2d) { toast(t('errImage'), true); return; }
  const cam = new Camera();
  cam.fit(box, w, h, 0.04);
  renderScene(c2d, prims, cam, { width: w, height: h, dpr: 1, background: '#ffffff', units: state.doc.units });

  const blob = await new Promise((resolve) => target.toBlob(resolve, 'image/png'));
  if (!blob) { toast(t('errImage'), true); return; }
  const base = (state.doc.name || 'drawing').replace(/\.(dxf|dwg)$/i, '');
  await saveBlob(`${base}.png`, blob);
}

function doPrint() {
  if (!state.doc) { toast(t('noDoc'), true); return; }
  if (!state.scene) rebuildScene();
  const box = state.coreBox && state.coreBox.isValid() ? state.coreBox : state.doc.extents(true);
  if (!box.isValid()) { toast(t('emptyDoc'), true); return; }

  const mono = state.print.colorMode !== 'color';
  const sym = Math.max(box.width || 1, box.height || 1) / 60;
  const prims = buildScene(state.doc, { theme: mono ? 'mono' : 'light', blockSymbolWorld: sym });
  const orientation = state.print.orientation === 'auto'
    ? (box.width >= box.height ? 'landscape' : 'portrait')
    : state.print.orientation;
  const denominator = state.print.scale === 'fit' ? null : Number(state.print.scale);
  const paper = PAPER_SIZES[state.print.paper];

  const out = buildPlotSVG({
    prims,
    box,
    paper,
    orientation,
    marginMm: 10,
    title: state.doc.name,
    subtitle: `${state.doc.entities.length} ${t('entities')} · ${unitsSuffix(state.doc.units)}`,
    scaleLabel: denominator ? `1:${denominator}` : t('fitPage'),
    denominator,
    unitMm: unitToMm(state.doc.units),
    colorMode: state.print.colorMode,
    dateText: new Date().toLocaleDateString(getLang() === 'ar' ? 'ar-EG' : 'en-GB'),
  });

  printRoot.innerHTML = out.svg;
  const w = orientation === 'landscape' ? paper.h : paper.w;
  const h = orientation === 'landscape' ? paper.w : paper.h;
  pageStyle.textContent = `@page { size: ${w}mm ${h}mm; margin: 0; }`;
  setTimeout(() => window.print(), 80);
}

const BUILDERS = {
  measure: measureBody,
  layers: layersBody,
  count: countBody,
  export: exportBody,
};

/* -------------------------------------------------------------------- misc */

overlayClose.addEventListener('click', hideOverlay);

// A missing element must never take the rest of the wiring down with it: every
// handler below is attached through on(), which no-ops on a missing id.
function on(id, handler) {
  const node = $(id);
  if (node) node.addEventListener('click', handler);
  return node;
}

on('btnFit', () => { fitView(); });

on('btnZoomIn', () => {
  if (!state.doc) return;
  state.cam.zoomAt({ x: state.w / 2, y: state.h / 2 }, 1.45);
  requestRender();
});
on('btnZoomOut', () => {
  if (!state.doc) return;
  state.cam.zoomAt({ x: state.w / 2, y: state.h / 2 }, 1 / 1.45);
  requestRender();
});

function applyLanguage(next) {
  const lang = setLang(next);
  $('btnLang').textContent = lang === 'ar' ? 'EN' : 'عربي';
  try { localStorage.setItem('vectorcad.lang', lang); } catch (err) { /* private mode */ }
  updateHud();
  if (state.doc) refreshSheet();
  renderShelf();
  updateReadout();
}

on('btnLang', () => {
  applyLanguage(getLang() === 'ar' ? 'en' : 'ar');
});

new ResizeObserver(() => resizeCanvas()).observe(stage);
window.addEventListener('orientationchange', () => setTimeout(() => { resizeCanvas(); fitView(); }, 260));

/* ------------------------------------------------------------ offline shell */

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .then((reg) => reg.update())
      .catch(() => { /* offline shell is optional */ });
  });
}

/* ------------------------------------------------------------------- boot */

let savedLang = 'ar';
try { savedLang = localStorage.getItem('vectorcad.lang') || 'ar'; } catch (err) { savedLang = 'ar'; }
setLang(savedLang);
$('btnLang').textContent = savedLang === 'ar' ? 'EN' : 'عربي';
resizeCanvas();
requestRender();
