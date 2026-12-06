// Paper relief: a square of real ground cut out as a tile, its top a map
// draped on true heights and its sides the layers under that top. The pure
// parts: the square and its grids, which overview to read, resampling a
// read window onto the tile grid (in the same CRS or through a transform),
// the layers of a column (rock, water, ice), the scale factor at the
// centre, and nice numbers for exaggeration, contours and the scale bar.
//
// Every grid here is { x0, y0, dx, dy, w, h }: x0, y0 the outer corner of
// cell [0, 0] (north-west, dy < 0 for a north-up raster) and w x h cells.
// A vertex grid of n cells a side has n + 1 points, so its "cells" are the
// points themselves and x0, y0 is the first point.

// The square of side size (CRS units) about cx, cy as [xmin, ymin, xmax, ymax].
export function squareBox(cx, cy, size) {
  const h = size / 2;
  return [cx - h, cy - h, cx + h, cy + h];
}

// Points of a square n cells a side, north-west first, rows south: n + 1
// a side, x0, y0 the first point, so sampling it lands on the box's edges.
export function vertexGrid(box, n) {
  return { x0: box[0], y0: box[3], dx: (box[2] - box[0]) / n, dy: -(box[3] - box[1]) / n, w: n + 1, h: n + 1, points: true };
}

// Cell centres of a square of w x h cells (a texture over the box).
export function cellGrid(box, w, h = w) {
  const dx = (box[2] - box[0]) / w, dy = -(box[3] - box[1]) / h;
  return { x0: box[0], y0: box[3], dx, dy, w, h, points: false };
}

// The coordinates of point (i, j) of a grid: a vertex grid's points, or a
// cell grid's centres.
export function gridXY(g, i, j) {
  const o = g.points ? 0 : 0.5;
  return [g.x0 + (i + o) * g.dx, g.y0 + (j + o) * g.dy];
}

// Of a raster's levels (cell sizes, finest first), the coarsest whose cells
// are no bigger than want, or the finest when every level is coarser.
export function pickLevel(sizes, want) {
  let k = 0;
  for (let i = 0; i < sizes.length; i++) if (sizes[i] <= want * 1.0001) k = i;
  return k;
}

// The pixel window of a level ({ x0, y0, dx, dy, w, h }, the whole image)
// that covers box ([xmin, ymin, xmax, ymax] in its CRS), clamped to the
// image and padded by pad pixels for bilinear sampling at the edges, or
// null when the box misses the image.
export function pixelWindow(lv, box, pad = 1) {
  const ia = (box[0] - lv.x0) / lv.dx, ib = (box[2] - lv.x0) / lv.dx;
  const ja = (box[3] - lv.y0) / lv.dy, jb = (box[1] - lv.y0) / lv.dy;
  const i0 = Math.max(0, Math.floor(Math.min(ia, ib)) - pad), i1 = Math.min(lv.w, Math.ceil(Math.max(ia, ib)) + pad);
  const j0 = Math.max(0, Math.floor(Math.min(ja, jb)) - pad), j1 = Math.min(lv.h, Math.ceil(Math.max(ja, jb)) + pad);
  if (i1 - i0 < 1 || j1 - j0 < 1) return null;
  return [i0, j0, i1, j1];
}

// Fit a w x h window into at most max pixels a side, keeping its shape.
export function readSize(w, h, max) {
  const f = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * f)), Math.max(1, Math.round(h * f))];
}

// A read window as a grid: the window [i0, j0, i1, j1] of level lv read as
// rw x rh pixels spans the same ground with bigger cells.
export function windowGrid(lv, win, rw, rh) {
  const [i0, j0, i1, j1] = win;
  return { x0: lv.x0 + i0 * lv.dx, y0: lv.y0 + j0 * lv.dy, dx: ((i1 - i0) * lv.dx) / rw, dy: ((j1 - j0) * lv.dy) / rh, w: rw, h: rh, points: false };
}

