// HEALPix: the Hierarchical Equal Area isoLatitude Pixelisation of the
// sphere (Gorski et al. 2005), and the map projection that lays it flat
// (Calabretta and Roukema 2007), as implemented in PROJ (+proj=healpix and
// +proj=rhealpix, by Alex Raichev and Michael Speth).
//
// The projection, on the unit sphere and in radians as PROJ writes it with
// +R=1: between the latitudes +-asin(2/3) (about 41.81 degrees) it is
// Lambert's cylindrical equal-area, stretched by 3 pi / 8 up the page,
//   x = lon, y = (3 pi / 8) sin(lat);
// poleward of that each quarter of the globe becomes a triangle, an
// interrupted Collignon projection, with sigma = sqrt(3 (1 - |sin lat|)):
//   x = xc + (lon - xc) sigma, y = sign(lat) (pi / 4) (2 - sigma),
// where xc is the quarter's central meridian (-135, -45, 45 or 135).
// Areas on the plane are 3 pi / 8 times areas on the sphere everywhere.
//
// On that plane the twelve base pixels are squares turned 45 degrees
// (diamonds) of half-diagonal pi / 4, and every pixel at every resolution
// is a smaller diamond inside one: the grid is straight lines. So all the
// pixel arithmetic here is done on the plane: a pixel is (face, ix, iy),
// ix running up and to the right, iy up and to the left, and the NESTED
// and RING indexes follow Gorski et al. (and the HEALPix C++ library's
// healpix_base, whose face tables jrll and jpll are used for RING).
//
// Pixel indexes are Numbers, so orders up to 24 (Nside 2^24) are exact.

const PI = Math.PI, QPI = PI / 4, HPI = PI / 2;
const D2R = PI / 180, R2D = 180 / PI;
export const Z0 = 2 / 3;
export const LAT0 = Math.asin(Z0) * R2D;    // 41.8103148958 degrees
export const MAX_ORDER = 24;
export const AREA_FACTOR = 3 * PI / 8;     // plane area / sphere area (PROJ's units)

const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
const wrapX = (x) => { while (x >= PI) x -= 2 * PI; while (x < -PI) x += 2 * PI; return x; };

// ---------------------------------------------------------------- the projection

/** HEALPix projection of lon, lat (degrees) on the unit sphere: [x, y]. */
export function forward(lon, lat) {
  const lam = wrapX(lon * D2R), phi = lat * D2R;
  if (Math.abs(phi) <= Math.asin(Z0)) return [lam, AREA_FACTOR * Math.sin(phi)];
  const sigma = Math.sqrt(3 * (1 - Math.abs(Math.sin(phi))));
  const cn = Math.min(3, Math.floor(2 * lam / PI + 2));
  const lamc = -3 * QPI + HPI * cn;
  return [lamc + (lam - lamc) * sigma, sign(phi) * QPI * (2 - sigma)];
}

/** Is a point of the plane inside the projection's image? */
export function inImage(x, y) {
  const ay = Math.abs(y);
  if (x < -PI - 1e-12 || x > PI + 1e-12 || ay > HPI + 1e-12) return false;
  if (ay <= QPI) return true;
  // within a polar triangle: base pi / 2 wide on y = +-pi/4, apex at y = +-pi/2
  const cn = Math.max(0, Math.min(3, Math.floor(2 * x / PI + 2)));
  const xc = -3 * QPI + HPI * cn;
  return Math.abs(x - xc) <= HPI - ay + 1e-12;
}

/** Inverse HEALPix projection: [lon, lat] in degrees, or null off the image. */
export function inverse(x, y) {
  if (!inImage(x, y)) return null;
  const ay = Math.abs(y);
  if (ay <= QPI) return [x * R2D, Math.asin(Math.max(-1, Math.min(1, y / AREA_FACTOR))) * R2D];
  if (ay >= HPI) return [-180, sign(y) * 90];
  const cn = Math.max(0, Math.min(3, Math.floor(2 * x / PI + 2)));
  const xc = -3 * QPI + HPI * cn, tau = 2 - 4 * ay / PI;
  return [(xc + (x - xc) / tau) * R2D, sign(y) * Math.asin(1 - tau * tau / 3) * R2D];
}

// rHEALPix: the four triangles of each cap turned about their tips into one
// square, which sits above (or below) equatorial column north_square
// (south_square), 0 to 3 from the left. A port of PROJ's combine_caps.
const ROT = [[[1, 0], [0, 1]], [[0, -1], [1, 0]], [[-1, 0], [0, -1]], [[0, 1], [-1, 0]]];
const rotIndex = (i) => ((i % 4) + 4) % 4;

