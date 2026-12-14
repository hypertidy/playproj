// playproj: HEALPix.
//
// One mesh cut on the HEALPix plane (the equatorial band and the eight
// polar triangles) and textured with one canvas drawn on that plane, where
// every pixel at every resolution is a diamond with straight edges. Fold
// moves the mesh from the globe out to Lambert's cylinder (the band is
// cylindrical equal-area, the caps stand up as triangles) and unrolls the
// cylinder flat. A second canvas lays the same picture out as PROJ's
// healpix or rhealpix.
//
// The pixel arithmetic and the projection are in src/core/healpix.js,
// tested against healpy and PROJ.

import * as THREE from "three";
import * as hpx from "../src/core/healpix.js";
import { rampAt, PALETTES } from "../src/core/palette.js";
import { loadCoastline } from "./data.js";
import { warpCanvas } from "./basemap-load.js";
import { basemapControl } from "./basemap-ui.js";
import { makeStage, readParams, hashWriter, shareLinks, copyText } from "../src/scene/index.js";

const DEG = "\u00b0";
const PI = Math.PI, QPI = PI / 4, HPI = PI / 2;
const MAX_K = 7;
const W = 4096, H = 2048;                    // the plane texture: x -pi..pi, y pi/2..-pi/2
const R_WGS84 = hpx.authalicRadius(hpx.WGS84.a, hpx.WGS84.rf);
const COLORS = {
  bg: 0x05070d, face: "#16263d", coast: "#d7ecff", grid: "rgba(215,236,255,0.5)",
  base: "rgba(255,255,255,0.9)", zone: "#ff7a59", path: "#ffffff", pick: "#ffd34d", kids: "#5fe3d0"
};
const FACE_HUES = Array.from({ length: 12 }, (_, f) => `hsl(${(f * 137.508) % 360}, 45%, 36%)`);

// ---------------------------------------------------------------- state

const SCHEMES = ["nest", "ring"];
const COLS = ["nest", "ring", "face", "rings", "none"];
const defaults = { k: 2, t: 0, col: "nest", path: 1, lab: 1, grid: 1, coast: 1, zone: 1, px: "", lay: "healpix", ns: 0, ss: 0, bm: "none", cam: null };
const state = { ...defaults };

// the picked pixel, as "order/nested index"
function parsePx(raw) {
  const m = /^(\d+)\/(\d+)$/.exec(String(raw || ""));
  if (!m) return null;
  const k = +m[1], p = +m[2];
  return k <= hpx.MAX_ORDER && p < hpx.npix(k) ? { k, p } : null;
}
function readHash() {
  readParams(state, defaults, { col: String, lay: String, bm: String, px: String });
  state.k = Math.max(0, Math.min(MAX_K, Math.round(state.k)));
  state.t = Math.max(0, Math.min(1, state.t));
  state.ns = Math.max(0, Math.min(3, Math.round(state.ns)));
  state.ss = Math.max(0, Math.min(3, Math.round(state.ss)));
  if (!COLS.includes(state.col)) state.col = "nest";
  if (!["healpix", "rhealpix"].includes(state.lay)) state.lay = "healpix";
  if (!parsePx(state.px)) state.px = "";
}
const writeHash = hashWriter(state, defaults);

// ---------------------------------------------------------------- the plane texture

const canvas = document.createElement("canvas");
canvas.width = W; canvas.height = H;
const texture = new THREE.CanvasTexture(canvas);
texture.colorSpace = THREE.SRGBColorSpace;
texture.anisotropy = 8;
const SX = W / (2 * PI);
const cx = (x) => (x + PI) * SX, cy = (y) => (HPI - y) * SX;

let coastLines = null;
function buildCoast(lines) {
  coastLines = lines.map((l) => {
    const out = [];
    for (let i = 0; i < l.length; i += 2) out.push(hpx.forward(l[i], l[i + 1]));
    return out;
  });
}
let bmCanvas = null;
function buildBasemap(world) {
  bmCanvas = world ? warpCanvas(world, 2048, 1024, (s, t) => hpx.inverse((2 * s - 1) * PI, (2 * t - 1) * HPI)) : null;
}