// Sample src ({ data, bands, nodata } over grid src.g, cells interleaved
// by band) at every point of out (a grid), bilinear, through toSrc(x, y)
// -> [x, y] in src's CRS when the two differ (null for the same CRS).
// A missing value (nodata, NaN, below -1e30, or off the window) gives NaN,
// and a neighbour that is missing is left out of the weights. Returns a
// Float32Array of out.w * out.h * bands.
export function resample(src, out, toSrc = null) {
  const { data, bands = 1, nodata = null } = src, g = src.g;
  const res = new Float32Array(out.w * out.h * bands).fill(NaN);
  const bad = (v) => v !== v || v < -1e30 || (nodata !== null && v === nodata);
  const acc = new Float64Array(bands);
  for (let j = 0; j < out.h; j++) {
    for (let i = 0; i < out.w; i++) {
      let [x, y] = gridXY(out, i, j);
      if (toSrc) [x, y] = toSrc(x, y);
      if (!(x === x && y === y)) continue;
      // continuous pixel coordinates of cell centres
      const fx = (x - g.x0) / g.dx - 0.5, fy = (y - g.y0) / g.dy - 0.5;
      if (fx < -0.5 || fy < -0.5 || fx > g.w - 0.5 || fy > g.h - 0.5) continue;
      const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      acc.fill(0);
      let wsum = 0;
      for (let q = 0; q < 4; q++) {
        const a = ix + (q & 1), b = iy + (q >> 1);
        if (a < 0 || b < 0 || a >= g.w || b >= g.h) continue;
        const wq = ((q & 1) ? tx : 1 - tx) * ((q >> 1) ? ty : 1 - ty);
        if (wq <= 0) continue;
        const base = (b * g.w + a) * bands;
        if (bad(data[base])) continue;
        for (let k = 0; k < bands; k++) acc[k] += wq * data[base + k];
        wsum += wq;
      }
      if (wsum < 1e-6) continue;
      const o = (j * out.w + i) * bands;
      for (let k = 0; k < bands; k++) res[o + k] = acc[k] / wsum;
    }
  }
  return res;
}

// The bounding box in another CRS of box, from fwd(x, y) -> [x, y] at k
// points along each edge (and the centre), or null where none transform.
export function transformBox(box, fwd, k = 16) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const add = (x, y) => {
    const p = fwd(x, y);
    if (!p || !(p[0] === p[0] && p[1] === p[1]) || !isFinite(p[0]) || !isFinite(p[1])) return;
    a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]);
  };
  for (let t = 0; t <= k; t++) {
    const u = box[0] + ((box[2] - box[0]) * t) / k, v = box[1] + ((box[3] - box[1]) * t) / k;
    add(u, box[1]); add(u, box[3]); add(box[0], v); add(box[2], v);
  }
  add((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  return a <= c && b <= d ? [a, b, c, d] : null;
}

// Fill missing heights (NaN) with the lowest present one; returns
// { lo, hi, missing }. All missing leaves zeros.
export function fillMissing(z) {
  let lo = Infinity, hi = -Infinity, missing = 0;
  for (const v of z) if (v === v) { if (v < lo) lo = v; if (v > hi) hi = v; } else missing++;
  if (lo === Infinity) { z.fill(0); return { lo: 0, hi: 0, missing }; }
  if (missing) for (let k = 0; k < z.length; k++) if (z[k] !== z[k]) z[k] = lo;
  return { lo, hi, missing };
}

// Ice floats where its surface, at hydrostatic balance, puts its base
// above the bed: thickness = top * rhoW / (rhoW - rhoI), so the base sits
// top * rhoI / (rhoW - rhoI) below sea level (about 8.3 times the
// freeboard, ignoring firn, so an approximation that leans thick).
export const RHO_ICE = 917, RHO_SEA = 1027;
export const DRAFT = RHO_ICE / (RHO_SEA - RHO_ICE);

// The layers of one column, from the top surface and the bed (the same
// where there is no ice), as heights in metres: rock up to r, water from r
// to w, ice from w to t. With sea false the open ocean is left out
// (w = r where nothing floats), so the side stops at the sea floor; with
// sea true it is filled to sea level.
export function column(top, bed, sea = false) {
  if (!(bed === bed)) bed = top;
  if (top > bed + 0.5) {
    // ice: floating when the hydrostatic base is above the bed
    if (bed < 0 && top > 0) {
      const base = -DRAFT * top;
      if (base > bed) return { r: bed, w: base, t: top, float: true };
    }
    return { r: bed, w: bed, t: top, float: false };
  }
  const w = sea && bed < 0 ? 0 : bed;
  return { r: bed, w, t: w, float: false };
}

// The local scale factor of a projected CRS at x, y: map distance over
// ground distance for a small step east and north, from inv(x, y) ->
// [lon, lat] and the ellipsoid's radii of curvature (a, f), averaged over
// the two directions (they agree in a conformal projection).
export function scaleFactor(inv, x, y, a = 6378137, f = 1 / 298.257223563, step = 1000) {
  const D2R = Math.PI / 180, e2 = f * (2 - f);
  const ground = (p, q) => {
    const phi = ((p[1] + q[1]) / 2) * D2R, s = Math.sin(phi), w = Math.sqrt(1 - e2 * s * s);
    const M = (a * (1 - e2)) / (w * w * w), N = a / w;
    let dl = q[0] - p[0];
    dl = ((((dl + 180) % 360) + 360) % 360) - 180;
    const dn = M * (q[1] - p[1]) * D2R, de = N * Math.cos(phi) * dl * D2R;
    return Math.hypot(dn, de);
  };
  const c = inv(x, y), e = inv(x + step, y), n = inv(x, y + step);
  const ke = step / ground(c, e), kn = step / ground(c, n);
  return (ke + kn) / 2;
}

// 1, 2, 5 times a power of ten at or below v.
export function nice125(v, up = false) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), m = v / p;
  const steps = [1, 2, 5, 10];
  if (up) return steps.find((s) => s >= m - 1e-9) * p;
  return [...steps].reverse().find((s) => s <= m + 1e-9) * p;
}

