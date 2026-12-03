# data/casey-map5.webp and data/casey-map5.json: the Australian Antarctic Data Centre's
# "Map 5, Casey Buildings and Structures" (August 2023, Map Catalogue No. 15879), for the
# Casey steps of gridref.html.
#
# The map is a Geospatial PDF on WGS 84 / UTM zone 49S (EPSG:32749), the grid the page
# draws Casey on, so it needs no warping: it is rendered at 250 dpi, cropped to its neatline
# (the map frame), and written with the crop's geotransform. Its legend and the Casey Wharf
# inset (a different place, at a different scale) are listed in `hide`, as pixel rectangles
# the page leaves undrawn.
#
#   curl -L -o map5.pdf https://data.aad.gov.au/database/mapcat/casey/Map_5_casey_buildings_and_structures_IEE_a4_400dpi_15879.pdf
#   python3 -I test/make-casey-map.py map5.pdf data
#
# Licence: Creative Commons Attribution 4.0, (c) Commonwealth of Australia 2023
# (Australian Antarctic Division), Map Catalogue No. 15879.
import json, os, sys
from osgeo import gdal, ogr

gdal.UseExceptions()
src, out = sys.argv[1], sys.argv[2]
gdal.SetConfigOption("GDAL_PDF_DPI", "250")
gdal.SetConfigOption("GDAL_PAM_ENABLED", "NO")  # no .aux.xml beside the image
pdf = gdal.Open(src)
gt = pdf.GetGeoTransform()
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
gdal.Translate(os.path.join(out, "casey-map5.webp"), crop, format="WEBP", creationOptions=["QUALITY=82"])
W, H = crop.RasterXSize, crop.RasterYSize
# measured on the 250 dpi crop: the legend box (bottom right, to the frame) and the wharf
# inset with its caption (top right)
hide = [[1323, 1052, W, H], [2210, 0, W, 536]]
json.dump({
    "title": "Map 5, Casey Buildings and Structures",
    "catalogue": 15879, "date": "2023-08",
    "source": "https://data.aad.gov.au/database/mapcat/casey/Map_5_casey_buildings_and_structures_IEE_a4_400dpi_15879.pdf",
    "licence": "CC BY 4.0, (c) Commonwealth of Australia 2023 (Australian Antarctic Division)",
    "crs": "EPSG:32749",
    "image": "casey-map5.webp", "width": W, "height": H,
    "transform": list(crop.GetGeoTransform()),
    "hide": hide,
    "redShed": [478753.8, 2648511.4]
}, open(os.path.join(out, "casey-map5.json"), "w"), indent=1)
print(W, H, crop.GetGeoTransform())
