#!/usr/bin/env python3
"""
Build the datasets used by the Oman 3D telecom map (pure Python, no dependencies).

    python -I scripts/build_data.py fetch --raw <raw_dir>
    python -I scripts/build_data.py build --raw <raw_dir> --out data --tiles <tile_cache_dir>

Real sources
  * UN Geoportal - "Oman Cell Towers (OpenCelliD) 2023" (MapServer layer 1)
    https://geoportal.un.org/arcgis/apps/mapviewer/index.html?layers=3facd927f58840fc8f14b9140c6f72bc
    OpenCelliD data is CC BY-SA 4.0.
  * geoBoundaries gbOpen OMN ADM0 / ADM2 (ODbL 1.0)
  * TeleGeography Submarine Cable Map API v3 (CC BY-NC-SA 3.0)
  * GeoNames OM dump (CC BY 4.0)
  * AWS Open Data Terrain Tiles, Terrarium encoding (elevation sampling)

Simulated (clearly flagged in the output and in the UI)
  * structure type, height, sector azimuths, backhaul, 5G NR upgrade year
  * yearly EMF measurements 2015-2025
"""
import argparse
import collections
import concurrent.futures
import csv
import datetime
import glob
import hashlib
import io
import json
import math
import os
import random
import struct
import sys
import time
import urllib.request
import zipfile
import zlib

UA = "oman3d-map-build/1.0"
UN_LAYER = ("https://pro-ags4.dfs.un.org/arcgis/rest/services/"
            "CellTowers_OMN_OpenCelliD_2023/MapServer/1/query")
YEARS = list(range(2015, 2026))
OPS = ["2", "3", "6"]                       # MNC order used in count arrays
OP_NAMES = {"2": "Omantel", "3": "Ooredoo", "6": "Vodafone Oman"}
RADIOS = ["GSM", "UMTS", "LTE"]

# --- governorates (current 11-governorate structure) ---------------------------------
GOVS = [
    ("MCT", "Muscat"), ("DHF", "Dhofar"), ("MSN", "Musandam"), ("BRM", "Al Buraimi"),
    ("DKH", "Ad Dakhiliyah"), ("NBT", "North Al Batinah"), ("SBT", "South Al Batinah"),
    ("NSH", "North Ash Sharqiyah"), ("SSH", "South Ash Sharqiyah"), ("DHR", "Ad Dhahirah"),
    ("WST", "Al Wusta"),
]
WILAYAT_GOV = {
    "MUSCAT": "MCT", "MUTRAH": "MCT", "BAWSHAR": "MCT", "AS SEEB": "MCT", "AL AMRAT": "MCT",
    "QURAYYAT": "MCT",
    "SALALAH": "DHF", "TAQAH": "DHF", "MIRBAT": "DHF", "RAKHYUT": "DHF", "THUMRAYT": "DHF",
    "DALKUT": "DHF", "AL MAZYUNAH": "DHF", "MUQSHIN": "DHF", "SADAH": "DHF",
    "SHALIM WA JUZOR AL HALLANIYAT": "DHF",
    "KHASAB": "MSN", "DABA": "MSN", "BUKHA": "MSN", "MADHA": "MSN",
    "AL BURAYMI": "BRM", "MAHADAH": "BRM", "AS SUNAYNAH": "BRM",
    "NIZWA": "DKH", "BAHLA": "DKH", "MANAH": "DKH", "AL HAMRA": "DKH", "ADAM": "DKH",
    "IZKI": "DKH", "SAMAIL": "DKH", "BIDBID": "DKH",
    "SOHAR": "NBT", "SHINAS": "NBT", "LIWA": "NBT", "SAHAM": "NBT", "AL KHABURAH": "NBT",
    "AS SUWAYQ": "NBT",
    "AR RUSTAQ": "SBT", "AL AWABI": "SBT", "NAKHAL": "SBT", "WADI AL MAAWIL": "SBT",
    "BARKA": "SBT", "AL MUSANAAH": "SBT",
    "IBRA": "NSH", "AL MUDAYBI": "NSH", "BIDIYAH": "NSH", "AL QABIL": "NSH",
    "WADI BANI KHALID": "NSH", "DAMA WA AT TAIYIN": "NSH",
    "SUR": "SSH", "AL KAMIL WA AL WAFI": "SSH", "JAALAN BANI BU HASAN": "SSH",
    "JAALAN BANI BU ALI": "SSH", "MASIRAH": "SSH",
    "IBRI": "DHR", "YANQUL": "DHR", "DANK": "DHR",
    "HAYMA": "WST", "MAHAWT": "WST", "AD DUQM": "WST", "AL JAZIR": "WST",
}
WILAYAT_DISPLAY = {
    "SHALIM WA JUZOR AL HALLANIYAT": "Shalim & Hallaniyat Islands",
    "DAMA WA AT TAIYIN": "Dima wa At Taiyin",
    "AL KAMIL WA AL WAFI": "Al Kamil wal Wafi",
    "AL BURAYMI": "Al Buraimi",
    "AS SEEB": "Seeb",
    "THUMRAYT": "Thumrait",
}

