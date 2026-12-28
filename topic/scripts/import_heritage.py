#!/usr/bin/env python3
"""Import food and drink entries from the national intangible cultural heritage register.

Source: research/downloads/ihchina-register/, all ten categories of https://www.ihchina.cn/project.html
as served by its data feed: crafts-page-*.json is category Ⅷ, 传统技艺 (traditional craftsmanship),
and type-N-page-*.json the other nine.
Output: topic/data/heritage.json

The register has no food category, so the food and drink items are listed here by item number
(FOOD_ITEMS), chosen by reading the names of all 289 items in the category. Every entry of a
listed item is kept. The names of every item in the other nine categories were read as well, and
the few entries there that are food or drink, or customs of catching, growing or harvesting food,
are listed one by one (OTHER_ENTRIES), by item number and a word of the title. The register's descriptive prose is not kept.

Usage: python3 topic/scripts/import_heritage.py
"""
import glob
import os
import re
import sys

sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), one) for one in ("", "../../core/scripts")]
from common import DOWNLOADS_DIR, PROVINCES, TOPIC_DATA, read_json, region_id, write_json  # noqa: E402
from divisions import Divisions  # noqa: E402
from kinds import of_entry  # noqa: E402

# Item numbers in category Ⅷ that are food or drink. Left out on purpose: Ⅷ-47 (a water mill),
# Ⅷ-85 (fish-skin clothing) and Ⅷ-143 (plant-ash alkali).
FOOD_ITEMS = set(list(range(57, 65)) + [89] + list(range(144, 174)) + list(range(203, 208))
                 + list(range(226, 236)) + list(range(266, 281)))
# The feed's own codes (beginning 99) for places renamed after its code table was made, with
# their official codes, for the ids. Its codes for national bodies and the Corps (990121, 990122)
# stand for declarers with no place and are not here.
FEED_CODES = {
    "990434": "140404",  # 长治市上党区
    "990435": "533103",  # 德宏州芒市
    "990436": "130284",  # 唐山市滦州市
    "990437": "510117",  # 成都市郫都区
    "990438": "431000",  # 郴州市, the row naming only the city
    "990439": "370116",  # 济南市莱芜区
}
ROMAN = {"Ⅰ": "I", "Ⅱ": "II", "Ⅲ": "III", "Ⅳ": "IV", "Ⅴ": "V", "Ⅵ": "VI", "Ⅶ": "VII", "Ⅷ": "VIII", "Ⅸ": "IX", "Ⅹ": "X"}


# Entries outside category Ⅷ: (item number, a word the title must hold or "" for every entry of
# the item). In four groups: food and drink customs (Ⅹ), customs of catching, growing or
# harvesting food (Ⅹ), edible things listed as fine art (Ⅶ), and food-like things listed as
# medicine (Ⅸ).
OTHER_ENTRIES = [
    ("Ⅹ-107", ""),            # 潮州工夫茶艺, 白族三道茶, 瑶族油茶习俗
    ("Ⅹ-140", ""),            # 径山茶宴
    ("Ⅹ-84", "赶茶场"),
    ("Ⅹ-150", ""),        # 仡佬族三幺台习俗
    ("Ⅹ-179", ""),        # 徐州伏羊食俗
    ("Ⅹ-180", ""),        # 德都蒙古全席
    ("Ⅹ-181", ""),        # 尖扎达顿宴
    ("Ⅹ-71", "敛巧饭"),
    ("Ⅹ-72", ""),        # 渔民开洋、谢洋节
    ("Ⅹ-93", ""),        # 长白山采参习俗
    ("Ⅹ-94", ""),        # 查干淖尔冬捕习俗
    ("Ⅹ-141", ""),       # 装泥鱼习俗
    ("Ⅹ-145", ""),       # 望果节
    ("Ⅹ-149", ""),       # 稻作习俗
    ("Ⅶ-53", ""),          # 面花, ritual breads
    ("Ⅶ-88", ""),          # 糖塑, sugar figures
    ("Ⅸ-10", "药膳八珍汤"),
    ("Ⅸ-10", "万应茶"),        # 灵源万应茶, 永定万应茶
    ("Ⅸ-3", "新会陈皮"),
    ("Ⅸ-21", "食物疗法"),
    ("Ⅸ-21", "和田药茶"),
    ("Ⅸ-15", "九节茶药"),
]
OTHER_COUNT = 37  # how many entries the list above should find; the run stops if it differs

# Entries the register files under a province alone, though their title names a place inside it:
# (item number, a word the title must hold, the units they belong to). Only the place the title
# names is used, never what is known about the maker from elsewhere.
PLACES = [
    ("Ⅷ-156", "永川豆豉", ["cn:500118"]),  # 永川区
    ("Ⅷ-160", "西安贾三", ["cn:610100"]),  # 西安市
]


def item_number(num):
    match = re.fullmatch(r"Ⅷ-(\d+)", num or "")
    return int(match.group(1)) if match else None


def is_food(title, num):
    """Whether a register entry is food or drink, or about producing it. The kinds of those that
    are, by id, are in topic/data/overrides/kinds.json."""
    return any(num == other and word in title for other, word in OTHER_ENTRIES) or item_number(num) in FOOD_ITEMS


def is_code(value):
    return bool(re.fullmatch(r"\d{6}", value or ""))