function imagePath(ctx, map = (x, y) => [cx(x), cy(y)]) {
  ctx.beginPath();
  hpx.imageOutline().forEach(([x, y], i) => { const [u, v] = map(x, y); if (i) ctx.lineTo(u, v); else ctx.moveTo(u, v); });
  ctx.closePath();
}

// a diamond about plane point (x, y), and its copy across the map edge
function diamond(ctx, x, y, d) {
  for (const off of [0, -2 * PI, 2 * PI]) {
    const X = x + off;
    if (X + d < -PI || X - d > PI) continue;
    ctx.moveTo(cx(X), cy(y + d)); ctx.lineTo(cx(X - d), cy(y)); ctx.lineTo(cx(X), cy(y - d)); ctx.lineTo(cx(X + d), cy(y)); ctx.closePath();
  }
}

const cache = new Map();
function pixels(k) {
  if (cache.has(k)) return cache.get(k);
  const n = hpx.npix(k), centres = hpx.centresPlane(k), ring = new Int32Array(n), rnum = new Int32Array(n), byRing = new Int32Array(n);
  for (let p = 0; p < n; p++) {
    const { f, ix, iy } = hpx.nestToFxy(k, p);
    ring[p] = hpx.fxyToRing(k, f, ix, iy);
    rnum[p] = hpx.ringNumber(k, f, ix, iy);
    byRing[ring[p]] = p;
  }
  const v = { n, centres, ring, rnum, byRing };
  cache.set(k, v);
  return v;
}

const rgb = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
function fillOf(k, P, p) {
  switch (state.col) {
    case "nest": return rgb(rampAt(PALETTES.viridis, p / (P.n - 1)));
    case "ring": return rgb(rampAt(PALETTES.viridis, P.ring[p] / (P.n - 1)));
    case "face": return FACE_HUES[Math.floor(p / 4 ** k)];
    case "rings": return P.rnum[p] % 2 ? "#2b4a73" : "#1a2f4d";
    default: return COLORS.face;
  }
}

function picked() {
  const px = parsePx(state.px);
  if (!px) return null;
  const { f, ix, iy } = hpx.nestToFxy(px.k, px.p);
  const [x, y] = hpx.fxyCentre(px.k, f, ix, iy);
  return { ...px, f, ix, iy, x, y, ring: hpx.fxyToRing(px.k, f, ix, iy), rnum: hpx.ringNumber(px.k, f, ix, iy) };
}

