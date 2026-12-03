// playproj: Grid references
//
// A scrolling explainer. It starts on a street directory page at Fern Tree,
// Tasmania (or wherever the pin is put), and each step asks what one more of
// the numbers means: the kilometre grid, six and eight figures, the 100 km
// square, the central meridian and false easting, the equator and false
// northing, where the zone's 0,0 is, why eastings have six digits and
// northings seven, the 0.9996 scale, the sixty zones and their bands, and
// UPS at the poles. The map is drawn in the pin's own UTM zone (eastings
// and northings are the canvas) until the globe takes over. South of the
// equator, an Antarctic station in the pin's zone gets a step of its own
// on the way down (Casey, from Carnarvon), and from a station the step
// looks north up the zone instead (Carnarvon, from Casey).
//
// The panel's scroll position is a continuous step number: the camera and
// every layer's opacity are interpolated between the steps either side of
// it. The numbers are src/core/gridref.js, on src/core/mgrs.js.
//
// Part 2 follows the pin into a local system where there is one: the
// Tasmanian street atlas and map book (src/core/mapref.js), or Britain's
// National Grid with a made-up London atlas (src/core/osgb.js), or New
// Zealand's NZTM and its Topo50 sheets (src/core/nzgrid.js, LINZ's sheet list).
// In Carnarvon, Western Australia, where no street atlas is published openly,
// it makes the made-up directory's street index from OpenStreetMap's streets.
// At Casey, Davis and Mawson the story starts on the Australian Antarctic Data
// Centre's map of the station, drawn on the station's own UTM zone, and Part 2
// is about that map.

import * as M from "../src/core/mgrs.js";
import * as G from "../src/core/gridref.js";
import { readParams, hashWriter } from "../src/scene/hash.js";
import { shareLinks, isEmbed } from "../src/scene/share.js";
import * as R from "../src/core/mapref.js";
import { shift } from "../src/core/vicgrid.js";
import * as O from "../src/core/osgb.js";
import * as Z from "../src/core/nzgrid.js";
import { STATIONS, geodetic } from "../src/core/station.js";
import { loadCoastline } from "./data.js";

const $ = (id) => document.getElementById(id);
const DEG = String.fromCharCode(176);
const D2R = Math.PI / 180;

// colours: one per kind of digit, used for the digits and for the grid
// lines that count them
const C = {
  bg: "#05070d", sea: "#081224", coast: "rgba(215,236,255,0.75)", grat: "rgba(140,196,255,0.22)",
  hk: "#ff9f43", km: "#4dd2ff", hm: "#7bed9f", tm: "#ffd34d", m: "#c9a0ff",
  cm: "#4dd2ff", edge: "#ff7ab8", equator: "#ffd34d", origin: "#ffffff", pin: "#ff4757", ink: "#eef3fa", muted: "#9aa7ba",
  atlas: "#2b2f8f", atlasInk: "#1b1f6b"
};
const SPACING_COLOUR = { 1e6: "#ff6b6b", 1e5: C.hk, 1e4: C.km, 1e3: C.km, 100: C.hm, 10: C.tm, 1: C.m };

const PLACES = [
  ["Fern Tree, Tasmania", 147.2625, -42.9216],
  ["Hobart GPO, Tasmania", 147.3272, -42.8821],
  ["Carnarvon, Western Australia", 113.6571, -24.8838],
  ["Casey station, Antarctica", 110.52664, -66.28258],
  ["Davis station, Antarctica", 77.96732, -68.57704],
  ["Mawson station, Antarctica", 62.87426, -67.60326],
  ["Atlas Cove, Heard Island", 73.3917, -53.0192],
  ["Port Mathurin, Rodrigues", 63.4167, -19.6833],
  ["Quito, Ecuador", -78.4678, -0.1807],
  ["Greenwich, England", -0.0015, 51.4779],
  ["Wellington, New Zealand", 174.7762, -41.2865],
  ["Tromso, Norway", 18.9553, 69.6496]
];

// places up the zone from an Antarctic station, for the same-zone step looking north
const TOWNS = [
  { name: "Carnarvon", region: "Western Australia", via: "across the Southern and Indian Oceans", lon: 113.6571, lat: -24.8838 },
  { name: "Atlas Cove", region: "Heard Island", via: "across the Southern Ocean", lon: 73.3917, lat: -53.0192,
    about: "where ANARE kept a station from 1947 to 1955" },
  { name: "Port Mathurin", region: "Rodrigues", via: "across the Southern and Indian Oceans", lon: 63.4167, lat: -19.6833,
    about: "the island's main town" }
];
// what the page says about each AADC station map beyond its numbers
const STATION_NOTES = {
  casey: {
    pin: "where the station lives", left: "Its legend and the Casey Wharf inset are left off.",
    aside: `The AADC's older map of the station's search zones (2008, Map Catalogue No. 13520) printed this grid on the page
      every 50 m, the way a topographic map prints its kilometre lines.`
  },
  // the map labels its meridians but draws no ticks; its labels are 180 m apart, centre to
  // centre (measured on the image), where 15" of longitude is 170 m
  davis: { labels: 180 },
  mawson: { pin: "where the station lives" }
};
// a place's "lon,lat" in PLACES, by the start of its name
const placeOf = (name) => { const p = PLACES.find((q) => q[0].startsWith(name)); return p ? `${p[1]},${p[2]}` : null; };

// ---------------------------------------------------------------- state

const defaults = { s: 0, at: "" };
const state = { ...defaults };
function readHash() { readParams(state, defaults, { at: String, s: (r) => Math.max(0, Math.floor(+r) || 0) }); }
readHash();
const writeHash = hashWriter(state, defaults);

function placeFromState() {
  const v = state.at.split(",").map(Number);
  if (v.length === 2 && v.every(isFinite) && v[1] > -80 && v[1] < 84) {
    const hit = PLACES.find((p) => Math.abs(p[1] - v[0]) < 1e-5 && Math.abs(p[2] - v[1]) < 1e-5);
    return { name: hit ? hit[0].split(",")[0] : "the pin", full: hit ? hit[0] : "the pin", lon: v[0], lat: v[1] };
  }
  const [full, lon, lat] = PLACES[0];
  return { name: full.split(",")[0], full, lon, lat };
}

let P = null, D = null, zone = 55, south = true, lon0 = 147, STEPS = [];
// the Tasmanian street atlas and map book (theLIST), and the pin's place in them
let MR = null, T = null;
// the pin on the British National Grid, and its page in the made-up London atlas
let U = null;
// the pin on NZTM2000 and its Topo50 sheet (the LINZ sheet list: NZD)
let NZ = null, NZD = null;
// a town's streets (data/carnarvon-streets.json, from OpenStreetMap), the
// pin's place among them, and the street picked in the index
let TS = null, SX = null, pick = null;
// the Antarctic station down the pin's zone (or, from a station, the town up it)
let STN = null;
// the AADC's station maps (data/aadc-<station>.json and .webp), and the one
// under the pin with the pin's place on it
let AM = [], CA = null;
let fwd = null, inv = null;

function setPlace() {
  P = placeFromState();
  D = G.describe(P.lon, P.lat);
  zone = D.zone; south = D.south; lon0 = D.lon0;
  fwd = (lon, lat) => { const [x, y] = M.tmerc(lon, lat, lon0); return [x + 5e5, south ? y + 1e7 : y]; };
  inv = (E, N) => M.tmercInverse(E - 5e5, south ? N - 1e7 : N, lon0);
  coastZone = null;
  T = null;
  if (MR && zone === 55 && south) {
    // the books are on GDA94: take the pin there, and keep the offset to draw their frames on this GDA2020 grid
    const [l94, p94] = shift(P.lon, P.lat, "GDA2020", "GDA94");
    const u = M.toUTM(l94, p94, 55, true);
    const hits = R.locate(MR, u.e, u.n);
    const sa = hits.find((h) => h.book === "SA" && h.square) || null, mb = hits.find((h) => h.book === "MB") || null;
    if (sa || mb) T = { e94: u.e, n94: u.n, dE: D.e - u.e, dN: D.n - u.n, sa, mb, hits };
  }
  U = null;
  if (!T && O.inGB(P.lon, P.lat)) {
    const os = O.describe(P.lon, P.lat);
    if (os) U = { os, page: O.countyPage(os.e, os.n) };
  }
  NZ = null;
  if (!T && !U && NZD && Z.inNZ(P.lon, P.lat)) {
    const nz = Z.describe(P.lon, P.lat), sh = nz.sheet && NZD.has.has(nz.sheet.code) ? nz.sheet : null;
    NZ = { nz, sheet: sh, name: sh ? NZD.names[sh.code] || "" : "" };
  }
  SX = null;
  const bb = TS && TS.bbox;
  if (!T && !U && !NZ && bb && P.lon > bb[0] && P.lon < bb[2] && P.lat > bb[1] && P.lat < bb[3]) {
    const streets = TS.street.map(([name, hw, ll]) => {
      const xy = new Float64Array(ll.length);
      for (let k = 0; k < ll.length; k += 2) { const [E, N] = fwd(ll[k], ll[k + 1]); xy[k] = E; xy[k + 1] = N; }
      return { name, hw, xy };
    });
    const index = G.streetIndex(streets), byName = new Map(index.map((r) => [r.name, r]));
    const near = G.nearestStreet(streets, D.e, D.n);
    const corner = G.nearestPageCorner(D.e, D.n), crossing = streets.filter((s) => byName.get(s.name).pages.length > 1);
    const atCorner = G.nearestStreet(crossing, corner.e, corner.n);
    SX = { town: TS.town.split(",")[0], streets, index, byName, near: near && near.distance < 150 ? byName.get(near.name) : null, corner, atCorner: atCorner && byName.get(atCorner.name) };
  }
  pick = SX && SX.near ? SX.near.name : SX ? SX.index[0].name : null;
  STN = null;
  if (south && P.lat < -60) {
    const s = TOWNS.find((q) => M.zoneOf(q.lon, q.lat) === zone);
    if (s) STN = { ...s, town: true, d: G.describe(s.lon, s.lat) };
  } else if (south) for (const s of Object.values(STATIONS)) {
    if (!(s.lat > -80) || M.zoneOf(s.lon, s.lat) !== zone) continue;
    const d = G.describe(s.lon, s.lat);
    if (Math.hypot(d.e - D.e, d.n - D.n) > 50e3) { STN = { ...s, d }; break; }
  }
  CA = null;
  if (south) for (const m of AM) {
    if (Number(m.crs.split(":")[1]) - 32700 !== zone) continue;
    const f = mapFrame(m);
    if (D.e > f.E0 - 3000 && D.e < f.E1 + 3000 && D.n > f.N0 - 3000 && D.n < f.N1 + 3000) {
      CA = { m, frame: f, name: STATIONS[m.station].name, note: STATION_NOTES[m.station] || {}, atPin: Math.hypot(D.e - m.pin[1], D.n - m.pin[2]) < 40 };
      if (!m.img) { m.img = new Image(); m.img.onload = schedule; m.img.src = new URL(`../data/${m.image}`, import.meta.url); }
      break;
    }
  }
  STEPS = buildSteps();
  renderSteps();
  renderRefbar();
}

// ---------------------------------------------------------------- formatting

const grp = (v) => String(Math.floor(Math.abs(v))).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
const ns = (v) => (v < 0 ? "-" : "") + grp(v);
const fmtLat = (lat, d = 2) => `${Math.abs(lat).toFixed(d)}${DEG}${lat < 0 ? "S" : "N"}`;
const fmtLon = (lon, d = 2) => { lon = ((lon + 540) % 360) - 180; return `${Math.abs(lon).toFixed(d)}${DEG}${lon < 0 ? "W" : "E"}`; };
const lonName = (lon) => fmtLon(lon, 0);

// an easting or northing as coloured digit spans
function digitSpans(v) {
  const s = G.splitDigits(v);
  const head = s.hundredKm ? `<i class="d-hk">${s.hundredKm}</i>` : "";
  return `${head}<i class="d-km">${s.km}</i><i class="d-hm">${s.hundredM}</i><i class="d-tm">${s.tenM}</i><i class="d-m">${s.m}</i>`;
}
function shortSpans(parts) {
  const cls = ["d-km", "d-km", "d-hm", "d-tm", "d-m"];
  return parts.map((p) => [...p].map((c, i) => `<i class="${cls[i]}">${c}</i>`).join("")).join(" ");
}

// ---------------------------------------------------------------- the steps
//
// Each step has a title and text, a camera ({ E, N, span } on the zone's
// plane, span in metres across the smaller side, or { globe: [lon, lat],
// zoom } for the globe), the opacity of each layer, the refbar rows it shows
// and the digit classes it lights.

