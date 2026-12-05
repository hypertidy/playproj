// Grid references (src/core/gridref.js) against PROJ
// (test/fixtures/gridref-proj.json, from test/make-gridref-fixture.py):
// point scale, grid convergence and the false origins, then the short
// references, the street-directory pages and the digits on their own.
import fs from "fs";
import * as G from "../src/core/gridref.js";
import * as M from "../src/core/mgrs.js";
import { STATIONS, geodetic } from "../src/core/station.js";

const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/gridref-proj.json", import.meta.url)));
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL " + msg); } };

let dk = 0, dc = 0, dxy = 0;
for (const p of fx.points) {
  const [lon, lat] = p.ll;
  const u = M.toUTM(lon, lat, p.zone, lat < 0);
  dxy = Math.max(dxy, Math.hypot(u.e - p.e, u.n - p.n));
  const s = G.scaleAndConvergence(lon, lat, p.zone);
  dk = Math.max(dk, Math.abs(s.k - p.k));
  // PROJ's meridian convergence is the angle the other way round
  dc = Math.max(dc, Math.abs(s.conv + p.conv));
}
check(dxy < 1e-3, `UTM off PROJ by ${dxy} m`);
check(dk < 1e-7, `point scale off PROJ by ${dk}`);
check(dc < 1e-6, `convergence off PROJ by ${dc} degrees`);
console.log(`${fx.points.length} points: UTM ${dxy.toExponential(1)} m, k ${dk.toExponential(1)}, convergence ${dc.toExponential(1)} deg from PROJ`);

for (const o of fx.origins) {
  const [lon, lat] = G.falseOrigin(o.zone, o.south);
  const dl = Math.abs(((lon - o.ll[0] + 540) % 360) - 180);
  check(dl < 1e-7 && Math.abs(lat - o.ll[1]) < 1e-7, `zone ${o.zone}${o.south ? "S" : "N"} origin ${lon},${lat} vs ${o.ll}`);
}

// Fern Tree
const d = G.describe(147.2625, -42.9216);
check(d.zone === 55 && d.south && d.gzd === "55G" && d.square === "EN", `Fern Tree zone ${d.gzd} ${d.square}`);
check(d.mgrs === "55G EN 21423 47857", `Fern Tree MGRS ${d.mgrs}`);
check(d.six.join("") === "214478" && d.eight.join("") === "21424785", `Fern Tree refs ${d.six} ${d.eight}`);
check(d.atlas.page === 256 && d.atlas.letter === "C" && d.atlas.number === 5, `Fern Tree atlas ${d.atlas.page} ${d.atlas.letter}${d.atlas.number}`);
check(Math.abs(d.fromCM - 21423.13) < 0.01 && Math.abs(d.fromEquator - 4752142.09) < 0.01, `Fern Tree offsets ${d.fromCM} ${d.fromEquator}`);
const pg = G.atlasPage(256, d.e, d.n);
check(pg.west === d.atlas.west && pg.north === d.atlas.north, "atlasPage disagrees with atlas");
check(d.e >= d.atlas.west && d.e < d.atlas.east && d.n <= d.atlas.north && d.n > d.atlas.south, "point off its page");

// every point on its page and square, pages numbered 1-500 in each 100 km square
for (let i = 0; i < 2000; i++) {
  const e = 166000 + Math.random() * 668000, n = Math.random() * 1e7;
  const a = G.atlas(e, n);
  check(a.page >= 1 && a.page <= 500, `page ${a.page}`);
  check(e >= a.squareWest && e < a.squareWest + 500 && n <= a.squareNorth && n > a.squareNorth - 500 - 1e-9, `square at ${e},${n}`);
}

// digits
const s = G.splitDigits(5247857.91);
check(s.hundredKm === "52" && s.km === "47" && s.hundredM === "8" && s.tenM === "5" && s.m === "7", `split ${JSON.stringify(s)}`);
check(G.splitDigits(521423).hundredKm === "5", "split easting");

// geometry: the south pole and the true-scale lines
check(Math.abs(G.poleNorthing(true) - 2035.0571) < 1e-3, `pole northing ${G.poleNorthing(true)}`);
const off = G.trueScaleOffset(-42.9);
check(off > 179000 && off < 182000, `true scale at ${off} m from the central meridian`);
check(Math.abs(G.zoneWidth(0) - 667956) < 100, `zone width at the equator ${G.zoneWidth(0)}`);

// a street index: a line over the edge between pages 267 and 268 (zone 49, Carnarvon)
const [line] = G.streetIndex([{ name: "Edge Street", xy: [767900, 7245200, 768200, 7245200] }]);
check(line.pages.join() === "267,268" && G.formatSquares(line.squares) === "267 H10; 268 A10", `edge street ${G.formatSquares(line.squares)}`);
check(Math.abs(line.length - 300) < 1e-6 && line.ref.page === 268 && Math.abs(line.ref.length - 200) < 1e-6, `edge street ref ${line.ref.page} ${line.ref.length}`);
const near = G.nearestStreet([{ name: "A", xy: [0, 0, 100, 0] }, { name: "B", xy: [0, 50, 100, 50] }], 50, 30);
check(near.name === "B" && Math.abs(near.distance - 20) < 1e-9, `nearest street ${JSON.stringify(near)}`);
const corner = G.nearestPageCorner(768441, 7245298);
check(corner.e === 768000 && corner.n === 7245000 && corner.pages.join() === "267,268,292,293", `page corner ${JSON.stringify(corner)}`);