function drawPlane(pk) {
  const ctx = canvas.getContext("2d"), k = state.k, P = pixels(k), d = hpx.halfDiagonal(k);
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  imagePath(ctx);
  ctx.clip();
  ctx.fillStyle = COLORS.face;
  ctx.fillRect(0, 0, W, H);
  ctx.lineJoin = "round";

  // pixels, coloured; batched by colour where the colour is shared
  if (state.col !== "none") {
    ctx.globalAlpha = bmCanvas ? 0.55 : 1;
    if (state.col === "face" || state.col === "rings") {
      const groups = new Map();
      for (let p = 0; p < P.n; p++) {
        const c = fillOf(k, P, p);
        if (!groups.has(c)) groups.set(c, []);
        groups.get(c).push(p);
      }
      for (const [c, list] of groups) {
        ctx.beginPath();
        for (const p of list) diamond(ctx, P.centres[2 * p], P.centres[2 * p + 1], d);
        ctx.fillStyle = c; ctx.fill();
      }
    } else {
      for (let p = 0; p < P.n; p++) {
        ctx.beginPath(); diamond(ctx, P.centres[2 * p], P.centres[2 * p + 1], d * 1.02);
        ctx.fillStyle = fillOf(k, P, p); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  if (bmCanvas) {
    ctx.globalAlpha = state.col === "none" ? 1 : 0.6;
    ctx.globalCompositeOperation = state.col === "none" ? "source-over" : "overlay";
    ctx.drawImage(bmCanvas, 0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  if (state.grid) {
    ctx.strokeStyle = COLORS.grid; ctx.lineWidth = [3, 2.5, 2, 1.5, 1.2, 1, 0.8, 0.6][k];
    ctx.beginPath();
    for (let p = 0; p < P.n; p++) diamond(ctx, P.centres[2 * p], P.centres[2 * p + 1], d);
    ctx.stroke();
  }
  // the twelve base pixels
  ctx.strokeStyle = COLORS.base; ctx.lineWidth = 5;
  ctx.beginPath();
  for (let f = 0; f < 12; f++) { const [x, y] = hpx.faceCentre(f); diamond(ctx, x, y, QPI); }
  ctx.stroke();

  if (state.zone) {
    ctx.strokeStyle = COLORS.zone; ctx.lineWidth = 4; ctx.setLineDash([24, 16]);
    ctx.beginPath();
    for (const y of [QPI, -QPI]) { ctx.moveTo(0, cy(y)); ctx.lineTo(W, cy(y)); }
    ctx.stroke(); ctx.setLineDash([]);
  }

  if (state.coast && coastLines) {
    ctx.strokeStyle = COLORS.coast; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (const l of coastLines) {
      l.forEach(([x, y], i) => {
        const prev = l[i - 1];
        if (i && Math.hypot(x - prev[0], y - prev[1]) < 0.3) ctx.lineTo(cx(x), cy(y)); else ctx.moveTo(cx(x), cy(y));
      });
    }
    ctx.stroke(); ctx.globalAlpha = 1;
  }

  // the index path: pixel centres in index order, cut where it jumps
  if (state.path && k <= 5 && state.col !== "face") {
    const order = state.col === "ring" || state.col === "rings" ? P.byRing : null;
    ctx.strokeStyle = COLORS.path; ctx.lineWidth = [6, 5, 4, 3, 2, 1.2][k]; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    // (twice: base pixel 6 straddles the map edge)
    for (const off of [0, 2 * PI]) {
      let px = null, py = null;
      for (let i = 0; i < P.n; i++) {
        const p = order ? order[i] : i, x = P.centres[2 * p] + off, y = P.centres[2 * p + 1];
        if (px !== null && Math.hypot(x - px, y - py) < 3.01 * d) ctx.lineTo(cx(x), cy(y)); else ctx.moveTo(cx(x), cy(y));
        px = x; py = y;
      }
    }
    ctx.stroke(); ctx.globalAlpha = 1;
  }

  if (state.lab && k <= 3) {
    const scheme = state.col === "ring" || state.col === "rings" ? "ring" : "nest";
    const size = Math.min(110, d * SX * 0.62);
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(2, size / 8); ctx.strokeStyle = "rgba(5,7,13,0.85)"; ctx.fillStyle = "#fff";
    for (let p = 0; p < P.n; p++) {
      const s = String(scheme === "ring" ? P.ring[p] : p);
      for (const off of [0, -2 * PI, 2 * PI]) {
        const x = P.centres[2 * p] + off;
        if (x < -PI || x > PI) continue;
        ctx.strokeText(s, cx(x), cy(P.centres[2 * p + 1])); ctx.fillText(s, cx(x), cy(P.centres[2 * p + 1]));
      }
    }
  }

  if (pk) {
    const dk = hpx.halfDiagonal(pk.k);
    if (pk.k > 0) {
      const q = hpx.parent(pk.p), c = hpx.nestToFxy(pk.k - 1, q), [x, y] = hpx.fxyCentre(pk.k - 1, c.f, c.ix, c.iy);
      ctx.strokeStyle = COLORS.zone; ctx.lineWidth = 4; ctx.setLineDash([16, 12]);
      ctx.beginPath(); diamond(ctx, x, y, 2 * dk); ctx.stroke(); ctx.setLineDash([]);
    }
    if (pk.k < hpx.MAX_ORDER) {
      ctx.strokeStyle = COLORS.kids; ctx.lineWidth = 3;
      ctx.beginPath(); diamond(ctx, pk.x, pk.y, dk / 2);
      for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) diamond(ctx, pk.x + sx * dk / 2, pk.y + sy * dk / 2, dk / 2);
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.pick; ctx.lineWidth = 6;
    ctx.beginPath(); diamond(ctx, pk.x, pk.y, dk); ctx.stroke();
    if (dk * SX < 8) { ctx.beginPath(); ctx.arc(cx(pk.x), cy(pk.y), 16, 0, 2 * PI); ctx.stroke(); }
  }
  ctx.restore();
  texture.needsUpdate = true;
}

// ---------------------------------------------------------------- the flat layouts (2D)

// PROJ's two layouts of the same plane: healpix as it is, rhealpix with each
// cap's four triangles turned about their tips into a square. The texture
// is redrawn piece by piece: each triangle's move is a rigid motion, so an
// affine transform fitted to three of its points.
function affineFrom(src, dst) {
  const [[x0, y0], [x1, y1], [x2, y2]] = src, [[u0, v0], [u1, v1], [u2, v2]] = dst;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / det;
  const c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / det;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det;
  const dd = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / det;
  return [a, b, c, dd, u0 - a * x0 - c * y0, v0 - b * x0 - dd * y0];
}
function drawLayout(pk) {
  const cv = $("layout"), ctx = cv.getContext("2d"), w = cv.width, h = cv.height;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#0b1220"; ctx.fillRect(0, 0, w, h);
  const rh = state.lay === "rhealpix";
  const ymax = rh ? 3 * QPI : HPI, pad = 10;
  const s = Math.min((w - 2 * pad) / (2 * PI), (h - 2 * pad) / (2 * ymax));
  const X = (x) => w / 2 + x * s, Y = (y) => h / 2 - y * s;
  // canvas pixel of the texture for plane (x, y), and of the layout
  const pieces = [{ src: [[-PI, QPI], [PI, QPI], [PI, -QPI], [-PI, -QPI]], move: (x, y) => [x, y] }];
  for (let j = 0; j < 4; j++)
    for (const sg of [1, -1]) {
      const tri = [[-PI + j * HPI, sg * QPI], [-PI + (j + 1) * HPI, sg * QPI], [-3 * QPI + j * HPI, sg * HPI]];
      pieces.push({ src: tri, move: rh ? (x, y) => hpx.toRhealpix(x, y, state.ns, state.ss) : (x, y) => [x, y] });
    }
  for (const pc of pieces) {
    const g = pc.src.reduce((a, [x, y]) => [a[0] + x / pc.src.length, a[1] + y / pc.src.length], [0, 0]);
    // three points a hair inside the piece, so a cut point goes the piece's way
    const pts = pc.src.slice(0, 3).map(([x, y]) => [x + (g[0] - x) * 1e-6, y + (g[1] - y) * 1e-6]);
    const dst = pts.map(([x, y]) => { const [u, v] = pc.move(x, y); return [X(u), Y(v)]; });
    const m = affineFrom(pts.map(([x, y]) => [cx(x), cy(y)]), dst);
    ctx.save();
    ctx.beginPath();
    pc.src.forEach(([x, y], i) => { const [u, v] = pc.move(x + (g[0] - x) * 1e-6, y + (g[1] - y) * 1e-6); if (i) ctx.lineTo(X(u), Y(v)); else ctx.moveTo(X(u), Y(v)); });
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  }
  const def = rh ? `+proj=rhealpix +north_square=${state.ns} +south_square=${state.ss} +R=1` : "+proj=healpix +R=1";
  $("layout-def").textContent = def;
  $("ns").disabled = $("ss").disabled = !rh;
  void pk;
}

// ---------------------------------------------------------------- scene

const stage = document.getElementById("three");
const { renderer, scene, camera, controls, setCamera, resize } = makeStage(stage, {
  bg: COLORS.bg, onCamera: (c) => { state.cam = c; writeHash(); }
});
const DEFAULT_CAM = [0, 1.6, 4.6, 0, 0, 0];

// the mesh, cut on the plane: the band as a grid, each triangle as a
// triangle of small ones
const verts = [], index = [];
{
  const NX = 160, NY = 20;
  for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) verts.push([-PI + (2 * PI * i) / NX, -QPI + (HPI * j) / NY]);
  for (let j = 0; j < NY; j++)
    for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i;
      index.push(a, a + 1, a + NX + 2, a, a + NX + 2, a + NX + 1);
    }
  const N = 24;
  for (let jj = 0; jj < 4; jj++)
    for (const sg of [1, -1]) {
      const A = [-PI + jj * HPI, sg * QPI], B = [-PI + (jj + 1) * HPI, sg * QPI], C = [-3 * QPI + jj * HPI, sg * HPI];
      const base = verts.length, at = (i, j) => { let k = 0; for (let r = 0; r < j; r++) k += N + 1 - r; return base + k + i; };
      for (let j = 0; j <= N; j++)
        for (let i = 0; i <= N - j; i++) {
          const u = i / N, v = j / N;
          // a hair short of the apex, so the pole has a direction
          const vv = Math.min(v, 1 - 1e-6);
          verts.push([A[0] + u * (B[0] - A[0]) + vv * (C[0] - A[0]), A[1] + u * (B[1] - A[1]) + vv * (C[1] - A[1])]);
        }
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N - j; i++) {
          index.push(at(i, j), at(i + 1, j), at(i, j + 1));
          if (i + j < N - 1) index.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
        }
    }
}
const geom = new THREE.BufferGeometry();
geom.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts.length * 3), 3));
const uv = new Float32Array(verts.length * 2);
verts.forEach(([x, y], i) => { uv[2 * i] = (x + PI) / (2 * PI); uv[2 * i + 1] = (y + HPI) / PI; });
geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
geom.setIndex(index);
const mesh = new THREE.Mesh(geom, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
const group = new THREE.Group();
group.add(mesh);
scene.add(group);

const ease = (x) => x * x * (3 - 2 * x);
function rebuildScene() {
  const pos = geom.attributes.position.array;
  verts.forEach(([x, y], i) => {
    const p = hpx.fold(x, y, state.t);
    pos[3 * i] = p[0]; pos[3 * i + 1] = p[1]; pos[3 * i + 2] = p[2];
  });
  geom.attributes.position.needsUpdate = true;
  geom.computeBoundingSphere();
  const e = ease(Math.max(0, 2 * state.t - 1)), c = ease(Math.min(1, 2 * state.t));
  const s = (1 - 0.25 * c) * (1 - 0.35 * e);
  group.scale.setScalar(s);
  group.position.set(0, 0, -e * s);
}

// ---------------------------------------------------------------- panel

const $ = (id) => document.getElementById(id);
const ui = {
  k: $("k"), kOut: $("k-out"), kHint: $("k-hint"), t: $("t"), tOut: $("t-out"),
  col: $("col"), path: $("path"), lab: $("lab"), grid: $("grid"), coast: $("coast"), zone: $("zone"),
  pix: $("pix"), scheme: $("scheme"), pixHead: $("pix-head"), info: $("pix-info"), code: $("pix-code"),
  up: $("pix-up"), down: $("pix-down"), geojson: $("copy-geojson"),
  lay: $("lay"), ns: $("ns"), ss: $("ss"), bm: $("basemap")
};

const basemap = basemapControl({
  select: ui.bm, status: $("bm-status"), credit: $("credit"),
  onWorld: (world) => { buildBasemap(world); sync(); }
});

const fmtArea = (a) => a >= 100 ? Math.round(a).toLocaleString("en") + " km2" : a >= 0.01 ? a.toPrecision(3) + " km2" : (a * 1e6).toPrecision(3) + " m2";
const fmtLen = (m) => m >= 1e6 ? Math.round(m / 1000).toLocaleString("en") + " km" : m >= 1000 ? (m / 1000).toPrecision(3) + " km" : m >= 1 ? m.toPrecision(3) + " m" : (m * 100).toPrecision(3) + " cm";

function updatePanel(pk) {
  const k = state.k, ns = hpx.nside(k), area = hpx.pixelArea(k, R_WGS84);
  ui.k.value = k;
  ui.kOut.textContent = `${k} (Nside ${ns})`;
  ui.kHint.textContent = `12 x ${ns}^2 = ${hpx.npix(k).toLocaleString("en")} pixels, every one ${fmtArea(area / 1e6)} on the Earth's authalic sphere, about ${fmtLen(Math.sqrt(area))} across; ${4 * ns - 1} rings of latitude.`;
  ui.t.value = state.t;
  ui.tOut.textContent = state.t === 0 ? "globe" : state.t === 0.5 ? "cylinder" : state.t === 1 ? "flat" : state.t < 0.5 ? "to the cylinder" : "unrolling";
  ui.col.value = state.col;
  for (const id of ["path", "lab", "grid", "coast", "zone"]) ui[id].checked = !!state[id];
  ui.path.disabled = k > 5; ui.lab.disabled = k > 3;
  ui.lay.value = state.lay; ui.ns.value = state.ns; ui.ss.value = state.ss;
  ui.up.disabled = ui.down.disabled = ui.geojson.disabled = !pk;
  if (document.activeElement !== ui.pix) ui.pix.value = pk ? String(ui.scheme.value === "ring" ? pk.ring : pk.p) : "";
  ui.pix.classList.remove("bad");
  if (!pk) {
    ui.pixHead.textContent = "";
    ui.info.textContent = "Click the globe or map for a pixel, or type an index at the current order.";
    ui.code.textContent = "";
    return;
  }
  ui.up.disabled = pk.k === 0; ui.down.disabled = pk.k >= MAX_K;
  const [lon, lat] = hpx.pix2ang(pk.k, pk.p, "nest"), nsk = hpx.nside(pk.k);
  const zone = pk.rnum < nsk ? "north polar cap" : pk.rnum > 3 * nsk ? "south polar cap" : "equatorial belt";
  ui.pixHead.textContent = `order ${pk.k}, base pixel ${pk.f}`;
  ui.info.textContent = `NESTED ${pk.p}, RING ${pk.ring}. Within base pixel ${pk.f} it is column ix ${pk.ix}, row iy ${pk.iy}; ` +
    `ring ${pk.rnum} of ${4 * nsk - 1} (${zone}). Centre ${lon.toFixed(4)}${DEG}, ${lat.toFixed(4)}${DEG}. ` +
    (pk.k > 0 ? `Parent ${hpx.parent(pk.p)} at order ${pk.k - 1}; ` : "") + `children ${hpx.children(pk.p).join(", ")} at order ${pk.k + 1}.`;
  const [x, y] = hpx.forward(lon, lat);
  const l = lon.toFixed(4), b = lat.toFixed(4);
  ui.code.textContent =
    `# healpy\nhp.ang2pix(${nsk}, ${l}, ${b}, nest=True, lonlat=True)   # ${pk.p}\n` +
    `hp.nest2ring(${nsk}, ${pk.p})   # ${pk.ring}\n` +
    `# astropy-healpix\nHEALPix(nside=${nsk}, order="nested").lonlat_to_healpix(${l} * u.deg, ${b} * u.deg)   # ${pk.p}\n` +
    `# rcosmo (R; indexes start at 1)\nrcosmo::nest2ring(${nsk}, ${pk.p + 1})   # ${pk.ring + 1}\n` +
    `# PROJ: the centre on the plane (unit sphere)\necho ${l} ${b} | proj +proj=healpix +R=1   # ${x.toFixed(6)} ${y.toFixed(6)}`;
}

let rafPending = false, needPlane = true;
function sync(plane = true) {
  writeHash();
  needPlane = needPlane || plane;
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    const pk = picked();
    if (needPlane) { drawPlane(pk); drawLayout(pk); }
    needPlane = false;
    rebuildScene();
    updatePanel(pk);
  });
}

