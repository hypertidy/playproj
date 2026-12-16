// playproj: Peirce's fold
//
// The hemisphere in a square, laid out as Peirce's quincunx (the other
// hemisphere in the four corners) or Guyou's pair (beside it), folded up
// into a two-sided square and blown up into the globe. Left, the fold in
// 3D; right, the flat map, with its tiling of the plane. Geometry in
// src/core/squares.js.

import * as THREE from "three";
import * as S from "../src/core/squares.js";
import { coastRings, landPolygons } from "../src/core/landmesh.js";
import { sources } from "../src/core/basemap.js";
import { loadCoastline } from "./data.js";
import { loadWorld } from "./basemap-load.js";
import { makeStage, readParams, hashWriter, shareLinks, oneOf } from "../src/scene/index.js";

const $ = (id) => document.getElementById(id);
const DEG = "\u00b0";
const PI = Math.PI;
const EARTH_KM = 6371;

const C = { bg: 0x05070d, paper: [0.93, 0.91, 0.85], hinge: 0xffd34d, cut: 0xff6b6b };

// ---------------------------------------------------------------- state

const PRESETS = {
  peirce: { layout: "quincunx", clon: 0, clat: 90, turn: 0, square: 1 },
  peirce70: { layout: "quincunx", clon: 0, clat: 90, turn: -70, square: 1 },
  guyou: { layout: "pair", clon: 0, clat: 0, turn: 0, square: 0 },
  south: { layout: "quincunx", clon: 0, clat: -90, turn: 0, square: 1 }
};
const defaults = { layout: "quincunx", clon: 0, clat: 90, turn: 0, square: 1, t: 0.6, tile: 1, cuts: 1, skin: "earth", spin: 0, cam: null };
const state = { ...defaults };
function readHash() {
  readParams(state, defaults, {
    layout: oneOf(Object.keys(S.LAYOUTS), "quincunx"),
    skin: oneOf(["earth", "gebco", "esri"], "earth")
  });
  state.t = Math.max(0, Math.min(2, state.t));
  state.clat = Math.max(-90, Math.min(90, state.clat));
  state.clon = Math.max(-180, Math.min(180, state.clon));
  state.turn = Math.max(-180, Math.min(180, state.turn));
}
readHash();
const writeHash = hashWriter(state, defaults, { digits: 3 });

// ---------------------------------------------------------------- stages

const { renderer, scene, camera, controls, setCamera, resize } = makeStage($("three"), {
  bg: C.bg, fov: 36, far: 600,
  onCamera: (c) => { state.cam = c; writeHash(); }
});

const flatEl = $("flat");
const flat = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
flat.setPixelRatio(Math.min(window.devicePixelRatio, 2));
flat.setClearColor(C.bg);
flatEl.appendChild(flat.domElement);
const flatScene = new THREE.Scene();
const flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);

// ---------------------------------------------------------------- skins

