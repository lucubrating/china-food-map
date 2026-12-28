"""The entries of the map, for builder.py: read from the topic's records, checked, joined into entries,
and written in the files the page loads, one for each province.

A record has "id", "title" (in Simplified Chinese), "region", its province, and "refs", its sources: [{"w": a
source in topic/data/works.json, "loc": where in it}]. It may have "areas", the places it belongs to; "coord" and
"approx", where its dot is; "since", its year; "hant", {field: how its source writes it in Traditional Chinese};
and whatever fields its topic gives it (topic.FIELDS, what the page needs; topic.DETAIL_FIELDS, what an
entry's own page alone shows).
"""
import json
import os
import re

from build_pages import Pages, check_sort_names, nameless
from common import BUILT_DIR, CORE_DATA, HAN, SYLLABLES, TOPIC_DATA, chinese_strings, fail_on, fold, problem_with_also, read_json, read_texts

# How an English name stands: the name its source gives the entry; built on part, the official
# English name of what the entry is about; or not official.
ENGLISH_KINDS = ("official", "partial", "translated")


def mark_groups(records):
    """Give the places of one listing a shared "group": the records of one category with the same
    title in the same province, such as one item listed for two counties. They become one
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
        groups.append((title, len(found)))
    return groups


def link_split(records):
    """An item listed for places in several provinces is one entry in each province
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


def link_related(topic, categories, problems):
    """Give each entry its related entries (topic/data/related.json) as "related": [[entry id, role], ...],
    on the record that stands for the entry (the first of a group, see mark_groups): the role is
    what the other entry is to it. topic.RELATED gives each verb, read "A verb B", and what the other entry
    is to each end, A's then B's, as the page labels it (item.related.<role>); None means the role follows
    from the other entry's category (topic.related_role). They go in the order of the verbs,
    then by category (topic.RELATED_ORDER) and year. A link names any record of each entry, and the names of the two
    records it names, which must match. Both ends must be in one province, as the page finds the
    other entry in the province's records.
    """
    records = {}
    for key, found in categories.items():
        for record in found:
            record.pop("related", None)
            records[record["id"]] = (key, record)
    heads = {rid: (key, record) for rid, (key, record) in records.items() if record.get("group", rid) == rid}
    links, seen, found = read_json(os.path.join(TOPIC_DATA, "related.json"))["links"], {}, {}
    for link in links:
        if len(link) != 4 or link[1] not in topic.RELATED:
            problems.append("related: %r is not [id, verb, id, names] with a verb of %s" % (link, ", ".join(topic.RELATED)))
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
        wrong = topic.problem_with_link(verb, records[a][0], records[b][0])
        if wrong:
            problems.append("related: %s %s %s, but %s" % (a, verb, b, wrong))
            continue
        pair = frozenset(ends)
        if pair in seen:
            problems.append("related: %s and %s are linked twice (%s, %s)" % (a, b, seen[pair], verb))
            continue
        seen[pair] = verb
        for side, (end, other) in enumerate(zip(ends, ends[::-1])):
            role = topic.RELATED[verb][side] or topic.related_role(*heads[other])
            found.setdefault(end, []).append((list(topic.RELATED).index(verb), side, topic.RELATED_ORDER.index(heads[other][0]),
                                              heads[other][1].get("since") or 0, other, role))
    for end, related in found.items():
        heads[end][1]["related"] = [[other, role] for *_order, other, role in sorted(related)]
    return len(seen)


