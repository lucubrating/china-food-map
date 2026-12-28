"""The pages of the panel that list entries, for builder.py: Pages gathers them, the topic's own
(topic.build_pages) and a page for each member of the ways the map sorts entries (add_sort).
"""
import collections
import os

from common import HAN, SYLLABLES, TOPIC_DATA, fold, problem_with_also, read_json


class Pages:
    """What the pages of a map hold, filled in by topic.build_pages(pages).

    lists        the lists some collections are on, by id: {"en", "zh", "tag": {"en", "zh"}}.
    collections  every page by id, with what the page needs before its rows are loaded: its name in Simplified
                 Chinese ("zh"), the category its entries are of ("layer"), "count" and "provinces". An overview
                 has "overview", its id. One with a "number" is searched by its name, as an entry is.
    members      the rows of a page, by the page's id: {"members": rows}, or what an overview lists.
    families     the rows of the sorts' pages: {file: rows}, for built/families/<file>.js.
    files        the topic's own files: {name: value}, for built/<name>.js, window.ATLAS_<NAME>.
    areas        the shapes for built/areas.js (build_areas.encode_zones), if the topic has areas.
    place_areas  {province: {place in it: what has it}}, for the provinces' files of records.
    on_entries   {entry id: {field: value}}: what a page says of an entry on the entry's own page.
    cited        {source: category}: the sources only the topic's pages cite, to stand with that category's.
    """

    def __init__(self, topic, records, works, divisions, text, problems):
        self.topic, self.records, self.works, self.divisions, self.text, self.problems = topic, records, works, divisions, text, problems
        self.lists, self.collections, self.members, self.families, self.files = {}, {}, {}, {}, {}
        self.areas, self.place_areas, self.on_entries, self.cited = None, {}, {}, {}
        self.written = {}  # {record id: where it is, as its Traditional source writes the places}
        self.category = {record["id"]: key for key, found in records.items() for record in found}
        self.fields = [sort["field"] for sort in topic.SORTS.values()] + ([topic.AREA_FIELD] if topic.AREA_FIELD else [])
        self.since = ["since", "earlier"] + ([topic.PAIR["firstSince"], topic.PAIR["secondSince"]] if topic.PAIR else [])

    def where(self, record, hant=False):
        """Where a record is, below its province, as the lists say it: 丽水市缙云县, several places joined by 、.
        Empty for one placed at its province only. With `hant`, as a source in Traditional Chinese writes it."""
        places = []
        for area in record.get("areas", []):
            names, at = [], area
            while at and at != record["region"]:
                unit = self.divisions[at]
                names.insert(0, hant and unit.get("hant") or unit["name"])
                at = unit["parent"]
            if names:
                places.append("".join(names))
        return "、".join(places)

    def rows(self, found, layer):
        """One row for each entry of `found`, records of any category, with its dot, sorted by province. A row of
        another category than `layer`, the page's, names its own. An entry with several places (a group) has a dot
        for each in "parts", with that place and year; its row joins the places and gives the earliest year."""
        rows, by_group = [], {}
        for record in found:
            one = {"id": record["id"]}
            for key, value in [("where", self.where(record))] + [(key, record.get(key)) for key in self.since + ["coord", "approx"]]:
                if value:
                    one[key] = value
            if record.get("hant"):
                written = self.where(record, hant=True)
                if written != self.where(record):
                    one["where_hant"] = written
            group = record.get("group")
            row = by_group.get(group)
            if row is None:
                row = {"id": group or record["id"], "title": record["title"], "region": record["region"]}
                row.update({key: record[key] for key in self.fields if record.get(key)})
                if self.category[record["id"]] != layer:
                    row["layer"] = self.category[record["id"]]
                # An entry of both categories of a pair, shown by either switch.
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
        for row in rows:
            for one in [row] + row.get("parts", []):
                if "where_hant" in one:
                    self.written[one["id"]] = one.pop("where_hant")
        rows.sort(key=lambda row: (row["region"], row["id"]))
        return rows

    def tagged(self, found, layer):
        """The same rows, each with the lists' collections its entry is in, for its tags."""
        rows, by_id = self.rows(found, layer), {record["id"]: record for record in found}
        for row in rows:
            record = by_id.get(row["id"]) or next((one for one in found if one.get("group") == row["id"]), None)
            if record and record.get("collections"):
                row["collections"] = list(record["collections"])
        return rows

    def add_sort(self, name):
        """The pages of one way the map sorts entries (topic.SORTS): one for each member with entries, named
        <sort>:<number>, with the member under the sort's name, and an overview of their families, named by the sort.

        Its rows go in a file for each family, or in one, and each names its entry's members, so that a page takes
        its own. `dual` counts the entries of both categories of a pair, which `by` counts under the first.
        The overview gives how many entries there are, how many each member has, and how many each family has, an
        entry once in a family even where it has two of its members."""
        topic, sort = self.topic, self.topic.SORTS[name]
        by_member = {}
        for key in sort["layers"]:
            for record in self.records[key]:
                for member in record.get(sort["field"]) or []:
                    if member in sort["families"]:
                        by_member.setdefault(member, []).append(record)
        page_of = {member: "%s:%d" % (name, number) for member, number in sort["numbers"].items()}
        members = [member for member in sort["families"] if by_member.get(member)]
        held, files = {}, {}  # family -> its entries' ids; file -> its rows by id
        for member in members:
            rows, family = self.tagged(by_member[member], topic.USUAL), sort["families"][member]
            by_layer = collections.Counter(row.get("layer", topic.USUAL) for row in rows)
            page = self.collections[page_of[member]] = {
                name: member, "zh": self.text["%s.%s" % (name, member)]["zh"], "layer": sort["layer"], "count": len(rows),
                "provinces": len({row["region"] for row in rows}),
                "by": {one: by_layer[one] for one in sort["layers"] if by_layer[one]},
            }
            dual = sum(1 for row in rows if row.get("dual"))
            if dual:
                page["dual"] = dual
            own = files.setdefault(sort.get("file") or family, {})
            for row in rows:
                own.setdefault(row["id"], row)
            held.setdefault(family, set()).update(row["id"] for row in rows)
        year = lambda row: row.get("earlier") or row.get("since") or 9999
        for file, rows in files.items():
            self.families[file] = sorted(rows.values(), key=lambda row: (row["region"], year(row), row["id"]))
        self.collections[name] = {
            "overview": name, "count": len(set().union(*held.values())),
            "members": {member: self.collections[page_of[member]]["count"] for member in members},
            "families": {family: len(held[family]) for family in dict.fromkeys(sort["families"].values()) if family in held},
        }