// An equirectangular canvas, looked up per pixel from the point's place on
// the sphere (so any frame, and the antimeridian, need no care in the mesh).
let land = null, coast = null;
const W = 2048, H = 1024;
const X = (lon) => ((lon + 180) / 360) * W, Y = (lat) => ((90 - lat) / 180) * H;
function ringPath(g, ring) {
  for (let i = 0; i < ring.length; i += 2) (i ? g.lineTo : g.moveTo).call(g, X(ring[i]), Y(ring[i + 1]));
  g.closePath();
}
function earthCanvas() {
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.fillStyle = "#123a66"; g.fillRect(0, 0, W, H);
  if (land) {
    g.fillStyle = "#c8b47a";
    for (const shift of [-W, 0, W]) {
      g.save(); g.translate(shift, 0); g.beginPath();
      for (const p of land) { ringPath(g, p.outer); for (const h of p.holes) ringPath(g, h); }
      g.fill("evenodd"); g.restore();
    }
  }
  g.strokeStyle = "rgba(255,255,255,0.28)"; g.lineWidth = 1.5;
  // meridians stop short of the poles, but for every 90th, so the poles stay clear
  for (let lon = -180; lon <= 180; lon += 15) { const e = lon % 90 ? 75 : 90; g.beginPath(); g.moveTo(X(lon), Y(e)); g.lineTo(X(lon), Y(-e)); g.stroke(); }
  for (let lat = -75; lat <= 75; lat += 15) { g.beginPath(); g.moveTo(0, Y(lat)); g.lineTo(W, Y(lat)); g.stroke(); }
  if (coast) {
    g.strokeStyle = "rgba(255,255,255,0.75)"; g.lineWidth = 2; g.lineJoin = "round"; g.beginPath();
    for (const l of coast) for (let i = 0; i < l.length; i += 2) {
      if (i && Math.abs(l[i] - l[i - 2]) > 180) g.moveTo(X(l[i]), Y(l[i + 1]));
      else (i ? g.lineTo : g.moveTo).call(g, X(l[i]), Y(l[i + 1]));
    }
    g.stroke();
  }
  return cv;
}
const texture = new THREE.CanvasTexture(document.createElement("canvas"));
let skinReq = 0;
async function setSkin() {
  const id = state.skin, req = ++skinReq;
  let img;
  $("bm-status").textContent = "";
  if (id === "gebco" || id === "esri") {
    $("credit").innerHTML = sources[id].credit || "";
    try {
      const w = await loadWorld(id, (msg) => { if (req === skinReq) $("bm-status").textContent = msg; });
      if (req !== skinReq) return;
      img = w.canvas;
      $("bm-status").textContent = "";
    } catch (e) {
      if (req !== skinReq) return;
      $("bm-status").textContent = `${sources[id].label} did not load (${e.message}); showing the plain Earth.`;
      img = earthCanvas();
    }
  } else {
    $("credit").innerHTML = 'Coastlines: <a href="https://www.naturalearthdata.com/">Natural Earth</a>';
    img = earthCanvas();
  }
  texture.image = img;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
}

