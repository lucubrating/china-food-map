"""What this map's topic, food, adds to the build: the categories of entries and what is read of them, the ways
the map sorts them, and the pages of the panel. core/scripts/ uses the names and functions here as `topic`.
"""
import glob
import os
import re

import cuisine_pages
import kinds
import registers
from build_records import link_split
from common import TOPIC_DATA, read_json, read_texts
from divisions import Divisions

# Words of the topic, which no general script, style or text may have.
WORDS = re.compile(
    r"food|cuisine|ethnic|dish(?!ed)|\bcook|heritage|\bagi|\bagri|\bgis?\b|farm|(?<!itertools\.)product|\bcrops?\b|\btea\b|\bpears?\b|unesco|\bfao\b|giahs|"
    r"cnipa|aqsiq|yearbook|\bregisters?\b|notice|\bbatch|菜|食|茶|梨", re.I)

# The categories of entries, in the order the page lists them: dishes, then `categories` in topic/js/settings.js.
CATEGORIES = ("dishes", "heritage", "farm", "products", "agi")
PROVINCIAL = "dishes"  # the category of a province as a whole, without dots
USUAL = "products"  # the category of a page's row that names none
# A geographical indication product may also be an agricultural product geographical indication ("Agri-GI"): it is
# drawn and listed as a product, marked "dual", and counts in both. The year it first became the later of the two is
# in one of these fields.
PAIR = {"first": "products", "second": "agi", "firstSince": "gi_since", "secondSince": "agi_since"}
# Fields of each record that the page needs. The rest (long area texts, remarks, coordinate
# ranges, notes on how a record was placed) stay in data/ and out of what visitors download.
FIELDS = {
    "dishes": ("id", "title", "cuisines", "region", "listed", "refs", "related"),
    "heritage": ("id", "title", "own", "kinds", "farmingWays", "cuisines", "level", "region", "areas", "place", "body", "since", "refs", "coord", "approx", "collections", "elsewhere", "related"),
    "products": ("id", "title", "own", "kinds", "cuisines", "region", "areas", "applicant", "gov", "since", "earlier", "gi_since", "agi_since", "earlier_names", "scheme", "mark", "refs", "coord", "approx", "pulled", "unused", "toward", "dual", "collections", "related"),
    # Agricultural product geographical indications that are not also GI products ("Agri-GIs").
    "agi": ("id", "title", "kinds", "cuisines", "region", "areas", "holder", "gov", "no", "since", "refs", "coord", "approx", "pulled", "unused", "toward", "collections", "related"),
    "farm": ("id", "title", "kinds", "farmingWays", "cuisines", "region", "areas", "batch", "since", "refs", "coord", "approx", "collections", "related"),
}
# What an entry's own page shows beyond that. These are long, and wanted for one entry at a time,
# so they go in a file of their own for each province (built/details/), loaded when an entry's
# page is first opened there.
DETAIL_FIELDS = ("area", "remark", "marks", "listed_by", "agi")
# What may differ between the places of one entry (mark_groups in build_records.py): each place keeps its own in
# the entry's "parts". Any other field must be the same for all of them.
PART_FIELDS = ("id", "areas", "place", "body", "since", "batch", "coord", "approx")
JOINED_DETAILS = ("area", "remark")  # details that may differ between them too, put one after another
# Detail fields that keep the source's own script and are never converted.
AS_WRITTEN = ("marks",)
# CNIPA's notices that recognised the agriculture ministry's registrations as geographical
# indication products.
AGI_NOTICES = ("625", "632", "640", "646", "657", "663", "677", "687")
# Links between related entries (topic/data/related.json): each verb, read "A verb B", and what the
# other entry is to each end, A's then B's, as the page labels it (item.related.<role>). None
# means the role follows from the other entry's category (related_role).
RELATED = {
    "same": (None, None),                   # the same food
    "part-of": ("broader", "narrower"),     # A lies within B: a maker, area or item of it
    "made-from": ("material", "product"),   # A is made from B
    "of-breed": ("breed", "product"),       # A, eggs or meat, comes from B, an animal breed
    "uses": ("ingredient", None),           # A, a dish or technique, uses B
}
# A heritage entry is a making technique where its name says so; one with a way of
# farming is a farming tradition, as farm systems are; any other is a tradition.
TECHNIQUE_WORDS = ("技艺", "工艺", "技术", "制茶")
# The order of a page's related entries: by verb (RELATED), side, then category and year.
RELATED_ORDER = ("heritage", "farm", "products", "agi", "dishes")

