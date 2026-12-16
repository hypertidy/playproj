// The hemisphere in a square, and how Peirce's quincuncial map folds up into
// the globe.
//
// One conformal map does the work: a hemisphere onto a square, its equator
// on the square's edges and its centre in the middle, through the elliptic
// integral of the first kind with k^2 = 1/2. Peirce (1879) centred it on the
// north pole and laid the southern hemisphere out in the four corners, each
// quarter a triangle reflected across one side of the square: the quincunx.
// Guyou (1887) centred it on the equator and put the other hemisphere beside
// it. Reflection across a straight edge keeps a conformal map conformal
// (Schwarz), so both layouts are conformal everywhere but the corners.
//
// The formulas follow PROJ's adams.cpp (guyou and peirce_q; Evenden, Evers,
// Toby C. Wilkinson, Jimenez Shaw; MIT licence), checked against PROJ in
// test/check-squares.mjs. Torben Jansen's Observable notebook "Guyou,
// Peirce, Adams, Spilhaus" (2026) shows all four as one conformal square.
//
// Folding: every point of the sphere first lands in the inner square (the
// back hemisphere on top of the front, as a mirror image). The layouts
// reflect each back piece across a hinge, one edge of the square. Turn each
// piece back about its hinge and the flat map closes into a two-sided
// square, a pillow, printed side out; blow it up and it is the globe.
//
// Coordinates: lon/lat in degrees; the frame puts the chosen centre at +Z;
// the square is in x, y with z towards the viewer, unit sphere radius.

const D2R = Math.PI / 180;
const HALFPI = Math.PI / 2;
const RSQRT2 = Math.SQRT1_2;

// K(1/2): half the side of the square, in sphere radii
export const K = 1.8540746773013719;
// the radius of a sphere with the area of both sides of the square
export const R_EQUAL = (2 * K) / Math.sqrt(2 * Math.PI);

const aasin = (v) => (Math.abs(v) >= 1 ? (v < 0 ? -HALFPI : HALFPI) : Math.asin(v));
const aacos = (v) => (Math.abs(v) >= 1 ? (v < 0 ? Math.PI : 0) : Math.acos(v));

// F(phi | 1/2) as an even Chebyshev series, as PROJ has it (good to 1e-7)
const C0 = 2.19174570831038;
const C = [-8.58691003636495e-07, 2.02692115653689e-07, 3.12960480765314e-05,
  5.30394739921063e-05, -0.0012804644680613, -0.00575574836830288, 0.0914203033408211];
export function ellF5(phi) {
  let y = phi * (2 / Math.PI);
  y = 2 * y * y - 1;
  const y2 = 2 * y;
  let d1 = 0, d2 = 0;
  for (const c of C) {
    const t = d1;
    d1 = y2 * d1 - d2 + c;
    d2 = t;
  }
  return phi * (y * d1 - d2 + 0.5 * C0);
}

// The square of a hemisphere centred on +Z, from a unit vector in the frame.
// The back hemisphere (Z < 0) lands on the front, mirrored through Z = 0.
// Frame longitude 0 (+X) points down the page, 90 (+Y) to the right, so the
// square's corners are at frame longitudes 45, 135, -135 and -45.
export function core(X, Y) {
  const a = aacos((Y + X) * RSQRT2), b = aacos((Y - X) * RSQRT2);
  let m = aasin(Math.sqrt(1 + Math.min(0, Math.cos(a + b))));
  if (Y < 0) m = -m;
  let n = aasin(Math.sqrt(Math.abs(1 - Math.max(0, Math.cos(a - b)))));
  if (X > 0) n = -n;
  return [ellF5(m), ellF5(n)];
}

// ---------------------------------------------------------------- frames

export function toXYZ(lon, lat) {
  const c = Math.cos(lat * D2R);
  return [c * Math.cos(lon * D2R), c * Math.sin(lon * D2R), Math.sin(lat * D2R)];
}
export function toLonLat(p) {
  return [Math.atan2(p[1], p[0]) / D2R, Math.atan2(p[2], Math.hypot(p[0], p[1])) / D2R];
}

