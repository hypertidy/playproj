// playproj: paper relief
//
// A square of real ground cut out as a paper tile: a map (or plain plaster,
// or layer tints) draped on true heights, set on a studio table under a
// low sun, with its sides cut through the layers under the top: rock, the
// water in an ice shelf's cavity (or the open sea, when asked), and ice.
// Every layer is a cloud-optimised GeoTIFF read in place at the overview
// that fits the tile, in the CRS it is stored in, resampled onto one grid
// in the tile's CRS. The first source is the printed IBCSO v2 chart on
// IBCSO's bed and ice surface, all in EPSG:9354; the others show the same
// pipeline on GEBCO 2026 (lon/lat, cut on an equal-area plane about the
// centre) and the Tasmania 2 m DEM (MGA zone 55), and Custom takes any
// elevation and map COG the browser can read.

import * as THREE from "three";
import * as P from "../src/core/paper.js";
import { polarStere, projString } from "../src/core/polarstere.js";
import { loadScript } from "./basemap-load.js";
import { makeStage, readParams, hashWriter, shareLinks, oneOf } from "../src/scene/index.js";

const $ = (id) => document.getElementById(id);
const GEOTIFF_JS = "https://cdn.jsdelivr.net/npm/geotiff@3.0.5/dist-browser/geotiff.js";
const CAVEAT = "For illustration only: not survey, engineering or planning data.";
const S3 = "https://s3.us-west-2.amazonaws.com/us-west-2.opendata.source.coop";
const IB = `${S3}/ausantarctic/ibcso/v2`;
const WIDTH = 10; // the tile is this many world units across
const LIST_TOPO = "https://services.thelist.tas.gov.au/arcgis/rest/services/Basemaps/Topographic/MapServer/tile/{z}/{y}/{x}";

// ---------------------------------------------------------------- CRS

