// The hemisphere in a square (src/core/squares.js): Peirce's quincuncial
// and Guyou's layouts against PROJ's peirce_q and guyou on the unit sphere
// (test/fixtures/squares-proj.json, made by test/make-squares-fixture.py),
// the fold's two ends (the flat map and the closed pillow) and the sphere,
// conformality across the hinges, and the tiling's seams.
import fs from "fs";
import * as S from "../src/core/squares.js";

const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/squares-proj.json", import.meta.url)));
let fails = 0;
const report = (ok, label, msg) => { if (!ok) fails++; console.log(`${ok ? "ok  " : "FAIL"} ${label.padEnd(52)} ${msg}`); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// against PROJ
for (const d of fx.defs) {
  const o = d.opts;
  let worst = 0;
  for (const [lon, lat, x, y] of d.pts) {
    let xy;
    if (o.guyou) xy = S.project(lon, lat, { layout: "pair", fr: S.frame(o.lon0, 0, 0) }).sq;
    else xy = S.project(lon, lat, { layout: o.layout, square: o.square, fr: S.frame(o.lon0, 90, 0) }).xy;
    worst = Math.max(worst, dist(xy, [x, y]));
  }
  report(worst < 1e-9, d.def, `${d.pts.length} points, worst ${worst.toExponential(1)} (${fx.source})`);
}

// the square: equator on its edges, corners at frame longitudes 45 + 90 k
{
  let worst = 0;
  for (let lon = -180; lon < 180; lon += 7) {
    const p = S.core(...S.toXYZ(lon, 0));
    worst = Math.max(worst, Math.abs(Math.max(Math.abs(p[0]), Math.abs(p[1])) - S.K));
  }
  const c = S.core(...S.toXYZ(45, 0));
  report(worst < 1e-7 && dist(c, [S.K, -S.K]) < 1e-7, "equator on the square's edges, corner at 45E", `worst ${worst.toExponential(1)}`);
}

// the fold: flat at 0, the pillow at 1 (back pieces under the square, a gap
// behind), the sphere when inflated
for (const layout of Object.keys(S.LAYOUTS)) {
  const fr = S.frame(20, 90, 0);
  let flat0 = 0, pillow = 0, sphere = 0;
  for (let lat = -85; lat <= 85; lat += 10) for (let lon = -178; lon < 180; lon += 11) {
    const p = S.project(lon, lat, { layout, square: false, fr });
    const a = S.fold(p.sq, p.piece, p.f, 0, 0), b = S.fold(p.sq, p.piece, p.f, 1, 0, { gap: 0.01 }), c = S.fold(p.sq, p.piece, p.f, 1, 1);
    flat0 = Math.max(flat0, dist(a, p.flat), Math.abs(a[2]));
    pillow = Math.max(pillow, dist(b, p.sq), Math.abs(b[2] - (p.piece === "f" ? 0 : -0.01)));
    sphere = Math.max(sphere, Math.abs(Math.hypot(...c) - S.R_EQUAL));
  }
  report(flat0 < 1e-12, `${layout}: fold 0 is the flat map`, `worst ${flat0.toExponential(1)}`);
  report(pillow < 1e-12, `${layout}: fold 1 closes into the pillow`, `worst ${pillow.toExponential(1)}`);
  report(sphere < 1e-12, `${layout}: inflated onto the sphere`, `radius ${S.R_EQUAL.toFixed(5)} (equal area)`);
}
report(Math.abs(4 * Math.PI * S.R_EQUAL ** 2 - 2 * (2 * S.K) ** 2) < 1e-12, "sphere area = both sides of the square", `${(8 * S.K * S.K).toFixed(5)}`);

// conformal: equal scale in both directions, away from the corners and off
// the equator itself (the square roots there lose digits), on both
// sides of each hinge
for (const layout of Object.keys(S.LAYOUTS)) {
  let worst = 0, jump = 0;
  for (let lat = -78; lat <= 80; lat += 8) for (let lon = -170; lon < 180; lon += 13) {
    if (Math.abs(lat) < 5 && Math.abs(((lon % 90) + 90) % 90 - 45) < 8) continue; // near a corner
    const s = S.scaleAt(lon, lat, { layout });
    worst = Math.max(worst, Math.abs(s.h / s.k - 1));
  }
  // just either side of the equator (a hinge): same scale
  for (let lon = -170; lon < 180; lon += 10) {
    if (Math.abs(((lon % 90) + 90) % 90 - 45) < 10) continue;
    const a = S.scaleAt(lon, 0.01, { layout }), b = S.scaleAt(lon, -0.01, { layout });
    jump = Math.max(jump, Math.abs(a.k / b.k - 1));
  }
  report(worst < 2e-4 && jump < 2e-3, `${layout}: conformal, and across the hinge`, `h/k off by ${worst.toExponential(1)}, jump ${jump.toExponential(1)}`);
}

// the tiling: a point on an outer edge, reached from the two sides of its
// cut, lands where some neighbouring copy carries one image onto the other
for (const layout of Object.keys(S.LAYOUTS)) {
  const t = S.tiles(layout, 1).filter((q) => q.i || q.j);
  const fr = S.frame(0, 90, 0);
  const cuts = layout === "pair" ? [[0, 1]] : [[45, -1], [135, -1], [-135, -1], [-45, -1]];
  let worst = 0, n = 0;
  const sample = [];
  if (layout === "pair") {
    // the outer edges are the equator: from both hemispheres
    for (let lon = -175; lon < 180; lon += 10) if (Math.abs(((lon % 90) + 90) % 90 - 45) > 1) sample.push([[lon, 1e-9], [lon, -1e-9]]);
  } else {
    for (const [lon] of cuts) for (let lat = -85; lat < -1; lat += 6) sample.push([[lon - 1e-9, lat], [lon + 1e-9, lat]]);
  }
  for (const [a, b] of sample) {
    const pa = S.project(a[0], a[1], { layout, square: false, fr }).flat, pb = S.project(b[0], b[1], { layout, square: false, fr }).flat;
    if (dist(pa, pb) < 1e-6) continue; // an inner hinge, not a seam
    const best = Math.min(...t.map((q) => dist(S.tilePoint(q, pb), pa)));
    worst = Math.max(worst, best); n++;
  }
  report(n > 0 && worst < 1e-6, `${layout}: tiles meet seam to seam`, `${n} seam points, worst ${worst.toExponential(1)}`);
}

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log("all ok");