def merge_places(topic, records, fields, details, problems):
    """The page's entries in one category: each record cut down to `fields`, and the places of one
    listing (the records of a group) as one entry under the group's id. The entry has the first
    record's fields, with every place in "areas", every source in "refs" and the earliest year;
    "parts" lists the places, in the order of the records, each with what may differ between them
    (topic.PART_FIELDS). Their details become the entry's: those of its own id, with those of topic.JOINED_DETAILS
    joined in the order of the places.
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
                if key not in topic.PART_FIELDS and key not in ("refs", "related") and any(other.get(key) != record.get(key) for other in places):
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
            entry["parts"] = [{key: place[key] for key in topic.PART_FIELDS if key in place} for place in places]
            own = details.get(record["region"], {})
            found = [own.pop(place["id"]) if place["id"] != group else own.get(group) for place in places]
            found = [more for more in found if more]
            if found:
                joined = dict(own.get(group) or found[0])
                for key in topic.JOINED_DETAILS:
                    texts = []
                    for more in found:
                        if more.get(key) and more[key] not in texts:
                            texts.append(more[key])
                    if texts:
                        joined[key] = "；".join(texts)
                own[group] = joined
        out.append(entry)
    return out


def check_records(topic, records, region_ids, divisions, works, problems):
    """That every record is in a known province and in places inside it, cites known sources, and has an id of its own."""
    def inside(unit_id, ancestor_id):
        while unit_id:
            if unit_id == ancestor_id:
                return True
            unit_id = divisions[unit_id]["parent"]
        return False

    for key, found in records.items():
        for record in found:
            where = "%s %s" % (key, record.get("id"))
            if record.get("region") not in region_ids:
                problems.append("%s: unknown region %r" % (where, record.get("region")))
            for area in record.get("areas", []):
                if area not in divisions:
                    problems.append("%s: area %r is not in the divisions table" % (where, area))
                elif not inside(area, record.get("region")):
                    problems.append("%s: area %r is outside its region %r" % (where, area, record.get("region")))
            for ref in record.get("refs", []):
                if ref.get("w") not in works:
                    problems.append("%s: unknown work %r" % (where, ref.get("w")))
            # An entry without a position is drawn as a hollow dot under its province's name, so
            # it must be placed at its province alone.
            if key != topic.PROVINCIAL and not record.get("coord") and record.get("areas") != [record.get("region")]:
                problems.append("%s: no position, yet placed below its province" % where)
            # A dot moved toward a place the entry is named after must stay inside its areas.
            toward = record.get("toward")
            if toward and (toward not in divisions or not any(inside(toward, a) for a in record.get("areas", []))):
                problems.append("%s: its dot is moved toward %r, which is not inside its areas" % (where, toward))
        ids = [record["id"] for record in found]
        if len(ids) != len(set(ids)):
            problems.append("%s: duplicate ids" % key)


def read_table(name, key, region_ids, works, problems, others=()):
    """A table of figures, topic/data/<name>.json: under `key` a row for each province (or one of `others`), with a
    value for each of its "columns", and its "refs"."""
    table = read_json(os.path.join(TOPIC_DATA, name + ".json"))
    for region, row in table[key].items():
        if region not in region_ids and region not in others:
            problems.append("%s: unknown region %r" % (name, region))
        if len(row) != len(table["columns"]):
            problems.append("%s %s: %d values for %d columns" % (name, region, len(row), len(table["columns"])))
    for ref in table.get("refs", []):
        if ref.get("w") not in works:
            problems.append("%s: unknown work %r" % (name, ref.get("w")))
    return table


def read_names(records, pages, works, details, problems):
    """The English names of entries (topic/data/english_names.json), for their pages and for search, and the pinyin of
    every entry's name (topic/data/title_pinyin.json), for search. Returns {"english", "pinyin", "pinyin_also", "other_names"}.

    A name that is official, or built on part, names its source; the page adds it to the entry's sources.
    A record's other names ("other_names": [{"id", "title"}], another source's or an earlier one) have them too, by
    an id of their own, for search only. So does a page with a number (see Pages), by its id; its English
    name goes on its page, and its source joins the page's sources.
    """
    by_id = {record["id"]: record for record in records}
    numbered = {cid: page for cid, page in pages.collections.items() if page.get("number")}
    others = {other["id"]: record for record in records for other in record.get("other_names", [])}
    english = read_json(os.path.join(TOPIC_DATA, "english_names.json"))["names"]
    for rid, name in english.items():
        record, page = by_id.get(rid), numbered.get(rid)
        if not record and not page and rid not in others:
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
        if name.get("kind") != "translated" and not record and not page:
            problems.append("english_names %s: another name of an entry has only a translation" % rid)
        if "also" in name and (not record or not name["also"] or any(not one or HAN.search(one) or fold(one) in fold(name["en"]) for one in name["also"])):
            problems.append("english_names %s: also is for an entry, a list of other English names its own does not hold" % rid)
        if record:
            details.setdefault(record["region"], {}).setdefault(rid, {})["english"] = {key: value for key, value in name.items() if key != "also"}
        if page:
            page["english"] = {key: name[key] for key in ("en", "kind") if name.get(key)}
            if name.get("w") and name["w"] not in page["sources"]:
                page["sources"].append(name["w"])
    for cid in sorted(set(numbered) - set(english)):
        problems.append("english_names: no English name for the page %s (%s)" % (cid, numbered[cid]["zh"]))
    for record in records:
        group = record.get("group")
        if group and group != record["id"] and english.get(group, {}).get("en") != english.get(record["id"], {}).get("en"):
            problems.append("english_names %s: the places of one entry have different English names" % record["id"])
    source = read_json(os.path.join(TOPIC_DATA, "title_pinyin.json"))
    pinyin, also = source["pinyin"], source.get("also", {})
    for rid, reading in pinyin.items():
        if rid not in by_id and rid not in others and rid not in numbered:
            problems.append("title_pinyin: no entry %r" % rid)
        if not isinstance(reading, str) or not SYLLABLES.fullmatch(reading):
            problems.append("title_pinyin %s: %r is not one reading in toneless syllables" % (rid, reading))
    for rid in sorted(set(others) - set(pinyin)):
        problems.append("title_pinyin: no reading for %s, another name of %s" % (rid, others[rid]["title"]))
    for cid in sorted(set(numbered) - set(pinyin)):
        problems.append("title_pinyin: no reading for the page %s (%s)" % (cid, numbered[cid]["zh"]))
    # Other readings of a name, searched as well as its reading.
    for rid, readings in also.items():
        if rid not in pinyin:
            problems.append("title_pinyin: other readings for %r, which has no reading" % rid)
        elif problem_with_also(readings, pinyin[rid]):
            problems.append("title_pinyin %s: other readings %r %s" % (rid, readings, problem_with_also(readings, pinyin[rid])))
    return {"english": english, "pinyin": pinyin, "pinyin_also": also,
            "other_names": {record["id"]: record["other_names"] for record in records if record.get("other_names")}}


def read_intros(records, works, problems):
    """A short introduction for an entry, written for this map (topic/data/intros.json, if there is one):
    {record id: {"en", "zh", "refs"}}."""
    path = os.path.join(TOPIC_DATA, "intros.json")
    intros = read_json(path).get("intros", {}) if os.path.exists(path) else {}
    known = {record["id"] for record in records}
    for rid, intro in intros.items():
        if rid not in known:
            problems.append("intros: no entry %r" % rid)
        if not intro.get("en") or not intro.get("zh") or not intro.get("refs"):
            problems.append("intros %s: needs en, zh and refs" % rid)
        for ref in intro.get("refs", []):
            if ref.get("w") not in works:
                problems.append("intros %s: unknown work %r" % (rid, ref.get("w")))
    return intros


def order_works(topic, works, records, english, pages, tables):
    """The sources in the order the home panel lists them: by the category whose entries cite them
    most (in their refs or their English names), in the order of the categories, a source that only the topic's
    pages cite standing with those of the category the topic says (pages.cited); then those behind the tables of
    figures; then the rest (boundaries, place names, pinyin). Within each, the order of topic/data/works.json, which
    the file keeps as it is, then that of core/data/works.json.
    """
    categories = list(topic.CATEGORIES)
    cites = {}
    for rank, key in enumerate(categories):
        for record in records[key]:
            cited = {ref["w"] for ref in record.get("refs", [])}
            name = english.get(record["id"]) or {}
            if name.get("w"):
                cited.add(name["w"])
            for w in cited:
                tally = cites.setdefault(w, {})
                tally[rank] = tally.get(rank, 0) + 1
    for w, key in pages.cited.items():
        cites.setdefault(w, {categories.index(key): 1})
    figures = {ref["w"] for table in tables for ref in table.get("refs", [])}

    def rank_of(w):
        if w in cites:
            return min(cites[w], key=lambda rank: (-cites[w][rank], rank))
        return len(categories) if w in figures else len(categories) + 1

    position = {w: i for i, w in enumerate(works)}
    return {w: works[w] for w in sorted(works, key=lambda w: (rank_of(w), position[w]))}


def build_records(topic, region_ids, divisions):
    """Everything the page shows of the entries, from the topic's records: (data, problems)."""
    works, own_works = read_json(os.path.join(CORE_DATA, "works.json")), read_json(os.path.join(TOPIC_DATA, "works.json"))
    text = read_texts()["text"]
    problems, report = ["sources: %s is in core/data/works.json too" % w for w in own_works if w in works], []
    works = {**own_works, **works}
    records = topic.read_records(problems, report)
    misplaced = []
    check_records(topic, records, region_ids, divisions, works, misplaced)
    misplaced += nameless(topic, text)
    if misplaced:  # what follows looks every place and name up
        fail_on(misplaced + problems)
    grouped = [group for key in topic.CATEGORIES for group in mark_groups(records[key])]
    topic.prepare(records, divisions, problems)
    every = [record for key in topic.CATEGORIES for record in records[key]]
    pages = Pages(topic, records, works, divisions, text, problems)
    topic.build_pages(pages)
    links = link_related(topic, records, problems)

    figures = []

    def table(name, key, others=()):
        figures.append(read_table(name, key, region_ids, works, problems, others))
        return figures[-1]

    # The figures the page shades the provinces by, if there are any, and the topic's own tables, shown in the panel only.
    shaded = os.path.exists(os.path.join(TOPIC_DATA, "indicators.json"))
    tables = dict({"indicators": table("indicators", "rows")} if shaded else {}, **topic.read_tables(table))

    # A record from a source written in Traditional Chinese keeps that wording under "hant",
    # field by field. It is shown as it stands, like the official names of places.
    official = {}
    # The same fields as written there, for the English interface: {record id: {field: text}}.
    # Their source locators are written here in Simplified; builder.py adds them converted, so the
    # English interface shows "where in the source" in the source's own script too.
    as_written = {}
    for record in every:
        if not record.get("hant"):
            continue
        for field, said in record["hant"].items():
            if official.setdefault(record[field], said) != said:
                problems.append("%s: %s is written both %s and %s in Traditional Chinese" % (record["id"], record[field], official[record[field]], said))
        as_written[record["id"]] = dict({k: v for k, v in record["hant"].items() if v != record.get(k)},
                                        refs=[dict(ref) for ref in record.get("refs", [])])
        # "own" is the title in the source's script where that is not the Simplified title, for the
        # name in an entry's address.
        own = record["hant"].get("title")
        if own and own != record["title"]:
            record["own"] = own
    intros = read_intros(every, works, problems)
    details = {}
    for record in every:
        # "unused" marks a stated position that was set aside.
        if "stated_not_used" in record:
            record["unused"] = True
        found = {key: record[key] for key in topic.DETAIL_FIELDS if record.get(key)}
        if record["id"] in intros:
            found["intro"] = intros[record["id"]]
        if found:
            details.setdefault(record["region"], {})[record["id"]] = found
    names = read_names(every, pages, works, details, problems)
    data = dict(names, official=official, as_written=as_written, details=details, pages=pages, tables=tables,
                sort_names=check_sort_names(topic, text, problems),
                works=order_works(topic, works, records, names["english"], pages, figures))
    for key in topic.CATEGORIES:
        data[key] = merge_places(topic, records[key], topic.FIELDS[key], details, problems)
        for entry in data[key]:
            entry.update(pages.on_entries.pop(entry["id"], {}))
    problems += ["pages: %s, which a page says something of, is no entry" % rid for rid in pages.on_entries]
    add_former_ids(topic, data, problems)
    report.append("related entries: %d links" % links)
    if grouped:
        report.append("entries with several places, each place a dot: %d (%s)" % (len(grouped), "、".join("%s %d" % group for group in grouped)))
    data["report"] = report
    return data, problems