def main():
    folder = os.path.join(DOWNLOADS_DIR, "ihchina-register")
    pages = sorted(glob.glob(os.path.join(folder, "crafts-page-*.json"))) + sorted(glob.glob(os.path.join(folder, "type-*-page-*.json")))
    rows = []
    for path in pages:
        rows.extend(read_json(path).get("list") or [])
    divisions = Divisions()

    province_codes = {code for code, _full, _short, _en in PROVINCES}
    records, seen, national, slips = [], set(), [], []
    placed_by = {}
    by_hand = set()
    for row in rows:
        title = re.sub(r"\s+", "", row.get("title") or "")
        if not is_food(title, row.get("num")):
            continue
        if not is_code(row.get("address")):
            # Two rows have no province code but do have a city code, which begins with it.
            lower = row.get("city") if is_code(row.get("city")) else row.get("area")
            if not is_code(lower):
                sys.exit("no place codes for %s %s" % (row.get("num"), title))
            row["address"] = lower[:2] + "0000"
        if row["address"] not in province_codes:
            # Declared by a national body, not a place, so it cannot be put on the map.
            national.append("%s（%s）" % (title, re.sub(r"\s+", "", row.get("unit") or "")))
            continue
        num = row.get("num") or ""
        num_ascii = "".join(ROMAN.get(ch, ch) for ch in num)
        # The id's place is the row's county code, else its city code, else its province code. A
        # code from another province is the feed repeating the row above (23599, 澳门, carries
        # 凯里市's 522601), so it is not used, and the row's own number is added, so the id can
        # never be another row's. Once every other row has its id, the number is dropped again
        # where the plain id is free (below). The feed's own codes for renamed places take their
        # official ones (FEED_CODES); old codes of renamed places are kept, as at listing.
        codes = {}
        for field in ("area", "city"):
            code = row.get(field)
            if is_code(code) and code.startswith("99"):
                if code not in FEED_CODES:
                    sys.exit("feed code %s in %s %s: add its official code to FEED_CODES" % (code, num, title))
                code = FEED_CODES[code]
            codes[field] = code if is_code(code) else None
        def own(code):
            return code is not None and code[:2] == row["address"][:2]
        slipped = any(code is not None and not own(code) for code in codes.values())
        place_code = codes["area"] if own(codes["area"]) else (codes["city"] if own(codes["city"]) else row["address"])
        rid = "heritage:%s:%s" % (num_ascii, place_code)
        if slipped or rid in seen:
            rid += ":%s" % row.get("id")
        seen.add(rid)
        if slipped:
            slips.append(rid)
        year = re.search(r"(\d{4})", row.get("rx_time") or "")
        record = {
            "id": rid,
            "title": title,
            "level": "national",
            "region": region_id(row["address"]),
            "place": re.sub(r"\s+", "", row.get("unit") or row.get("province") or ""),
            "refs": [{"w": "ich-national", "loc": num}],
        }
        if year:
            record["since"] = int(year.group(1))
        # Where the entry belongs, as exactly as the register says: its district code, then the
        # places named in its declaring unit, then its city code. Codes in the register are those
        # of the year of listing, so some are no longer in use; names catch most of those.
        region = record["region"]
        areas, how = [], "province"
        hand = [(item, word, units) for item, word, units in PLACES if num == item and word in title]
        if hand:
            item, word, units = hand[0]
            if not all(divisions.get(u) and divisions.inside(u, region) for u in units):
                sys.exit("hand placement of %s %s: not inside %s" % (item, word, region))
            areas, how = list(units), "hand"
            by_hand.add((item, word))
        searches = () if hand else (("area", "district code"), ("unit", "name"), ("city", "city code"))
        for key, label in searches:
            if key == "unit":
                found = divisions.locate(record["place"], region)
            else:
                unit_id = region_id(row.get(key) or "")
                found = [unit_id] if divisions.get(unit_id) and unit_id != region and divisions.inside(unit_id, region) else []
            if found:
                areas, how = found, label
                break
        record["areas"] = areas or [region]
        placed_by[how] = placed_by.get(how, 0) + 1
        centre = divisions.centre_of(areas)
        if centre:
            record["coord"] = centre
            record["approx"] = True  # a unit's centre, not a stated position
        records.append(record)

    unused = [word for item, word, _units in PLACES if (item, word) not in by_hand]
    if unused:
        sys.exit("hand placements that match no entry: %s" % "、".join(unused))
    others = sum(1 for r in records if not r["refs"][0]["loc"].startswith("Ⅷ"))
    if others != OTHER_COUNT:
        sys.exit("entries from the other categories: %d found, %d expected" % (others, OTHER_COUNT))
    for record in records:
        if record["id"] in slips:
            plain = record["id"].rsplit(":", 1)[0]
            if plain not in seen:
                record["id"] = plain
                seen.add(plain)
    records.sort(key=lambda r: r["id"])
    # An entry new to the register has no kinds yet, and the build stops on it until it has.
    records = [dict([("id", r["id"]), ("title", r["title"])] + list(of_entry(r["id"]).items()) + list(r.items())[2:]) for r in records]
    out = write_json(os.path.join(TOPIC_DATA, "heritage.json"), records)
    by_kind = {}
    for r in records:
        for kind in r.get("kinds", ["none yet"]):
            by_kind[kind] = by_kind.get(kind, 0) + 1
    print("register rows read: %d | food and drink entries kept: %d" % (len(rows), len(records)))
    print("by kind:", by_kind)
    depth = {}
    for r in records:
        level = max(divisions.get(a)["depth"] for a in r["areas"])
        depth[level] = depth.get(level, 0) + 1
    print("provinces: %d | placed at third level: %d, second level: %d, province only: %d" % (
        len({r["region"] for r in records}), depth.get(3, 0), depth.get(2, 0), depth.get(1, 0)))
    print("placed by:", placed_by)
    if national:
        print("left out, declared by a national body:", "、".join(national))
    print("titles:", "、".join(sorted({re.sub(r"（.*", "", r["title"]) for r in records})))
    print("wrote", os.path.relpath(out))


if __name__ == "__main__":
    main()
