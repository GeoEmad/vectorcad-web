// Binary DWG reading in the browser.
//
// GNU LibreDWG (GPL-3.0) is compiled to WebAssembly and vendored under
// vendor/libredwg/. Nothing is fetched from a CDN at runtime: the .wasm sits next
// to the page, so the reader works offline once cached.
//
// The reader is used as a DWG -> DXF translator: LibreDWG parses the binary
// database and writes DXF, which then goes through the same DXF codec, the same
// entity model, the same renderer, block counter, measurement and print path as a
// .dxf file opened directly. One code path, two input formats.

const VENDOR_BASE = new URL('../vendor/libredwg/wasm', import.meta.url).href;

export const DWG_VERSIONS = {
  AC1006: 'R10',
  AC1009: 'R11/R12',
  AC1012: 'R13',
  AC1014: 'R14',
  AC1015: 'AutoCAD 2000',
  AC1018: 'AutoCAD 2004',
  AC1021: 'AutoCAD 2007',
  AC1024: 'AutoCAD 2010',
  AC1027: 'AutoCAD 2013',
  AC1032: 'AutoCAD 2018',
};

/** The six-byte version stamp at the start of every binary DWG ("AC10xx"). */
export function dwgSignature(bytes) {
  if (!bytes || bytes.length < 6) return null;
  const s = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
  return /^AC10\d\d$/.test(s) ? s : null;
}

export function dwgVersionLabel(sig) {
  return DWG_VERSIONS[sig] || sig || '?';
}

export class DwgError extends Error {
  constructor(code, detail, signature) {
    super(code);
    this.name = 'DwgError';
    this.code = code;
    this.detail = detail || '';
    this.signature = signature || '';
  }
}

let modulePromise = null;

/** Loads and caches the vendored WASM module. */
async function ensureLibreDwg() {
  if (!modulePromise) {
    modulePromise = (async () => {
      const mod = await import('../vendor/libredwg/dist/libredwg-web.js');
      const logs = [];
      const instance = await mod.createModule({
        locateFile: (file) => `${VENDOR_BASE}/${file}`,
        // LibreDWG is chatty on stderr; collect it so a failure can be shown
        // to the user instead of being sprayed over the console.
        print: (m) => logs.push(String(m)),
        printErr: (m) => logs.push(String(m)),
      });
      const lib = mod.LibreDwg.createByWasmInstance(instance);
      return { lib, mod, logs };
    })().catch((err) => {
      modulePromise = null;
      throw err;
    });
  }
  return modulePromise;
}

function decodeDxf(bytes) {
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('windows-1252').decode(bytes);
  } catch (err) {
    return utf8;
  }
}

/**
 * Converts binary DWG bytes to DXF text.
 * Throws DwgError with a code when the file cannot be read.
 * @param {Uint8Array} bytes
 * @returns {Promise<{text:string, signature:string, logs:string[]}>}
 */
export async function dwgToDxf(bytes) {
  const signature = dwgSignature(bytes) || '';
  const { lib, mod, logs } = await ensureLibreDwg();
  logs.length = 0;

  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

  const captured = [];
  const origWarn = console.warn;
  const origLog = console.log;
  const origError = console.error;
  const grab = (...args) => captured.push(args.map((a) => String(a)).join(' '));
  console.warn = grab;
  console.log = grab;
  console.error = grab;

  let dxf = null;
  try {
    // One call, one parse: dwg_write_dxf reads the database and writes DXF
    // itself, so a separate dwg_read_data would parse the file twice and hold
    // two copies of the drawing in the WebAssembly heap at once.
    dxf = lib.dwg_write_dxf(ab);
  } catch (err) {
    dxf = null;
  } finally {
    console.warn = origWarn;
    console.log = origLog;
    console.error = origError;
  }

  const detail = [...logs.slice(-6), ...captured].join('\n').trim();
  if (!dxf || !dxf.length) throw new DwgError('no-dxf', detail, signature);
  return { bytes: dxf, signature, logs: captured };
}

/** Human-readable reason for a failed DWG open. */
export function describeDwgError(err) {
  const sig = err && err.signature ? err.signature : '';
  const version = sig ? `${sig} — ${dwgVersionLabel(sig)}` : '';
  const detail = (err && err.detail ? err.detail : '').trim();
  const parts = [];
  if (version) parts.push(version);
  if (err && err.code === 'read-failed') parts.push('LibreDWG could not parse this file.');
  else if (err && err.code === 'out-of-memory') parts.push('Not enough memory on this device to read it.');
  else if (err && err.code === 'worker') parts.push('The reader stopped before it finished.');
  else if (err && err.code === 'parse') parts.push('The DWG was converted but the drawing could not be read.');
  else if (err && err.code === 'no-dxf') parts.push('The file parsed but LibreDWG could not write DXF from it.');
  else if (err && err.code === 'wasm') parts.push('The DWG reader (WebAssembly) failed to load.');
  else parts.push('Unexpected reader failure.');
  return { summary: parts.join(' · '), detail };
}
