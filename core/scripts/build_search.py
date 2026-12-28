"""What the search box looks through, built/search.js, for builder.py."""
from build_pages import named_members
from build_places import english_tags
from build_records import ENGLISH_KINDS
from common import fold


def build_search(topic, data, divisions):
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
    records  {province id: [[title, category, id, other ids, English name, pinyin, English kind], ...]}, where category
             is a position in topic.CATEGORIES, and empty fields at the end are left out. The page also
             looks here for the province of an entry named in the address. "other ids" are those of
             the other places of an entry with several, and the entry's former ids ("was"),
             which an address may name too ("" for most). Then its English name, matched in every interface and shown only in the English
             one, beside a result it matched, and the pinyin of its title, the syllables run
             together (a list, its reading first, where the name is also searched by other
             readings), matched but never shown. "English kind" is how the English name stands, a
             position in englishKinds (ENGLISH_KINDS), left out for a translation, the commonest:
             the Chinese interfaces show an official one too, beside a result it matched.
             Then the entry's other names, [[name, English name, pinyin], ...], another source's or an
             earlier one, where it differs from the title and is not part of it. Each is
             matched and shown beside a result it matched; the English name (a translation) only
             in the English interface.
    items    [[id, name, number, English name, pinyin, English kind], ...]: the pages with a number
             (see Pages in build_pages.py), matched as records are; a result opens the page.
    sorts    {sort: rows}: the members of the sorts, and of the topic's other pages found by name, with a page,
             each row [id, member, name, English name, pinyin, [[other name, its pinyin],
             ...], [other English names], [English forms], [[narrower one, its pinyin, [English
             names]], ...]], named as in topic/data/sort_names.json (see
             check_sort_names in build_pages.py); a result opens the page.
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
    for index, key in enumerate(topic.CATEGORIES):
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
    for cid, element in sorted(data["pages"].collections.items()):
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
    text = data["pages"].text
    sorted_by = {name: [] for name in named_members(topic)}
    for cid, element in data["pages"].collections.items():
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
               [[other, inner["pinyin"].replace(" ", ""), inner["en"]] for other, inner in entry.get("holds", {}).items()]]
        while row[-1] in ("", []):
            row.pop()
        sorted_by[name].append(row)
    # Of two whose names are each other's too, the one whose name it is comes first: results that match
    # equally well keep this order.
    for page, namesake in topic.NAMESAKES.items():
        rows = sorted_by[page.partition(":")[0]]
        own = next(row for row in rows if row[1] == namesake.partition(":")[2])
        rows.remove(own)
        rows.insert(next(n for n, row in enumerate(rows) if row[1] == page.partition(":")[2]), own)
    return {"kinds": list(topic.CATEGORIES), "englishKinds": list(ENGLISH_KINDS), "provinces": provinces, "places": places, "records": records,
            "items": items, "sorts": sorted_by}
