"""
Neon Fracture map pipeline.

Reads Natural Earth (public domain) data from RAW_DIR and writes:
  OUT_DIR/provinces.png   province ID map (R = id & 255, G = id >> 8, B = 255 on river pixels)
  OUT_DIR/relief.jpg      reprojected Natural Earth II relief, same size
  OUT_DIR/provinces.json  province metadata, adjacency, label points, terrain
  DEBUG_DIR/*.png         preview images for checking by eye

ID conventions: 0 = water, 1 = off-map land (impassable), 2.. = provinces.

Usage:
  python -I build_map.py <RAW_DIR> <OUT_DIR> <DATA_DIR> <DEBUG_DIR>
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.spatial import cKDTree

Image.MAX_IMAGE_PIXELS = 200_000_000

RAW, OUT, DATA, DEBUG = (Path(p) for p in sys.argv[1:5])
OUT.mkdir(parents=True, exist_ok=True)
DEBUG.mkdir(parents=True, exist_ok=True)

WIDTH = 4096
MAX_LAT = 60.3          # crop the far north
SEED = 2071

# ---------------------------------------------------------------- projection
R_EARTH = 6371008.8
LON0, LAT0, PHI1, PHI2 = -96.0, 40.0, 20.0, 60.0
_p1, _p2, _p0 = (math.radians(v) for v in (PHI1, PHI2, LAT0))
N_ = (math.sin(_p1) + math.sin(_p2)) / 2
C_ = math.cos(_p1) ** 2 + 2 * N_ * math.sin(_p1)
RHO0 = math.sqrt(C_ - 2 * N_ * math.sin(_p0)) / N_


def project(lon, lat):
    lon = np.asarray(lon, dtype=np.float64)
    lat = np.asarray(lat, dtype=np.float64)
    rho = np.sqrt(C_ - 2 * N_ * np.sin(np.radians(lat))) / N_
    th = N_ * np.radians(lon - LON0)
    return R_EARTH * rho * np.sin(th), R_EARTH * (RHO0 - rho * np.cos(th))


def unproject(x, y):
    x = x / R_EARTH
    y = y / R_EARTH
    rho = np.sqrt(x * x + (RHO0 - y) ** 2)
    th = np.arctan2(x, RHO0 - y)
    lat = np.degrees(np.arcsin(np.clip((C_ - (rho * N_) ** 2) / (2 * N_), -1, 1)))
    lon = LON0 + np.degrees(th / N_)
    return lon, lat


# ---------------------------------------------------------------- config
# Number of provinces per first-level division. Anything not listed gets 1.
COUNTS = {
    # USA
    "US-WA": 4, "US-OR": 3, "US-CA": 8, "US-NV": 3, "US-ID": 3, "US-MT": 4, "US-WY": 3,
    "US-UT": 3, "US-AZ": 4, "US-CO": 4, "US-NM": 3, "US-TX": 9, "US-OK": 3, "US-KS": 3,
    "US-NE": 3, "US-SD": 2, "US-ND": 2, "US-MN": 4, "US-IA": 3, "US-MO": 4, "US-AR": 3,
    "US-LA": 3, "US-MS": 2, "US-AL": 3, "US-GA": 4, "US-FL": 3, "US-SC": 2, "US-NC": 4,
    "US-TN": 4, "US-KY": 3, "US-VA": 4, "US-WV": 2, "US-MD": 2, "US-PA": 5, "US-NJ": 2,
    "US-NY": 5, "US-MA": 2, "US-ME": 2, "US-OH": 5, "US-MI": 5, "US-IN": 3, "US-IL": 5,
    "US-WI": 3,
    # Canada
    "CA-BC": 5, "CA-AB": 4, "CA-SK": 3, "CA-MB": 3, "CA-ON": 7, "CA-QC": 6, "CA-NL": 2,
    # Mexico
    "MX-CHH": 2, "MX-SON": 2, "MX-COA": 2,
}
# Small divisions folded into a neighbour.
MERGE = {"US-DC": "US-MD", "MX-TLA": "MX-PUE", "MX-MOR": "MX-MEX", "MX-COL": "MX-JAL"}
EXCLUDE = {"US-AK", "US-HI", "US-PR", "US-VI", "US-GU","CA-YT", "CA-NT", "CA-NU", "MX-X01~"}
# Cities that must be province seeds (faction capitals).
FORCED = {
    "Pittsburgh", "Detroit", "Seattle", "San Jose", "Houston", "Denver", "Mexico City",
    "Ottawa", "Montreal", "Omaha", "New Orleans", "Jacksonville", "Chicago", "Toledo",
    "Cleveland", "Columbus",
}


def included(iso):
    return iso[:2] in ("US", "CA", "MX") and iso not in EXCLUDE


def unit_of(iso):
    return MERGE.get(iso, iso)


# ---------------------------------------------------------------- load data
print("loading geojson ...")
a1 = json.load(open(RAW / "ne_10m_admin_1_states_provinces_lakes.geojson", encoding="utf-8"))
places = json.load(open(RAW / "ne_10m_populated_places_simple.geojson", encoding="utf-8"))
rivers = json.load(open(RAW / "ne_10m_rivers_lake_centerlines.geojson", encoding="utf-8"))


def polygons(geom):
    if geom is None:
        return []
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def in_region(ring):
    lons = [p[0] for p in ring]
    lats = [p[1] for p in ring]
    return max(lons) < -40 and min(lons) > -175 and max(lats) > 5 and min(lats) < 80


# ---------------------------------------------------------------- frame
xs, ys = [], []
for f in a1["features"]:
    iso = f["properties"]["iso_3166_2"]
    if not included(iso):
        continue
    for poly in polygons(f["geometry"]):
        ring = np.array(poly[0])
        ring = ring[ring[:, 1] <= MAX_LAT]
        if len(ring):
            x, y = project(ring[:, 0], ring[:, 1])
            xs.append(x)
            ys.append(y)
xs, ys = np.concatenate(xs), np.concatenate(ys)
pad = 0.015 * (xs.max() - xs.min())
X0, X1 = xs.min() - pad, xs.max() + pad
Y0, Y1 = ys.min() - pad, ys.max() + pad
SCALE = (X1 - X0) / WIDTH                       # metres per pixel
HEIGHT = int(math.ceil((Y1 - Y0) / SCALE))
print(f"map {WIDTH}x{HEIGHT}, {SCALE / 1000:.2f} km/px")


def to_px(lon, lat):
    x, y = project(lon, lat)
    return (x - X0) / SCALE, (Y1 - y) / SCALE


# lon/lat of every pixel centre
gx = X0 + (np.arange(WIDTH, dtype=np.float64) + 0.5) * SCALE
gy = Y1 - (np.arange(HEIGHT, dtype=np.float64) + 0.5) * SCALE
GX, GY = np.meshgrid(gx, gy)
LON, LAT = unproject(GX, GY)
LON = LON.astype(np.float32)
LAT = LAT.astype(np.float32)
del GX, GY

# ---------------------------------------------------------------- rasterise
print("rasterising divisions ...")


def raster_feature(geom):
    img = Image.new("L", (WIDTH, HEIGHT), 0)
    d = ImageDraw.Draw(img)
    for poly in polygons(geom):
        if not in_region(poly[0]):
            continue
        for k, ring in enumerate(poly):
            r = np.array(ring)
            px, py = to_px(r[:, 0], r[:, 1])
            pts = list(zip(px.tolist(), py.tolist()))
            if len(pts) >= 3:
                d.polygon(pts, fill=0 if k else 255)
    return np.asarray(img) > 0


unit_ids = {}          # unit key -> small int (1-based)
unit_map = np.zeros((HEIGHT, WIDTH), np.int16)   # 0 none, -1 off-map land, >0 unit
unit_meta = {}
for f in a1["features"]:
    p = f["properties"]
    iso = p["iso_3166_2"]
    geom = f["geometry"]
    if not any(in_region(poly[0]) for poly in polygons(geom)):
        continue
    m = raster_feature(geom)
    if not m.any():
        continue
    if included(iso):
        u = unit_of(iso)
        if u not in unit_ids:
            unit_ids[u] = len(unit_ids) + 1
            unit_meta[u] = {"iso": u, "country": u[:2], "names": []}
        unit_meta[u]["names"].append({"en": p.get("name_en") or p["name"], "zh": p.get("name_zh")})
        unit_map[m] = unit_ids[u]
    else:
        unit_map[m & (unit_map == 0)] = -1

# crop the far north of included Canadian/US divisions to off-map
unit_map[(unit_map > 0) & (LAT > MAX_LAT)] = -1

# ---------------------------------------------------------------- sea-level rise
rng = np.random.default_rng(SEED)


def smooth_noise(cell):
    low = rng.standard_normal((HEIGHT // cell + 4, WIDTH // cell + 4))
    up = ndimage.zoom(low, cell, order=3)[:HEIGHT, :WIDTH]
    return (up / (up.std() + 1e-9)).astype(np.float32)


coast_noise = smooth_noise(24) * 0.12 + smooth_noise(8) * 0.05
pre_flood_land = unit_map > 0
fl = unit_map == unit_ids["US-FL"]
unit_map[fl & (LAT < 26.9 + coast_noise)] = 0                      # south Florida lost
la = unit_map == unit_ids["US-LA"]
unit_map[la & (LAT < 29.75 + coast_noise) & (LON > -92.3)] = 0     # Mississippi delta lost
# drop specks of land left behind
land = unit_map != 0
lab, nlab = ndimage.label(land)
sizes = ndimage.sum(land, lab, index=np.arange(1, nlab + 1))
tiny = np.isin(lab, np.nonzero(sizes < 6)[0] + 1)
unit_map[tiny] = 0
drowned = pre_flood_land & (unit_map == 0)

# ---------------------------------------------------------------- seeds
print("choosing seeds ...")
cand = []
for f in places["features"]:
    p = f["properties"]
    if p["adm0_a3"] not in ("USA", "CAN", "MEX"):
        continue
    px, py = to_px(p["longitude"], p["latitude"])
    ix, iy = int(px), int(py)
    if not (0 <= ix < WIDTH and 0 <= iy < HEIGHT):
        continue
    u = unit_map[iy, ix]
    if u <= 0:
        # snap to nearby land (coastal cities)
        y0, y1, x0, x1 = max(iy - 3, 0), min(iy + 4, HEIGHT), max(ix - 3, 0), min(ix + 4, WIDTH)
        win = unit_map[y0:y1, x0:x1]
        ok = np.argwhere(win > 0)
        if not len(ok):
            continue
        iy, ix = y0 + ok[0][0], x0 + ok[0][1]
        u = unit_map[iy, ix]
    cand.append({"name": p["nameascii"] or p["name"], "pop": p["pop_max"] or 0,
                 "lat": p["latitude"], "lon": p["longitude"], "x": ix, "y": iy, "unit": int(u)})

inv_units = {v: k for k, v in unit_ids.items()}
seeds = []       # dicts with unit, x, y, name, pop
for u_key, u in unit_ids.items():
    count = COUNTS.get(u_key, 1)
    mask_px = np.count_nonzero(unit_map == u)
    if mask_px == 0:
        continue
    spacing = 0.55 * math.sqrt(mask_px / count)
    cs = sorted([c for c in cand if c["unit"] == u], key=lambda c: (c["name"] not in FORCED, -c["pop"]))
    chosen = []
    for c in cs:
        if len(chosen) >= count:
            break
        if c["name"] in FORCED or all(math.hypot(c["x"] - s["x"], c["y"] - s["y"]) >= spacing for s in chosen):
            chosen.append(c)
    if len(chosen) < count:
        # farthest-point fill on the unit mask
        pts = np.argwhere(unit_map == u)[:: max(1, mask_px // 4000)]
        while len(chosen) < count:
            if chosen:
                d = np.min([np.hypot(pts[:, 1] - s["x"], pts[:, 0] - s["y"]) for s in chosen], axis=0)
                yy, xx = pts[int(np.argmax(d))]
            else:
                yy, xx = pts[len(pts) // 2]
            near = min((c for c in cand if c["unit"] == u and c not in chosen),
                       key=lambda c: math.hypot(c["x"] - xx, c["y"] - yy), default=None)
            name = near["name"] if near and math.hypot(near["x"] - xx, near["y"] - yy) < spacing * 0.6 else None
            chosen.append({"name": name, "pop": 0, "x": int(xx), "y": int(yy), "unit": u,
                           "lat": float(LAT[yy, xx]), "lon": float(LON[yy, xx]), "filled": True})
    for c in chosen:
        seeds.append(dict(c, unit_key=u_key))
print(f"{len(seeds)} seeds")

# ---------------------------------------------------------------- assign pixels
print("assigning pixels ...")
warp_x = smooth_noise(90) * 12 + smooth_noise(30) * 6
warp_y = smooth_noise(90) * 12 + smooth_noise(30) * 6
prov = np.zeros((HEIGHT, WIDTH), np.int32)
prov[unit_map == -1] = 1
for i, s in enumerate(seeds):
    s["id"] = i + 2
for u_key, u in unit_ids.items():
    ss = [s for s in seeds if s["unit"] == u]
    yy, xx = np.nonzero(unit_map == u)
    if not len(ss):
        continue
    if len(ss) == 1:
        prov[yy, xx] = ss[0]["id"]
        continue
    sp = np.array([[s["x"] + warp_x[s["y"], s["x"]], s["y"] + warp_y[s["y"], s["x"]]] for s in ss])
    tree = cKDTree(sp)
    _, idx = tree.query(np.stack([xx + warp_x[yy, xx], yy + warp_y[yy, xx]], axis=1))
    prov[yy, xx] = np.array([s["id"] for s in ss])[idx]

# contiguity: reassign stray pieces to the same-unit neighbour they touch most
print("cleaning up fragments ...")
seed_by_id = {s["id"]: s for s in seeds}
objs = ndimage.find_objects(prov)
for pid in range(2, len(seeds) + 2):
    sl = objs[pid - 1]
    if sl is None:
        continue
    sl = tuple(slice(max(a.start - 1, 0), a.stop + 1) for a in sl)
    sub = prov[sl]
    lab, n = ndimage.label(sub == pid)
    if n <= 1:
        continue
    sizes = ndimage.sum(np.ones_like(lab), lab, index=np.arange(1, n + 1))
    keep = int(np.argmax(sizes)) + 1
    unit = seed_by_id[pid]["unit"]
    for k in range(1, n + 1):
        if k == keep:
            continue
        comp = lab == k
        ring = ndimage.binary_dilation(comp) & ~comp
        nb = sub[ring]
        same = [v for v in nb if v >= 2 and v != pid and seed_by_id[v]["unit"] == unit]
        if same:
            vals, cnt = np.unique(same, return_counts=True)
            sub[comp] = vals[np.argmax(cnt)]

# ---------------------------------------------------------------- rivers
print("rivers ...")
riv_img = Image.new("L", (WIDTH, HEIGHT), 0)
dry_img = Image.new("L", (WIDTH, HEIGHT), 0)
DRY_RIVERS = {"Colorado", "Gila", "Rio Grande"}   # lost in the Colorado water war
for f in rivers["features"]:
    p = f["properties"]
    if (p.get("scalerank") or 99) > 6 or p.get("featurecla") != "River":
        continue
    rd = ImageDraw.Draw(dry_img if p.get("name") in DRY_RIVERS else riv_img)
    g = f["geometry"]
    lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
    for line in lines:
        a = np.array(line)
        if a[:, 0].max() > -40 or a[:, 0].min() < -175:
            continue
        px, py = to_px(a[:, 0], a[:, 1])
        rd.line(list(zip(px.tolist(), py.tolist())), fill=255, width=2 if p["scalerank"] <= 3 else 1)
river = (np.asarray(riv_img) > 0) & (prov >= 2)
dry_river = (np.asarray(dry_img) > 0) & (prov >= 2) & ~river

# ---------------------------------------------------------------- relief
print("reprojecting relief ...")
ne2 = Image.open(RAW / "ne2" / "NE2_50M_SR" / "NE2_50M_SR.tif").convert("RGB")
ne2a = np.asarray(ne2).astype(np.float32)
hh, ww = ne2a.shape[:2]
cx = (LON + 180.0) / 360.0 * ww - 0.5
cy = (90.0 - LAT) / 180.0 * hh - 0.5
relief = np.stack([ndimage.map_coordinates(ne2a[:, :, c], [cy, cx], order=1, mode="nearest") for c in range(3)], axis=2)
del ne2a, ne2
Image.fromarray(np.clip(relief, 0, 255).astype(np.uint8)).save(OUT / "relief.jpg", quality=86)

# ---------------------------------------------------------------- culture layer
# R: urban density (where city lights can grow), G: highways, B: land drowned by sea-level rise
print("culture layer ...")
roads = json.load(open(RAW / "ne_10m_roads.geojson", encoding="utf-8"))
road_img = Image.new("L", (WIDTH, HEIGHT), 0)
rdw = ImageDraw.Draw(road_img)
for f in roads["features"]:
    p = f["properties"]
    if p.get("sov_a3") not in ("USA", "CAN", "MEX") or p.get("type") == "Ferry Route":
        continue
    major = p.get("type") in ("Major Highway", "Beltway")
    g = f["geometry"]
    if g is None:
        continue
    lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
    for line in lines:
        a = np.array(line)
        if len(a) < 2:
            continue
        px, py = to_px(a[:, 0], a[:, 1])
        rdw.line(list(zip(px.tolist(), py.tolist())), fill=255 if major else 130, width=1)
road = np.asarray(road_img)

core = np.zeros((HEIGHT, WIDTH), np.float32)
for f in places["features"]:
    p = f["properties"]
    if p["adm0_a3"] not in ("USA", "CAN", "MEX"):
        continue
    px, py = to_px(p["longitude"], p["latitude"])
    ix, iy = int(px), int(py)
    if 0 <= ix < WIDTH and 0 <= iy < HEIGHT:
        core[iy, ix] += math.sqrt(max(p["pop_max"] or 0, 5000))
urban = ndimage.gaussian_filter(core, 2.5) * 6 + ndimage.gaussian_filter(core, 9) * 14 + ndimage.gaussian_filter(core, 28) * 30
urban += (road > 0) * 0.35 * urban.mean()     # settlements string along highways
urban = 1 - np.exp(-urban / (np.percentile(urban[pre_flood_land], 97) + 1e-6))
urban[~pre_flood_land] = 0
culture = np.zeros((HEIGHT, WIDTH, 3), np.uint8)
culture[:, :, 0] = np.clip(urban * 255, 0, 255).astype(np.uint8)
culture[:, :, 1] = np.where(pre_flood_land, road, 0)
culture[:, :, 2] = np.where(drowned, 255, 0)
Image.fromarray(culture).save(OUT / "culture.png", optimize=True)

# ---------------------------------------------------------------- stats
print("province stats ...")
ids = np.arange(2, len(seeds) + 2)
landp = prov >= 2
area = ndimage.sum(landp, prov, index=ids)
lum = relief.mean(axis=2)
m1 = ndimage.uniform_filter(lum, 7)
m2 = ndimage.uniform_filter(lum * lum, 7)
rough = np.sqrt(np.maximum(m2 - m1 * m1, 0))
R, G, B = relief[:, :, 0], relief[:, :, 1], relief[:, :, 2]
st_rough = ndimage.mean(rough, prov, index=ids)
st_green = ndimage.mean(G - R, prov, index=ids)
st_warm = ndimage.mean(R - B, prov, index=ids)
st_lum = ndimage.mean(lum, prov, index=ids)

# borders, adjacency, coast
print("adjacency ...")
water = prov == 0
wlab, wn = ndimage.label(water)
edge_labels = np.unique(np.concatenate([wlab[0], wlab[-1], wlab[:, 0], wlab[:, -1]]))
ocean = np.isin(wlab, edge_labels[edge_labels > 0])
adj = {}


def add_pairs(a, b, riv):
    m = (a != b) & (a >= 2) & (b >= 2)
    pa, pb, rv = a[m], b[m], riv[m]
    lo, hi = np.minimum(pa, pb), np.maximum(pa, pb)
    key = lo.astype(np.int64) * 100000 + hi
    uk, inv = np.unique(key, return_inverse=True)
    cnt = np.bincount(inv)
    rcnt = np.bincount(inv, weights=rv.astype(np.float64))
    for k, c, r in zip(uk, cnt, rcnt):
        e = adj.setdefault(int(k), [0, 0])
        e[0] += int(c)
        e[1] += int(r)


add_pairs(prov[:, :-1], prov[:, 1:], river[:, :-1] | river[:, 1:])
add_pairs(prov[:-1, :], prov[1:, :], river[:-1, :] | river[1:, :])
neighbors = {int(i): [] for i in ids}
for k, (c, r) in adj.items():
    a, b = k // 100000, k % 100000
    if c < 2:
        continue
    rv = r / c > 0.25
    neighbors[a].append([b, c, rv])
    neighbors[b].append([a, c, rv])

near_water = ndimage.binary_dilation(water) & landp
near_ocean = ndimage.binary_dilation(ocean) & landp
coast_px = ndimage.sum(near_water, prov, index=ids)
ocean_px = ndimage.sum(near_ocean, prov, index=ids)

boundary = np.zeros_like(landp)
boundary[:, :-1] |= prov[:, :-1] != prov[:, 1:]
boundary[:, 1:] |= prov[:, :-1] != prov[:, 1:]
boundary[:-1, :] |= prov[:-1, :] != prov[1:, :]
boundary[1:, :] |= prov[:-1, :] != prov[1:, :]
dt = ndimage.distance_transform_edt(landp & ~boundary)
label_pos = ndimage.maximum_position(dt, prov, index=ids)
label_r = ndimage.maximum(dt, prov, index=ids)
objs = ndimage.find_objects(prov)

# population from Natural Earth places inside each province
pop = {int(i): 0 for i in ids}
top_place = {}
for c in cand:
    pid = int(prov[c["y"], c["x"]])
    if pid >= 2:
        pop[pid] += c["pop"]
        if pid not in top_place or c["pop"] > top_place[pid]["pop"]:
            top_place[pid] = c

# ---------------------------------------------------------------- terrain
def classify(i, s):
    if s.get("terrain"):
        return s["terrain"]
    if top_place.get(i, {}).get("pop", 0) >= 2_500_000:
        return "urban"
    r = st_rough[i - 2]
    if r > T["mountain"]:
        return "mountain"
    if st_warm[i - 2] > T["desert_warm"] and st_green[i - 2] < T["desert_green"] and r > T["desert_rough"]:
        return "desert"
    if r > T["hills"]:
        return "hills"
    if st_green[i - 2] > T["forest_green"] and st_lum[i - 2] < T["forest_lum"]:
        return "forest"
    return "plains"


T = json.load(open(Path(__file__).with_name("terrain_thresholds.json"), encoding="utf-8"))

# optional hand-written overrides and Chinese names
names_zh = {}
p_names = DATA / "province_names_zh.json"
if p_names.exists():
    names_zh = json.load(open(p_names, encoding="utf-8"))
overrides = {}
p_over = DATA / "province_overrides.json"
if p_over.exists():
    overrides = json.load(open(p_over, encoding="utf-8"))

# keys: unit + rank within unit
rank = {}
for s in seeds:
    n = rank.get(s["unit_key"], 0) + 1
    rank[s["unit_key"]] = n
    s["key"] = f"{s['unit_key']}-{n:02d}"

out = []
for s in seeds:
    i = s["id"]
    ov = overrides.get(s["key"], {})
    s2 = dict(s, **ov)
    sl = objs[i - 1]
    name_en = s.get("name") or f"{unit_meta[s['unit_key']]['names'][0]['en']} {s['key'][-2:]}"
    out.append({
        "id": i,
        "key": s["key"],
        "admin1": s["unit_key"],
        "country": s["unit_key"][:2],
        "admin1_en": unit_meta[s["unit_key"]]["names"][0]["en"],
        "admin1_zh": unit_meta[s["unit_key"]]["names"][0]["zh"],
        "name_en": ov.get("name_en", name_en),
        "name_zh": names_zh.get(s["key"]),
        "seed": [float(s["lon"]), float(s["lat"])],
        "seed_px": [int(s["x"]), int(s["y"])],
        "label": [int(label_pos[i - 2][1]), int(label_pos[i - 2][0])],
        "label_r": round(float(label_r[i - 2]), 1),
        "bbox": [sl[1].start, sl[0].start, sl[1].stop, sl[0].stop] if sl else [0, 0, 0, 0],
        "px": int(area[i - 2]),
        "area_km2": int(area[i - 2] * (SCALE / 1000) ** 2),
        "pop_places": int(pop[i]),
        "coastal": bool(coast_px[i - 2] > 0),
        "ocean": bool(ocean_px[i - 2] > 0),
        "terrain": classify(i, s2),
        "stats": {"rough": round(float(st_rough[i - 2]), 2), "green": round(float(st_green[i - 2]), 2),
                  "warm": round(float(st_warm[i - 2]), 2), "lum": round(float(st_lum[i - 2]), 2)},
        "neighbors": sorted(neighbors[i], key=lambda e: -e[1]),
    })

meta = {
    "version": 1,
    "width": WIDTH,
    "height": HEIGHT,
    "km_per_px": round(SCALE / 1000, 4),
    "projection": {"type": "albers", "lon0": LON0, "lat0": LAT0, "phi1": PHI1, "phi2": PHI2,
                   "x0": X0, "y1": Y1, "scale": SCALE},
    "ids": {"water": 0, "offmap": 1},
    "provinces": out,
}
json.dump(meta, open(OUT / "provinces.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

idimg = np.zeros((HEIGHT, WIDTH, 3), np.uint8)
idimg[:, :, 0] = prov & 255
idimg[:, :, 1] = (prov >> 8) & 255
idimg[:, :, 2] = np.where(river, 255, np.where(dry_river, 128, 0))
Image.fromarray(idimg).save(OUT / "provinces.png", optimize=True)

# ---------------------------------------------------------------- debug previews
rng2 = np.random.default_rng(7)
pal = rng2.integers(60, 230, size=(len(seeds) + 2, 3), dtype=np.uint8)
pal[0] = (18, 24, 38)
pal[1] = (55, 55, 60)
dbg = pal[prov]
dbg[boundary & landp] = (10, 10, 10)
Image.fromarray(dbg).resize((WIDTH // 2, HEIGHT // 2), Image.NEAREST).save(DEBUG / "provinces_debug.png")
tcol = {"plains": (150, 170, 90), "hills": (170, 140, 80), "mountain": (120, 100, 90), "forest": (40, 110, 60),
        "desert": (220, 190, 120), "urban": (230, 60, 200), "flood": (60, 140, 170)}
tp = np.zeros((len(seeds) + 2, 3), np.uint8)
tp[0] = (18, 24, 38)
tp[1] = (55, 55, 60)
for o in out:
    tp[o["id"]] = tcol[o["terrain"]]
td = tp[prov]
td[boundary & landp] = (10, 10, 10)
Image.fromarray(td).resize((WIDTH // 2, HEIGHT // 2), Image.NEAREST).save(DEBUG / "terrain_debug.png")

from collections import Counter
print("terrain:", Counter(o["terrain"] for o in out))
print("countries:", Counter(o["country"] for o in out))
q = lambda a: [round(float(v), 1) for v in np.percentile(a, [10, 25, 50, 75, 90])]
print("rough pct", q(st_rough), "green pct", q(st_green), "warm pct", q(st_warm), "lum pct", q(st_lum))
print("unnamed:", sum(1 for o in out if not o["name_en"]))
print("done")
