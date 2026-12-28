#!/usr/bin/env python3
"""Compile the editable files in data/ into the bundles the page loads.

Outputs, all under js/data/:
  regions.js           window.FOODMAP_REGIONS: province boundaries as compact encoded strings
  summary.js           window.FOODMAP_DATA: sources, the eating table, and counts of records
  records/cn-*.js      one province's records each, loaded when the province is opened
  units/cn-*.js        the shapes inside one province or city each, loaded when it is opened
  dots.js              window.FOODMAP_DOTS: the position of every entry, for the whole map
  collections.js       window.FOODMAP_COLLECTIONS: the members of each collection, loaded on demand
  kinds/*.js           window.FOODMAP_KINDS: the entries of one family of kinds each, for its kinds' pages
  search.js            window.FOODMAP_SEARCH: titles, English names, pinyin and place names, loaded
                       on the first search
  text.js              window.FOODMAP_TEXT: the words of the interface, in every language
  names/zh-hant.js     window.FOODMAP_NAMES: how to write every name above in Traditional Chinese
  names/en.js          window.FOODMAP_AS_WRITTEN: names from Traditional sources, as written there

It also checks the data (every region, place and cited work must exist) and stamps a content
hash onto each asset address in index.html, so browsers fetch a file again only when it has
changed. Generated files that are no longer produced are removed.

Usage:
  python3 scripts/build.py          # rebuild
  python3 scripts/build.py --check  # fail if the bundles are out of date
  python3 scripts/build.py --names       # list converted names that have not been read through
  python3 scripts/build.py --names-read  # record that the names listed have been read through
"""
import collections
import glob
import hashlib
import json
import math
import os
import re
import sys
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kinds  # noqa: E402
from common import DATA_DIR, HAN, PROVINCES, ROOT, read_json, region_id, write_json  # noqa: E402
from cuisine_pages import build_cuisines  # noqa: E402
from divisions import short_name  # noqa: E402
from hant import Converter  # noqa: E402
from place_names import english_short  # noqa: E402

SCALE = 1000  # coordinates are stored as integers of 0.001 degree, about 100 m
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-"
# Fields of each record that the page needs. The rest (long area texts, remarks, coordinate
# ranges, notes on how a record was placed) stay in data/ and out of what visitors download.
PAGE_FIELDS = {
    "dishes": ("id", "title", "cuisines", "region", "listed", "refs", "related"),
    "heritage": ("id", "title", "own", "kinds", "farmingWays", "cuisines", "level", "region", "areas", "place", "body", "since", "refs", "coord", "approx", "collections", "elsewhere", "related"),
    "products": ("id", "title", "own", "kinds", "cuisines", "region", "areas", "applicant", "gov", "since", "earlier", "gi_since", "agi_since", "earlier_names", "scheme", "mark", "refs", "coord", "approx", "pulled", "unused", "toward", "dual", "collections", "related"),
    # Agricultural product geographical indications that are not also GI products ("Agri-GIs").
    "agi": ("id", "title", "kinds", "cuisines", "region", "areas", "holder", "gov", "no", "since", "refs", "coord", "approx", "pulled", "unused", "toward", "collections", "related"),
    "farm": ("id", "title", "kinds", "farmingWays", "cuisines", "region", "areas", "batch", "since", "refs", "coord", "approx", "collections", "related"),
}
# What an entry's own page shows beyond that. These are long, and wanted for one entry at a time,
# so they go in a file of their own for each province (js/data/details/), loaded when an entry's
# page is first opened there. "intro" comes from data/intros.json, if there is one.
DETAIL_FIELDS = ("area", "remark", "marks", "listed_by", "intro", "agi")
# What may differ between the places of one entry (see mark_groups): each place keeps its own in
# the entry's "parts". Any other field must be the same for all of them.
PART_FIELDS = ("id", "areas", "place", "body", "since", "batch", "coord", "approx")
# Detail fields that keep the source's own script and are never converted.
AS_WRITTEN = ("marks",)
# CNIPA's notices that recognised the agriculture ministry's registrations as geographical
# indication products.
AGI_NOTICES = ("625", "632", "640", "646", "657", "663", "677", "687")
# Links between related entries (data/related.json): each verb, read "A verb B", and what the
# other entry is to each end, A's then B's, as the page labels it (item.related.<role>). None
# means the role follows from the other entry's category (related_role).
RELATED_VERBS = {
    "same": (None, None),                   # the same food
    "part-of": ("broader", "narrower"),     # A lies within B: a maker, area or item of it
    "made-from": ("material", "product"),   # A is made from B
    "of-breed": ("breed", "product"),       # A, eggs or meat, comes from B, an animal breed
    "uses": ("ingredient", None),           # A, a dish or technique, uses B
}
# A heritage entry is a making technique where its name says so; one with a way of
# farming is a farming tradition, as farm systems are; any other is a tradition.
TECHNIQUE_WORDS = ("技艺", "工艺", "技术", "制茶")
# The order of a page's related entries: by verb (RELATED_VERBS), side, then category and year.
RELATED_CATEGORIES = ("heritage", "farm", "products", "agi", "dishes")

# How an English name stands: the name its source gives the entry; built on part, the official
# English name of what the entry is about; or not official.
ENGLISH_KINDS = ("official", "partial", "translated")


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
    provinces = read_json(os.path.join(DATA_DIR, "regions", "provinces.geojson"))
    maritime = read_json(os.path.join(DATA_DIR, "regions", "maritime.geojson"))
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
        # What the page needs to find and load the files in js/data/units/.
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
# units under those. Each level is read from data/regions/level-<n>/, one file per parent unit.
UNIT_LEVELS = (2, 3)


def unit_file(unit_id):
    return os.path.join(ROOT, "js", "data", "units", unit_id.replace(":", "-") + ".js")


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
        for path in sorted(glob.glob(os.path.join(DATA_DIR, "regions", "level-%d" % level, "*.geojson"))):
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
                "/* Generated by scripts/build.py. Do not edit; edit data/ and rebuild. */\n"
                "(window.FOODMAP_UNITS=window.FOODMAP_UNITS||{})[%s]=%s;\n" % (json.dumps(parent_id), body))
    return outputs, problems


def check_divisions():
    """Check the table of administrative units. Returns the table's units by id, and any problems."""
    units = read_json(os.path.join(DATA_DIR, "divisions.json"))["units"]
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


def mark_groups(records, label, problems):
    """Give the places of one listing a shared "group": the records of one category with the same
    title in the same province, such as one heritage item listed for two counties. They become one
    entry (merge_places), with one page naming every place and a dot for each place. The group's
    id is that of its first record, by year and then id. Returns the groups, for the build's report.
    """
    by_name = {}
    for record in records:
        record.pop("group", None)
        by_name.setdefault((record["region"], record["title"]), []).append(record)
    groups = []
    for (_region, title), found in sorted(by_name.items()):
        if len(found) < 2:
            continue
        found.sort(key=lambda r: (r.get("since") or 0, r["id"]))
        for record in found:
            record["group"] = found[0]["id"]
        if label == "heritage" and len({r["refs"][0].get("loc") for r in found}) > 1:
            problems.append("%s %s: one title under several register items: %s" % (label, title, ", ".join(r["id"] for r in found)))
        groups.append((label, title, len(found)))
    return groups


def link_split(records):
    """A register item listed for places in several provinces is one entry in each province
    (mark_groups joins places within a province only). Each such entry names the others in
    "elsewhere", as the id of their entry and their province, so its page can link to them.
    """
    by_item = {}
    for record in records:
        record.pop("elsewhere", None)
        ref = record["refs"][0]
        by_item.setdefault((record["title"], ref["w"], ref.get("loc")), []).append(record)
    for found in by_item.values():
        entries = {}
        for record in sorted(found, key=lambda r: r["region"]):
            entries.setdefault(record["region"], record.get("group") or record["id"])
        if len(entries) < 2:
            continue
        for record in found:
            record["elsewhere"] = [{"id": eid, "region": region} for region, eid in entries.items() if region != record["region"]]


def related_role(key, record):
    """What an entry of category `key` is to an entry it is the same food as, or that it uses:
    its making technique, farming tradition, tradition, product or dish."""
    if key == "heritage":
        if record.get("farmingWays"):
            return "farming"
        return "technique" if any(word in record["title"] for word in TECHNIQUE_WORDS) else "tradition"
    return {"farm": "farming", "products": "product", "agi": "product", "dishes": "dish"}[key]


def link_related(categories, problems):
    """Give each entry its related entries (data/related.json) as "related": [[entry id, role], ...],
    on the record that stands for the entry (the first of a group, see mark_groups): the role is
    what the other entry is to it (RELATED_VERBS, related_role). They go in the order of the verbs,
    then by category and year. A link names any record of each entry, and the names of the two
    records it names, which must match. Both ends must be in one province, as the page finds the
    other entry in the province's records.
    """
    records = {}
    for key, found in categories.items():
        for record in found:
            record.pop("related", None)
            records[record["id"]] = (key, record)
    heads = {rid: (key, record) for rid, (key, record) in records.items() if record.get("group", rid) == rid}
    links, seen, found = read_json(os.path.join(DATA_DIR, "related.json"))["links"], {}, {}
    for link in links:
        if len(link) != 4 or link[1] not in RELATED_VERBS:
            problems.append("related: %r is not [id, verb, id, names] with a verb of %s" % (link, ", ".join(RELATED_VERBS)))
            continue
        a, verb, b, names = link
        if a not in records or b not in records:
            problems.append("related: no entry %s" % (a if a not in records else b))
            continue
        if names != records[a][1]["title"] + " · " + records[b][1]["title"]:
            problems.append("related: %s %s %s names %r, not %s · %s" % (a, verb, b, names, records[a][1]["title"], records[b][1]["title"]))
        ends = [records[a][1].get("group") or a, records[b][1].get("group") or b]
        if ends[0] == ends[1]:
            problems.append("related: %s and %s are one entry" % (a, b))
            continue
        if records[a][1]["region"] != records[b][1]["region"]:
            problems.append("related: %s and %s are in different provinces" % (a, b))
            continue
        if verb == "uses" and records[a][0] not in ("dishes", "heritage"):
            problems.append("related: %s uses %s, but only a dish or a heritage entry uses a product" % (a, b))
            continue
        pair = frozenset(ends)
        if pair in seen:
            problems.append("related: %s and %s are linked twice (%s, %s)" % (a, b, seen[pair], verb))
            continue
        seen[pair] = verb
        for side, (end, other) in enumerate(zip(ends, ends[::-1])):
            role = RELATED_VERBS[verb][side] or related_role(*heads[other])
            found.setdefault(end, []).append((list(RELATED_VERBS).index(verb), side, RELATED_CATEGORIES.index(heads[other][0]),
                                              heads[other][1].get("since") or 0, other, role))
    for end, related in found.items():
        heads[end][1]["related"] = [[other, role] for *_order, other, role in sorted(related)]
    return len(seen)


def merge_places(records, fields, details, problems):
    """The page's entries in one category: each record cut down to `fields`, and the places of one
    listing (the records of a group) as one entry under the group's id. The entry has the first
    record's fields, with every place in "areas", every source in "refs" and the earliest year;
    "parts" lists the places, in the order of the records, each with what may differ between them
    (PART_FIELDS). Their details become the entry's: those of its own id, with the source's wording
    of each place's area and its remarks joined in the order of the places.
    """
    groups = {}
    for record in records:
        if record.get("group"):
            groups.setdefault(record["group"], []).append(record)
    out = []
    for record in records:
        group = record.get("group")
        if group and group != record["id"]:
            continue
        entry = {key: record[key] for key in fields if key in record}
        if group:
            places = groups[group]
            for key in fields:
                # An entry's related entries are kept on its first record alone (link_related).
                if key not in PART_FIELDS and key not in ("refs", "related") and any(other.get(key) != record.get(key) for other in places):
                    problems.append("%s: the places of one entry differ in %r" % (group, key))
            areas = []
            for place in places:
                areas += [area for area in place.get("areas", []) if area not in areas]
            entry["areas"] = areas
            refs = []
            for place in places:
                refs += [ref for ref in place.get("refs", []) if ref not in refs]
            entry["refs"] = refs
            years = [place["since"] for place in places if place.get("since")]
            if years:
                entry["since"] = min(years)
            entry["parts"] = [{key: place[key] for key in PART_FIELDS if key in place} for place in places]
            own = details.get(record["region"], {})
            found = [own.pop(place["id"]) if place["id"] != group else own.get(group) for place in places]
            found = [more for more in found if more]
            if found:
                joined = dict(own.get(group) or found[0])
                for key in ("area", "remark"):
                    texts = []
                    for more in found:
                        if more.get(key) and more[key] not in texts:
                            texts.append(more[key])
                    if texts:
                        joined[key] = "；".join(texts)
                own[group] = joined
        out.append(entry)
    return out


