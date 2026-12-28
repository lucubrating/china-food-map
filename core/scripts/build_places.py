"""The places of the map, for builder.py: the shapes of the provinces and of the units inside them, written
in the short form core/js/geo.js reads, and what the page's names of places need beyond the table of units.
"""
import collections
import glob
import json
import os
import re

from common import BUILT_DIR, CORE_DATA, PROVINCES, SYLLABLES, chinese_strings, problem_with_also, read_json, region_id
from divisions import short_name
from place_names import english_short

SCALE = 1000  # coordinates are stored as integers of 0.001 degree, about 100 m

ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-"


def encode_number(delta):
    value = ((-delta - 1) << 1) | 1 if delta < 0 else delta << 1
    out = ""
    while value >= 32:
        out += ALPHABET[(value & 31) | 32]
        value >>= 5
    return out + ALPHABET[value]


def encode_points(points):
    """Points in whole numbers as the differences between consecutive ones."""
    out, px, py = "", 0, 0
    for x, y in points:
        out += encode_number(x - px) + encode_number(y - py)
        px, py = x, y
    return out


def encode_ring(ring):
    """Quantise a ring and write it as differences between consecutive points."""
    points = []
    for lon, lat in ring:
        point = (round(lon * SCALE), round(lat * SCALE))
        if not points or points[-1] != point:
            points.append(point)
    return encode_points(points) if len(points) >= 4 else None


def encode_geometry(geometry):
    polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    out = []
    for polygon in polygons:
        rings = [encode_ring(ring) for ring in polygon]
        if rings and rings[0]:
            out.append([r for r in rings if r])
    return out


def build_regions(divisions, units_version):
    provinces = read_json(os.path.join(CORE_DATA, "regions", "provinces.geojson"))
    maritime = read_json(os.path.join(CORE_DATA, "regions", "maritime.geojson"))
    children = {}
    for unit in divisions.values():
        children[unit["parent"]] = children.get(unit["parent"], 0) + 1
    items = []
    for feature in provinces["features"]:
        props = feature["properties"]
        items.append({
            "id": feature["id"],
            "name": props["name"],
            "short": props["short"],
            "en": props["en"],
            "anchor": props["anchor"],
            "capital": props["capital"],
            "n": children.get(feature["id"], 0),  # how many units it opens into
            "polys": encode_geometry(feature["geometry"]),
        })
    lines = []
    for feature in maritime["features"]:
        lines.extend(encode_geometry(feature["geometry"]))
    # Land of one province inside another's shape (加格达奇区: Heilongjiang's, inside Inner
    # Mongolia). The page adds it to both shapes while a province is open; the national map
    # shows the provinces as the source draws them.
    enclaves = [{"from": e["from"], "to": e["to"], "ring": encode_ring(e["ring"])}
                for e in provinces.get("enclaves", [])]
    return {
        "scale": SCALE,
        "source": "datav-geoatlas",
        # What the page needs to find and load the files in built/units/.
        "unitsVersion": units_version,
        "unitLevels": list(UNIT_LEVELS),
        "prefixes": local_prefixes(divisions),
        "provinces": items,
        "maritime": lines,
        "enclaves": enclaves,
    }


def province_of(unit, divisions):
    while unit["parent"]:
        unit = divisions[unit["parent"]]
    return unit["id"]


def local_prefixes(divisions):
    """Which province each id prefix other than "cn" belongs to: {"hk": "cn:810000", ...}.

    An id such as cn:510104 names its province in its first two digits. Hong Kong and Macau
    districts have ids outside the national codes, so the page looks their province up here.
    """
    found = {}
    for unit in divisions.values():
        prefix = unit["id"].split(":")[0]
        if prefix != "cn":
            found[prefix] = province_of(unit, divisions)
    return dict(sorted(found.items()))


def union_outline(geometries):
    """The outer boundary of shapes that tile an area, as rings of quantised points.

    Neighbouring units in the boundary files share their borders point for point, so an edge
    between two units appears twice and an edge on the outside once. Keeping the edges that
    appear an odd number of times leaves the outside. Returns (rings, closed): `closed` is False
    if the edges do not join up into rings, which means the shapes do not tile cleanly.
    """
    count = {}
    for geometry in geometries:
        polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
        for polygon in polygons:
            for ring in polygon:
                points = []
                for lon, lat in ring:
                    point = (round(lon * SCALE), round(lat * SCALE))
                    if not points or points[-1] != point:
                        points.append(point)
                if points and points[0] != points[-1]:
                    points.append(points[0])
                for a, b in zip(points, points[1:]):
                    key = (a, b) if a < b else (b, a)
                    count[key] = count.get(key, 0) + 1
    links = {}
    for (a, b), n in count.items():
        if n % 2:
            links.setdefault(a, []).append(b)
            links.setdefault(b, []).append(a)
    if any(len(others) % 2 for others in links.values()):
        return [], False
    rings = []
    for start in sorted(links):
        while links[start]:
            ring, here = [start], start
            while True:
                following = links[here].pop()
                links[following].remove(here)
                ring.append(following)
                here = following
                if here == start:
                    break
            rings.append(ring)
    return rings, True