function pickAt(x, y) {
  const c = hpx.planeToFxy(state.k, x, y);
  if (!c) return;
  state.px = `${state.k}/${hpx.fxyToNest(state.k, c.f, c.ix, c.iy)}`;
  sync();
}

ui.k.addEventListener("input", () => { state.k = +ui.k.value; sync(); });
ui.t.addEventListener("input", () => { stopAnim(); state.t = +ui.t.value; sync(false); });
ui.col.addEventListener("change", () => { state.col = ui.col.value; sync(); });
for (const id of ["path", "lab", "grid", "coast", "zone"]) ui[id].addEventListener("change", () => { state[id] = ui[id].checked ? 1 : 0; sync(); });
ui.lay.addEventListener("change", () => { state.lay = ui.lay.value; sync(); });
ui.ns.addEventListener("change", () => { state.ns = +ui.ns.value; sync(); });
ui.ss.addEventListener("change", () => { state.ss = +ui.ss.value; sync(); });
ui.scheme.addEventListener("change", () => sync(false));
ui.pix.addEventListener("change", () => {
  const raw = ui.pix.value.trim();
  if (!raw) { state.px = ""; return sync(); }
  const v = Number(raw);
  if (!Number.isInteger(v) || v < 0 || v >= hpx.npix(state.k)) { ui.pix.classList.add("bad"); return; }
  state.px = `${state.k}/${ui.scheme.value === "ring" ? hpx.ringToNest(state.k, v) : v}`;
  sync();
});
ui.up.addEventListener("click", () => {
  const pk = picked();
  if (pk && pk.k > 0) { state.px = `${pk.k - 1}/${hpx.parent(pk.p)}`; state.k = Math.min(state.k, pk.k - 1); sync(); }
});
ui.down.addEventListener("click", () => {
  const pk = picked();
  if (pk && pk.k < MAX_K) { state.px = `${pk.k + 1}/${4 * pk.p}`; state.k = Math.max(state.k, pk.k + 1); sync(); }
});
ui.geojson.addEventListener("click", (e) => {
  const pk = picked();
  if (!pk) return;
  const ring = hpx.outline(pk.k, pk.p, "nest", 8).map(([lo, la]) => [+lo.toFixed(9), +la.toFixed(9)]);
  ring.push(ring[0]);
  copyText(JSON.stringify({ type: "Feature", properties: { order: pk.k, nside: hpx.nside(pk.k), nest: pk.p, ring: pk.ring },
    geometry: { type: "Polygon", coordinates: [ring] } }), e.target);
});
$("reset-view").addEventListener("click", () => { state.cam = null; setCamera(DEFAULT_CAM); writeHash(); });