def check_kind_names(problems):
    """The names the search box finds each kind of food by (data/kind_names.json), checked:
    {kind: {"pinyin", "zh", "en", "forms", "holds"}}.

    pinyin  the reading of the kind's Chinese name, toneless syllables, or a list with the reading
            first and other readings searched as well.
    zh      its other Chinese names, each with its reading: {"土豆": "tu dou"}. Shown beside a result
            that one of them matched ("Also named 土豆").
    en      its other English names, shown so in the English interface ("Also named corn").
    forms   its English name spelt otherwise or in the singular (chili, cherry): matched, never shown.
    holds   narrower foods that come under it, each with its reading and English names, the first of
            which is shown: {"黄鳝": {"pinyin": "huang shan", "en": ["Swamp eels"]}}. Shown beside a
            result that one of them matched ("Includes 黄鳝").
    Another name is never part of the kind's own name, which already finds it, and belongs to one
    kind only, never being another kind's name.

    The file's "farming" gives the same for each way of farming (kinds.FARMING), whose names are the
    texts farming.<farming_way>, and "cuisine" for each regional cuisine and its branches
    (kinds.CUISINES, cuisine.<id>); a name belongs to one of them all. Returns the three, as
    {"kind", "farming", "cuisine"}.
    """
    source = read_json(os.path.join(DATA_DIR, "kind_names.json"))
    names = source["kinds"]
    farming_ways = source.get("farming", {})
    others_named = {"cuisine": list(kinds.CUISINES) + list(kinds.CUISINE_OF)}
    text = read_json(os.path.join(DATA_DIR, "text.json"))["text"]
    hans = lambda value: len(HAN.findall(value))  # noqa: E731
    for kind in sorted(set(kinds.KINDS) - set(names)):
        problems.append("kind_names: no entry for the kind %s" % kind)
    for farming_way in sorted(set(kinds.FARMING) - set(farming_ways)):
        problems.append("kind_names: no entry for the farming_way of farming %s" % farming_way)
    owner = {}  # every name, folded, to the kind or way it finds
    for kind in kinds.KINDS:
        for language in ("zh", "en"):
            owner[fold(text["kind." + kind][language])] = kind
    for farming_way in kinds.FARMING:
        for language in ("zh", "en"):
            owner[fold(text["farming." + farming_way][language])] = "farming:" + farming_way
    for sort, known in others_named.items():
        for one in known:
            if one not in source.get(sort, {}):
                problems.append("kind_names: no entry for the %s %s" % (sort, one))
            for language in ("zh", "en"):
                name = fold(text["%s.%s" % (sort, one)][language])
                if owner.setdefault(name, "%s:%s" % (sort, one)) != "%s:%s" % (sort, one):
                    problems.append("kind_names: the name of the %s %s is also %s" % (sort, one, owner[name]))
    # 徽菜 is also found by the name of 安徽菜, which some sources use for the same cuisine.
    around = {"cuisine:" + inner: "cuisine:" + outer for outer, inner in kinds.CUISINE_AROUND.items()}
    entries = [(kind, entry, "kind." + kind) for kind, entry in names.items()]
    for farming_way, entry in farming_ways.items():
        if farming_way not in kinds.FARMING:
            problems.append("kind_names: %r is not a farming_way of farming" % farming_way)
            continue
        entries.append(("farming:" + farming_way, entry, "farming." + farming_way))
    for sort, known in others_named.items():
        for one, entry in source.get(sort, {}).items():
            if one not in known:
                problems.append("kind_names: %r is not a known %s" % (one, sort))
                continue
            entries.append(("%s:%s" % (sort, one), entry, "%s.%s" % (sort, one)))
    for kind, entry, key in entries:
        if key.startswith("kind.") and kind not in kinds.FAMILY_OF:
            problems.append("kind_names: %r is not a kind" % kind)
            continue
        zh, en = text[key]["zh"], text[key]["en"]
        for key in sorted(set(entry) - {"pinyin", "zh", "en", "forms", "holds"}):
            problems.append("kind_names %s: unknown field %r" % (kind, key))
        readings = entry.get("pinyin")
        readings = [readings] if isinstance(readings, str) else readings or [""]
        if not all(isinstance(one, str) and SYLLABLES.fullmatch(one) and len(one.split()) == hans(zh) for one in readings):
            problems.append("kind_names %s: %r is not a reading of %s" % (kind, entry.get("pinyin"), zh))
        elif len(readings) > 1 and problem_with_also(readings[1:], readings[0]):
            problems.append("kind_names %s: other readings %r %s" % (kind, readings[1:], problem_with_also(readings[1:], readings[0])))
        others = [(name, zh) for name in entry.get("zh", {})] + [(name, en) for name in entry.get("en", []) + entry.get("forms", [])]
        held = entry.get("holds", {})
        for name, food in held.items():
            if set(food) != {"pinyin", "en"} or not food["en"]:
                problems.append("kind_names %s: %r needs a reading and an English name" % (kind, name))
                continue
            others += [(name, zh)] + [(one, en) for one in food["en"]]
        for name, said in list(entry.get("zh", {}).items()) + [(name, food.get("pinyin")) for name, food in held.items()]:
            if hans(name) != len(name) or not isinstance(said, str) or not SYLLABLES.fullmatch(said) or len(said.split()) != len(name):
                problems.append("kind_names %s: %r, read %r, is not a Chinese name and its reading" % (kind, name, said))
        for name, own in others:
            if not isinstance(name, str) or not name.strip():
                problems.append("kind_names %s: an empty name" % kind)
            elif fold(name) in fold(own):
                problems.append("kind_names %s: %r is part of the kind's own name, which finds it already" % (kind, name))
            elif owner.setdefault(fold(name), kind) not in (kind, around.get(kind)):
                problems.append("kind_names %s: %r also names %s" % (kind, name, owner[fold(name)]))
    return {"kind": names, "farming": farming_ways, "cuisine": source.get("cuisine", {})}


def read_records(problems):
    """Every record in data/, as the site lists them: {"dishes", "heritage", "farm", "products", "agi"},
    with "skipped", the titles of products left out as not food, and "replaced", the titles of
    products a later notice publishes again. Also used to list the records whose names are read
    into pinyin (data/title_pinyin.json).
    """
    dishes = read_json(os.path.join(DATA_DIR, "dishes.json"))
    # A dish whose name its source misspells takes the right one; the source's is searched as well.
    respelt = read_json(os.path.join(DATA_DIR, "overrides", "dish-names.json"))["names"]
    for dish in dishes:
        name = respelt.pop(dish["id"], None)
        if name and name["source"] == dish["title"]:
            dish.update(title=name["title"], other_names=[{"id": "source:" + dish["id"], "title": name["source"]}])
        elif name:
            problems.append("dish-names: %s is not %s in data/dishes.json" % (dish["id"], name["source"]))
    problems.extend("dish-names: no dish %s" % rid for rid in respelt)
    # Taiwan's and Macau's heritage entries come from other registers, each in a file of its own.
    heritage = read_json(os.path.join(DATA_DIR, "heritage.json"))
    for path in sorted(glob.glob(os.path.join(DATA_DIR, "heritage_*.json"))):
        heritage += read_json(path)
    farm = read_json(os.path.join(DATA_DIR, "farm_heritage.json"))
    # A later notice sometimes publishes a product again, with a remark that it replaces the entry
    # in an earlier notice of the same office. The later entry is kept, with the year of the first
    # and the first one's source.
    # A product of the former authority's notices (aqsiq-<year>.json), or of the products protected before
    # them (mofcom-eu.json from the commerce ministry's page, sinogi-<year>.json from a private website,
    # marks-<year>.json the other origin marks), that a notice of the office publishes again under
    # the same name is replaced the same way, with or without a remark.
    # The files are read in the order of publication: the earliest products, the former authority's
    # notices, then the office's by number.
    by_title, replaced = {}, []
    paths = glob.glob(os.path.join(DATA_DIR, "products", "*.json"))
    # A file with no notice number (Taiwan's place marks) comes after the notices.
    # sinogi.cn's products, the other origin marks and the former authority's products are in one file per notice year.
    def order(path):
        name = os.path.basename(path)
        year = re.fullmatch(r"(sinogi|marks|aqsiq)-(\d{4})\.json", name)
        if year:
            return (-1 if year.group(1) == "aqsiq" else -3, int(year.group(2)))
        if name == "mofcom-eu.json":
            return (-2, 0)
        number = re.search(r"(\d+)\.json$", path)
        return (0, int(number.group(1))) if number else (1, 0)

    # A product of an earlier notice that a later notice publishes under another name is replaced
    # the same way, once it takes the later name (data/overrides/same-products.json). Its own name
    # is kept, with its id, under "other_names", which search also looks through (as it does an
    # AGI's name, below), and with its notice's year under "earlier_names", which its page shows.
    same = read_json(os.path.join(DATA_DIR, "overrides", "same-products.json"))["titles"]
    for path in sorted(paths, key=order):
        for record in read_json(path):
            if record["id"] in same:
                record = dict(record, title=same[record["id"]], other_names=[{"id": record["id"], "title": record["title"]}],
                              earlier_names=[[record["title"], record["since"]]])
            earlier = by_title.get(record["title"])
            if earlier and ("代替国家知识产权局" in record.get("remark", "") or re.match(r"gi:\d{4}-", earlier["id"])):
                # It also cites the earlier entry's source, where its first year is read, without
                # the earlier item's place in it. Its own notice's year is kept for an AGI joined
                # to it below, which that notice recognised.
                carried = [{"w": ref["w"]} for ref in earlier.get("refs", []) if ref["w"] not in {r["w"] for r in record.get("refs", [])}]
                record = dict(record, since=earlier["since"], noticed=record["since"], refs=record.get("refs", []) + carried)
                for key in ("other_names", "earlier_names"):
                    if earlier.get(key):
                        record[key] = earlier[key]
                replaced.append(record["title"])
            elif earlier:
                problems.append("product %s is in two notices, and the later does not say it replaces the earlier: %s, %s" % (
                    record["title"], earlier["id"], record["id"]))
            by_title[record["title"]] = record
    for rid, title in sorted(same.items()):
        if by_title.get(title, {}).get("id", rid) == rid:
            problems.append("same-products: no later notice publishes %s as %s" % (rid, title))
    # An agricultural product geographical indication (data/agi.json) registered by the agriculture
    # ministry is joined to the product it is: its number, year and holder go on the product's page
    # (and its area, where the two offices protect it side by side),
    # and its year counts toward the product's first year. "converted" marks one that CNIPA
    # recognised as a geographical indication product by the notices that took the registrations
    # over; the others were protected by both offices side by side.
    for entry in read_json(os.path.join(DATA_DIR, "agi.json")):
        record = by_title.get(entry.get("product"))
        if not entry.get("product"):
            continue
        if not record:
            problems.append("agi %s: no product %s" % (entry["no"], entry["product"]))
            continue
        agi = {"no": entry["no"], "year": entry["year"], "holder": entry["holder"]}
        if entry["name"] != record["title"]:
            agi["name"] = entry["name"]
            record["other_names"] = record.get("other_names", []) + [{"id": "agi:" + entry["no"][3:], "title": entry["name"]}]
        refs = ["agi-greenfood"] + entry.get("refs", [])
        if re.match(r"gi:(%s)-" % "|".join(AGI_NOTICES), record["id"]):
            agi["converted"] = True
            # Recognised by the record's own notice, whose year the record no longer shows where
            # it replaced an earlier notice's product.
            if record.get("noticed", record["since"]) != record["since"]:
                agi["notice"] = record["noticed"]
        elif entry.get("area"):
            # Protected by both offices side by side, the AGI's own area is shown beside the
            # notice's, cited to where it was read (a work, or an announcement's address).
            agi["area"] = entry["area"]
            if not entry["area_from"].startswith("http"):
                refs.append(entry["area_from"])
        record["agi"] = record.get("agi", []) + [agi]
        record["refs"] = record.get("refs", []) + [{"w": w} for w in refs]
    products, skipped = [], []
    for record in by_title.values():
        if kinds.is_food(record):
            products.append(record)
        else:
            skipped.append(record["title"])
    # The Agri-GIs that are no GI product are entries of their own (data/agi_entries.json, written
    # by the importer from data/agi.json), left out where they are not food, as products are.
    agi = [record for record in read_json(os.path.join(DATA_DIR, "agi_entries.json")) if kinds.is_food(record)]
    # Products that were registered as origin marks before their present scheme or under another
    # name (data/origin_marks.json; a mark that is otherwise an Agri-GI alone is a product itself):
    # "mark" is the first year they were, with the name the notices give where it is another one,
    # which search also finds.
    by_id = {record["id"]: record for record in products}
    for row in read_json(os.path.join(DATA_DIR, "origin_marks.json"))["marks"]:
        record = by_id.get(row["id"])
        if not record or record["title"] != row["title"]:
            problems.append("origin_marks: %s is not %s" % (row["id"], row["title"]))
            continue
        record["mark"] = [row["since"]] + ([row["name"]] if row.get("name") else [])
        cited = {ref["w"] for ref in record["refs"]}
        record["refs"] = record["refs"] + [ref for ref in row["refs"] if ref["w"] not in cited]
        if row.get("name"):
            record["other_names"] = record.get("other_names", []) + [{"id": "mark:" + row["id"], "title": row["name"]}]
    # A text on what such a name means is keyed by the entry's id.
    for key in read_json(os.path.join(DATA_DIR, "text.json"))["text"]:
        if key.startswith("item.mark.note.") and len(by_id.get(key[len("item.mark.note."):], {}).get("mark", [])) < 2:
            problems.append("text: %s is about no entry with another name as an origin mark" % key)
        if key.startswith("item.dish.note.") and key[len("item.dish.note."):] not in {dish["id"] for dish in dishes}:
            problems.append("text: %s is about no dish" % key)
    return {"dishes": dishes, "heritage": heritage, "farm": farm, "products": products, "agi": agi, "skipped": skipped, "replaced": replaced}