# --- simulation vocab -----------------------------------------------------------------
CLASSES = ["Dense urban", "Urban", "Suburban", "Rural", "Remote"]
STRUCTS = ["Lattice tower", "Monopole", "Rooftop", "Camouflaged palm", "Guyed mast"]
STRUCT_MIX = {  # per density class: weights over STRUCTS
    0: [10, 25, 55, 10, 0], 1: [20, 35, 30, 15, 0], 2: [35, 35, 15, 15, 0],
    3: [60, 20, 0, 5, 15], 4: [45, 10, 0, 0, 45],
}
STRUCT_HEIGHT = {0: (30, 60), 1: (20, 35), 2: (22, 42), 3: (15, 25), 4: (45, 90)}
BACKHAUL = ["Fiber", "Microwave", "Satellite (VSAT)"]
FIBER_P = {0: 0.85, 1: 0.75, 2: 0.55, 3: 0.25, 4: 0.08}
NR_P = {0: 0.62, 1: 0.45, 2: 0.22, 3: 0.06, 4: 0.02}

# ICNIRP (2020) general-public reference levels, E-field (V/m), whole-body average
LIMITS = {"GSM": 41.25, "UMTS": 61.0, "LTE": 58.34, "NR": 61.0}   # 900 / 2100 / 1800 / 3500 MHz
BASE_E = {"GSM": 0.70, "UMTS": 0.58, "LTE": 0.92, "NR": 1.12}     # V/m at a typical public spot
STRUCT_F = [0.8, 1.0, 1.75, 1.0, 0.6]
CLASS_F = [1.3, 1.15, 1.0, 0.75, 0.55]


def log(*a):
    print(*a, flush=True)


# =====================================================================================
# fetch
# =====================================================================================
def http_get(url, dest, timeout=150, tries=5):
    for t in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
            with open(dest, "wb") as f:
                f.write(data)
            return data
        except Exception as e:  # noqa: BLE001
            log(f"  retry {t + 1} {url[:90]}: {e}")
            time.sleep(2 + 2 * t)
    raise RuntimeError(f"failed: {url}")


def cmd_fetch(args):
    raw = args.raw
    for sub in ("towers", "bounds", "cables/cable_details", "places"):
        os.makedirs(os.path.join(raw, sub), exist_ok=True)

    fields = "Radio,MCC,Net,Area,Cell,Unit,Range,Sample,Created,Updated,AverageSignalStrength"
    count = json.loads(urllib.request.urlopen(
        f"{UN_LAYER}?where=1%3D1&returnCountOnly=true&f=json", timeout=150).read())["count"]
    log("UN layer records:", count)

    def page(a):
        b = a + 1999
        dest = os.path.join(raw, "towers", f"page_{a:05d}.geojson")
        if os.path.exists(dest) and os.path.getsize(dest) > 100:
            return
        http_get(f"{UN_LAYER}?where=OBJECTID%3E%3D{a}+AND+OBJECTID%3C%3D{b}"
                 f"&outFields={fields}&outSR=4326&f=geojson", dest)
    with concurrent.futures.ThreadPoolExecutor(4) as ex:
        list(ex.map(page, range(1, count + 1, 2000)))

    gb = "https://github.com/wmgeolab/geoBoundaries/raw/9469f09/releaseData/gbOpen/OMN"
    for lvl in ("ADM0", "ADM2"):
        http_get(f"{gb}/{lvl}/geoBoundaries-OMN-{lvl}_simplified.geojson",
                 os.path.join(raw, "bounds", f"OMN_{lvl}.geojson"))

    api = "https://www.submarinecablemap.com/api/v3"
    http_get(f"{api}/cable/cable-geo.json", os.path.join(raw, "cables", "cable-geo.json"))
    lp = json.loads(http_get(f"{api}/landing-point/landing-point-geo.json",
                             os.path.join(raw, "cables", "landing-point-geo.json")))
    om_ids = [f["properties"]["id"] for f in lp["features"]
              if f["properties"]["name"].endswith(", Oman")]
    cable_ids = set()
    for lid in om_ids:
        d = json.loads(http_get(f"{api}/landing-point/{lid}.json",
                                os.path.join(raw, "cables", f"lp_{lid}.json")))
        cable_ids.update(c["id"] for c in d.get("cables", []))
    for cid in sorted(cable_ids):
        http_get(f"{api}/cable/{cid}.json", os.path.join(raw, "cables", "cable_details", f"{cid}.json"))

    http_get("https://download.geonames.org/export/dump/OM.zip", os.path.join(raw, "places", "OM.zip"))
    log("fetch complete")


# =====================================================================================
# geometry helpers
# =====================================================================================
def proj(lon, lat):
    return lon * 111320.0 * math.cos(math.radians(lat)), lat * 110574.0


def dist_m(lon1, lat1, lon2, lat2):
    x1, y1 = proj(lon1, lat1)
    x2, y2 = proj(lon2, lat2)
    return math.hypot(x1 - x2, y1 - y2)