// click (not drag) on the mesh, or on the flat layout, picks a pixel
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
let downAt = null;
renderer.domElement.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const r = renderer.domElement.getBoundingClientRect();
  ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ptr, camera);
  const hit = ray.intersectObject(mesh)[0];
  if (hit) pickAt((2 * hit.uv.x - 1) * PI, (2 * hit.uv.y - 1) * HPI);
});
$("layout").addEventListener("click", (e) => {
  const cv = e.target, r = cv.getBoundingClientRect();
  const u = ((e.clientX - r.left) / r.width) * cv.width, v = ((e.clientY - r.top) / r.height) * cv.height;
  const rh = state.lay === "rhealpix", ymax = rh ? 3 * QPI : HPI;
  const s = Math.min((cv.width - 20) / (2 * PI), (cv.height - 20) / (2 * ymax));
  let x = (u - cv.width / 2) / s, y = (cv.height / 2 - v) / s;
  if (rh && Math.abs(y) > QPI) {
    // undo the square: try each triangle's move and keep the one that lands back here
    for (let j = 0; j < 4; j++) {
      const sg = Math.sign(y), xc = -3 * QPI + j * HPI;
      for (let a = 0; a < 4; a++) {
        const c = Math.cos(a * HPI), sn = Math.sin(a * HPI);
        const qx = xc + c * (x - (-3 * QPI + (sg > 0 ? state.ns : state.ss) * HPI)) - sn * (y - sg * HPI);
        const qy = sg * HPI + sn * (x - (-3 * QPI + (sg > 0 ? state.ns : state.ss) * HPI)) + c * (y - sg * HPI);
        if (!hpx.inImage(qx, qy) || Math.abs(qy) <= QPI) continue;
        const back = hpx.toRhealpix(qx, qy, state.ns, state.ss);
        if (Math.hypot(back[0] - x, back[1] - y) < 1e-9) return pickAt(qx, qy);
      }
    }
    return;
  }
  pickAt(x, y);
});

