# data/aadc-<station>.webp and data/aadc-<station>.json: the Australian Antarctic Data
# Centre's "Buildings and Structures" maps of Casey, Davis and Mawson, for the station
# stories of gridref.html.
#
# Each map is a Geospatial PDF on WGS 84 / UTM, in the station's own zone (49S, 43S,
# 41S), the grid the page draws the station on, so it needs no warping: it is rendered at
# 250 dpi, cropped to its neatline (the map frame), and written with the crop's
# geotransform. Parts of the frame that are not this map (Casey's legend box and its
# Casey Wharf inset) are listed in `hide`, as pixel rectangles the page leaves undrawn.
# Davis's and Mawson's legends are printed over the sea and stay.
#
#   curl -L -o casey.pdf <the casey url below>
#   python3 -I test/make-aadc-map.py casey casey.pdf data
#
# Each also marks the station's receiver in the Australian Regional GNSS Network (CAS1,
# DAV1, MAW1), whose antenna position is in its IGS site log as geocentric X, Y, Z; the
# page draws that position on the map, as a check that owes nothing to the map.
#
# Licence: Creative Commons Attribution 4.0, (c) Commonwealth of Australia (Australian
# Antarctic Division), cited with each map's Map Catalogue number.
import json, os, sys
from osgeo import gdal, ogr, osr

CAT = "https://data.aad.gov.au/database/mapcat"
LOG = "https://files.igs.org/pub/station/log"
MAPS = {
    "casey": dict(
        title="Map 5, Casey Buildings and Structures", label="Map 5", catalogue=15879, date="2023-08",
        source=f"{CAT}/casey/Map_5_casey_buildings_and_structures_IEE_a4_400dpi_15879.pdf",
        # the legend box (bottom right, to the frame) and the wharf inset with its caption
        hide=[[1323, 1052, None, None], [2210, 0, None, 536]],
        tick=15, pin=["the Red Shed", 478753.8, 2648511.4],
        gnss=["CAS1", [-901776.2210, 2409383.4970, -5816748.4870], f"{LOG}/cas100ata_20251027.log"]),
    "davis": dict(
        title="Map 4, Davis Buildings and Structures", label="Map 4", catalogue=15894, date="2023-08",
        source=f"{CAT}/davis/Map_4_davis_building_and_structures_IEE_a4_400dpi_15894.pdf",
        hide=[], tick=15, pin=["the living quarters", 620913.2, 2389883.5],
        gnss=["DAV1", [486854.5948, 2285099.1548, -5914955.7458], f"{LOG}/dav100ata_20260730.log"]),
    "mawson": dict(
        title="Mawson Buildings and Structures", label="Station map", catalogue=14456, date="2016-07",
        source=f"{CAT}/mawson/mawson_building_structures_14456.pdf",
        hide=[], tick=20, pin=["the Red Shed", 494653.4, 2501361.9],
        gnss=["MAW1", [1111287.2298, 2168911.1888, -5874493.6251], f"{LOG}/maw100ata_20260730.log"]),
}

gdal.UseExceptions()
key, src, out = sys.argv[1], sys.argv[2], sys.argv[3]
m = MAPS[key]
gdal.SetConfigOption("GDAL_PDF_DPI", "250")
gdal.SetConfigOption("GDAL_PAM_ENABLED", "NO")  # no .aux.xml beside the image
pdf = gdal.Open(src)
gt = pdf.GetGeoTransform()
srs = osr.SpatialReference(wkt=pdf.GetProjection())
epsg = srs.GetAuthorityCode(None) or srs.FindMatches()[0][0].GetAuthorityCode(None)
# the neatline's corners, as pixels of the page
ring = ogr.CreateGeometryFromWkt(pdf.GetMetadataItem("NEATLINE")).GetGeometryRef(0)
det = gt[1] * gt[5] - gt[2] * gt[4]
def pixel(E, N):
    dx, dy = E - gt[0], N - gt[3]
    return ((gt[5] * dx - gt[2] * dy) / det, (gt[1] * dy - gt[4] * dx) / det)
px = [pixel(*ring.GetPoint_2D(k)) for k in range(ring.GetPointCount())]
i0, j0 = round(min(p[0] for p in px)), round(min(p[1] for p in px))
i1, j1 = round(max(p[0] for p in px)), round(max(p[1] for p in px))
crop = gdal.Translate("/vsimem/crop.tif", pdf, srcWin=[i0, j0, i1 - i0, j1 - j0])
image = f"aadc-{key}.webp"
gdal.Translate(os.path.join(out, image), crop, format="WEBP", creationOptions=["QUALITY=82"])
W, H = crop.RasterXSize, crop.RasterYSize
year = m["date"][:4]
json.dump({
    "station": key, "title": m["title"], "label": m["label"],
    "catalogue": m["catalogue"], "date": m["date"], "source": m["source"],
    "licence": f"CC BY 4.0, (c) Commonwealth of Australia {year} (Australian Antarctic Division)",
    "crs": f"EPSG:{epsg}",
    "image": image, "width": W, "height": H,
    "transform": list(crop.GetGeoTransform()),
    "hide": [[a, b, W if c is None else c, H if d is None else d] for a, b, c, d in m["hide"]],
    "tick": m["tick"],
    "pin": m["pin"],
    "gnss": {"code": m["gnss"][0], "xyz": m["gnss"][1], "log": m["gnss"][2]}
}, open(os.path.join(out, f"aadc-{key}.json"), "w"), indent=1)
print(key, W, H, epsg, crop.GetGeoTransform())