// Carnarvon's streets (data/carnarvon-streets.json, OpenStreetMap): the pin is on Robinson Street,
// Map 268 A10, and Casey is down the same zone, in 49D
const town = JSON.parse(fs.readFileSync(new URL("../data/carnarvon-streets.json", import.meta.url)));
const streets = town.street.map(([name, , ll]) => {
  const xy = [];
  for (let k = 0; k < ll.length; k += 2) { const u = M.toUTM(ll[k], ll[k + 1], 49, true); xy.push(u.e, u.n); }
  return { name, xy };
});
const cv = G.describe(113.6571, -24.8838), idx = G.streetIndex(streets);
check(cv.zone === 49 && cv.south && cv.atlas.page === 268 && cv.atlas.letter + cv.atlas.number === "A10", `Carnarvon ${cv.gzd} ${cv.atlas.page} ${cv.atlas.letter}${cv.atlas.number}`);
check(G.nearestStreet(streets, cv.e, cv.n).name === "Robinson Street", "Carnarvon's pin off Robinson Street");
const rob = idx.find((r) => r.name === "Robinson Street");
check(idx.length > 150 && rob && rob.pages.join() === "268,269" && rob.squares.every((q) => q.length >= 0), `Carnarvon index ${idx.length}, Robinson ${rob && rob.pages}`);
check(idx.every((r) => r.squares.some((q) => q === r.ref)), "an index ref not among its squares");
const casey = G.describe(110.5269, -66.2823);
check(casey.zone === 49 && casey.gzd === "49D" && casey.square === "DG" && Math.abs(G.zoneWidth(-66.2823) - 269e3) < 1e3, `Casey ${casey.mgrs}`);

// the AADC's station maps (data/aadc-<station>.json, from test/make-aadc-map.py): each on its
// station's own UTM zone with north up, the pin on its building, the station (station.js) on
// the map, the map's red meridian and parallel ticks (measured on the 250 dpi render; Davis's
// map has none) where this projection puts them, and the IGS position of each station's ARGN
// receiver inside the map's antenna symbol (its pixel bounds, measured the same way)
// (ticks in arc-seconds: 397875 is 110 31'15" E, -238610 is 66 16'50" S)
const MAPS = {
  casey: { zone: 49, size: [773, 473], pin: [110.52664, -66.28258],
    meridians: [[397875, 178.5], [397890, 835.5], [397905, 1493.5], [397920, 2150.5]], parallels: [[-238610, 157.5]],
    symbol: [6, 12, 1263, 1281] },
  davis: { zone: 43, size: [731, 447], pin: [77.96732, -68.57704], meridians: [], parallels: [],
    symbol: [2070, 2076, 1182, 1200] },
  mawson: { zone: 41, size: [560, 744], pin: [62.87426, -67.60326],
    meridians: [[226340, 632.5], [226360, 1407.5]], parallels: [[-243360, 402.5], [-243370, 1418.5], [-243380, 2434]],
    symbol: [423, 429, 2138, 2157] }
};
for (const [key, t] of Object.entries(MAPS)) {
  const m = JSON.parse(fs.readFileSync(new URL(`../data/aadc-${key}.json`, import.meta.url)));
  const [x0, dx, rx, y0, ry, dy] = m.transform, det = dx * dy - rx * ry;
  const toPx = (e, n) => [((e - x0) * dy - (n - y0) * rx) / det, ((n - y0) * dx - (e - x0) * ry) / det];
  const toEN = (i, j) => [x0 + i * dx + j * rx, y0 + i * ry + j * dy];
  check(m.crs === `EPSG:${32700 + t.zone}` && Math.abs(rx / dx) < 1e-3 && Math.abs(ry / dy) < 1e-3, `${key} map not north up on ${t.zone}S: ${m.crs}`);
  const fw = m.width * dx, fh = -m.height * dy;
  check(Math.abs(fw - t.size[0]) < 2 && Math.abs(fh - t.size[1]) < 2, `${key} map frame ${fw} x ${fh} m`);
  const pin = G.describe(...t.pin);
  check(pin.zone === t.zone && Math.hypot(pin.e - m.pin[1], pin.n - m.pin[2]) < 2, `${key} pin ${pin.e},${pin.n} vs ${m.pin}`);
  const st = STATIONS[key], u = M.toUTM(st.lon, st.lat, t.zone, true), [si, sj] = toPx(u.e, u.n);
  check(si > 0 && si < m.width && sj > 0 && sj < m.height, `${key} (station.js) off its map`);
  // a meridian's column on the top row, and a parallel's row on the right edge
  for (const [sec, col] of t.meridians) {
    let i = col;
    for (let it = 0; it < 20; it++) { const [, lat] = M.fromUTM(t.zone, true, ...toEN(i, 0)); const v = M.toUTM(sec / 3600, lat, t.zone, true); i = toPx(v.e, v.n)[0]; }
    check(Math.abs(i - col) < 2, `${key} ${sec}" E is ${(i - col).toFixed(1)} px off the map's tick`);
  }
  for (const [sec, row] of t.parallels) {
    let j = row;
    for (let it = 0; it < 20; it++) { const [lon] = M.fromUTM(t.zone, true, ...toEN(m.width - 1, j)); const v = M.toUTM(lon, sec / 3600, t.zone, true); j = toPx(v.e, v.n)[1]; }
    check(Math.abs(j - row) < 2, `${key} ${sec}" N is ${(j - row).toFixed(1)} px off the map's tick`);
  }
  const [glon, glat] = geodetic(...m.gnss.xyz), g = M.toUTM(glon, glat, t.zone, true), [gi, gj] = toPx(g.e, g.n), [a, b, c, e] = t.symbol;
  check(gi > a - 2 && gi < b + 2 && gj > c - 2 && gj < e + 2, `${key} ${m.gnss.code} at ${gi.toFixed(1)},${gj.toFixed(1)}, off the antenna symbol`);
}

if (fails) { console.log(`${fails} failures`); process.exit(1); }
console.log("gridref ok");