// An exaggeration that stands relief metres up to about frac of a tile
// width metres across, as a nice number, never below 1 (true scale).
export function autoExaggeration(relief, width, frac = 0.08) {
  if (!(relief > 0)) return 1;
  return Math.max(1, nice125((frac * width) / relief));
}

// A contour interval giving about count lines over the range.
export function contourInterval(range, count = 25) {
  return range > 0 ? nice125(range / count, true) : 1;
}

// A scale bar about frac of a tile width wide, in true ground metres:
// { m (ground metres, a nice number), map (its length in CRS units) },
// with k the scale factor at the centre.
export function scaleBar(width, k = 1, frac = 0.3) {
  const m = nice125((frac * width) / k);
  return { m, map: m * k };
}

// Metres as "500 m" or "20 km".
export function fmtLength(m) {
  return m >= 1000 ? `${+(m / 1000).toPrecision(3)} km` : `${+m.toPrecision(3)} m`;
}

// A mesh size for a tile: about one cell per source cell, between lo and hi.
export function meshCells(size, srcCell, lo = 64, hi = 512) {
  return Math.max(lo, Math.min(hi, Math.round(size / srcCell)));
}

// ---------------------------------------------------------------- web mercator tiles
//
// A map can also come from a Web Mercator (EPSG:3857) XYZ tile cache, such as
// the LIST's basemaps. These find the zoom and the tiles over a box, and the
// grid of their mosaic in EPSG:3857 metres, so it is resampled like a COG.

export const MERC_HALF = 20037508.342789244;

// The zoom whose pixels are no bigger than ground metres at latitude lat
// (a Mercator pixel is 2 * MERC_HALF / (256 * 2^z) metres of map, times
// cos(lat) on the ground), between lo and hi.
export function mercZoom(ground, lat, lo = 0, hi = 19) {
  const z = Math.ceil(Math.log2((2 * MERC_HALF * Math.cos((lat * Math.PI) / 180)) / (256 * ground)) - 1e-9);
  return Math.max(lo, Math.min(hi, z));
}

// The tiles at zoom z over a box in EPSG:3857 metres: { z, tx0, tx1, ty0, ty1 },
// clamped to the world.
export function mercTiles(box, z) {
  const n = 2 ** z, t = (2 * MERC_HALF) / n;
  const c = (v) => Math.max(0, Math.min(n - 1, v));
  return {
    z, tx0: c(Math.floor((box[0] + MERC_HALF) / t)), tx1: c(Math.floor((box[2] + MERC_HALF) / t - 1e-9)),
    ty0: c(Math.floor((MERC_HALF - box[3]) / t)), ty1: c(Math.floor((MERC_HALF - box[1]) / t - 1e-9))
  };
}

// The number of tiles in a range.
export const tileCount = (r) => (r.tx1 - r.tx0 + 1) * (r.ty1 - r.ty0 + 1);

// The mosaic of a tile range as a grid in EPSG:3857 metres, size pixels a tile.
export function mercGrid(r, size = 256) {
  const n = 2 ** r.z, t = (2 * MERC_HALF) / n;
  return {
    x0: -MERC_HALF + r.tx0 * t, y0: MERC_HALF - r.ty0 * t, dx: t / size, dy: -t / size,
    w: (r.tx1 - r.tx0 + 1) * size, h: (r.ty1 - r.ty0 + 1) * size, points: false
  };
}