def build_records(region_ids, divisions):
    works = read_json(os.path.join(DATA_DIR, "works.json"))
    problems = []

    def inside(unit_id, ancestor_id):
        while unit_id:
            if unit_id == ancestor_id:
                return True
            unit_id = divisions[unit_id]["parent"]
        return False

    def check(records, label):
        for record in records:
            if record.get("region") not in region_ids:
                problems.append("%s %s: unknown region %r" % (label, record.get("id"), record.get("region")))
            for area in record.get("areas", []):
                if area not in divisions:
                    problems.append("%s %s: area %r is not in the divisions table" % (label, record.get("id"), area))
                elif not inside(area, record.get("region")):
                    problems.append("%s %s: area %r is outside its region %r" % (label, record.get("id"), area, record.get("region")))
            for ref in record.get("refs", []):
                if ref.get("w") not in works:
                    problems.append("%s %s: unknown work %r" % (label, record.get("id"), ref.get("w")))
            # An entry without a position is drawn as a hollow dot under its province's name, so
            # it must be placed at its province alone.
            if label != "dish" and not record.get("coord") and record.get("areas") != [record.get("region")]:
                problems.append("%s %s: no position, yet placed below its province" % (label, record.get("id")))
            # A dot moved toward a place the entry is named after must stay inside its areas.
            toward = record.get("toward")
            if toward and (toward not in divisions or not any(inside(toward, a) for a in record.get("areas", []))):
                problems.append("%s %s: its dot is moved toward %r, which is not inside its areas" % (label, record.get("id"), toward))
        ids = [r["id"] for r in records]
        if len(ids) != len(set(ids)):
            problems.append("%s: duplicate ids" % label)
        return records

    def slim(records, fields):
        return [{key: record[key] for key in fields if key in record} for record in records]

    found = read_records(problems)
    dishes = check(found["dishes"], "dish")
    heritage = check(found["heritage"], "heritage")
    for key in RECORD_KEYS:
        for record in found[key]:
            problems.extend(kinds.check_cuisines(record, key) + (kinds.check(record, key) if key != "dishes" else []))
    grouped = mark_groups(heritage, "heritage", problems)
    link_split(heritage)
    farm = check(found["farm"], "farm")
    grouped += mark_groups(farm, "farm", problems)
    products, skipped, replaced = found["products"], found["skipped"], found["replaced"]
    check(products, "product")
    grouped += mark_groups(products, "product", problems)
    # A GI product that is also an Agri-GI is drawn and listed as a product, and counts in both.
    for record in products:
        if record.get("agi"):
            record["dual"] = True
    # "since" is the year of the notice a product was read from. Where the notice's remark says
    # it replaces or repeals an earlier notice and gives that notice's year, "earlier" holds it: the earliest
    # year the sources in hand give for the product, together with the years of an agricultural
    # product geographical indication it is and of an origin mark it was. Lists show it in place of the notice's year, and an
    # entry's page leads with it. Worked out before the collections, whose rows carry it.
    # Where a product that is also an Agri-GI was one before the other, the later year is kept:
    # "gi_since", the year one that was an Agri-GI first became a geographical indication product,
    # or "agi_since", the year one that was a geographical indication product first became an
    # Agri-GI. With the time axis on, it is the first alone until then.
    for record in products:
        remark = record.get("remark", "")
        noticed = [int(year) for year in re.findall(r"(\d{4})年", remark)] if "代替" in remark or "废止" in remark else []
        noticed = [year for year in noticed + record.get("mark", [])[:1] if 1995 <= year < record["since"]]
        registered = [agi["year"] for agi in record.get("agi", []) if agi.get("year")]
        years = noticed + [year for year in registered if 1995 <= year < record["since"]]
        if years:
            record["earlier"] = min(years)
        became = min(noticed + [record["since"]])
        if registered and min(registered) < became:
            record["gi_since"] = became
        elif registered and min(registered) > became:
            record["agi_since"] = min(registered)
    agi = check(found["agi"], "agi")
    titles = {record["title"] for record in products}
    for record in agi:
        if record["title"] in titles:
            problems.append("agi %s: %s is also a GI product, but not joined to it in data/agi.json" % (record["id"], record["title"]))
    lists, collections, members, kind_rows, cuisines, areas, place_cuisines, used_by = build_collections(heritage, farm, products, agi, dishes, works, divisions, problems)
    related = link_related({"heritage": heritage, "farm": farm, "products": products, "agi": agi, "dishes": dishes}, problems)

    indicators = read_json(os.path.join(DATA_DIR, "indicators.json"))
    width = len(indicators["columns"])
    for rid, row in indicators["rows"].items():
        if rid not in region_ids:
            problems.append("indicators: unknown region %r" % rid)
        if len(row) != width:
            problems.append("indicators %s: %d values for %d columns" % (rid, len(row), width))
    for ref in indicators.get("refs", []):
        if ref.get("w") not in works:
            problems.append("indicators: unknown work %r" % ref.get("w"))

    # Food supply per person, from food balance sheets: the mainland, Hong Kong, Macau and Taiwan
    # side by side, and Taiwan's own sheet. Shown in the panel only, never as shading.
    supply = {}
    for name, path in (("compared", "supply.json"), ("taiwan", "supply_taiwan.json")):
        table = read_json(os.path.join(DATA_DIR, path))
        for area, row in table["areas"].items():
            if area != "mainland" and area not in region_ids:
                problems.append("%s: unknown region %r" % (path, area))
            if len(row) != len(table["columns"]):
                problems.append("%s %s: %d values for %d columns" % (path, area, len(row), len(table["columns"])))
        for ref in table.get("refs", []):
            if ref.get("w") not in works:
                problems.append("%s: unknown work %r" % (path, ref.get("w")))
        supply[name] = table

    # A record from a source written in Traditional Chinese keeps that wording under "hant",
    # field by field. It is shown as it stands, like the official names of places.
    official = {}
    for record in heritage + products:
        for field, text in record.get("hant", {}).items():
            if official.setdefault(record[field], text) != text:
                problems.append("%s: %s is written both %s and %s in Traditional Chinese" % (record["id"], record[field], official[record[field]], text))
    # "own" is the title in the source's script where that is not the Simplified title, for the
    # name in an entry's address. "unused" marks a stated position that was set aside.
    #
    # Lists show who an entry is filed under only where that says more than its place does.
    # "body" marks a heritage entry filed under an organisation: the register's field holds either
    # that or a plain place, and a place ends in the word for a kind of unit. "gov" marks a
    # product whose applicant is the government (in Taiwan, the office) of a unit the product is
    # placed in, which the place already says.
    from divisions import Divisions
    table = Divisions()
    for record in heritage:
        if record.get("place") and not re.search(r"[省市县区州盟旗]$", record["place"]):
            record["body"] = True
    for record in products + agi:
        named = re.match(r"(.+?)(人民政府|政府|公所)$", record.get("applicant", record.get("holder", "")))
        if named and set(table.locate(named.group(1), record["region"])) & set(record["areas"]):
            record["gov"] = True
    for record in heritage + products + agi:
        own = record.get("hant", {}).get("title")
        if own and own != record["title"]:
            record["own"] = own
        if "stated_not_used" in record:
            record["unused"] = True
    # A short introduction for an entry, written for this map: {record id: {"en", "zh", "refs"}}.
    intros_path = os.path.join(DATA_DIR, "intros.json")
    intros = read_json(intros_path).get("intros", {}) if os.path.exists(intros_path) else {}
    details, known = {}, set()
    for record in dishes + heritage + products + agi + farm:
        known.add(record["id"])
        found = {key: record[key] for key in DETAIL_FIELDS if record.get(key)}
        if record["id"] in intros:
            found["intro"] = intros[record["id"]]
        if found:
            details.setdefault(record["region"], {})[record["id"]] = found
    # English names of entries, for their pages in the English interface and for search, and the
    # pinyin of every entry's name, for search. A name that is official, or built on part, names
    # its source; the page adds it to the entry's sources.
    # A product's other names (an AGI's, an earlier notice's) have them too, by the id of the
    # record they come from, for search only. So does a register item with a page of its own, by
    # its id; its English name goes on its page, and its source joins the page's sources.
    by_id = {record["id"]: record for record in dishes + heritage + products + agi + farm}
    register_items = {cid: element for cid, element in collections.items() if element.get("number")}
    other_names = {other["id"]: record for record in dishes + products for other in record.get("other_names", [])}
    english = read_json(os.path.join(DATA_DIR, "english_names.json"))["names"]
    for rid, name in english.items():
        record = by_id.get(rid)
        item = register_items.get(rid)
        if not record and not item and rid not in other_names:
            problems.append("english_names: no entry %r" % rid)
            continue
        if name.get("kind") not in ENGLISH_KINDS:
            problems.append("english_names %s: unknown kind %r" % (rid, name.get("kind")))
        if not name.get("en") or HAN.search(name["en"]):
            problems.append("english_names %s: needs an English name, without Chinese" % rid)
        if name.get("kind") in ("official", "partial") and name.get("w") not in works:
            problems.append("english_names %s: unknown work %r" % (rid, name.get("w")))
        if (name.get("kind") == "partial") != bool(name.get("part")):
            problems.append("english_names %s: a name built on part, and only such a name, gives that part" % rid)
        if name.get("kind") != "translated" and not record and not item:
            problems.append("english_names %s: another name of a product has only a translation" % rid)
        if "also" in name and (not record or not name["also"] or any(not one or HAN.search(one) or fold(one) in fold(name["en"]) for one in name["also"])):
            problems.append("english_names %s: also is for an entry, a list of other English names its own does not hold" % rid)
        if record:
            details.setdefault(record["region"], {}).setdefault(rid, {})["english"] = {key: value for key, value in name.items() if key != "also"}
        if item:
            item["english"] = {key: name[key] for key in ("en", "kind") if name.get(key)}
            if name.get("w") and name["w"] not in item["sources"]:
                item["sources"].append(name["w"])
    for rid in sorted(set(register_items) - set(english)):
        problems.append("english_names: no English name for the register item %s (%s)" % (rid, register_items[rid]["zh"]))
    for record in dishes + heritage + products + farm:
        group = record.get("group")
        if group and group != record["id"] and english.get(group, {}).get("en") != english.get(record["id"], {}).get("en"):
            problems.append("english_names %s: the places of one entry have different English names" % record["id"])
    title_pinyin = read_json(os.path.join(DATA_DIR, "title_pinyin.json"))
    pinyin, pinyin_also = title_pinyin["pinyin"], title_pinyin.get("also", {})
    for rid, reading in pinyin.items():
        if rid not in by_id and rid not in other_names and rid not in register_items:
            problems.append("title_pinyin: no entry %r" % rid)
        if not isinstance(reading, str) or not SYLLABLES.fullmatch(reading):
            problems.append("title_pinyin %s: %r is not one reading in toneless syllables" % (rid, reading))
    for rid in sorted(set(other_names) - set(pinyin)):
        problems.append("title_pinyin: no reading for %s, another name of %s" % (rid, other_names[rid]["title"]))
    for rid in sorted(set(register_items) - set(pinyin)):
        problems.append("title_pinyin: no reading for the register item %s (%s)" % (rid, register_items[rid]["zh"]))
    # Other readings of a name, searched as well as its reading.
    for rid, others in pinyin_also.items():
        if rid not in pinyin:
            problems.append("title_pinyin: other readings for %r, which has no reading" % rid)
        elif problem_with_also(others, pinyin[rid]):
            problems.append("title_pinyin %s: other readings %r %s" % (rid, others, problem_with_also(others, pinyin[rid])))
    sort_names = check_kind_names(problems)
    for rid, intro in intros.items():
        if rid not in known:
            problems.append("intros: no entry %r" % rid)
        if not intro.get("en") or not intro.get("zh") or not intro.get("refs"):
            problems.append("intros %s: needs en, zh and refs" % rid)
        for ref in intro.get("refs", []):
            if ref.get("w") not in works:
                problems.append("intros %s: unknown work %r" % (rid, ref.get("w")))
    # The fields of records whose source writes them in Traditional Chinese, as written there, for
    # the English interface: {record id: {field: text}}.
    # Their source locators are written here in Simplified; main() adds them converted, so the
    # English interface shows "where in the source" in the source's own script too.
    as_written = {}
    for record in heritage + products:
        fields = {k: v for k, v in record.get("hant", {}).items() if v != record.get(k)}
        if record.get("hant"):
            fields["refs"] = [dict(ref) for ref in record.get("refs", [])]
        if fields:
            as_written[record["id"]] = fields
    by_key = {"dishes": dishes, "heritage": heritage, "farm": farm, "products": products, "agi": agi}
    works = order_works(works, [by_key[key] for key in RECORD_KEYS], english, indicators, supply, cuisines)
    data = {
        "official": official,
        "as_written": as_written,
        "details": details,
        "english": english,
        "pinyin": pinyin,
        "pinyin_also": pinyin_also,
        "sort_names": sort_names,
        # An entry's other names, for search only: {record id: [{"id", "title"}, ...]}.
        "other_names": {record["id"]: record["other_names"] for record in dishes + products if record.get("other_names")},
        "works": works,
        "dishes": slim(dishes, PAGE_FIELDS["dishes"]),
        "heritage": merge_places(heritage, PAGE_FIELDS["heritage"], details, problems),
        "products": merge_places(products, PAGE_FIELDS["products"], details, problems),
        "agi": merge_places(agi, PAGE_FIELDS["agi"], details, problems),
        "farm": merge_places(farm, PAGE_FIELDS["farm"], details, problems),
        "indicators": indicators,
        "supply": supply,
        "lists": lists,
        "collections": collections,
        "members": members,
        "kind_rows": kind_rows,
        "cuisines": cuisines,
        "areas": areas,
        "place_cuisines": place_cuisines,
        "related_links": related,
    }
    for key in RECORD_KEYS:
        for entry in data[key]:
            if entry["id"] in used_by:
                entry["usedBy"] = used_by.pop(entry["id"])  # the cuisines it is an ingredient of
    problems += ["cuisines: the ingredient %s has no page" % rid for rid in used_by]
    add_former_ids(data, problems)
    return data, problems, skipped, replaced, grouped


