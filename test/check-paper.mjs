// Paper relief (src/core/paper.js): grids, overview choice, windows,
// resampling, the layers of a column, scale factor and nice numbers.
import * as P from "../src/core/paper.js";
import { polarStere } from "../src/core/polarstere.js";

let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL " + msg); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// squares and grids
{
  const b = P.squareBox(100, 200, 50);
  check(b.join() === "75,175,125,225", "square box");
  const v = P.vertexGrid(b, 5);
  check(v.w === 6 && v.dx === 10 && v.dy === -10, "vertex grid");
  check(P.gridXY(v, 0, 0).join() === "75,225" && P.gridXY(v, 5, 5).join() === "125,175", "vertex grid corners on the box");
  const c = P.cellGrid(b, 5);
  check(P.gridXY(c, 0, 0).join() === "80,220", "cell grid centres");
}

// levels: coarsest that is no coarser than wanted
{
  const s = [500, 1000, 2000, 4000];
  check(P.pickLevel(s, 1500) === 1 && P.pickLevel(s, 4000) === 3 && P.pickLevel(s, 100) === 0, "pick level");
}

// pixel windows, clamped and padded, and as a grid
{
  const lv = { x0: 0, y0: 1000, dx: 10, dy: -10, w: 100, h: 100 };
  check(P.pixelWindow(lv, [100, 500, 200, 600], 0).join() === "10,40,20,50", "pixel window");
  check(P.pixelWindow(lv, [-50, 900, 20, 1100], 1).join() === "0,0,3,11", "window clamped");
  check(P.pixelWindow(lv, [2000, 0, 2100, 100]) === null, "window off the image");
  const g = P.windowGrid(lv, [10, 40, 20, 50], 5, 5);
  check(g.x0 === 100 && g.y0 === 600 && g.dx === 20 && g.dy === -20, "window grid");
  check(P.readSize(1000, 500, 256).join() === "256,128" && P.readSize(10, 5, 256).join() === "10,5", "read size");
}

// resample: a plane is a plane, bilinear, and nodata drops out
{
  const g = { x0: 0, y0: 100, dx: 10, dy: -10, w: 10, h: 10, points: false };
  const data = new Float32Array(100);
  for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) {
    const [x, y] = P.gridXY(g, i, j);
    data[j * 10 + i] = 3 * x - 2 * y + 7;
  }
  const out = P.vertexGrid([20, 20, 80, 80], 6);
  const r = P.resample({ data, g }, out);
  let worst = 0;
  for (let j = 0; j < out.h; j++) for (let i = 0; i < out.w; i++) {
    const [x, y] = P.gridXY(out, i, j);
    worst = Math.max(worst, Math.abs(r[j * out.w + i] - (3 * x - 2 * y + 7)));
  }
  check(worst < 1e-3, `plane resampled exactly (${worst})`);
  // through a transform: shift by 10 in x
  const r2 = P.resample({ data, g }, out, (x, y) => [x + 10, y]);
  check(near(r2[0], 3 * 30 - 2 * 80 + 7, 1e-3), "resample through a transform");
  // nodata neighbour drops out of the weights
  const d2 = Float32Array.from(data); d2[0] = -32768;
  const r3 = P.resample({ data: d2, g, nodata: -32768 }, { x0: 6, y0: 94, dx: 1, dy: -1, w: 1, h: 1, points: true });
  check(r3[0] === r3[0] && r3[0] > -1000, "nodata left out");
  const r4 = P.resample({ data, g }, { x0: 500, y0: 500, dx: 1, dy: -1, w: 1, h: 1, points: true });
  check(r4[0] !== r4[0], "off the window is missing");
  // bands
  const rgb = new Float32Array(300).map((_, k) => k % 3);
  const r5 = P.resample({ data: rgb, g, bands: 3 }, P.cellGrid([0, 0, 100, 100], 4));
  check(r5.length === 48 && r5[0] === 0 && r5[1] === 1 && r5[2] === 2, "bands kept apart");
}

// transformBox
{
  const b = P.transformBox([0, 0, 10, 10], (x, y) => [2 * x, y + 5]);
  check(b.join() === "0,5,20,15", "transform box");
}

