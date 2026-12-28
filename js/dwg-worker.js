// Off-main-thread DWG/DXF loading.
//
// Reading a 12 MB DWG takes seconds and hundreds of megabytes inside the
// WebAssembly heap. Doing that on the UI thread freezes the tab: no spinner, no
// scrolling, and on iOS the page is killed if the allocation fails. This worker
// does the conversion and the parse, reports progress between steps, and lets the
// page survive a failure with a message instead of a dead screen.

import { loadFromBytes } from './dxf.js';
import { Document } from './entities.js';

let libReady = null;

async function ensureLibreDwg() {
  if (!libReady) {
    libReady = (async () => {
      const mod = await import('../vendor/libredwg/dist/libredwg-web.js');
      const base = new URL('../vendor/libredwg/wasm', import.meta.url).href;
      const instance = await mod.createModule({
        locateFile: (file) => `${base}/${file}`,
        print: () => {},
        printErr: () => {},
      });
      return { lib: mod.LibreDwg.createByWasmInstance(instance), mod };
    })().catch((err) => {
      libReady = null;
      throw err;
    });
  }
  return libReady;
}

const post = (msg) => self.postMessage(msg);

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type !== 'open') return;

  let stage = 'reading the file';
  try {
    let dxfBytes = msg.bytes;
    const signature = msg.signature || '';

    if (signature) {
      post({ type: 'progress', stage: 'wasm' });
      stage = 'loading the DWG reader';
      const { lib } = await ensureLibreDwg();
      post({ type: 'progress', stage: 'read' });
      stage = 'converting the DWG';
      const ab = dxfBytes.buffer.slice(dxfBytes.byteOffset, dxfBytes.byteOffset + dxfBytes.byteLength);
      await new Promise((r) => setTimeout(r, 0));
      let dxf = null;
      try {
        dxf = lib.dwg_write_dxf(ab);
      } catch (err) {
        dxf = null;
      }
      if (!dxf || !dxf.length) {
        post({ type: 'error', code: 'no-dxf', message: 'LibreDWG could not convert this DWG.', detail: signature });
        return;
      }
      dxfBytes = dxf;
    }

    post({ type: 'progress', stage: 'parse' });
    stage = 'reading the drawing';
    await new Promise((r) => setTimeout(r, 0));
    const doc = new Document();
    doc.name = msg.name || 'drawing';
    const res = loadFromBytes(dxfBytes, doc);
    if (!res.success) {
      post({ type: 'error', code: 'parse', message: res.error || 'Not a DXF file.', detail: '' });
      return;
    }
    if (signature) {
      doc.sourceKind = 'dwg';
      doc.formatVersion = msg.versionLabel || signature;
    }
    post({ type: 'done', doc, entities: doc.entities.length });
  } catch (err) {
    const text = String((err && err.message) || err);
    const oom = /memory|allocat|OOM|out of bounds|RangeError|abort/i.test(text);
    post({
      type: 'error',
      code: oom ? 'out-of-memory' : 'worker',
      message: oom
        ? `Not enough memory while ${stage}.`
        : `The reader failed while ${stage}.`,
      detail: text,
    });
  }
};