def add_former_ids(data, problems):
    """Give each entry the ids its records had before (data/overrides/former-ids.json) as "was",
    so an address that still names one opens the entry. A former id must be no record's id now,
    or the address could open the wrong entry."""
    former = read_json(os.path.join(DATA_DIR, "overrides", "former-ids.json"))["ids"]
    owner = {}
    for key in RECORD_KEYS:
        for entry in data[key]:
            for one in [entry] + entry.get("parts", []):
                owner[one["id"]] = entry
    for old, new in sorted(former.items()):
        if old in owner:
            problems.append("former-ids: %s is a record's id again" % old)
        elif new not in owner:
            problems.append("former-ids: %s names %s, which is no record's id" % (old, new))
        else:
            owner[new].setdefault("was", []).append(old)


def order_works(works, categories, english, indicators, supply, cuisines):
    """The sources in the order the home panel lists them: by the category whose entries cite them
    most (in their refs or their English names), in the order the map lists the categories
    (dishes, heritage, farm heritage, GI products, Agri-GIs), a source that only the cuisines' pages
    cite standing with those of the dishes, so that the cookbooks stay together; then those behind what people eat;
    then the rest (boundaries, place names, pinyin). Within each, data/works.json's order, which
    the file keeps as it is.
    """
    cites = {}
    for rank, records in enumerate(categories):
        for record in records:
            cited = {ref["w"] for ref in record.get("refs", [])}
            name = english.get(record["id"]) or {}
            if name.get("w"):
                cited.add(name["w"])
            for w in cited:
                tally = cites.setdefault(w, {})
                tally[rank] = tally.get(rank, 0) + 1
    for page in cuisines["facts"].values():
        for ref in page.get("refs", []):
            cites.setdefault(ref["w"], {RECORD_KEYS.index("dishes"): 1})
    eat = {ref["w"] for ref in indicators.get("refs", [])}
    for table in supply.values():
        eat |= {ref["w"] for ref in table.get("refs", [])}

    def rank_of(w):
        if w in cites:
            return min(cites[w], key=lambda rank: (-cites[w][rank], rank))
        return len(categories) if w in eat else len(categories) + 1

    position = {w: i for i, w in enumerate(works)}
    return {w: works[w] for w in sorted(works, key=lambda w: (rank_of(w), position[w]))}


# The national register of intangible cultural heritage, whose items with several entries have a page.
REGISTER = "ich-national"