# Which levels of shapes are compiled for the page: the units directly under a province, and the
# units under those. Each level is read from core/data/regions/level-<n>/, one file per parent unit.
UNIT_LEVELS = (2, 3)


def unit_file(unit_id):
    return os.path.join(BUILT_DIR, "units", unit_id.replace(":", "-") + ".js")


def english_tags(divisions):
    """{unit id: tag} for places below the first level whose English name another place shares.

    The page shows the tag in brackets after the name, in the English interface only: "Suzhou
    (Jiangsu)" and "Suzhou (Anhui)". The tag is the province's English name, or the city's where
    two of the places are in one province ("Gulou District (Nanjing)"); every place sharing a name
    gets the same kind of tag. Names are compared whole, kind included, so "Suzhou District" is
    not tagged. If the tags still leave two places alike, both province and city are given.
    """
    def province(unit):
        while unit["depth"] > 1:
            unit = divisions[unit["parent"]]
        return unit

    def city(unit):
        return unit if unit["depth"] == 2 else divisions[unit["parent"]]

    groups = collections.defaultdict(list)
    for unit in divisions.values():
        if unit["depth"] > 1 and unit.get("en"):
            groups[unit["en"].lower()].append(unit)
    tags = {}
    for group in groups.values():
        if len(group) < 2:
            continue
        provinces = [province(unit)["id"] for unit in group]
        by_city = len(set(provinces)) < len(provinces)
        for unit in group:
            own = province(unit)
            near = city(unit) if by_city and unit["depth"] > 2 else own
            tags[unit["id"]] = near.get("en") or own.get("en", "")
        labels = collections.Counter(tags[unit["id"]] for unit in group)
        for unit in group:
            if labels[tags[unit["id"]]] > 1 and city(unit) is not province(unit):
                tags[unit["id"]] = "%s, %s" % (city(unit).get("en", ""), province(unit).get("en", ""))
    return tags


# Places whose trail names follow the mainland's rules (see trail_names). Taiwan, Hong Kong and
# Macau keep their official English names in the trail.
MAINLAND = re.compile(r"^cn:(?!71|81|82)")


def trail_names(divisions):
    """What the trail on the map needs beyond a place's names:
    ({id: enShort}, {ids of namesakes}, {ids of places named like a province}).

    A place that is not the last item of the trail shows its short Chinese name. On the mainland,
    below the provinces, it shows a short English name beside it, enShort: the official English
    name without its kind and, for an autonomous unit, without its peoples ("阿坝 Ngawa"). It is
    given only where it differs from the English name, and never where the Chinese short name is
    the full name (吉林市 stays "Jilin City"), so the two halves always shorten together, and only
    for places that have places under them.

    A namesake is a place whose own short name would be its parent's, the reason the divisions
    table keeps its full name: 长沙县 under 长沙市, 阿坝县 under 阿坝藏族羌族自治州. When the
    trail runs from the parent to such a place, the parent shows a longer form made from its kind
    (the "trail.long." texts): "长沙市 Changsha City", "阿坝州 Ngawa Prefecture". Provinces are left
    out: 吉林 Jilin stays short above 吉林市.

    A place whose short name is a province's always takes its longer form when it is not the last
    item, so it is not read as the province: 海南州 Hainan Prefecture, for 海南藏族自治州 in Qinghai.
    """
    shorts, namesakes, like_province = {}, set(), set()
    provinces = {unit["short"] for unit in divisions.values() if unit["depth"] == 1}
    parents = {unit["parent"] for unit in divisions.values()}
    for unit in divisions.values():
        if not MAINLAND.match(unit["id"]) or unit["depth"] == 1:
            continue
        # Only a place with places under it can be a middle item of the trail.
        if unit["id"] in parents and unit.get("en") and unit["short"] != unit["name"]:
            short = english_short(unit["en"])
            if short != unit["en"]:
                shorts[unit["id"]] = short
        parent = divisions.get(unit["parent"])
        if parent and parent["depth"] > 1 and short_name(unit["name"], unit["id"]) == parent["short"]:
            namesakes.add(unit["id"])
        if unit["id"] in parents and unit["short"] in provinces:
            like_province.add(unit["id"])
    return shorts, namesakes, like_province