def rings_of(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    return geom["coordinates"]  # MultiPolygon: list of polygons (list of rings)


def point_in_ring(x, y, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-300) + xi:
            inside = not inside
        j = i
    return inside


def point_in_polys(x, y, polys):
    for poly in polys:
        if point_in_ring(x, y, poly[0]) and not any(point_in_ring(x, y, h) for h in poly[1:]):
            return True
    return False


def ring_area_centroid(ring):
    a = cx = cy = 0.0
    for i in range(len(ring) - 1):
        x0, y0 = ring[i][0], ring[i][1]
        x1, y1 = ring[i + 1][0], ring[i + 1][1]
        c = x0 * y1 - x1 * y0
        a += c
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    a *= 0.5
    if abs(a) < 1e-12:
        return 0.0, ring[0][0], ring[0][1]
    return abs(a), cx / (6 * a), cy / (6 * a)


# =====================================================================================
# PNG (Terrarium) decoding - pure python
# =====================================================================================
def decode_png(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a png")
    pos, idat, plte = 8, bytearray(), None
    w = h = bd = ct = None
    while pos < len(data):
        ln = struct.unpack(">I", data[pos:pos + 4])[0]
        typ = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if typ == b"IHDR":
            w, h, bd, ct, _cm, _fm, im = struct.unpack(">IIBBBBB", chunk)
            if im != 0:
                raise ValueError("interlaced png")
        elif typ == b"PLTE":
            plte = chunk
        elif typ == b"IDAT":
            idat += chunk
        elif typ == b"IEND":
            break
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ct]
    bits = bd * channels
    stride = (w * bits + 7) // 8
    bpp = max(1, bits // 8)
    raw = zlib.decompress(bytes(idat))
    rows, prev, i = [], bytearray(stride), 0
    for _ in range(h):
        ft = raw[i]
        i += 1
        line = bytearray(raw[i:i + stride])
        i += stride
        if ft == 1:
            for x in range(bpp, stride):
                line[x] = (line[x] + line[x - bpp]) & 255
        elif ft == 2:
            for x in range(stride):
                line[x] = (line[x] + prev[x]) & 255
        elif ft == 3:
            for x in range(stride):
                left = line[x - bpp] if x >= bpp else 0
                line[x] = (line[x] + ((left + prev[x]) >> 1)) & 255
        elif ft == 4:
            for x in range(stride):
                a = line[x - bpp] if x >= bpp else 0
                b = prev[x]
                c = prev[x - bpp] if x >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[x] = (line[x] + pr) & 255
        rows.append(line)
        prev = line

    def rgb(px, py):
        line = rows[py]
        if ct in (2, 6):
            o = px * channels
            return line[o], line[o + 1], line[o + 2]
        if ct == 3:
            if bd == 8:
                idx = line[px]
            else:
                per = 8 // bd
                byte = line[px // per]
                shift = 8 - bd * (px % per + 1)
                idx = (byte >> shift) & ((1 << bd) - 1)
            return plte[idx * 3], plte[idx * 3 + 1], plte[idx * 3 + 2]
        v = line[px * channels]
        return v, v, v
    return w, h, rgb


class Elevation:
    URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

    def __init__(self, cache, z=10):
        self.cache, self.z, self.tiles = cache, z, {}
        os.makedirs(cache, exist_ok=True)

    def tile_xy(self, lon, lat):
        n = 2 ** self.z
        x = (lon + 180.0) / 360.0 * n
        lr = math.radians(lat)
        y = (1 - math.log(math.tan(lr) + 1 / math.cos(lr)) / math.pi) / 2 * n
        return x, y

    def prefetch(self, pts):
        need = set()
        for lon, lat in pts:
            x, y = self.tile_xy(lon, lat)
            need.add((int(x), int(y)))

        def get(t):
            dest = os.path.join(self.cache, f"{self.z}_{t[0]}_{t[1]}.png")
            if not (os.path.exists(dest) and os.path.getsize(dest) > 0):
                http_get(self.URL.format(z=self.z, x=t[0], y=t[1]), dest, timeout=60)
            return t, dest
        log(f"  terrain tiles needed: {len(need)}")
        with concurrent.futures.ThreadPoolExecutor(8) as ex:
            for t, dest in ex.map(get, sorted(need)):
                try:
                    self.tiles[t] = decode_png(open(dest, "rb").read())
                except Exception as e:  # noqa: BLE001
                    log("  tile decode failed", t, e)

    def sample(self, lon, lat):
        x, y = self.tile_xy(lon, lat)
        t = self.tiles.get((int(x), int(y)))
        if not t:
            return 0
        w, h, rgb = t
        px = min(w - 1, int((x - int(x)) * w))
        py = min(h - 1, int((y - int(y)) * h))
        r, g, b = rgb(px, py)
        return (r * 256 + g + b / 256.0) - 32768.0


# =====================================================================================
# build
# =====================================================================================
def year_of(ms):
    if not ms:
        return 0
    return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).year


def load_cells(raw):
    seen, cells, foreign = set(), [], 0
    for fn in sorted(glob.glob(os.path.join(raw, "towers", "page_*.geojson"))):
        for f in json.load(open(fn, encoding="utf-8"))["features"]:
            p = f["properties"]
            if p.get("MCC") != "422":
                foreign += 1
                continue
            key = (p["Radio"], p["Net"], p["Area"], p["Cell"], p["Unit"])
            if key in seen:
                continue
            seen.add(key)
            lon, lat = f["geometry"]["coordinates"]
            cells.append({
                "radio": p["Radio"], "net": str(p["Net"]), "area": int(p["Area"] or 0),
                "cell": int(p["Cell"] or 0), "unit": int(p["Unit"] or 0),
                "lon": lon, "lat": lat, "range": int(p["Range"] or 1000),
                "samples": max(1, int(p["Sample"] or 1)),
                "created": year_of(p["Created"]), "updated": year_of(p["Updated"]),
            })
    return cells, foreign


def cluster(cells, radius):
    """Greedy leader clustering: best-sampled cells seed sites; others join the nearest seed."""
    for c in cells:
        c["x"], c["y"] = proj(c["lon"], c["lat"])
    order = sorted(range(len(cells)), key=lambda i: (-cells[i]["samples"], cells[i]["range"]))
    grid, leaders, assign = {}, [], [0] * len(cells)
    r2 = radius * radius
    for i in order:
        c = cells[i]
        gx, gy = int(c["x"] // radius), int(c["y"] // radius)
        best, bd = None, r2
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for li in grid.get((gx + dx, gy + dy), ()):
                    lx, ly = leaders[li]
                    d = (lx - c["x"]) ** 2 + (ly - c["y"]) ** 2
                    if d <= bd:
                        bd, best = d, li
        if best is None:
            best = len(leaders)
            leaders.append((c["x"], c["y"]))
            grid.setdefault((gx, gy), []).append(best)
        assign[i] = best
    groups = [[] for _ in leaders]
    for i, li in enumerate(assign):
        groups[li].append(i)
    return groups


def cluster_sites(cells, radius, coloc):
    """Cluster each operator's cells into sites, then merge different operators' sites whose
    centroids are within `coloc` metres into one shared (co-located) site."""
    op_sites = []  # (op, [cell idx], x, y)
    for op in OPS:
        idx = [i for i, c in enumerate(cells) if c["net"] == op]
        for grp in cluster([cells[i] for i in idx], radius):
            gi = [idx[j] for j in grp]
            w = sum(min(cells[i]["samples"], 50) for i in gi)
            lon = sum(cells[i]["lon"] * min(cells[i]["samples"], 50) for i in gi) / w
            lat = sum(cells[i]["lat"] * min(cells[i]["samples"], 50) for i in gi) / w
            x, y = proj(lon, lat)
            op_sites.append((op, gi, x, y))
    grid = collections.defaultdict(list)
    for k, (_op, _gi, x, y) in enumerate(op_sites):
        grid[(int(x // coloc), int(y // coloc))].append(k)
    taken = [False] * len(op_sites)
    groups = []
    for k in sorted(range(len(op_sites)), key=lambda k: -len(op_sites[k][1])):
        if taken[k]:
            continue
        taken[k] = True
        op, gi, x, y = op_sites[k]
        ops, members = {op}, list(gi)
        gx, gy = int(x // coloc), int(y // coloc)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get((gx + dx, gy + dy), ()):
                    oj, gj, xj, yj = op_sites[j]
                    if taken[j] or oj in ops or (xj - x) ** 2 + (yj - y) ** 2 > coloc * coloc:
                        continue
                    taken[j] = True
                    ops.add(oj)
                    members += gj
        groups.append(members)
    return groups


def title_wilayat(raw_name):
    n = raw_name.replace("WILAYAT ", "").strip()
    if n in WILAYAT_DISPLAY:
        return n, WILAYAT_DISPLAY[n]
    words = []
    for w in n.split():
        words.append(w.lower() if w in ("WA",) else w.capitalize())
    return n, " ".join(words)


def weighted_choice(rng, weights):
    tot = sum(weights)
    r = rng.random() * tot
    for i, w in enumerate(weights):
        r -= w
        if r <= 0:
            return i
    return len(weights) - 1


def seeded(site_id, salt=""):
    return random.Random(int(hashlib.sha1((site_id + salt).encode()).hexdigest()[:12], 16))


def simulate_site(site):
    """Simulated engineering profile + yearly EMF audits (deterministic per site id)."""
    rng = seeded(site["id"])
    cls = site["cls"]
    s = weighted_choice(rng, STRUCT_MIX[cls])
    lo, hi = STRUCT_HEIGHT[s]
    height = int(round(rng.uniform(lo, hi)))
    counts = site["counts"]  # {(op, radio): n}
    per_tech = collections.Counter()
    for (op, radio), n in counts.items():
        per_tech[radio] = max(per_tech[radio], n)
    sectors = max(1, min(6, max(per_tech.values()) if per_tech else 3))
    if sectors == 1 and rng.random() < 0.6:
        sectors = 3
    az0 = int(rng.uniform(0, 360 / sectors))
    bh = 0 if rng.random() < FIBER_P[cls] else (2 if cls == 4 and rng.random() < 0.25 else 1)

    has_lte = any(r == "LTE" for (_o, r) in counts)
    nr_year = 0
    if has_lte and rng.random() < NR_P[cls]:
        nr_year = [2020, 2021, 2022, 2023, 2024, 2025][weighted_choice(
            rng, [12, 16, 22, 22, 18, 10] if cls <= 1 else [4, 8, 16, 26, 26, 20])]
    lte_start = site["lte_first"] or 0
    if lte_start:
        lte_start = max(2012, lte_start - weighted_choice(rng, [50, 30, 20]))

    sf, cf = STRUCT_F[s], CLASS_F[cls]
    amps = []  # (radio, op, amplitude)
    for (op, radio), n in counts.items():
        load = 0.55 + 0.45 * math.sqrt(min(n, 6) / 3.0)   # more observed cells -> more carriers
        a = BASE_E[radio] * load * sf * cf * math.exp(rng.gauss(0, 0.35))
        amps.append((radio, op, a))
    if nr_year:
        nr_ops = sorted({op for (op, r) in counts if r == "LTE"})
        for op in nr_ops:
            amps.append(("NR", op, BASE_E["NR"] * sf * cf * math.exp(rng.gauss(0, 0.3))))

    def trend(radio, y):
        if radio == "GSM":
            return max(0.55, 1.0 - 0.03 * (y - 2015))
        if radio == "UMTS":
            return 1.0 + 0.025 * (y - 2015) if y <= 2019 else max(0.5, 1.1 - 0.05 * (y - 2019))
        if radio == "LTE":
            if not lte_start or y < lte_start:
                return 0.0
            return min(1.5, 0.7 + 0.09 * (y - lte_start))
        if radio == "NR":
            if not nr_year or y < nr_year:
                return 0.0
            return min(1.35, 0.6 + 0.16 * (y - nr_year))
        return 0.0

    emf, latest_shares = [], [0, 0, 0, 0]
    for y in YEARS:
        yr = seeded(site["id"], str(y))
        missing = (y == 2020 and yr.random() < 0.22) or yr.random() < 0.035
        noise = math.exp(yr.gauss(0, 0.13))
        p_tech = collections.Counter()
        ter = 0.0
        for radio, _op, a in amps:
            e = a * trend(radio, y) * noise
            p_tech[radio] += e * e
            ter += (e / LIMITS[radio]) ** 2
        e_tot = math.sqrt(sum(p_tech.values()))
        if y == YEARS[-1] and e_tot > 0:
            tot = sum(p_tech.values())
            latest_shares = [int(round(100 * p_tech[r] / tot)) for r in ("GSM", "UMTS", "LTE", "NR")]
        if missing:
            emf.append(None)
            continue
        peak = e_tot * (1.35 + 0.65 * yr.random())
        doy = int(yr.uniform(20, 340))
        dist = int(round(yr.uniform(15, 140) if s != 2 else yr.uniform(5, 40)))
        emf.append([int(round(e_tot * 100)), int(round(peak * 100)), doy, dist])
    return {
        "struct": s, "height": height, "sectors": sectors, "az0": az0, "backhaul": bh,
        "nr_year": nr_year, "lte_start": lte_start, "emf": emf, "shares": latest_shares,
    }


def cmd_build(args):
    raw, out = args.raw, args.out
    os.makedirs(out, exist_ok=True)

    # ---- cells -> sites ------------------------------------------------------------
    cells, foreign = load_cells(raw)
    log(f"cells: {len(cells)} unique Omani cells ({foreign} non-422 records skipped)")
    groups = cluster_sites(cells, args.radius, args.coloc)
    log(f"sites: {len(groups)} (per-operator radius {args.radius} m, co-location {args.coloc} m)")

    # ---- admin boundaries --------------------------------------------------------------
    adm2 = json.load(open(os.path.join(raw, "bounds", "OMN_ADM2.geojson"), encoding="utf-8"))
    wilayats = []
    gov_index = {code: i for i, (code, _n) in enumerate(GOVS)}
    for f in adm2["features"]:
        key, disp = title_wilayat(f["properties"]["shapeName"])
        polys = rings_of(f["geometry"])
        xs = [p[0] for poly in polys for p in poly[0]]
        ys = [p[1] for poly in polys for p in poly[0]]
        wilayats.append({"key": key, "name": disp, "gov": gov_index[WILAYAT_GOV[key]],
                         "polys": polys, "bbox": (min(xs), min(ys), max(xs), max(ys)),
                         "verts": [(p[0], p[1]) for poly in polys for p in poly[0][::3]]})

    def find_wilayat(lon, lat):
        for wi, w in enumerate(wilayats):
            b = w["bbox"]
            if b[0] <= lon <= b[2] and b[1] <= lat <= b[3] and point_in_polys(lon, lat, w["polys"]):
                return wi, True
        best, bd = 0, 1e18
        for wi, w in enumerate(wilayats):
            for vx, vy in w["verts"]:
                d = (vx - lon) ** 2 + (vy - lat) ** 2
                if d < bd:
                    bd, best = d, wi
        return best, False

    # ---- places ---------------------------------------------------------------------
    z = zipfile.ZipFile(os.path.join(raw, "places", "OM.zip"))
    places = []
    for r in csv.reader(io.TextIOWrapper(z.open("OM.txt"), encoding="utf-8"), delimiter="\t"):
        if r[6] != "P" or r[7] in ("PPLQ", "PPLH", "PPLW"):
            continue
        places.append({"name": r[2] or r[1], "lat": float(r[4]), "lon": float(r[5]),
                       "pop": int(r[14] or 0), "code": r[7]})
    pgrid = collections.defaultdict(list)
    for pi, p in enumerate(places):
        pgrid[(int(p["lon"] * 10), int(p["lat"] * 10))].append(pi)

    def nearest_place(lon, lat):
        gx, gy = int(lon * 10), int(lat * 10)
        best, bd = -1, 1e18
        for ring in range(0, 6):
            for dx in range(-ring, ring + 1):
                for dy in range(-ring, ring + 1):
                    if max(abs(dx), abs(dy)) != ring:
                        continue
                    for pi in pgrid.get((gx + dx, gy + dy), ()):
                        p = places[pi]
                        d = dist_m(lon, lat, p["lon"], p["lat"])
                        if d < bd:
                            bd, best = d, pi
            if best >= 0 and ring >= 1:
                break
        return best, bd

    # ---- aggregate sites -------------------------------------------------------------
    sites = []
    for g in groups:
        wsum = sum(min(cells[i]["samples"], 50) for i in g)
        lon = sum(cells[i]["lon"] * min(cells[i]["samples"], 50) for i in g) / wsum
        lat = sum(cells[i]["lat"] * min(cells[i]["samples"], 50) for i in g) / wsum
        counts = collections.Counter((cells[i]["net"], cells[i]["radio"]) for i in g)
        lte_years = [cells[i]["created"] for i in g if cells[i]["radio"] == "LTE" and cells[i]["created"]]
        ranges = sorted(cells[i]["range"] for i in g)
        sites.append({
            "lon": lon, "lat": lat, "cells_idx": g, "counts": counts,
            "first": min((cells[i]["created"] for i in g if cells[i]["created"]), default=0),
            "last": max((cells[i]["updated"] for i in g), default=0),
            "lte_first": min(lte_years) if lte_years else 0,
            "samples": sum(cells[i]["samples"] for i in g),
            "range": ranges[len(ranges) // 2],
        })

    # density class from neighbour count within 1.5 km
    sgrid = collections.defaultdict(list)
    for si, s in enumerate(sites):
        s["x"], s["y"] = proj(s["lon"], s["lat"])
        sgrid[(int(s["x"] // 1500), int(s["y"] // 1500))].append(si)
    for s in sites:
        gx, gy = int(s["x"] // 1500), int(s["y"] // 1500)
        n = 0
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for sj in sgrid.get((gx + dx, gy + dy), ()):
                    o = sites[sj]
                    if (o["x"] - s["x"]) ** 2 + (o["y"] - s["y"]) ** 2 <= 1500 ** 2:
                        n += 1
        s["neigh"] = n - 1
        s["cls"] = 0 if n >= 16 else 1 if n >= 8 else 2 if n >= 4 else 3 if n >= 2 else 4

    log("assigning wilayats / places ...")
    off = 0
    for s in sites:
        wi, inside = find_wilayat(s["lon"], s["lat"])
        off += 0 if inside else 1
        s["wil"], s["gov"] = wi, wilayats[wi]["gov"]
        s["place"], d = nearest_place(s["lon"], s["lat"])
        s["place_km"] = round(d / 1000.0, 1)
    log(f"  {off} sites fell outside polygons (assigned to nearest wilayat)")

    # ids: GOV-#### ordered by wilayat then north->south
    order = sorted(range(len(sites)), key=lambda i: (sites[i]["gov"], sites[i]["wil"],
                                                      -round(sites[i]["lat"], 3), sites[i]["lon"]))
    per_gov = collections.Counter()
    ordered = []
    for i in order:
        s = sites[i]
        per_gov[s["gov"]] += 1
        s["id"] = f"{GOVS[s['gov']][0]}-{per_gov[s['gov']]:04d}"
        ordered.append(s)
    sites = ordered

    # elevation
    log("sampling terrain elevation ...")
    elev = Elevation(args.tiles, z=10)
    elev.prefetch([(s["lon"], s["lat"]) for s in sites])
    for s in sites:
        s["ele"] = max(0, int(round(elev.sample(s["lon"], s["lat"]))))

    log("simulating site profiles + EMF ...")
    for s in sites:
        s["sim"] = simulate_site(s)

    # ---- write sites.json -------------------------------------------------------------
    fields = ["id", "lon", "lat", "ele", "gov", "wil", "place", "placeKm", "cls", "cells",
              "counts", "first", "last", "lteFirst", "samples", "range",
              "struct", "height", "sectors", "az0", "backhaul", "nrYear", "lteStart",
              "emf", "shares"]
    rows = []
    for s in sites:
        sim = s["sim"]
        counts = [s["counts"].get((op, r), 0) for op in OPS for r in RADIOS]
        rows.append([
            s["id"], round(s["lon"], 5), round(s["lat"], 5), s["ele"], s["gov"], s["wil"],
            s["place"], s["place_km"], s["cls"], len(s["cells_idx"]), counts,
            s["first"], s["last"], s["lte_first"], s["samples"], s["range"],
            sim["struct"], sim["height"], sim["sectors"], sim["az0"], sim["backhaul"],
            sim["nr_year"], sim["lte_start"], sim["emf"], sim["shares"],
        ])
    used_places = sorted({s["place"] for s in sites if s["place"] >= 0})
    meta = {
        "generated": datetime.date.today().isoformat(),
        "fields": fields,
        "years": YEARS,
        "operators": [{"mnc": op, "name": OP_NAMES[op]} for op in OPS],
        "radios": RADIOS,
        "countsLayout": "operator-major: [Omantel GSM,UMTS,LTE, Ooredoo GSM,UMTS,LTE, Vodafone GSM,UMTS,LTE]",
        "govs": [{"code": c, "name": n} for c, n in GOVS],
        "wilayats": [{"name": w["name"], "gov": w["gov"]} for w in wilayats],
        "places": [places[i]["name"] for i in range(len(places))],
        "classes": CLASSES, "structures": STRUCTS, "backhaul": BACKHAUL,
        "limits": LIMITS,
        "emfLayout": "per year [avg cV/m, peak cV/m, day-of-year, distance m] or null (no audit)",
        "sharesLayout": "latest-year power share % [GSM, UMTS, LTE, NR]",
        "simulated": ["struct", "height", "sectors", "az0", "backhaul", "nrYear", "lteStart", "emf", "shares"],
        "clusterRadiusM": args.radius,
        "colocationM": args.coloc,
        "source": "UN Geoportal - Oman Cell Towers (OpenCelliD) 2023; OpenCelliD CC BY-SA 4.0",
    }
    del used_places
    with open(os.path.join(out, "sites.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "sites": rows}, f, separators=(",", ":"))

    # cells (lazy-loaded by the app)
    rmap = {r: i for i, r in enumerate(RADIOS)}
    cell_rows = []
    for s in sites:
        cl = []
        for i in s["cells_idx"]:
            c = cells[i]
            cl.append([rmap[c["radio"]], int(c["net"]), c["area"], c["cell"], c["unit"],
                       round(c["lon"], 4), round(c["lat"], 4), c["range"], c["samples"],
                       c["created"], c["updated"]])
        cell_rows.append(cl)
    with open(os.path.join(out, "cells.json"), "w", encoding="utf-8") as f:
        json.dump({"fields": ["radio", "mnc", "area", "cell", "unit", "lon", "lat", "range",
                              "samples", "created", "updated"], "sites": cell_rows}, f,
                  separators=(",", ":"))

    # places for search (with coordinates)
    with open(os.path.join(out, "places.json"), "w", encoding="utf-8") as f:
        json.dump([[p["name"], round(p["lon"], 4), round(p["lat"], 4), p["pop"], p["code"]]
                   for p in places], f, separators=(",", ":"))

    # ---- admin geojson with stats ---------------------------------------------------------
    by_wil = collections.defaultdict(list)
    for s in sites:
        by_wil[s["wil"]].append(s)
    feats = []
    gov_acc = collections.defaultdict(lambda: [0.0, 0.0, 0.0])
    for wi, w in enumerate(wilayats):
        ss = by_wil.get(wi, [])
        lat_emf = [s["sim"]["emf"][-1][0] for s in ss if s["sim"]["emf"][-1]]
        geom = {"type": "MultiPolygon", "coordinates": w["polys"]}
        for poly in w["polys"]:
            a, cx, cy = ring_area_centroid(poly[0])
            acc = gov_acc[w["gov"]]
            acc[0] += a
            acc[1] += a * cx
            acc[2] += a * cy
        feats.append({"type": "Feature", "id": wi, "geometry": geom, "properties": {
            "wi": wi, "name": w["name"], "gov": GOVS[w["gov"]][1], "govIdx": w["gov"],
            "sites": len(ss), "cells": sum(len(s["cells_idx"]) for s in ss),
            "emf": round(sum(lat_emf) / len(lat_emf) / 100, 2) if lat_emf else None,
        }})
    for f_ in feats:
        f_["geometry"]["coordinates"] = [[[[round(x, 5), round(y, 5)] for x, y, *_ in ring]
                                          for ring in poly] for poly in f_["geometry"]["coordinates"]]
    with open(os.path.join(out, "wilayats.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": feats}, f, separators=(",", ":"))

    gov_labels = []
    for gi, (code, name) in enumerate(GOVS):
        a, sx, sy = gov_acc[gi]
        gs = [s for s in sites if s["gov"] == gi]
        gov_labels.append({"code": code, "name": name, "lon": round(sx / a, 4), "lat": round(sy / a, 4),
                           "sites": len(gs), "cells": sum(len(s["cells_idx"]) for s in gs)})
    adm0 = json.load(open(os.path.join(raw, "bounds", "OMN_ADM0.geojson"), encoding="utf-8"))
    g0 = adm0["features"][0]["geometry"]
    g0["coordinates"] = ([[[round(x, 5), round(y, 5)] for x, y, *_ in ring] for ring in g0["coordinates"]]
                         if g0["type"] == "Polygon" else
                         [[[[round(x, 5), round(y, 5)] for x, y, *_ in ring] for ring in poly]
                          for poly in g0["coordinates"]])
    with open(os.path.join(out, "oman.geojson"), "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"name": "Oman"}, "geometry": g0}]}, f, separators=(",", ":"))
    with open(os.path.join(out, "governorates.json"), "w", encoding="utf-8") as f:
        json.dump(gov_labels, f, separators=(",", ":"))

    # ---- submarine cables ---------------------------------------------------------------
    cdir = os.path.join(raw, "cables")
    geo = json.load(open(os.path.join(cdir, "cable-geo.json"), encoding="utf-8"))
    lpgeo = json.load(open(os.path.join(cdir, "landing-point-geo.json"), encoding="utf-8"))
    lp_xy = {f["properties"]["id"]: f["geometry"]["coordinates"] for f in lpgeo["features"]}
    details = {}
    for fn in glob.glob(os.path.join(cdir, "cable_details", "*.json")):
        d = json.load(open(fn, encoding="utf-8"))
        details[d["id"]] = d
    cables, lps = [], {}
    for cid, d in sorted(details.items()):
        paths = []
        color = "#888888"
        for f in geo["features"]:
            if f["properties"]["id"] != cid:
                continue
            color = f["properties"].get("color", color)
            g = f["geometry"]
            lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
            for ln in lines:
                paths.append([[round(x, 4), round(y, 4)] for x, y in ln])
        lp_names = []
        for lp in d.get("landing_points", []):
            lp_names.append(lp["name"])
            if lp["id"] in lp_xy:
                e = lps.setdefault(lp["id"], {"id": lp["id"], "name": lp["name"],
                                              "coord": [round(v, 4) for v in lp_xy[lp["id"]]],
                                              "oman": lp["name"].endswith(", Oman"), "cables": []})
                e["cables"].append(d["name"])
        cables.append({"id": cid, "name": d["name"], "color": color, "rfs": d.get("rfs"),
                       "rfsYear": d.get("rfs_year"), "length": d.get("length"),
                       "owners": d.get("owners"), "planned": bool(d.get("is_planned")),
                       "url": d.get("url"), "landingPoints": lp_names, "paths": paths})
    with open(os.path.join(out, "cables.json"), "w", encoding="utf-8") as f:
        json.dump({"source": "TeleGeography Submarine Cable Map (CC BY-NC-SA 3.0)",
                   "cables": cables, "landingPoints": sorted(lps.values(), key=lambda e: e["name"])},
                  f, separators=(",", ":"))

    # ---- EMF CSV (simulated) --------------------------------------------------------------
    with open(os.path.join(out, "emf_measurements_simulated.csv"), "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow(["site_id", "year", "date", "e_avg_v_m", "e_peak_v_m", "s_avg_mw_m2",
                     "pct_of_icnirp_e_limit", "distance_m", "status", "note"])
        for s in sites:
            for y, m in zip(YEARS, s["sim"]["emf"]):
                if not m:
                    wr.writerow([s["id"], y, "", "", "", "", "", "", "no_audit", "SIMULATED"])
                    continue
                e, pk, doy, dist = m[0] / 100, m[1] / 100, m[2], m[3]
                date = (datetime.date(y, 1, 1) + datetime.timedelta(days=doy - 1)).isoformat()
                s_mw = e * e / 376.73 * 1000
                pct = e / 41.25 * 100
                wr.writerow([s["id"], y, date, f"{e:.2f}", f"{pk:.2f}", f"{s_mw:.3f}",
                             f"{pct:.2f}", dist, "compliant", "SIMULATED"])

    # ---- summary ----------------------------------------------------------------------------
    cls_c = collections.Counter(s["cls"] for s in sites)
    log("density classes:", {CLASSES[k]: v for k, v in sorted(cls_c.items())})
    log("per governorate:", {GOVS[g][1]: per_gov[g] for g in range(len(GOVS))})
    nr = sum(1 for s in sites if s["sim"]["nr_year"])
    log(f"simulated 5G sites: {nr}")
    lat = [s["sim"]["emf"][-1][0] / 100 for s in sites if s["sim"]["emf"][-1]]
    lat.sort()
    log("2025 E avg V/m pct:", [lat[int(len(lat) * q)] for q in (0.05, 0.25, 0.5, 0.75, 0.95, 0.999)])
    for fn in sorted(os.listdir(out)):
        log(f"  {fn}: {os.path.getsize(os.path.join(out, fn)) / 1e6:.2f} MB")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--raw", required=True)
    b = sub.add_parser("build")
    b.add_argument("--raw", required=True)
    b.add_argument("--out", default="data")
    b.add_argument("--tiles", required=True, help="cache dir for terrain tiles")
    b.add_argument("--radius", type=float, default=400.0, help="per-operator site clustering radius (m)")
    b.add_argument("--coloc", type=float, default=120.0, help="merge distance for co-located operators (m)")
    a = ap.parse_args()
    if a.cmd == "fetch":
        cmd_fetch(a)
    else:
        cmd_build(a)


if __name__ == "__main__":
    sys.exit(main())