def add_former_ids(topic, data, problems):
    """Give each entry the ids its records had before (topic/data/overrides/former-ids.json) as "was",
    so an address that still names one opens the entry. A former id must be no record's id now,
    or the address could open the wrong entry."""
    former = read_json(os.path.join(TOPIC_DATA, "overrides", "former-ids.json"))["ids"]
    owner = {}
    for key in topic.CATEGORIES:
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


def record_file(region):
    return os.path.join(BUILT_DIR, "records", region.replace(":", "-") + ".js")


def build_record_files(topic, data, region_ids, strings):
    """One file per province with that province's records. Returns ({path: text}, counts), and
    adds the Chinese texts in the files to `strings`.

    `region` is left out of each record, because the file it is in says which province it
    belongs to; the page puts it back. If the topic has areas, topic.AREA_FIELD gives what the province and the
    places in it have of them, each only where that is not the same as for the place it lies in.
    """
    groups = {region: {key: [] for key in topic.CATEGORIES} for region in sorted(region_ids)}
    for key in topic.CATEGORIES:
        for record in data[key]:
            groups[record["region"]][key].append({k: v for k, v in record.items() if k != "region"})
    outputs = {}
    for region, group in groups.items():
        # "own" is already in its source's script, so it is not among the texts to convert.
        chinese_strings({key: [{k: v for k, v in record.items() if k != "own"} for record in records]
                         for key, records in group.items()}, strings)
        value = dict(group, **{topic.AREA_FIELD: data["pages"].place_areas.get(region, {})}) if topic.AREA_FIELD else group
        body = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        outputs[record_file(region)] = (
            "/* Generated by build.py. Do not edit; edit the data folders of core/ and topic/ and rebuild. */\n"
            "(window.ATLAS_RECORDS=window.ATLAS_RECORDS||{})[%s]=%s;\n" % (json.dumps(region), body))
    # The count of the second category of a pair takes in the entries of the first that are of both ("dual"), as
    # its switch shows them; "dual" says how many, so a total can count each entry once.
    counts = {}
    for region, group in groups.items():
        counts[region] = {key: len(group[key]) for key in topic.CATEGORIES}
        dual = sum(1 for record in group[topic.PAIR["first"]] if record.get("dual")) if topic.PAIR else 0
        if dual:
            counts[region][topic.PAIR["second"]] += dual
            counts[region]["dual"] = dual
    return outputs, counts


