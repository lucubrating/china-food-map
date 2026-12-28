"""The words of the interface and the names in Traditional Chinese, for builder.py.

The data is kept in Simplified Chinese. A language in core/data/text.json that names character "forms" ("tw"
or "hk") is written in Traditional Chinese, converted here by hant.py: its interface text goes into
text.js already converted, and the names in the data go into a table of their own that the page loads in
that language only.
"""
import os
import re

from common import BUILT_DIR, TOPIC_DATA, chinese_strings, read_texts
from hant import Converter


def names_file(key):
    return os.path.join(BUILT_DIR, "names", key + ".js")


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


READ_PATH = os.path.join(TOPIC_DATA, "hant-read.json")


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


def wanted(topic):
    """The texts whose keys the page puts together from what the topic sets: the names of its categories, and what it
    says of its sorts and of related entries."""
    keys = ["layer.%s.%s" % (key, one) for key in topic.CATEGORIES if key != topic.PROVINCIAL for one in ("label", "one", "short", "stat", "count")]
    if topic.PROVINCIAL:
        keys += [topic.PROVINCIAL + ".label", topic.PROVINCIAL + ".one", "item.alike." + topic.PROVINCIAL]
    if topic.PAIR:
        keys.append("layer.%s.countOnly" % topic.PAIR["second"])
    for sort in topic.SORTS:
        keys += [one % sort for one in ("%s.title", "collection.%s", "collection.hint.%s", "collection.map.%s", "collection.map.%s.overview",
                                        "collection.overview.note.%s", "item.alike.%s", "item.%s.link", "%s.families.label", "%s.families.all")]
        keys += ["%s.family.%s.short" % (sort, family) for family in dict.fromkeys(topic.SORTS[sort]["families"].values())]
    return keys + ["item.related." + role for roles in topic.RELATED.values() for role in roles if role]


def unwanted(topic, figures):
    """How the keys begin of the texts that the page asks for only where a topic has what they are about: entries in
    two categories at once, areas on the map, entries that a source lists in several provinces, tables of figures."""
    return tuple(start for has, starts in (
        (topic.PAIR, ("item.dual", "place.pair", "overview.pair", "collection.pair")),
        (topic.AREA_FIELD, ("boundaries.",)),
        (any("elsewhere" in fields for fields in topic.FIELDS.values()), ("item.elsewhere",)),
        (figures, ("figures.name",)),
    ) if not has for start in starts)


def build_text(topic, converters, names, page_files, figures):
    """The words of the interface in every language, from core/data/text.json and the topic's own (read_texts).

    Returns (value, problems). Each entry must have a text for every language, and the names in
    braces that the page fills in must be the same in each, unless the entry lists the names it
    may use under "vars": languages then differ in which of them they need. Every key that
    index.html or a script (`page_files`) asks for by name must be in the table, and so must the names of the
    members of the sorts and of their families.

    A language with a converter takes the text it is made "from" and converts it, unless the
    entry gives a text under the language's own key, which is used as it stands: that is how the
    Traditional interface is given Taiwan's words where they differ. `names` gives the address of
    the table of converted names for each such language, and `figures` whether the map has any tables of figures.
    """
    source = read_texts()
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

    asked, perhaps = set(wanted(topic)), set()
    for path in page_files:
        text = open(path, encoding="utf-8").read()
        # Only keys written out in full: t('places.title'), not t('layer.' + key + '.label').
        asked.update(re.findall(r"\bt\('([\w.-]+)'\s*[,)]", text))
        asked.update(re.findall(r"data-t(?:-[a-z-]+)?=\"([\w.-]+)\"", text))
        perhaps.update(re.findall(r"\bTEXT\.has\('([\w.-]+)'\)", text))  # shown if there is such a text
    for key in sorted(asked - perhaps - set(source["text"])):
        if key.startswith(unwanted(topic, figures)):
            continue
        problems.append("text %s: asked for by the page but not in core/data/text.json or the topic's" % key)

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
