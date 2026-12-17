"""Quick look at the raw Natural Earth files (dev helper)."""
import json, sys
from collections import Counter

raw = sys.argv[1]
a1 = json.load(open(f"{raw}/ne_10m_admin_1_states_provinces_lakes.geojson", encoding="utf-8"))
feats = [f for f in a1["features"] if f["properties"].get("iso_a2") in ("US", "CA", "MX")]
print("admin1 count", len(feats))
p0 = feats[0]["properties"]
print("keys:", [k for k in p0.keys()][:80])
for f in feats[:5]:
    p = f["properties"]
    print(p.get("iso_a2"), p.get("postal"), p.get("name"), p.get("name_zh"), p.get("iso_3166_2"), f["geometry"]["type"])
pp = json.load(open(f"{raw}/ne_10m_populated_places_simple.geojson", encoding="utf-8"))
pf = [f for f in pp["features"] if f["properties"].get("adm0_a3") in ("USA", "CAN", "MEX")]
print("places", len(pf), "keys:", list(pf[0]["properties"].keys()))
print(pf[0]["properties"])
print(Counter(f["properties"].get("adm0_a3") for f in pf))