# The two ways the map sorts entries, each with a page for every member and an overview of their families: kinds of
# food, by what the food is (kind:1544 for Pears), and ways of farming, by how it is produced (farming:1, Terraces),
# whose families are sectors. The farm heritage systems and the heritage traditions of growing, catching or
# gathering have ways of farming in place of kinds.
SORTS = {
    "kind": {
        "field": "kinds",  # of a record: the members it has
        "families": kinds.FAMILY_OF,  # member: family, in the order of the list
        "numbers": kinds.NUMBER_OF, "pages": kinds.KIND_OF_NUMBER,  # the number of a member's page, and the member a number leads to
        "layers": ("heritage", "products", "agi"),  # the categories sorted so
        "layer": "products",  # the one its pages are counted under
    },
    "farming": {
        "field": "farmingWays", "families": kinds.FARMING_FAMILY_OF, "numbers": kinds.FARMING_NUMBER_OF, "pages": kinds.FARMING_OF_NUMBER,
        "layers": ("heritage", "farm"), "layer": "farm",
        "file": "farming",  # one file for all its families
    },
}
AREA_FIELD = "cuisines"  # of a record, and of a province's file: the regional cuisines, which have areas on the map
NAMED = {"cuisine": list(kinds.CUISINES) + list(kinds.CUISINE_OF)}  # other pages found by the names in topic/data/sort_names.json
# 徽菜 is also found by the name of 安徽菜, which some sources use for the same cuisine.
NAMESAKES = {"cuisine:" + inner: "cuisine:" + outer for outer, inner in kinds.CUISINE_AROUND.items()}


def read_records(problems, report):
    """Every record in data/, as the site lists them, by category. The products left out as not food, and those a
    later notice publishes again, go in `report`, lines for the end of the build. Also used to list the records
    whose names are read into pinyin (topic/data/title_pinyin.json).
    """
    dishes = read_json(os.path.join(TOPIC_DATA, "dishes.json"))
    # A dish whose name its source misspells takes the right one; the source's is searched as well.
    respelt = read_json(os.path.join(TOPIC_DATA, "overrides", "dish-names.json"))["names"]
    for dish in dishes:
        name = respelt.pop(dish["id"], None)
        if name and name["source"] == dish["title"]:
            dish.update(title=name["title"], other_names=[{"id": "source:" + dish["id"], "title": name["source"]}])
        elif name:
            problems.append("dish-names: %s is not %s in topic/data/dishes.json" % (dish["id"], name["source"]))
    problems.extend("dish-names: no dish %s" % rid for rid in respelt)
    # Taiwan's and Macau's heritage entries come from other registers, each in a file of its own.
    heritage = read_json(os.path.join(TOPIC_DATA, "heritage.json"))
    for path in sorted(glob.glob(os.path.join(TOPIC_DATA, "heritage_*.json"))):
        heritage += read_json(path)
    farm = read_json(os.path.join(TOPIC_DATA, "farm_heritage.json"))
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
    paths = glob.glob(os.path.join(TOPIC_DATA, "products", "*.json"))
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
    # the same way, once it takes the later name (topic/data/overrides/same-products.json). Its own name
    # is kept, with its id, under "other_names", which search also looks through (as it does an
    # AGI's name, below), and with its notice's year under "earlier_names", which its page shows.
    same = read_json(os.path.join(TOPIC_DATA, "overrides", "same-products.json"))["titles"]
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
    # An agricultural product geographical indication (topic/data/agi.json) registered by the agriculture
    # ministry is joined to the product it is: its number, year and holder go on the product's page
    # (and its area, where the two offices protect it side by side),
    # and its year counts toward the product's first year. "converted" marks one that CNIPA
    # recognised as a geographical indication product by the notices that took the registrations
    # over; the others were protected by both offices side by side.
    for entry in read_json(os.path.join(TOPIC_DATA, "agi.json")):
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
    # The Agri-GIs that are no GI product are entries of their own (topic/data/agi_entries.json, written
    # by the importer from topic/data/agi.json), left out where they are not food, as products are.
    agi = [record for record in read_json(os.path.join(TOPIC_DATA, "agi_entries.json")) if kinds.is_food(record)]
    # Products that were registered as origin marks before their present scheme or under another
    # name (topic/data/origin_marks.json; a mark that is otherwise an Agri-GI alone is a product itself):
    # "mark" is the first year they were, with the name the notices give where it is another one,
    # which search also finds.
    by_id = {record["id"]: record for record in products}
    for row in read_json(os.path.join(TOPIC_DATA, "origin_marks.json"))["marks"]:
        record = by_id.get(row["id"])
        if not record or record["title"] != row["title"]:
            problems.append("origin_marks: %s is not %s" % (row["id"], row["title"]))
            continue
        record["mark"] = [row["since"]] + ([row["name"]] if row.get("name") else [])
        cited = {ref["w"] for ref in record["refs"]}
        record["refs"] = record["refs"] + [ref for ref in row["refs"] if ref["w"] not in cited]
        if row.get("name"):
            record["other_names"] = record.get("other_names", []) + [{"id": "mark:" + row["id"], "title": row["name"]}]
    # A note on what such a name means, or on a dish, is a text keyed by the entry's id.
    noted = {dish["id"] for dish in dishes} | {record["id"] for record in products if len(record.get("mark", [])) > 1}
    for key in read_texts()["text"]:
        if key.startswith("item.note.") and key[len("item.note."):] not in noted:
            problems.append("text: %s is about no dish, and no entry with another name as an origin mark" % key)
    if skipped:
        report.append("products left out as not food: %d" % len(skipped))
    if replaced:
        report.append("earlier entries left out, replaced by a later notice: %d (%s)" % (len(replaced), "、".join(replaced)))
    return {"dishes": dishes, "heritage": heritage, "farm": farm, "products": products, "agi": agi}