function buildSteps() {
  const d = D, a = d.atlas, nm = P.name;
  const pageC = [(a.west + a.east) / 2, (a.north + a.south) / 2];
  const sq100 = [Math.floor(d.e / 100) * 100 + 50, Math.floor(d.n / 100) * 100 + 50];
  const sq10 = [Math.floor(d.e / 10) * 10 + 5, Math.floor(d.n / 10) * 10 + 5];
  const eq = south ? 1e7 : 0;
  const fromEq = south ? 1e7 - Math.floor(d.n) : Math.floor(d.n);
  const edgeEq = G.zoneWidth(0) / 2, widthHere = G.zoneWidth(P.lat);
  // the zone's nearer edge, for a pin close to it (Davis is 1.3 km from 78E)
  const edgeSide = d.fromCM >= 0 ? "east" : "west", edgeLon = lon0 + (d.fromCM >= 0 ? 3 : -3);
  const edgeZone = d.fromCM >= 0 ? (zone % 60) + 1 : ((zone + 58) % 60) + 1;
  const toEdge = Math.abs(fwd(edgeLon, P.lat)[0] - d.e), edgeNear = toEdge < 1500;
  const kEdge = G.scaleAndConvergence(lon0 + 3, 0, zone).k, off = G.trueScaleOffset(P.lat, zone);
  const poleN = G.poleNorthing(south), [oLon, oLat] = d.origin;
  const aus = south && P.lon > 110 && P.lon < 156 && P.lat > -45;
  const gdaName = aus ? `MGA zone ${zone} (the Map Grid of Australia on GDA2020, EPSG:${7800 + zone})`
    : U || NZ ? `UTM zone ${zone}${south ? "S" : "N"} (EPSG:${d.epsg}), the grid of GPS and military maps; ${U ? "Britain's own National Grid" : "New Zealand's own grid, NZTM,"} comes in Part 2`
    : `UTM zone ${zone}${south ? "S" : "N"} (EPSG:${d.epsg})`;
  const midN = (d.n + eq) / 2;
  const tall = Math.abs(d.n - eq) * 1.25 + 600e3;
  const ppm = (k) => `${k >= 1 ? "+" : "-"}${Math.abs((k - 1) * 1e5).toFixed(0)} cm per km`;
  const band = M.bandRange(d.band);
  const bi = M.BANDS.indexOf(d.band), bandBelow = M.BANDS[bi - 1] || "", bandAbove = M.BANDS[bi + 1] || "";
  const conv = d.conv;
  // the nearer band edge, when the place is close to it
  const toN = band[1] - P.lat, toS = P.lat - band[0], edgeKm = Math.min(toN, toS) * 111.2;
  const edgeBand = toN < toS ? bandAbove : bandBelow;
  const bandNote = aus && zone === 55 && P.lat < -39
    ? ` Tasmania is almost all in 55G; Flinders Island reaches up into 55H, and King Island sits on the 144${DEG}E edge, mostly in 54H.`
    : edgeBand && edgeKm < 200 ? ` ${nm} is about ${grp(edgeKm)} km from ${fmtLat(toN < toS ? band[1] : band[0], 0)}, where ${zone}${edgeBand} begins.` : "";

  const S = [];
  const realCam = T ? bookCam(T.sa ? T.sa.page : T.mb.page) : null;
  if (T) S.push({
    title: T.sa ? T.sa.label : T.mb.label,
    body: `<p>Here is ${P.name}${T.sa ? ` in Tasmania's street atlas: <b>page ${T.sa.square.page}, square ${T.sa.square.col}${T.sa.square.row}</b>,
      written <b>${T.sa.label}</b> on an emergency callout` : ", outside the street atlas's pages"}. The map book, which covers the whole
      state at a smaller scale, has it as <b>${T.mb ? T.mb.label : "nothing"}</b>.</p>
      <p>A page and square find a place the way a row and seat number find a seat, and they only mean something with the book
      in your hand. The numbers in the margin of a topographic map, or on a phone's GPS, mean the same thing anywhere on
      Earth. What are they?</p>
      <p class="hint">Pages and squares from theLIST (the LIST &copy; State of Tasmania). There is more on the two books
      after the grid reference story.</p>`,
    cam: realCam, L: { tiles: 1, real: 1 }, rows: ["atl"], hi: ["atl"], click: true
  });
  else if (CA) {
    const m = CA.m, yr = m.date.slice(0, 4), pin = m.pin[0];
    S.push({
      title: CA.atPin ? `${m.label}: ${pin}` : m.label,
      body: `<p>Here is ${CA.atPin ? `${pin}${CA.note.pin ? `, ${CA.note.pin},` : ""} at ${P.full},` : nm} on the Australian Antarctic Data
        Centre's <i>${m.title}</i> (Map Catalogue No. ${m.catalogue}, ${yr}). A station map finds a building the way a street
        directory finds a street: by name, on a sheet you have in your hand.</p>
        <p>The AADC drew it on <b>WGS 84 / UTM zone ${zone}S</b>, and that is the grid this page draws on, so the map lands here as a
        rectangle without bending. What do the numbers of that grid mean?</p>
        <p class="hint">Map: Australian Antarctic Data Centre, &copy; Commonwealth of Australia ${yr}, CC BY 4.0.${CA.note.left ? ` ${CA.note.left}` : ""}
        There is more on the map after the grid reference story.</p>`,
      cam: mapCam(), L: { tiles: 0.7, aadc: 1 }, rows: ["atl"], hi: ["atl"], click: true
    });
  }
  else S.push({
    title: `Map ${a.page}, square ${a.letter}${a.number}`,
    body: `<p>Here is ${P.full}, the way a street directory shows it: <b>Map ${a.page}, square ${a.letter}${a.number}</b>${SX && SX.near ? `,
      on ${SX.near.name}` : ""}. The page is one sheet of a book, and the letter and number find the square on that sheet, the way a row and
      seat number find a seat.</p>
      <p>That only means something with the book in your hand. The numbers in the margin of a topographic map, or on
      a phone's GPS, mean the same thing anywhere on Earth. What are they?</p>
      <p class="hint">This directory is made up for the page: its sheets are 4 by 5 km cut from the kilometre grid,
      with 500 m squares. Real directories each have their own.${SX ? ` ${SX.town}'s streets are real, from OpenStreetMap,
      and part 2 makes this directory's street index from them.` : ""}</p>`,
    cam: { E: pageC[0] - 700, N: pageC[1] + 300, span: 6400 }, L: { tiles: 1, atlas: 1, pages: 1, near: SX ? 1 : 0 }, rows: ["atl"], hi: ["atl"], click: true
  });
  S.push({
    title: "The kilometre grid",
    body: `<p>Under the page is the national grid, ${gdaName}. Its lines are 1000 m apart, and a topographic map
      labels each one with its two big digits: <b class="c-km">${d.six[0].slice(0, 2)}</b> for the line
      ${grp(Math.floor(d.e / 1000) * 1000)} m east, <b class="c-km">${d.six[1].slice(0, 2)}</b> for
      ${grp(Math.floor(d.n / 1000) * 1000)} m north.</p>
      <p>Read across first, then up ("along the corridor, then up the stairs"): ${nm} is in the square east of line
      ${d.six[0].slice(0, 2)} and north of line ${d.six[1].slice(0, 2)}, the four-figure reference
      <b>${d.six[0].slice(0, 2)}${d.six[1].slice(0, 2)}</b>.</p>
      ${edgeNear ? `<p>The pink line ${(toEdge / 1000).toFixed(1)} km ${edgeSide} is ${lonName(edgeLon)}, the edge of zone ${zone}. Past it
      the national grid is zone ${edgeZone}'s, and every number on this page would be different.</p>` : ""}`,
    cam: { E: d.e, N: d.n, span: 3600 }, L: { tiles: 0.85, atlas: 0.25, grid: 1, edges: edgeNear ? 1 : 0 }, rows: ["atl", "six"], hi: ["d-km"]
  });
  S.push({
    title: "Six figures: 100 metres",
    body: `<p>Cut the kilometre square into tenths: ${nm} is ${d.six[0][2]} tenths across and ${d.six[1][2]} tenths up.
      That is the six-figure reference <b>${shortSpans(d.six)}</b>, a square 100 m on a side.</p>
      <p>The digits are cut off, not rounded, so a reference names the square's south-west corner and everything in
      the square shares it. Six figures repeat every 100 km, so on their own they need the map sheet to go with
      them.</p>`,
    cam: { E: sq100[0], N: sq100[1], span: 520 }, L: { tiles: 0.85, grid: 1, cell100: 1 }, rows: ["six", "eight"], hi: ["d-km", "d-hm"]
  });
  S.push({
    title: "Eight figures: 10 metres",
    body: `<p>Another tenth each way gives eight figures, <b>${shortSpans(d.eight)}</b>, a square 10 m on a side: the
      front of a house. Ten figures, ${d.mgrs.split(" ").slice(2).join(" ")}, name the metre, about as well as a phone
      knows where it is.</p>
      ${aus ? `<p>At this scale the datum shows. GDA2020 and GDA94 coordinates of the same spot differ by about
      1.5 m here: the Australian plate carries the continent north-east by about 7 cm a year, and the two datums
      were fixed 26 years apart.</p>` : `<p>At this scale the datum shows: the same spot has coordinates a metre or
      more apart on datums fixed years apart, because the plates move.</p>`}`,
    cam: { E: sq10[0], N: sq10[1], span: 70 }, L: { tiles: 0.85, grid: 1, cell100: 0.6, cell10: 1 }, rows: ["six", "eight", "mgrs"], hi: ["d-hm", "d-tm", "d-m"]
  });
  S.push({
    title: "The 100 km square",
    body: `<p>Written out in full the coordinates are <b>E ${grp(d.e)}</b> and <b>N ${grp(d.n)}</b>: metres, the whole
      way. The last five digits of each are the place inside a 100 km square (orange lines). The digits in front,
      <b class="c-hk">${G.splitDigits(d.e).hundredKm}</b> and <b class="c-hk">${G.splitDigits(d.n).hundredKm}</b>,
      count whole 100 km.</p>
      <p>A military (MGRS) reference swaps those leading digits for two letters, <b class="c-hk">${d.square}</b>, and
      puts the zone and latitude band in front: <b>${d.mgrs}</b>. The letters repeat, the columns every three
      zones and the rows every 2000 km, so the zone and band are part of the name.</p>
      <p>But ${grp(d.e)} metres east of what? ${grp(d.n)} metres north of what?</p>`,
    cam: { E: d.e, N: d.n, span: 300e3 }, L: { tiles: 0.55, coast: 1, grid: 1, sq100: 1, grat: 0.6 }, rows: ["mgrs", "mga"], hi: ["d-hk"]
  });
  S.push({
    title: `E 500 000 is ${lonName(lon0)}`,
    body: `<p>Step back. The cyan line is the zone's central meridian, ${lonName(lon0)}, and it is the line
      <b>E 500 000</b>. Eastings are metres from it, with 500 000 added: ${nm} is
      <b class="c-km">${grp(d.fromCM)} m ${d.fromCM >= 0 ? "east" : "west"}</b> of ${lonName(lon0)}, so its easting
      is 500 000 ${d.fromCM >= 0 ? "+" : "-"} ${grp(d.fromCM)} = ${grp(d.e)}.</p>
      <p>Zone ${zone} runs from ${lonName(lon0 - 3)} to ${lonName(lon0 + 3)} (pink). Each side of it is another
      zone, with its own central meridian and its own E 500 000. Grid lines are straight; the meridians and
      parallels bend.</p>`,
    cam: { E: 5e5, N: d.n, span: 1000e3 }, L: { tiles: 0.45, coast: 1, grid: 1, grat: 1, cm: 1, edges: 1, offsetE: 1 }, rows: ["mga", "zone"], hi: ["d-e"]
  });
  S.push({
    title: "Why 500 000",
    body: `<p>A zone is 6 degrees of longitude: ${grp(2 * edgeEq / 1000)} km wide at the equator and narrower
      towards the poles (${grp(widthHere / 1000)} km at ${nm}'s latitude). Half the widest zone is
      ${grp(edgeEq)} m, so adding 500 000 m, the <b>false easting</b>, keeps every easting positive.</p>
      <p>On the equator they run from E ${grp(5e5 - edgeEq)} at the zone's west edge to E ${grp(5e5 + edgeEq)} at its
      east edge. Everywhere in a zone, an easting has <b>six digits</b>.</p>`,
    cam: { E: 5e5, N: midN, span: tall }, L: { coast: 1, grid: 1, grat: 0.7, cm: 1, edges: 1, equator: 1, width: 1, offsetE: 1 }, rows: ["mga", "zone"], hi: ["d-e"]
  });
  S.push({
    title: south ? "N 10 000 000 is the equator" : "N 0 is the equator",
    body: south
      ? `<p>Now the northing. In the southern hemisphere the equator (yellow) is <b>N 10 000 000</b>, and northings
        count down from it. ${nm} is <b class="c-km">${grp(fromEq)} m</b> of grid south of the equator:
        10 000 000 - ${grp(fromEq)} = ${grp(d.n)}.</p>
        <p>That ${grp(1e7)}, the <b>false northing</b>, is there so a northing is never negative anywhere south of
        the equator.</p>`
      : `<p>Now the northing. In the northern hemisphere the equator (yellow) is <b>N 0</b>, and the northing is the
        grid distance north of it: ${nm} is <b class="c-km">${grp(d.n)} m</b> north of the equator. There is no false
        northing: nothing north of the equator is negative.</p>
        <p>South of the equator the same zone counts down from 10 000 000 instead, so a southern northing is never
        negative either.</p>`,
    cam: { E: 5e5, N: midN, span: tall }, L: { coast: 1, grid: 1, grat: 0.5, cm: 1, edges: 1, equator: 1, offsetE: 1, offsetN: 1 }, rows: ["mga", "zone"], hi: ["d-n"]
  });
  if (STN) {
    const s = STN.d, fromEqS = 1e7 - Math.floor(s.n), top = 1e7 + 350e3, bottom = Math.min(s.n, d.n) - 1000e3;
    const convEdge = G.scaleAndConvergence(lon0 + 3, STN.lat, zone).conv;
    const go = `<a href="#" data-place="${placeOf(STN.name) || `${STN.lon},${STN.lat}`}">Start the story at ${STN.name}</a>`;
    if (STN.town) S.push({
      title: `${STN.name}, in the same zone`,
      body: `<p>Now turn round. Zone ${zone} runs north from ${nm} ${STN.via} to ${STN.region}, and
        ${STN.name}${STN.about ? `, ${STN.about},` : ""} is in it too: <b>E ${grp(s.e)}, N ${grp(s.n)}</b>, in grid zone <b>${s.gzd}</b>. Its northing is
        10 000 000 - <b class="c-km">${grp(fromEqS)}</b>: ${STN.name} is ${grp(fromEqS / 1000)} km of grid south of the
        equator, and ${grp((s.n - d.n) / 1000)} km of grid north of ${nm}.</p>
        <p>It is the same grid the whole way: the same central meridian, the same E 500 000 and N 10 000 000, the grid lines
        still straight and square. The Earth under it is what changes. Zone ${zone}'s six degrees are
        <b>${grp(G.zoneWidth(STN.lat) / 1000)} km</b> wide at ${STN.name} and ${grp(widthHere / 1000)} km here.
        ${STN.name} is ${grp(Math.abs(s.fromCM) / 1000)} km ${s.fromCM < 0 ? "west" : "east"} of ${lonName(lon0)}${Math.abs(s.fromCM) > 0.35 * G.zoneWidth(STN.lat) ? ", near the zone's edge," : ","}
        where the scale is ${s.k.toFixed(6)}: a kilometre of ground is ${(s.k * 1000).toFixed(1)} m of grid there,
        and ${(d.k * 1000).toFixed(1)} m here.</p>
        <p>Its MGRS reference is <b>${s.mgrs}</b>. ${go}.</p>`,
      cam: { E: 5e5, N: (top + bottom) / 2, span: top - bottom },
      L: { coast: 1, grid: 1, grat: 0.5, cm: 1, edges: 1, equator: 1, station: 1, stationN: 1, stationW: 1 }, rows: ["mga", "stn"], hi: ["d-n"]
    });
    else S.push({
      title: `${STN.name}, in the same zone`,
      body: `<p>Keep counting down. Zone ${zone} carries on south across the ocean to Antarctica, and ${STN.name} station
        is in it too: <b>E ${grp(s.e)}, N ${grp(s.n)}</b>, in grid zone <b>${s.gzd}</b>. Its northing is
        10 000 000 - <b class="c-km">${grp(fromEqS)}</b>: ${STN.name} is ${grp(fromEqS / 1000)} km of grid south of the
        equator, and ${grp((d.n - s.n) / 1000)} km of grid south of ${nm}.</p>
        <p>It is the same grid the whole way: the same central meridian, the same E 500 000 and N 10 000 000, the grid lines
        still straight and square. The Earth under it is what changes. Zone ${zone}'s six degrees are
        <b>${grp(G.zoneWidth(STN.lat) / 1000)} km</b> wide at ${STN.name} (${grp(2 * edgeEq / 1000)} km at the equator), and its
        edge meridians lean ${Math.abs(convEdge).toFixed(1)}${DEG} off the grid lines there, closing in on the pole.
        ${STN.name} is ${grp(Math.abs(s.fromCM) / 1000)} km ${s.fromCM < 0 ? "west" : "east"} of ${lonName(lon0)}, where the
        scale is ${s.k.toFixed(6)}.</p>
        <p>Its MGRS reference is <b>${s.mgrs}</b>. ${go}.</p>`,
      cam: { E: 5e5, N: (top + bottom) / 2, span: top - bottom },
      L: { coast: 1, grid: 1, grat: 0.5, cm: 1, edges: 1, equator: 1, station: 1, stationN: 1, stationW: 1 }, rows: ["mga", "stn"], hi: ["d-n"]
    });
  }
  S.push({
    title: "Where 0,0 really is",
    body: south
      ? `<p>So 0,0 is 500 km of grid west of the central meridian and 10 000 km of grid south of the equator. Keep
        going: the South Pole is at E 500 000, <b>N ${grp(poleN)}</b> (the 0.9996 scale makes the 10 002 km from
        equator to pole ${grp(Math.round(1e7 - poleN))} m of grid), and below it the grid carries on over the other side of the
        Earth.</p>
        <p>Zone ${zone}'s <b>0,0</b> is a real place: ${fmtLat(oLat)} ${fmtLon(oLon)}, on the East Antarctic ice sheet,
        about ${grp((90 + oLat) * 111.2)} km past the pole. Nothing is measured from there; it is only where the
        numbers would run out.</p>
        <p>North of the equator, 0,0 is simply on the equator 500 km west of the central meridian (${fmtLon(G.falseOrigin(zone, false)[0])}
        for zone ${zone}).</p>`
      : `<p>So 0,0 is on the equator, 500 km of grid west of the central meridian: for zone ${zone} that is
        <b>${fmtLon(oLon)} 0${DEG}</b>. It is a real place, and nothing is measured from it; it is only where the
        numbers would run out.</p>
        <p>South of the equator, the same zone's 0,0 is 10 000 km of grid south of the equator: past the South Pole,
        at ${fmtLat(G.falseOrigin(zone, true)[1])} ${fmtLon(G.falseOrigin(zone, true)[0])} on the East Antarctic ice sheet.</p>`,
    cam: south ? { E: 3e5, N: 4.75e6, span: 11.8e6 } : { E: 3e5, N: Math.max(d.n, 3e6) / 2, span: Math.max(d.n, 3e6) * 1.4 },
    L: { coast: 1, grid: 1, grat: 0.5, cm: 1, edges: 1, equator: 1, origin: 1, pole: 1, offsetN: 1, station: 1 }, rows: ["mga"], hi: ["d-e", "d-n"]
  });
  S.push({
    title: "Six digits and seven",
    body: `<p>Eastings stay between about 166 000 and 834 000: six digits. Northings run from 0 to just under
      10 000 000: seven digits. That is why the two numbers are different lengths, and why the leading 100 km
      digits are <b class="c-hk">${G.splitDigits(d.e).hundredKm}</b> for one and
      <b class="c-hk">${G.splitDigits(d.n).hundredKm}</b> for the other.</p>
      <p>The 10 000 000 is not an accident. In 1791 the metre was defined as one ten-millionth of the distance from
      the North Pole to the equator, so the false northing is, nearly, one quadrant of the Earth. The survey that
      fixed the metre came out a little short: the quadrant is 10 001 966 m on today's ellipsoid.</p>`,
    cam: south ? { E: 5e5, N: 5e6, span: 11.2e6 } : { E: 5e5, N: 4.6e6, span: 10.2e6 },
    L: { coast: 1, grid: 1, grat: 0.3, cm: 1, edges: 1, equator: 1, origin: 1, pole: 1, million: 1, station: 1 }, rows: ["mga"], hi: ["d-hk"]
  });
  S.push({
    title: "0.9996",
    body: `<p>One more number hides in every coordinate: the <b>scale factor</b>. A transverse Mercator is true to
      scale only along the line its cylinder touches. UTM shrinks it by 0.9996 so the cylinder cuts the Earth
      instead, along two lines about ${grp(off / 1000)} km either side of the central meridian (dashed). Blue is
      where a grid distance is shorter than the ground, orange where it is longer.</p>
      <p>At ${nm} the scale is <b>${d.k.toFixed(6)}</b>: a kilometre on the ground is ${(d.k * 1000).toFixed(1)} m of
      grid (${ppm(d.k)}). On the zone's edge at the equator it is ${kEdge.toFixed(5)} (${ppm(kEdge)}); without the
      0.9996 that would be ${ppm(kEdge / M.K0)}.</p>
      <p>Grid north is not true north either: here the meridian leans ${Math.abs(conv).toFixed(2)}${DEG}
      ${conv >= 0 ? "east" : "west"} of the grid lines, and the lean grows away from the central meridian.</p>`,
    cam: { E: 5e5, N: d.n, span: 1000e3 }, L: { coast: 1, scale: 1, grid: 0.6, grat: 1, cm: 1, edges: 1 }, rows: ["mga", "scale"], hi: ["kk"]
  });
  S.push({
    title: "Sixty zones",
    body: `<p>UTM is sixty of these transverse Mercators, one for each 6 degrees of longitude, numbered eastward from
      180${DEG}: zone 1 is 180${DEG}W to 174${DEG}W, and zone ${zone} is ${lonName(lon0 - 3)} to ${lonName(lon0 + 3)}.
      Each zone has its own central meridian and E 500 000, and they all share the equator, so the same numbers turn
      up in every zone: without the zone number a coordinate could be in any of sixty places.</p>
      <p>UTM was set up for military mapping after the Second World War. ${aus ? "Australia's national grid has been UTM ever since: the AMG on AGD66, then MGA on GDA94 and GDA2020." : "Most national grids that use it keep the zones and change only the datum."}</p>`,
    cam: { globe: [lon0, south ? -25 : 25], zoom: 0.92 }, L: { zones: 1, bandsLight: 0.5 }, rows: ["zone"], hi: ["d-gzd"]
  });
  S.push({
    title: `Band ${d.band}`,
    body: `<p>MGRS also cuts each zone into bands of 8 degrees of latitude, lettered C to X from 80${DEG}S (no I or O),
      so the bands ${south ? "C to M are south of the equator and N to X north of it" : "N to X are north of the equator and C to M south of it"}.
      A zone number and a band letter make a <b>grid zone</b>: ${nm} is in <b>${d.gzd}</b>, ${fmtLat(band[0], 0)} to
      ${fmtLat(band[1], 0)}${bandBelow ? `, with ${zone}${bandBelow} south of it` : ""}${bandAbove ? ` and ${zone}${bandAbove} north of it` : ""}.
      Its neighbours across the zone edges are ${(zone + 58) % 60 + 1}${d.band} and ${zone % 60 + 1}${d.band}.</p>
      <p>The band adds no digits to the coordinates: it is there so a reference with only the 100 km letters (which repeat
      every 2000 km of northing) can be placed, and so the hemisphere is never in doubt.${bandNote}</p>
      <p class="hint">The only exceptions are far north: 32V widened over south-west Norway, and the X band rearranged around Svalbard.</p>`,
    cam: { globe: [lon0, Math.max(-60, Math.min(60, P.lat * 0.8))], zoom: 2.1 }, L: { zones: 1, bands: 1 }, rows: ["zone"], hi: ["d-gzd"]
  });
  S.push({
    title: "Off the top and bottom: UPS",
    body: `<p>UTM stops at 80${DEG}S and 84${DEG}N. Beyond them the <b>Universal Polar Stereographic</b> grid takes over:
      one plane on each pole, at scale 0.994, with the pole at <b>E 2 000 000, N 2 000 000</b> so that, again,
      nothing is negative. Its grid lines (every 500 km here) are straight on the plane and cross at the pole.</p>
      <p>MGRS letters there are A and B in the south, west and east of Greenwich, and Y and Z in the north.</p>`,
    cam: { globe: [lon0, -90], zoom: 1.5 }, L: { zones: 1, bandsLight: 0.4, ups: 1 }, rows: ["zone"], hi: []
  });
  S.push({
    title: `Back to ${nm}`,
    body: `<p>Here are the numbers again, every one of them now a distance or a name:</p>
      <ul class="decode">
        <li><b>Zone ${zone}</b>: ${lonName(lon0 - 3)} to ${lonName(lon0 + 3)}, central meridian ${lonName(lon0)}; band
          <b>${d.band}</b> is ${fmtLat(band[0], 0)} to ${fmtLat(band[1], 0)}.</li>
        <li><b>E ${grp(d.e)}</b> = 500 000 false easting ${d.fromCM >= 0 ? "+" : "-"} ${grp(d.fromCM)} m
          ${d.fromCM >= 0 ? "east" : "west"} of ${lonName(lon0)}.</li>
        <li><b>N ${grp(d.n)}</b> = ${south ? `10 000 000 false northing - ${grp(fromEq)} m south of the equator` : `${grp(d.n)} m north of the equator`}.</li>
        <li><b>${d.square}</b>: the 100 km square, standing in for the leading ${G.splitDigits(d.e).hundredKm} and ${G.splitDigits(d.n).hundredKm}.</li>
        <li><b>${d.six.join(" ")}</b> and <b>${d.eight.join(" ")}</b>: the 100 m and 10 m squares inside it.</li>
        ${CA ? `<li><b>${CA.m.label}</b>: the AADC's map of ${CA.name}, drawn on this same grid.</li>`
          : `<li><b>${T ? [T.sa && T.sa.label, T.mb && T.mb.label].filter(Boolean).join("</b> and <b>") : `Map ${a.page} ${a.letter}${a.number}`}</b>: a page in a
          book${SX && SX.near ? `, whose index lists ${SX.near.name} at ${SX.near.ref.page} ${SX.near.ref.letter}${SX.near.ref.number}` : ""}.</li>`}
        <li>All of it on a cylinder ${M.K0} the size of the Earth, true to scale ${grp(off / 1000)} km either side of ${lonName(lon0)}.</li>
      </ul>`,
    cam: T ? realCam : CA ? mapCam() : { E: pageC[0] - 700, N: pageC[1] + 300, span: 6400 },
    L: T ? { tiles: 1, real: 1, grid: 0.6 } : CA ? { tiles: 0.7, aadc: 1, grid: 0.6 } : { tiles: 1, atlas: 1, pages: 1, grid: 0.6, near: SX ? 1 : 0 },
    rows: ["atl", "six", "eight", "mgrs", "mga", "zone"], hi: ["all"]
  });
  for (let i = 1; i <= 4; i++) S[i].click = true;
  // in Tasmania, theLIST's own topographic map for the street steps
  if (T) for (const i of [0, 1, 2, 3, S.length - 1]) { const L = S[i].L; if (L.tiles) { L.topo = L.tiles; delete L.tiles; } }
  // at Casey, the AADC's map over the street steps instead of the made-up directory
  if (CA) for (const i of [1, 2, 3]) { const L = S[i].L; L.aadc = 1; delete L.atlas; }
  if (T) S.push(...bookSteps());
  if (U) S.push(...ukSteps());
  if (NZ) S.push(...nzSteps());
  if (SX) S.push(...streetSteps());
  if (CA) S.push(...stationSteps());
  return S;
}

// ---------------------------------------------------------------- the AADC's station maps

// a map's frame: its corners on the grid (it may be turned a hair off grid
// north) and their bounds
function mapFrame(m) {
  const [x0, dx, rx, y0, ry, dy] = m.transform;
  const corners = [[0, 0], [m.width, 0], [m.width, m.height], [0, m.height]].map(([i, j]) => [x0 + i * dx + j * rx, y0 + i * ry + j * dy]);
  const es = corners.map((c) => c[0]), ns = corners.map((c) => c[1]);
  return { corners, E0: Math.min(...es), E1: Math.max(...es), N0: Math.min(...ns), N1: Math.max(...ns) };
}

function mapCam(pad = 1.04) {
  const f = CA.frame;
  return { E: (f.E0 + f.E1) / 2, N: (f.N0 + f.N1) / 2, span: Math.max(f.N1 - f.N0, (f.E1 - f.E0) / 1.15) * pad };
}

// the station's ARGN receiver, from the geocentric X, Y, Z in its IGS site log
function receiver() {
  const g = CA.m.gnss;
  if (!g) return null;
  const [lon, lat] = geodetic(...g.xyz), [e, n] = fwd(lon, lat);
  return { ...g, lon, lat, e, n };
}

function stationSteps() {
  const S = [], nm = P.name, m = CA.m, f = CA.frame, w = f.E1 - f.E0, h = f.N1 - f.N0, conv = D.conv, note = CA.note, stn = CA.name;
  const drift = h * Math.tan(Math.abs(conv) * D2R), convEdge = G.scaleAndConvergence(lon0 + 3, P.lat, zone).conv;
  const half = G.zoneWidth(P.lat) / 2, side = D.fromCM >= 0 ? "east" : "west", edgeLon = lon0 + (D.fromCM >= 0 ? 3 : -3);
  const toEdge = Math.abs(fwd(edgeLon, P.lat)[0] - D.e);
  const link = (name, ll) => `<a href="#" data-place="${ll}">${name}</a>`;
  // the map's first meridians, and how far apart they are here
  const t = m.tick / 3600, lonW = inv(f.E0, f.N1)[0], k0 = Math.ceil(lonW / t);
  const tickM = Math.abs(fwd(P.lon + t, P.lat)[0] - fwd(P.lon, P.lat)[0]);
  S.push({
    part: { title: `Part 2: ${stn}'s map`, hint: `The Australian Antarctic Data Centre's map of ${stn}, on UTM zone ${zone}.` },
    title: "A map drawn on this grid",
    body: `<p>The AADC's map is drawn on WGS 84 / UTM zone ${zone}S (${m.crs}), the grid this page draws ${stn} on, so its frame
      is a rectangle of eastings and northings: E ${grp(f.E0)} to ${grp(f.E1)} and N ${grp(f.N0)} to ${grp(f.N1)}, ${grp(w)} by
      ${grp(h)} m of grid. It lands here as the AADC drew it, with nothing bent. The corners are not whole metres: the frame was
      set round the station, not on the grid lines.</p>
      <p>Web map tiles are drawn in Web Mercator, and this page bends them onto the grid a few triangles at a time. At ${stn}'s
      latitude Web Mercator stretches everything ${(1 / Math.cos(P.lat * D2R)).toFixed(1)} times.</p>
      ${note.aside ? `<p>${note.aside}</p>` : ""}`,
    cam: mapCam(1.3), L: { tiles: 0.5, aadc: 1, frame: 1, grid: 0.8 }, rows: ["atl", "mga"], hi: ["atl"]
  });
  const ticks = note.labels
    ? `<p>The map's arrow points to true north (TN). Its red labels along the top name meridians every ${m.tick} seconds, but the
      map draws no ticks, and its labels are spread wide: they are about ${note.labels} m apart, where ${m.tick} seconds of
      longitude is ${grp(tickM)} m here. The white lines are the meridians themselves, worked out by this page from its own
      projection. The frame, and the grid lines (the cyan one runs through the pin), point to grid north.</p>`
    : `<p>The map's arrow points to true north (TN), and its red ticks along the top mark meridians every ${m.tick} seconds:
      ${dms(k0 * t)}, ${dms((k0 + 1) * t)} and so on. The white lines are those meridians, worked out by this page from its
      own projection, and they land on the AADC's ticks. Its frame, and the grid lines (the cyan one runs through the pin),
      point to grid north.</p>`;
  const other = edgeLon > lon0 ? (zone % 60) + 1 : ((zone + 58) % 60) + 1, there = M.toUTM(P.lon, P.lat, other, true);
  S.push({
    title: "True north and grid north",
    body: `${ticks}
      <p>At ${nm} the meridians lean <b>${Math.abs(conv).toFixed(2)}${DEG} ${conv >= 0 ? "east" : "west"}</b> of grid north. That is
      ${drift.toFixed(1)} m over the map's ${grp(h)} m of height, ${drift < 5 ? "a few pixels here" : "plain to see here"}.</p>
      <p>${Math.abs(D.fromCM) < half / 2
        ? `The lean is small because ${stn} is only ${grp(Math.abs(D.fromCM) / 1000)} km from ${lonName(lon0)}. It grows towards the
          zone's edges, ${grp(half / 1000)} km either side at this latitude, where it reaches ${Math.abs(convEdge).toFixed(1)}${DEG}.`
        : `The lean is large because ${stn} is ${grp(Math.abs(D.fromCM) / 1000)} km ${side} of ${lonName(lon0)}, out near the zone's
          ${side} edge, which is ${grp(half / 1000)} km from the central meridian at this latitude.`}
      The scale here is ${D.k.toFixed(6)}: a 200 m walk on the ground is ${(200 * D.k).toFixed(2)} m of grid.</p>
      ${toEdge < 10e3 ? `<p>${lonName(edgeLon)}, the zone's ${side} edge, is only ${(toEdge / 1000).toFixed(1)} km ${side} of the pin. Past it
      the national grid is zone ${other}'s, where ${CA.atPin ? m.pin[0] : nm} would be E ${grp(there.e)}, N ${grp(there.n)}. The
      AADC keeps all of ${stn} on zone ${zone}, and so does this page.</p>` : ""}`,
    cam: mapCam(1.2), L: { tiles: 0.3, aadc: 0.8, grid: 0.6, meridian: 1 }, rows: ["mga", "scale"], hi: ["kk"]
  });
  const g = receiver();
  if (g) S.push({
    title: "A receiver that knows where it is",
    body: `<p>The blue symbol is ${stn}'s receiver in the Australian Regional GNSS Network, ${g.code}: a GPS antenna on a fixed
      mount, tracking satellites all day, every day. Its <a href="${g.log}">site log</a> at the International GNSS Service gives the
      antenna's position as ${["X", "Y", "Z"].map((a, k) => `${a} ${g.xyz[k] < 0 ? "-" : ""}${grp(Math.abs(g.xyz[k]))}`).join(", ")} m from the centre of the Earth.</p>
      <p>That is ${Math.abs(g.lat).toFixed(5)}${DEG}S ${g.lon.toFixed(5)}${DEG}E, or <b>E ${grp(g.e)}, N ${grp(g.n)}</b> on zone ${zone}.
      The ring is drawn there by this page, from those three numbers alone, and the AADC's symbol is inside it: two routes to the
      same grid that agree to about a metre.</p>`,
    cam: { E: g.e, N: g.n, span: 160 }, L: { tiles: 0.3, aadc: 1, grid: 0.5, gnss: 1 }, rows: ["mga"], hi: ["d-e"]
  });
  const others = ["casey", "davis", "mawson"].filter((k) => k !== m.station).map((k) => STATIONS[k])
    .map((s) => ({ ...s, z: M.zoneOf(s.lon, s.lat), g: G.describe(s.lon, s.lat).gzd, dir: s.lon < P.lon ? "west" : "east" }))
    .sort((a, b) => Math.abs(a.lon - P.lon) - Math.abs(b.lon - P.lon));
  const up = STN && STN.town ? `, or go back up zone ${zone} to ${link(STN.name, placeOf(STN.name) || `${STN.lon},${STN.lat}`)}` : "";
  S.push({
    title: "Other stations, other zones",
    body: `<p>Each station sits in its own zone. ${nm} is in <b>${D.gzd}</b>;
      ${others.map((s, i) => `${s.name}, ${i && s.dir === others[0].dir ? `further ${s.dir}` : `to the ${s.dir}`}, is in ${s.g}, with E 500 000 on ${lonName(M.centralMeridian(s.z))}`).join(", and ")}.
      The AADC draws each station's map on its own zone's grid. The same numbers name a different place in each zone, so a
      station's grid reference needs its zone with it.</p>
      <p>Start the story at ${others.map((s) => link(s.name, placeOf(s.name) || `${s.lon},${s.lat}`)).join(" or ")}${up}. The
      <a href="./aatgrid.html">AAT grid</a> page tiles the Australian Antarctic Territory across these zones.</p>`,
    cam: { globe: [90, -70], zoom: 1.8 }, L: { zones: 1, bandsLight: 0.4, stations: 1 }, rows: ["zone"], hi: ["d-gzd"]
  });
  return S;
}

// the AADC's map, placed by its own geotransform (it is on this grid already),
// with any parts that are not this map (Casey's legend and wharf inset) left out
function drawAADC(ctx, v, dpr) {
  const m = CA.m, img = m.img;
  if (!img || !img.complete || !img.naturalWidth) return;
  const [x0, dx, rx, y0, ry, dy] = m.transform, s = v.s;
  ctx.save();
  ctx.setTransform(dpr * dx * s, -dpr * ry * s, dpr * rx * s, -dpr * dy * s, dpr * (v.w / 2 + (x0 - v.cam.E) * s), dpr * (v.h / 2 - (y0 - v.cam.N) * s));
  ctx.beginPath(); ctx.rect(0, 0, m.width, m.height);
  for (const [i0, j0, i1, j1] of m.hide) ctx.rect(i0, j0, i1 - i0, j1 - j0);
  ctx.clip("evenodd");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, m.width, m.height);
  ctx.restore();
}
function drawFrame(ctx, v) {
  const c = CA.frame.corners.map(([e, n]) => v.px(e, n));
  ctx.strokeStyle = C.tm; ctx.lineWidth = 2.5;
  ctx.beginPath(); c.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke();
  const [tl, , br] = CA.frame.corners;
  label(ctx, `E ${grp(tl[0])}, N ${grp(tl[1])}`, c[0][0], c[0][1] - 12, { size: 13, bold: true, color: C.tm });
  label(ctx, `E ${grp(br[0])}, N ${grp(br[1])}`, c[2][0], c[2][1] + 14, { size: 13, bold: true, color: C.tm, align: "right" });
}
function drawReceiver(ctx, v) {
  const g = receiver();
  if (!g) return;
  const [x, y] = v.px(g.e, g.n);
  ctx.strokeStyle = "#ff4fd8"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(x, y, 16, 0, 2 * Math.PI); ctx.stroke();
  label(ctx, `${g.code}, from its site log`, x + 22, y - 9, { size: 14, bold: true, color: "#ffc2f2" });
  label(ctx, `E ${grp(g.e)}, N ${grp(g.n)}`, x + 22, y + 9, { size: 12, color: "#ffc2f2" });
}
// meridians at the map's own ticks (every 15 or 20 seconds of longitude), from
// this page's projection, and the grid line through the pin
const dms = (lon) => { const t = Math.round(lon * 3600); return `${Math.floor(t / 3600)}${DEG}${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}'${String(t % 60).padStart(2, "0")}"E`; };
function drawMeridians(ctx, v) {
  const latB = inv(v.cam.E, v.N0)[1] - 0.002, latT = inv(v.cam.E, v.N1)[1] + 0.002;
  const lonW = inv(v.E0, v.cam.N)[0], lonE = inv(v.E1, v.cam.N)[0], f = CA.frame, TICK = CA.m.tick / 3600;
  // labels just above the map's top edge, beside its own ticks
  const yTop = v.px(0, f.N1)[1] - 16, latL = inv(v.cam.E, f.N1 + 16 / v.s)[1];
  for (let k = Math.ceil(lonW / TICK); k * TICK <= lonE; k++) {
    const lon = k * TICK;
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.6;
    strokeLL(ctx, v, [[lon, latB], [lon, latT]]);
    const [x] = v.px(...fwd(lon, latL));
    label(ctx, dms(lon), x + 5, yTop, { size: 12, bold: true });
  }
  const [xp, yb] = v.px(D.e, f.N0);
  ctx.strokeStyle = C.cm; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(xp, 0); ctx.lineTo(xp, v.h); ctx.stroke();
  label(ctx, `grid line E ${grp(Math.round(D.e))}`, xp + 6, yb + 16, { size: 12, bold: true, color: C.cm });
}


// ---------------------------------------------------------------- the street atlas and map book

// GDA94 book coordinates onto this (GDA2020) grid
const toPlane = (x, y) => [x + T.dE, y + T.dN];
// a camera on a page frame, with room for its margin labels and tab
function bookCam(p, pad = 1.22) {
  const [E, N] = toPlane((p.xmin + p.xmax) / 2, (p.ymin + p.ymax) / 2);
  return { E, N: N + (p.ymax - p.ymin) * 0.03, span: Math.max(p.ymax - p.ymin, (p.xmax - p.xmin) * 0.9) * pad };
}

function bookSteps() {
  const S = [], sa = T.sa, mb = T.mb, nm = P.name;
  const pages = MR.pages, saP = pages.filter((p) => p.book === "SA"), mbP = pages.filter((p) => p.book === "MB");
  const saNums = [...new Set(saP.map((p) => p.page))].sort((x, y) => x - y);
  const box = mbP.reduce((b, p) => [Math.min(b[0], p.xmin), Math.min(b[1], p.ymin), Math.max(b[2], p.xmax), Math.max(b[3], p.ymax)], [Infinity, Infinity, -Infinity, -Infinity]);
  const [cE, cN] = toPlane((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  const mbCam = mb ? (() => { const c = bookCam(mb.page, 1.14); return { ...c, E: c.E - c.span * 0.1 }; })() : null;
  const saCam = sa ? bookCam(sa.page) : mbCam;
  const ext = (p) => `${grp(p.xmax - p.xmin)} by ${grp(p.ymax - p.ymin)} m`;
  // the nearest inset page, and the squares it carries
  const pin = [T.e94, T.n94], mid = (p) => [(p.xmin + p.xmax) / 2, (p.ymin + p.ymax) / 2];
  const near = (list) => list.reduce((b, p) => { const d = Math.hypot(mid(p)[0] - pin[0], mid(p)[1] - pin[1]); return !b || d < b.d ? { p, d } : b; }, null);
  const tPages = saP.filter((p) => p.suffix === "T"), tFull = tPages.filter((p) => R.squares(MR, p.ref).length);
  const inset = near(tFull), half = near(saP.filter((p) => p.suffix && p.suffix !== "T"));
  const insetSq = inset ? R.squares(MR, inset.p.ref).map((q) => q.ref) : [];
  const insetCam = inset ? (() => { const [E, N] = toPlane(...mid(inset.p)); return { E, N, span: 2600 }; })() : saCam;
  const nb = sa ? R.neighbours(MR, sa.page.ref) : [];
  const sq = sa && sa.square, mbs = mb && mb.square;

  S.push({
    part: { title: "Part 2: the street atlas and the map book", hint: "Tasmania's two emergency map books, from theLIST." }, title: "Two books",
    body: `<p>Tasmania has two books of maps that emergency services use for callouts, and theLIST (Land Tasmania) publishes
      their pages and squares. The <b>map book</b> (grey) covers the whole state in ${mbP.length} pages, MB001 to
      MB${String(Math.max(...mbP.map((p) => p.page))).padStart(3, "0")}. The <b>street atlas</b> (blue) covers the towns in
      ${saP.length} page frames, numbered ${saNums[0]} to ${saNums[saNums.length - 1]}.</p>
      <p>${nm} is on ${mb ? `map book page <b>${mb.page.ref}</b>` : "no map book page"}${sa ? ` and street atlas page <b>${sa.page.ref}</b>` : ""}.
      Both books are drawn on the national grid of their day, <b>GDA94 / MGA zone 55</b> (EPSG:28355), and every page corner
      is a whole number of metres in it.</p>`,
    cam: { E: cE, N: cN, span: (box[3] - box[1]) * 1.08 }, L: { coast: 1, mapbook: 0.55, mbAll: 1, saAll: 1 }, rows: ["atl"], hi: ["atl"], click: true
  });
  if (mb) S.push({
    title: "The map book is arithmetic",
    body: `<p>Map book pages are <b>12 km wide and 18 km tall</b>, on a lattice: their edges are at E 4 000 + 12 000k and
      N 12 000 + 18 000k (one page, MB001, sits 2 km off it). Each page is a grid of <b>500 m squares</b>, 24 columns
      lettered A to X from west to east and 36 rows numbered from the top.</p>
      <p>So the square is arithmetic: column ${mbs.col} is floor((E - ${grp(mb.page.xmin)}) / 500) + 1 = ${"ABCDEFGHIJKLMNOPQRSTUVWX".indexOf(mbs.col) + 1},
      and row ${mbs.row} is floor((${grp(mb.page.ymax)} - N) / 500) + 1, giving <b>${mb.label}</b>. Only the page number
      needs the table: pages are numbered in rows from north to south, west to east, but pages that are all sea are skipped.</p>`,
    cam: mbCam, L: { mapbook: 0.9, mbAll: 0.3, mbPage: 1, grid: 0.35 }, rows: ["atl", "mga"], hi: ["atl"], click: true
  });
  if (mb) S.push({
    title: "Street atlas pages are placed by hand",
    body: `<p>The street atlas pages (blue) on ${mb.page.ref}. They were laid out to cover built-up ground, so they do not
      sit on a lattice: page positions come only from the table. Pages with a suffix are extensions of their parent:
      <b>N</b> and <b>S</b> are half-height (3 150 by 1 650 m), <b>E</b> and <b>W</b> half-width (1 500 by 3 650 m), and
      <b>T</b> pages are small insets.</p>`,
    cam: mbCam, L: { mapbook: 0.8, mbPage: 0.35, saAll: 1, saLabels: 1 }, rows: ["atl"], hi: ["atl"], click: true
  });
  if (sa) S.push({
    title: "Six by seven, on the MGA lattice",
    body: `<p>${sa.page.ref} is ${ext(sa.page)}. Inside a <b>75 m margin</b> it holds 6 x 7 squares of <b>500 m</b>, columns
      A to F and rows 1 to 7, with the letters and numbers printed in the margin.</p>
      <p>The squares sit on the MGA 500 m lattice: every corner is a multiple of 500 m, so every second line is a kilometre grid
      line (cyan), and a street atlas square is a quarter of a kilometre square. ${nm}'s square <b>${sa.label}</b> runs from
      E ${grp(sq.xmin)} to ${grp(sq.xmax)} and N ${grp(sq.ymin)} to ${grp(sq.ymax)}, inside the four-figure square
      ${String(Math.floor(sq.xmin / 1000) % 100).padStart(2, "0")}${String(Math.floor(sq.ymin / 1000) % 100).padStart(2, "0")}.</p>`,
    cam: saCam, L: { topo: 0.8, saPage: 1, grid: 1 }, rows: ["atl", "six"], hi: ["atl", "d-km"], click: true
  });
  if (sa && nb.length) S.push({
    title: "Margins overlap",
    body: `<p>The margins make neighbouring frames overlap by 150 m (orange), so a point near a page edge can be on two
      pages, each with its own reference for the same square. ${sa.page.ref} shares ground with
      ${nb.map((p) => p.ref).join(", ")}.${T.hits.filter((h) => h.book === "SA").length > 1 ? ` ${nm} is on ${T.hits.filter((h) => h.book === "SA").map((h) => h.page.ref).join(" and ")}.` : ""}</p>`,
    cam: { ...saCam, span: saCam.span * 2.1 }, L: { topo: 0.6, saPage: 0.6, overlap: 1, saAll: 0.5, saLabels: 1 }, rows: ["atl"], hi: ["atl"], click: true
  });
  if (inset) S.push({
    title: "Insets",
    body: `<p>A <b>T</b> page is a small inset, and it can sit away from its parent page. The nearest to ${nm} is
      <b>${inset.p.ref}</b> (${ext(inset.p)}), which holds square${insetSq.length === 1 ? "" : "s"} ${insetSq.join(", ") || "none"}:
      labelled with the parent page's number, so a square reference never has a suffix, but its square can be drawn on a
      suffix page.${half ? ` The nearest half page is ${half.p.ref} (${ext(half.p)}).` : ""}</p>
      <p>The published layers are not complete: only ${tFull.length} of the ${tPages.length} insets have squares of their own
      page number inside them, and nine pages have a frame but no squares at all.</p>`,
    cam: insetCam, L: { topo: 0.8, saAll: 0.6, saLabels: 1, inset: 1 }, rows: ["atl"], hi: ["atl"], insetRef: inset.p.ref
  });
  if (sa) S.push({
    title: "Where on the page",
    body: `<p>A point's place on a page is measured from the frame's top-left corner: ${nm} is <b>${grp(sa.dx)} m east and
      ${grp(sa.dy)} m south</b> of the corner of ${sa.page.ref}, or u = ${sa.u.toFixed(3)} and v = ${sa.v.toFixed(3)} as
      fractions of the frame.${mb ? ` On ${mb.page.ref} it is ${grp(mb.dx)} m east and ${grp(mb.dy)} m south (u = ${mb.u.toFixed(3)}, v = ${mb.v.toFixed(3)}).` : ""}</p>
      <p>A scan of a printed page has the frame's corners as its corners, so u and v scale straight to pixels on it.</p>`,
    cam: saCam, L: { topo: 0.8, saPage: 1, uv: 1 }, rows: ["atl"], hi: ["atl"], click: true
  });
  S.push({
    title: "GDA94, and whole metres",
    body: `<p>The books are on GDA94. The same spot has GDA2020 coordinates about ${Math.hypot(T.dE, T.dN).toFixed(1)} m away
      (E ${T.dE >= 0 ? "+" : "-"}${Math.abs(T.dE).toFixed(2)}, N ${T.dN >= 0 ? "+" : "-"}${Math.abs(T.dN).toFixed(2)} m here), which
      matters only within a metre or two of a square's edge. This page takes the pin to GDA94 (EPSG:8048) before it
      looks it up: on GDA94 ${nm} is E ${grp(T.e94)}, N ${grp(T.n94)}.</p>
      <p>theLIST serves the pages in Web Mercator, projected from GDA94 / MGA 55 as if GDA94 were WGS84. Taken back to
      EPSG:28355 with no datum shift, the corners come out in whole metres again: the grid the books were drawn on.</p>`,
    cam: sa ? { ...toPlaneCam(sa.square), span: 900 } : mbCam, L: { topo: 1, saPage: 1, grid: 1 }, rows: ["atl", "mga"], hi: ["atl"], click: true
  });
  return S;
}
const toPlaneCam = (q) => { const [E, N] = toPlane((q.xmin + q.xmax) / 2, (q.ymin + q.ymax) / 2); return { E, N }; };

// a book rectangle as screen x, y, w, h
function bookRect(v, x0, y0, x1, y1) {
  const [a, b] = v.px(...toPlane(x0, y1)), [c, d] = v.px(...toPlane(x1, y0));
  return [a, b, c - a, d - b];
}
function pageTab(ctx, v, p, color, lift = 0) {
  let [x, y, w] = bookRect(v, p.xmin, p.ymin, p.xmax, p.ymax);
  y -= lift;
  const tab = p.ref;
  ctx.font = "600 15px system-ui, sans-serif";
  const tw = ctx.measureText(tab).width + 14;
  ctx.fillStyle = color; ctx.fillRect(x + w - tw, y - 24, tw, 24);
  label(ctx, tab, x + w - tw / 2, y - 12, { size: 15, bold: true, align: "center", color: "#ffffff", halo: false });
}
function hiRect(ctx, r) {
  ctx.fillStyle = "rgba(255,211,77,0.3)"; ctx.fillRect(...r);
  ctx.strokeStyle = C.tm; ctx.lineWidth = 2.5; ctx.strokeRect(...r);
}

function drawSAPage(ctx, v, ref, hi) {
  const f = R.frame(MR, ref);
  if (!f) return;
  const p = f.page, r = bookRect(v, p.xmin, p.ymin, p.xmax, p.ymax);
  ctx.fillStyle = "rgba(255,250,235,0.12)"; ctx.fillRect(...r);
  ctx.strokeStyle = "rgba(60,70,200,0.95)"; ctx.lineWidth = 1;
  for (const s of f.squares) ctx.strokeRect(...bookRect(v, s.xmin, s.ymin, s.xmax, s.ymax));
  if (hi) for (const s of f.squares) if (s.ref === hi.ref) hiRect(ctx, bookRect(v, s.xmin, s.ymin, s.xmax, s.ymax));
  ctx.strokeStyle = "#5865f2"; ctx.lineWidth = 3; ctx.strokeRect(...r);
  const mpx = Math.min(f.margin.top || 75, 75) * v.s, fs = Math.max(9, Math.min(15, mpx * 0.85));
  if (mpx >= 7) {
    for (const c of f.cols) for (const yy of [c.yTop, c.yBottom]) {
      const [x, y] = v.px(...toPlane(c.x, yy));
      label(ctx, c.label, x, y, { size: fs, bold: true, align: "center", color: "#c3c9ff" });
    }
    for (const rw of f.rows) for (const xx of [rw.xLeft, rw.xRight]) {
      const [x, y] = v.px(...toPlane(xx, rw.y));
      label(ctx, String(rw.label), x, y, { size: fs, bold: true, align: "center", color: "#c3c9ff" });
    }
  }
  pageTab(ctx, v, p, "#3b44c4");
}

function drawMBPage(ctx, v, p, hi) {
  const r = bookRect(v, p.xmin, p.ymin, p.xmax, p.ymax), sq = 500 * v.s;
  ctx.strokeStyle = "rgba(230,90,40,0.55)"; ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (let c = 1; c < 24; c++) { const x = r[0] + c * sq; ctx.moveTo(x, r[1]); ctx.lineTo(x, r[1] + r[3]); }
  for (let k = 1; k < 36; k++) { const y = r[1] + k * sq; ctx.moveTo(r[0], y); ctx.lineTo(r[0] + r[2], y); }
  ctx.stroke();
  if (hi) hiRect(ctx, bookRect(v, hi.xmin, hi.ymin, hi.xmax, hi.ymax));
  ctx.strokeStyle = "#e8590c"; ctx.lineWidth = 3; ctx.strokeRect(...r);
  const fs = Math.max(8, Math.min(13, sq * 0.6));
  if (sq >= 9) {
    for (let c = 0; c < 24; c++) label(ctx, "ABCDEFGHIJKLMNOPQRSTUVWX"[c], r[0] + (c + 0.5) * sq, r[1] - 8, { size: fs, align: "center", color: "#ffb38a" });
    for (let k = 0; k < 36; k++) label(ctx, String(k + 1), r[0] - 6, r[1] + (k + 0.5) * sq, { size: fs, align: "right", color: "#ffb38a" });
  }
  pageTab(ctx, v, p, "#c2410c", sq >= 9 ? 18 : 0);
}

function drawBooksAll(ctx, v, book, labels) {
  const isSA = book === "SA";
  for (const p of MR.pages) {
    if (p.book !== book) continue;
    const r = bookRect(v, p.xmin, p.ymin, p.xmax, p.ymax);
    if (r[0] > v.w || r[0] + r[2] < 0 || r[1] > v.h || r[1] + r[3] < 0) continue;
    const mine = T && ((isSA && T.sa && T.sa.page === p) || (!isSA && T.mb && T.mb.page === p));
    ctx.fillStyle = isSA ? (mine ? "rgba(90,130,255,0.55)" : "rgba(70,110,255,0.28)") : (mine ? "rgba(232,89,12,0.3)" : "rgba(200,205,215,0.06)");
    ctx.fillRect(...r);
    ctx.strokeStyle = isSA ? "rgba(110,150,255,0.95)" : mine ? "#e8590c" : "rgba(200,205,215,0.5)"; ctx.lineWidth = mine ? 2 : 1;
    ctx.strokeRect(...r);
    const show = isSA ? labels && r[2] > 30 : r[2] > 22;
    if (show) label(ctx, isSA ? p.ref : String(p.page), r[0] + r[2] / 2, r[1] + r[3] / 2, { size: isSA ? 11 : Math.min(13, r[2] / 3), align: "center", color: isSA ? "#dfe6ff" : mine ? "#ffd0b8" : "rgba(220,226,236,0.8)" });
  }
}

function drawOverlap(ctx, v) {
  if (!T.sa) return;
  const p = T.sa.page;
  for (const q of R.neighbours(MR, p.ref)) {
    const x0 = Math.max(p.xmin, q.xmin), x1 = Math.min(p.xmax, q.xmax), y0 = Math.max(p.ymin, q.ymin), y1 = Math.min(p.ymax, q.ymax);
    if (x1 <= x0 || y1 <= y0) continue;
    ctx.fillStyle = "rgba(255,159,67,0.55)"; ctx.fillRect(...bookRect(v, x0, y0, x1, y1));
  }
}

function drawUV(ctx, v) {
  if (!T.sa) return;
  const p = T.sa.page, [x0, y0] = v.px(...toPlane(p.xmin, p.ymax)), [xp, yp] = v.px(D.e, D.n);
  arrow(ctx, x0, y0 - 14, xp, y0 - 14, C.tm, `dx ${grp(T.sa.dx)} m, u ${T.sa.u.toFixed(3)}`, { both: false });
  arrow(ctx, x0 - 14, y0, x0 - 14, yp, C.tm, "", { both: false });
  label(ctx, `dy ${grp(T.sa.dy)} m`, x0 - 20, (y0 + yp) / 2 - 8, { color: C.tm, size: 13, bold: true, align: "right" });
  label(ctx, `v ${T.sa.v.toFixed(3)}`, x0 - 20, (y0 + yp) / 2 + 10, { color: C.tm, size: 13, bold: true, align: "right" });
  ctx.strokeStyle = C.tm; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x0, yp); ctx.lineTo(xp, yp); ctx.moveTo(xp, y0); ctx.lineTo(xp, yp); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = C.tm; ctx.beginPath(); ctx.arc(x0, y0, 5, 0, 2 * Math.PI); ctx.fill();
}

// ---------------------------------------------------------------- Great Britain: the National Grid and a London atlas

// National Grid easting, northing (OSGB36) onto this (WGS84 UTM) plane
function os2plane(e, n) { const [l, p] = O.fromGrid(e, n); return fwd(...O.toWGS84(l, p)); }
function osCam(e, n, span) { const [E, N] = os2plane(e, n); return { E, N, span }; }

function ukSteps() {
  const S = [], o = U.os, pg = U.page, nm = P.name, A = O.COUNTY;
  const part = { title: "Part 2: a London atlas and the National Grid", hint: "Britain's own grid, from a street atlas page out to its 0,0 off the Scilly Isles." };
  const pageCam = pg ? osCam((pg.west + pg.east) / 2, (pg.north + pg.south) / 2 + 150, 4000 * 1.3) : null;
  const kmE = Math.floor(o.e / 1000), kmN = Math.floor(o.n / 1000);
  const k2 = (v) => String(v % 100).padStart(2, "0");
  const [l36, p36] = [o.lon36, o.lat36];
  const shiftM = Math.hypot((l36 - P.lon) * 111320 * Math.cos(P.lat * D2R), (p36 - P.lat) * 111200);
  const kE0 = (() => { const [l, p] = O.fromGrid(0, o.n); return O.scaleAndConvergence(l, p).k; })();
  const ppm = (k) => `${k >= 1 ? "+" : "-"}${Math.abs((k - 1) * 1e5).toFixed(0)} cm per km`;
  if (pg) S.push({
    part, title: `Page ${pg.page}, square ${pg.letter}${pg.number}`,
    body: `<p>Many British street atlases are cut straight from the National Grid. In this one (made up for the page, but built
      that way) ${nm} is on <b>page ${pg.page}, square ${pg.letter}${pg.number}</b>: pages 3 km wide and 4 km tall, 6 x 8 squares
      of 500 m lettered A to F and numbered 1 to 8.</p>
      <p>The kilometre lines of the National Grid are printed over the page (green) with their numbers in the margin, so the
      page itself says that ${nm} is in the square east of line <b class="c-km">${k2(kmE)}</b> and north of line
      <b class="c-km">${k2(kmN)}</b>, four figures <b>${o.square} ${k2(kmE)}${k2(kmN)}</b>.</p>`,
    cam: pageCam, L: { tiles: 1, ukPage: 1 }, rows: ["uka", "os"], hi: ["atl"], click: true
  });
  if (pg) S.push({
    title: "Pages on whole kilometres",
    body: `<p>The atlas covers ${grp((A.east - A.west) / 1000)} by ${grp((A.north - A.south) / 1000)} km of London in
      ${A.across * A.down} pages, ${A.across} across and ${A.down} down, numbered across and then down from the north-west.
      Every page edge is a whole kilometre line of the grid (E ${grp(A.west)} to ${grp(A.east)}, N ${grp(A.south)} to
      ${grp(A.north)}), so the page number is arithmetic: page = row x ${A.across} + column + 1 = ${pg.row} x ${A.across} + ${pg.col} + 1
      = <b>${pg.page}</b>.</p>
      <p>Tasmania's map book works the same way; its street atlas, with pages placed by hand over the towns, does not.</p>`,
    cam: osCam((A.west + A.east) / 2, (A.north + A.south) / 2, (A.north - A.south) * 1.15), L: { tiles: 0.7, ukAll: 1, osGrid: 0.6 }, rows: ["uka"], hi: ["atl"], click: true
  });
  S.push({
    part: pg ? null : part, title: o.six.text,
    body: `<p>On the National Grid ${nm} is <b>E ${grp(o.e)}, N ${grp(o.n)}</b> (Ordnance Survey's OSGB36 grid, EPSG:27700), and the
      six-figure reference is <b>${o.six.text}</b>: the 100 m square (green) ${o.six.e[2]} tenths across from line ${k2(kmE)} and
      ${o.six.n[2]} tenths up from line ${k2(kmN)}.</p>
      <p>${o.square} stands for the leading digits, ${String(Math.floor(o.e / 1e5))} and ${String(Math.floor(o.n / 1e5))}, as the
      MGRS letters did. The faint lines are the UTM grid of Part 1, turned ${Math.abs(o.conv - D.conv).toFixed(2)}${DEG} from the
      National Grid here, because the two have different central meridians.</p>`,
    cam: { ...osCam(Math.floor(o.e / 100) * 100 + 50, Math.floor(o.n / 100) * 100 + 50, 2600) }, L: { tiles: 0.85, osGrid: 1, osCell: 1, grid: 0.25 },
    rows: ["os", "osen"], hi: ["d-km", "d-hm"], click: true
  });
  S.push({
    title: "Letters for the hundreds",
    body: `<p>The National Grid's 100 km squares have two letters each. The first names a <b>500 km square</b>: S, T, N, O, H and J
      cover Great Britain (most of it is S, N and T, with H for the far north and O and J for a sliver of sea and coast). The
      second names the 100 km square inside it, A to Z without I, five across and five down from the north-west.</p>
      <p>${nm} is in <b>${o.square}</b>: E ${String(Math.floor(o.e / 1e5))}xx xxx and N ${String(Math.floor(o.n / 1e5))}xx xxx.</p>`,
    cam: osCam(330000, 640000, 1350e3), L: { coast: 1, os100: 1 }, rows: ["os", "osen"], hi: ["d-hk"]
  });
  S.push({
    title: "One zone for the whole island",
    body: `<p>Great Britain spans UTM zones 29, 30 and 31. The National Grid uses one transverse Mercator for all of it, centred on
      <b>2${DEG}W</b> (E 400 000), with a scale of <b>0.9996012717</b> on that meridian: the map is 0.04% small there, ${ppm(0.9996012717)}.</p>
      <p>The scale is true about ${grp(o.trueScale / 1000)} km either side (the dashed lines), and the error grows to the west
      coast: ${ppm(kE0)} at E 0. Here it is k ${o.k.toFixed(6)}, ${ppm(o.k)}. One zone keeps every British map on the same numbers, at
      the price of a wider zone than UTM would use.</p>`,
    cam: osCam(330000, 640000, 1350e3), L: { coast: 1, os100: 0.35, osCM: 1, edges: 0.6 }, rows: ["osen"], hi: ["d-hk"]
  });
  S.push({
    title: "0,0 off the Scilly Isles",
    body: `<p>The projection's <b>true origin</b> is 49${DEG}N 2${DEG}W, in the Channel. It is given E 400 000, N -100 000, which puts
      the grid's <b>0,0</b> (the false origin) at ${fmtLat(O.fromGrid(0, 0)[1])} ${fmtLon(O.fromGrid(0, 0)[0])}, out in the sea south-west
      of the Scilly Isles.</p>
      <p>So every point in Great Britain has a positive easting and northing, and eastings stay under 700 000. Northings reach
      past 1 200 000 in Shetland, the only place a British northing needs seven digits.</p>`,
    cam: osCam(230000, 150000, 820e3), L: { coast: 1, os100: 0.45, osOrigin: 1 }, rows: ["osen"], hi: ["d-hk"]
  });
  S.push({
    title: "A different Earth",
    body: `<p>The National Grid is not on WGS84: it is on <b>OSGB36</b>, fitted to the Airy 1830 ellipsoid, which hugs Britain better
      than a global ellipsoid does. ${nm}'s GPS position is ${fmtLat(P.lat, 5)} ${fmtLon(P.lon, 5)}; on OSGB36 the same spot is
      ${fmtLat(p36, 5)} ${fmtLon(l36, 5)}. Read OSGB36 latitude and longitude as if they were GPS and you land
      <b>${grp(shiftM)} m</b> away (the arrow).</p>
      <p>This page uses Ordnance Survey's seven-parameter Helmert shift, good to a few metres. The exact transformation is the
      OSTN15 grid (PROJ has it), which takes the shift to about 10 cm.
      ${Math.abs(P.lon) < 0.01 ? ` At Greenwich the transit circle is close to longitude 0 on OSGB36, while the GPS prime meridian runs about 100 m to the east of it.` : ""}</p>`,
    cam: { ...osCam(o.e, o.n, 420) }, L: { tiles: 0.85, osShift: 1, osGrid: 0.5 }, rows: ["os", "osen"], hi: ["all"], click: true
  });
  if (pg) S.push({
    title: `Back to page ${pg.page}`,
    body: `<ul class="decode">
        <li><b>Page ${pg.page}, ${pg.letter}${pg.number}</b>: a 3 by 4 km page and a 500 m square, cut from whole kilometres.</li>
        <li><b>${o.six.text}</b>: the 100 km square, then 100 m east and north inside it.</li>
        <li><b>E ${grp(o.e)}, N ${grp(o.n)}</b>: metres from a 0,0 off the Scilly Isles, on one zone centred on 2${DEG}W.</li>
        <li>All of it on OSGB36, a datum of its own, about ${grp(shiftM)} m from GPS latitude and longitude here.</li>
      </ul>`,
    cam: pageCam, L: { tiles: 1, ukPage: 1 }, rows: ["uka", "os", "osen"], hi: ["all"], click: true
  });
  return S;
}

// a National Grid polyline, sampled, through to the plane
function strokeOS(ctx, v, e0, n0, e1, n1, steps = 12, to = os2plane) {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const [x, y] = v.px(...to(e0 + ((e1 - e0) * i) / steps, n0 + ((n1 - n0) * i) / steps));
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
}
// the view's extent in National Grid metres, from its corners and edges
const osFromLL = (lon, lat) => O.toGrid(...O.fromWGS84(lon, lat));
function osExtent(v, from = osFromLL) {
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (let i = 0; i <= 4; i++) for (const [x, y] of [[(v.w * i) / 4, 0], [(v.w * i) / 4, v.h], [0, (v.h * i) / 4], [v.w, (v.h * i) / 4]]) {
    const [e, n] = from(...inv(...v.en(x, y)));
    e0 = Math.min(e0, e); e1 = Math.max(e1, e); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
  }
  return [e0, n0, e1, n1];
}
const OS_GREEN = "#7bed9f", OS_GRID = "#3ddc84";

function osPoly(ctx, v, e0, n0, e1, n1, to = os2plane) {
  const pts = [[e0, n1], [e1, n1], [e1, n0], [e0, n0]].map(([e, n]) => v.px(...to(e, n)));
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  return pts;
}

function drawUK(ctx, v, L, base) {
  const al = (k) => base * L(k);
  if (L("ukAll") > 0.01) { ctx.globalAlpha = al("ukAll"); drawUKAll(ctx, v); }
  if (L("ukPage") > 0.01) { ctx.globalAlpha = al("ukPage"); drawUKPage(ctx, v); }
  if (L("osGrid") > 0.01) { ctx.globalAlpha = al("osGrid"); drawOSGrid(ctx, v); }
  if (L("osCell") > 0.01) { ctx.globalAlpha = al("osCell"); drawOSCell(ctx, v); }
  if (L("os100") > 0.01) { ctx.globalAlpha = al("os100"); drawOS100(ctx, v); }
  if (L("osCM") > 0.01) { ctx.globalAlpha = al("osCM"); drawOSCM(ctx, v); }
  if (L("osOrigin") > 0.01) { ctx.globalAlpha = al("osOrigin"); drawOSOrigin(ctx, v); }
  if (L("osShift") > 0.01) { ctx.globalAlpha = al("osShift"); drawOSShift(ctx, v); }
}

function drawUKAll(ctx, v) {
  const A = O.COUNTY, pw = A.pageW * v.s;
  for (let p = 1; p <= A.across * A.down; p++) {
    const f = O.countyFrame(p), mine = U.page && U.page.page === p;
    const pts = osPoly(ctx, v, f.west, f.south, f.east, f.north);
    ctx.fillStyle = mine ? "rgba(90,130,255,0.5)" : "rgba(70,110,255,0.14)"; ctx.fill();
    ctx.strokeStyle = mine ? "#aab4ff" : "rgba(110,150,255,0.8)"; ctx.lineWidth = mine ? 2 : 0.8; ctx.stroke();
    if (pw > 18) {
      const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2;
      label(ctx, String(p), cx, cy, { size: Math.min(13, pw / 2.4), align: "center", color: mine ? "#ffffff" : "#dfe6ff", bold: mine });
    }
  }
}

function drawUKPage(ctx, v) {
  const pg = U.page;
  if (!pg) return;
  const sq = 500, spx = sq * v.s;
  // the frame and its squares
  osPoly(ctx, v, pg.west, pg.south, pg.east, pg.north);
  ctx.fillStyle = "rgba(255,250,235,0.1)"; ctx.fill();
  ctx.strokeStyle = "rgba(60,70,200,0.95)"; ctx.lineWidth = 1;
  for (let e = pg.west + sq; e < pg.east; e += sq) strokeOS(ctx, v, e, pg.south, e, pg.north, 2);
  for (let n = pg.south + sq; n < pg.north; n += sq) strokeOS(ctx, v, pg.west, n, pg.east, n, 2);
  // the pin's square
  osPoly(ctx, v, pg.squareWest, pg.squareNorth - sq, pg.squareWest + sq, pg.squareNorth);
  ctx.fillStyle = "rgba(255,211,77,0.3)"; ctx.fill(); ctx.strokeStyle = C.tm; ctx.lineWidth = 2.5; ctx.stroke();
  // the National Grid kilometre lines over the page
  ctx.strokeStyle = OS_GRID; ctx.lineWidth = 1.6;
  for (let e = pg.west; e <= pg.east; e += 1000) strokeOS(ctx, v, e, pg.south - 260, e, pg.north + 260, 2);
  for (let n = pg.south; n <= pg.north; n += 1000) strokeOS(ctx, v, pg.west - 260, n, pg.east + 260, n, 2);
  osPoly(ctx, v, pg.west, pg.south, pg.east, pg.north);
  ctx.strokeStyle = "#5865f2"; ctx.lineWidth = 3; ctx.stroke();
  if (spx < 14) return;
  const fs = Math.max(9, Math.min(15, spx * 0.18));
  // square letters and numbers inside the frame edge, grid numbers outside it
  for (let c = 0; c < 6; c++) for (const n of [pg.north - 90, pg.south + 90]) {
    const [x, y] = v.px(...os2plane(pg.west + (c + 0.5) * sq, n));
    label(ctx, "ABCDEF"[c], x, y, { size: fs, bold: true, align: "center", color: "#c3c9ff" });
  }
  for (let r = 0; r < 8; r++) for (const e of [pg.west + 90, pg.east - 90]) {
    const [x, y] = v.px(...os2plane(e, pg.north - (r + 0.5) * sq));
    label(ctx, String(r + 1), x, y, { size: fs, bold: true, align: "center", color: "#c3c9ff" });
  }
  const k2 = (val) => String(Math.round(val / 1000) % 100).padStart(2, "0");
  for (let e = pg.west; e <= pg.east; e += 1000) for (const n of [pg.north + 330, pg.south - 330]) {
    const [x, y] = v.px(...os2plane(e, n));
    label(ctx, k2(e), x, y, { size: fs + 1, bold: true, align: "center", color: OS_GREEN });
  }
  for (let n = pg.south; n <= pg.north; n += 1000) for (const [e, al] of [[pg.west - 300, "right"], [pg.east + 300, "left"]]) {
    const [x, y] = v.px(...os2plane(e, n));
    label(ctx, k2(n), x, y, { size: fs + 1, bold: true, align: al, color: OS_GREEN });
  }
  const [tx, ty0] = v.px(...os2plane(pg.east, pg.north + 330)), ty = ty0 - 10;
  ctx.font = "600 15px system-ui, sans-serif";
  const tab = String(pg.page), tw = ctx.measureText(tab).width + 16;
  ctx.fillStyle = "#3b44c4"; ctx.fillRect(tx - tw, ty - 26, tw, 24);
  label(ctx, tab, tx - tw / 2, ty - 14, { size: 15, bold: true, align: "center", color: "#ffffff", halo: false });
}

function drawOSGrid(ctx, v, to = os2plane, from = osFromLL) {
  const [e0, n0, e1, n1] = osExtent(v, from);
  const sp = [1e3, 1e4, 1e5].find((s) => s * v.s >= 60) || 1e5;
  ctx.strokeStyle = OS_GRID; ctx.lineWidth = 1.2;
  const eA = Math.floor(e0 / sp) * sp, nA = Math.floor(n0 / sp) * sp;
  for (let e = eA; e <= e1; e += sp) strokeOS(ctx, v, e, n0, e, n1, 6, to);
  for (let n = nA; n <= n1; n += sp) strokeOS(ctx, v, e0, n, e1, n, 6, to);
  const txt = (val) => (sp === 1e3 ? String(Math.floor(val / 1000) % 100).padStart(2, "0") : sp === 1e4 ? String(Math.floor(val / 1e4) % 10) + "0" : grp(val));
  for (let e = eA + sp; e <= e1; e += sp) {
    const [x, y] = v.px(...to(e, n1));
    if (x > 20 && x < v.w - 20) label(ctx, txt(e), x + 3, Math.max(y, 0) + 30, { size: 13, bold: true, color: OS_GREEN });
  }
  for (let n = nA + sp; n <= n1; n += sp) {
    const [x, y] = v.px(...to(e1, n));
    if (y > 50 && y < v.h - 40) label(ctx, txt(n), Math.min(x, v.w) - 6, y - 9, { size: 13, bold: true, color: OS_GREEN, align: "right" });
  }
}

function drawOSCell(ctx, v) {
  const o = U.os, e = Math.floor(o.e / 100) * 100, n = Math.floor(o.n / 100) * 100;
  const pts = osPoly(ctx, v, e, n, e + 100, n + 100);
  ctx.fillStyle = "rgba(123,237,159,0.25)"; ctx.fill(); ctx.strokeStyle = OS_GREEN; ctx.lineWidth = 2.5; ctx.stroke();
  label(ctx, o.six.text, pts[3][0] + 6, pts[3][1] + 14, { color: OS_GREEN, bold: true, size: 13 });
}

function drawOS100(ctx, v) {
  for (let e = 0; e < 7e5; e += 1e5) for (let n = 0; n < 13e5; n += 1e5) {
    const mine = Math.floor(U.os.e / 1e5) * 1e5 === e && Math.floor(U.os.n / 1e5) * 1e5 === n;
    const pts = osPoly(ctx, v, e, n, e + 1e5, n + 1e5);
    if (mine) { ctx.fillStyle = "rgba(255,159,67,0.25)"; ctx.fill(); }
    ctx.strokeStyle = "rgba(255,159,67,0.55)"; ctx.lineWidth = 1; ctx.stroke();
    const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2, w = Math.abs(pts[1][0] - pts[0][0]);
    if (w > 24) label(ctx, O.squareLetters(e + 1, n + 1), cx, cy, { size: Math.min(20, w / 2.6), bold: true, align: "center", color: mine ? C.hk : "rgba(255,159,67,0.85)" });
  }
  // the 500 km squares
  ctx.strokeStyle = "#ff6b6b"; ctx.lineWidth = 2.5;
  for (let e = 0; e <= 1e6; e += 5e5) strokeOS(ctx, v, e, 0, e, 15e5, 20);
  for (let n = 0; n <= 15e5; n += 5e5) strokeOS(ctx, v, 0, n, 1e6, n, 20);
  for (const [e, n] of [[0, 0], [5e5, 0], [0, 5e5], [5e5, 5e5], [0, 1e6], [5e5, 1e6]]) {
    const [x, y] = v.px(...os2plane(e + 8e3, n + 492e3));
    label(ctx, O.squareLetters(e + 1, n + 1)[0], x, y, { size: 22, bold: true, color: "#ff6b6b", base: "top" });
  }
}

function drawOSCM(ctx, v) {
  ctx.strokeStyle = C.cm; ctx.lineWidth = 2.5;
  strokeOS(ctx, v, 4e5, -1e5, 4e5, 13e5, 24);
  const [x, y] = v.px(...os2plane(4e5, 12.4e5));
  label(ctx, `2${DEG}W = E 400 000, k 0.9996013`, x + 8, y, { color: C.cm, size: 13, bold: true });
  ctx.setLineDash([7, 5]); ctx.lineWidth = 1.8; ctx.strokeStyle = C.tm;
  const off = U.os.trueScale;
  for (const e of [4e5 - off, 4e5 + off]) strokeOS(ctx, v, e, -1e5, e, 13e5, 24);
  ctx.setLineDash([]);
  const [xs, ys] = v.px(...os2plane(4e5 + off, 1.5e5));
  label(ctx, "k = 1", xs + 6, ys, { color: C.tm, size: 13, bold: true });
}

function drawOSOrigin(ctx, v) {
  const [x0, y0] = v.px(...os2plane(0, 0)), [xt, yt] = v.px(...os2plane(4e5, -1e5));
  ctx.strokeStyle = "rgba(255,255,255,0.75)"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
  strokeOS(ctx, v, 0, 0, 7e5, 0, 8); strokeOS(ctx, v, 0, 0, 0, 13e5, 8);
  ctx.setLineDash([]);
  for (const [x, y] of [[x0, y0], [xt, yt]]) {
    ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.fill();
    ctx.strokeStyle = C.bg; ctx.lineWidth = 2; ctx.stroke();
  }
  const [lon, lat] = O.fromGrid(0, 0);
  label(ctx, "0, 0", x0 - 10, y0 - 16, { size: 16, bold: true, align: "right" });
  label(ctx, `is ${fmtLat(lat)} ${fmtLon(lon)}`, x0 - 10, y0 + 4, { size: 12, color: "#cfd8e6", align: "right" });
  label(ctx, `true origin 49${DEG}N 2${DEG}W`, xt + 10, yt - 8, { size: 13, bold: true });
  label(ctx, "E 400 000, N -100 000", xt + 10, yt + 10, { size: 12, color: "#cfd8e6" });
  arrow(ctx, x0, yt + 30, xt, yt + 30, C.hk, "400 km", {});
  arrow(ctx, x0 - 30, y0, x0 - 30, yt, C.hk, "100 km", {});
}

function drawOSShift(ctx, v) {
  const [xp, yp] = v.px(D.e, D.n), [xs, ys] = v.px(...fwd(U.os.lon36, U.os.lat36));
  ctx.fillStyle = "#ffffff"; ctx.strokeStyle = C.bg; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(xs, ys, 6, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  arrow(ctx, xp, yp, xs, ys, C.tm, "", { both: false, dash: [6, 4] });
  label(ctx, "OSGB36 lat/lon read as GPS", xs + 10, ys + 16, { size: 13, bold: true, color: C.tm });
}

// ---------------------------------------------------------------- New Zealand: NZTM and the Topo50 sheets

// NZTM easting, northing onto this (WGS84 UTM) plane: NZGD2000 is taken as WGS84
const nz2plane = (e, n) => fwd(...Z.fromGrid(e, n));
const nzFromLL = (lon, lat) => Z.toGrid(lon, lat);
function nzCam(e, n, span) { const [E, N] = nz2plane(e, n); return { E, N, span }; }

function nzSteps() {
  const S = [], z = NZ.nz, sh = NZ.sheet, nm = P.name, SH = Z.SHEET;
  const part = { title: "Part 2: New Zealand's Topo50 sheets and NZTM", hint: "One grid for the whole country, and the national map series cut from it (sheet layout from LINZ)." };
  const kmE = Math.floor(z.e / 1000), kmN = Math.floor(z.n / 1000), k2 = (v) => String(v % 100).padStart(2, "0");
  const sheetCam = sh ? nzCam((sh.west + sh.east) / 2, (sh.north + sh.south) / 2 + 1500, SH.h * 1.24) : null;
  const [oLon, oLat] = Z.fromGrid(0, 0);
  const ppm = (k) => `${k >= 1 ? "+" : "-"}${Math.abs((k - 1) * 1e5).toFixed(0)} cm per km`;
  const kW = Z.scaleAndConvergence(166.45, -45.8).k;
  const n = NZD.sheets.length;
  if (sh) S.push({
    part, title: `Sheet ${sh.code}${NZ.name ? ` ${NZ.name}` : ""}`,
    body: `<p>New Zealand's national topographic maps, the <b>NZTopo50</b> series from Toitu Te Whenua Land Information New Zealand
      (LINZ), are 1:50 000 sheets of <b>24 by 36 km</b>. ${nm} is on sheet <b>${sh.code}</b>${NZ.name ? ` (${NZ.name})` : ""}.</p>
      <p>A Topo50 grid reference is the sheet and six figures: <b>${z.six.text}</b>. The figures are read off the kilometre grid
      printed on the sheet, ${k2(kmE)} across and ${k2(kmN)} up, then tenths: the same scheme as Part 1, on a different grid.</p>`,
    cam: sheetCam, L: { tiles: 1, nzSheet: 1 }, rows: ["nzs"], hi: ["atl", "d-km", "d-hm"], click: true
  });
  S.push({
    part: sh ? null : part, title: `${n} sheets on a lattice`,
    body: `<p>The sheets sit on a lattice of the grid, so a sheet code is arithmetic: the two digits are the column and the
      letters the row. A sheet's west edge is <b>E 988 000 + 24 000 x column</b> and its north edge is
      <b>N 6 810 000 - 36 000 x row</b>, with rows lettered AA, AB, ... AZ, BA, ... from the north, skipping I and O.
      ${sh ? `${sh.code} is column ${sh.col} and row ${sh.code.slice(0, 2)} (${sh.row}): west edge E ${grp(sh.west)}, north edge N ${grp(sh.north)}.` : ""}</p>
      <p>All ${n} sheets in LINZ's list fall on it. Sheets that would be all sea are left out, and some printed maps join
      a sliver of a neighbouring sheet onto their own.</p>`,
    cam: nzCam(1590000, 5470000, 1500e3), L: { coast: 1, nzAll: 1 }, rows: ["nzs", "nzen"], hi: ["atl"], click: true
  });
  S.push({
    title: "Six figures, without the leading digits",
    body: `<p>In full ${nm} is <b>E ${grp(z.e)}, N ${grp(z.n)}</b> on <b>NZTM2000</b> (EPSG:2193). The reference keeps the kilometre
      and 100 m digits, <b>${z.six.e}</b> and <b>${z.six.n}</b>, and drops the ${String(Math.floor(z.e / 1e5))} and
      ${String(Math.floor(z.n / 1e5))} in front: the sheet code stands in for them, as the MGRS and National Grid letters do.</p>
      <p>The faint lines are the UTM grid of Part 1. NZTM is turned ${Math.abs(z.conv - D.conv).toFixed(2)}${DEG} from it here.</p>`,
    cam: nzCam(Math.floor(z.e / 100) * 100 + 50, Math.floor(z.n / 100) * 100 + 50, 2600), L: { tiles: 0.85, nzGrid: 1, nzCell: 1, grid: 0.25 },
    rows: ["nzs", "nzen"], hi: ["d-km", "d-hm"], click: true
  });
  S.push({
    title: "One zone for both islands",
    body: `<p>New Zealand spans UTM zones 58, 59 and 60. NZTM uses one transverse Mercator for all of it, on <b>173${DEG}E</b>
      (E 1 600 000), with UTM's own scale of <b>0.9996</b> there.</p>
      <p>The country is about a thousand kilometres wide across the grid, about twice the width of a UTM zone, so the scale
      runs well past true at the edges: ${ppm(kW)} in Fiordland, against ${ppm(z.k)} at ${nm}. The dashed lines are where
      the scale is true, about ${grp(z.trueScale / 1000)} km either side of 173${DEG}E.</p>`,
    cam: nzCam(1590000, 5470000, 1500e3), L: { coast: 1, nzAll: 0.25, nzCM: 1, edges: 0.6 }, rows: ["nzen"], hi: ["d-hk"]
  });
  S.push({
    title: "0,0 in Antarctica",
    body: `<p>NZTM's false easting is <b>1 600 000</b> and its false northing <b>10 000 000</b>. So the easting is 1 600 km plus
      the distance east of 173${DEG}E, and every northing is 10 000 km less the distance south of the equator, as in UTM's south.</p>
      <p>Follow those back to <b>E 0, N 0</b> and the grid's 0,0 lands at <b>${fmtLat(oLat)} ${fmtLon(oLon)}</b>, on the East
      Antarctic ice sheet, in the Australian Antarctic Territory. In NZTM, eastings run from about 1 090 000 in Fiordland to
      2 090 000 at East Cape, and northings from 4 750 000 on Stewart Island to 6 190 000 at Cape Reinga: both have seven digits.</p>`,
    cam: { globe: [128, -62], zoom: 1.5 }, L: { nzOrigin: 1 }, rows: ["nzen"], hi: ["d-hk"]
  });
  if (sh) S.push({
    title: `Back to ${sh.code}`,
    body: `<ul class="decode">
        <li><b>${sh.code}</b>: row ${sh.code.slice(0, 2)}, column ${sh.col} of a 24 by 36 km lattice on NZTM.</li>
        <li><b>${z.six.e} ${z.six.n}</b>: kilometres and 100 m east and north, with the leading digits left to the sheet.</li>
        <li><b>E ${grp(z.e)}, N ${grp(z.n)}</b>: metres on one zone centred on 173${DEG}E, from a 0,0 in Antarctica.</li>
      </ul>`,
    cam: sheetCam, L: { tiles: 1, nzSheet: 1 }, rows: ["nzs", "nzen"], hi: ["all"], click: true
  });
  return S;
}

function drawNZ(ctx, v, L, base) {
  const al = (k) => base * L(k);
  if (L("nzAll") > 0.01) { ctx.globalAlpha = al("nzAll"); drawNZAll(ctx, v); }
  if (L("nzSheet") > 0.01) { ctx.globalAlpha = al("nzSheet"); drawNZSheet(ctx, v); }
  if (L("nzGrid") > 0.01) { ctx.globalAlpha = al("nzGrid"); drawOSGrid(ctx, v, nz2plane, nzFromLL); }
  if (L("nzCell") > 0.01) { ctx.globalAlpha = al("nzCell"); drawNZCell(ctx, v); }
  if (L("nzCM") > 0.01) { ctx.globalAlpha = al("nzCM"); drawNZCM(ctx, v); }
}

function drawNZAll(ctx, v) {
  const w = Z.SHEET.w * v.s;
  for (const code of NZD.sheets) {
    const f = Z.sheetFrame(code), mine = NZ.sheet && NZ.sheet.code === code;
    const pts = osPoly(ctx, v, f.west, f.south, f.east, f.north, nz2plane);
    ctx.fillStyle = mine ? "rgba(232,89,12,0.45)" : "rgba(255,159,67,0.1)"; ctx.fill();
    ctx.strokeStyle = mine ? "#ff9f43" : "rgba(255,159,67,0.6)"; ctx.lineWidth = mine ? 2 : 0.7; ctx.stroke();
    if (w > 26) label(ctx, code, (pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2, { size: Math.min(12, w / 3.2), align: "center", color: mine ? "#ffffff" : "#ffd8b0", bold: mine });
  }
}

function drawNZSheet(ctx, v) {
  const sh = NZ.sheet;
  if (!sh) return;
  osPoly(ctx, v, sh.west, sh.south, sh.east, sh.north, nz2plane);
  ctx.fillStyle = "rgba(255,250,235,0.08)"; ctx.fill();
  // the kilometre grid printed on the sheet, every 1 km, heavier every 10 km
  for (let e = sh.west; e <= sh.east; e += 1000) {
    ctx.strokeStyle = e % 10000 ? "rgba(61,220,132,0.45)" : OS_GRID; ctx.lineWidth = e % 10000 ? 0.7 : 1.6;
    strokeOS(ctx, v, e, sh.south, e, sh.north, 2, nz2plane);
  }
  for (let n = sh.south; n <= sh.north; n += 1000) {
    ctx.strokeStyle = n % 10000 ? "rgba(61,220,132,0.45)" : OS_GRID; ctx.lineWidth = n % 10000 ? 0.7 : 1.6;
    strokeOS(ctx, v, sh.west, n, sh.east, n, 2, nz2plane);
  }
  osPoly(ctx, v, sh.west, sh.south, sh.east, sh.north, nz2plane);
  ctx.strokeStyle = "#e8590c"; ctx.lineWidth = 3; ctx.stroke();
  // the pin's kilometre square
  const kE = Math.floor(NZ.nz.e / 1000) * 1000, kN = Math.floor(NZ.nz.n / 1000) * 1000;
  osPoly(ctx, v, kE, kN, kE + 1000, kN + 1000, nz2plane);
  ctx.fillStyle = "rgba(255,211,77,0.35)"; ctx.fill(); ctx.strokeStyle = C.tm; ctx.lineWidth = 2; ctx.stroke();
  const kpx = 1000 * v.s, k2 = (val) => String(Math.round(val / 1000) % 100).padStart(2, "0");
  if (kpx >= 9) {
    const step = kpx >= 22 ? 1000 : kpx >= 11 ? 2000 : 4000;
    for (let e = sh.west; e <= sh.east; e += step) for (const n of [sh.north + 700, sh.south - 700]) {
      const [x, y] = v.px(...nz2plane(e, n));
      label(ctx, k2(e), x, y, { size: 11, bold: e % 10000 === 0, align: "center", color: OS_GREEN });
    }
    for (let n = sh.south; n <= sh.north; n += step) for (const [e, a] of [[sh.west - 500, "right"], [sh.east + 500, "left"]]) {
      const [x, y] = v.px(...nz2plane(e, n));
      label(ctx, k2(n), x, y, { size: 11, bold: n % 10000 === 0, align: a, color: OS_GREEN });
    }
  }
  const [tx, ty0] = v.px(...nz2plane(sh.east, sh.north + 1400)), ty = ty0 - 8;
  const tab = `${sh.code}${NZ.name ? " " + NZ.name : ""}`;
  ctx.font = "600 15px system-ui, sans-serif";
  const tw = ctx.measureText(tab).width + 16;
  ctx.fillStyle = "#c2410c"; ctx.fillRect(tx - tw, ty - 24, tw, 24);
  label(ctx, tab, tx - tw / 2, ty - 12, { size: 15, bold: true, align: "center", color: "#ffffff", halo: false });
}

function drawNZCell(ctx, v) {
  const z = NZ.nz, e = Math.floor(z.e / 100) * 100, n = Math.floor(z.n / 100) * 100;
  const pts = osPoly(ctx, v, e, n, e + 100, n + 100, nz2plane);
  ctx.fillStyle = "rgba(123,237,159,0.25)"; ctx.fill(); ctx.strokeStyle = OS_GREEN; ctx.lineWidth = 2.5; ctx.stroke();
  label(ctx, z.six.text, pts[3][0] + 6, pts[3][1] + 14, { color: OS_GREEN, bold: true, size: 13 });
}

function drawNZCM(ctx, v) {
  ctx.strokeStyle = C.cm; ctx.lineWidth = 2.5;
  strokeOS(ctx, v, 16e5, 46e5, 16e5, 63e5, 20, nz2plane);
  const [x, y] = v.px(...nz2plane(16e5, 62.6e5));
  label(ctx, `173${DEG}E = E 1 600 000, k 0.9996`, x + 8, y, { color: C.cm, size: 13, bold: true });
  ctx.setLineDash([7, 5]); ctx.lineWidth = 1.8; ctx.strokeStyle = C.tm;
  const off = NZ.nz.trueScale;
  for (const e of [16e5 - off, 16e5 + off]) strokeOS(ctx, v, e, 46e5, e, 63e5, 20, nz2plane);
  ctx.setLineDash([]);
  const [xs, ys] = v.px(...nz2plane(16e5 + off, 48e5));
  label(ctx, "k = 1", xs + 6, ys, { color: C.tm, size: 13, bold: true });
}

// ---------------------------------------------------------------- a street index
//
// A town's streets from OpenStreetMap on the made-up directory: the index
// at the back of the book, and the page corner its centre falls on.

const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const refText = (q) => `${q.page} ${q.letter}${q.number}`;
const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function streetSteps() {
  const S = [], nm = P.name, town = SX.town, near = SX.near, c = SX.corner;
  // each page's share of the town's streets, keyed by its corner (page numbers repeat in each 100 km square)
  const pageLen = new Map();
  for (const r of SX.index) for (const q of r.squares) {
    const k = `${q.pageWest},${q.pageNorth}`, p = pageLen.get(k) || { page: q.page, west: q.pageWest, north: q.pageNorth, length: 0 };
    p.length += q.length; pageLen.set(k, p);
  }
  const total = [...pageLen.values()].reduce((t, p) => t + p.length, 0);
  const pages = [...pageLen.values()].sort((x, y) => x.page - y.page), main = pages.filter((p) => p.length > 0.08 * total);
  const box = main.reduce((b, p) => [Math.min(b[0], p.west), Math.min(b[1], p.north - G.ATLAS.pageH), Math.max(b[2], p.west + G.ATLAS.pageW), Math.max(b[3], p.north)], [Infinity, Infinity, -Infinity, -Infinity]);
  const cross = SX.index.filter((r) => r.pages.length > 1);
  const list = SX.index.map((r) => `<button type="button" data-street="${esc(r.name)}"><span>${esc(r.name)}</span><b>${refText(r.ref)}</b></button>`).join("");

  S.push({
    part: { title: "Part 2: the street index", hint: `${town}'s streets, from OpenStreetMap.` },
    title: `${town}'s street index`,
    body: `<p>The back of a street directory is its index: every street in the book, with a page and square to turn to. This
      is one for ${town}, made from its ${SX.index.length} named streets in OpenStreetMap laid on this page's directory. They
      cross ${pages.length} pages, most of the town on page${main.length > 1 ? "s" : ""} ${andList(main.map((p) => p.page))}.</p>
      <p>An index prints one square for each street, usually where its name is printed on the page; here it is the square
      holding the most of the street. A long street crosses many more${near ? `: ${near.name}, the street at the pin, is indexed at
      <b>${refText(near.ref)}</b> and crosses ${near.squares.length} squares on page${near.pages.length > 1 ? "s" : ""} ${andList(near.pages)}` : ""}.
      Pick a street, here or on the map, to see its squares.</p>
      <p class="street-pick" id="street-pick"></p>
      <div class="street-index">${list}</div>`,
    cam: { E: (box[0] + box[2]) / 2, N: (box[1] + box[3]) / 2, span: Math.max(box[2] - box[0], box[3] - box[1]) * 1.05 },
    L: { tiles: 0.6, pageLines: 1, streets: 1, pick: 1 }, rows: ["atl"], hi: ["atl"], pickStreet: true
  });
  if (c.distance < 2000) S.push({
    title: `Four pages meet in ${town}`,
    body: `<p>This directory's pages are cut from the grid, 4 by 5 km, wherever the grid happens to fall. Pages
      ${andList(c.pages)} meet at E ${grp(c.e)}, N ${grp(c.n)}, ${grp(c.distance)} m from ${nm}, so the middle of ${town}
      is split over four pages. ${cross.length} of its ${SX.index.length} streets cross a page edge (orange), and the index
      sends you to more than one page for them${SX.atCorner ? `: ${SX.atCorner.name}, the nearest to the corner, is ${G.formatSquares(SX.atCorner.squares)}` : ""}.</p>
      <p>Real directories place their pages by hand to keep a town centre on one page, and let neighbouring pages overlap at
      their edges. Tasmania's street atlas does both: pick Hobart GPO from Place and scroll to its part 2.</p>`,
    cam: { E: c.e, N: c.n, span: 3400 }, L: { tiles: 0.8, pageLines: 1, streets: 0.7, cross: 1, corner: 1, atCorner: 1 }, rows: ["atl"], hi: ["atl"]
  });
  return S;
}

function showPick() {
  const el = $("street-pick");
  if (!el || !SX) return;
  const r = SX.byName.get(pick);
  el.innerHTML = r ? `<b>${esc(r.name)}</b>: indexed at <b>${refText(r.ref)}</b>; ${grp(r.length)} m of street over ${r.squares.length}
    square${r.squares.length > 1 ? "s" : ""}: ${G.formatSquares(r.squares)}` : "";
  for (const b of document.querySelectorAll(".street-index button")) b.classList.toggle("on", b.dataset.street === pick);
}

// ---------------------------------------------------------------- panel and refbar

function renderSteps() {
  $("steps").innerHTML = STEPS.map((s, i) => (s.part ? `<div class="part-head"><h2>${s.part.title}</h2><p class="hint">${s.part.hint}</p></div>` : "") +
    `<section class="step" data-i="${i}"><h2><span class="n">${i + 1}</span>${s.title}</h2>${s.body}</section>`).join("");
  const j = $("jump");
  j.innerHTML = STEPS.map((s, i) => `<option value="${i}">${i + 1}. ${s.title}</option>`).join("");
  stepEls = [...document.querySelectorAll("#steps .step")];
  showPick();
}

function renderRefbar() {
  const d = D, a = d.atlas;
  const rows = {
    atl: CA ? `<span class="k">Station map</span><span class="v"><i class="atl">AADC ${CA.m.label === "Station map" ? "map" : CA.m.label}</i> <i class="atl">No. ${CA.m.catalogue}</i></span>`
      : T ? `<span class="k">Map books</span><span class="v">${[T.sa && T.sa.label, T.mb && T.mb.label].filter(Boolean).map((x) => `<i class="atl">${x}</i>`).join(" ")}</span>`
      : `<span class="k">Directory</span><span class="v"><i class="atl">Map ${a.page}</i> <i class="atl">${a.letter}${a.number}</i></span>`,
    six: `<span class="k">6-figure</span><span class="v">${shortSpans(d.six)}</span>`,
    eight: `<span class="k">8-figure</span><span class="v">${shortSpans(d.eight)}</span>`,
    mgrs: `<span class="k">MGRS</span><span class="v"><i class="d-gzd">${d.gzd}</i> <i class="d-hk">${d.square}</i> ${shortSpans(G.shortRef(d.e, d.n, 10))}</span>`,
    mga: `<span class="k">${south && P.lon > 110 && P.lon < 156 ? "MGA" : "UTM"} ${zone}</span><span class="v"><span class="d-e">E ${digitSpans(d.e)}</span> <span class="d-n">N ${digitSpans(d.n)}</span></span>`,
    zone: `<span class="k">Zone</span><span class="v"><i class="d-gzd">${zone}${d.band}</i> ${lonName(lon0 - 3)}-${lonName(lon0 + 3)}, CM ${lonName(lon0)}</span>`,
    scale: `<span class="k">Scale</span><span class="v"><i class="kk">k ${d.k.toFixed(6)}</i></span>`
  };
  if (U) {
    const o = U.os;
    if (U.page) rows.uka = `<span class="k">Atlas</span><span class="v"><i class="atl">page ${U.page.page}</i> <i class="atl">${U.page.letter}${U.page.number}</i></span>`;
    rows.os = `<span class="k">Nat. Grid</span><span class="v"><i class="d-hk">${o.square}</i> ${shortSpans([o.six.e, o.six.n])}</span>`;
    rows.osen = `<span class="k">OSGB36</span><span class="v"><span class="d-e">E ${digitSpans(o.e)}</span> <span class="d-n">N ${digitSpans(o.n)}</span></span>`;
  }
  if (STN) rows.stn = `<span class="k">${STN.name}</span><span class="v"><i class="d-gzd">${STN.d.gzd}</i> <span class="d-e">E ${digitSpans(STN.d.e)}</span> <span class="d-n">N ${digitSpans(STN.d.n)}</span></span>`;
  if (NZ) {
    const z = NZ.nz;
    rows.nzs = `<span class="k">Topo50</span><span class="v">${NZ.sheet ? `<i class="atl">${NZ.sheet.code}</i> ` : ""}${shortSpans([z.six.e, z.six.n])}</span>`;
    rows.nzen = `<span class="k">NZTM</span><span class="v"><span class="d-e">E ${digitSpans(z.e)}</span> <span class="d-n">N ${digitSpans(z.n)}</span></span>`;
  }
  $("refbar").innerHTML = `<button type="button" class="rb-toggle" aria-label="Show or hide the grid reference card"></button>` +
    Object.entries(rows).map(([k, v]) => `<div class="row r-${k}">${v}</div>`).join("");
  lastBar = -1;
}

let lastBar = -1;
function updateRefbar(i) {
  if (i === lastBar) return;
  lastBar = i;
  const s = STEPS[i], bar = $("refbar");
  let first = true;
  for (const el of bar.querySelectorAll(".row")) {
    el.hidden = !s.rows.includes(el.className.split(" ")[1].slice(2));
    el.classList.toggle("first", !el.hidden && first);
    if (!el.hidden) first = false;
  }
  bar.classList.toggle("multi", s.rows.length > 1);
  bar.classList.toggle("focus", !s.hi.includes("all") && s.hi.length > 0);
  for (const el of bar.querySelectorAll("i, .d-e, .d-n")) {
    const on = s.hi.some((c) => el.classList.contains(c) || (el.parentElement && el.parentElement.classList.contains(c)));
    el.classList.toggle("on", on);
  }
}

// ---------------------------------------------------------------- scroll to step number

let stepEls = [], t = 0, tTarget = null;
const embed = isEmbed();

// the reading line: a step is reached when its top comes up to it, holds
// for the first third of its length, then turns into the next
function readingLine() {
  const pr = $("panel").getBoundingClientRect();
  const top = Math.max(pr.top, 0), bottom = Math.min(pr.bottom, window.innerHeight);
  return top + (bottom - top) * 0.3;
}
function scrollT() {
  if (!stepEls.length) return 0;
  const line = readingLine();
  const tops = stepEls.map((el) => el.getBoundingClientRect().top);
  if (line <= tops[0]) return 0;
  for (let i = 0; i < tops.length - 1; i++) {
    if (line < tops[i + 1]) return i + Math.max(0, Math.min(1, ((line - tops[i]) / Math.max(1, tops[i + 1] - tops[i]) - 0.3) / 0.7));
  }
  return tops.length - 1;
}
function scrollToStep(i, behavior) {
  const panel = $("panel");
  const d = stepEls[i].getBoundingClientRect().top - readingLine() + 2;
  if (panel.scrollHeight > panel.clientHeight + 2) panel.scrollBy({ top: d, behavior });
  else window.scrollBy({ top: d, behavior });
}

function goTo(i) {
  i = Math.max(0, Math.min(STEPS.length - 1, i));
  if (embed) { tTarget = i; animate(); }
  else scrollToStep(i, "smooth");
  state.s = i; writeHash();
}

let animating = false;
function animate() {
  if (animating) return;
  animating = true;
  const tick = () => {
    const dt = tTarget - t;
    t = Math.abs(dt) < 0.002 ? tTarget : t + dt * 0.12;
    schedule();
    if (t !== tTarget) requestAnimationFrame(tick); else animating = false;
  };
  requestAnimationFrame(tick);
}

function onScroll() {
  if (embed) return;
  t = scrollT();
  const i = Math.round(t);
  if (i !== state.s) { state.s = i; writeHash(); $("jump").value = String(i); }
  schedule();
}

// ---------------------------------------------------------------- interpolation

const smooth = (u) => u * u * (3 - 2 * u);
const lerp = (a, b, u) => a + (b - a) * u;

function frameAt(t) {
  const i = Math.min(STEPS.length - 1, Math.floor(t)), j = Math.min(STEPS.length - 1, i + 1);
  const u = smooth(Math.min(1, Math.max(0, t - i)));
  const A = STEPS[i], B = STEPS[j];
  const layer = (k) => lerp(A.L[k] || 0, B.L[k] || 0, u);
  const ga = !!A.cam.globe, gb = !!B.cam.globe;
  const globeAlpha = lerp(ga ? 1 : 0, gb ? 1 : 0, u);
  let plane = null, globe = null;
  if (!ga && !gb) plane = planeCam(A.cam, B.cam, u);
  else if (!ga) plane = { ...A.cam, span: A.cam.span * (1 + u * 0.6) };
  else if (!gb) plane = { ...B.cam, span: B.cam.span * (1 + (1 - u) * 0.6) };
  if (ga && gb) globe = globeCam(A.cam, B.cam, u);
  else if (ga) globe = { ...A.cam, zoom: A.cam.zoom * (1 - u * 0.3) };
  else if (gb) globe = { ...B.cam, zoom: B.cam.zoom * (0.7 + u * 0.3) };
  return { i: Math.round(t), layer, plane, globe, globeAlpha };
}

// zoom in log space; the centre moves in step with the span, so the place
// being zoomed to stays in view the whole way
function planeCam(a, b, u) {
  const span = Math.exp(lerp(Math.log(a.span), Math.log(b.span), u));
  let w = u;
  if (Math.abs(Math.log(a.span / b.span)) > 0.1) w = 1 - (span - b.span) / (a.span - b.span);
  return { E: lerp(a.E, b.E, w), N: lerp(a.N, b.N, w), span };
}
function globeCam(a, b, u) {
  let dl = ((b.globe[0] - a.globe[0] + 540) % 360) - 180;
  return { globe: [a.globe[0] + dl * u, lerp(a.globe[1], b.globe[1], u)], zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), u)) };
}

// ---------------------------------------------------------------- drawing

const map = $("map");
// the reader's own pan and zoom, on top of the step's camera, until the step changes
let user = { dE: 0, dN: 0, z: 1 }, userStep = -1;
let pending = false, coast50 = null, coast110 = null, coastZone = null, view = null;
function schedule() { if (!pending) { pending = true; requestAnimationFrame(draw); } }

function draw() {
  pending = false;
  if (!D) return;
  const box = map.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(10, box.width), h = Math.max(10, box.height);
  if (map.width !== Math.round(w * dpr) || map.height !== Math.round(h * dpr)) { map.width = Math.round(w * dpr); map.height = Math.round(h * dpr); }
  const ctx = map.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
  const f = frameAt(t);
  updateRefbar(f.i);
  if (f.i !== userStep) { user = { dE: 0, dN: 0, z: 1 }; userStep = f.i; }
  if (f.plane) f.plane = { E: f.plane.E + user.dE, N: f.plane.N + user.dN, span: f.plane.span * user.z };
  $("recentre").hidden = !(user.dE || user.dN || user.z !== 1) || !f.plane || f.globeAlpha > 0.5;
  view = null;
  if (f.plane && f.globeAlpha < 0.999) {
    ctx.globalAlpha = 1 - f.globeAlpha;
    drawPlane(ctx, f.plane, f.layer, w, h, dpr);
  }
  if (f.globe && f.globeAlpha > 0.001) {
    ctx.globalAlpha = f.globeAlpha;
    drawGlobe(ctx, f.globe, f.layer, w, h);
  }
  ctx.globalAlpha = 1;
  updateScalebar(f);
}

// ---------------------------------------------------------------- the plane

function makeView(cam, w, h) {
  const s = Math.min(w, h) / cam.span;
  return {
    w, h, s, cam,
    px: (E, N) => [w / 2 + (E - cam.E) * s, h / 2 - (N - cam.N) * s],
    en: (x, y) => [cam.E + (x - w / 2) / s, cam.N - (y - h / 2) / s],
    E0: cam.E - w / 2 / s, E1: cam.E + w / 2 / s, N0: cam.N - h / 2 / s, N1: cam.N + h / 2 / s
  };
}

function drawPlane(ctx, cam, L, w, h, dpr) {
  const v = makeView(cam, w, h);
  view = v;
  const base = ctx.globalAlpha, al = (k) => base * L(k);
  ctx.fillStyle = C.sea; ctx.globalAlpha = base; ctx.fillRect(0, 0, w, h);
  if (L("scale") > 0.01) { ctx.globalAlpha = al("scale"); drawScale(ctx, v); }
  let tileA = 0;
  for (const src of Object.keys(TILESRC)) {
    const a = L(src);
    tileA = Math.max(tileA, a);
    if (a > 0.01 && cam.span < 2000e3) { ctx.globalAlpha = base * a; drawTiles(ctx, v, dpr, src); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  }
  if (L("coast") > 0.01 || tileA < 0.99) { ctx.globalAlpha = base * Math.max(L("coast"), 0.4 * (1 - tileA)); drawCoast(ctx, v); }
  if (CA && L("aadc") > 0.01) { ctx.globalAlpha = al("aadc"); drawAADC(ctx, v, dpr); }
  if (L("grat") > 0.01) { ctx.globalAlpha = al("grat"); drawGraticule(ctx, v); }
  if (L("pages") > 0.01) { ctx.globalAlpha = al("pages"); drawPages(ctx, v, false); }
  if (L("atlas") > 0.01) { ctx.globalAlpha = al("atlas"); drawPages(ctx, v, true); }
  if (T && MR) {
    if (L("mbAll") > 0.01) { ctx.globalAlpha = al("mbAll"); drawBooksAll(ctx, v, "MB", false); }
    if (L("saAll") > 0.01) { ctx.globalAlpha = al("saAll"); drawBooksAll(ctx, v, "SA", L("saLabels") > 0.5); }
    if (L("mbPage") > 0.01 && T.mb) { ctx.globalAlpha = al("mbPage"); drawMBPage(ctx, v, T.mb.page, T.mb.square); }
    if (L("overlap") > 0.01) { ctx.globalAlpha = al("overlap"); drawOverlap(ctx, v); }
    const rp = Math.max(L("saPage"), L("real"));
    if (rp > 0.01 && T.sa) { ctx.globalAlpha = base * rp; drawSAPage(ctx, v, T.sa.page.ref, T.sa.square); }
    if (L("real") > 0.01 && !T.sa && T.mb) { ctx.globalAlpha = al("real"); drawMBPage(ctx, v, T.mb.page, T.mb.square); }
    if (L("inset") > 0.01) { const st = STEPS.find((q) => q.insetRef); if (st) { ctx.globalAlpha = al("inset"); drawSAPage(ctx, v, st.insetRef, null); } }
    if (L("uv") > 0.01) { ctx.globalAlpha = al("uv"); drawUV(ctx, v); }
  }
  if (SX) {
    if (L("pageLines") > 0.01) { ctx.globalAlpha = al("pageLines"); drawPageLines(ctx, v); }
    if (L("streets") > 0.01) { ctx.globalAlpha = al("streets"); drawStreets(ctx, v, null, "rgba(88,101,242,0.9)", 2.5); }
    if (L("cross") > 0.01) { ctx.globalAlpha = al("cross"); drawStreets(ctx, v, (s) => SX.byName.get(s.name).pages.length > 1, C.hk, 3.5); }
    if (L("pick") > 0.01 && pick) { ctx.globalAlpha = al("pick"); drawStreetSquares(ctx, v, SX.byName.get(pick)); }
    if (L("near") > 0.01 && SX.near) { ctx.globalAlpha = al("near"); drawStreetSquares(ctx, v, SX.near, false); }
    if (L("atCorner") > 0.01 && SX.atCorner) { ctx.globalAlpha = al("atCorner"); drawStreetSquares(ctx, v, SX.atCorner); }
    if (L("corner") > 0.01) { ctx.globalAlpha = al("corner"); drawCorner(ctx, v); }
  }
  if (L("grid") > 0.01) { ctx.globalAlpha = al("grid"); drawGrid(ctx, v); }
  if (CA) {
    if (L("meridian") > 0.01) { ctx.globalAlpha = al("meridian"); drawMeridians(ctx, v); }
    if (L("frame") > 0.01) { ctx.globalAlpha = al("frame"); drawFrame(ctx, v); }
    if (L("gnss") > 0.01) { ctx.globalAlpha = al("gnss"); drawReceiver(ctx, v); }
  }
  if (U) drawUK(ctx, v, L, base);
  if (NZ) drawNZ(ctx, v, L, base);
  if (L("sq100") > 0.01) { ctx.globalAlpha = al("sq100"); drawSquares(ctx, v); }
  if (L("cell100") > 0.01) { ctx.globalAlpha = al("cell100"); drawCell(ctx, v, 100, C.hm); }
  if (L("cell10") > 0.01) { ctx.globalAlpha = al("cell10"); drawCell(ctx, v, 10, C.tm); }
  if (L("edges") > 0.01) { ctx.globalAlpha = al("edges"); drawEdges(ctx, v); }
  if (L("cm") > 0.01) { ctx.globalAlpha = al("cm"); drawCM(ctx, v); }
  if (L("equator") > 0.01) { ctx.globalAlpha = al("equator"); drawEquator(ctx, v); }
  if (L("width") > 0.01) { ctx.globalAlpha = al("width"); drawWidth(ctx, v); }
  if (L("offsetE") > 0.01) { ctx.globalAlpha = al("offsetE"); drawOffsetE(ctx, v); }
  if (L("offsetN") > 0.01) { ctx.globalAlpha = al("offsetN"); drawOffsetN(ctx, v); }
  if (L("pole") > 0.01) { ctx.globalAlpha = al("pole"); drawPole(ctx, v); }
  if (L("origin") > 0.01) { ctx.globalAlpha = al("origin"); drawOrigin(ctx, v); }
  if (STN) {
    if (L("stationW") > 0.01) { ctx.globalAlpha = al("stationW"); drawStationWidth(ctx, v); }
    if (L("stationN") > 0.01) { ctx.globalAlpha = al("stationN"); drawStationN(ctx, v); }
    if (L("station") > 0.01) { ctx.globalAlpha = al("station"); drawStation(ctx, v); }
  }
  ctx.globalAlpha = base;
  drawPin(ctx, v);
}

const inView = (v, x, y, m = 40) => x > -m && x < v.w + m && y > -m && y < v.h + m;

function label(ctx, text, x, y, { color = C.ink, size = 12, align = "left", base = "middle", bold = false, halo = true } = {}) {
  ctx.font = `${bold ? "600 " : ""}${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = base;
  if (halo) { ctx.lineWidth = 3; ctx.strokeStyle = "rgba(5,7,13,0.85)"; ctx.lineJoin = "round"; ctx.strokeText(text, x, y); }
  ctx.fillStyle = color; ctx.fillText(text, x, y);
}

// polyline of lon/lat points through the zone's projection
function strokeLL(ctx, v, pts) {
  ctx.beginPath();
  let pen = false, last = null;
  for (const [lon, lat] of pts) {
    const dl = Math.abs(((lon - lon0 + 540) % 360) - 180);
    if (dl > 85 || !isFinite(lat)) { pen = false; continue; }
    const [x, y] = v.px(...fwd(lon, lat));
    if (pen && last && Math.hypot(x - last[0], y - last[1]) > 4000) pen = false;
    if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    pen = true; last = [x, y];
  }
  ctx.stroke();
}

// coastlines, projected once per zone
function projectedCoast() {
  if (!coast50) return null;
  if (coastZone && coastZone.zone === zone && coastZone.south === south) return coastZone.lines;
  const lines = [];
  for (const line of coast50) {
    const xy = new Float64Array(line.length);
    let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
    for (let k = 0; k < line.length; k += 2) {
      const dl = Math.abs(((line[k] - lon0 + 540) % 360) - 180);
      if (dl > 80 && Math.abs(line[k + 1]) < 70) { xy[k] = NaN; xy[k + 1] = NaN; continue; }
      const [E, N] = fwd(line[k], line[k + 1]);
      if (Math.abs(E - 5e5) > 6e6) { xy[k] = NaN; xy[k + 1] = NaN; continue; }
      xy[k] = E; xy[k + 1] = N;
      e0 = Math.min(e0, E); e1 = Math.max(e1, E); n0 = Math.min(n0, N); n1 = Math.max(n1, N);
    }
    if (e0 < Infinity) lines.push({ xy, e0, e1, n0, n1 });
  }
  coastZone = { zone, south, lines };
  return lines;
}

function drawCoast(ctx, v) {
  const lines = projectedCoast();
  if (!lines) return;
  ctx.strokeStyle = C.coast; ctx.lineWidth = 1;
  ctx.beginPath();
  for (const l of lines) {
    if (l.e1 < v.E0 || l.e0 > v.E1 || l.n1 < v.N0 || l.n0 > v.N1) continue;
    let pen = false, lx = 0, ly = 0;
    for (let k = 0; k < l.xy.length; k += 2) {
      if (!isFinite(l.xy[k])) { pen = false; continue; }
      const x = v.w / 2 + (l.xy[k] - v.cam.E) * v.s, y = v.h / 2 - (l.xy[k + 1] - v.cam.N) * v.s;
      if (pen && Math.abs(x - lx) + Math.abs(y - ly) > 3000) pen = false;
      if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      pen = true; lx = x; ly = y;
    }
  }
  ctx.stroke();
}

// the lon/lat range the view covers, from a lattice of its points
function viewLL(v) {
  let lo0 = Infinity, lo1 = -Infinity, la0 = Infinity, la1 = -Infinity;
  for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
    const [lon, lat] = inv(lerp(v.E0, v.E1, i / 6), lerp(v.N0, v.N1, j / 6));
    if (!isFinite(lon) || !isFinite(lat)) continue;
    const l = lon0 + (((lon - lon0 + 540) % 360) - 180);
    lo0 = Math.min(lo0, l); lo1 = Math.max(lo1, l); la0 = Math.min(la0, lat); la1 = Math.max(la1, lat);
  }
  return { lo0, lo1, la0, la1 };
}

function niceDeg(span) {
  for (const s of [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30]) if (span / s <= 8) return s;
  return 30;
}

function drawGraticule(ctx, v) {
  let { lo0, lo1, la0, la1 } = viewLL(v);
  const big = v.cam.span > 2.5e6;
  if (big) { lo0 = lon0 - 84; lo1 = lon0 + 84; la0 = -90; la1 = 90; }
  const st = big ? 10 : niceDeg(Math.max(lo1 - lo0, la1 - la0));
  ctx.strokeStyle = C.grat; ctx.lineWidth = 1;
  const pad = st;
  for (let lon = Math.ceil((lo0 - pad) / st) * st; lon <= lo1 + pad; lon += st) {
    const pts = [];
    for (let k = 0; k <= 160; k++) pts.push([lon, Math.max(-89.999, Math.min(89.999, lerp(la0 - pad, la1 + pad, k / 160)))]);
    strokeLL(ctx, v, pts);
  }
  for (let lat = Math.ceil((la0 - pad) / st) * st; lat <= la1 + pad; lat += st) {
    if (Math.abs(lat) >= 90) continue;
    const pts = [];
    for (let k = 0; k <= 160; k++) pts.push([lerp(lo0 - pad, lo1 + pad, k / 160), lat]);
    strokeLL(ctx, v, pts);
  }
  // a few labels along the bottom and right
  const dec = st < 0.1 ? 2 : st < 1 ? 1 : 0;
  if (big) return;
  for (let lon = Math.ceil(lo0 / st) * st; lon <= lo1; lon += st) {
    const lat = inv(v.cam.E, v.N0 + 30 / v.s)[1];
    const [x, y] = v.px(...fwd(lon, lat));
    if (x > 60 && x < v.w - 60 && y > 0 && y < v.h) label(ctx, fmtLon(lon, dec), x + 3, v.h - 14, { color: "rgba(160,205,255,0.85)", size: 10 });
  }
  for (let lat = Math.ceil(la0 / st) * st; lat <= la1; lat += st) {
    const lon = inv(v.E1 - 40 / v.s, v.cam.N)[0];
    const [x, y] = v.px(...fwd(lon, lat));
    if (y > 30 && y < v.h - 30 && x > 0) label(ctx, fmtLat(lat, dec), v.w - 6, y - 7, { color: "rgba(160,205,255,0.85)", size: 10, align: "right" });
  }
}

// grid lines at a spacing that suits the zoom, the next coarser ones heavier,
// labelled the way topographic maps do: the digits that count this spacing
// large, the ones in front small
function gridSpacing(v) {
  for (const sp of [1, 10, 100, 1e3, 1e4, 1e5, 1e6]) if (sp * v.s >= 46) return sp;
  return 1e6;
}
function drawGrid(ctx, v) {
  const sp = gridSpacing(v);
  const levels = [sp * 10, sp].filter((x) => x <= 1e6);
  for (const s of levels) {
    const heavy = s !== sp;
    ctx.strokeStyle = SPACING_COLOUR[s] || C.km;
    ctx.lineWidth = heavy ? 1.6 : 0.8;
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * (heavy ? 0.95 : 0.6);
    ctx.beginPath();
    for (let E = Math.ceil(v.E0 / s) * s; E <= v.E1; E += s) { const [x] = v.px(E, 0); ctx.moveTo(x, 0); ctx.lineTo(x, v.h); }
    for (let N = Math.ceil(v.N0 / s) * s; N <= v.N1; N += s) { const [, y] = v.px(0, N); ctx.moveTo(0, y); ctx.lineTo(v.w, y); }
    ctx.stroke();
    ctx.globalAlpha = alpha;
  }
  // labels
  const lab = (val, x, y, align, vert) => {
    const [small, big] = splitLabel(val, sp);
    ctx.font = "11px system-ui, sans-serif";
    const ws = ctx.measureText(small).width;
    ctx.font = "600 15px system-ui, sans-serif";
    const wb = ctx.measureText(big).width;
    let x0 = align === "center" ? x - (ws + wb) / 2 : x;
    if (vert) x0 = x;
    label(ctx, small, x0, y + 1, { size: 11, color: SPACING_COLOUR[sp] || C.km });
    label(ctx, big, x0 + ws, y, { size: 15, bold: true, color: SPACING_COLOUR[sp] || C.km });
  };
  ctx.font = "600 15px system-ui, sans-serif";
  const widest = ctx.measureText(splitLabel(Math.max(Math.abs(v.E0), Math.abs(v.E1)), sp).join("")).width + 14;
  const stride = Math.max(1, Math.ceil(widest / (sp * v.s)));
  for (let E = Math.ceil(v.E0 / sp / stride) * sp * stride; E <= v.E1; E += sp * stride) {
    const [x] = v.px(E, 0);
    if (x > 30 && x < v.w - 30) lab(E, x, 12, "center", false);
  }
  for (let N = Math.ceil(v.N0 / sp) * sp; N <= v.N1; N += sp) {
    const [, y] = v.px(0, N);
    if (y > 24 && y < v.h - 30) lab(N, 4, y - 9, "left", true);
  }
}
function splitLabel(val, sp) {
  if (val < 0) return ["", ns(val)];
  if (sp >= 1e4) return ["", grp(val)];
  const s = String(Math.round(val)), digits = { 1e3: [5, 3], 100: [3, 2], 10: [2, 1], 1: [1, 0] }[sp];
  const head = s.slice(0, -digits[0]), big = s.slice(-digits[0], s.length - digits[1]);
  return [head, big];
}

function drawSquares(ctx, v) {
  const s = 1e5;
  if (s * v.s < 50) return;
  for (let E = Math.floor(v.E0 / s) * s; E < v.E1; E += s) {
    for (let N = Math.floor(v.N0 / s) * s; N < v.N1; N += s) {
      const col = E / s, row = N / s;
      if (col < 1 || col > 8 || N < 0 || N >= 1e7) continue;
      const lt = M.squareLetters(zone, col, row);
      if (!lt) continue;
      const [x, y] = v.px(E + s / 2, N + s * 0.72);
      const mine = Math.floor(D.e / s) === col && Math.floor(D.n / s) === row;
      if (mine) {
        const [x0, y0] = v.px(E, N + s);
        ctx.fillStyle = "rgba(255,159,67,0.14)"; ctx.fillRect(x0, y0, s * v.s, s * v.s);
      }
      label(ctx, lt, x, y, { size: Math.min(34, Math.max(12, s * v.s / 6)), align: "center", bold: true, color: mine ? C.hk : "rgba(255,159,67,0.6)" });
    }
  }
}

function drawCell(ctx, v, size, color) {
  const E = Math.floor(D.e / size) * size, N = Math.floor(D.n / size) * size;
  const [x0, y0] = v.px(E, N + size), wpx = size * v.s;
  ctx.fillStyle = color; const a = ctx.globalAlpha; ctx.globalAlpha = a * 0.22; ctx.fillRect(x0, y0, wpx, wpx);
  ctx.globalAlpha = a; ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.strokeRect(x0, y0, wpx, wpx);
  // the corner the reference names
  ctx.beginPath(); ctx.arc(x0, y0 + wpx, 4, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill();
  const ref = size === 100 ? D.six.join(" ") : D.eight.join(" ");
  label(ctx, ref, x0 + 6, y0 + wpx + 14, { color, bold: true, size: 13 });
}

// street directory sheets: the pin's sheet with its squares, its
// neighbours outlined with their numbers
function drawPages(ctx, v, detail) {
  const a = D.atlas, A = G.ATLAS;
  const pw = A.pageW * v.s, ph = A.pageH * v.s;
  if (!detail) {
    ctx.strokeStyle = "rgba(43,47,143,0.8)"; ctx.lineWidth = 2;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      if (!i && !j) continue;
      const W = a.west + i * A.pageW, Nn = a.north - j * A.pageH;
      const pg = G.atlas(W + 1, Nn - 1);
      const [x, y] = v.px(W, Nn);
      if (!inView(v, x + pw / 2, y + ph / 2, pw)) continue;
      ctx.strokeRect(x, y, pw, ph);
      label(ctx, `${pg.page}`, x + pw / 2, y + ph / 2, { size: 26, bold: true, align: "center", color: "rgba(120,130,255,0.75)" });
    }
    return;
  }
  const [x, y] = v.px(a.west, a.north);
  ctx.fillStyle = "rgba(255,250,235,0.10)"; ctx.fillRect(x, y, pw, ph);
  // squares
  ctx.strokeStyle = "rgba(60,70,200,0.9)"; ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 1; k < 8; k++) { ctx.moveTo(x + k * A.square * v.s, y); ctx.lineTo(x + k * A.square * v.s, y + ph); }
  for (let k = 1; k < 10; k++) { ctx.moveTo(x, y + k * A.square * v.s); ctx.lineTo(x + pw, y + k * A.square * v.s); }
  ctx.stroke();
  // the pin's square
  const [sx, sy] = v.px(a.squareWest, a.squareNorth);
  ctx.fillStyle = "rgba(255,211,77,0.28)"; ctx.fillRect(sx, sy, A.square * v.s, A.square * v.s);
  ctx.strokeStyle = C.tm; ctx.lineWidth = 2; ctx.strokeRect(sx, sy, A.square * v.s, A.square * v.s);
  // frame, letters and numbers
  ctx.strokeStyle = "#5865f2"; ctx.lineWidth = 3; ctx.strokeRect(x, y, pw, ph);
  const sq = A.square * v.s, fs = Math.max(10, Math.min(16, sq * 0.3));
  for (let k = 0; k < 8; k++) label(ctx, "ABCDEFGH"[k], x + (k + 0.5) * sq, y + fs * 0.9, { size: fs, bold: true, align: "center", color: "#aab4ff" });
  for (let k = 0; k < 10; k++) label(ctx, String(k + 1), x + 4, y + (k + 0.5) * sq, { size: fs, bold: true, color: "#aab4ff" });
  // page tab
  const tab = `Map ${a.page}`;
  ctx.font = "600 16px system-ui, sans-serif";
  const tw = ctx.measureText(tab).width + 16;
  ctx.fillStyle = "#3b44c4"; ctx.fillRect(x + pw - tw, y - 26, tw, 26);
  label(ctx, tab, x + pw - tw / 2, y - 13, { size: 16, bold: true, align: "center", color: "#ffffff", halo: false });
}

function drawEdges(ctx, v) {
  for (const lon of [lon0 - 3, lon0 + 3]) {
    ctx.strokeStyle = C.edge; ctx.lineWidth = 2;
    const pts = [];
    if (v.cam.span < 50e3) {
      // close in, only the view's few kilometres of the edge
      const la = inv(v.cam.E, v.N0)[1] - 0.05, lb = inv(v.cam.E, v.N1)[1] + 0.05;
      for (let k = 0; k <= 20; k++) pts.push([lon, Math.max(-80, Math.min(84, la + ((lb - la) * k) / 20))]);
    } else for (let k = 0; k <= 300; k++) pts.push([lon, -80 + (164 * k) / 300]);
    strokeLL(ctx, v, pts);
    // label where the edge crosses the pin's latitude, or the view's middle
    const lat = Math.max(-79, Math.min(83, inv(v.cam.E, v.cam.N)[1]));
    const [x, y] = v.px(...fwd(lon, lat));
    const narrow = Math.abs(v.px(...fwd(lon0 + 3, lat))[0] - v.px(...fwd(lon0 - 3, lat))[0]) < 110;
    if (!narrow && inView(v, x, y, -20)) label(ctx, `${lonName(lon)}, zone edge`, x + (lon < lon0 ? -6 : 6), y - 40, { color: C.edge, size: 12, bold: true, align: lon < lon0 ? "right" : "left" });
  }
  // the zone numbers, along the top, where the zones are wide enough
  const lat = Math.max(-79, Math.min(83, inv(v.cam.E, v.N1 - 80 / v.s)[1]));
  const wide = Math.abs(v.px(...fwd(lon0 + 3, lat))[0] - v.px(...fwd(lon0 - 3, lat))[0]) > 110;
  if (wide) for (const [dz, lon] of [[-1, lon0 - 6], [1, lon0 + 6]]) {
    const [x, y] = v.px(...fwd(lon, lat));
    const z = ((zone - 1 + dz + 60) % 60) + 1;
    if (inView(v, x, y, -30)) label(ctx, `zone ${z}`, x, y, { color: "rgba(255,122,184,0.75)", size: 13, align: "center" });
  }
  const [x, y] = v.px(...fwd(lon0, lat));
  label(ctx, `zone ${zone}`, x + (wide ? -8 : 8), y + 18, { color: C.edge, size: 15, bold: true, align: wide ? "right" : "left" });
}

function drawCM(ctx, v) {
  const [x] = v.px(5e5, 0);
  ctx.strokeStyle = C.cm; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, v.h); ctx.stroke();
  label(ctx, `${lonName(lon0)} = E 500 000`, x + 6, 44, { color: C.cm, size: 13, bold: true });
}

function drawEquator(ctx, v) {
  const N = south ? 1e7 : 0, [, y] = v.px(0, N);
  if (y < -10 || y > v.h + 10) return;
  ctx.strokeStyle = C.equator; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(v.w, y); ctx.stroke();
  label(ctx, `equator: N ${grp(N)}`, v.w - 10, y - 10, { color: C.equator, size: 13, bold: true, align: "right" });
}

function drawWidth(ctx, v) {
  const half = G.zoneWidth(0) / 2, N = south ? 1e7 : 0;
  for (const E of [5e5 - half, 5e5 + half]) {
    const [x, y] = v.px(E, N);
    ctx.fillStyle = C.edge; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill();
    label(ctx, `E ${grp(E)}`, x + (E < 5e5 ? -6 : 6), y + 16, { color: C.edge, size: 12, bold: true, align: E < 5e5 ? "right" : "left" });
  }
  const [xa, y] = v.px(5e5 - half, N), [xb] = v.px(5e5 + half, N);
  arrow(ctx, xa, y + 32, xb, y + 32, C.edge, `${grp(2 * half / 1000)} km`);
}

function arrow(ctx, x0, y0, x1, y1, color, text, opts = {}) {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = opts.width || 2;
  if (opts.dash) ctx.setLineDash(opts.dash);
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.setLineDash([]);
  const ang = Math.atan2(y1 - y0, x1 - x0), len = Math.hypot(x1 - x0, y1 - y0);
  if (len > 16) for (const [x, y, a] of [[x1, y1, ang], ...(opts.both === false ? [] : [[x0, y0, ang + Math.PI]])]) {
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.lineTo(x - 9 * Math.cos(a - 0.4), y - 9 * Math.sin(a - 0.4));
    ctx.lineTo(x - 9 * Math.cos(a + 0.4), y - 9 * Math.sin(a + 0.4));
    ctx.closePath(); ctx.fill();
  }
  if (text) {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, vertical = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    const flip = vertical && mx > ctx.canvas.clientWidth - 190;
    label(ctx, text, mx + (vertical ? (flip ? -8 : 8) : 0), my + (vertical ? 0 : -12), { color, size: 13, bold: true, align: vertical ? (flip ? "right" : "left") : "center" });
  }
}

function drawOffsetE(ctx, v) {
  const [xp, yp] = v.px(D.e, D.n), [xc] = v.px(5e5, D.n), [x0] = v.px(0, D.n);
  const y = yp + 26;
  arrow(ctx, x0, y, xc, y, C.hk, "false easting 500 000", { dash: [6, 4] });
  if (Math.abs(xp - xc) > 3) arrow(ctx, xc, y + 22, xp, y + 22, C.km, `${grp(D.fromCM)} m`, { both: false });
  else label(ctx, `+${grp(D.fromCM)} m`, xc + 8, y + 22, { color: C.km, size: 13, bold: true });
}

function drawOffsetN(ctx, v) {
  const eq = south ? 1e7 : 0;
  const [xp, yp] = v.px(D.e, D.n), [, ye] = v.px(0, eq), [, y0] = v.px(0, 0);
  const x = xp + 34;
  arrow(ctx, x, ye, x, yp, C.km, `${grp(south ? 1e7 - Math.floor(D.n) : D.n)} m`, { both: false });
  if (south && y0 > -50 && y0 < v.h + 4000) arrow(ctx, x + 70, y0, x + 70, ye, C.hk, "false northing 10 000 000", { dash: [6, 4] });
}

function drawPole(ctx, v) {
  const N = G.poleNorthing(south), [x, y] = v.px(5e5, N);
  if (!inView(v, x, y)) return;
  ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill();
  label(ctx, `${south ? "South" : "North"} Pole: E 500 000, N ${grp(N)}`, x + 8, y + (south ? -14 : 14), { size: 12, bold: true });
}

function drawOrigin(ctx, v) {
  const [x, y] = v.px(0, 0);
  ctx.strokeStyle = "rgba(255,255,255,0.75)"; ctx.lineWidth = 1.5; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(v.w, y); ctx.moveTo(x, y); ctx.lineTo(x, 0); ctx.stroke(); ctx.setLineDash([]);
  if (!inView(v, x, y)) return;
  ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.fill();
  ctx.strokeStyle = C.bg; ctx.lineWidth = 2; ctx.stroke();
  const [lon, lat] = D.origin;
  label(ctx, "0, 0", x - 10, y - 16, { size: 16, bold: true, align: "right" });
  label(ctx, `is ${fmtLat(lat)} ${fmtLon(lon)}`, x - 10, y + 4, { size: 12, color: "#cfd8e6", align: "right" });
}

function drawScale(ctx, v) {
  // k across the view by columns; it hardly changes along a column
  const step = 3;
  for (let x = 0; x < v.w; x += step) {
    const [E] = v.en(x + step / 2, 0);
    const lat = Math.max(-80, Math.min(84, P.lat));
    const lon = inv(E, fwd(lon0, lat)[1])[0];
    const k = isFinite(lon) ? G.scaleAndConvergence(lon, lat, zone).k : 1;
    const ppm = (k - 1) * 1e6, a = Math.min(1, Math.abs(ppm) / 1000);
    ctx.fillStyle = ppm < 0 ? `rgba(77,160,255,${0.1 + 0.3 * a})` : `rgba(255,150,60,${0.1 + 0.3 * a})`;
    ctx.fillRect(x, 0, step, v.h);
  }
  // the lines of true scale
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.5; ctx.setLineDash([7, 5]);
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    let pen = false;
    for (let lat = -80; lat <= 84; lat += 1) {
      const N = fwd(lon0, lat)[1], [x, y] = v.px(5e5 + sgn * G.trueScaleOffset(lat, zone), N);
      if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      pen = true;
    }
    ctx.stroke();
  }
  ctx.setLineDash([]);
  const [, yp] = v.px(0, D.n);
  for (const sgn of [-1, 1]) {
    const [x] = v.px(5e5 + sgn * G.trueScaleOffset(P.lat, zone), 0);
    label(ctx, "k = 1", x + 6, yp + 60, { size: 13, bold: true });
  }
  const [xc] = v.px(5e5, 0);
  label(ctx, `k = ${M.K0}`, xc + 6, yp + 90, { size: 13, bold: true, color: "#9cc8ff" });
}

// the town's streets, and one street with the squares it crosses
function strokeXY(ctx, v, xy) {
  ctx.beginPath();
  for (let k = 0; k < xy.length; k += 2) {
    const x = v.w / 2 + (xy[k] - v.cam.E) * v.s, y = v.h / 2 - (xy[k + 1] - v.cam.N) * v.s;
    if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.stroke();
}
function drawStreets(ctx, v, keep, color, width) {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const s of SX.streets) if (!keep || keep(s)) strokeXY(ctx, v, s.xy);
}
function drawStreetSquares(ctx, v, r, squares = true) {
  if (!r) return;
  const sq = 500 * v.s;
  if (squares) for (const q of r.squares) {
    const [x, y] = v.px(q.west, q.north), main = q === r.ref;
    ctx.fillStyle = main ? "rgba(255,211,77,0.32)" : "rgba(255,211,77,0.14)"; ctx.fillRect(x, y, sq, sq);
    ctx.strokeStyle = C.tm; ctx.lineWidth = main ? 2.5 : 1; ctx.strokeRect(x, y, sq, sq);
    if (sq > 44) label(ctx, refText(q), x + 4, y + 10, { size: Math.min(13, sq / 5), bold: main, color: "#ffe9a8" });
  }
  for (const s of SX.streets) if (s.name === r.name) {
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(5,7,13,0.75)"; ctx.lineWidth = 7; strokeXY(ctx, v, s.xy);
    ctx.strokeStyle = C.tm; ctx.lineWidth = 3.5; strokeXY(ctx, v, s.xy);
  }
  const [x, y] = v.px(r.ref.west + 250, r.ref.north - 250);
  label(ctx, r.name, x, y, { size: 14, bold: true, align: "center", color: "#ffffff" });
}
// the directory's page lattice (4 by 5 km everywhere) and the page numbers
function drawPageLines(ctx, v) {
  const W = G.ATLAS.pageW, H = G.ATLAS.pageH, pw = W * v.s, ph = H * v.s;
  ctx.strokeStyle = "#5865f2"; ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let E = Math.ceil(v.E0 / W) * W; E <= v.E1; E += W) { const [x] = v.px(E, 0); ctx.moveTo(x, 0); ctx.lineTo(x, v.h); }
  for (let N = Math.ceil(v.N0 / H) * H; N <= v.N1; N += H) { const [, y] = v.px(0, N); ctx.moveTo(0, y); ctx.lineTo(v.w, y); }
  ctx.stroke();
  if (pw < 40) return;
  // each page's number in the top-left corner of the part of it in view
  const size = Math.max(14, Math.min(24, pw / 9));
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  for (let E = Math.floor(v.E0 / W) * W; E < v.E1; E += W) for (let N = Math.ceil(v.N0 / H) * H; N <= v.N1 + H; N += H) {
    const [x0, y0] = v.px(E, N), [x1, y1] = v.px(E + W, N - H);
    const text = `Map ${G.atlas(E + 1, N - 1).page}`, tw = ctx.measureText(text).width;
    const lx = Math.max(x0, 0) + 8, ly = Math.max(y0, 0) + size * 0.8 + 6;
    if (lx + tw > Math.min(x1, v.w) - 4 || ly + size > Math.min(y1, v.h)) continue;
    label(ctx, text, lx, ly, { size, bold: true, color: "#b9c1ff" });
    ctx.font = `600 ${size}px system-ui, sans-serif`;
  }
}
function drawCorner(ctx, v) {
  const c = SX.corner, [x, y] = v.px(c.e, c.n);
  ctx.fillStyle = C.hk; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, 7, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  label(ctx, `E ${grp(c.e)}, N ${grp(c.n)}`, x - 12, y + 18, { size: 13, bold: true, align: "right", color: "#ffd9b0" });
}

// the Antarctic station down the zone: where it is, how far it is from the
// equator, and how wide the zone is there
function drawStation(ctx, v) {
  const s = STN.d, [x, y] = v.px(s.e, s.n);
  if (!inView(v, x, y)) return;
  ctx.fillStyle = "#7ee8fa"; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x, y - 8); ctx.lineTo(x + 8, y); ctx.lineTo(x, y + 8); ctx.lineTo(x - 8, y); ctx.closePath(); ctx.fill(); ctx.stroke();
  label(ctx, STN.town ? STN.name : `${STN.name} station`, x + 12, y - 9, { size: 14, bold: true });
  label(ctx, `E ${grp(s.e)}, N ${grp(s.n)}`, x + 12, y + 9, { size: 12, color: "#cfe9ff" });
}
function drawStationN(ctx, v) {
  const s = STN.d, [xs, ys] = v.px(s.e, s.n), [, ye] = v.px(0, 1e7);
  arrow(ctx, xs - 34, ye, xs - 34, ys, C.km, `${grp(1e7 - Math.floor(s.n))} m`, { both: false });
}
function drawStationWidth(ctx, v) {
  const lat = STN.lat, [xa, ya] = v.px(...fwd(lon0 - 3, lat)), [xb, yb] = v.px(...fwd(lon0 + 3, lat)), y = Math.max(ya, yb) + 46;
  arrow(ctx, xa, y, xb, y, C.edge, `${grp(G.zoneWidth(lat) / 1000)} km`);
}

function drawPin(ctx, v) {
  const [x, y] = v.px(D.e, D.n);
  if (!inView(v, x, y)) return;
  ctx.fillStyle = C.pin; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
  label(ctx, P.name, x + 10, y - 10, { size: 14, bold: true });
}

// ---------------------------------------------------------------- web map tiles, warped into the grid
//
// OpenStreetMap anywhere; in Tasmania theLIST's own basemaps (ArcGIS tile
// caches on the same Web Mercator XYZ scheme): the Topographic map for the
// street steps and the Emergency Services map book cartography for the map
// book steps. theLIST's tiles are loaded without CORS (their servers allow
// only some origins); the canvas is only drawn on, never read back.

const LIST = "https://services.thelist.tas.gov.au/arcgis/rest/services/Basemaps/";
const TILESRC = {
  tiles: { url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`, max: 19, cors: true,
    credit: `Map tiles &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>` },
  topo: { url: (z, x, y) => `${LIST}Topographic/MapServer/tile/${z}/${y}/${x}`, max: 18, cors: false,
    credit: `Topographic basemap: <a href="https://www.thelist.tas.gov.au/">the LIST</a> &copy; State of Tasmania` },
  mapbook: { url: (z, x, y) => `${LIST}ESgisMapBookPUBLIC/MapServer/tile/${z}/${y}/${x}`, max: 15, cors: false,
    credit: `Emergency Services map book basemap: <a href="https://www.thelist.tas.gov.au/">the LIST</a> &copy; State of Tasmania` }
};

const tiles = new Map();
function tile(src, z, x, y) {
  const key = `${src}/${z}/${x}/${y}`;
  let t = tiles.get(key);
  if (!t) {
    t = { img: new Image(), ok: false };
    if (TILESRC[src].cors) t.img.crossOrigin = "anonymous";
    t.img.onload = () => { t.ok = true; schedule(); };
    t.img.onerror = () => { t.bad = true; };
    t.img.src = TILESRC[src].url(z, x, y);
    tiles.set(key, t);
    if (tiles.size > 600) tiles.delete(tiles.keys().next().value);
  }
  return t;
}
const tileLon = (x, z) => (x / 2 ** z) * 360 - 180;
const tileLat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / D2R;

function drawTiles(ctx, v, dpr, which = "tiles") {
  const ll = viewLL(v);
  if (!isFinite(ll.lo0)) return;
  const lat = (ll.la0 + ll.la1) / 2;
  let z = Math.round(Math.log2(156543.03 * Math.cos(lat * D2R) * v.s * Math.min(dpr, 1.5)));
  z = Math.max(2, Math.min(TILESRC[which].max, z));
  let x0, x1, y0, y1;
  for (;;) {
    const n = 2 ** z;
    x0 = Math.floor(((ll.lo0 + 180) / 360) * n); x1 = Math.floor(((ll.lo1 + 180) / 360) * n);
    const ty = (la) => Math.floor(((1 - Math.log(Math.tan(Math.PI / 4 + (la * D2R) / 2)) / Math.PI) / 2) * n);
    y0 = ty(Math.min(85, ll.la1)); y1 = ty(Math.max(-85, ll.la0));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 140 || z <= 2) break;
    z--;
  }
  const sub = z >= 12 ? 1 : z >= 8 ? 2 : 6;
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    let src = null, za = z, xa = x, ya = y;
    const t = tile(which, z, x, y);
    if (t.ok) src = t;
    else for (let up = 1; up <= 5 && za > 0; up++) {
      za--; xa >>= 1; ya >>= 1;
      const p = tiles.get(`${which}/${za}/${xa}/${ya}`);
      if (p && p.ok) { src = p; break; }
    }
    if (src) warpTile(ctx, v, dpr, src.img, z, x, y, za, xa, ya, sub);
  }
}

