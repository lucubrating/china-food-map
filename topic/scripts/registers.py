"""The pages of the registers' own items and lists, for topic.py: the elements and sites on international lists,
the national heritage register's items, the batches of the farm heritage list, and the overviews of both.
"""
import collections
import os
import re

import kinds
from common import TOPIC_DATA, read_json

# The national register of intangible cultural heritage, whose items with several entries have a page.
REGISTER = "ich-national"


def build(pages):
    """Collections of entries with a page of their own (topic/data/collections.json), such as an element
    on UNESCO's Representative List or China's sites on FAO's GIAHS list, and the international
    lists they are on, added to `pages` (see Pages in build_pages.py).

    A collection names its parts by register item (heritage: every record of a listed item is a
    member), by site (farm heritage: each site with its year and the ids of its records) or by name
    (an agreement's names, each with the ids of the GI products or Agri-GIs it is). Every
    member gains the collection's id in "collections" and a ref to the collection's work, so its
    page names the source.
    """
    heritage, farm, products, agi = (pages.records[key] for key in ("heritage", "farm", "products", "agi"))
    works, problems, lists, elements, members = pages.works, pages.problems, pages.lists, pages.collections, pages.members
    source = read_json(os.path.join(TOPIC_DATA, "collections.json"))
    english = read_json(os.path.join(TOPIC_DATA, "english_names.json"))["names"]
    farm_by_id = {record["id"]: record for record in farm}
    gi_by_id = {record["id"]: record for record in products + agi}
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
        rows = pages.rows(found, layer)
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
    # no tag, as it is not an international list. "items" in topic/data/collections.json gives the parts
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
        rows = pages.rows(found, "heritage")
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
        # topic/data/collections.json, with the reason, because an entry of another family than its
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
                problems.append("collections: item %s has entries of several families of kinds (%s): correct one, or give the reason under its \"kinds\" in topic/data/collections.json"
                                % (number, ", ".join("%s %d" % (kind, n) for kind, n in counts.most_common())))
        if declared and "family" in elements[iid] or declared and "alike" in elements[iid]:
            problems.append("collections: item %s is given as of several families of kinds, but its entries are of one" % number)
        members[iid] = {"members": rows, "absent": absent}
        items_seen.add(number)
    for number in items:
        if number not in items_seen:
            problems.append("collections: item %s is not a register item with a page" % number)

    # Each batch of the farm heritage list has a page too, with the id its entries' ids start with
    # (farm:2 for farm:2-13), named in "batches" in topic/data/collections.json.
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
        # A batch is only partly on an international list, so each row names the lists its entry
        # is on, for its tag.
        rows = pages.tagged(found, "farm")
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
        row = pages.tagged([record], layer)[0]
        if number:
            row["number"] = number
        return row

    national = []
    for number, found in sorted(by_number.items(), key=lambda pair: number_key(pair[0])):
        iid = ":".join(found[0]["id"].split(":")[:2])
        if iid in elements:
            national.append({"collection": iid})
        else:
            for row in pages.tagged(found, "heritage"):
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
