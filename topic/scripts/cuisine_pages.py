"""The pages of the cuisines, for topic.py: what topic/data/cuisines.json says of each, checked, with
its entries and its place on the map. Which places a cuisine has is worked out in cuisine_areas.py,
and which cuisines there are is in kinds.py.
"""
import os
import re

import cuisine_areas
import kinds
from build_areas import area_frame, encode_zones, zones
from build_places import english_tags
from common import HAN, ROOT, TOPIC_DATA, read_json


def build(pages):
    """The pages of the cuisines (topic/data/cuisines.json, kinds.CUISINES), added to `pages` (see Pages in build_pages.py):
    an overview of them all (cuisine), a page for each (cuisine:sichuan), a page for each branch (cuisine:shanghe) and,
    for a kind of food the cuisines name, what its page says of them (kind:4574).

    built/cuisines.js is loaded when one of them opens: {"facts": {page id: its area, characteristics, ingredients
    and sources}, "members": the entries of every cuisine, one row each, as a kind's are, with their "cuisines";
    "foods": a row for each entry an ingredient leads to, and for those that are the same food or a part of it
    (topic/data/related.json), named by id in a page's "foods"; "brush": the characters behind the overview's rows}. A
    cuisine's entries are its own and its branches'; its ingredients' are not counted.

    The areas are the zones of the map by their cuisines, and each province's cuisines. An entry that an ingredient
    leads to has "usedBy", what its page says of the cuisines, as a kind's does: {"users", "refs"}.
    """
    works, divisions, problems, text = pages.works, pages.divisions, pages.problems, pages.text
    tags = english_tags(divisions)
    source = read_json(os.path.join(TOPIC_DATA, "cuisines.json"))
    peoples = read_json(os.path.join(TOPIC_DATA, "peoples.json"))
    records = {}  # every record by id, with its category
    for key, found in pages.records.items():
        for record in found:
            records[record["id"]] = (key, record)
    of = {}  # cuisine or branch -> its records
    rows = []
    for found in pages.records.values():
        rows += pages.tagged([record for record in found if record.get("cuisines")], "products")
    for row in rows:
        for one in row["cuisines"]:
            of.setdefault(one, []).append(row)

    head = lambda rid: records[rid][1].get("group") or rid  # an entry's own id, from any record of it
    akin = {}  # entry -> the entries that are the same food or a part of it
    for a, verb, b, *_names in read_json(os.path.join(TOPIC_DATA, "related.json"))["links"]:
        if verb in ("same", "part-of") and a in records and b in records:
            akin.setdefault(head(b), []).append(head(a))
            if verb == "same":
                akin.setdefault(head(a), []).append(head(b))
    counted = {row["id"] for row in rows}

    page_of = {one: "cuisine:" + one for one in list(kinds.CUISINES) + list(kinds.CUISINE_OF)}
    # Who names a food: kind, or entry -> [[page id, the cuisine's own name for it or None, its refs that name it]]
    facts, users, item_users = {}, {}, {}

    def read_facts(one, entry):
        """What a page says of a cuisine or branch, from its entry in topic/data/cuisines.json, checked."""
        where = "cuisines %s" % one
        for key in sorted(set(entry) - {"peoples", "others", "area", "except", "refs", "tastes", "techniques", "ingredients", "branches", "also", "noteLinks"}):
            problems.append("%s: unknown field %r" % (where, key))
        refs = [dict(ref) for ref in entry.get("refs") or []]
        for ref in refs:
            if ref.get("w") not in works or not ref.get("loc"):
                problems.append("%s: a ref needs a known work and where in it: %r" % (where, ref))
        cited = {ref.get("w") for ref in refs}
        if not refs or not entry.get("area"):
            problems.append("%s: needs an area and refs" % where)
        for area in entry.get("area", []):
            if area not in divisions:
                problems.append("%s: area %r is not in the divisions table" % (where, area))
        for area in entry.get("others", []):
            if area not in divisions or not set(places.above(area)) & set(entry.get("area", [])):
                problems.append("%s: %r, where it is of everyone without a cuisine, must be a place inside its area" % (where, area))
        for key in ("tastes", "techniques", "ingredients"):
            for term in entry.get(key, []):
                if not term.get("w") or not set(term["w"]) <= cited:
                    problems.append("%s: %r needs sources among the refs" % (where, term))
        for area in entry.get("except", []):
            if area not in divisions or not set(places.above(area)[1:]) & set(entry.get("area", [])):
                problems.append("%s: %r, left out, must be a place inside its area" % (where, area))
        # Its places, each with the parts it leaves out, or how many counties of it are its or are not.
        page = {"area": [dict(area_name(area), **{key: [area_name(one) for one in value] if key == "except" else value for key, value in said.items()})
                         for area, said in places.area(one)], "refs": refs}
        if not page["area"]:
            problems.append("%s: no place has it" % where)
        shared = places.shared(one)
        if shared:
            page["shared"] = [[page_of[other], n] + ([area_name(province)] if province else []) for other, n, province in shared]
        # One of a people follows the people's share of each county, but where there are no figures (Macau).
        counted_in = [place for place in places.at if one in places.at[place] and place in peoples["places"]]
        if entry.get("peoples") and counted_in:
            # One people or several: its own, and those counted with them everywhere.
            joined = [people for link in source.get("counted", []) if link["with"] in entry["peoples"] and not link.get("in") for people in link["peoples"]]
            page["census"] = {"peoples": 1 if len(entry["peoples"] + joined) == 1 and entry["peoples"] != [cuisine_areas.OTHERS] and not entry.get("others") else 2}
            hand = [area_name(place) for place, set_by in source.get("places", {}).items() if set_by.get("of") == one]
            if hand:
                page["census"]["byHand"] = hand
            for ref in peoples["refs"]:
                add_ref(refs, ref)
        # The cities that counties of its area are in, which the page outlines into their counties.
        cities = sorted({divisions[area]["parent"] for area in entry.get("area", []) if area in divisions and divisions[area]["depth"] == 3 and not entry.get("peoples")})
        if cities:
            page["cities"] = cities
        # What it influences over its border, what influences it, and what it has in common with a neighbour:
        # on the page of the cuisine (which names the branch it is through, "by" and "of") and on that branch's.
        # One that is "noted" is told by the note on the influenced one's page instead.
        for link in source.get("influences", []):
            for side, other, key in (("from", "to", "influences"), ("by", "to", "influences"), ("to", "from", "influenced")):
                if link.get(side) == one and not (key == "influenced" and link.get("noted")):
                    page.setdefault(key, []).append({name: value for name, value in (
                        ("page", page_of[link[other]]), ("by", page_of[link["by"]] if link.get("by") and side != "by" else None), ("city", dict(area_name(link["city"]), short=divisions[link["city"]]["short"]) if link.get("city") else None), ("mild", link.get("mild")), ("plain", link.get("plain") if key == "influences" else None)) if value})
                    for ref in link.get("refs", []):
                        add_ref(refs, ref)
        for link in source.get("alike", []):
            for own, other in (link["pages"], link["pages"][::-1]):
                if one in (own, kinds.CUISINE_OF[own]):
                    page.setdefault("alike", []).append(dict({"page": page_of[other], "how": link["how"]}, **({} if one == own else {"of": page_of[own]})))
                    for ref in link["refs"]:
                        add_ref(refs, ref)
        # Where the flavours, techniques and ingredients rest on more than one source, the page says how:
        # terms the sources agree on, or one names and none disputes. Citing more than one is not enough.
        if len({w for key in ("tastes", "techniques", "ingredients") for term in entry.get(key, []) for w in term.get("w", [])}) > 1:
            page["agree"] = True
        # A branch that some count as a cuisine of its own says who does (its text "cuisine.<id>.also"),
        # linking the entries or places on the map that show it, if any, in the order the text names them.
        if "also" in entry:
            page["also"] = []
            for rid in entry["also"]:
                if rid in records:
                    record = records[rid][1]
                    page["also"].append({"id": head(rid), "title": record["title"], "region": record["region"]})
                elif rid in divisions:
                    page["also"].append(area_name(rid))
                else:
                    problems.append("%s: %r is no entry or place" % (where, rid))
        elif "cuisine.%s.also" % one in text:
            problems.append("%s: the text cuisine.%s.also is there, but the cuisine has no also" % (where, one))
        # The cuisines and branches that the note on its page (its text "cuisine.<id>.note") links, in the same way.
        # Its own branches, and the cuisine it is a branch of, are linked elsewhere on the page, so not there.
        near = {one, kinds.CUISINE_OF.get(one)} | set(kinds.CUISINES.get(one, ()))
        if any(other not in page_of or other in near for other in entry.get("noteLinks", [])):
            problems.append("%s: noteLinks must be other cuisines or branches, none its own" % where)
        elif entry.get("noteLinks"):
            page["noteLinks"] = [page_of[other] for other in entry["noteLinks"]]
        for key, links in (("also", entry.get("also", [])), ("note", entry.get("noteLinks", []))):
            marks = re.findall(r"\{(\w)\}", (text.get("cuisine.%s.%s" % (one, key)) or {}).get("en", ""))
            if marks != [chr(97 + i) for i in range(len(links))]:
                problems.append("%s: the text cuisine.%s.%s must name {a}, {b}… for each of its links" % (where, one, key))
        for key in ("tastes", "techniques"):
            terms = [term.get("zh") or "" for term in entry.get(key, [])]
            if any(not HAN.search(term) for term in terms) or len(set(terms)) != len(terms):
                problems.append("%s: %s must be different terms in Chinese" % (where, key))
            if terms:
                page[key] = terms
        for term in entry.get("ingredients", []):
            out = None
            if term.get("item"):
                key, record = records.get(term["item"], (None, None))
                if not record:
                    problems.append("%s: no entry %r" % (where, term["item"]))
                elif not term.get("en"):
                    problems.append("%s: %r needs a name in English (en)" % (where, term["item"]))
                else:
                    out = {"item": head(record["id"]), "title": term.get("zh") or record["title"], "en": term["en"], "region": record["region"]}
                    foods = page.setdefault("foods", [])
                    foods += [rid for rid in [out["item"]] + akin.get(out["item"], []) if rid not in foods and rid not in counted]
                    named = {key: term[key] for key in ("zh", "en")} if term.get("zh", record["title"]) != record["title"] else None
                    item_users.setdefault(out["item"], []).append([page_of[one], named, naming(entry, term)])
            elif term.get("kind"):
                if term["kind"] not in kinds.FAMILY_OF or bool(term.get("zh")) != bool(term.get("en")):
                    problems.append("%s: %r needs a known kind, and a name in both languages or none" % (where, term))
                else:
                    out = {key: term[key] for key in ("kind", "zh", "en") if term.get(key)}
                    named = {key: term[key] for key in ("zh", "en") if term.get(key)}
                    users.setdefault(term["kind"], []).append([page_of[one], named or None, naming(entry, term)])
            else:
                problems.append("%s: %r is no entry or kind" % (where, term))
            if out:
                page.setdefault("ingredients", []).append(out)
        return page

    def naming(entry, term):
        """The refs of a cuisine that name one of its ingredients: only what its own entry cites, as the
        page's have by then what it says of its neighbours too."""
        return [dict(ref) for ref in entry["refs"] if ref["w"] in term.get("w", [])]

    def said_by(named):
        """What the page of a food says of the cuisines that name it."""
        refs = []
        for _, _, cited in named:
            refs += [ref for ref in cited if ref not in refs]
        named = sorted(named, key=lambda user: in_order.index(user[0].partition(":")[2]))
        return {"users": [[page, name] if name else [page] for page, name, _ in named], "refs": refs}

    def add_ref(refs, ref):
        """Cite a source once, with every place in it, pages in their order."""
        there = next((one for one in refs if one["w"] == ref["w"]), None)
        if not there:
            refs.append(dict(ref))
        elif ref["loc"] not in there["loc"]:
            places_in = (there["loc"] + "、" + ref["loc"]).split("、")
            numbered = [re.fullmatch(r"第(\d+)(至\d+)?页", one) for one in places_in]
            if all(numbered):
                places_in.sort(key=lambda one: int(re.search(r"\d+", one).group()))
            there["loc"] = "、".join(places_in)

    def check_overlaps():
        """No place is of two regional cuisines, unless one of them is a branch of the other, or of two of their branches."""
        for place in places.at:
            found = places.regional(place)
            if len(found) > 1:
                problems.append("cuisines: %s is in the areas of both %s" % (place, " and ".join(found)))
            # A people of two cuisines is looked for in different places for each (the Miao).
            here = [people for one in places.ethnic if places.holds(one, place) for people in places.entries[one]["peoples"]]
            for people in sorted({people for people in here if here.count(people) > 1}):
                problems.append("cuisines: in %s the people %r are of two cuisines" % (place, people))
        of_one = {people for entry in places.entries.values() for people in entry.get("peoples", [])}
        for link in source.get("counted", []):
            if link["with"] not in of_one | {cuisine_areas.HAN} or of_one & set(link["peoples"]) or not set(link.get("in", [])) <= set(divisions) or not link.get("why"):
                problems.append("cuisines: %r must be peoples without a cuisine, counted with those of one or the Han, in known places, with why" % link)
        for link in source.get("influences", []):
            for one in (link["from"], link["to"]):
                if one not in places.entries:
                    problems.append("cuisines: an influence names %r, no cuisine or branch" % one)
            if link.get("by") and kinds.CUISINE_OF.get(link["by"]) != link["from"]:
                problems.append("cuisines: an influence is by %r, no branch of %s" % (link["by"], link["from"]))
            if link.get("city") and not any(link["city"] in places.above(place) for place in places.at if link["to"] in places.at[place]):
                problems.append("cuisines: %s has no part in %s" % (link["to"], link["city"]))

    def area_name(area):
        unit = divisions[area]
        # A county's city is given too, as the page may not have loaded the names below its province.
        over = divisions.get(unit["parent"]) if unit["depth"] == 3 else None
        city = {"id": over["id"], "name": over["name"]} if over and over["depth"] == 2 else None
        return {key: value for key, value in (("id", area), ("name", unit["name"]), ("city", city), ("en", unit.get("en", "")), ("tag", tags.get(area, ""))) if value}

    def counts(found):
        entries = {row["id"]: row for row in found}
        n = sum(1 for row in entries.values() if row.get("layer") == "dishes")
        return {"count": len(entries), "dishes": n}

    made = pages.collections
    if list(source["cuisines"]) != list(kinds.CUISINES):
        problems.append("cuisines: topic/data/cuisines.json must have the cuisines of topic/scripts/kinds.py, in their order")
    places = cuisine_areas.CuisinePlaces(divisions, source, peoples, kinds.CUISINE_AROUND)
    check_overlaps()
    for cuisine, branches in kinds.CUISINES.items():
        entry = source["cuisines"].get(cuisine, {})
        if list(entry.get("branches", {})) != list(branches):
            problems.append("cuisines %s: its branches must be those of topic/scripts/kinds.py, in their order" % cuisine)
        pid = page_of[cuisine]
        facts[pid] = read_facts(cuisine, entry)
        inner = [kinds.CUISINE_AROUND[cuisine]] if cuisine in kinds.CUISINE_AROUND else []  # one of the eight, its first branch
        made[pid] = dict({"cuisine": cuisine, "zh": text["cuisine." + cuisine]["zh"], "branches": [page_of[branch] for branch in inner + list(branches)],
                           # What the map moves to, known before the facts are loaded.
                           "provinces": sorted(places.home(cuisine))},
                          **(places.frame(cuisine) if entry.get("peoples") else area_frame(entry.get("area", []), places)), layer="products", **counts([row for one in [cuisine] + inner + list(branches) for row in of.get(one, [])]))
        # The provinces next door that the map shows a part of too, for a cuisine there that it influences (海南菜 for 粤菜).
        beside = {province for link in source.get("influences", []) if link.get("framed") and link["from"] == cuisine for province in places.home(link["to"])}
        if beside:
            made[pid]["beside"] = sorted(beside)
        # Whether every part of the area is a branch's, so that none is outside them (陕菜).
        if branches and all(any(places.of.get(one) == cuisine for one in here) for place, here in places.at.items() if places.has(place, cuisine)):
            facts[pid]["whole"] = True
        for branch in branches:
            facts[page_of[branch]] = read_facts(branch, entry.get("branches", {}).get(branch, {}))
            made[page_of[branch]] = dict({"cuisine": branch, "of": pid, "zh": text["cuisine." + branch]["zh"], "layer": "products"}, **counts(of.get(branch, [])))
            # A branch may have no entry yet (豫南菜, whose sources name no dish): its page gives its area.
            # One of a people may reach out of its cuisine's provinces (蒙古族菜): its page then has a view of its own.
            if any(branch in places.outside(place) for place in places.at):
                made[page_of[branch]].update(places.frame(branch))
    for around, inner in kinds.CUISINE_AROUND.items():
        made[page_of[inner]]["around"] = page_of[around]
    # The overview of them all: the eight, whose entries alone it counts, and the others by province.
    eight = kinds.CUISINE_EIGHT
    inside = set(eight) | {branch for cuisine in eight for branch in kinds.CUISINES[cuisine]}
    # By the first place of their areas, then as kinds.CUISINES lists them (东北菜 before 辽菜, both of Liaoning first).
    home = lambda cuisine: source["cuisines"].get(cuisine, {}).get("area", [""])[0]
    others = sorted((one for one in kinds.CUISINES if one not in eight), key=home)
    # The ethnic ones likewise, a branch by its cuisine's area.
    listed = list(kinds.CUISINES) + list(kinds.CUISINE_OF)
    ethnic = sorted(kinds.CUISINE_ETHNIC, key=lambda one: (home(kinds.CUISINE_OF.get(one, one)), listed.index(one)))
    # The order of every list of cuisines but those by the number of counties: the overview's, each with its branches after it.
    in_order = [one for cuisine in list(eight) + [one for one in others if one not in ethnic] + [one for one in ethnic if one in others]
                for one in (cuisine,) + kinds.CUISINES[cuisine]]
    if not set(kinds.CUISINE_FOUR) <= set(eight) or [one for one in eight if one in kinds.CUISINE_FOUR] != list(kinds.CUISINE_FOUR):
        problems.append("cuisines: the four great cuisines must be among the eight, in their order")
    if any(one not in others and one not in kinds.CUISINE_OF for one in kinds.CUISINE_ETHNIC):
        problems.append("cuisines: the ethnic cuisines must be cuisines beyond the eight, or branches of any")
    # The settings give each of them its colour; one they left out would be amber, as the regional ones are.
    with open(os.path.join(ROOT, "topic", "js", "settings.js"), encoding="utf-8") as fh:
        coloured = re.search(r"colours: \{(.*?)\}", fh.read(), re.S)
    if not coloured or sorted(re.findall(r"(\w+): \d", coloured.group(1))) != sorted(kinds.CUISINE_ETHNIC):
        problems.append("cuisines: `colours` in topic/js/settings.js must have the ethnic cuisines of topic/scripts/kinds.py, each once")
    made["cuisine"] = dict({"overview": "cuisine", "cuisines": [page_of[cuisine] for cuisine in eight], "four": [page_of[cuisine] for cuisine in kinds.CUISINE_FOUR],
                             "others": [page_of[cuisine] for cuisine in others], "ethnic": [page_of[one] for one in ethnic]},
                            **counts([row for row in rows if inside & set(row["cuisines"])]))

    # A kind of food the cuisines name: its page also lists them, with the name each gives it where
    # that is narrower. So does the page of an entry they name.
    for kind, named in users.items():
        facts["kind:%d" % kinds.NUMBER_OF[kind]] = said_by(named)
    # By province, the association's dishes before those added for a cuisine, then as the ids number
    # them (a province's tenth dish after its ninth).
    added = lambda row: row.get("layer") == "dishes" and not row["id"].startswith(kinds.ASSOCIATION)
    rows.sort(key=lambda row: (row["region"], added(row), [(0, int(part), "") if part.isdigit() else (1, 0, part) for part in re.split(r"(\d+)", row["id"])]))
    wanted = {rid for page in facts.values() for rid in page.get("foods", [])}
    foods = []
    for key, found in pages.records.items():
        if key != "dishes":
            foods += pages.tagged([record for record in found if (record.get("group") or record["id"]) in wanted], "products")
    cities = {link["city"]: link["to"] for link in source.get("influences", []) if link.get("city")}
    marks = lambda place: [city for city in places.above(place) if city in cities and cities[city] in places.at[place]]
    named = places.by_province()
    whole = {province: found[province] for province, found in named.items() if province in found}
    # A kind the cuisines name has a page even with no entries, found by search but left out of the
    # overview and its counts; `cuisines` says its page also loads what they say of it.
    for kind, number in kinds.NUMBER_OF.items():
        pid = "kind:%d" % number
        if pid in facts:
            made.setdefault(pid, {"kind": kind, "zh": text["kind." + kind]["zh"], "layer": "products", "count": 0, "provinces": 0, "by": {}})["cuisines"] = True
    pages.files["cuisines"] = {"facts": facts, "members": rows, "foods": foods, "brush": brush_outlines(text, problems)}
    pages.areas = encode_zones(zones(places, marks), whole)
    pages.place_areas = named
    pages.on_entries.update({rid: {"usedBy": said_by(found)} for rid, found in item_users.items()})
    # The cookbooks stay together in the list of sources: one that only the cuisines cite stands with those of the dishes.
    pages.cited.update({ref["w"]: "dishes" for page in facts.values() for ref in page.get("refs", [])})


def brush_outlines(text, problems):
    """
    For each of the eight great cuisines, the outlines in topic/data/brush.json of its name's characters without 菜.
    Given by cuisine, not by character, as the page's names may be Traditional and these are Simplified.
    """
    outlines = read_json(os.path.join(TOPIC_DATA, "brush.json"))["characters"]
    names = {cuisine: re.sub("菜$", "", text["cuisine." + cuisine]["zh"]) for cuisine in kinds.CUISINE_EIGHT}
    problems += ["topic/data/brush.json has no outline for %s in the name of the cuisine %s" % (character, cuisine)
                 for cuisine, name in names.items() for character in name if character not in outlines]
    return {cuisine: [outlines.get(character) for character in name] for cuisine, name in names.items()}