function warpTile(ctx, v, dpr, img, z, x, y, za, xa, ya, sub) {
  const f = 2 ** (z - za), size = 256 / f;
  const ox = (x - xa * f) * size, oy = (y - ya * f) * size;
  const P2 = [];
  for (let j = 0; j <= sub; j++) {
    const row = [];
    for (let i = 0; i <= sub; i++) row.push(v.px(...fwd(tileLon(x + i / sub, z), tileLat(y + j / sub, z))));
    P2.push(row);
  }
  const cell = size / sub;
  for (let j = 0; j < sub; j++) for (let i = 0; i < sub; i++) {
    const p00 = P2[j][i], p10 = P2[j][i + 1], p01 = P2[j + 1][i], p11 = P2[j + 1][i + 1];
    const minx = Math.min(p00[0], p10[0], p01[0], p11[0]), maxx = Math.max(p00[0], p10[0], p01[0], p11[0]);
    const miny = Math.min(p00[1], p10[1], p01[1], p11[1]), maxy = Math.max(p00[1], p10[1], p01[1], p11[1]);
    if (maxx < 0 || minx > v.w || maxy < 0 || miny > v.h) continue;
    const sx = ox + i * cell, sy = oy + j * cell;
    const a = (p10[0] - p00[0]) / cell, b = (p10[1] - p00[1]) / cell, c = (p01[0] - p00[0]) / cell, d = (p01[1] - p00[1]) / cell;
    const e = p00[0] - a * sx - c * sy, ff = p00[1] - b * sx - d * sy;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // clip to the quad, grown half a pixel so neighbours meet
    const cx = (p00[0] + p11[0]) / 2, cy = (p00[1] + p11[1]) / 2, g = (p) => { const dx = p[0] - cx, dy = p[1] - cy, l = Math.hypot(dx, dy) || 1; return [p[0] + (dx / l) * 0.6, p[1] + (dy / l) * 0.6]; };
    ctx.beginPath();
    for (const [k, p] of [p00, p10, p11, p01].map(g).entries()) k ? ctx.lineTo(...p) : ctx.moveTo(...p);
    ctx.closePath(); ctx.clip();
    ctx.setTransform(dpr * a, dpr * b, dpr * c, dpr * d, dpr * e, dpr * ff);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- the globe

let globeBuf = null;
function drawGlobe(ctx, cam, L, w, h) {
  const R = (Math.min(w, h) / 2) * 0.92 * cam.zoom, cx = w / 2, cy = h / 2;
  const [lc, pc] = cam.globe, l0 = lc * D2R, p0 = pc * D2R, sp0 = Math.sin(p0), cp0 = Math.cos(p0);
  const proj = (lon, lat) => {
    const l = lon * D2R - l0, p = lat * D2R, cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l);
    const cosc = sp0 * sp + cp0 * cp * cl;
    return [cx + R * cp * Math.sin(l), cy - R * (cp0 * sp - sp0 * cp * cl), cosc];
  };
  // raster: zones, the pin's zone, the polar caps, lit from the viewer
  const sc = Math.min(1, Math.sqrt(260000 / (w * h)));
  const bw = Math.max(2, Math.round(w * sc)), bh = Math.max(2, Math.round(h * sc));
  if (!globeBuf || globeBuf.width !== bw || globeBuf.height !== bh) { globeBuf = document.createElement("canvas"); globeBuf.width = bw; globeBuf.height = bh; }
  const g = globeBuf.getContext("2d"), img = g.createImageData(bw, bh), px = img.data;
  const zA = L("zones"), uA = L("ups");
  for (let j = 0; j < bh; j++) {
    const y = -((j + 0.5) / sc - cy) / R;
    for (let i = 0; i < bw; i++) {
      const x = ((i + 0.5) / sc - cx) / R, r2 = x * x + y * y, o = 4 * (j * bw + i);
      if (r2 > 1) { px[o + 3] = 0; continue; }
      const z = Math.sqrt(1 - r2);
      const lat = Math.asin(z * sp0 + y * cp0) / D2R;
      const lon = (l0 + Math.atan2(x, z * cp0 - y * sp0)) / D2R;
      let col = [24, 40, 66];
      const inUTM = lat >= -80 && lat < 84;
      if (inUTM) {
        const zn = M.zoneOf(lon, lat);
        const zc = zn === zone ? (M.bandOf(lat) === D.band ? [190, 110, 30] : [120, 72, 26]) : zn % 2 ? [30, 56, 96] : [22, 44, 78];
        col = col.map((c, k) => c + (zc[k] - c) * zA);
      } else {
        const pc2 = [92, 50, 120];
        col = col.map((c, k) => c + (pc2[k] - c) * Math.max(uA, zA * 0.3));
      }
      const lit = 0.45 + 0.55 * z;
      px[o] = col[0] * lit; px[o + 1] = col[1] * lit; px[o + 2] = col[2] * lit; px[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(globeBuf, 0, 0, w, h);

  const line = (pts, color, width = 1) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    let pen = false;
    for (const [lon, lat] of pts) {
      const [x, y, c] = proj(lon, lat);
      if (c < 0) { pen = false; continue; }
      if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      pen = true;
    }
    ctx.stroke();
  };
  // coastlines
  if (coast110) {
    ctx.strokeStyle = "rgba(225,240,255,0.8)"; ctx.lineWidth = 0.9; ctx.beginPath();
    for (const l of coast110) {
      let pen = false;
      for (let k = 0; k < l.length; k += 2) {
        const [x, y, c] = proj(l[k], l[k + 1]);
        if (c < 0) { pen = false; continue; }
        if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        pen = true;
      }
    }
    ctx.stroke();
  }
  // band lines and letters
  const bA = Math.max(L("bands"), L("bandsLight"));
  if (bA > 0.01) {
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * bA;
    for (let b = 0; b <= 20; b++) {
      const lat = b === 20 ? 84 : -80 + 8 * b, pts = [];
      for (let lon = -180; lon <= 180; lon += 2) pts.push([lon, lat]);
      line(pts, "rgba(255,211,77,0.55)", 1);
    }
    if (L("bands") > 0.01) {
      ctx.globalAlpha = a0 * L("bands");
      for (let dz = -3; dz <= 3; dz++) for (let b = 0; b < 20; b++) {
        const z = ((zone - 1 + dz + 60) % 60) + 1;
        const band = M.BANDS[b], lr = M.gridZoneLon(z, band);
        if (!lr) continue;
        const [la, lb] = M.bandRange(band), [x, y, c] = proj((lr[0] + lr[1]) / 2, (la + lb) / 2);
        const mine = z === zone && band === D.band;
        if (c > 0.15) label(ctx, `${z}${band}`, x, y, { size: mine ? 14 : 11, bold: mine, align: "center", color: z === zone ? "#ffe2a8" : "#e7eefc" });
      }
    }
    ctx.globalAlpha = a0;
  }
  // zone numbers along the equator
  if (zA > 0.01) {
    for (let z = 1; z <= 60; z++) {
      const [x, y, c] = proj(6 * z - 183, south ? -4 : 4);
      if (c > 0.25) label(ctx, String(z), x, y, { size: z === zone ? 15 : 11, bold: z === zone, align: "center", color: z === zone ? "#ffd8a0" : "rgba(230,238,252,0.85)" });
    }
    const pts = [];
    for (let lon = -180; lon <= 180; lon += 2) pts.push([lon, 0]);
    line(pts, "rgba(255,211,77,0.7)", 1.2);
  }
  // UPS: the caps' edges and the grid on the south (or north) plane
  if (uA > 0.01) {
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * uA;
    for (const lat of [-80, 84]) { const pts = []; for (let lon = -180; lon <= 180; lon += 2) pts.push([lon, lat]); line(pts, "#d6a6ff", 2); }
    const north = !south || cam.globe[1] > 0;
    for (let k = -3; k <= 3; k++) {
      const c = 2e6 + k * 5e5, ptsE = [], ptsN = [];
      for (let q = -1.6e6; q <= 1.6e6; q += 4e4) {
        ptsE.push(M.fromUPS(north, c, 2e6 + q));
        ptsN.push(M.fromUPS(north, 2e6 + q, c));
      }
      const keep = (p) => (north ? p[1] > 72 : p[1] < -72);
      line(ptsE.filter(keep), k ? "rgba(214,166,255,0.55)" : "#ffffff", k ? 1 : 2);
      line(ptsN.filter(keep), k ? "rgba(214,166,255,0.55)" : "#ffffff", k ? 1 : 2);
    }
    // labels on the axes
    const q = M.fromUPS(north, 2e6 + 1.2e6, 2e6), r = M.fromUPS(north, 2e6, 2e6 + 1.2e6);
    let [x, y, c] = proj(...q);
    if (c > 0) label(ctx, "N 2 000 000", x, y - 10, { size: 12, bold: true });
    [x, y, c] = proj(...r);
    if (c > 0) label(ctx, "E 2 000 000", x + 6, y, { size: 12, bold: true });
    for (const [lt, lon] of north ? [["Y", -90], ["Z", 90]] : [["A", -90], ["B", 90]]) {
      [x, y, c] = proj(lon, north ? 87 : -86.5);
      if (c > 0) label(ctx, lt, x, y, { size: 22, bold: true, align: "center", color: "#f0dcff" });
    }
    [x, y, c] = proj(0, north ? 90 : -90);
    if (c > 0) { ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill(); }
    ctx.globalAlpha = a0;
  }
  // NZTM's own axes, back to its 0,0
  if (NZ && L("nzOrigin") > 0.01) {
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * L("nzOrigin");
    const cm = []; for (let lat = -90; lat <= -30; lat += 1) cm.push([173, lat]);
    line(cm, C.cm, 2);
    const eAxis = [], nAxis = [];
    for (let n = 0; n <= 1e7; n += 1e5) eAxis.push(Z.fromGrid(0, n));
    for (let e = 0; e <= 16e5; e += 4e4) nAxis.push(Z.fromGrid(e, 0));
    line(eAxis, "rgba(255,255,255,0.8)", 1.5); line(nAxis, "rgba(255,255,255,0.8)", 1.5);
    const [ol, op] = Z.fromGrid(0, 0);
    let [x, y, c] = proj(ol, op);
    if (c > 0) {
      ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.fill();
      label(ctx, "NZTM 0, 0", x + 10, y - 8, { size: 15, bold: true });
      label(ctx, `${fmtLat(op)} ${fmtLon(ol)}`, x + 10, y + 10, { size: 12, color: "#cfd8e6" });
    }
    [x, y, c] = proj(...Z.fromGrid(0, 5e6));
    if (c > 0) label(ctx, "E 0", x + 6, y, { size: 12, bold: true });
    [x, y, c] = proj(173, -32);
    if (c > 0) label(ctx, `173${DEG}E`, x + 6, y, { size: 12, bold: true, color: C.cm });
    ctx.globalAlpha = a0;
  }
  // Antarctic stations and their zones
  if (L("stations") > 0.01) {
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * L("stations");
    const marks = [];
    for (const s of Object.values(STATIONS)) {
      if (!(s.lat > -80)) continue;
      const z = M.zoneOf(s.lon, s.lat), out = [];
      for (let lat = -80; lat <= -60; lat += 1) out.push([6 * z - 183, lat]);
      for (let lat = -60; lat >= -80; lat -= 1) out.push([6 * z - 177, lat]);
      line(out, "rgba(126,232,250,0.7)", 1.2);
      const [x, y, c] = proj(s.lon, s.lat);
      if (c > 0.1 && Math.abs(s.lon - P.lon) > 0.05) marks.push({ x, y, text: `${s.name}, ${z}${M.bandOf(s.lat)}` });
    }
    for (const m of marks) {
      const { x, y } = m, crowded = marks.some((o) => o.x - x > 0 && o.x - x < 130 && Math.abs(o.y - y) < 24);
      ctx.fillStyle = "#7ee8fa"; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x, y - 6); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 6); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fill(); ctx.stroke();
      label(ctx, m.text, crowded ? x - 9 : x + 9, y - 8, { size: 13, bold: true, color: "#cff6ff", align: crowded ? "right" : "left" });
    }
    ctx.globalAlpha = a0;
  }
  // the pin's zone outline and the pin
  const out = [];
  for (let lat = -80; lat <= 84; lat += 2) out.push([lon0 - 3, lat]);
  for (let lat = 84; lat >= -80; lat -= 2) out.push([lon0 + 3, lat]);
  line(out, "#ffb35c", 1.6);
  const [x, y, c] = proj(P.lon, P.lat);
  if (c > 0) {
    ctx.fillStyle = C.pin; ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    label(ctx, P.name, x + 9, y - 9, { size: 13, bold: true });
  }
  // the rim
  ctx.strokeStyle = "rgba(160,200,255,0.5)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.stroke();
}

// ---------------------------------------------------------------- scale bar and credit

function updateScalebar(f) {
  const bar = $("scalebar");
  if (!view || f.globeAlpha > 0.5) { bar.hidden = true; return; }
  bar.hidden = false;
  const target = 120 / view.s;
  const p = 10 ** Math.floor(Math.log10(target));
  const m = [1, 2, 5, 10].map((k) => k * p).filter((x) => x <= target).pop();
  bar.querySelector("span").style.width = `${m * view.s}px`;
  bar.querySelector("b").textContent = m >= 1000 ? `${grp(m / 1000)} km of grid` : `${m} m of grid`;
  const st = STEPS[f.i], srcs = st ? Object.keys(TILESRC).filter((k) => (st.L[k] || 0) > 0) : [];
  const books = T && st && ["real", "saPage", "mbPage", "saAll", "mbAll", "inset"].some((k) => st.L[k]);
  const streets = SX && st && ["streets", "pick", "near", "cross", "atCorner"].some((k) => st.L[k]);
  const aadc = CA && st && st.L.aadc;
  $("credit").innerHTML = (srcs.length ? srcs.map((k) => TILESRC[k].credit).join("; ") : "Coastlines: Natural Earth") +
    (books && !srcs.some((k) => k !== "tiles") ? `; book pages: the LIST &copy; State of Tasmania` : books ? " (and book pages)" : "") +
    (streets ? `; streets: <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL)` : "") +
    (aadc ? `; ${CA.name} map: <a href="${CA.m.source}">Australian Antarctic Data Centre</a> &copy; Commonwealth of Australia ${CA.m.date.slice(0, 4)}, CC BY 4.0` : "");
}

// ---------------------------------------------------------------- input

const placeSel = $("place");
for (const [name, lon, lat] of PLACES) placeSel.add(new Option(name, `${lon},${lat}`));
placeSel.add(new Option("A clicked point", "custom"));
function syncPlaceSel() {
  const v = state.at || `${PLACES[0][1]},${PLACES[0][2]}`;
  placeSel.value = [...placeSel.options].some((o) => o.value === v) ? v : "custom";
}
placeSel.addEventListener("change", () => {
  if (placeSel.value === "custom") return;
  state.at = placeSel.value === `${PLACES[0][1]},${PLACES[0][2]}` ? "" : placeSel.value;
  user = { dE: 0, dN: 0, z: 1 };
  writeHash(); setPlace(); syncPlaceSel(); schedule();
});

$("prev").addEventListener("click", () => goTo(Math.round(t) - 1));
$("steps").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-street]");
  if (b) { pick = b.dataset.street; showPick(); schedule(); }
  // a link to start the story somewhere else
  const a = e.target.closest("a[data-place]");
  if (a) {
    e.preventDefault();
    state.at = a.dataset.place === `${PLACES[0][1]},${PLACES[0][2]}` ? "" : a.dataset.place;
    user = { dE: 0, dN: 0, z: 1 };
    setPlace(); syncPlaceSel();
    if (embed) t = 0;
    goTo(0); schedule();
  }
});
$("next").addEventListener("click", () => goTo(Math.round(t) + 1));
$("jump").addEventListener("change", (e) => goTo(+e.target.value));