def build_collections(heritage, farm, products, agi, dishes, works, divisions, problems):
    """Collections of entries with a page of their own (data/collections.json), such as an element
    on UNESCO's Representative List or China's sites on FAO's GIAHS list, and the international
    lists they are on.

    A collection names its parts by register item (heritage: every record of a listed item is a
    member), by site (farm heritage: each site with its year and the ids of its records) or by name
    (an agreement's names, each with the ids of the GI products or Agri-GIs it is). Every
    member gains the collection's id in "collections" and a ref to the collection's work, so its
    page names the source. Returns what every page needs (the lists, and the collections with their
    counts of entries, and their sites), and the members of each collection, one row for each
    entry, with its dot, for the file a collection's own page loads. An entry with several places
    (a group) has a dot for each in "parts", with that place and year; its row joins the places and
    gives the earliest year.
    """
    source = read_json(os.path.join(DATA_DIR, "collections.json"))
    english = read_json(os.path.join(DATA_DIR, "english_names.json"))["names"]
    farm_by_id = {record["id"]: record for record in farm}
    gi_by_id = {record["id"]: record for record in products + agi}
    agi_ids = {record["id"] for record in agi}
    def member_rows(found):
        """One row for each entry of `found`, with its dot, sorted by province."""
        rows, by_group = [], {}
        for record in found:
            # Where it is, below its province, as the lists say it: 丽水市缙云县, several places
            # joined by 、. Empty for an entry placed at its province only.
            # For an entry from a source written in Traditional Chinese, the places as written there
            # too ("where_hant"), which main() moves into the English interface's table of such texts.
            places, places_hant = [], []
            for area in record.get("areas", []):
                names, names_hant = [], []
                at = area
                while at and at != record["region"]:
                    names.insert(0, divisions[at]["name"])
                    names_hant.insert(0, divisions[at].get("hant") or divisions[at]["name"])
                    at = divisions[at]["parent"]
                if names:
                    places.append("".join(names))
                    places_hant.append("".join(names_hant))
            one = {"id": record["id"]}
            for key, value in (("where", "、".join(places)), ("since", record.get("since")), ("earlier", record.get("earlier")),
                               ("gi_since", record.get("gi_since")), ("agi_since", record.get("agi_since")),
                               ("coord", record.get("coord")), ("approx", record.get("approx"))):
                if value:
                    one[key] = value
            if record.get("hant") and places_hant != places:
                one["where_hant"] = "、".join(places_hant)
            group = record.get("group")
            row = by_group.get(group)
            if row is None:
                row = {"id": group or record["id"], "title": record["title"], "region": record["region"]}
                row.update({key: record[key] for key in ("kinds", "farmingWays", "cuisines") if record.get(key)})
                # A member of another category than the collection's, drawn in its own colour.
                if record["id"] in agi_ids:
                    row["layer"] = "agi"
                # A product that is also an Agri-GI, shown by either switch.
                if record.get("dual"):
                    row["dual"] = True
                rows.append(row)
            if group:
                by_group[group] = row
                row.setdefault("parts", []).append(one)
            else:
                row.update(one)
        for row in by_group.values():
            row["parts"].sort(key=lambda one: one["id"])
            where = "、".join(one["where"] for one in row["parts"] if one.get("where"))
            if any(one.get("where_hant") for one in row["parts"]):
                row["where_hant"] = "、".join(one.get("where_hant") or one["where"] for one in row["parts"] if one.get("where"))
            years = [one["since"] for one in row["parts"] if one.get("since")]
            row.update({key: value for key, value in (("where", where), ("since", min(years) if years else None)) if value})
        rows.sort(key=lambda row: (row["region"], row["id"]))
        return rows

    def tag_rows(rows, found):
        """Give each row the international collections its entry is in, for its tags."""
        by_id = {record["id"]: record for record in found}
        for row in rows:
            record = by_id.get(row["id"]) or next((one for one in found if one.get("group") == row["id"]), None)
            if record and record.get("collections"):
                row["collections"] = list(record["collections"])
        return rows

    lists, elements, members = {}, {}, {}
    for key, value in source["lists"].items():
        if not value.get("en") or not value.get("zh") or not value.get("tag", {}).get("en") or not value["tag"].get("zh"):
            problems.append("collections: list %s needs en, zh and a tag in both" % key)
        lists[key] = {"en": value.get("en"), "zh": value.get("zh"), "tag": value.get("tag")}
    for eid, element in source["collections"].items():
        if element.get("list") not in lists:
            problems.append("collection %s: unknown list %r" % (eid, element.get("list")))
        if element.get("work") not in works:
            problems.append("collection %s: unknown work %r" % (eid, element.get("work")))
        absent = element.get("absent", {})
        sites = element.get("sites")
        annex_names = element.get("names")
        found = []
        if annex_names is not None:
            # By name: the records each name of the agreement is, each under one name only.
            layer = "products"
            seen = set()
            for key, name in annex_names.items():
                if not name.get("zh") or not name.get("en") or not name.get("members"):
                    problems.append("collection %s: name %s needs zh, en and members" % (eid, key))
                for rid in name.get("members", []):
                    if rid in seen:
                        problems.append("collection %s: %s is under more than one name" % (eid, rid))
                    elif rid not in gi_by_id:
                        problems.append("collection %s: name %s names %s, which is not a GI product or Agri-GI on the map" % (eid, key, rid))
                    else:
                        found.append(gi_by_id[rid])
                    seen.add(rid)
            for key, value in absent.items():
                if key in annex_names or value.get("reason") not in ("mark", "nonfood") or not value.get("title"):
                    problems.append("collection %s: absent name %s needs a title and a known reason, and no members" % (eid, key))
        elif sites is not None:
            # By site: the records named, each in one site only.
            layer = "farm"
            seen = set()
            for key, site in sites.items():
                if not site.get("en") or not site.get("zh") or not isinstance(site.get("year"), int) or not site.get("members"):
                    problems.append("collection %s: site %s needs en, zh, a year and members" % (eid, key))
                for rid in site.get("members", []):
                    if rid in seen:
                        problems.append("collection %s: %s is in more than one site" % (eid, rid))
                    elif rid not in farm_by_id:
                        problems.append("collection %s: site %s names %s, which is not a farm heritage record" % (eid, key, rid))
                    else:
                        found.append(farm_by_id[rid])
                    seen.add(rid)
        else:
            layer = "heritage"
            for item in element["items"]:
                hits = [r for r in heritage if any(ref.get("w") == element["register"] and ref.get("loc") == item for ref in r.get("refs", []))]
                if item in absent and hits:
                    problems.append("collection %s: %s is listed as absent but has %d records" % (eid, item, len(hits)))
                elif item not in absent and not hits:
                    problems.append("collection %s: no record of %s; list it under absent with the reason" % (eid, item))
                found += hits
            for item in absent:
                if item not in element["items"]:
                    problems.append("collection %s: absent item %s is not among its items" % (eid, item))
        if len(found) != element["members"]:
            problems.append("collection %s: %d members found, %d expected; check the new ones and set members" % (eid, len(found), element["members"]))
        for record in found:
            record.setdefault("collections", []).append(eid)
            if not any(ref.get("w") == element["work"] for ref in record["refs"]):
                record["refs"] = record["refs"] + [{"w": element["work"]}]
        rows = member_rows(found)
        members[eid] = {"members": rows, "absent": [dict(value, loc=item) for item, value in absent.items()]}
        if annex_names is not None:
            for part in members[eid]["absent"]:
                part["annex"], part["n"] = part.pop("loc").split("-")
                part["n"] = int(part["n"])
        # The sources a collection's page names: its own, then the registers its members are on.
        registers = [element["register"]] if element.get("register") else sorted({ref["w"] for record in found for ref in record["refs"] if ref["w"] != element["work"]})
        out = {
            "list": element["list"], "en": element["en"], "zh": element["zh"], "by": element["by"], "work": element["work"],
            "sources": [element["work"]] + registers, "layer": layer,
            "count": len(rows), "provinces": len({row["region"] for row in rows}),
        }
        if annex_names is not None:
            # Each member's name in the agreement, its annex and number, for its page.
            out.update({
                "year": element["year"], "signed": element["signed"],
                "names": {key: {"zh": name["zh"], "members": name["members"]} for key, name in annex_names.items()},
                "annexes": dict(collections.Counter(key.split("-")[0] for key in annex_names)),
                "absent": len(absent),
            })
        elif sites is not None:
            years = [site["year"] for site in sites.values() if isinstance(site.get("year"), int)]
            out.update({
                "year": min(years) if years else None, "to": max(years) if years else None,
                "sites": {key: {k: v for k, v in (("en", site.get("en")), ("zh", site.get("zh")), ("year", site.get("year")), ("members", site.get("members", []))) if v}
                          for key, site in sites.items()},
                # The entries of a site that is more than one entry, which each of their pages names
                # and links to, though they may be in provinces not yet loaded: name, English name
                # and province.
                "partners": {rid: {"title": farm_by_id[rid]["title"], "en": english.get(rid, {}).get("en", ""), "region": farm_by_id[rid]["region"]}
                             for site in sites.values() if len(site.get("members", [])) > 1
                             for rid in site["members"] if rid in farm_by_id},
            })
        else:
            out.update({"year": element["year"], "decision": element["decision"], "items": len(element["items"]) - len(absent)})
        elements[eid] = out

    # A national register item with two or more entries on the map has a page too, with the id its
    # entries' ids start with (heritage:VIII-148), and its number as the register writes it (Ⅷ-148),
    # the entries' "Where in the source". The register
    # lists an item once and adds later places under it, each as 项目（其名）; the item is named by
    # the name before the brackets in its latest listing. Its entries carry no "collections" and
    # no tag, as it is not an international list. "items" in data/collections.json gives the parts
    # of an item that are not on the map.
    by_number = {}
    for record in heritage:
        number = next((ref["loc"] for ref in record.get("refs", []) if ref.get("w") == REGISTER and ref.get("loc")), None)
        if number:
            by_number.setdefault(number, []).append(record)
    items, items_seen = source.get("items", {}), set()
    for number, found in sorted(by_number.items()):
        ids = {":".join(record["id"].split(":")[:2]) for record in found}
        if len(ids) != 1:
            problems.append("collections: item %s has entries with ids of %s" % (number, ", ".join(sorted(ids))))
            continue
        iid = ids.pop()
        rows = member_rows(found)
        if len(rows) < 2:
            if number in items:
                problems.append("collections: item %s has fewer than two entries on the map, so no page" % number)
            continue
        latest = max(found, key=lambda record: (record.get("since") or 0, record["id"]))
        name = re.sub(r"（.*$", "", latest["title"])
        for row in rows:
            part = re.fullmatch(re.escape(name) + r"（(.+)）", row["title"])
            if part:
                row["part"] = part.group(1)
        absent = items.get(number, {}).get("absent", [])
        for one in absent:
            if not one.get("title") or not one.get("by") or not isinstance(one.get("since"), int):
                problems.append("collections: a part of item %s not on the map needs a title, by and since" % number)
        years = sorted({row["since"] for row in rows if row.get("since")} | {one.get("since") for one in absent if one.get("since")})
        category = re.match(r"[ⅦⅧⅨⅩ]", number)
        if not category:
            problems.append("collections: item %s is in a category with no name in the text table" % number)
        # The international collections the item is part of: those all its entries are in, which
        # its page names as their pages do. An element names whole register items, so an item is
        # wholly in one or not at all.
        shared = set.intersection(*(set(record.get("collections", [])) for record in found))
        partly = set().union(*(set(record.get("collections", [])) for record in found)) - shared
        if partly:
            problems.append("collections: only some entries of item %s are in %s" % (number, ", ".join(sorted(partly))))
        elements[iid] = {
            "number": number, "zh": name, "category": "ⅦⅧⅨⅩ".index(category.group(0)) + 7 if category else None,
            "years": years, "sources": [REGISTER] + [elements[cid]["work"] for cid in sorted(shared)], "layer": "heritage",
            "count": len(rows), "provinces": len({row["region"] for row in rows}),
        }
        if shared:
            elements[iid]["collections"] = sorted(shared)
        # What the item is, for its page and its row in the overview: the kind or way of farming
        # all its entries share, else the family their kinds share (Prepared foods), else the kinds
        # themselves, most entries first. An item of several families is named so in
        # data/collections.json, with the reason, because an entry of another family than its
        # item's is most often one sorted wrongly. Where its entries differ, its page gives each
        # entry's.
        sorts = collections.Counter((tuple(row.get("kinds", [])), tuple(row.get("farmingWays", []))) for row in rows)
        counts = collections.Counter(kind for row in rows for kind in row.get("kinds", []))
        families = {kinds.FAMILY_OF[kind] for kind in counts if kind in kinds.FAMILY_OF}
        declared = items.get(number, {}).get("kinds")
        if len(sorts) == 1:
            elements[iid].update({key: rows[0][key] for key in ("kinds", "farmingWays") if rows[0].get(key)})
            elements[iid]["alike"] = True
        elif len(families) == 1:
            elements[iid]["family"] = families.pop()
        else:
            elements[iid]["kinds"] = sorted(counts, key=lambda kind: (-counts[kind], kinds.KINDS.index(kind)))
            if not declared:
                problems.append("collections: item %s has entries of several families of kinds (%s): correct one, or give the reason under its \"kinds\" in data/collections.json"
                                % (number, ", ".join("%s %d" % (kind, n) for kind, n in counts.most_common())))
        if declared and "family" in elements[iid] or declared and "alike" in elements[iid]:
            problems.append("collections: item %s is given as of several families of kinds, but its entries are of one" % number)
        members[iid] = {"members": rows, "absent": absent}
        items_seen.add(number)
    for number in items:
        if number not in items_seen:
            problems.append("collections: item %s is not a register item with a page" % number)

    # Each batch of the farm heritage list has a page too, with the id its entries' ids start with
    # (farm:2 for farm:2-13), named in "batches" in data/collections.json.
    batches = source.get("batches", {})
    by_batch = {}
    for record in farm:
        by_batch.setdefault(record.get("batch"), []).append(record)
    for batch, found in sorted(by_batch.items(), key=lambda pair: pair[0] or 0):
        named = batches.get(str(batch))
        if not isinstance(batch, int) or not named or not named.get("zh") or not named.get("en") or not named.get("by") or named.get("work") not in works:
            problems.append("collections: farm heritage batch %r needs zh, en, by and a known work in batches" % batch)
            continue
        bid = "farm:%d" % batch
        if any(not record["id"].startswith(bid + "-") for record in found):
            problems.append("collections: batch %d has entries whose ids do not start with %s-" % (batch, bid))
        if any(not any(ref["w"] == named["work"] for ref in record["refs"]) for record in found):
            problems.append("collections: batch %d has entries that do not cite %s" % (batch, named["work"]))
        years = sorted({record.get("since") for record in found})
        if len(years) != 1 or not isinstance(years[0], int):
            problems.append("collections: batch %d has entries of the years %r" % (batch, years))
        rows = member_rows(found)
        # A batch is only partly on an international list, so each row names the lists its entry
        # is on, for its tag.
        tag_rows(rows, found)
        elements[bid] = {
            "batch": batch, "zh": named["zh"], "en": named["en"], "by": named["by"], "year": years[0],
            "sources": [named["work"]], "layer": "farm", "count": len(rows), "provinces": len({row["region"] for row in rows}),
        }
        members[bid] = {"members": rows, "absent": []}
    for key in batches:
        if not key.isdigit() or int(key) not in by_batch:
            problems.append("collections: batch %s has no entries" % key)

    # An overview of heritage and of farm heritage: their own collections (register items, batches)
    # and the entries in none, in the order of their sources' numbers, in a section for each
    # source; then the international collections with entries of the category, and how many.
    def number_key(number):
        roman, _, n = number.partition("-")
        return ("ⅦⅧⅨⅩ".index(roman) if roman in "ⅦⅧⅨⅩ" else 9, int(n) if n.isdigit() else 0)

    def single(record, layer, number=None):
        row = member_rows([record])[0]
        tag_rows([row], [record])
        if number:
            row["number"] = number
        return row

    national = []
    for number, found in sorted(by_number.items(), key=lambda pair: number_key(pair[0])):
        iid = ":".join(found[0]["id"].split(":")[:2])
        if iid in elements:
            national.append({"collection": iid})
        else:
            for row in tag_rows(member_rows(found), found):
                row["number"] = number
                national.append(row)
    regional = {"hk": [], "mo": [], "tw": []}
    for record in heritage:
        part = record["id"].split(":")[1]
        if part in regional:
            regional[part].append(record)
    heritage_sections = [{"key": "national", "rows": national}]
    for part, found in regional.items():
        if part == "hk":
            found.sort(key=lambda record: tuple(int(n) for n in record["id"].split(":")[2].split(".")))
        elif part == "mo":
            found.sort(key=lambda record: int(record["id"].split(":")[2]))
        else:
            found.sort(key=lambda record: record["id"])
        heritage_sections.append({"key": part, "rows": [single(record, "heritage", record["id"].split(":")[2] if part != "tw" else None) for record in found]})
    farm_sections = [{"key": "batches", "rows": [{"collection": "farm:%d" % batch} for batch in sorted(b for b in by_batch if isinstance(b, int)) if "farm:%d" % batch in elements]}]
    list_order = list(source["lists"])
    # The records in the order of the sections, so that the sources follow it too.
    heritage_order = [record for _, found in sorted(by_number.items(), key=lambda pair: number_key(pair[0])) for record in found] + [record for found in regional.values() for record in found]
    farm_order = sorted(farm, key=lambda record: (record.get("batch") or 0, record["id"]))
    for layer, sections, records in (("heritage", heritage_sections, heritage_order), ("farm", farm_sections, farm_order)):
        total = len({record.get("group") or record["id"] for record in records})
        # Each entry once, though an entry whose places were listed in two batches is in both.
        held = len({member["id"] for section in sections for row in section["rows"] if "collection" in row for member in members[row["collection"]]["members"]})
        singles = sum(1 for section in sections for row in section["rows"] if "collection" not in row)
        owned = sum(1 for section in sections for row in section["rows"] if "collection" in row)
        if held + singles != total:
            problems.append("collections: the overview of %s shows %d entries in collections and %d alone, not its %d" % (layer, held, singles, total))
        international = [{"collection": eid, "n": element["count"]} for eid, element in elements.items() if element.get("list") and element["layer"] == layer]
        international.sort(key=lambda row: (list_order.index(elements[row["collection"]]["list"]), elements[row["collection"]]["year"] or 0))
        sources = []
        for record in records:
            for ref in record["refs"]:
                if ref["w"] not in sources and not any(ref["w"] == elements[row["collection"]]["work"] for row in international):
                    sources.append(ref["w"])
        elements[layer] = {
            "overview": layer, "layer": layer, "count": total, "collections": owned, "held": held, "single": singles,
            "sources": sources,
        }
        members[layer] = {"sections": sections, "international": international}

    # The map sorts entries two ways, each with a page for every member and an overview of their
    # families: kinds of food, by what the food is, and ways of farming, by how it is produced.
    #
    # Each kind of food is a collection, kind:<number> (kind:1544 for Pears), with the kind in
    # `kind`; its page lists and rings its entries of every category that has kinds: heritage, GI
    # products and Agri-GIs. Its rows go in a file for each family (js/data/kinds/fruit.js), loaded
    # when a page of the family opens; each row names its entry's kinds, so a page takes its own.
    # `dual` counts the products that are also Agri-GIs, which `by` counts as products.
    #
    # Each way of farming is a collection, farming:<number> (farming:1, Terraces), with the way in
    # `farming`; its entries are the farm heritage systems and the heritage traditions of growing,
    # catching or gathering, which have ways of farming (`farmingWays`, as yet always one) in place
    # of kinds. Their rows go in one file (js/data/kinds/farming.js), loaded as a family's is.
    #
    # The overviews (overview=kind, overview=farming) give how many entries there are, how many
    # each member (kind or way) has, and how many each family (sector) has, counting an entry once
    # in a family even where it has two of its members.
    text = read_json(os.path.join(DATA_DIR, "text.json"))["text"]
    heritage_ids = {record.get("group") or record["id"] for record in heritage}
    year = lambda row: row.get("earlier") or row.get("since") or 9999
    kind_rows = {}

    def sort_pages(name, field, order, family_of, number_of, found_in, layer, layers, file_of):
        """The pages of one way of sorting: `name` the overview's id and the pages' prefix, `field`
        the records' list of members, `order` the members in the order of the list, `layer` the
        category a row is counted in when it is not heritage, and `file_of` the rows' file."""
        by_member = {}
        for found in found_in:
            for record in found:
                for member in record.get(field) or []:
                    if member in family_of:
                        by_member.setdefault(member, []).append(record)
        held = {}  # family -> its entries' ids
        files = {}  # file -> its rows by id
        for member in order:
            found = by_member.get(member)
            if not found:
                continue
            rows = tag_rows(member_rows(found), found)
            for row in rows:
                if row["id"] in heritage_ids:
                    row["layer"] = "heritage"
                elif layer == "farm":
                    row["layer"] = "farm"
            by_layer = collections.Counter(row.get("layer", layer) for row in rows)
            page = elements["%s:%d" % (name, number_of[member])] = {
                name: member, "zh": text["%s.%s" % (name, member)]["zh"], "layer": layer, "count": len(rows),
                "provinces": len({row["region"] for row in rows}),
                "by": {one: by_layer[one] for one in layers if by_layer[one]},
            }
            dual = sum(1 for row in rows if row.get("dual"))
            if dual:
                page["dual"] = dual
            own = files.setdefault(file_of(member), {})
            for row in rows:
                own.setdefault(row["id"], row)
            held.setdefault(family_of[member], set()).update(row["id"] for row in rows)
        for file, rows in files.items():
            kind_rows[file] = sorted(rows.values(), key=lambda row: (row["region"], year(row), row["id"]))
        elements[name] = {
            "overview": name, "count": len(set().union(*held.values())),
            "members": {member: elements["%s:%d" % (name, number_of[member])]["count"] for member in order if by_member.get(member)},
            "families": {family: len(held[family]) for family in dict.fromkeys(family_of.values()) if family in held},
        }

    sort_pages("kind", "kinds", kinds.KINDS, kinds.FAMILY_OF, kinds.NUMBER_OF, (heritage, products, agi),
               "products", ("heritage", "products", "agi"), lambda kind: kinds.FAMILY_OF[kind])
    sort_pages("farming", "farmingWays", kinds.FARMING, kinds.FARMING_FAMILY_OF, kinds.FARMING_NUMBER_OF, (heritage, farm),
               "farm", ("heritage", "farm"), lambda farming_way: "farming")
    pages, cuisines, areas, place_cuisines, used_by = build_cuisines(dishes, heritage, farm, products, agi, works, divisions, english_tags(divisions), lambda found: tag_rows(member_rows(found), found), problems)
    areas = build_areas(areas)
    elements.update(pages)
    # A kind the cuisines name has a page even with no entries, found by search but left out of the
    # overview and its counts; `cuisines` says its page also loads what they say of it.
    for kind, number in kinds.NUMBER_OF.items():
        pid = "kind:%d" % number
        if pid in cuisines["facts"]:
            elements.setdefault(pid, {"kind": kind, "zh": text["kind." + kind]["zh"], "layer": "products", "count": 0, "provinces": 0, "by": {}})["cuisines"] = True
    return lists, elements, members, kind_rows, cuisines, areas, place_cuisines, used_by