def prepare(records, divisions, problems):
    """What the pages need of the records beyond what the files hold, once the places of one entry are grouped."""
    for key in CATEGORIES:
        for record in records[key]:
            problems.extend(kinds.check_cuisines(record, key) + (kinds.check(record, key) if key != "dishes" else []))
    heritage, products, agi = records["heritage"], records["products"], records["agi"]
    items = {}
    for record in heritage:
        items.setdefault(record.get("group"), set()).add(record["refs"][0].get("loc"))
    for group in sorted(group for group, numbers in items.items() if group and len(numbers) > 1):
        problems.append("heritage %s: one title under several register items" % group)
    link_split(heritage)
    for record in products:
        if record.get("agi"):
            record["dual"] = True
    first_years(products)
    titles = {record["title"] for record in products}
    for record in agi:
        if record["title"] in titles:
            problems.append("agi %s: %s is also a GI product, but not joined to it in topic/data/agi.json" % (record["id"], record["title"]))
    # Lists show who an entry is filed under only where that says more than its place does.
    # "body" marks a heritage entry filed under an organisation: the register's field holds either
    # that or a plain place, and a place ends in the word for a kind of unit. "gov" marks a
    # product whose applicant is the government (in Taiwan, the office) of a unit the product is
    # placed in, which the place already says.
    table = Divisions()
    for record in heritage:
        if record.get("place") and not re.search(r"[省市县区州盟旗]$", record["place"]):
            record["body"] = True
    for record in products + agi:
        named = re.match(r"(.+?)(人民政府|政府|公所)$", record.get("applicant", record.get("holder", "")))
        if named and set(table.locate(named.group(1), record["region"])) & set(record["areas"]):
            record["gov"] = True


def first_years(products):
    """The years of a product beside that of the notice it was read from ("since").

    "earlier" is the earliest year the sources in hand give for it, where that is another: the year of a notice that
    its own replaces or repeals, by the remark there, that of an agricultural product geographical indication it is,
    or that of an origin mark it was. Lists show it in place of the notice's year, and an entry's page leads with it.

    Where a product that is also an Agri-GI was one before the other, the later year is kept: "gi_since", the year
    one that was an Agri-GI first became a geographical indication product, or "agi_since", the year one that was a
    geographical indication product first became an Agri-GI. With the time axis on, it is the first alone until then.
    """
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


def related_role(key, record):
    """What an entry of category `key` is to an entry it is the same food as, or that it uses:
    its making technique, farming tradition, tradition, product or dish."""
    if key == "heritage":
        if record.get("farmingWays"):
            return "farming"
        return "technique" if any(word in record["title"] for word in TECHNIQUE_WORDS) else "tradition"
    return {"farm": "farming", "products": "product", "agi": "product", "dishes": "dish"}[key]


def problem_with_link(verb, a, b):
    """What is wrong with a link of this verb between entries of these two categories, or ""."""
    return "only a dish or a heritage entry uses a product" if verb == "uses" and a not in ("dishes", "heritage") else ""


def build_pages(pages):
    """The pages of the registers and of the lists some entries are on, of the kinds of food and the ways of farming,
    and of the cuisines."""
    registers.build(pages)
    for sort in SORTS:
        pages.add_sort(sort)
    cuisine_pages.build(pages)


def read_tables(table):
    """Food supply per person, from food balance sheets: the mainland, Hong Kong, Macau and Taiwan
    side by side, and Taiwan's own sheet. Shown in the panel only, never as shading."""
    return {"supply": {"compared": table("supply", "areas", others=("mainland",)), "taiwan": table("supply_taiwan", "areas")}}
