# Reference points for test/check-squares.mjs, made with PROJ (via pyproj):
#   python3 test/make-squares-fixture.py > test/fixtures/squares-proj.json
# PROJ's peirce_q (square, diamond, horizontal) and guyou on the unit
# sphere, over a lon/lat grid that keeps clear of the cut meridians.
import json, pyproj

defs = [
    ("+proj=peirce_q +shape=square +R=1", {"layout": "quincunx", "square": True, "lon0": 0}),
    ("+proj=peirce_q +shape=diamond +R=1", {"layout": "quincunx", "square": False, "lon0": 0}),
    ("+proj=peirce_q +shape=square +lon_0=-70 +R=1", {"layout": "quincunx", "square": True, "lon0": -70}),
    ("+proj=peirce_q +shape=horizontal +R=1", {"layout": "pair", "square": False, "lon0": 0}),
    ("+proj=guyou +R=1", {"guyou": True, "lon0": 0}),
    ("+proj=guyou +lon_0=150 +R=1", {"guyou": True, "lon0": 150}),
]
out = {"source": "PROJ " + pyproj.proj_version_str, "defs": []}
for s, opts in defs:
    P = pyproj.Proj(s)
    rows = []
    for lat in (-87, -60, -33, -10, 0.5, 12, 41, 70, 88):
        for lon in range(-177, 180, 16):
            l = lon + opts["lon0"]
            if opts.get("guyou") and abs(lon) > 89:
                continue
            x, y = P(l, lat)
            rows.append([l, lat, round(x, 12), round(y, 12)])
    out["defs"].append({"def": s, "opts": opts, "pts": rows})
print(json.dumps(out))