/** HEALPix plane to rHEALPix plane (PROJ's +north_square, +south_square). */
export function toRhealpix(x, y, ns = 0, ss = 0) {
  if (Math.abs(y) <= QPI) return [x, y];
  const north = y > 0, c = north ? HPI : -HPI;
  const cn = x < -HPI ? 0 : x < 0 ? 1 : x < HPI ? 2 : 3;
  const cx = -3 * QPI + cn * HPI;
  const pole = north ? ns : ss;
  const R = ROT[rotIndex(north ? cn - pole : -(cn - pole))];
  const vx = x - cx, vy = y - c;
  return [R[0][0] * vx + R[0][1] * vy - 3 * QPI + pole * HPI, R[1][0] * vx + R[1][1] * vy + c];
}

/** rHEALPix projection of lon, lat (degrees) on the unit sphere. */
export const rhealpixForward = (lon, lat, ns = 0, ss = 0) => toRhealpix(...forward(lon, lat), ns, ss);

// The ellipsoidal form, as PROJ does it: geodetic latitude to authalic
// latitude, then the sphere of the same area (radius a sqrt(qp / 2)).
function qOf(s, e) {
  const e2 = e * e;
  return (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
}
/** Authalic latitude (degrees) of a geodetic latitude on an ellipsoid of eccentricity e. */
export function authalic(lat, e) {
  if (!e) return lat;
  const qp = qOf(1, e);
  return Math.asin(Math.max(-1, Math.min(1, qOf(Math.sin(lat * D2R), e) / qp))) * R2D;
}
/** Geodetic latitude (degrees) of an authalic latitude, by Newton's method. */
export function geodetic(beta, e) {
  if (!e) return beta;
  const qp = qOf(1, e), e2 = e * e, q = qp * Math.sin(beta * D2R);
  let phi = beta * D2R;
  for (let i = 0; i < 12; i++) {
    const s = Math.sin(phi), c = Math.cos(phi);
    if (Math.abs(c) < 1e-12) break;
    const w = 1 - e2 * s * s;
    const d = (w * w / (2 * c)) * (q / (1 - e2) - s / w + Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
    phi += d;
    if (Math.abs(d) < 1e-15) break;
  }
  return phi * R2D;
}
/** Radius of the sphere with the ellipsoid's area. */
export function authalicRadius(a, rf) {
  if (!rf) return a;
  const f = 1 / rf, e = Math.sqrt(f * (2 - f));
  return a * Math.sqrt(qOf(1, e) / 2);
}
export const WGS84 = { a: 6378137, rf: 298.257223563 };

/** +proj=healpix +a +rf: metres on the plane for lon, lat (degrees). */
export function forwardEllipsoid(lon, lat, { a, rf } = WGS84) {
  const f = rf ? 1 / rf : 0, e = Math.sqrt(f * (2 - f)), R = authalicRadius(a, rf);
  const [x, y] = forward(lon, authalic(lat, e));
  return [x * R, y * R];
}

// ---------------------------------------------------------------- pixels

export const nside = (k) => 2 ** k;
export const npix = (k) => 12 * 4 ** k;
/** Area of one pixel on a sphere of radius R (all pixels are equal). */
export const pixelArea = (k, R = 1) => (4 * PI * R * R) / npix(k);

// face centres on the plane, and the HEALPix C++ tables for RING
const JRLL = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4];
const JPLL = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7];
/** Centre of base pixel (face) f on the plane. */
export function faceCentre(f) {
  const row = f >> 2, j = f & 3;
  if (row === 1) return [wrapX(j * HPI), 0];
  return [wrapX(QPI + j * HPI), row === 0 ? QPI : -QPI];
}

/** NESTED index to { f, ix, iy }: the bits of ix and iy interleave. */
export function nestToFxy(k, p) {
  const n2 = 4 ** k, f = Math.floor(p / n2);
  let r = p - f * n2, ix = 0, iy = 0, bit = 1;
  while (r > 0) {
    const d = r % 4;
    if (d & 1) ix += bit;
    if (d & 2) iy += bit;
    r = (r - d) / 4;
    bit *= 2;
  }
  return { f, ix, iy };
}
/** { f, ix, iy } to NESTED index. */
export function fxyToNest(k, f, ix, iy) {
  let p = 0, m = 1;
  for (let b = 0; b < k; b++) {
    p += (((ix >> b) & 1) + 2 * ((iy >> b) & 1)) * m;
    m *= 4;
  }
  return f * 4 ** k + p;
}
// (ix, iy) above use 32-bit shifts: fine to order 30 for the bits, and
// indexes stay exact as Numbers to order 24.

/** Ring number, 1 (by the north pole) to 4 Nside - 1. */
export const ringNumber = (k, f, ix, iy) => JRLL[f] * nside(k) - ix - iy - 1;

