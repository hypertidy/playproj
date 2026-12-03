// Grid references: what the numbers on a map grid mean.
//
// A point's UTM (or MGA) coordinates read as a short grid reference, a
// military (MGRS) one and a street-directory page and square, and the parts
// that explain them: how far the point is from its zone's central meridian
// and from the equator, the point scale and the grid convergence there, and
// where the zone's own 0,0 lands on the Earth. Built on src/core/mgrs.js
// (Krueger's series, as PROJ's tmerc).
//
// The street directory is made up for the explainer: pages 4 km wide and
// 5 km tall cut from the kilometre grid inside each 100 km square, numbered
// across and then down from 1 in the square's north-west corner, with
// 500 m squares lettered A-H across and numbered 1-10 down. A street index
// (streetIndex) lists the pages and squares each street's line crosses.

import * as M from "./mgrs.js";

const D2R = Math.PI / 180;
const E2 = M.F * (2 - M.F);

export const FALSE_EASTING = 500000, FALSE_NORTHING_SOUTH = 1e7;
export const ATLAS = { pageW: 4000, pageH: 5000, square: 500, across: 25 };
const COLS = "ABCDEFGH";

// meridional and prime-vertical radii of curvature at latitude phi (radians)
function radii(phi) {
  const s = Math.sin(phi), w = Math.sqrt(1 - E2 * s * s);
  return { rho: (M.A * (1 - E2)) / (w * w * w), nu: M.A / w };
}

// Point scale k and grid convergence (degrees: the angle from grid north
// to true north, clockwise, so positive where the meridian leans east of
// grid north) at lon, lat in a zone, by differencing the projection along
// the meridian. The projection is conformal, so k holds in every direction.
export function scaleAndConvergence(lon, lat, zone) {
  const lon0 = M.centralMeridian(zone), d = 1e-6;
  const [x1, y1] = M.tmerc(lon, lat - d, lon0), [x2, y2] = M.tmerc(lon, lat + d, lon0);
  const ground = radii(lat * D2R).rho * 2 * d * D2R;
  return { k: Math.hypot(x2 - x1, y2 - y1) / ground, conv: Math.atan2(x2 - x1, y2 - y1) / D2R };
}

// The distance from the central meridian, at latitude lat, where the scale
// is true (k = 1): one of the two lines where the cylinder cuts the
// ellipsoid. Metres of grid easting from the central meridian.
export function trueScaleOffset(lat, zone = 31) {
  const lon0 = M.centralMeridian(zone);
  let lo = 0, hi = 10;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (scaleAndConvergence(lon0 + mid, lat, zone).k < 1) lo = mid; else hi = mid;
  }
  return M.tmerc(lon0 + lo, lat, lon0)[0];
}

// Grid width of a zone (from its west to its east edge meridian) at lat.
export const zoneWidth = (lat) => 2 * M.tmerc(3, lat, 0)[0];

// The grid northing of a pole: the meridian quadrant times 0.9996, so the
// south pole sits a little above northing 0 in a southern zone.
export function poleNorthing(south = true) {
  const y = M.tmerc(0, 90, 0)[1];
  return south ? FALSE_NORTHING_SOUTH - y : y;
}

// The longitude and latitude of a zone's false origin, its easting 0 and
// northing 0. North of the equator it is on the equator, 500 km of grid
// west of the central meridian. South of it, 0,0 is 10 000 km of grid
// south of the equator: past the south pole, on the far side of it.
export const falseOrigin = (zone, south) => M.fromUTM(zone, south, 0, 0);

// Street directory page and square for a UTM position.
export function atlas(e, n) {
  const A = ATLAS, sqE = Math.floor(e / 1e5) * 1e5, sqN = Math.floor(n / 1e5) * 1e5;
  const col = Math.floor((e - sqE) / A.pageW), row = Math.floor((sqN + 1e5 - n) / A.pageH);
  const west = sqE + col * A.pageW, north = sqN + 1e5 - row * A.pageH;
  const across = Math.floor((e - west) / A.square), down = Math.floor((north - n) / A.square);
  return {
    page: 1 + row * A.across + col, letter: COLS[across], number: down + 1,
    west, north, east: west + A.pageW, south: north - A.pageH,
    squareWest: west + across * A.square, squareNorth: north - down * A.square
  };
}

// The page with a given number, in the 100 km square holding e, n.
export function atlasPage(page, e, n) {
  const sqE = Math.floor(e / 1e5) * 1e5, sqN = Math.floor(n / 1e5) * 1e5;
  const col = (page - 1) % ATLAS.across, row = Math.floor((page - 1) / ATLAS.across);
  const west = sqE + col * ATLAS.pageW, north = sqN + 1e5 - row * ATLAS.pageH;
  return { page, west, north, east: west + ATLAS.pageW, south: north - ATLAS.pageH };
}

// Digits of an easting or northing, split by what they count. The last
// five digits are the place inside the 100 km square; what comes before is
// the count of 100 km from the false origin (the part MGRS letters replace).
export function splitDigits(v) {
  const s = String(Math.floor(v));
  const head = s.slice(0, -5), tail = s.slice(-5).padStart(5, "0");
  return { hundredKm: head, km: tail.slice(0, 2), hundredM: tail[2], tenM: tail[3], m: tail[4] };
}