def build_areas(found):
    """What js/data/areas.js holds: the zones of the map by their cuisines, from cuisine_areas.zones(), with the
    lines between them written as other boundaries are, and each place's middle and surface for the names;
    and each province's cuisines."""
    zones = []
    for zone in found["zones"]:
        # A place: its middle in hundredths of a degree, and its surface in square kilometres (111.3 to a degree).
        units = [[x, y, round(twice / 2 * (0.1113 ** 2) * math.cos(math.radians(lat / SCALE)))] for x, y, twice, lat in zone["u"]]
        zones.append(dict({key: zone[key] for key in ("p", "w", "i", "r") if key in zone}, u=units))
    return {"scale": SCALE, "zones": zones, "lines": [encode_points(points) for points in found["lines"]], "sides": found["sides"], "provinces": found["provinces"]}


# The kinds of record, in the order the page lists them. The position of a kind in this list is
# also how the search index names it, so it must match RECORD_KEYS in js/app.js (dishes, then
# LAYERS); order_works() ranks the sources by it too.
RECORD_KEYS = ("dishes", "heritage", "farm", "products", "agi")


def record_file(region):
    return os.path.join(ROOT, "js", "data", "records", region.replace(":", "-") + ".js")


def build_record_files(data, region_ids, strings):
    """One file per province with that province's records. Returns ({path: text}, counts), and
    adds the Chinese texts in the files to `strings`.

    `region` is left out of each record, because the file it is in says which province it
    belongs to; the page puts it back. "cuisines" gives the cuisines of the province and the places in
    it, each only where they are not the same as those of the place it lies in.
    """
    groups = {region: {key: [] for key in RECORD_KEYS} for region in sorted(region_ids)}
    for key in RECORD_KEYS:
        for record in data[key]:
            groups[record["region"]][key].append({k: v for k, v in record.items() if k != "region"})
    outputs = {}
    for region, group in groups.items():
        # "own" is already in its source's script, so it is not among the texts to convert.
        chinese_strings({key: [{k: v for k, v in record.items() if k != "own"} for record in records]
                         for key, records in group.items()}, strings)
        body = json.dumps(dict(group, cuisines=data["place_cuisines"].get(region, {})), ensure_ascii=False, separators=(",", ":"))
        outputs[record_file(region)] = (
            "/* Generated by scripts/build.py. Do not edit; edit data/ and rebuild. */\n"
            "(window.FOODMAP_RECORDS=window.FOODMAP_RECORDS||{})[%s]=%s;\n" % (json.dumps(region), body))
    # An Agri-GI's count takes in the GI products that are also Agri-GIs ("dual"), as its
    # switch shows them; "dual" says how many, so a total can count each entry once.
    counts = {}
    for region, group in groups.items():
        dual = sum(1 for record in group["products"] if record.get("dual"))
        counts[region] = {key: len(group[key]) + (dual if key == "agi" else 0) for key in RECORD_KEYS}
        if dual:
            counts[region]["dual"] = dual
    return outputs, counts


def detail_file(region, language=None):
    parts = [ROOT, "js", "data", "details"] + ([language] if language else []) + [region.replace(":", "-") + ".js"]
    return os.path.join(*parts)


def build_detail_files(details, converters):
    """One file per province with what the entries' own pages show: {path: text}.

    The texts are long and made of running words, so they are not put through the page's table
    of names. A converted language gets files of its own, converted here.
    """
    def converted(value, converter):
        if isinstance(value, str):
            return converter.convert(value)
        if isinstance(value, list):
            return [converted(item, converter) for item in value]
        if isinstance(value, dict):
            return {k: (v if k in AS_WRITTEN or k in ("en", "w") else converted(v, converter)) for k, v in value.items()}
        return value

    outputs = {}
    for language, converter in [(None, None)] + sorted(converters.items()):
        for region, found in sorted(details.items()):
            if converter:
                # The entry's English name (data/english_names.json) is shown in every interface
                # where it is official, and otherwise in the English one alone.
                found = {rid: {k: v for k, v in more.items() if k != "english" or v.get("kind") == "official"} for rid, more in found.items()}
                found = {rid: more for rid, more in found.items() if more}
                if not found:
                    continue
            value = converted(found, converter) if converter else found
            body = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            outputs[detail_file(region, language)] = (
                "/* Generated by scripts/build.py. Do not edit; edit data/ and rebuild. */\n"
                "(window.FOODMAP_DETAILS=window.FOODMAP_DETAILS||{})[%s]=%s;\n" % (json.dumps(region), body))
    return outputs


def brush_outlines():
    """
    For each of the eight great cuisines, the outlines in data/brush.json of its name's characters without 菜.
    Given by cuisine, not by character, as the page's names may be Traditional and these are Simplified.
    """
    outlines = read_json(os.path.join(DATA_DIR, "brush.json"))["characters"]
    text = read_json(os.path.join(DATA_DIR, "text.json"))["text"]
    names = {cuisine: re.sub("菜$", "", text["cuisine." + cuisine]["zh"]) for cuisine in kinds.CUISINE_EIGHT}
    fail_on(["data/brush.json has no outline for %s in the name of the cuisine %s" % (character, cuisine)
             for cuisine, name in names.items() for character in name if character not in outlines])
    return {cuisine: [outlines[character] for character in name] for cuisine, name in names.items()}


def build_dots(data):
    """Where every entry is, and nothing else: {province id: {kind: [lon, lat, lon, ...],
    "wide": {kind: n}}}, where "wide" counts the entries placed at the province alone. The GI
    products that are also Agri-GIs are under "dual", as either switch shows them.

    The page draws these as small quiet dots in the provinces that are not open, so the whole
    map shows where entries lie before any province's records have been fetched; the entries
    placed at a province alone get one dot for each kind, under the province's name. Two decimal
    places, about a kilometre, is finer than a dot at that scale.
    """
    dots = {}
    for kind in RECORD_KEYS[1:]:
        for entry in data[kind]:
            own = dots.setdefault(entry["region"], {})
            key = "dual" if entry.get("dual") else kind
            for record in entry.get("parts") or [entry]:  # an entry with several places has a dot for each
                if record.get("coord"):
                    own.setdefault(key, []).extend([round(record["coord"][0], 2), round(record["coord"][1], 2)])
                else:
                    wide = own.setdefault("wide", {})
                    wide[key] = wide.get(key, 0) + 1
    return dots


# The interfaces that show names from Traditional sources as their sources write them, and not
# in the script of the interface. The Chinese interfaces keep to one script each.
AS_WRITTEN_LANGUAGES = ("en",)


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


SYLLABLES = re.compile(r"[a-zü]+( [a-zü]+)*")


def problem_with_also(others, reading):
    """What is wrong with `others`, the other readings of a name whose reading is `reading`, or ""."""
    if not isinstance(others, list) or not others:
        return "are not a list"
    if not all(isinstance(one, str) and SYLLABLES.fullmatch(one) for one in others):
        return "are not toneless syllables"
    if len(set(others)) != len(others) or reading in others:
        return "repeat a reading"
    return ""


def fold(text):
    """A name as search compares it, as fold() in js/app.js does for letters: lower case, without
    accents, spaces, apostrophes, full stops, hyphens or quotation marks, and v as u. The two must change together:
    build_search leaves out a name that folds to the place's English name here, which search must
    then find by that English name."""
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(char for char in text if not unicodedata.combining(char))
    return re.sub(r"[\s'’.\-\"“”‘「」『』]", "", text.replace("v", "u"))


