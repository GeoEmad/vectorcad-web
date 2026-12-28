// AutoCAD Color Index -> display colour.
// Indices 1-9 and 250-255 are the standard fixed values; 10-249 are approximated
// on the same hue wheel AutoCAD uses (15 degree steps), which keeps drawings readable.

const FIXED = {
  1: '#ff4d4d', 2: '#ffd24d', 3: '#4dff88', 4: '#4de1ff', 5: '#5b8dff',
  6: '#c46dff', 8: '#8b939e', 9: '#c3c9d2',
  250: '#333333', 251: '#505050', 252: '#696969', 253: '#828282', 254: '#bebebe', 255: '#ffffff',
};

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  const to = (v) => Math.round(Math.min(255, Math.max(0, (v + m) * 255)));
  return `#${to(r).toString(16).padStart(2, '0')}${to(g).toString(16).padStart(2, '0')}${to(b).toString(16).padStart(2, '0')}`;
}

/**
 * @param {number} aci AutoCAD colour index (0 = ByBlock, 256 = ByLayer)
 * @param {'dark'|'light'|'mono'} theme
 */
export function aciToHex(aci, theme = 'dark') {
  if (theme === 'mono') return '#000000';
  const a = (((aci | 0) % 256) + 256) % 256;
  // 0 (ByBlock), 7 (white/black adaptive) and 256 (ByLayer fallback) follow the sheet colour.
  if (a === 0 || a === 7 || a === 256) return theme === 'dark' ? '#e9eef6' : '#12161c';
  if (FIXED[a]) return FIXED[a];
  const i = a - 10; // 10..249
  const hue = (i * 15) % 360;
  // Lower indices are the bright/saturated band, higher ones are the pastel band.
  const light = i < 100 ? 0.55 : i < 200 ? 0.68 : 0.8;
  return hslToHex(hue, 0.85, light);
}

export function aciCss(aci, theme) {
  return aciToHex(aci, theme);
}