/** { f, ix, iy } to RING index (healpix_base xyf2ring). */
export function fxyToRing(k, f, ix, iy) {
  const ns = nside(k), nl4 = 4 * ns, ncap = 2 * ns * (ns - 1), np = npix(k);
  const jr = JRLL[f] * ns - ix - iy - 1;
  let nr, before, kshift;
  if (jr < ns) { nr = jr; before = 2 * nr * (nr - 1); kshift = 0; }
  else if (jr > 3 * ns) { nr = nl4 - jr; before = np - 2 * (nr + 1) * nr; kshift = 0; }
  else { nr = ns; before = ncap + (jr - ns) * nl4; kshift = (jr - ns) & 1; }
  let jp = (JPLL[f] * nr + ix - iy + 1 + kshift) / 2;
  if (jp > nl4) jp -= nl4; else if (jp < 1) jp += nl4;
  return before + jp - 1;
}

/** RING index to { f, ix, iy } (healpix_base ring2xyf). */
export function ringToFxy(k, p) {
  const ns = nside(k), nl2 = 2 * ns, nl4 = 4 * ns, ncap = 2 * ns * (ns - 1), np = npix(k);
  let iring, iphi, kshift, nr, f;
  if (p < ncap) {
    iring = Math.floor((1 + Math.floor(Math.sqrt(1 + 2 * p))) / 2);
    iphi = p + 1 - 2 * iring * (iring - 1);
    kshift = 0; nr = iring; f = Math.floor((iphi - 1) / nr);
  } else if (p < np - ncap) {
    const ip = p - ncap, tmp = Math.floor(ip / nl4);
    iring = tmp + ns;
    iphi = ip - tmp * nl4 + 1;
    kshift = (iring + ns) & 1; nr = ns;
    const ire = tmp + 1, irm = nl2 + 2 - ire;
    const ifm = Math.floor((iphi - Math.floor(ire / 2) + ns - 1) / ns);
    const ifp = Math.floor((iphi - Math.floor(irm / 2) + ns - 1) / ns);
    f = ifp === ifm ? (ifp | 4) : ifp < ifm ? ifp : ifm + 8;
  } else {
    const ip = np - p;
    iring = Math.floor((1 + Math.floor(Math.sqrt(2 * ip - 1))) / 2);
    iphi = 4 * iring + 1 - (ip - 2 * iring * (iring - 1));
    kshift = 0; nr = iring; iring = 2 * nl2 - iring;
    f = 8 + Math.floor((iphi - 1) / nr);
  }
  const irt = iring - JRLL[f] * ns + 1;
  let ipt = 2 * iphi - JPLL[f] * nr - kshift - 1;
  if (ipt >= nl2) ipt -= 8 * ns;
  return { f, ix: Math.floor((ipt - irt) / 2), iy: Math.floor((-ipt - irt) / 2) };
}

export const nestToRing = (k, p) => { const { f, ix, iy } = nestToFxy(k, p); return fxyToRing(k, f, ix, iy); };
export const ringToNest = (k, p) => { const { f, ix, iy } = ringToFxy(k, p); return fxyToNest(k, f, ix, iy); };

/** Centre of pixel (f, ix, iy) on the plane; x may run past +-pi for face 6. */
export function fxyCentre(k, f, ix, iy) {
  const ns = nside(k), d = QPI / ns, [xc, yc] = faceCentre(f);
  return [xc + (ix - iy) * d, yc + (ix + iy + 1 - ns) * d];
}
/** Half-diagonal of a pixel on the plane. */
export const halfDiagonal = (k) => QPI / nside(k);

/** The pixel under a point of the plane: { f, ix, iy }, or null off the image. */
export function planeToFxy(k, x, y) {
  if (!inImage(x, y)) return null;
  const p = (x + y) / HPI, q = (y - x) / HPI;
  const P = Math.floor(p + 0.5), Q = Math.floor(q + 0.5);
  const row = P + Q, m = P - Q;
  let f;
  if (row === 1) f = rotIndex((m - 1) / 2);
  else if (row === 0) f = 4 + rotIndex(m / 2);
  else if (row === -1) f = 8 + rotIndex((m - 1) / 2);
  else return null;
  const ns = nside(k), clamp = (v) => Math.max(0, Math.min(ns - 1, v));
  return { f, ix: clamp(Math.floor((p - P + 0.5) * ns)), iy: clamp(Math.floor((q - Q + 0.5) * ns)) };
}

const toFxy = (k, p, scheme) => (scheme === "ring" ? ringToFxy(k, p) : nestToFxy(k, p));
const fromFxy = (k, c, scheme) => (scheme === "ring" ? fxyToRing(k, c.f, c.ix, c.iy) : fxyToNest(k, c.f, c.ix, c.iy));

/** Pixel index of lon, lat (degrees) at order k, "nest" or "ring". */
export function ang2pix(k, lon, lat, scheme = "nest") {
  const [x, y] = forward(lon, lat);
  return fromFxy(k, planeToFxy(k, x, y), scheme);
}

