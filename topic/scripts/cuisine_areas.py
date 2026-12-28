"""Which cuisines each place has.

topic/data/cuisines.json gives each regional cuisine and branch the places its sources name ("area", less
"except"). A cuisine of one or more peoples has "peoples" as well: its area is then where to look for
them, and a county in it has the cuisine if they are FLOOR per cent or more of its population
(topic/data/peoples.json), as it has the regional one if the Han are. A place has two cuisines at most, the
two whose people are the most; the first of the two is the larger. "counted" adds a people without a
cuisine to one that has it, or to the Han; any other is of no cuisine, but where one is of all the
OTHERS. "places" sets the few by hand.

The rest, from the places to the shapes on the map, is in core/scripts/build_areas.py; cuisine_pages.py uses both.
"""
from build_areas import NAMED, Places, outer_points

FLOOR = 10  # per cent of a county's population
HAN = "han"
OTHERS = "others"  # in "peoples": everyone who is not Han, but for the peoples of another cuisine looked for there
REGIONAL = "regional"  # in "places": the regional cuisine of the place, or its branch there


class CuisinePlaces(Places):
    """The places of the map, each with its cuisines, one or two."""

    # The census counts the two parts of this city apart, and the southern one is of another cuisine's area than the rest.
    apart = {"cn:632801-south": {"of": "cn:632801", "name": "唐古拉山镇", "south": 35.5}}

    def __init__(self, divisions, source, peoples, around):
        self.peoples = peoples["places"]
        self.around = around  # a cuisine -> the one it holds that is also a branch of it (苏菜 -> 淮扬菜)
        self.by_hand = source.get("places", {})
        self.counted = source.get("counted", [])
        of, entries = {}, {}
        for cuisine, entry in source["cuisines"].items():
            entries[cuisine] = entry
            for branch, own in entry.get("branches", {}).items():
                entries[branch] = own
                of[branch] = cuisine
        for outer, inner in around.items():
            of[inner] = outer
        self.ethnic = [one for one, entry in entries.items() if entry.get("peoples")]
        super().__init__(divisions, entries, of)

    def regional(self, place):
        """The regional cuisine of a place, or its branch there: the narrowest whose area has it (淮扬菜, not 苏菜 around it)."""
        return self.narrowest(place, [one for one in self.entries if one not in self.ethnic])

    def stands_alone(self, word):
        """川菜 beside 藏菜, not 上河帮; but a branch of a people by its own name."""
        return word in self.ethnic

    def members_at(self, place):
        chain = self.above(place)
        hand = next((self.by_hand[one] for one in chain if one in self.by_hand), None)
        regional = self.regional(place)
        if hand:
            return [regional[0] if one == REGIONAL else one for one in hand["cuisines"]]
        shares = self.shares(place)
        ethnic = [one for one in self.ethnic if self.holds(one, place)]
        if not shares:  # none of the peoples is there in number, or no regional cuisine is
            return regional or ethnic
        two = sorted((one for one in shares if round(100 * shares[one], 1) >= FLOOR), key=lambda one: -shares[one])[:2]
        return two or regional

    def of_others(self, word, place):
        """Whether a cuisine is of everyone there without another: all over its area, or in the places its "others" lists."""
        entry = self.entries[word]
        return OTHERS in entry["peoples"] or any(one in entry.get("others", []) for one in self.above(place))

    def shares(self, place):
        """{cuisine: the share of its people} in a place, the regional one's being the Han; {} without figures."""
        row = self.peoples.get(place)
        if not row:
            return {}
        chain, number = self.above(place), dict(row)
        for one in self.counted:
            if not one.get("in") or any(area in chain for area in one["in"]):
                for people in one["peoples"]:
                    number[one["with"]] = number.get(one["with"], 0) + row.get(people, 0)
        here = [one for one in self.ethnic if self.holds(one, place)]
        wide = [one for one in here if self.of_others(one, place)]
        found = {one: sum(number.get(people, 0) for people in self.entries[one]["peoples"]) / row["total"] for one in here if one not in wide}
        for one in wide:
            found[one] = 1 - number[HAN] / row["total"] - sum(found.values())
        for one in self.regional(place):
            found[one] = number[HAN] / row["total"]
        return found

    def area(self, word):
        """As for any area; but a cuisine of a people has whole provinces, and else the places by name if they are
        few, or the province with the number of its counties (n)."""
        if not self.entries[word].get("peoples"):
            return super().area(word)
        lines, by_province = [], {}
        for leaf in self.at:
            if self.has(leaf, word):
                by_province.setdefault(self.above(leaf)[-1], set()).add(leaf)
        parts = {province: self.rolled(leaves) for province, leaves in by_province.items()}
        few = sum(len(named) for named in parts.values()) <= NAMED
        for province in sorted(parts, key=lambda one: (-(parts[one] == [one]), -self.counties(by_province[one]), one)):
            if few or parts[province] == [province]:
                lines += [(one, {}) for one in parts[province]]
            else:
                lines.append((province, {"n": self.counties(by_province[province])}))
        return lines

    def frame(self, word):
        """What the map frames for a cuisine of a people, or a branch that reaches out of its cuisine: the cuisine's own
        provinces (of 藏菜, the first of its area), and elsewhere only the places that have it."""
        cuisine = self.of.get(word)
        whole = self.home(cuisine) if cuisine else {self.entries[word]["area"][0]}
        have = {leaf for leaf in self.at if word in self.at[leaf]}
        outside = {leaf for leaf in have if self.above(leaf)[-1] not in whole}
        points = [point for one in self.rolled(outside) for point in outer_points(one, self.divisions)]
        return {"provinces": sorted(whole | {self.above(leaf)[-1] for leaf in have}), "frame": {"provinces": sorted(whole), "points": points}}