// drag to pan and pinch or wheel to zoom the plane (the step's camera comes
// back at the next step, or with Recentre); a click in the local steps
// moves the pin
let down = null, moved = false;
const ptrs = new Map();
const zoomAt = (k, x, y) => {
  if (!view) return;
  const r = map.getBoundingClientRect(), [E, N] = view.en(x - r.left, y - r.top);
  const z = Math.max(0.05, Math.min(20, user.z * k)), f = z / user.z;
  // keep E, N under the cursor
  user.dE += (E - view.cam.E) * (1 - f); user.dN += (N - view.cam.N) * (1 - f); user.z = z;
  schedule();
};
map.addEventListener("pointerdown", (e) => {
  ptrs.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptrs.size === 1) { down = [e.clientX, e.clientY]; moved = false; }
  map.setPointerCapture(e.pointerId);
});
map.addEventListener("pointermove", (e) => {
  const prev = ptrs.get(e.pointerId);
  if (!prev || !view) return;
  if (ptrs.size === 1) {
    if (!moved && Math.hypot(e.clientX - down[0], e.clientY - down[1]) <= 4) return;
    moved = true;
    user.dE -= (e.clientX - prev[0]) / view.s; user.dN += (e.clientY - prev[1]) / view.s;
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    schedule();
  } else if (ptrs.size === 2) {
    moved = true;
    const other = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
    const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]), d1 = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
    ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    user.dE -= (e.clientX - prev[0]) / 2 / view.s; user.dN += (e.clientY - prev[1]) / 2 / view.s;
    if (d0 > 0 && d1 > 0) zoomAt(d0 / d1, (e.clientX + other[0]) / 2, (e.clientY + other[1]) / 2);
    schedule();
  }
});
const lift = (e) => { ptrs.delete(e.pointerId); };
map.addEventListener("pointercancel", lift);
map.addEventListener("wheel", (e) => {
  if (!view) return;
  e.preventDefault();
  zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX, e.clientY);
}, { passive: false });
$("recentre").addEventListener("click", () => { user = { dE: 0, dN: 0, z: 1 }; schedule(); });
map.addEventListener("pointerup", (e) => {
  lift(e);
  if (!down || moved || ptrs.size || !view) { if (!ptrs.size) down = null; return; }
  down = null;
  const st = STEPS[Math.round(t)] || {}, r = map.getBoundingClientRect();
  // in the street index, a click picks the street under it
  if (st.pickStreet && SX) {
    const [E, N] = view.en(e.clientX - r.left, e.clientY - r.top), hit = G.nearestStreet(SX.streets, E, N);
    if (hit && hit.distance * view.s < 16) { pick = hit.name; showPick(); schedule(); }
    return;
  }
  if (!st.click) return;
  const [lon, lat] = inv(...view.en(e.clientX - r.left, e.clientY - r.top));
  if (!(lat > -80 && lat < 84)) return;
  state.at = `${lon.toFixed(5)},${lat.toFixed(5)}`;
  writeHash(); setPlace(); syncPlaceSel(); schedule();
});