def build_dots(topic, data):
    """Where every entry is, and nothing else: {province id: {category: [lon, lat, lon, ...],
    "wide": {category: n}}}, where "wide" counts the entries placed at the province alone. The entries
    of both categories of a pair are under "dual", as either switch shows them.

    The page draws these as small quiet dots in the provinces that are not open, so the whole
    map shows where entries lie before any province's records have been fetched; the entries
    placed at a province alone get one dot for each category, under the province's name. Two decimal
    places, about a kilometre, is finer than a dot at that scale.
    """
    dots = {}
    for key in placed(topic):
        for entry in data[key]:
            own = dots.setdefault(entry["region"], {})
            kind = "dual" if entry.get("dual") else key
            for record in entry.get("parts") or [entry]:  # an entry with several places has a dot for each
                if record.get("coord"):
                    own.setdefault(kind, []).extend([round(record["coord"][0], 2), round(record["coord"][1], 2)])
                else:
                    wide = own.setdefault("wide", {})
                    wide[kind] = wide.get(kind, 0) + 1
    return dots


def placed(topic):
    """The categories with dots on the map: all but the one of a province as a whole, if the topic has one."""
    return [key for key in topic.CATEGORIES if key != topic.PROVINCIAL]


def detail_file(region, language=None):
    parts = [BUILT_DIR, "details"] + ([language] if language else []) + [region.replace(":", "-") + ".js"]
    return os.path.join(*parts)


def build_detail_files(topic, details, converters):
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
            return {k: (v if k in topic.AS_WRITTEN or k in ("en", "w") else converted(v, converter)) for k, v in value.items()}
        return value

    outputs = {}
    for language, converter in [(None, None)] + sorted(converters.items()):
        for region, found in sorted(details.items()):
            if converter:
                # The entry's English name (topic/data/english_names.json) is shown in every interface
                # where it is official, and otherwise in the English one alone.
                found = {rid: {k: v for k, v in more.items() if k != "english" or v.get("kind") == "official"} for rid, more in found.items()}
                found = {rid: more for rid, more in found.items() if more}  # none leaves the file empty, as the page asks for it
            value = converted(found, converter) if converter else found
            body = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            outputs[detail_file(region, language)] = (
                "/* Generated by build.py. Do not edit; edit the data folders of core/ and topic/ and rebuild. */\n"
                "(window.ATLAS_DETAILS=window.ATLAS_DETAILS||{})[%s]=%s;\n" % (json.dumps(region), body))
    return outputs
