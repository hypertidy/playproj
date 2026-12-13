# Reference values for test/check-healpix.mjs, made with healpy (the Python
# wrapper of the HEALPix C++ library) and PROJ (via pyproj):
#   python3 test/make-healpix-fixture.py > test/fixtures/healpix.json
# Pixels: random points to NESTED and RING indexes at orders 0 to 8, pixel
# centres, the four corners of some pixels, and nest -> ring for every pixel
# of order 3, and points along pixel edges (to show they are straight on the
# HEALPix plane). Projections: +proj=healpix and +proj=rhealpix on the unit
# sphere (all four polar square placements), and the ellipsoidal healpix.
import json, math, random
import healpy as hp, numpy as np, pyproj

random.seed(11)
out = {"source": f"healpy {hp.__version__}, PROJ {pyproj.proj_version_str}", "points": [], "centres": [], "corners": [], "edges": []}

pts = []
for _ in range(400):
    lon = random.uniform(-180, 180)
    lat = math.degrees(math.asin(random.uniform(-1, 1)))
    pts.append((lon, lat))
# a few near the poles and the 41.8 degree boundary
for lat in (89.99, -89.99, 41.8, -41.8, 41.82, -41.82, 0.001):
    for lon in (-170.0, -44.0, 1.0, 46.0, 135.5):
        pts.append((lon, lat))

for k in range(0, 9):
    nside = 2 ** k
    for lon, lat in pts:
        theta, phi = math.radians(90 - lat), math.radians(lon % 360)
        out["points"].append([k, round(lon, 10), round(lat, 10),
            int(hp.ang2pix(nside, theta, phi, nest=True)), int(hp.ang2pix(nside, theta, phi, nest=False))])

for k in (0, 1, 2, 5):
    nside = 2 ** k
    npix = 12 * nside * nside
    for p in random.sample(range(npix), min(npix, 40)):
        lon, lat = hp.pix2ang(nside, p, nest=True, lonlat=True)
        out["centres"].append([k, p, round(float(lon), 12), round(float(lat), 12)])
        v = hp.boundaries(nside, p, step=1, nest=True)   # 3 x 4: N, W, S, E corners
        th, ph = hp.vec2ang(v.T)
        out["corners"].append([k, p, [[round(math.degrees(b), 10), round(90 - math.degrees(a), 10)] for a, b in zip(th, ph)]])
        v = hp.boundaries(nside, p, step=4, nest=True)   # 4 points per edge
        th, ph = hp.vec2ang(v.T)
        out["edges"].append([k, p, [[round(math.degrees(b), 10), round(90 - math.degrees(a), 10)] for a, b in zip(th, ph)]])

nside = 8
out["nest2ring"] = [int(r) for r in hp.nest2ring(nside, np.arange(12 * nside * nside))]

proj = {}
geo = "+proj=longlat +R=1"
for name, s in [("healpix", "+proj=healpix +R=1")] + \
        [(f"rhealpix_{n}{m}", f"+proj=rhealpix +north_square={n} +south_square={m} +R=1") for n in range(4) for m in range(4)]:
    t = pyproj.Transformer.from_crs(geo, s, always_xy=True)
    rows = []
    for lon, lat in pts[:150]:
        x, y = t.transform(lon, lat)
        rows.append([round(lon, 10), round(lat, 10), round(x, 12), round(y, 12)])
    proj[name] = {"def": s, "pts": rows}
t = pyproj.Transformer.from_crs("EPSG:4326", "+proj=healpix +ellps=WGS84", always_xy=True)
proj["healpix_wgs84"] = {"def": "+proj=healpix +ellps=WGS84",
    "pts": [[round(lon, 10), round(lat, 10), *[round(v, 6) for v in t.transform(lon, lat)]] for lon, lat in pts[:150]]}
out["proj"] = proj
print(json.dumps(out))
