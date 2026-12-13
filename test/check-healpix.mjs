// HEALPix pixels and projection against healpy (the HEALPix C++ library)
// and PROJ, from test/fixtures/healpix.json (test/make-healpix-fixture.py):
// NESTED and RING indexes of random points, pixel centres and corners,
// nest -> ring, +proj=healpix, +proj=rhealpix in all sixteen polar square
// placements, and the ellipsoidal healpix. Then the properties the page
// teaches: equal areas, straight pixel edges on the plane, and the fold.
import { readFileSync } from "fs";
import * as hpx from "../src/core/healpix.js";

const fx = JSON.parse(readFileSync(new URL("./fixtures/healpix.json", import.meta.url), "utf8"));
let fails = 0;
const fail = (m) => { if (fails++ < 25) console.log("FAIL " + m); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const lonNear = (a, b, tol) => Math.abs(((a - b + 540) % 360) - 180) <= tol;

// indexes of random points, orders 0 to 8 (skip points that sit on an edge)
let nPts = 0;
for (const [k, lon, lat, nest, ring] of fx.points) {
  const n = hpx.ang2pix(k, lon, lat, "nest"), r = hpx.ang2pix(k, lon, lat, "ring");
  nPts++;
  if (n !== nest) fail(`nest k=${k} at ${lon},${lat}: ${n} vs healpy ${nest}`);
  if (r !== ring) fail(`ring k=${k} at ${lon},${lat}: ${r} vs healpy ${ring}`);
}

// centres and corners
for (const [k, p, lon, lat] of fx.centres) {
  const [a, b] = hpx.pix2ang(k, p, "nest");
  if (!near(b, lat, 1e-9) || (Math.abs(lat) < 89.999 && !lonNear(a, lon, 1e-9))) fail(`centre k=${k} p=${p}: ${a},${b} vs ${lon},${lat}`);
  const rp = hpx.nestToRing(k, p), [c, d] = hpx.pix2ang(k, rp, "ring");
  if (!near(c, a, 1e-12) || !near(d, b, 1e-12)) fail(`ring centre k=${k} p=${p}`);
}
for (const [k, p, cs] of fx.corners) {
  const mine = hpx.corners(k, p, "nest");
  cs.forEach(([lon, lat], i) => {
    const [a, b] = mine[i];
    if (!near(b, lat, 1e-6) || (Math.abs(lat) < 89.9999 && !lonNear(a, lon, 1e-6))) fail(`corner ${i} k=${k} p=${p}: ${a},${b} vs healpy ${lon},${lat}`);
  });
}

// nest <-> ring at order 3, every pixel, both ways
fx.nest2ring.forEach((r, p) => {
  if (hpx.nestToRing(3, p) !== r) fail(`nest2ring ${p}: ${hpx.nestToRing(3, p)} vs ${r}`);
  if (hpx.ringToNest(3, r) !== p) fail(`ring2nest ${r}: ${hpx.ringToNest(3, r)} vs ${p}`);
});
// and round trips at a deep order
for (let i = 0; i < 2000; i++) {
  const k = 20, p = Math.floor(Math.random() * hpx.npix(k));
  if (hpx.ringToNest(k, hpx.nestToRing(k, p)) !== p) { fail(`nest/ring round trip k=20 p=${p}`); break; }
}

// the projections against PROJ
let worst = 0, worstR = 0, worstE = 0;
for (const [lon, lat, x, y] of fx.proj.healpix.pts) {
  const [a, b] = hpx.forward(lon, lat);
  worst = Math.max(worst, Math.abs(a - x), Math.abs(b - y));
  const ll = hpx.inverse(a, b);
  if (!ll || !near(ll[1], lat, 1e-9) || (Math.abs(lat) < 89.99 && !lonNear(ll[0], lon, 1e-8))) fail(`inverse at ${lon},${lat}: ${ll}`);
}
for (const [name, set] of Object.entries(fx.proj)) {
  const m = name.match(/^rhealpix_(\d)(\d)$/);
  if (!m) continue;
  for (const [lon, lat, x, y] of set.pts) {
    const [a, b] = hpx.rhealpixForward(lon, lat, +m[1], +m[2]);
    const e = Math.max(Math.abs(a - x), Math.abs(b - y));
    if (e > worstR) worstR = e;
    if (e > 1e-9) fail(`${set.def} at ${lon},${lat}: ${a},${b} vs PROJ ${x},${y}`);
  }
}
for (const [lon, lat, x, y] of fx.proj.healpix_wgs84.pts) {
  const [a, b] = hpx.forwardEllipsoid(lon, lat);
  worstE = Math.max(worstE, Math.abs(a - x), Math.abs(b - y));
}
if (worst > 1e-9) fail(`healpix vs PROJ: worst ${worst}`);
if (worstE > 1e-3) fail(`healpix +ellps=WGS84 vs PROJ: worst ${worstE} m`);

// equal area: every pixel has the same area on the plane, 3 pi / 8 of its
// share of the sphere (diamonds of half-diagonal d have area 2 d^2)
for (const k of [0, 3, 7]) {
  const d = hpx.halfDiagonal(k), plane = 2 * d * d, sphere = hpx.pixelArea(k);
  if (!near(plane / sphere, hpx.AREA_FACTOR, 1e-12)) fail(`area factor at k=${k}: ${plane / sphere}`);
}
// and the image covers 3/4 of the 2 pi x pi rectangle
const img = hpx.imageOutline();
let A = 0;
for (let i = 0; i < img.length; i++) { const [x1, y1] = img[i], [x2, y2] = img[(i + 1) % img.length]; A += x1 * y2 - x2 * y1; }
if (!near(Math.abs(A) / 2, 1.5 * Math.PI * Math.PI, 1e-9)) fail(`image area ${Math.abs(A) / 2}`);

// pixel edges are straight on the plane, polar caps included: healpy's
// points along each pixel's edges, projected, lie on the diamond about the
// pixel's centre (|dx| + |dy| = half-diagonal). A point on a polar cut
// projects into either triangle, so it is taken from its own pixel's side.
let worstEdge = 0, nEdge = 0;
for (const [k, p, pts] of fx.edges) {
  const d = hpx.halfDiagonal(k), c = hpx.cornersPlane(k, p, "nest");
  const cx = (c[1][0] + c[3][0]) / 2, cy = (c[0][1] + c[2][1]) / 2;
  const [clon, clat] = hpx.pix2ang(k, p, "nest");
  for (const [lon, lat] of pts) {
    if (Math.abs(lat) > 89.9999) continue;   // a pole has four positions
    // nudge the point a hair towards the pixel centre on the sphere
    let [x, y] = hpx.forward(lon + 1e-9 * (((clon - lon + 540) % 360) - 180), lat + 1e-9 * (clat - lat));
    if (Math.abs(x - cx) > Math.PI) x += Math.sign(cx - x) * 2 * Math.PI;
    const e = Math.abs(Math.abs(x - cx) + Math.abs(y - cy) - d) / d;
    worstEdge = Math.max(worstEdge, e);
    nEdge++;
  }
}
if (worstEdge > 1e-6) fail(`pixel edge points off the diamond by ${worstEdge} half-diagonals`);

// the fold: on the globe at t = 0 (unit vectors), on the cylinder at 0.5,
// flat at 1, and continuous in between
for (const [x, y] of [[0.3, 0.2], [-2.9, -0.7], [0.8, 1.4], [3.0, 0.1]]) {
  const s = hpx.fold(x, y, 0), c = hpx.fold(x, y, 0.5), f = hpx.fold(x, y, 1);
  if (!near(Math.hypot(...s), 1, 1e-12)) fail(`fold t=0 not on the sphere at ${x},${y}`);
  if (!near(Math.hypot(c[0], c[2]), 1, 1e-12) || !near(c[1], y, 1e-12)) fail(`fold t=0.5 not on the cylinder at ${x},${y}`);
  if (!near(f[0], x, 1e-12) || !near(f[2], 1, 1e-12)) fail(`fold t=1 not flat at ${x},${y}`);
  const f2 = hpx.fold(x, y, 0.999999);
  if (Math.hypot(f2[0] - f[0], f2[1] - f[1], f2[2] - f[2]) > 1e-4) fail(`fold jumps near t=1 at ${x},${y}`);
}

console.log(`healpix: ${nPts} points x 2 schemes vs healpy, ${fx.centres.length} centres, ${fx.corners.length} corner sets, ` +
  `${fx.nest2ring.length} nest2ring, ${nEdge} edge points straight to ${worstEdge.toExponential(1)}; healpix vs PROJ ${worst.toExponential(1)}, rhealpix (16 layouts) ${worstR.toExponential(1)}, ` +
  `WGS84 ${worstE.toExponential(1)} m${fails ? `; ${fails} failing` : ""}`);
if (fails) process.exit(1);