def build_search(data, divisions):
    """What the search box looks through: every place and every title.

    provinces {province id: [other names to match]}: the pinyin of its name, and so on, as for
             places. The page has the provinces' own names and English names already.
    places   [id, name, depth, English name, tag, [other names to match]] for every place below
             province level, in the order of the divisions table, so the unit a third-level place
             belongs to is the nearest second-level row above it. The English name and its tag
             (see english_tags) are shown in the English interface, "" if there is none. The other
             names are matched but never shown: names it had before, the pinyin of the name and any
             other readings of it, and old romanizations and old names (Pe-king, Amoy, Canton). One
             that search would compare as the place's English name is left out, as the English name
             already finds the place the same way (唐山市 Tangshan has no "tang shan").
    records  {province id: [[title, kind, id, other ids, English name, pinyin, English kind], ...]}, where kind
             is a position in RECORD_KEYS, and empty fields at the end are left out. The page also
             looks here for the province of an entry named in the address. "other ids" are those of
             the other places of an entry with several, and the entry's former ids ("was"),
             which an address may name too ("" for most). Then its English name, matched in every interface and shown only in the English
             one, beside a result it matched, and the pinyin of its title, the syllables run
             together (a list, its reading first, where the name is also searched by other
             readings), matched but never shown. "English kind" is how the English name stands, a
             position in englishKinds (ENGLISH_KINDS), left out for a translation, the commonest:
             the Chinese interfaces show an official one too, beside a result it matched.
             Then the product's other names, [[name, English name, pinyin], ...]: an AGI's name and
             an earlier notice's, where it differs from the title and is not part of it. Each is
             matched and shown beside a result it matched; the English name (a translation) only
             in the English interface.
    items    [[id, name, number, English name, pinyin, English kind], ...]: the national register
             items with a page of their own, matched as records are; a result opens the item's page.
    sorts    {"kind": rows, "farming": rows, "cuisine": rows}: the kinds of food, the ways of
             farming, and the cuisines and their branches, with a page,
             each row [id, kind or way ..., name, English name, pinyin, [[other name, its pinyin],
             ...], [other English names], [English forms], [[narrower food, its pinyin, [English
             names]], ...]], named as in data/kind_names.json (see
             check_kind_names); a result opens the page.
    """
    tags = english_tags(divisions)
    provinces, places = {}, []
    for unit in divisions.values():
        other = unit.get("was", []) + ([unit["pinyin"]] if unit.get("pinyin") else []) + unit.get("also", []) + unit.get("old", [])
        if unit.get("en"):
            other = [name for name in other if fold(name) != fold(unit["en"])]
        if unit["depth"] == 1:
            provinces[unit["id"]] = other
            continue
        places.append([unit["id"], unit["name"], unit["depth"], unit.get("en", ""), tags.get(unit["id"], ""), other])
    records = {}
    for index, key in enumerate(RECORD_KEYS):
        for record in data[key]:
            rid = record["id"]
            others = [part["id"] for part in record.get("parts", []) if part["id"] != rid] + record.get("was", []) or ""
            english = data["english"].get(rid, {}).get("en", "")
            readings = [one.replace(" ", "") for one in [data["pinyin"].get(rid, "")] + data["pinyin_also"].get(rid, [])]
            run = readings if len(readings) > 1 else readings[0]
            kind = data["english"].get(rid, {}).get("kind", "translated")
            row = [record["title"], index, rid, others, english, run, "" if kind == "translated" else ENGLISH_KINDS.index(kind)]
            also = []
            for other in data["other_names"].get(rid, []):
                if other["title"] in record["title"] or other["title"] in [name[0] for name in also]:
                    continue
                readings = [one.replace(" ", "") for one in [data["pinyin"].get(other["id"], "")] + data["pinyin_also"].get(other["id"], [])]
                name = [other["title"], data["english"].get(other["id"], {}).get("en", ""), readings if len(readings) > 1 else readings[0]]
                also.append(name)
            also.extend(["", other] for other in data["english"].get(rid, {}).get("also", []))
            if also:
                row.append(also)
            while row[-1] == "":
                row.pop()
            records.setdefault(record["region"], []).append(row)
    items = []
    for cid, element in sorted(data["collections"].items()):
        if not element.get("number"):
            continue
        readings = [one.replace(" ", "") for one in [data["pinyin"].get(cid, "")] + data["pinyin_also"].get(cid, [])]
        english = element.get("english", {})
        kind = english.get("kind", "translated")
        row = [cid, element["zh"], element["number"], english.get("en", ""), readings if len(readings) > 1 else readings[0],
               "" if kind == "translated" else ENGLISH_KINDS.index(kind)]
        while row[-1] == "":
            row.pop()
        items.append(row)
    text = read_json(os.path.join(DATA_DIR, "text.json"))["text"]
    # Kinds of food, ways of farming and cuisines, each row [id, member, Chinese name,
    # English name, pinyin, [[other Chinese name, its pinyin], ...], [other English names], [English
    # forms], [[narrower food, its pinyin, [English names]], ...]], the names being the texts kind.<kind>, farming.<way>, cuisine.<id>.
    sorted_by = {"kind": [], "farming": [], "cuisine": []}
    for cid, element in data["collections"].items():
        name = next((one for one in sorted_by if element.get(one)), None)
        if not name:
            continue
        member = element[name]
        entry = data["sort_names"][name].get(member, {})
        readings = entry.get("pinyin") or []
        readings = [one.replace(" ", "") for one in ([readings] if isinstance(readings, str) else readings)]
        zh = [[other, said.replace(" ", "")] for other, said in entry.get("zh", {}).items()]
        key = "%s.%s" % (name, member)
        row = [cid, member, text[key]["zh"], text[key]["en"], readings if len(readings) > 1 else readings[0],
               zh, entry.get("en", []), entry.get("forms", []),
               [[other, food["pinyin"].replace(" ", ""), food["en"]] for other, food in entry.get("holds", {}).items()]]
        while row[-1] in ("", []):
            row.pop()
        sorted_by[name].append(row)
    # 安徽菜 before 徽菜, which its name finds too: results that match equally well keep this order.
    for outer, inner in kinds.CUISINE_AROUND.items():
        rows = sorted_by["cuisine"]
        own = next(row for row in rows if row[1] == outer)
        rows.remove(own)
        rows.insert(next(n for n, row in enumerate(rows) if row[1] == inner), own)
    return {"kinds": list(RECORD_KEYS), "englishKinds": list(ENGLISH_KINDS), "provinces": provinces, "places": places, "records": records,
            "items": items, "sorts": sorted_by}


def chinese_strings(value, into):
    """Add to the set `into` every text inside `value` that has a Chinese character in it.

    The page converts the same texts, found the same way: every text that is a value in a file
    it loads. Keys are never converted.
    """
    if isinstance(value, str):
        if HAN.search(value):
            into.add(value)
    elif isinstance(value, dict):
        for inner in value.values():
            chinese_strings(inner, into)
    elif isinstance(value, (list, tuple)):
        for inner in value:
            chinese_strings(inner, into)
    return into


# ---------- Traditional Chinese ----------
#
# The data is kept in Simplified Chinese. A language in data/text.json that names character
# "forms" ("tw" or "hk") is written in Traditional Chinese, converted here by scripts/hant.py:
# its interface text goes into text.js already converted, and the names in the data go into a
# table of their own that the page loads in that language only.


def names_file(key):
    return os.path.join(ROOT, "js", "data", "names", key + ".js")


def make_converters(source, divisions, official):
    """A converter for each language that needs one: {language key: Converter}."""
    converters = {}
    for language in source["languages"]:
        if language.get("forms"):
            converter = Converter(language["forms"])
            # Hong Kong and Macau districts and the units inside Taiwan have official Traditional
            # names in the table of units. They stand as they are, and so do their short forms
            # (臺北 beside 臺北市). The overrides file can still replace one.
            converter.official = set()
            for unit in divisions.values():
                if unit.get("hant"):
                    converter.texts.setdefault(unit["name"], unit["hant"])
                    converter.official.add(unit["name"])
                    if unit["short"] == unit["name"][:-1] and len(unit["hant"]) == len(unit["name"]):
                        converter.texts.setdefault(unit["short"], unit["hant"][:-1])
                        converter.official.add(unit["short"])
            for text, written in official.items():
                converter.texts.setdefault(text, written)
                converter.official.add(text)
            converters[language["key"]] = converter
    return converters


def build_names(strings, converter):
    """How the page writes each text of `strings` in Traditional Chinese. Returns (table, results).

    Sending every name twice would double what the page downloads, so the table is in two parts:
      chars  pairs of characters, Simplified then Traditional: the form each character takes in
             most of the names it appears in.
      texts  the names that come out wrong that way, in full.
    The page looks a text up in `texts` and otherwise converts it character by character. What
    it shows is therefore exactly what the converter produced here, for every text in `strings`.
    """
    results = {text: converter.convert(text) for text in sorted(strings)}
    votes = {}
    for text, result in results.items():
        if len(text) == len(result):
            for a, b in zip(text, result):
                votes.setdefault(a, {})
                votes[a][b] = votes[a].get(b, 0) + 1
    usual = {}
    for a, found in votes.items():
        best = max(sorted(found), key=lambda b: found[b])
        if best != a:
            usual[a] = best
    texts = {text: result for text, result in results.items()
             if "".join(usual.get(char, char) for char in text) != result}
    return {"chars": "".join(a + b for a, b in sorted(usual.items())), "texts": texts}, results


def like_characters(alike, strings, conversions):
    """Groups of characters that a search treats as one, as a text of groups with spaces between.

    Only the groups that have a character in what can be searched for. The first character of
    a group stands for the rest. `conversions` are the tables of results from build_names: a
    character and the form it was given are put in one group even if the tables did not.
    """
    group_of = {}
    for group in alike:
        members = set(group)
        for char in group:
            group_of[char] = members
    used = set("".join(strings))
    for results in conversions:
        for text, result in results.items():
            used.update(result)
            if len(text) != len(result):
                continue
            for a, b in zip(text, result):
                if a != b and group_of.get(a, {a}) is not group_of.get(b, {b}):
                    joined = group_of.get(a, {a}) | group_of.get(b, {b})
                    for char in joined:
                        group_of[char] = joined
    found = {"".join(sorted(group)) for group in group_of.values() if group & used}
    return " ".join(sorted(found))


def left_simplified(converter, results):
    """Problems: converted texts that still hold a character found only in Simplified Chinese.

    The tables cannot leave one behind, so this catches a slip in the overrides file, such as
    a correction typed in Simplified. A character that the place's own forms prefer (Taiwan
    writes 群, where the tables' standard form is 羣) is not a slip. Nor is an official name
    taken from the table of units: Taiwan writes 南庄鄉 with 庄. Nor is a character that is
    itself another's Traditional form: 苧 is Simplified for 薴, and also Traditional for 苎 (苧麻).
    Nor is one that a phrase of the tables keeps, in that phrase: 虱目鱼 is 虱目魚, not 蝨目魚.
    """
    only = {char for char, forms in converter.chars.items() if len(forms) == 1 and forms != char}
    only -= set("".join(converter.local_chars.values()))
    only -= set("".join(converter.chars.values()))
    keeping = {phrase: set(form) & only for phrase, form in converter.phrases.items() if set(form) & only}
    problems = []
    for text, result in results.items():
        found = set(result) & only
        if found:
            found -= set().union(*(kept for phrase, kept in keeping.items() if phrase in text))
        found = sorted(found)
        if found and text not in getattr(converter, "official", ()):
            problems.append("names: %s became %s, which still has the Simplified %s" % (text, result, " ".join(found)))
    return problems


READ_PATH = os.path.join(DATA_DIR, "hant-read.json")


def doubtful(converter, texts):
    """{text: result} for the texts with a character whose Traditional form depends on the word."""
    return {text: converter.convert(text) for text in sorted(texts) if converter.doubts(text)}


def print_doubts(converter, texts):
    """List texts under each doubtful character and the piece that decided its form."""
    listing = {}
    for text in sorted(texts):
        result = converter.convert(text)
        for char, form, how, piece in converter.doubts(text):
            if how == "text":
                label = "whole text, from the overrides file"
            elif how in ("usual", "our usual"):
                label = "%s→%s, %s" % (char, form, "our usual form" if how == "our usual" else "the usual form")
            else:
                label = "%s→%s, %s" % (piece, converter.convert(piece), "our phrase" if how == "ours" else "phrase")
            entry = listing.setdefault(char, {}).setdefault(label, [])
            if result not in entry:
                entry.append(result)
    for char in sorted(listing):
        print("%s  (%s)" % (char, " ".join(converter.chars[char])))
        for label in sorted(listing[char]):
            print("  %s: %s" % (label, "、".join(listing[char][label])))


def build_text(converters, names):
    """The words of the interface in every language, from data/text.json.

    Returns (value, problems). Each entry must have a text for every language, and the names in
    braces that the page fills in must be the same in each, unless the entry lists the names it
    may use under "vars": languages then differ in which of them they need. Every key that
    index.html or a script asks for by name must be in the table.

    A language with a converter takes the text it is made "from" and converts it, unless the
    entry gives a text under the language's own key, which is used as it stands: that is how the
    Traditional interface is given Taiwan's words where they differ. `names` gives the address of
    the table of converted names for each such language.
    """
    source = read_json(os.path.join(DATA_DIR, "text.json"))
    problems = []
    tables = {language["key"]: {} for language in source["languages"]}

    # A word in two forms after the name of its number: {n:entry|entries}. A form may hold names.
    form = r"\{(\w+):(?:[^{}|]|\{\w+\})*\|(?:[^{}|]|\{\w+\})*\}"

    def holes(text):
        """The names in braces a text needs filled in, a form's number among them."""
        return set(re.findall(r"\{(\w+)\}", text)) | set(re.findall(form, text))

    for key, entry in source["text"].items():
        seen = None
        for language in source["languages"]:
            converter = converters.get(language["key"])
            if converter and language["key"] in entry:
                value, converter = entry[language["key"]], None
            else:
                value = entry.get(language["from"])
            if not isinstance(value, str):
                problems.append("text %s: no usable text for %s" % (key, language["key"]))
                continue
            if len(re.findall(r"\{\w+:", value)) != len(re.findall(form, value)):
                problems.append("text %s: a word in two forms is not written {name:one|other} in %s" % (key, language["key"]))
            if converter:
                value = converter.convert(value)
            tables[language["key"]][key] = value
            if "vars" in entry:
                if not holes(value) <= set(entry["vars"]):
                    problems.append("text %s: a name in braces is not among its vars" % key)
            elif seen is None:
                seen = holes(value)
            elif holes(value) != seen:
                problems.append("text %s: the names in braces differ between languages" % key)

    asked = set()
    for path in [os.path.join(ROOT, "index.html")] + sorted(glob.glob(os.path.join(ROOT, "js", "*.js"))):
        text = open(path, encoding="utf-8").read()
        # Only keys written out in full: t('places.title'), not t('layer.' + key + '.label').
        asked.update(re.findall(r"\bt\('([\w.-]+)'\s*[,)]", text))
        asked.update(re.findall(r"data-t(?:-[a-z-]+)?=\"([\w.-]+)\"", text))
    for key in sorted(asked - set(source["text"])):
        problems.append("text %s: asked for by the page but not in data/text.json" % key)
    named = ["kind." + kind for kind in kinds.KINDS] + [key + family for family in kinds.FAMILIES for key in ("kind.family.", "kind.entries.")]
    named += ["farming." + farming_way for farming_way in kinds.FARMING]
    named += ["cuisine." + one for one in list(kinds.CUISINES) + list(kinds.CUISINE_OF)]
    named += [key + family for family in kinds.FARMING_FAMILIES for key in ("farming.family.", "farming.entries.")]
    for key in named:
        if key not in source["text"]:
            problems.append("text %s: a kind, a family, a way of farming or a cuisine with no name in data/text.json" % key)

    languages = []
    for language in source["languages"]:
        item = {k: language[k] for k in ("key", "tag", "name", "short")}
        if language["key"] in names:
            item["names"] = names[language["key"]]
        languages.append(item)
    return {"languages": languages, "text": tables}, problems