// The rotation taking the centre (lon, lat) to +Z, then turned about Z by
// `turn` degrees. Centred on the north pole, frame longitude is
// lon - lon0 with lon0 = clon + turn: PROJ's peirce_q +lon_0. Centred on
// (0, 0) with no turn it is PROJ's guyou frame, north up.
export function frame(clon = 0, clat = 90, turn = 0) {
  const l = clon * D2R, t = (90 - clat) * D2R, r = turn * D2R;
  const cl = Math.cos(l), sl = Math.sin(l), ct = Math.cos(t), st = Math.sin(t), cr = Math.cos(r), sr = Math.sin(r);
  // Rz(-turn) * Ry(-tilt) * Rz(-clon), rows of the matrix
  const A = [[cl, sl, 0], [-sl, cl, 0], [0, 0, 1]];
  const B = [[ct, 0, -st], [0, 1, 0], [st, 0, ct]];
  const Cm = [[cr, sr, 0], [-sr, cr, 0], [0, 0, 1]];
  const mul = (P, Q) => P.map((row) => [0, 1, 2].map((j) => row[0] * Q[0][j] + row[1] * Q[1][j] + row[2] * Q[2][j]));
  const M = mul(Cm, mul(B, A));
  return {
    M,
    fwd: (p) => [M[0][0] * p[0] + M[0][1] * p[1] + M[0][2] * p[2], M[1][0] * p[0] + M[1][1] * p[1] + M[1][2] * p[2], M[2][0] * p[0] + M[2][1] * p[1] + M[2][2] * p[2]],
    inv: (q) => [M[0][0] * q[0] + M[1][0] * q[1] + M[2][0] * q[2], M[0][1] * q[0] + M[1][1] * q[1] + M[2][1] * q[2], M[0][2] * q[0] + M[1][2] * q[1] + M[2][2] * q[2]]
  };
}

// ---------------------------------------------------------------- layouts

// A hinge is the line {p : p . n = c} on the square's edge, n pointing out.
// Each back piece lies across its hinge from the square, a mirror image.
const HINGES = {
  b: { n: [0, -1], c: K, lam: [-45, 45] },
  r: { n: [1, 0], c: K, lam: [45, 135] },
  t: { n: [0, 1], c: K, lam: [135, 225] },
  l: { n: [-1, 0], c: K, lam: [-135, -45] },
  e: { n: [1, 0], c: K, lam: [-180, 180] }
};
export const LAYOUTS = {
  quincunx: { label: "Quincunx: the back in four corners (Peirce)", pieces: ["b", "r", "t", "l"] },
  pair: { label: "Side by side: the back beside it (Guyou)", pieces: ["e"] }
};
export const hinge = (k) => HINGES[k];

// Which back piece a frame vector falls in: by frame longitude, as PROJ does
export function pieceOf(layout, X, Y, Z) {
  if (Z >= 0) return "f";
  if (layout === "pair") return "e";
  const lam = Math.atan2(Y, X) / D2R;
  if (lam < -135 || lam >= 135) return "t";
  if (lam < -45) return "l";
  if (lam < 45) return "b";
  return "r";
}

// reflect a point of the square across a piece's hinge
export function reflect(k, p) {
  const h = HINGES[k], d = h.c - (p[0] * h.n[0] + p[1] * h.n[1]);
  return [p[0] + 2 * d * h.n[0], p[1] + 2 * d * h.n[1]];
}

// The layout's whole-map placement: quincunx turned 45 degrees for Peirce's
// square (PROJ shape=square; unturned is shape=diamond), the pair shifted to
// centre the rectangle (PROJ shape=horizontal).
export function placement(layout, square) {
  if (layout === "pair") return { rot: 0, dx: -K, dy: 0 };
  return { rot: square ? 45 : 0, dx: 0, dy: 0 };
}
export function place2(pl, p) {
  const r = pl.rot * D2R, c = Math.cos(r), s = Math.sin(r);
  return [c * p[0] - s * p[1] + pl.dx, s * p[0] + c * p[1] + pl.dy];
}

// lon/lat to the flat map: the inner square, then the piece's reflection,
// then the placement. Returns { xy, piece, sq (the inner square point), f }.
export function project(lon, lat, opts = {}) {
  const { layout = "quincunx", square = true, fr = frame() } = opts;
  const f = fr.fwd(toXYZ(lon, lat));
  const sq = core(f[0], f[1]);
  const piece = pieceOf(layout, f[0], f[1], f[2]);
  const flat = piece === "f" ? sq : reflect(piece, sq);
  return { xy: place2(placement(layout, square), flat), piece, sq, flat, f };
}

// PROJ's own definitions, for the tests and the readout
export function projString(o) {
  const { layout = "quincunx", square = true, clon = 0, clat = 90, turn = 0 } = o;
  if (clat === 90) {
    const shape = layout === "pair" ? "horizontal" : square ? "square" : "diamond";
    return `+proj=peirce_q +shape=${shape} +lon_0=${+(clon + turn).toFixed(6)} +R=1`;
  }
  if (clat === 0 && turn === 0 && layout === "pair") return `+proj=guyou +lon_0=${clon} +R=1 (front hemisphere)`;
  return null;
}