/** Centre of a pixel as [lon, lat] in degrees. */
export function pix2ang(k, p, scheme = "nest") {
  const { f, ix, iy } = toFxy(k, p, scheme);
  const [x, y] = fxyCentre(k, f, ix, iy);
  return inverse(wrapX(x), y);
}

/**
 * Corners of a pixel on the plane, [N, W, S, E] (as healpy's boundaries
 * orders them), unwrapped about its centre.
 */
export function cornersPlane(k, p, scheme = "nest") {
  const { f, ix, iy } = toFxy(k, p, scheme);
  const [x, y] = fxyCentre(k, f, ix, iy), d = halfDiagonal(k);
  return [[x, y + d], [x - d, y], [x, y - d], [x + d, y]];
}

/**
 * Corners as [lon, lat] degrees. A corner on a cut (a pole, the edge of a
 * polar triangle, the map edge) is nudged a hair towards the centre first,
 * so it unprojects from its own pixel's side.
 */
export function corners(k, p, scheme = "nest") {
  const c = cornersPlane(k, p, scheme), d = halfDiagonal(k);
  const [x0, y0] = [(c[1][0] + c[3][0]) / 2, (c[0][1] + c[2][1]) / 2];
  return c.map(([x, y]) => {
    const t = 1e-9 * d;
    const nx = x + (x0 - x) * t / d, ny = y + (y0 - y) * t / d;
    return inverse(wrapX(nx), ny);
  });
}

/**
 * Points along a pixel's outline on the sphere, n per edge: the edges are
 * straight on the plane, so they are cut there and unprojected.
 */
export function outline(k, p, scheme = "nest", n = 8) {
  const c = cornersPlane(k, p, scheme), d = halfDiagonal(k);
  const [x0, y0] = [(c[1][0] + c[3][0]) / 2, (c[0][1] + c[2][1]) / 2];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    for (let j = 0; j < n; j++) {
      const t = j / n;
      let x = a[0] + t * (b[0] - a[0]), y = a[1] + t * (b[1] - a[1]);
      x += (x0 - x) * 1e-9; y += (y0 - y) * 1e-9;
      out.push(inverse(wrapX(x), y));
    }
  }
  return out;
}

/** NESTED parent at order k - 1, and the four children at k + 1. */
export const parent = (p) => Math.floor(p / 4);
export const children = (p) => [4 * p, 4 * p + 1, 4 * p + 2, 4 * p + 3];

/** Every pixel's centre on the plane, in NESTED order. */
export function centresPlane(k) {
  const n = npix(k), out = new Float64Array(2 * n);
  for (let p = 0; p < n; p++) {
    const { f, ix, iy } = nestToFxy(k, p), [x, y] = fxyCentre(k, f, ix, iy);
    out[2 * p] = x; out[2 * p + 1] = y;
  }
  return out;
}

// ---------------------------------------------------------------- folding it

/**
 * A point of the plane on its way from the globe (t = 0) to Lambert's
 * cylinder (t = 0.5, radius 1, the caps standing up as triangles) to the
 * flat map (t = 1, tangent to the cylinder along x = 0). Scene axes:
 * X right, Y up, Z towards the viewer; lon 0 faces the viewer.
 */
export function fold(x, y, t) {
  const a = Math.min(1, 2 * t), b = Math.max(0, 2 * t - 1);
  if (b === 0) {
    const ll = inverse(wrapX(x), y) || [x * R2D, Math.sign(y) * 90];
    const lam = ll[0] * D2R, phi = ll[1] * D2R;
    const s = [Math.cos(phi) * Math.sin(lam), Math.sin(phi), Math.cos(phi) * Math.cos(lam)];
    const c = [Math.sin(x), y, Math.cos(x)];
    return [s[0] + a * (c[0] - s[0]), s[1] + a * (c[1] - s[1]), s[2] + a * (c[2] - s[2])];
  }
  if (b >= 1) return [x, y, 1];
  // roll the cylinder out: radius 1 / (1 - b), touching the plane z = 1 at x = 0
  const rho = 1 / (1 - b), ang = x / rho, h = Math.sin(ang / 2);
  return [rho * Math.sin(ang), y, 1 - 2 * rho * h * h];
}

/** The plane's outline: the equatorial band and eight triangles, as rings. */
export function imageOutline() {
  const ring = [[-PI, QPI]];
  for (let j = 0; j < 4; j++) ring.push([-3 * QPI + j * HPI, HPI], [-PI + (j + 1) * HPI, QPI]);
  ring.push([PI, -QPI]);
  for (let j = 3; j >= 0; j--) ring.push([-3 * QPI + j * HPI, -HPI], [-PI + j * HPI, -QPI]);
  return ring;
}