def interface_strings(source, language):
    """The Chinese texts of the interface that a converted language is made from."""
    found = set()
    for entry in source["text"].values():
        if language["key"] not in entry:  # a text given in full is not converted
            chinese_strings(entry.get(language["from"]), found)
    return found


def bundle(name, value):
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return "/* Generated by scripts/build.py. Do not edit; edit data/ and rebuild. */\nwindow.%s = %s;\n" % (name, body)


def stamp_hashes(index_path):
    """Rewrite ?v=<hash> on local css and js addresses in index.html. Returns the new text."""
    text = open(index_path, encoding="utf-8").read()

    def repl(match):
        rel = match.group(1)
        full = os.path.join(ROOT, rel)
        if not os.path.exists(full):
            return match.group(0)
        digest = hashlib.sha256(open(full, "rb").read()).hexdigest()[:8]
        return "%s?v=%s" % (rel, digest)

    return re.sub(r"((?:css|js)/[\w./-]+\.(?:css|js))\?v=[0-9a-f]{0,8}", repl, text)


def fail_on(problems):
    if problems:
        for p in problems[:30]:
            print("  ! " + p)
        sys.exit("build failed: %d data problem(s)" % len(problems))


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]


def main():
    args = sys.argv[1:]
    check_only = "--check" in args
    strings = set()  # every Chinese text in the files the page loads
    divisions, division_problems = check_divisions()
    unit_outputs, unit_problems = build_units(divisions, strings)
    units_version = hashlib.sha256("".join(unit_outputs[p] for p in sorted(unit_outputs)).encode("utf-8")).hexdigest()[:8]
    regions = build_regions(divisions, units_version)
    region_ids = {p["id"] for p in regions["provinces"]}
    data, problems, skipped, replaced, grouped = build_records(region_ids, divisions)
    problems += division_problems + unit_problems
    problems += ["divisions: province %s on the map is not in the table" % rid for rid in sorted(region_ids - set(divisions))]
    fail_on(problems)

    details = data.pop("details")
    as_written = build_as_written(data.pop("as_written"), divisions)
    # The places of a collection's rows, as an entry's Traditional source writes them.
    def move_where(rows):
        for row in rows:
            for one in [row] + row.get("parts", []):
                if "where_hant" in one:
                    as_written.setdefault(one["id"], {})["where"] = one.pop("where_hant")
    for own in data["members"].values():
        move_where(own.get("members", []))
        for part in own.get("sections", []):
            move_where([row for row in part["rows"] if "id" in row])
    for rows in data["kind_rows"].values():
        move_where(rows)
    move_where(data["cuisines"]["members"])
    move_where(data["cuisines"]["foods"])
    record_outputs, counts = build_record_files(data, region_ids, strings)
    search = build_search(data, divisions)
    chinese_strings([regions, search, data["works"], data["indicators"], data["supply"], data["lists"], data["collections"], data["members"], data["kind_rows"], data["cuisines"]], strings)

    # Traditional Chinese: a table of names for each language that is converted.
    text_source = read_json(os.path.join(DATA_DIR, "text.json"))
    converters = make_converters(text_source, divisions, data.pop("official"))
    name_outputs, names, conversions, doubts, name_problems = {}, {}, [], {}, []
    for language in text_source["languages"]:
        converter = converters.get(language["key"])
        if not converter:
            continue
        table, results = build_names(strings, converter)
        conversions.append(results)
        body = bundle("FOODMAP_NAMES", table)
        name_outputs[names_file(language["key"])] = body
        names[language["key"]] = "js/data/names/%s.js?v=%s" % (language["key"], digest(body))
        shown = strings | interface_strings(text_source, language)
        doubts[language["key"]] = doubtful(converter, shown)
        name_problems += left_simplified(converter, {text: converter.convert(text) for text in shown})
    search["alike"] = like_characters(read_json(os.path.join(DATA_DIR, "hant.json"))["alike"], strings, conversions)

    # Names with a character whose form depends on the word are worth reading through once.
    # data/hant-read.json records the ones that have been, with the form they had then.
    read = read_json(READ_PATH)["read"] if os.path.exists(READ_PATH) else {}
    unread = {key: {text: result for text, result in found.items() if read.get(key, {}).get(text) != result}
              for key, found in doubts.items()}
    if "--names" in args:
        for key, found in unread.items():
            print("== %s: %d of %d doubtful names not yet read through" % (key, len(found), len(doubts[key])))
            print_doubts(converters[key], found)
        return
    if "--names-read" in args:
        write_json(READ_PATH, {
            "note": "Converted names that have been read through, with the form they had then. "
                    "Written by python3 scripts/build.py --names-read; do not edit.",
            "read": doubts,
        })
        print("recorded %d names as read through" % sum(len(found) for found in doubts.values()))
        return

    detail_outputs = build_detail_files(details, converters)
    converter = next(iter(converters.values()))
    for fields in as_written.values():
        for ref in fields.get("refs", []):
            if ref.get("loc"):
                ref["loc"] = converter.convert(ref["loc"])
    as_written_body = bundle("FOODMAP_AS_WRITTEN", as_written)
    as_written_path = "js/data/names/en.js?v=%s" % digest(as_written_body)
    text, text_problems = build_text(converters, names)
    for language in text["languages"]:
        if language["key"] in AS_WRITTEN_LANGUAGES:
            language["asWritten"] = as_written_path
    fail_on(text_problems + name_problems)
    search_text = bundle("FOODMAP_SEARCH", search)
    dots_text = bundle("FOODMAP_DOTS", build_dots(data))
    collections_text = bundle("FOODMAP_COLLECTIONS", data["members"])
    cuisines_text = bundle("FOODMAP_CUISINES", dict(data["cuisines"], brush=brush_outlines()))
    areas_text = bundle("FOODMAP_AREAS", data["areas"])
    # The entries of each family of kinds, in a file of its own.
    kind_outputs = {
        os.path.join(ROOT, "js", "data", "kinds", family + ".js"):
            "/* Generated by scripts/build.py. Do not edit; edit data/ and rebuild. */\n"
            "(window.FOODMAP_KINDS=window.FOODMAP_KINDS||{})[%s]=%s;\n" % (json.dumps(family), json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
        for family, rows in data["kind_rows"].items()
    }
    summary = {
        "works": data["works"],
        "indicators": data["indicators"],
        "supply": data["supply"],
        # How many records each province has of each kind, so the page can show totals before
        # any province's records have loaded.
        "counts": counts,
        # How many entries of each kind have a dot on the map, for the legend: all of them, those
        # placed at a province alone drawn hollow under its name. An entry with several places
        # (a group) has several dots and counts once, here and in "counts".
        # The Agri-GIs' figure takes in the GI products that are also Agri-GIs.
        "placed": dict({key: len(data[key]) for key in RECORD_KEYS[1:]},
                       agi=len(data["agi"]) + sum(1 for record in data["products"] if record.get("dual"))),
        # One hash for the files loaded on demand, for their ?v= addresses.
        "recordsVersion": digest("".join(record_outputs[p] for p in sorted(record_outputs))),
        "searchVersion": digest(search_text),
        "dotsVersion": digest(dots_text),
        # International lists, and collections of entries with a page of their own; their members
        # load with collections.js when a collection's page or the map's rings need them.
        "lists": data["lists"],
        "collections": data["collections"],
        "collectionsVersion": digest(collections_text),
        # The family each kind of food is in, for an entry's list of others of its family, and the
        # number its page goes by (collection=kind:1544); former numbers lead to the kind that
        # took their entries. The entries of each family's kinds load from js/data/kinds/.
        "kindFamilies": kinds.FAMILY_OF,
        "kindNumbers": kinds.KIND_OF_NUMBER,
        # The same for the ways of farming: the sector each is in, and the number its page goes by.
        "farmingFamilies": kinds.FARMING_FAMILY_OF,
        "farmingNumbers": kinds.FARMING_OF_NUMBER,
        # The contents of the cuisines' pages load from js/data/cuisines.js.
        "cuisinesVersion": digest(cuisines_text),
        # The shapes of the cuisines' areas load from js/data/areas.js.
        "areasVersion": digest(areas_text),
        "kindsVersion": digest("".join(kind_outputs[p] for p in sorted(kind_outputs))),
        # The provinces that have a file of details for their entries' own pages.
        "detailed": sorted(details),
        "detailsVersion": digest("".join(detail_outputs[p] for p in sorted(detail_outputs))),
    }
    outputs = {
        os.path.join(ROOT, "js", "data", "regions.js"): bundle("FOODMAP_REGIONS", regions),
        os.path.join(ROOT, "js", "data", "summary.js"): bundle("FOODMAP_DATA", summary),
        os.path.join(ROOT, "js", "data", "search.js"): search_text,
        os.path.join(ROOT, "js", "data", "dots.js"): dots_text,
        os.path.join(ROOT, "js", "data", "collections.js"): collections_text,
        os.path.join(ROOT, "js", "data", "cuisines.js"): cuisines_text,
        os.path.join(ROOT, "js", "data", "areas.js"): areas_text,
        os.path.join(ROOT, "js", "data", "text.js"): bundle("FOODMAP_TEXT", text),
    }
    main_outputs = list(outputs)
    outputs.update(unit_outputs)
    outputs.update(record_outputs)
    outputs.update(kind_outputs)
    outputs.update(detail_outputs)
    outputs[os.path.join(ROOT, "js", "data", "names", "en.js")] = as_written_body
    outputs.update(name_outputs)
    stale = []
    # Generated files that this run no longer produces, such as a unit that has been recoded.
    for path in sorted(glob.glob(os.path.join(ROOT, "js", "data", "**", "*.js"), recursive=True)):
        if path not in outputs:
            stale.append(os.path.relpath(path, ROOT) + " (no longer produced)")
            if not check_only:
                os.remove(path)
    for path, text in outputs.items():
        current = open(path, encoding="utf-8").read() if os.path.exists(path) else None
        if current != text:
            stale.append(os.path.relpath(path, ROOT))
            if not check_only:
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "w", encoding="utf-8") as fh:
                    fh.write(text)

    index_path = os.path.join(ROOT, "index.html")
    if os.path.exists(index_path):
        stamped = stamp_hashes(index_path)
        if stamped != open(index_path, encoding="utf-8").read():
            stale.append("index.html (asset hashes)")
            if not check_only:
                with open(index_path, "w", encoding="utf-8") as fh:
                    fh.write(stamped)

    if check_only:
        if stale:
            sys.exit("out of date: " + ", ".join(stale) + ". Run python3 scripts/build.py")
        print("bundles are up to date")
        return

    vertices = sum(len(ring) for p in regions["provinces"] for poly in p["polys"] for ring in poly)
    print("regions: %d provinces, %d characters of boundary data" % (len(regions["provinces"]), vertices))
    print("divisions: %d units checked" % len(divisions))
    print("entries: %d dishes, %d heritage entries, %d farm heritage systems, %d products (%d also Agri-GIs), %d Agri-GIs on their own" % (
        len(data["dishes"]), len(data["heritage"]), len(data["farm"]), len(data["products"]),
        sum(1 for r in data["products"] if r.get("dual")), len(data["agi"])))
    standing = collections.Counter(name["kind"] for name in data["english"].values())
    print("English names: %d (%s); pinyin of names: %d" % (
        len(data["english"]), ", ".join("%d %s" % (standing[k], k) for k in ENGLISH_KINDS), len(data["pinyin"])))
    if skipped:
        print("products left out as not food: %d" % len(skipped))
    print("related entries: %d links" % data["related_links"])
    if replaced:
        print("earlier entries left out, replaced by a later notice: %d (%s)" % (len(replaced), "、".join(replaced)))
    if grouped:
        print("entries with several places, each place a dot: %d (%s)" % (len(grouped), "、".join("%s %d" % (title, n) for _label, title, n in grouped)))
    for path in main_outputs:
        print("wrote %s (%d KB)" % (os.path.relpath(path, ROOT), os.path.getsize(path) // 1024))
    print("wrote %d unit files in js/data/units (%d KB in all)" % (
        len(unit_outputs), sum(os.path.getsize(path) for path in unit_outputs) // 1024))
    print("wrote %d record files in js/data/records (%d KB in all)" % (
        len(record_outputs), sum(os.path.getsize(path) for path in record_outputs) // 1024))
    for path in name_outputs:
        key = os.path.basename(path)[:-len(".js")]
        print("wrote %s (%d KB): %d texts converted, %d with a character whose form depends on the word, %d of those not yet read through" % (
            os.path.relpath(path, ROOT), os.path.getsize(path) // 1024, len(strings), len(doubts[key]), len(unread[key])))
    if stale:
        print("updated: " + ", ".join(stale[:6]) + (" and %d more" % (len(stale) - 6) if len(stale) > 6 else ""))


if __name__ == "__main__":
    main()
