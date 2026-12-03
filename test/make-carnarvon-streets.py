# data/carnarvon-streets.json: the named streets of Carnarvon, Western Australia, from
# OpenStreetMap, for the street index in gridref.html. One record per OSM way: name, highway
# class and a polyline (lon, lat flattened, 5 decimals, about a metre), clipped to BBOX.
# Paths, footways, tracks and proposed roads are left out.
#
# The input is an Overpass API answer to this query:
#   [out:json][timeout:90][bbox:-24.93,113.60,-24.81,113.80];(way["highway"]["name"];);out geom tags;
# saved to a file, then:
#   python3 -I test/make-carnarvon-streets.py streets.json > data/carnarvon-streets.json
# Licence: Open Database License (ODbL) 1.0, (c) OpenStreetMap contributors.
import json, sys

S, W, N, E = -24.93, 113.60, -24.81, 113.80
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
         "living_street", "service", "road", "pedestrian"}
ROADS |= {k + "_link" for k in list(ROADS)}

src = json.load(open(sys.argv[1]))
inside = lambda p: S <= p["lat"] <= N and W <= p["lon"] <= E
out = []
for w in src["elements"]:
    t = w.get("tags", {})
    if w.get("type") != "way" or t.get("highway") not in ROADS or not t.get("name"):
        continue
    # split the way where it leaves the box, keeping one point outside at each cut so it reaches the edge
    g, run = w["geometry"], []
    for i, p in enumerate(g):
        near = inside(p) or (i > 0 and inside(g[i - 1])) or (i + 1 < len(g) and inside(g[i + 1]))
        if near:
            run.append(p)
        if (not near or i == len(g) - 1) and run:
            if len(run) > 1:
                out.append([t["name"], t["highway"], [v for q in run for v in (round(q["lon"], 5), round(q["lat"], 5))]])
            run = []
out.sort(key=lambda r: (r[0], r[2][0], r[2][1]))
print(json.dumps({
    "town": "Carnarvon, Western Australia",
    "source": "OpenStreetMap via the Overpass API, " + src.get("osm3s", {}).get("timestamp_osm_base", ""),
    "licence": "ODbL 1.0, (c) OpenStreetMap contributors",
    "bbox": [W, S, E, N],
    "streets": "name, highway, [lon, lat, lon, lat, ...]",
    "street": out
}, separators=(",", ":")))