// PROJ strings by EPSG code: the ones the sources here use, and a few
// neighbours a custom COG is likely to be in. proj4 knows 4326 and 3857.
const DEFS = {
  3031: projString("EPSG:3031"),
  9354: projString("EPSG:9354"),
  3976: projString("EPSG:3976"),
  3577: "+proj=aea +lat_0=0 +lon_0=132 +lat_1=-18 +lat_2=-36 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs",
  3112: "+proj=lcc +lat_0=0 +lon_0=134 +lat_1=-18 +lat_2=-36 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs"
};
for (let z = 49; z <= 58; z++) {
  DEFS[28300 + z] = `+proj=utm +zone=${z} +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
  DEFS[7800 + z] = `+proj=utm +zone=${z} +south +ellps=GRS80 +units=m +no_defs`;
  DEFS[32700 + z] = `+proj=utm +zone=${z} +south +datum=WGS84 +units=m +no_defs`;
}
const defOf = (epsg) => DEFS[epsg] || (epsg === 4326 ? "EPSG:4326" : epsg === 3857 ? "EPSG:3857" : null);
const laea = (lon, lat) => `+proj=laea +lat_0=${lat} +lon_0=${lon} +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs`;

// ---------------------------------------------------------------- sources

const IBCSO_CREDIT = "IBCSO v2: Dorschel et al. (2022), doi:10.1594/PANGAEA.937574, CC BY 4.0; chart and grids as COGs on Source Cooperative (ausantarctic)";
const SOURCES = {
  "ibcso-chart": {
    name: "IBCSO v2 chart on IBCSO's bed and ice surface",
    crs: 9354, top: `${IB}/cog/ice_surface.tif`, bed: `${IB}/cog/bed.tif`, drape: `${IB}/chart/ibcso-v2-chart.tif`,
    mode: "map", credit: IBCSO_CREDIT,
    places: [
      { key: "prydz", name: "Prydz Bay and the Amery Ice Shelf", lon: 72, lat: -69.6, size: 900 },
      { key: "peninsula", name: "Antarctic Peninsula", lon: -62, lat: -66.5, size: 1200 },
      { key: "ross", name: "Ross Sea and the Transantarctic Mountains", lon: 178, lat: -77, size: 1500 },
      { key: "george", name: "George V Land and the Mertz Glacier", lon: 145, lat: -66.5, size: 700 },
      { key: "kerguelen", name: "Kerguelen Plateau and Heard Island", lon: 74, lat: -53.5, size: 1200 },
      { key: "continent", name: "The whole continent", lon: 0, lat: -90, size: 6600 }
    ]
  },
  "ibcso-bed": {
    name: "IBCSO v2 bed and ice surface, no map",
    crs: 9354, top: `${IB}/cog/ice_surface.tif`, bed: `${IB}/cog/bed.tif`, drape: null,
    mode: "plaster", credit: IBCSO_CREDIT,
    places: null // the chart's
  },
  gebco: {
    name: "GEBCO 2026, anywhere (equal-area about the centre)",
    crs: "laea", top: `${S3}/ausantarctic/gebco/GEBCO_2026.tif`, bed: null, drape: null,
    mode: "tint", credit: "GEBCO Compilation Group (2026) GEBCO 2026 Grid, as a COG on Source Cooperative (ausantarctic)",
    places: [
      { key: "tasmania", name: "Tasmania and its shelf", lon: 146.6, lat: -42.1, size: 500 },
      { key: "macquarie", name: "Macquarie Island and its ridge", lon: 158.9, lat: -54.6, size: 250 },
      { key: "storm", name: "Storm Bay and the Derwent", lon: 147.6, lat: -43.2, size: 80 },
      { key: "heard", name: "Heard and McDonald Islands", lon: 73.5, lat: -53.1, size: 200 }
    ]
  },
  tasdem: {
    name: "Tasmania 2 m DEM (MGA zone 55)",
    crs: 28355, top: `${S3}/alexgleith/tasmania-dem-2m/Tasmania_Statewide_2m_DEM_14-08-2021.tif`, bed: null, drape: null,
    tiles: { url: LIST_TOPO, label: "LIST Topographic", maxZoom: 18 },
    mode: "map", credit: "Tasmania 2 m DEM, Mineral Resources Tasmania; LIST Topographic basemap; both the LIST (c) State of Tasmania. DEM as a COG on Source Cooperative",
    places: [
      { key: "kunanyi", name: "kunanyi / Mount Wellington and Hobart", lon: 147.27, lat: -42.89, size: 14 },
      { key: "mcrobies", name: "McRobies Gully", lon: 147.2869, lat: -42.8876, size: 3 },
      { key: "cradle", name: "Cradle Mountain and Dove Lake", lon: 145.951, lat: -41.668, size: 8 },
      { key: "freycinet", name: "Freycinet Peninsula", lon: 148.29, lat: -42.15, size: 16 }
    ]
  },
  custom: {
    name: "Custom: any elevation COG, and a map COG over it",
    crs: null, top: "", bed: null, drape: "", mode: "map", credit: "Custom COGs as given",
    places: []
  }
};
SOURCES["ibcso-bed"].places = SOURCES["ibcso-chart"].places;

// ---------------------------------------------------------------- state

const DEFAULTS = {
  src: "ibcso-chart", place: "prydz", lon: 72, lat: -69.6, size: 900, vx: 0, mode: "", cont: -1, grat: 0, sea: 0,
  aged: 0, hi: 0, top: "", drape: "", cam: null
};
const state = {};
const SRC_KEYS = Object.keys(SOURCES);
const str = (raw) => raw;
const parse = {
  src: oneOf(SRC_KEYS, DEFAULTS.src), place: (r) => r, mode: oneOf(["", "map", "plaster", "tint"], ""),
  top: str, drape: str
};
const writeHash = hashWriter(state, DEFAULTS, { digits: 4 });
const readHash = () => readParams(state, DEFAULTS, parse);

const source = () => SOURCES[state.src];
const modeOf = () => {
  const s = source(), hasMap = !!(state.src === "custom" ? state.drape : s.drape || s.tiles);
  const m = state.mode || s.mode;
  return m === "map" && !hasMap ? "plaster" : m;
};
const contoursOn = () => (state.cont === -1 ? modeOf() !== "map" : !!state.cont);

// ---------------------------------------------------------------- COGs

const cogs = new Map();
function openCog(url) {
  if (!cogs.has(url)) {
    const p = (async () => {
      if (typeof GeoTIFF === "undefined") await loadScript(GEOTIFF_JS);
      const tiff = await GeoTIFF.fromUrl(url);
      const base = await tiff.getImage(0), count = await tiff.getImageCount();
      const [x0, y0] = base.getOrigin(), [dx, dy] = base.getResolution();
      const W = base.getWidth(), H = base.getHeight();
      const levels = [];
      for (let i = 0; i < count; i++) {
        const im = i ? await tiff.getImage(i) : base;
        if ((im.fileDirectory.NewSubfileType || 0) & 4) continue; // masks
        const f = W / im.getWidth();
        levels.push({ im, x0, y0, dx: dx * f, dy: dy * (H / im.getHeight()), w: im.getWidth(), h: im.getHeight() });
      }
      const keys = base.getGeoKeys() || {};
      const epsg = keys.ProjectedCSTypeGeoKey || keys.GeographicTypeGeoKey || 0;
      const def = defOf(epsg);
      if (!def) throw new Error(`${url.split("/").pop()}: its CRS (EPSG:${epsg || "unknown"}) is not one this page knows`);
      const nd = base.getGDALNoData();
      return { url, levels, epsg, def, bands: base.getSamplesPerPixel(), nodata: nd === null ? null : Math.fround(nd) };
    })();
    p.catch(() => cogs.delete(url));
    cogs.set(url, p);
  }
  return cogs.get(url);
}

// A transform from the tile's CRS to a COG's, or null for the same CRS.
function toLayer(tile, cog) {
  if (tile.def === cog.def) return null;
  const t = proj4(tile.def, cog.def);
  return (x, y) => t.forward([x, y]);
}

// Read a COG onto grid out (in the tile's CRS): the level whose cells fit
// out's, the window under it, resampled bilinear. rgb reads three bands.
async function readLayer(cog, tile, out, { rgb = false, maxRead = 4096 } = {}) {
  const f = toLayer(tile, cog);
  const box = [out.x0, out.y0 + out.dy * out.h, out.x0 + out.dx * out.w, out.y0];
  const lbox = f ? P.transformBox(box, f) : box;
  const bands = rgb ? 3 : 1;
  if (!lbox) return new Float32Array(out.w * out.h * bands).fill(NaN);
  const want = Math.min((lbox[2] - lbox[0]) / out.w, (lbox[3] - lbox[1]) / out.h);
  const k = P.pickLevel(cog.levels.map((l) => Math.abs(l.dx)), want);
  const lv = cog.levels[k];
  const win = P.pixelWindow(lv, lbox, 2);
  if (!win) return new Float32Array(out.w * out.h * bands).fill(NaN);
  const [rw, rh] = P.readSize(win[2] - win[0], win[3] - win[1], maxRead);
  const opts = { window: win, width: rw, height: rh, interleave: true };
  let data;
  if (rgb) data = cog.bands >= 3 || cog.levels[0].im.fileDirectory.PhotometricInterpretation === 6
    ? await lv.im.readRGB(opts)
    : grey3(await lv.im.readRasters({ ...opts, samples: [0] }));
  else data = await lv.im.readRasters({ ...opts, samples: [0] });
  const g = P.windowGrid(lv, win, rw, rh);
  return P.resample({ data, g, bands, nodata: rgb ? null : cog.nodata }, out, f);
}
// A Web Mercator XYZ tile cache ({ url with {z}/{y}/{x}, label, maxZoom }) as a
// map over the tile: the zoom whose pixels fit a texel at the centre (at
// most 256 tiles), mosaicked, then resampled like a COG from EPSG:3857.
// Tiles that fail to load are left missing (paper colour).
async function readTileMap(src, tile, box, cx, cy, size) {
  const toM = proj4(tile.def, "EPSG:3857"), f = (x, y) => toM.forward([x, y]);
  const mbox = P.transformBox(box, f);
  const lat = proj4(tile.def, "EPSG:4326").forward([cx, cy])[1];
  const cap = state.hi ? 4096 : 2048;
  let z = P.mercZoom(size / cap, lat, 1, src.maxZoom || 18), r = P.mercTiles(mbox, z);
  while (P.tileCount(r) > 256 && z > 1) r = P.mercTiles(mbox, --z);
  const g = P.mercGrid(r), cols = r.tx1 - r.tx0 + 1, count = P.tileCount(r);
  setStatus(`Loading ${count} ${src.label} tiles at zoom ${z}...`);
  const c = document.createElement("canvas");
  c.width = g.w; c.height = g.h;
  const cg = c.getContext("2d");
  let missing = 0;
  const jobs = [];
  for (let ty = r.ty0; ty <= r.ty1; ty++) for (let tx = r.tx0; tx <= r.tx1; tx++) {
    const u = src.url.replace("{z}", z).replace("{y}", ty).replace("{x}", tx);
    jobs.push(new Promise((res) => {
      const im = new Image();
      im.crossOrigin = "anonymous";
      im.onload = () => { cg.drawImage(im, (tx - r.tx0) * 256, (ty - r.ty0) * 256, 256, 256); res(); };
      im.onerror = () => { missing++; res(); };
      im.src = u;
    }));
  }
  await Promise.all(jobs);
  const px = cg.getImageData(0, 0, g.w, g.h).data, data = new Float32Array(g.w * g.h * 3);
  for (let k = 0; k < g.w * g.h; k++) {
    if (px[4 * k + 3] === 0) { data[3 * k] = data[3 * k + 1] = data[3 * k + 2] = NaN; continue; }
    data[3 * k] = px[4 * k]; data[3 * k + 1] = px[4 * k + 1]; data[3 * k + 2] = px[4 * k + 2];
  }
  // texels: about as fine as the tiles at the centre, at most cap
  const ground = ((2 * P.MERC_HALF) / (256 * 2 ** z)) * Math.cos((lat * Math.PI) / 180);
  const w = Math.max(256, Math.min(cap, Math.round(size / ground)));
  const rgb = P.resample({ data, g, bands: 3 }, P.cellGrid(box, w), f);
  return { rgb, w, z, count, missing, cols };
}

const grey3 = (a) => { const o = new Uint8Array(a.length * 3); for (let k = 0; k < a.length; k++) o[3 * k] = o[3 * k + 1] = o[3 * k + 2] = a[k]; return o; };

// ---------------------------------------------------------------- stage

const stage = makeStage($("three"), { bg: 0xcfcac1, fov: 30, near: 0.05, far: 400, onCamera: (c) => { state.cam = c; writeHash(); } });
const { renderer, scene, camera, controls } = stage;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
scene.background = new THREE.Color(0xcfcac1);
scene.fog = new THREE.Fog(0xcfcac1, 28, 70);
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 2;
controls.maxDistance = 60;

const HERO = [0, 13.8, 15.2, 0, -0.6, 0.6];
const LOW = [-3.2, 4.2, 15.5, 0, -0.4, 0];
const TOP = [0, 17.5, 0.02, 0, 0, 0];

// a warm low sun from the north-west, the cartographer's light, and a sky
const sun = new THREE.DirectionalLight(0xfff3e2, 2.6);
sun.position.set(-10, 6.5, -7.5);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
sun.shadow.bias = -0.0002;
sun.shadow.normalBias = 0.015;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xf6f1e8, 0x9a8f80, 0.9));
scene.add(new THREE.AmbientLight(0xfff8ee, 0.35));
// a soft window light from the front, so the cut sides read as paper and not as shadow
const fill = new THREE.DirectionalLight(0xf2f4f8, 0.6);
fill.position.set(4, 5, 12);
scene.add(fill);

// the table: matte card with a faint tooth
const floorTex = paperTexture(512, 0xcdc8bf, 7);
floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
floorTex.repeat.set(24, 24);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

// A canvas of paper: a flat colour with fibre noise, as a texture.
function paperTexture(n, hex, amp) {
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d"), img = g.createImageData(n, n);
  const r = (hex >> 16) & 255, gg = (hex >> 8) & 255, b = hex & 255;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  for (let k = 0; k < n * n; k++) {
    const v = rnd() * amp + rnd() * amp * 0.5;
    img.data[4 * k] = r + v; img.data[4 * k + 1] = gg + v; img.data[4 * k + 2] = b + v * 0.9; img.data[4 * k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- materials

// The top: the drape (or none) on MeshStandardMaterial, with layer tints,
// contours and an aged-paper grade done in the shader from true heights.
const uni = {
  uMode: { value: 0 }, uInterval: { value: 100 }, uContour: { value: 0 }, uAged: { value: 0 },
  uLo: { value: -5000 }, uHi: { value: 3000 }
};
const topMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
topMat.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, uni);
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nattribute float elev;\nvarying float vElev;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvElev = elev;");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", `#include <common>
      varying float vElev;
      uniform float uMode, uInterval, uContour, uAged, uLo, uHi;
      // layer tints: deep blue to pale shelf below sea level, green, buff
      // and grey-white above, on the range of this tile
      vec3 tint(float e) {
        if (e < 0.0) {
          float t = clamp(e / min(uLo, -1.0), 0.0, 1.0);
          return mix(vec3(0.72, 0.85, 0.90), vec3(0.33, 0.50, 0.65), pow(t, 0.7));
        }
        float t = clamp(e / max(uHi, 1.0), 0.0, 1.0);
        vec3 c = mix(vec3(0.66, 0.76, 0.58), vec3(0.87, 0.82, 0.63), smoothstep(0.0, 0.45, t));
        c = mix(c, vec3(0.78, 0.68, 0.56), smoothstep(0.4, 0.75, t));
        return mix(c, vec3(0.95, 0.94, 0.92), smoothstep(0.75, 1.0, t));
      }
      vec3 aged(vec3 c) {
        c *= vec3(1.0, 0.97, 0.88);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        return mix(vec3(l), c, 0.82) * 0.97 + vec3(0.03, 0.02, 0.0);
      }
      float isoline(float v, float w) {
        float d = abs(fract(v - 0.5) - 0.5) / max(fwidth(v), 1e-5);
        return 1.0 - smoothstep(0.0, w, d);
      }
    `)
    .replace("#include <map_fragment>", `#include <map_fragment>
      if (uMode > 1.5) diffuseColor.rgb = tint(vElev);
      else if (uMode > 0.5) diffuseColor.rgb = vec3(0.955, 0.945, 0.925);
      if (uAged > 0.5) diffuseColor.rgb = aged(diffuseColor.rgb);
      if (uContour > 0.0) {
        float v = vElev / uInterval;
        float minor = isoline(v, 0.9), index = isoline(v / 5.0, 1.4);
        float coast = 1.0 - smoothstep(0.0, 1.6, abs(vElev) / max(fwidth(vElev), 1e-5));
        float ink = max(max(minor * 0.45, index * 0.8), coast);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.27, 0.2), ink * uContour);
      }
    `);
};

// The sides: vertex colours (rock, water, ice) and sheets of a paper
// stack, a faint line every so often in height.
const sideMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
sideMat.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader
    .replace("#include <common>", "#include <common>\nvarying float vY;")
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nvY = position.y;");
  sh.fragmentShader = sh.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying float vY;")
    .replace("#include <color_fragment>", `#include <color_fragment>
      float sheet = abs(fract(vY / 0.028) - 0.5) * 2.0;
      diffuseColor.rgb *= 0.93 + 0.07 * smoothstep(0.0, 0.35, sheet);
    `);
};
const COL = { rock: new THREE.Color(0xe8e0cf), water: new THREE.Color(0x9fc0d2), ice: new THREE.Color(0xf7fafc), base: new THREE.Color(0xd9d0bd) };

// ---------------------------------------------------------------- build

const group = new THREE.Group();
scene.add(group);
let built = null; // { tile, box, n, top, bed, stats, tex, k, credit }
let seq = 0;

function setStatus(s, err = false) { const el = $("status"); el.textContent = s; el.classList.toggle("err", err); }

// The tile's CRS: the source's own, or equal-area about the centre.
async function tileCrs(src) {
  if (src.crs === "laea") return { def: laea(state.lon, state.lat), ellps: [6378137, 1 / 298.257223563] };
  if (state.src === "custom") {
    const top = await openCog(state.top);
    if (top.epsg === 4326) return { def: laea(state.lon, state.lat), ellps: [6378137, 1 / 298.257223563] };
    return { def: top.def, ellps: top.def.includes("GRS80") ? [6378137, 1 / 298.257222101] : [6378137, 1 / 298.257223563] };
  }
  return { def: DEFS[src.crs], ellps: src.crs === 28355 ? [6378137, 1 / 298.257222101] : [6378137, 1 / 298.257223563] };
}

async function build() {
  const my = ++seq, src = source();
  const urls = state.src === "custom" ? { top: state.top, bed: null, drape: state.drape } : src;
  if (!urls.top) { setStatus("Custom: give an elevation COG URL below."); return; }
  try {
    setStatus("Opening the COGs...");
    const tile = await tileCrs(src);
    const ll = proj4("EPSG:4326", tile.def);
    const [cx, cy] = ll.forward([state.lon, state.lat]);
    const size = state.size * 1000;
    const box = P.squareBox(cx, cy, size);
    const topCog = await openCog(urls.top);
    // the top's cell size in the tile's CRS, about the centre
    const f = toLayer(tile, topCog);
    let cell = Math.abs(topCog.levels[0].dx);
    if (f) {
      const b = P.transformBox(P.squareBox(cx, cy, 1000), f);
      cell = cell * (1000 / Math.max(b[2] - b[0], 1e-9));
    }
    const n = P.meshCells(size, cell, 64, state.hi ? 1024 : 512);
    const vg = P.vertexGrid(box, n);
    setStatus(`Reading heights: ${n + 1} x ${n + 1} points from ${topCog.url.split("/").pop()}...`);
    const top = await readLayer(topCog, tile, vg);
    let bed = null;
    if (urls.bed) {
      setStatus("Reading the bed under the ice...");
      bed = await readLayer(await openCog(urls.bed), tile, vg);
    }
    const stats = P.fillMissing(top);
    if (bed) for (let k = 0; k < bed.length; k++) if (bed[k] !== bed[k]) bed[k] = top[k];
    let tex = null, texNote = "", warn = "";
    if (urls.drape) {
      const dc = await openCog(urls.drape);
      const fd = toLayer(tile, dc);
      let dcell = Math.abs(dc.levels[0].dx);
      if (fd) { const b = P.transformBox(P.squareBox(cx, cy, 1000), fd); dcell *= 1000 / Math.max(b[2] - b[0], 1e-9); }
      const tw = Math.max(256, Math.min(state.hi ? 4096 : 2048, Math.round(size / dcell)));
      setStatus(`Reading the map: ${tw} x ${tw} pixels from ${dc.url.split("/").pop()}...`);
      const rgb = await readLayer(dc, tile, P.cellGrid(box, tw), { rgb: true });
      tex = { rgb, w: tw };
      texNote = `map ${tw} px across (${P.fmtLength(size / tw)} a pixel)`;
    } else if (urls.tiles) {
      const t = await readTileMap(urls.tiles, tile, box, cx, cy, size);
      if (t.missing < t.count) {
        tex = { rgb: t.rgb, w: t.w };
        texNote = `${urls.tiles.label} at zoom ${t.z}, ${t.count} tiles${t.missing ? `, ${t.missing} missing` : ""}; ${t.w} px across (${P.fmtLength(size / t.w)} a pixel)`;
      } else warn = `No ${urls.tiles.label} tiles loaded (offline, outside its coverage, or blocked by CORS), so the top is plaster.`;
    }
    if (my !== seq) return;
    const inv = (x, y) => ll.inverse([x, y]);
    const k = P.scaleFactor(inv, cx, cy, tile.ellps[0], tile.ellps[1]);
    built = { tile, ll, box, cx, cy, size, n, top, bed, stats, tex, k, texNote, credit: state.src === "custom" ? "Custom COGs" : src.credit };
    paintTexture();
    shape();
    locator();
    setStatus(warn, !!warn);
  } catch (e) {
    if (my !== seq) return;
    console.error(e);
    setStatus(`Could not read: ${e.message}`, true);
  }
}

// The map as a texture, with a graticule drawn on it when asked.
let mapTex = null;
function paintTexture() {
  if (mapTex) { mapTex.dispose(); mapTex = null; }
  const b = built;
  if (!b || !b.tex) { topMat.map = null; topMat.needsUpdate = true; return; }
  const { rgb, w } = b.tex, c = document.createElement("canvas");
  c.width = c.height = w;
  const g = c.getContext("2d"), img = g.createImageData(w, w);
  for (let p = 0; p < w * w; p++) {
    const r = rgb[3 * p];
    if (r !== r) { img.data.set([238, 233, 222, 255], 4 * p); continue; }
    img.data[4 * p] = r; img.data[4 * p + 1] = rgb[3 * p + 1]; img.data[4 * p + 2] = rgb[3 * p + 2]; img.data[4 * p + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  if (state.grat) graticule(g, w);
  mapTex = new THREE.CanvasTexture(c);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  topMat.map = mapTex;
  topMat.needsUpdate = true;
}

// Lines of longitude and latitude at a nice step, drawn through the tile's
// CRS onto a w x w canvas over the box.
function graticule(g, w) {
  const b = built, [x0, y0, x1, y1] = b.box;
  const corners = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [b.cx, b.cy]].map(([x, y]) => b.ll.inverse([x, y]));
  const lats = corners.map((c) => c[1]);
  const span = Math.max(1e-4, Math.max(...lats) - Math.min(...lats));
  const step = P.nice125(span / 4);
  const px = (lon, lat) => { const [x, y] = b.ll.forward([lon, lat]); return [((x - x0) / (x1 - x0)) * w, ((y1 - y) / (y1 - y0)) * w]; };
  g.strokeStyle = "rgba(70, 52, 40, 0.55)";
  g.lineWidth = Math.max(1, w / 900);
  const latLo = Math.max(-90, Math.floor(Math.min(...lats) / step) * step - step), latHi = Math.min(90, Math.max(...lats) + step);
  const near = Math.abs(b.ll.inverse([b.cx, b.cy])[1]) > 80 || latLo <= -89;
  const lonStep = near ? Math.max(step, 15) : P.nice125(step / Math.max(0.1, Math.cos((corners[4][1] * Math.PI) / 180)), true);
  const lons = near ? [-180, 180] : [Math.min(...corners.map((c) => c[0])) - lonStep, Math.max(...corners.map((c) => c[0])) + lonStep];
  for (let lat = latLo; lat <= latHi; lat += step) {
    g.beginPath();
    for (let lon = lons[0], first = true; lon <= lons[1]; lon += (lons[1] - lons[0]) / 360, first = false) {
      const [u, v] = px(lon, lat);
      first ? g.moveTo(u, v) : g.lineTo(u, v);
    }
    g.stroke();
  }
  for (let lon = Math.ceil(lons[0] / lonStep) * lonStep; lon <= lons[1]; lon += lonStep) {
    g.beginPath();
    for (let lat = Math.max(-89.999, latLo), first = true; lat <= latHi; lat += (latHi - latLo) / 200, first = false) {
      const [u, v] = px(lon, lat);
      first ? g.moveTo(u, v) : g.lineTo(u, v);
    }
    g.stroke();
  }
}

// Heights to world units at the exaggeration; build the top, the sides,
// the sea sheet and the table labels.
function vxNow() {
  const b = built;
  return state.vx > 0 ? state.vx : P.autoExaggeration(b.stats.hi - Math.min(b.stats.lo, b.bed ? minOf(b.bed) : b.stats.lo), b.size);
}
const minOf = (a) => { let m = Infinity; for (const v of a) if (v < m) m = v; return m; };

function shape() {
  const b = built;
  if (!b) return;
  for (const c of [...group.children]) { group.remove(c); c.geometry?.dispose(); if (c.material !== topMat && c.material !== sideMat) c.material?.dispose?.(); }
  const vx = vxNow(), s = WIDTH / b.size, ys = s * vx, n = b.n, m = n + 1;
  const mode = modeOf();
  // the top
  const pos = new Float32Array(m * m * 3), uv = new Float32Array(m * m * 2), elev = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const p = j * m + i;
    pos[3 * p] = (i / n - 0.5) * WIDTH; pos[3 * p + 1] = b.top[p] * ys; pos[3 * p + 2] = (j / n - 0.5) * WIDTH;
    uv[2 * p] = i / n; uv[2 * p + 1] = 1 - j / n; elev[p] = b.top[p];
  }
  const idx = new Uint32Array(n * n * 6);
  let q = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * m + i, bb = a + 1, c = a + m, d = c + 1;
    idx.set([a, c, bb, bb, c, d], q); q += 6;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setAttribute("elev", new THREE.BufferAttribute(elev, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  const topMesh = new THREE.Mesh(geo, topMat);
  topMesh.castShadow = topMesh.receiveShadow = true;
  group.add(topMesh);

  // the columns along the edges, and the base under the lowest
  const cols = [];
  let lowest = Infinity;
  for (let p = 0; p < m * m; p++) {
    const r = b.bed ? b.bed[p] : b.top[p];
    if (r < lowest) lowest = r;
  }
  const base = lowest * ys - 0.24;
  const edge = [];
  for (let i = 0; i < m; i++) edge.push(n * m + i);            // south, west to east
  for (let j = n; j >= 0; j--) edge.push(j * m + n);           // east, south to north
  for (let i = n; i >= 0; i--) edge.push(i);                   // north, east to west
  for (let j = 0; j <= n; j++) edge.push(j * m);               // west, north to south
  for (const p of edge) cols.push([p, P.column(b.top[p], b.bed ? b.bed[p] : b.top[p], !!state.sea)]);
  const vs = [], cs = [];
  const quad = (pa, la, ha, pb, lb, hb, col) => {
    if (ha - la < 1e-6 && hb - lb < 1e-6) return;
    const A = [pos[3 * pa], pos[3 * pa + 2]], B = [pos[3 * pb], pos[3 * pb + 2]];
    vs.push(A[0], la, A[1], A[0], ha, A[1], B[0], hb, B[1], A[0], la, A[1], B[0], hb, B[1], B[0], lb, B[1]);
    for (let t = 0; t < 6; t++) cs.push(col.r, col.g, col.b);
  };
  for (let t = 0; t + 1 < cols.length; t++) {
    const [pa, ca] = cols[t], [pb, cb] = cols[t + 1];
    if (pa === pb) continue;
    quad(pa, base, ca.r * ys, pb, base, cb.r * ys, COL.rock);
    quad(pa, ca.r * ys, ca.w * ys, pb, cb.r * ys, cb.w * ys, COL.water);
    quad(pa, ca.w * ys, ca.t * ys, pb, cb.w * ys, cb.t * ys, COL.ice);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute("position", new THREE.Float32BufferAttribute(vs, 3));
  sg.setAttribute("color", new THREE.Float32BufferAttribute(cs, 3));
  sg.computeVertexNormals();
  const sides = new THREE.Mesh(sg, sideMat);
  sides.castShadow = sides.receiveShadow = true;
  group.add(sides);
  const bottom = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, WIDTH), new THREE.MeshStandardMaterial({ color: COL.base, roughness: 1 }));
  bottom.rotation.x = Math.PI / 2;
  bottom.position.y = base + 0.001;
  group.add(bottom);

  // the open sea as a sheet of glassine at sea level
  if (state.sea && lowest < 0) {
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, WIDTH),
      new THREE.MeshStandardMaterial({ color: 0x8fb4c9, roughness: 0.35, transparent: true, opacity: 0.38, depthWrite: false }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = 0.0005;
    sea.renderOrder = 2;
    group.add(sea);
  }

  // shift everything so the base sits on the table at y = 0 less a hair
  group.position.y = -base;
  floor.position.y = -0.002;

  // shader settings
  uni.uMode.value = mode === "tint" ? 2 : mode === "plaster" ? 1 : 0;
  uni.uLo.value = Math.min(-1, b.stats.lo);
  uni.uHi.value = Math.max(1, b.stats.hi);
  uni.uInterval.value = P.contourInterval(b.stats.hi - b.stats.lo);
  uni.uContour.value = contoursOn() ? 1 : 0;
  uni.uAged.value = state.aged ? 1 : 0;
  if (topMat.map && mode !== "map") { topMat.map = null; topMat.needsUpdate = true; }
  if (!topMat.map && mode === "map" && mapTex) { topMat.map = mapTex; topMat.needsUpdate = true; }

  tableLabel(vx);
  readout(vx);
}

// The card on the table in front of the tile: title, a scale bar in true
// ground distance at the centre, and the vertical exaggeration.
let label = null;
function tableLabel(vx) {
  const b = built;
  if (label) { scene.remove(label); label.geometry.dispose(); label.material.map.dispose(); label.material.dispose(); }
  const W = 2048, H = 300, c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const ink = "rgba(52, 46, 40, 0.78)";
  g.fillStyle = ink;
  g.font = "600 54px ui-monospace, Menlo, Consolas, monospace";
  g.textBaseline = "top";
  g.fillText(titleText().toUpperCase(), 8, 20);
  // scale bar: ground metres times k is map metres, times WIDTH / size is world, as a share of W
  const sb = P.scaleBar(b.size, b.k, 0.25);
  const len = (sb.map / b.size) * W;
  const y = 140;
  g.strokeStyle = ink; g.lineWidth = 5;
  g.beginPath(); g.moveTo(10, y - 18); g.lineTo(10, y); g.lineTo(10 + len, y); g.lineTo(10 + len, y - 18);
  g.moveTo(10 + len / 2, y - 10); g.lineTo(10 + len / 2, y); g.stroke();
  g.font = "500 40px ui-monospace, Menlo, Consolas, monospace";
  g.fillText(`${P.fmtLength(sb.m)}   ${P.fmtLength(b.size / b.k)} across at the centre   heights x${fmtVx(vx)}`, 8, y + 22);
  g.font = "400 30px ui-monospace, Menlo, Consolas, monospace";
  g.fillStyle = "rgba(52, 46, 40, 0.6)";
  g.fillText(`scale factor ${b.k.toFixed(4)} at the centre   ${CAVEAT}`, 8, y + 82);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  label = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, (WIDTH * H) / W), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  label.rotation.x = -Math.PI / 2;
  label.position.set(0, 0.002, WIDTH / 2 + 0.35 + (WIDTH * H) / W / 2);
  scene.add(label);
}
const fmtVx = (v) => (v >= 10 ? String(Math.round(v)) : String(+v.toFixed(1)));

function titleText() {
  const s = source(), p = (s.places || []).find((q) => q.key === state.place);
  return p ? p.name : `${state.lat.toFixed(2)}, ${state.lon.toFixed(2)}`;
}

function readout(vx) {
  const b = built;
  const rows = [
    ["Tile", `${P.fmtLength(b.size)} square in its CRS, ${P.fmtLength(b.size / b.k)} on the ground at the centre`],
    ["Scale factor", `${b.k.toFixed(4)} at the centre`],
    ["Heights", `${Math.round(b.stats.lo)} to ${Math.round(b.stats.hi)} m${b.stats.missing ? ` (${b.stats.missing} points missing, set to the lowest)` : ""}`],
    ["Mesh", `${b.n} x ${b.n} cells, ${P.fmtLength(b.size / b.n)} each`],
    ["Exaggeration", `x${fmtVx(vx)}${state.vx > 0 ? "" : " (auto)"}`],
    ["Contours", contoursOn() ? `every ${uni.uInterval.value} m, every fifth darker, coast at 0 m` : "off"]
  ];
  if (b.texNote) rows.push(["Map", b.texNote]);
  if (b.bed) {
    let fl = 0, ice = 0;
    for (let p = 0; p < b.top.length; p++) { const c = P.column(b.top[p], b.bed[p]); if (c.t > c.w + 0.5) ice++; if (c.float) fl++; }
    rows.push(["Ice", `${((100 * ice) / b.top.length).toFixed(0)}% of the tile, ${((100 * fl) / b.top.length).toFixed(0)}% floating by hydrostatic balance`]);
  }
  $("out").innerHTML = rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("");
  $("credit").textContent = b.credit;
}

// ---------------------------------------------------------------- locator

// The smallest overview of the map (or of the heights) in its own CRS,
// with the tile's outline on it; click to move the tile.
const loc = { cog: null, img: null, w: 0, h: 0, lv: null };
async function locator() {
  const cv = $("loc"), g = cv.getContext("2d"), b = built;
  const s = source();
  const url = state.src === "custom" ? state.drape || state.top : s.drape || s.top;
  try {
    if (!loc.cog || loc.cog.url !== url) {
      const cog = await openCog(url);
      const lv = cog.levels[cog.levels.length - 1];
      const rgb = cog.bands >= 3 || lv.im.fileDirectory.PhotometricInterpretation === 6;
      const data = rgb ? await lv.im.readRGB({ interleave: true }) : await lv.im.readRasters({ samples: [0], interleave: true });
      const c = document.createElement("canvas");
      c.width = lv.w; c.height = lv.h;
      const cg = c.getContext("2d"), img = cg.createImageData(lv.w, lv.h);
      let lo = Infinity, hi = -Infinity;
      if (!rgb) for (const v of data) if (v > -1e30 && v !== cog.nodata) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      for (let p = 0; p < lv.w * lv.h; p++) {
        if (rgb) img.data.set([data[3 * p], data[3 * p + 1], data[3 * p + 2], 255], 4 * p);
        else {
          const v = data[p], bad = !(v > -1e30) || v === cog.nodata;
          const t = bad ? 0 : v < 0 ? 0.55 * (1 - v / Math.min(lo, -1)) : 0.6 + 0.4 * (v / Math.max(hi, 1));
          img.data.set(bad ? [220, 215, 205, 255] : v < 0 ? [120 + 100 * t, 150 + 90 * t, 175 + 70 * t, 255] : [140 + 110 * t, 140 + 105 * t, 120 + 110 * t, 255], 4 * p);
        }
      }
      cg.putImageData(img, 0, 0);
      Object.assign(loc, { cog, img: c, w: lv.w, h: lv.h, lv });
    }
    const asp = loc.h / loc.w;
    cv.width = 360; cv.height = Math.round(360 * Math.min(asp, 1.4));
    g.drawImage(loc.img, 0, 0, cv.width, cv.height);
    if (!b) return;
    const f = toLayer(b.tile, loc.cog);
    const toPx = (x, y) => {
      const [u, v] = f ? f(x, y) : [x, y];
      return [((u - loc.lv.x0) / (loc.lv.dx * loc.w)) * cv.width, ((v - loc.lv.y0) / (loc.lv.dy * loc.h)) * cv.height];
    };
    const [x0, y0, x1, y1] = b.box, ring = [];
    for (let t = 0; t <= 40; t++) ring.push([x0 + ((x1 - x0) * t) / 40, y0]);
    for (let t = 0; t <= 40; t++) ring.push([x1, y0 + ((y1 - y0) * t) / 40]);
    for (let t = 0; t <= 40; t++) ring.push([x1 - ((x1 - x0) * t) / 40, y1]);
    for (let t = 0; t <= 40; t++) ring.push([x0, y1 - ((y1 - y0) * t) / 40]);
    g.strokeStyle = "#c2410c"; g.lineWidth = 2.5;
    g.beginPath();
    ring.forEach(([x, y], k) => { const [u, v] = toPx(x, y); k ? g.lineTo(u, v) : g.moveTo(u, v); });
    g.closePath(); g.stroke();
  } catch (e) { console.warn(e); }
}
$("loc").addEventListener("click", (e) => {
  if (!loc.cog) return;
  const cv = $("loc"), r = cv.getBoundingClientRect();
  const u = ((e.clientX - r.left) / r.width) * loc.w, v = ((e.clientY - r.top) / r.height) * loc.h;
  const x = loc.lv.x0 + u * loc.lv.dx, y = loc.lv.y0 + v * loc.lv.dy;
  const [lon, lat] = proj4(loc.cog.def, "EPSG:4326").forward([x, y]);
  if (!(isFinite(lon) && isFinite(lat))) return;
  Object.assign(state, { lon: +lon.toFixed(4), lat: +lat.toFixed(4), place: "" });
  changed();
});

// ---------------------------------------------------------------- export

// The picture at scale times the screen, with a strip under it: title,
// credit and the caveat.
function composite(src, W, H) {
  const strip = Math.round(H * 0.075), c = document.createElement("canvas");
  c.width = W; c.height = H + strip;
  const g = c.getContext("2d");
  g.drawImage(src, 0, 0, W, H);
  g.fillStyle = "#2b2723";
  g.fillRect(0, H, W, strip);
  g.fillStyle = "#f3efe8";
  const f = strip / 3.4;
  g.textBaseline = "middle";
  g.font = `600 ${f}px system-ui, sans-serif`;
  g.fillText(`${titleText()}: playproj paper relief`, f, H + strip * 0.3);
  const line = `${CAVEAT}  ${built ? built.credit : ""}`;
  let fs = f * 0.72;
  g.font = `${fs}px system-ui, sans-serif`;
  const room = W - 2 * f, wide = g.measureText(line).width;
  if (wide > room) { fs *= room / wide; g.font = `${fs}px system-ui, sans-serif`; }
  g.fillText(line, f, H + strip * 0.72);
  return c;
}
$("save-png").addEventListener("click", () => {
  const scale = +$("png-scale").value || 1, el = renderer.domElement;
  const pr = renderer.getPixelRatio();
  renderer.setPixelRatio(pr * scale);
  renderer.render(scene, camera);
  const c = composite(el, el.width, el.height);
  renderer.setPixelRatio(pr);
  stage.resize();
  c.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `paper-relief-${state.place || "tile"}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, "image/png");
});