def build_units(divisions, strings):
    """Files the page loads when a unit is opened: the shapes of the units directly under it.

    Returns ({path: text}, problems), and adds the Chinese texts in the files to `strings`. Each file also carries `outline`, the outer boundary of
    those units together. The page draws an opened unit with it, because a unit's own shape
    comes from a coarser file and does not follow its parts' borders exactly. A province's file
    also lists the names of its third-level units, so the page can name the place of every
    record in the province.
    """
    children = {}
    for unit in divisions.values():
        children.setdefault(unit["parent"], []).append(unit)
    tags = english_tags(divisions)
    shorts, namesakes, like_province = trail_names(divisions)
    outputs, problems = {}, []
    for level in UNIT_LEVELS:
        for path in sorted(glob.glob(os.path.join(CORE_DATA, "regions", "level-%d" % level, "*.geojson"))):
            parent_id = os.path.basename(path)[:-len(".geojson")].replace("-", ":", 1)
            shapes = {feature["id"]: feature["geometry"] for feature in read_json(path)["features"]}
            units = []
            for unit in children.get(parent_id, []):
                item = {"id": unit["id"], "name": unit["name"], "short": unit["short"], "kind": unit["kind"]}
                if "en" in unit:
                    item["en"] = unit["en"]
                if unit["id"] in tags:
                    item["tag"] = tags[unit["id"]]
                if unit["id"] in shorts:
                    item["enShort"] = shorts[unit["id"]]
                if unit["id"] in namesakes:
                    item["namesake"] = True
                if unit["id"] in like_province:
                    item["likeProvince"] = True
                if "frame" in unit:
                    item["frame"] = unit["frame"]
                if unit.get("centre"):
                    item["at"] = unit["centre"]
                item["n"] = len(children.get(unit["id"], []))
                if unit["id"] in shapes:
                    item["polys"] = encode_geometry(shapes[unit["id"]])
                units.append(item)
            payload = {"parent": parent_id, "scale": SCALE, "units": units}
            rings, closed = union_outline(shapes[unit["id"]] for unit in children.get(parent_id, []) if unit["id"] in shapes)
            if not closed:
                problems.append("units of %s: their shapes do not tile, so no outline could be made" % parent_id)
            outline = [encode_ring([(x / SCALE, y / SCALE) for x, y in ring]) for ring in rings]
            payload["outline"] = [ring for ring in outline if ring]
            if level == 2:
                payload["below"] = {low["id"]: [low["name"], low["short"], low["parent"]]
                                    for unit in children.get(parent_id, []) for low in children.get(unit["id"], [])}
            chinese_strings(payload, strings)
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            outputs[unit_file(parent_id)] = (
                "/* Generated by build.py. Do not edit; edit the data folders of core/ and topic/ and rebuild. */\n"
                "(window.ATLAS_UNITS=window.ATLAS_UNITS||{})[%s]=%s;\n" % (json.dumps(parent_id), body))
    return outputs, problems


def check_divisions():
    """Check the table of administrative units. Returns the table's units by id, and any problems."""
    units = read_json(os.path.join(CORE_DATA, "divisions.json"))["units"]
    problems, by_id = [], {}
    for unit in units:
        if unit["id"] in by_id:
            problems.append("divisions: duplicate id %s" % unit["id"])
        by_id[unit["id"]] = unit
    for unit in units:
        if not unit.get("name") or not unit.get("short"):
            problems.append("divisions %s: no name" % unit["id"])
        if not all(isinstance(name, str) and name.strip() for name in unit.get("old", [])):
            problems.append("divisions %s: an old name is empty" % unit["id"])
        if "pinyin" in unit and not (isinstance(unit["pinyin"], str) and SYLLABLES.fullmatch(unit["pinyin"])):
            problems.append("divisions %s: pinyin %r is not one reading in toneless syllables" % (unit["id"], unit["pinyin"]))
        if "also" in unit and problem_with_also(unit["also"], unit.get("pinyin")):
            problems.append("divisions %s: other readings %r %s" % (unit["id"], unit["also"], problem_with_also(unit["also"], unit.get("pinyin"))))
        if unit["depth"] == 1:
            if unit["parent"] is not None:
                problems.append("divisions %s: a first-level unit with a parent" % unit["id"])
            continue
        parent = by_id.get(unit["parent"])
        if parent is None or parent["depth"] != unit["depth"] - 1:
            problems.append("divisions %s: parent %r is missing or at the wrong depth" % (unit["id"], unit["parent"]))
    # The page works out a unit's province from its id alone, so the ids must allow that.
    if not problems:
        by_prefix = {}
        for unit in units:
            prefix, code = unit["id"].split(":")
            province = province_of(unit, by_id)
            if prefix == "cn":
                if province != region_id(code[:2] + "0000"):
                    problems.append("divisions %s: the code does not start with its province's two digits" % unit["id"])
            elif by_prefix.setdefault(prefix, province) != province:
                problems.append("divisions: ids starting %s: belong to more than one province" % prefix)
    first = {unit["id"] for unit in units if unit["depth"] == 1}
    if first != {region_id(code) for code, _full, _short, _en in PROVINCES}:
        problems.append("divisions: the first-level units do not match the province list in common.py")
    return by_id, problems


def build_as_written(records, divisions):
    """{id: {field: text}} for every unit and record whose source writes it in Traditional
    Chinese: places get "name" and "short", records their title and the like. The page loads it
    in the languages of AS_WRITTEN_LANGUAGES and puts these texts in place by id."""
    table = dict(records)
    for unit in divisions.values():
        hant, name, short = unit.get("hant"), unit["name"], unit["short"]
        if not hant or hant == name:
            continue
        fields = {"name": hant}
        if name.startswith(short) and len(hant) == len(name):
            fields["short"] = hant[:len(short)]
        table[unit["id"]] = fields
    return table