// A short reference of `figures` digits in all (4, 6, 8 or 10): easting
// then northing inside the 100 km square, each truncated (not rounded) to
// the cell it falls in.
export function shortRef(e, n, figures) {
  const d = figures / 2;
  const part = (v) => String(Math.floor(v % 1e5)).padStart(5, "0").slice(0, d);
  return [part(e), part(n)];
}

// ---------------------------------------------------------------- a street index
//
// The back of a street directory: every street with the pages and squares it
// crosses. Streets are { name, xy: [E, N, E, N, ...] } on the zone's grid,
// several lines to a name allowed. Each line is sampled every `step` metres
// and at its vertices, so a square it clips by less than a step can be
// missed. A street's `squares` (by page, letter, number) carry the metres of
// it in each; its `ref` is the square holding the most of it, standing in for
// where an index prints the name.

const bySquare = (a, b) => a.page - b.page || a.letter.localeCompare(b.letter) || a.number - b.number;

export function streetIndex(streets, step = 20) {
  const by = new Map();
  for (const s of streets) {
    let r = by.get(s.name);
    if (!r) by.set(s.name, (r = { name: s.name, length: 0, squares: new Map() }));
    const add = (e, n, w) => {
      const a = atlas(e, n), key = `${a.page} ${a.letter}${a.number}`;
      let q = r.squares.get(key);
      if (!q) r.squares.set(key, (q = { page: a.page, letter: a.letter, number: a.number, west: a.squareWest, north: a.squareNorth, pageWest: a.west, pageNorth: a.north, length: 0 }));
      q.length += w; r.length += w;
    };
    const xy = s.xy;
    if (xy.length === 2) add(xy[0], xy[1], 0);
    for (let k = 0; k + 3 < xy.length; k += 2) {
      const e0 = xy[k], n0 = xy[k + 1], e1 = xy[k + 2], n1 = xy[k + 3];
      const len = Math.hypot(e1 - e0, n1 - n0), m = Math.max(1, Math.ceil(len / step));
      add(e0, n0, 0);
      for (let i = 0; i < m; i++) { const t = (i + 0.5) / m; add(e0 + (e1 - e0) * t, n0 + (n1 - n0) * t, len / m); }
      add(e1, n1, 0);
    }
  }
  return [...by.values()].map((r) => {
    const squares = [...r.squares.values()].sort(bySquare);
    const ref = squares.reduce((b, q) => (q.length > b.length ? q : b), squares[0]);
    return { name: r.name, length: r.length, squares, pages: [...new Set(squares.map((q) => q.page))], ref };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

// Squares written the way an index does, by page: "268 A10 B8 B9; 269 A6".
export function formatSquares(squares) {
  const pages = new Map();
  for (const q of [...squares].sort(bySquare)) {
    if (!pages.has(q.page)) pages.set(q.page, []);
    pages.get(q.page).push(`${q.letter}${q.number}`);
  }
  return [...pages].map(([p, s]) => `${p} ${s.join(" ")}`).join("; ");
}

// The street nearest a point, and its distance in metres of grid.
export function nearestStreet(streets, e, n) {
  let best = null;
  for (const s of streets) {
    const xy = s.xy;
    for (let k = 0; k + 1 < xy.length; k += 2) {
      const e0 = xy[k], n0 = xy[k + 1], e1 = k + 3 < xy.length ? xy[k + 2] : e0, n1 = k + 3 < xy.length ? xy[k + 3] : n0;
      const dx = e1 - e0, dy = n1 - n0, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((e - e0) * dx + (n - n0) * dy) / l2)) : 0;
      const d = Math.hypot(e0 + t * dx - e, n0 + t * dy - n);
      if (!best || d < best.distance) best = { name: s.name, distance: d };
    }
  }
  return best;
}

// The corner of the directory's page lattice nearest a point, and the four
// pages that meet there (north-west, north-east, south-west, south-east).
// Pages are 4 km by 5 km cut from each 100 km square, so their edges are on
// the lattice E = 4000 i, N = 5000 j everywhere.
export function nearestPageCorner(e, n) {
  const E = Math.round(e / ATLAS.pageW) * ATLAS.pageW, N = Math.round(n / ATLAS.pageH) * ATLAS.pageH;
  const pages = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([i, j]) => atlas(E + i, N + j).page);
  return { e: E, n: N, distance: Math.hypot(e - E, n - N), pages };
}

// Everything the explainer says about a point.
export function describe(lon, lat) {
  const m = M.toMGRS(lon, lat, 5);
  if (!m || m.ups) {
    const u = M.toUPS(lon, lat);
    return { lon, lat, ups: true, north: u.north, e: u.e, n: u.n, mgrs: m };
  }
  const { zone, south, e, n } = m;
  const { k, conv } = scaleAndConvergence(lon, lat, zone);
  const lon0 = M.centralMeridian(zone);
  return {
    lon, lat, zone, south, e, n, band: m.band, gzd: m.gzd, square: m.square,
    mgrs: `${m.gzd} ${m.square} ${shortRef(e, n, 10).join(" ")}`,
    six: shortRef(e, n, 6), eight: shortRef(e, n, 8),
    lon0, west: lon0 - 3, east: lon0 + 3,
    fromCM: e - FALSE_EASTING,
    fromEquator: south ? FALSE_NORTHING_SOUTH - n : n,
    k, conv, atlas: atlas(e, n),
    epsg: M.epsg(zone, south),
    origin: falseOrigin(zone, south)
  };
}