let anim = false, dir = 1, lastT = 0;
const playBtn = $("play");
function stopAnim() { anim = false; playBtn.textContent = state.t >= 1 ? "Fold" : "Unfold"; }
playBtn.addEventListener("click", () => {
  if (anim) return stopAnim();
  anim = true; dir = state.t >= 1 ? -1 : 1; playBtn.textContent = "Stop"; lastT = performance.now();
});

ui.bm.addEventListener("change", () => { state.bm = ui.bm.value; writeHash(); basemap.set(state.bm); });
shareLinks("HEALPix");

function tick(now) {
  if (anim) {
    const dt = Math.min(0.1, (now - lastT) / 1000);
    state.t = Math.max(0, Math.min(1, state.t + dir * dt * 0.25));
    if (state.t === 1 || state.t === 0) stopAnim();
    sync(false);
  }
  lastT = now;
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

window.addEventListener("hashchange", () => {
  readHash();
  setCamera(state.cam || DEFAULT_CAM);
  basemap.set(state.bm); sync();
});

readHash();
setCamera(state.cam || DEFAULT_CAM);
resize();
sync();
basemap.set(state.bm);
loadCoastline("110m").then((lines) => { buildCoast(lines); sync(); document.body.classList.add("ready"); });
requestAnimationFrame(tick);