// The printed side carries the map, lit; the back of the paper is plain.
// Longitude is picked per pixel from whichever of two seams is the smoother
// there, so the antimeridian shows no line (Tarini 2012).
const vert = `
  attribute vec3 geo;
  varying vec3 vGeo;
  varying vec3 vNormal;
  void main() {
    vGeo = geo;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;
const frag = `
  uniform sampler2D map;
  uniform float lit;
  uniform vec3 paper;
  varying vec3 vGeo;
  varying vec3 vNormal;
  void main() {
    vec3 g = normalize(vGeo);
    float u1 = atan(g.y, g.x) / 6.283185307 + 0.5;
    float u2 = fract(u1 + 0.5) - 0.5;
    float u = fwidth(u1) <= fwidth(u2) + 1e-6 ? u1 : u2;
    float v = asin(clamp(g.z, -1.0, 1.0)) / 3.141592654 + 0.5;
    vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
    float shade = mix(1.0, 0.55 + 0.45 * max(dot(n, normalize(vec3(0.35, 0.45, 0.82))), 0.0) + 0.12 * max(dot(n, normalize(vec3(-0.4, -0.3, -0.85))), 0.0), lit);
    vec3 c = gl_FrontFacing ? texture2D(map, vec2(u, v)).rgb : paper;
    gl_FragColor = vec4(c * shade, 1.0);
    #include <colorspace_fragment>
  }`;
const makeMat = (lit) => new THREE.ShaderMaterial({
  uniforms: { map: { value: texture }, lit: { value: lit }, paper: { value: new THREE.Color(...C.paper) } },
  vertexShader: vert, fragmentShader: frag, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
});
const skinMat = makeMat(1), flatMat = makeMat(0);

// ---------------------------------------------------------------- meshes

const geom = new THREE.BufferGeometry();
const holder = new THREE.Group();       // the layout's placement (turn, shift)
holder.add(new THREE.Mesh(geom, skinMat));
const table = new THREE.Group();        // the square lies flat, its centre up
table.rotation.x = -PI / 2;
table.add(holder);
scene.add(table);
const hingeLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: C.hinge }));
const cutLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: C.cut }));
holder.add(hingeLines, cutLines);

const flatGeom = new THREE.BufferGeometry();
const flatHolder = new THREE.Group();
flatScene.add(flatHolder);
const flatHinges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: C.hinge }));
const flatCuts = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: C.cut }));
flatHinges.position.z = flatCuts.position.z = 0.01;

let model = null;

// Each piece is a grid in frame longitude and latitude: the front
// hemisphere whole, each back piece over its own span of longitude. Every
// vertex keeps its square point, piece and frame vector, so place() can put
// it anywhere between the flat map and the sphere.
function build() {
  const fr = S.frame(state.clon, state.clat, state.turn);
  const pieces = [{ k: "f", lam: [-180, 180], lat: [0, 90] }];
  for (const k of S.LAYOUTS[state.layout].pieces) pieces.push({ k, lam: S.hinge(k).lam, lat: [0, -90] });
  const step = 2.5;
  let nv = 0;
  const grids = pieces.map((p) => {
    const cols = Math.round((p.lam[1] - p.lam[0]) / step), rows = 45;
    const g = { ...p, cols, rows, base: nv };
    nv += (cols + 1) * (rows + 1);
    return g;
  });
  const pos = new Float32Array(nv * 3), flatPos = new Float32Array(nv * 3), geo = new Float32Array(nv * 3);
  const sq = new Float64Array(nv * 2), fv = new Float64Array(nv * 3), piece = new Array(nv);
  const index = [], hinge = [], cut = [];
  for (const g of grids) {
    for (let r = 0; r <= g.rows; r++) for (let c = 0; c <= g.cols; c++) {
      const q = g.base + r * (g.cols + 1) + c;
      const lam = g.lam[0] + ((g.lam[1] - g.lam[0]) * c) / g.cols, phi = g.lat[0] + ((g.lat[1] - g.lat[0]) * r) / g.rows;
      const f = S.toXYZ(lam, phi), s = S.core(f[0], f[1]), e = fr.inv(f);
      const fl = g.k === "f" ? s : S.reflect(g.k, s);
      sq[2 * q] = s[0]; sq[2 * q + 1] = s[1];
      fv[3 * q] = f[0]; fv[3 * q + 1] = f[1]; fv[3 * q + 2] = f[2];
      geo[3 * q] = e[0]; geo[3 * q + 1] = e[1]; geo[3 * q + 2] = e[2];
      flatPos[3 * q] = fl[0]; flatPos[3 * q + 1] = fl[1];
      piece[q] = g.k;
    }
    // wind every piece so its printed side faces +z when flat
    const mid = (r, c) => g.base + r * (g.cols + 1) + c;
    const a0 = mid(g.rows >> 1, g.cols >> 1), b0 = a0 + 1, d0 = a0 + g.cols + 1;
    const area = (flatPos[3 * b0] - flatPos[3 * a0]) * (flatPos[3 * d0 + 1] - flatPos[3 * a0 + 1]) - (flatPos[3 * b0 + 1] - flatPos[3 * a0 + 1]) * (flatPos[3 * d0] - flatPos[3 * a0]);
    const flip = area < 0;
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
      const a = mid(r, c), b = a + 1, d = a + g.cols + 1, e = d + 1;
      if (flip) index.push(a, d, b, b, d, e); else index.push(a, b, d, b, e, d);
    }
    // the hinges and the cuts. Quincunx: the hinges are the square (the
    // front's equator), the cuts each corner piece's sides. Pair: the hinge
    // is the one shared edge, the cuts the equator's other edges.
    if (state.layout === "quincunx") {
      if (g.k === "f") for (let c = 0; c < g.cols; c++) hinge.push(mid(0, c), mid(0, c + 1));
      else for (let r = 0; r < g.rows; r++) cut.push(mid(r, 0), mid(r + 1, 0), mid(r, g.cols), mid(r + 1, g.cols));
    } else {
      for (let c = 0; c < g.cols; c++) {
        const a = mid(0, c), b = mid(0, c + 1);
        const onHinge = Math.abs(flatPos[3 * a] - S.K) < 1e-6 && Math.abs(flatPos[3 * b] - S.K) < 1e-6;
        if (onHinge) { if (g.k === "f") hinge.push(a, b); } else cut.push(a, b);
      }
    }
  }
  model = { nv, pos, flatPos, geo, sq, fv, piece, index, hinge, cut };

  for (const gm of [geom, flatGeom]) {
    gm.setIndex(index);
    gm.setAttribute("geo", new THREE.BufferAttribute(geo, 3));
  }
  geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  flatGeom.setAttribute("position", new THREE.BufferAttribute(flatPos, 3));
  flatGeom.computeVertexNormals();
  const segs = (list, src) => {
    const a = new Float32Array(list.length * 3);
    list.forEach((q, k) => { a[3 * k] = src[3 * q]; a[3 * k + 1] = src[3 * q + 1]; a[3 * k + 2] = src[3 * q + 2]; });
    return a;
  };
  flatHinges.geometry.setAttribute("position", new THREE.BufferAttribute(segs(hinge, flatPos), 3));
  flatCuts.geometry.setAttribute("position", new THREE.BufferAttribute(segs(cut, flatPos), 3));
  hingeLines.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(hinge.length * 3), 3));
  cutLines.geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(cut.length * 3), 3));
  model.segs = segs;

  // the flat map and its copies over the plane
  const pl = S.placement(state.layout, !!state.square);
  flatHolder.clear();
  flatHolder.rotation.z = pl.rot * PI / 180;
  flatHolder.position.set(pl.dx, pl.dy, 0);
  for (const t of S.tiles(state.layout, state.tile ? 3 : 0)) {
    const o = new THREE.Group();
    o.add(new THREE.Mesh(flatGeom, flatMat));
    if (t.i === 0 && t.j === 0) o.add(flatHinges, flatCuts);
    if (t.rot) { o.rotation.z = PI; o.position.set(2 * t.cx + t.dx, t.dy, 0); } else o.position.set(t.dx, t.dy, 0);
    flatHolder.add(o);
  }
  holder.rotation.z = pl.rot * PI / 180;
  place();
  fitFlat();
  readout();
}

function place() {
  const { nv, pos, sq, fv, piece } = model;
  const foldT = Math.min(1, state.t), inflate = Math.max(0, state.t - 1);
  // the pair's flat map is centred on its hinge; as it closes, on the pillow
  const pl = S.placement(state.layout, !!state.square);
  holder.position.set(pl.dx * (1 - foldT), pl.dy * (1 - foldT), 0);
  for (let q = 0; q < nv; q++) {
    const p = S.fold([sq[2 * q], sq[2 * q + 1]], piece[q], [fv[3 * q], fv[3 * q + 1], fv[3 * q + 2]], foldT, inflate, { gap: 0.01 });
    pos[3 * q] = p[0]; pos[3 * q + 1] = p[1]; pos[3 * q + 2] = p[2];
  }
  geom.attributes.position.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  // lines a hair off the surface, outwards once it is round
  const lift = (arr) => {
    for (let i = 0; i < arr.length; i += 3) {
      const k = 1 + 0.004 * inflate;
      arr[i] *= k; arr[i + 1] *= k; arr[i + 2] = arr[i + 2] * k + 0.003 * (1 - inflate);
    }
    return arr;
  };
  hingeLines.geometry.attributes.position.array.set(lift(model.segs(model.hinge, pos)));
  hingeLines.geometry.attributes.position.needsUpdate = true;
  cutLines.geometry.attributes.position.array.set(lift(model.segs(model.cut, pos)));
  cutLines.geometry.attributes.position.needsUpdate = true;
}

function fitFlat() {
  const w = flatEl.clientWidth || 1, h = flatEl.clientHeight || 1;
  // the map itself, with a margin that lets a ring of copies show
  const pl = S.placement(state.layout, !!state.square);
  const half = state.layout === "pair" ? [2 * S.K, S.K] : pl.rot ? [Math.SQRT2 * S.K, Math.SQRT2 * S.K] : [2 * S.K, 2 * S.K];
  const m = state.tile ? 1.6 : 1.08;
  const k = Math.max((half[0] * m) / w, (half[1] * m) / h);
  flatCam.left = -k * w; flatCam.right = k * w; flatCam.top = k * h; flatCam.bottom = -k * h;
  flatCam.updateProjectionMatrix();
  flat.setSize(w, h);
}

// ---------------------------------------------------------------- readout

function readout() {
  const fr = S.frame(state.clon, state.clat, state.turn);
  const opts = { layout: state.layout, square: !!state.square, fr };
  const g = (f) => { const [lon, lat] = S.toLonLat(fr.inv(f)); return [lon, lat]; };
  const scale = (f) => { const [lon, lat] = g(f); const s = S.scaleAt(lon, lat, opts); return (s.h + s.k) / 2; };
  const kc = scale(S.toXYZ(0, 89.99));
  const ke = scale(S.toXYZ(0, 0.5)), k60 = scale(S.toXYZ(0, 30)), kb = state.layout === "pair" ? scale(S.toXYZ(0, -89.99)) : 0;
  const side = 2 * S.K * EARTH_KM;
  const proj = S.projString(state);
  const rows = [
    ["Square's side", `${Math.round(side).toLocaleString("en")} km on the Earth, ${(2 * S.K).toFixed(4)} radii`],
    ["Scale, centre", "1 (by definition here)"],
    ["60" + DEG + " from the centre", `${(k60 / kc).toFixed(3)}, area ${((k60 / kc) ** 2).toFixed(2)}`],
    ["Middle of an edge", `${(ke / kc).toFixed(3)}, area ${((ke / kc) ** 2).toFixed(2)}`],
    ["Far hemisphere's centre", state.layout === "pair" ? `${(kb / kc).toFixed(3)}, the middle of the second square` : "the four outer corners: angles break there"],
    ["Corners", state.layout === "pair" ? "the 4 rim points at the squares' corners, where angles break" : "8 where angles break: the inner square's 4 (on the rim) and the 4 outer (the far centre)"],
    ["PROJ", proj ? `<code>${proj}</code>` : "no PROJ string for this centre: rotate first (<code>+proj=ob_tran</code>)"]
  ];
  $("out").innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("");
  const step = state.t <= 0 ? "the flat map" : state.t < 1 ? "folding" : state.t === 1 ? "the closed square, a pillow" : state.t < 2 ? "blowing up" : "the globe";
  $("scene-label").textContent = `${state.layout === "pair" ? "Guyou's pair" : "Peirce's quincunx"}: ${step}`;
  $("flat-label").textContent = state.tile ? "Flat, repeating over the plane (the map is the middle copy)" : "Flat: hinges yellow, cuts red";
}

// ---------------------------------------------------------------- UI

const ui = {
  layout: $("layout"), clon: $("clon"), clat: $("clat"), turn: $("turn"), square: $("square"), t: $("t"),
  tile: $("tile"), cuts: $("cuts"), skin: $("skin"), spin: $("spin"), preset: $("preset")
};
for (const [k, v] of Object.entries(S.LAYOUTS)) ui.layout.add(new Option(v.label, k));

function presetOf() {
  for (const [k, p] of Object.entries(PRESETS)) if (Object.keys(p).every((q) => +state[q] === +p[q] || state[q] === p[q])) return k;
  return "custom";
}
const stepLabel = (t) => (t <= 0 ? "flat" : t < 1 ? `folding ${Math.round(t * 100)}%` : t === 1 ? "closed" : t < 2 ? `inflating ${Math.round((t - 1) * 100)}%` : "globe");
function sync() {
  for (const k of ["layout", "skin"]) ui[k].value = state[k];
  for (const k of ["clon", "clat", "turn", "t"]) ui[k].value = state[k];
  for (const k of ["square", "tile", "cuts", "spin"]) ui[k].checked = !!state[k];
  ui.preset.value = presetOf();
  $("clon-out").textContent = `${state.clon}${DEG}`;
  $("clat-out").textContent = `${state.clat}${DEG}`;
  $("turn-out").textContent = `${state.turn}${DEG}`;
  $("t-out").textContent = stepLabel(state.t);
  $("square-row").hidden = state.layout === "pair";
  hingeLines.visible = cutLines.visible = flatHinges.visible = flatCuts.visible = !!state.cuts;
  writeHash();
}

ui.layout.addEventListener("change", () => { state.layout = ui.layout.value; sync(); build(); });
for (const k of ["clon", "clat", "turn"]) ui[k].addEventListener("input", () => { state[k] = +ui[k].value; sync(); build(); });
ui.preset.addEventListener("change", () => {
  const p = PRESETS[ui.preset.value];
  if (p) Object.assign(state, p);
  sync(); build();
});
ui.square.addEventListener("change", () => { state.square = ui.square.checked ? 1 : 0; sync(); build(); });
ui.tile.addEventListener("change", () => { state.tile = ui.tile.checked ? 1 : 0; sync(); build(); });
ui.cuts.addEventListener("change", () => { state.cuts = ui.cuts.checked ? 1 : 0; sync(); });
ui.t.addEventListener("input", () => { stopPlay(); state.t = +ui.t.value; sync(); place(); readout(); });
ui.skin.addEventListener("change", () => { state.skin = ui.skin.value; sync(); setSkin(); });
ui.spin.addEventListener("change", () => { state.spin = ui.spin.checked ? 1 : 0; sync(); });

let play = null;
function stopPlay() { if (play) { cancelAnimationFrame(play.raf); play = null; $("play").textContent = "Fold"; } }
$("play").addEventListener("click", () => {
  if (play) return stopPlay();
  const from = state.t, to = state.t >= 2 ? 0 : 2, t0 = performance.now(), dur = 4500 * Math.abs(to - from);
  $("play").textContent = "Stop";
  const step = (now) => {
    const f = Math.min(1, (now - t0) / dur);
    state.t = +(from + (to - from) * f).toFixed(4);
    ui.t.value = state.t; $("t-out").textContent = stepLabel(state.t);
    place();
    if (f < 1) play.raf = requestAnimationFrame(step);
    else { play = null; $("play").textContent = "Fold"; sync(); readout(); }
  };
  play = { raf: requestAnimationFrame(step) };
});

const defaultCam = () => [6.6, 5.8, 13.2, 0, -0.6, 0];
$("reset-view").addEventListener("click", () => { state.cam = null; setCamera(defaultCam()); writeHash(); });

const main = $("stage");
new ResizeObserver(() => { main.classList.toggle("stacked", main.clientHeight > main.clientWidth); fitFlat(); }).observe(main);
window.addEventListener("hashchange", () => { readHash(); sync(); build(); setSkin(); });
shareLinks("playproj: Peirce's fold", { height: 620 });

function tick() {
  if (state.spin) holder.rotation.z += 0.004;
  else holder.rotation.z = S.placement(state.layout, !!state.square).rot * PI / 180;
  controls.update();
  renderer.render(scene, camera);
  flat.render(flatScene, flatCam);
  requestAnimationFrame(tick);
}

sync();
build();
resize();
setCamera(state.cam || defaultCam());
setSkin();
requestAnimationFrame(tick);
loadCoastline("110m").then((c) => {
  coast = c;
  land = landPolygons(coastRings(c));
  setSkin();
  document.body.classList.add("ready");
}).catch(() => document.body.classList.add("ready"));
