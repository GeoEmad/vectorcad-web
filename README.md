# VectorCAD for the browser

Open a DWG or DXF drawing on a phone, read it on site, measure it, count its blocks,
print it. Arabic first, right to left, English switch, one obvious path, big touch
targets, usable one-handed at 390 px.

Live: https://geoemad.github.io/vectorcad-web/

## What it does

- **Open DWG or DXF from Files.** Binary DWG is read on the device; nothing is uploaded.
- **Render on canvas:** lines, polylines (with bulges), circles, arcs, ellipses,
  splines, text, points, hatches, solid fills and block references with their block
  geometry, on the drawing's layers, colours and units. Pinch to zoom, drag to pan,
  fit to view.
- **Layers panel:** every layer with its colour, what is on it, and a switch to hide it.
- **Block counting:** count every block reference in the drawing, or drag a window on
  the drawing and count inside it. Export the table as CSV. Tap a row to highlight
  those instances.
- **Measurement** in world coordinates, never screen pixels: distance and angle
  between two picked points, a running total along a path, area and perimeter of a
  closed boundary, with automatic snapping to endpoints, midpoints, centres and
  quadrants.
- **Print:** the drawing is rebuilt as a vector SVG page and sent through the browser's
  print path, which is AirPrint / Save as PDF on iOS.

## How DWG works

`vendor/libredwg/` holds **GNU LibreDWG** compiled to WebAssembly (via the
`@mlightcad/libredwg-web` package). It is used as a DWG to DXF translator: LibreDWG
parses the binary database and writes DXF, and that DXF goes through the same codec,
model, renderer, counter, measurement and print path as a `.dxf` file. One code path,
two input formats.

The DWG reader is **GPL-3.0**. It is vendored as WebAssembly, which makes this
repository a GPL-3.0 work: if you reuse the code, your copy must carry the same
licence and you must keep the corresponding source available. See `LICENSE` and
`vendor/libredwg/README.md`. That is the price of a DWG reader with no commercial
SDK and no server.

### Version support, measured not claimed

| Format | Result |
| --- | --- |
| R2000 (AC1015), R2004 (AC1018), R2013 (AC1027), R2018 (AC1032) | open, same model from each |
| R2007 (AC1021), R2010 (AC1024) | open (tested against LibreDWG example drawings) |
| Corrupt or truncated DWG | refused with the version stamp and the reader's own message, never a blank sheet |
| Newer than AC1032 | not written by AutoCAD yet; the reader would refuse it |

Parsed but **not drawn**, and reported in the app under the drawing info:
`MULTILEADER`, `VIEWPORT`, `ATTDEF`, `OLE2FRAME`, `3DSOLID`, `REGION`, `ACAD_TABLE`,
`TOLERANCE`, `WIPEOUT`, `XLINE`, `RAY`, `MLINE`.

### Large drawings

A 12.7 MB AC1032 drawing from real work was measured while building this (not
committed, not published): 1,163 model-space entities, 229 layers, 587 block
definitions holding 232,501 entities, 375 block references.

Two things make that survivable:

1. The DXF LibreDWG writes is 94.5 MB, of which 90.5 MB is block definitions. The
   reader streams those bytes with one cursor and only materialises the block
   definitions the drawing references, which drops 232,501 block entities to about
   29,700 and the parse to about 1.3 s.
2. The reader is called once (`dwg_write_dxf`), not read-then-written, which halves
   the WebAssembly heap peak.

## How the drawing is framed

Client drawings carry strays: a handful of objects copied millions of units away,
or one block reference that is both dense and enormous. Framing the raw extent
puts the drawing in a corner as a speck, so the fit is a trimmed extent.

Every primitive's bounding-box corners vote on x and y separately. The median
says where the drawing is, the median absolute deviation says how spread out it
is, and anything more than four deviations from the median is left out of the
fit. The strays stay in the scene and stay reachable by panning; they just do not
decide the view. If the trim leaves nothing usable, or produces a span under a
thousandth of the raw extent, the code falls back to the raw union rather than
framing a speck. Measured against ezdxf on the two client drawings, four
deviations keeps 98% of the kitchen sheet and 80% of the power plan and lands
within a few thousand units of the reference box on both.

Where it would fail, so it can be recognised rather than debugged from scratch:

1. A sheet that is mostly a dense detail plus a few large legitimate outlines.
   The outlines sit beyond four deviations, the fit frames the detail, and the
   border is off screen until you pan. No error, just a wrong-looking frame.
2. More than half the entities are strays. The median then lands on the strays,
   because the rule has no way to know which half is the drawing.
3. A drawing whose real content is a few entities inside a large sheet border.
   If the border is a handful of lines and the content is dense, the border can
   be trimmed away.

In all three cases the drawing is still complete and pannable; only the initial
frame is wrong. Double-tap zooms in, and pinch and pan reach everything.

## The port

The engine is a port of the iOS project's `CADCore` (C++20): `geometry.js`,
`entities.js`, `dxf.js` (the DXF codec), `measure.js`, `blocks.js`. The C++ test
suite's numbers are asserted against the port in `tests/cadcore.test.mjs`:
13 entities, 5 layers, 4 blocks, block counts LGT=4 SD=3 EXIT=2 CCTV=1 (total 10),
window count 5, path 3000/4000 with total 10,000, closed area 12,000,000 and
perimeter 14,000, and a DXF round trip that preserves 14 entities.

## Run it

```bash
python3 -m http.server 8080    # then open http://localhost:8080
npm test                        # CADCore parity + real DWG fixtures
```

No build step, no bundler, no runtime downloads: `index.html` plus ES modules.
`sw.js` caches the shell and the 7.9 MB WASM reader for offline use.

The offline cache name is derived from the files it caches, not written by hand:

```bash
npm run version:sw    # rewrite the VERSION in sw.js from the cached files
npm test              # fails when VERSION and the files disagree
```

Run both before pushing. A phone that keeps the app open for days must never be
served a mix of old and new files, and bumping the version by memory failed
twice. `npm test` also checks that every element id `js/app.js` wires up exists
in `index.html`: a removed button once threw while the module was still wiring
itself up, which silently took the language switch with it.