// fill missing heights with the lowest
{
  const z = Float32Array.from([5, NaN, -3, 2]);
  const s = P.fillMissing(z);
  check(s.lo === -3 && s.hi === 5 && s.missing === 1 && z[1] === -3, "fill missing");
}

// columns: open sea, grounded ice, floating ice, land
{
  const sea0 = P.column(-4000, -4000, false), sea1 = P.column(-4000, -4000, true);
  check(sea0.r === -4000 && sea0.w === -4000 && sea0.t === -4000, "sea left out");
  check(sea1.w === 0 && sea1.t === 0, "sea filled to sea level");
  const grounded = P.column(2500, 300);
  check(grounded.r === 300 && grounded.w === 300 && grounded.t === 2500 && !grounded.float, "grounded ice");
  const shelf = P.column(50, -800);
  check(shelf.float && near(shelf.w, -50 * P.DRAFT, 1e-9) && shelf.w > -800 && shelf.t === 50, "ice shelf floats");
  const thick = P.column(100, -300);
  check(!thick.float && thick.w === -300, "ice too thick to float is grounded");
  const land = P.column(800, 800, true);
  check(land.r === 800 && land.w === 800 && land.t === 800, "bare land");
  check(near(P.DRAFT, 917 / 110, 1e-12), "draft ratio");
}

// scale factor of IBCSO's polar stereographic: 1 at 65 S, more nearer the equator
{
  const ps = polarStere("EPSG:9354");
  const inv = (x, y) => ps.inverse(x, y);
  const [x65, y65] = ps.forward(30, -65), [x50, y50] = ps.forward(30, -50), [x80, y80] = ps.forward(30, -80);
  const k65 = P.scaleFactor(inv, x65, y65), k50 = P.scaleFactor(inv, x50, y50), k80 = P.scaleFactor(inv, x80, y80);
  check(near(k65, 1, 2e-4), `k at 65 S ${k65}`);
  check(near(k50, ps.k(-50), 1e-3) && k50 > 1, `k at 50 S ${k50} vs ${ps.k(-50)}`);
  check(near(k80, ps.k(-80), 1e-3) && k80 < 1, `k at 80 S ${k80} vs ${ps.k(-80)}`);
}

// nice numbers
{
  check(P.nice125(730) === 500 && P.nice125(0.03) === 0.02 && P.nice125(730, true) === 1000, "nice 1-2-5");
  check(P.autoExaggeration(7000, 800000) === 5 && P.autoExaggeration(1e6, 100) === 1, "auto exaggeration");
  check(P.contourInterval(7000) === 500 && P.contourInterval(1200) === 50, "contour interval");
  const sb = P.scaleBar(800000, 1.05);
  check(sb.m === 200000 && near(sb.map, 210000, 1e-6), "scale bar in ground metres");
  check(P.fmtLength(200000) === "200 km" && P.fmtLength(250) === "250 m", "lengths");
  check(P.meshCells(800000, 500) === 512 && P.meshCells(10000, 500) === 64 && P.meshCells(100000, 500) === 200, "mesh cells");
}

// web mercator tiles: zoom, range and mosaic grid
{
  // zoom 0 is one 256 px tile over 2 * MERC_HALF metres
  check(P.mercZoom(2 * P.MERC_HALF / 256, 0) === 0 && P.mercZoom(2 * P.MERC_HALF / 512, 0) === 1, "merc zoom at the equator");
  // at 60 degrees a pixel covers half the ground, so one zoom less
  check(P.mercZoom(2 * P.MERC_HALF / 1024, 60) === 1, "merc zoom with latitude");
  check(P.mercZoom(0.001, 0, 0, 18) === 18, "merc zoom capped");
  const r = P.mercTiles([-1, -1, 1, 1], 1);
  check(r.tx0 === 0 && r.tx1 === 1 && r.ty0 === 0 && r.ty1 === 1 && P.tileCount(r) === 4, "merc tiles about the origin");
  const g = P.mercGrid({ z: 2, tx0: 1, tx1: 2, ty0: 3, ty1: 3 });
  check(g.w === 512 && g.h === 256 && g.x0 === -P.MERC_HALF / 2 && Math.abs(g.y0 + P.MERC_HALF / 2) < 1e-6 && g.dy < 0, "merc mosaic grid");
}

if (fails) { console.log(`check-paper: ${fails} failed`); process.exit(1); }
console.log("check-paper: ok");