def named_members(topic):
    """{sort: its members}, all that are found by name: the ways the map sorts entries, and the topic's other
    pages that are (topic.NAMED). The name of a member is the text <sort>.<member>."""
    return dict({name: list(sort["families"]) for name, sort in topic.SORTS.items()}, **topic.NAMED)


def nameless(topic, text):
    """A problem for each member of a sort, or family of them, that has no name among the texts."""
    named = ["%s.%s" % (sort, member) for sort, members in named_members(topic).items() for member in members]
    named += ["%s.%s.%s" % (name, one, family) for name, sort in topic.SORTS.items() for family in dict.fromkeys(sort["families"].values()) for one in ("family", "entries")]
    return ["text %s: a member of a sort, or a family of them, without a name" % key for key in named if key not in text]


def check_sort_names(topic, text, problems):
    """The names the search box finds each member of a sort by (topic/data/sort_names.json), checked:
    {sort: {member: {"pinyin", "zh", "en", "forms", "holds"}}}.

    pinyin  the reading of the member's Chinese name, toneless syllables, or a list with the reading
            first and other readings searched as well.
    zh      its other Chinese names, each with its reading: {"别名": "bie ming"}. Shown beside a result
            that one of them matched ("Also named 别名").
    en      its other English names, shown so in the English interface.
    forms   its English name spelt otherwise or in the singular: matched, never shown.
    holds   narrower ones that come under it, each with its reading and English names, the first of
            which is shown: {"小类": {"pinyin": "xiao lei", "en": ["Subsort"]}}. Shown beside a
            result that one of them matched ("Includes 小类").
    Another name is never part of the member's own name, which already finds it, and belongs to one
    member only, of all the sorts, never being another's name; but for the two of a pair in
    topic.NAMESAKES, {member: another whose name some sources give it}.
    """
    source = read_json(os.path.join(TOPIC_DATA, "sort_names.json"))
    known = named_members(topic)
    hans = lambda value: len(HAN.findall(value))  # noqa: E731
    owner = {}  # every name, folded, to the member it finds, <sort>:<member>
    for sort, members in known.items():
        for member in members:
            page = "%s:%s" % (sort, member)
            if member not in source.get(sort, {}):
                problems.append("sort_names: no entry for %s" % page)
            for language in ("zh", "en"):
                name = fold(text["%s.%s" % (sort, member)][language])
                if owner.setdefault(name, page) != page:
                    problems.append("sort_names: the name of %s is also %s" % (page, owner[name]))
    for sort, entries in source.items():
        for member, entry in entries.items():
            page = "%s:%s" % (sort, member)
            if member not in known.get(sort, ()):
                problems.append("sort_names: no %s is known" % page)
                continue
            zh, en = (text["%s.%s" % (sort, member)][language] for language in ("zh", "en"))
            for key in sorted(set(entry) - {"pinyin", "zh", "en", "forms", "holds"}):
                problems.append("sort_names %s: unknown field %r" % (page, key))
            readings = entry.get("pinyin")
            readings = [readings] if isinstance(readings, str) else readings or [""]
            if not all(isinstance(one, str) and SYLLABLES.fullmatch(one) and len(one.split()) == hans(zh) for one in readings):
                problems.append("sort_names %s: %r is not a reading of %s" % (page, entry.get("pinyin"), zh))
            elif len(readings) > 1 and problem_with_also(readings[1:], readings[0]):
                problems.append("sort_names %s: other readings %r %s" % (page, readings[1:], problem_with_also(readings[1:], readings[0])))
            others = [(name, zh) for name in entry.get("zh", {})] + [(name, en) for name in entry.get("en", []) + entry.get("forms", [])]
            held = entry.get("holds", {})
            for name, inner in held.items():
                if set(inner) != {"pinyin", "en"} or not inner["en"]:
                    problems.append("sort_names %s: %r needs a reading and an English name" % (page, name))
                    continue
                others += [(name, zh)] + [(one, en) for one in inner["en"]]
            for name, said in list(entry.get("zh", {}).items()) + [(name, inner.get("pinyin")) for name, inner in held.items()]:
                if hans(name) != len(name) or not isinstance(said, str) or not SYLLABLES.fullmatch(said) or len(said.split()) != len(name):
                    problems.append("sort_names %s: %r, read %r, is not a Chinese name and its reading" % (page, name, said))
            for name, own in others:
                if not isinstance(name, str) or not name.strip():
                    problems.append("sort_names %s: an empty name" % page)
                elif fold(name) in fold(own):
                    problems.append("sort_names %s: %r is part of its own name, which finds it already" % (page, name))
                elif owner.setdefault(fold(name), page) not in (page, topic.NAMESAKES.get(page)):
                    problems.append("sort_names %s: %r also names %s" % (page, name, owner[fold(name)]))
    return source