// A turn about the tile, recorded from a composited canvas (so the caveat
// is in every frame) as WebM.
let turning = null;
$("turn").addEventListener("click", () => {
  if (turning) return;
  const el = renderer.domElement, secs = +$("turn-secs").value || 12;
  const c = composite(el, el.width, el.height), g = c.getContext("2d");
  const stream = c.captureStream(30);
  const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 16e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
    a.download = `paper-relief-${state.place || "tile"}.webm`;
    a.click();
    $("turn").textContent = "Record a turn";
  };
  const p0 = camera.position.clone(), tgt = controls.target.clone();
  const rad = Math.hypot(p0.x - tgt.x, p0.z - tgt.z), a0 = Math.atan2(p0.z - tgt.z, p0.x - tgt.x);
  turning = { t0: performance.now(), secs, frame: () => {
    const u = Math.min(1, (performance.now() - turning.t0) / (secs * 1000));
    const a = a0 + u * 2 * Math.PI;
    camera.position.set(tgt.x + rad * Math.cos(a), p0.y, tgt.z + rad * Math.sin(a));
    camera.lookAt(tgt);
    renderer.render(scene, camera);
    const fresh = composite(el, el.width, el.height);
    g.drawImage(fresh, 0, 0);
    if (u >= 1) { turning = null; rec.stop(); camera.position.copy(p0); controls.target.copy(tgt); controls.update(); }
  } };
  $("turn").textContent = "Recording...";
  rec.start();
});