// ---------------------------------------------------------------- folding

// The 3D place of a point of the map at fold (0 flat, 1 closed into the
// pillow) and inflate (0 pillow, 1 sphere). `sq` is its inner square
// point, `piece` its piece, `f` its frame vector. The square lies in z = 0
// facing +z; back pieces turn about their hinges to z < 0, `gap` apart.
// Positions are in the inner square's coordinates: place them with place3.
export function fold(sq, piece, f, foldT, inflate, { gap = 0.004, radius = R_EQUAL } = {}) {
  let x, y, z;
  if (piece === "f") {
    x = sq[0]; y = sq[1]; z = 0;
  } else {
    const h = HINGES[piece], fl = reflect(piece, sq);
    const s = fl[0] * h.n[0] + fl[1] * h.n[1] - h.c; // how far beyond the hinge
    const bx = fl[0] - s * h.n[0], by = fl[1] - s * h.n[1];
    const a = foldT * Math.PI, ca = Math.cos(a);
    x = bx + s * ca * h.n[0]; y = by + s * ca * h.n[1];
    z = -s * Math.sin(a) - gap * foldT;
  }
  if (inflate > 0) {
    // the sphere point in the square's axes: frame longitude 0 is down the
    // page, 90 to the right, the centre towards the viewer
    const sx = f[1] * radius, sy = -f[0] * radius, sz = f[2] * radius;
    const e = inflate * inflate * (3 - 2 * inflate);
    x += (sx - x) * e; y += (sy - y) * e; z += (sz - z) * e;
  }
  return [x, y, z];
}

// the layout's placement in 3D (a turn about z and a shift in x, y)
export function place3(pl, p) {
  const q = place2(pl, p);
  return [q[0], q[1], p[2]];
}

// ---------------------------------------------------------------- tiling

// The map repeats over the plane. Quincunx: each outer edge is one cut
// meridian folded at its middle (the equator's corner), so the next copy is
// the map turned half round about that middle; the copies sit on a square
// lattice 2K apart (diamond axes), turned half round where i is odd. Pair:
// left and right edges are the same arc of the equator, so copies repeat
// 4K across; top and bottom are each one arc folded at its middle, so rows
// alternate turned half round. Each tile: { dx, dy, rot } (rot 0 or 180)
// applied to flat (unplaced) coordinates, before the placement.
export function tiles(layout, reach = 2) {
  const out = [];
  if (layout === "pair") {
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const odd = Math.abs(j) % 2 === 1;
      // pair flat coordinates run x in [-K, 3K]: centre K
      out.push({ dx: 4 * K * i, dy: 2 * K * j, rot: odd ? 180 : 0, i, j, cx: K });
    }
    return out;
  }
  for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
    if ((i + j) % 2 !== 0) continue;
    out.push({ dx: 2 * K * i, dy: 2 * K * j, rot: Math.abs(i) % 2 === 1 ? 180 : 0, i, j, cx: 0 });
  }
  return out;
}
// a flat point in a tile (rot about the layout's own centre cx, 0)
export function tilePoint(t, p) {
  if (t.rot === 0) return [p[0] + t.dx, p[1] + t.dy];
  return [2 * t.cx - p[0] + t.dx, -p[1] + t.dy];
}

// ---------------------------------------------------------------- distortion

// Linear scale of the flat map at a point, by finite differences on the
// sphere: { h, k } along the frame meridian and parallel (equal, as the map
// is conformal, but for the corners), in map units per radian.
export function scaleAt(lon, lat, opts = {}) {
  const e = 1e-5, a = project(lon, lat, opts).xy;
  const b = project(lon, lat + e / D2R, opts).xy;
  const c = project(lon + e / D2R / Math.max(1e-9, Math.cos(lat * D2R)), lat, opts).xy;
  return { h: Math.hypot(b[0] - a[0], b[1] - a[1]) / e, k: Math.hypot(c[0] - a[0], c[1] - a[1]) / e };
}

// Scale at the centre: dF/dphi at 0 is 1/2 per unit of the half angles, and
// the centre is where the square is least stretched. Worked numerically.
export function centreScale() {
  const e = 1e-6, a = core(0, 0), b = core(-e, 0);
  return Math.hypot(b[0] - a[0], b[1] - a[1]) / e;
}
