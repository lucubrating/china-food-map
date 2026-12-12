#!/usr/bin/env python3
"""Import food and drink entries from the national intangible cultural heritage register.

Source: research/downloads/ihchina-register/, all ten categories of https://www.ihchina.cn/project.html
as served by its data feed: crafts-page-*.json is category Ⅷ, 传统技艺 (traditional craftsmanship),
and type-N-page-*.json the other nine.
Output: data/heritage.json

The register has no food category, so the food and drink items are listed here by item number
(FOOD_ITEMS), chosen by reading the names of all 289 items in the category. Every entry of a
listed item is kept. The names of every item in the other nine categories were read as well, and
the few entries there that are food or drink, or customs of catching, growing or harvesting food,
are listed one by one (OTHER_ENTRIES), by item number and a word of the title. The register's descriptive prose is not kept.

Usage: python3 scripts/import_heritage.py
"""
import glob
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import DATA_DIR, DOWNLOADS_DIR, PROVINCES, read_json, region_id, write_json  # noqa: E402
from divisions import Divisions  # noqa: E402

# Kind of food or drink, tested in this order against the title.
KINDS = [
    ("tea", r"茶(?!具|壶|罐|盘)"),
    ("liquor", r"酒(?!具|器)|酿造技艺（.*酒|蒸馏酒|黄酒"),
    ("condiment", r"醋|酱油|豆豉|豆瓣|腐乳|酱(?!釉)|制盐|晒盐|井盐|盐(?=制作|生产)|食用油|香油|麻油|茶油|榨油|糖(?!画|塑|人)"),
    ("cuisine", r"烹饪|烹制|菜(?!刀)|宴|素食|小吃|火锅"),
    ("meat", r"火腿|烤鸭|烧鸡|扒鸡|板鸭|牛肉|羊肉|肉(?!桂)|腊味|熏鱼|鱼(?=制作|烹)"),
    ("staple", r"面食|面条|拉面|饸饹|刀削|米粉|粉丝|粉条|饼|糕|月饼|粽|汤圆|元宵|饺|馍|馒头|包子|豆腐|泡菜|榨菜|酸菜|咸菜|奶|乳(?!胶)|蜜饯|凉果"),
]
# Item numbers in category Ⅷ that are food or drink. Left out on purpose: Ⅷ-47 (a water mill),
# Ⅷ-85 (fish-skin clothing) and Ⅷ-143 (plant-ash alkali).
FOOD_ITEMS = set(list(range(57, 65)) + [89] + list(range(144, 174)) + list(range(203, 208))
                 + list(range(226, 236)) + list(range(266, 281)))
# Kinds for items whose titles the word rules above cannot sort, or sort wrongly: pickles (159 榨菜,
# 228 泡菜) are condiments, as 酱菜 is; snacks (276 小吃) are staples and snacks; 168 牛羊肉烹制
# is meat, not cooking, though its title says 烹制.
ITEM_KINDS = {63: "tea", 159: "condiment", 168: "meat", 171: "staple", 172: "cuisine", 173: "cuisine", 204: "cuisine",
              228: "condiment", 229: "condiment", 235: "staple", 276: "staple", 278: "staple"}
# Kinds for single entries the word rules or their item's kind sort wrongly, because an earlier rule
# matches a word that is not what the entry is: (item number, a word the title must hold, kind).
ENTRY_KINDS = [
    ("Ⅷ-168", "鸿宾楼全羊席", "cuisine"),    # a banquet, not a meat food
    ("Ⅷ-160", "兰州牛肉面", "staple"),       # noodles
    ("Ⅷ-160", "羊肉泡馍", "staple"),         # bread in broth
    ("Ⅷ-165", "牛羊肉泡馍", "staple"),       # bread in broth
    ("Ⅷ-160", "熏肉大饼", "staple"),         # flatbread
]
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
# the item, kind). In four groups: food and drink customs (Ⅹ), customs of catching, growing or
# harvesting food (Ⅹ), edible things listed as fine art (Ⅶ), and food-like things listed as
# medicine (Ⅸ).
OTHER_ENTRIES = [
    ("Ⅹ-107", "", "tea"),            # 潮州工夫茶艺, 白族三道茶, 瑶族油茶习俗
    ("Ⅹ-140", "", "tea"),            # 径山茶宴
    ("Ⅹ-84", "赶茶场", "tea"),
    ("Ⅹ-150", "", "cuisine"),        # 仡佬族三幺台习俗
    ("Ⅹ-179", "", "cuisine"),        # 徐州伏羊食俗
    ("Ⅹ-180", "", "cuisine"),        # 德都蒙古全席
    ("Ⅹ-181", "", "cuisine"),        # 尖扎达顿宴
    ("Ⅹ-71", "敛巧饭", "cuisine"),
    ("Ⅹ-72", "", "farming"),        # 渔民开洋、谢洋节
    ("Ⅹ-93", "", "farming"),        # 长白山采参习俗
    ("Ⅹ-94", "", "farming"),        # 查干淖尔冬捕习俗
    ("Ⅹ-141", "", "farming"),       # 装泥鱼习俗
    ("Ⅹ-145", "", "farming"),       # 望果节
    ("Ⅹ-149", "", "farming"),       # 稻作习俗
    ("Ⅶ-53", "", "staple"),          # 面花, ritual breads
    ("Ⅶ-88", "", "staple"),          # 糖塑, sugar figures
    ("Ⅸ-10", "药膳八珍汤", "cuisine"),
    ("Ⅸ-10", "万应茶", "tea"),        # 灵源万应茶, 永定万应茶
    ("Ⅸ-3", "新会陈皮", "condiment"),
    ("Ⅸ-21", "食物疗法", "cuisine"),
    ("Ⅸ-21", "和田药茶", "tea"),
    ("Ⅸ-15", "九节茶药", "tea"),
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


def kind_of(title, num):
    """The kind of a register entry, or None if its item is not food or drink."""
    for other, word, kind in OTHER_ENTRIES:
        if num == other and word in title:
            return kind
    item = item_number(num)
    if item not in FOOD_ITEMS:
        return None
    for other, word, kind in ENTRY_KINDS:
        if num == other and word in title:
            return kind
    if item in ITEM_KINDS:
        return ITEM_KINDS[item]
    for kind, pattern in KINDS:
        if re.search(pattern, title):
            return kind
    sys.exit("no kind for %s %s: add it to ITEM_KINDS" % (num, title))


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
        kind = kind_of(title, row.get("num"))
        if not kind:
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
            "kind": kind,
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
    out = write_json(os.path.join(DATA_DIR, "heritage.json"), records)
    by_kind = {}
    for r in records:
        by_kind[r["kind"]] = by_kind.get(r["kind"], 0) + 1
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