// ---------------------------------------------------------------- controls

function syncControls() {
  const s = source();
  $("src").value = state.src;
  const places = s.places || [];
  $("place").innerHTML = '<option value="">Somewhere else</option>' + places.map((p) => `<option value="${p.key}">${p.name}</option>`).join("");
  $("place").value = places.some((p) => p.key === state.place) ? state.place : "";
  $("lonlat").value = `${state.lon}, ${state.lat}`;
  $("size").value = Math.log10(state.size);
  $("size-out").textContent = P.fmtLength(state.size * 1000);
  $("mode").value = modeOf();
  $("mode").querySelector('option[value="map"]').disabled = !(state.src === "custom" ? state.drape : s.drape || s.tiles);
  $("cont").checked = contoursOn();
  $("grat").checked = !!state.grat;
  $("sea").checked = !!state.sea;
  $("aged").checked = !!state.aged;
  $("hi").checked = !!state.hi;
  $("custom").hidden = state.src !== "custom";
  $("top-url").value = state.top;
  $("drape-url").value = state.drape;
  const vx = state.vx > 0 ? state.vx : built ? vxNow() : 10;
  $("vx").value = Math.log10(vx);
  $("vx-out").textContent = `x${fmtVx(vx)}${state.vx > 0 ? "" : " auto"}`;
}