// the reference card folds to its first row (always so on a phone to start)
const bar = $("refbar");
if (window.matchMedia("(max-width: 820px)").matches) bar.classList.add("min");
bar.addEventListener("click", () => bar.classList.toggle("min"));

$("panel").addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("scroll", onScroll, { passive: true });
window.addEventListener("hashchange", () => {
  const at = state.at;
  readHash();
  if (state.at !== at) { setPlace(); syncPlaceSel(); }
  schedule();
});
new ResizeObserver(() => { if (!embed) t = scrollT(); schedule(); }).observe($("stage"));

shareLinks("playproj: Grid references", { height: 600 });
NZD = await fetch(new URL("../data/nz-topo50.json", import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? { ...j, has: new Set(j.sheets) } : null)).catch(() => null);
MR = await fetch(new URL("../data/tas-mapref.json", import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((j) => (j ? R.read(j) : null)).catch(() => null);
TS = await fetch(new URL("../data/carnarvon-streets.json", import.meta.url)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
AM = (await Promise.all(["casey", "davis", "mawson"].map((k) => fetch(new URL(`../data/aadc-${k}.json`, import.meta.url))
  .then((r) => (r.ok ? r.json() : null)).catch(() => null)))).filter(Boolean);
setPlace();
syncPlaceSel();
// start at the step in the hash
const s0 = Math.min(STEPS.length - 1, state.s);
if (s0 > 0) {
  if (embed) t = s0;
  else requestAnimationFrame(() => { scrollToStep(s0, "auto"); t = scrollT(); schedule(); });
}
if (embed) document.body.classList.add("gridref-embed");
$("jump").value = String(s0);
schedule();

loadCoastline("50m").then((c) => { coast50 = c; coastZone = null; schedule(); }).catch(() => {});
loadCoastline("110m").then((c) => { coast110 = c; schedule(); }).catch(() => {});