function changed({ rebuild = true } = {}) {
  writeHash();
  syncControls();
  if (rebuild) build().then(syncControls);
  else { shape(); syncControls(); }
}

$("src").addEventListener("change", (e) => {
  state.src = e.target.value;
  const p = (source().places || [])[0];
  if (p) Object.assign(state, { place: p.key, lon: p.lon, lat: p.lat, size: p.size });
  Object.assign(state, { vx: 0, mode: "", cont: -1, grat: 0, sea: 0, cam: null });
  stage.setCamera(HERO);
  changed();
});
$("place").addEventListener("change", (e) => {
  const p = (source().places || []).find((q) => q.key === e.target.value);
  if (!p) return;
  Object.assign(state, { place: p.key, lon: p.lon, lat: p.lat, size: p.size, vx: 0 });
  changed();
});
$("lonlat").addEventListener("change", (e) => {
  const v = e.target.value.split(/[ ,]+/).map(Number);
  if (v.length >= 2 && v.every(isFinite)) Object.assign(state, { lon: v[0], lat: Math.max(-90, Math.min(90, v[1])), place: "" });
  changed();
});
$("size").addEventListener("input", (e) => { $("size-out").textContent = P.fmtLength(1000 * 10 ** +e.target.value); });
$("size").addEventListener("change", (e) => { state.size = +(10 ** +e.target.value).toPrecision(3); state.vx = 0; changed(); });
$("vx").addEventListener("input", (e) => { state.vx = +(10 ** +e.target.value).toPrecision(2); changed({ rebuild: false }); });
$("vx-auto").addEventListener("click", () => { state.vx = 0; changed({ rebuild: false }); });
$("vx-one").addEventListener("click", () => { state.vx = 1; changed({ rebuild: false }); });
$("mode").addEventListener("change", (e) => { state.mode = e.target.value; state.cont = -1; changed({ rebuild: false }); });
$("cont").addEventListener("change", (e) => { state.cont = e.target.checked ? 1 : 0; changed({ rebuild: false }); });
$("grat").addEventListener("change", (e) => { state.grat = e.target.checked ? 1 : 0; paintTexture(); changed({ rebuild: false }); });
$("sea").addEventListener("change", (e) => { state.sea = e.target.checked ? 1 : 0; changed({ rebuild: false }); });
$("aged").addEventListener("change", (e) => { state.aged = e.target.checked ? 1 : 0; changed({ rebuild: false }); });
$("hi").addEventListener("change", (e) => { state.hi = e.target.checked ? 1 : 0; changed(); });
$("top-url").addEventListener("change", (e) => { state.top = e.target.value.trim(); changed(); });
$("drape-url").addEventListener("change", (e) => { state.drape = e.target.value.trim(); state.mode = ""; changed(); });
$("hero").addEventListener("click", () => { state.cam = null; stage.setCamera(HERO); writeHash(); });
$("low").addEventListener("click", () => { state.cam = null; stage.setCamera(LOW); writeHash(); });
$("over").addEventListener("click", () => { state.cam = null; stage.setCamera(TOP); writeHash(); });
$("src").innerHTML = SRC_KEYS.map((k) => `<option value="${k}">${SOURCES[k].name}</option>`).join("");

// ---------------------------------------------------------------- go

readHash();
syncControls();
stage.setCamera(state.cam || HERO);
stage.resize();
shareLinks("Paper relief", { height: 560 });
window.addEventListener("hashchange", () => { readHash(); syncControls(); build().then(syncControls); });
renderer.setAnimationLoop(() => {
  if (turning) { turning.frame(); return; }
  stage.update ? stage.update() : controls.update();
  renderer.render(scene, camera);
});
build().then(syncControls);
window.__paper = { state, get built() { return built; } };
