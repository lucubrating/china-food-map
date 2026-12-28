"""Which cuisines each place has, and the shapes of their areas.

data/cuisines.json gives each regional cuisine and branch the places its sources name ("area", less
"except"). A cuisine of one or more peoples has "peoples" as well: its area is then where to look for
them, and a county in it has the cuisine if they are FLOOR per cent or more of its population
(data/peoples.json), as it has the regional one if the Han are. A place has two cuisines at most, the
two whose people are the most; the first of the two is the larger. "counted" adds a people without a
cuisine to one that has it, or to the Han; any other is of no cuisine, but where one is of all the
OTHERS. "places" sets the few by hand.

places() works that out and zones() joins the places that have the same cuisines into one shape each, for
js/data/areas.js; scripts/cuisine_pages.py calls both.
"""
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGIONS = os.path.join(ROOT, "data", "regions")

FLOOR = 10  # per cent of a county's population
HAN = "han"
OTHERS = "others"  # in "peoples": everyone who is not Han, but for the peoples of another cuisine looked for there
NAMED = 6  # places a line on an area names; more are given by their number
REGIONAL = "regional"  # in "places": the regional cuisine of the place, or its branch there
# A city in two parts far from each other, which the census counts apart: the southern one is of
# another cuisine's area than the rest. The part has an id of its own here, and no page.
APART = {"cn:632801-south": {"of": "cn:632801", "name": "唐古拉山镇", "south": 35.5}}


def read_json(*path):
    with open(os.path.join(ROOT, "data", *path), encoding="utf-8") as handle:
        return json.load(handle)


class Places:
    """The places of the map at the finest level a cuisine's area needs, each with its cuisines."""

    def __init__(self, divisions, source, peoples, around):
        self.divisions = divisions
        self.peoples = peoples["places"]
        self.around = around  # a cuisine -> the one it holds that is also a branch of it (苏菜 -> 淮扬菜)
        self.by_hand = source.get("places", {})
        self.counted = source.get("counted", [])
        self.kids = {}
        for unit in divisions.values():
            self.kids.setdefault(unit["parent"], []).append(unit["id"])
        self.of = {}  # a branch -> its cuisine
        self.entries = {}  # every cuisine and branch by its word
        for cuisine, entry in source["cuisines"].items():
            self.entries[cuisine] = entry
            for branch, own in entry.get("branches", {}).items():
                self.entries[branch] = own
                self.of[branch] = cuisine
        for outer, inner in around.items():
            self.of[inner] = outer
        self.ethnic = [one for one, entry in self.entries.items() if entry.get("peoples")]
        self.at = {}  # place -> its cuisines, one or two, the larger first
        for place in self._finest():
            self.at[place] = self._cuisines(place)

    def above(self, place):
        """A place and those it lies in, from itself up."""
        chain = []
        if place in APART:
            chain.append(place)
            place = APART[place]["of"]
        while place:
            chain.append(place)
            place = self.divisions[place]["parent"]
        return chain

    def _finest(self):
        """Every place without parts of its own, and the parts that are apart from their city."""
        found = [one for one in self.divisions if one not in self.kids]
        return found + list(APART)

    def holds(self, word, place):
        """Whether a cuisine's or branch's area, as data/cuisines.json gives it, has a place."""
        entry, chain = self.entries[word], self.above(place)
        return any(one in entry.get("area", []) for one in chain) and not any(one in entry.get("except", []) for one in chain)

    def regional(self, place):
        """The regional cuisine of a place, or its branch there: the narrowest whose area has it."""
        found = [one for one in self.entries if one not in self.ethnic and self.holds(one, place)]
        # A cuisine gives way to its branch, and one around another to that (苏菜 to 淮扬菜).
        return [one for one in found if not any(self.of.get(other) == one for other in found)]

    def _cuisines(self, place):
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

    def home(self, cuisine):
        """The provinces of a cuisine's own area: a branch of it that is of a people may reach out of them."""
        return {self.above(one)[-1] for one in self.entries[cuisine]["area"]}

    def outside(self, place):
        """The branches of a place that are out of their cuisine's own provinces there."""
        province = INSIDE.get(place) or self.above(place)[-1]
        return [one for one in self.at[place] if one in self.of and province not in self.home(self.of[one])]

    def has(self, place, word):
        """Whether a place has a cuisine or a branch: a cuisine where a branch of it is, in its own provinces."""
        here = self.at[place]
        return word in here or any(self.of.get(one) == word and one not in self.outside(place) for one in here)

    def leaves(self, place):
        """The places at the finest level that make one up, itself if it has no parts."""
        parts = [part for part, cut in APART.items() if cut["of"] == place]
        if place not in self.kids:
            return [place] + parts
        return [leaf for kid in self.kids[place] for leaf in self.leaves(kid)]

    def rolled(self, leaves, under=None):
        """The fewest places that make up some leaves: a city in place of all its counties."""
        found = []
        for one in self.kids[under]:
            inner = self.leaves(one)
            if all(leaf in leaves for leaf in inner):
                found.append(one)
            elif one not in self.kids:
                found += [one] if any(leaf in leaves for leaf in inner) else []
            elif any(leaf in leaves for leaf in inner):
                found += self.rolled(leaves, one)
        return found

    def counties(self, leaves):
        """How many counties and the like some leaves are."""
        return len({APART[leaf]["of"] if leaf in APART else leaf for leaf in leaves})

    def row(self, one, leaf):
        """A cuisine or branch as a place's page names it: "yunnan", "yunnan/yi" for a branch in the provinces that
        are its cuisine's, and "yi" for one that reaches out of them."""
        cuisine = self.of.get(one)
        if not cuisine or one in self.outside(leaf) or self.above(leaf)[-1] not in self.entries[cuisine]["area"]:
            return one
        return cuisine + "/" + one

    def named(self, place):
        """What a place's own page says of its cuisines, as rows (see row()): each cuisine with its branches there
        after it, [row] where it is one county or has the same throughout, the larger first, and else
        [[row, in how many of its counties]], most first. A cuisine's row counts the counties of its branches too, and
        ends in "/" where some of it there is in no branch, beside those that are: "xinjiang/", "xinjiang/uyghur"."""
        leaves = self.leaves(place)
        found, first, answers, alone = {}, {}, set(), set()
        for leaf in leaves:
            here = {}
            for n, one in enumerate(self.at[leaf]):
                row = self.row(one, leaf)
                alone.add(row)
                for each in (row.partition("/")[0], row):
                    here.setdefault(each, n == 0)
            answers.add(frozenset(here))
            for row, larger in here.items():
                found.setdefault(row, set()).add(leaf)
                first[row] = first.get(row, 0) + larger

        def rank(row):
            return -self.counties(found[row]), -first[row]

        # Between two of one rank, the one that comes first in data/cuisines.json.
        order = sorted(found, key=lambda row: rank(row.partition("/")[0]) + (list(self.entries).index(row.partition("/")[0]), "/" in row) + rank(row))
        over = {row.partition("/")[0] for row in order if "/" in row}
        written = {row: row + "/" if row in over and row in alone else row for row in order}
        if self.counties(leaves) == 1 or len(answers) == 1:
            return [written[row] for row in order]
        return [[written[row], self.counties(found[row])] for row in order]

    def by_province(self):
        """{province: {place in it, itself too: named()}}, a place only where it differs from the one it lies in."""
        named = {place: self.named(place) for place in self.divisions}
        found = {}
        for place, unit in self.divisions.items():
            if named[place] != named.get(unit["parent"], []):
                found.setdefault(self.above(place)[-1], {})[place] = named[place]
        return found

    def area(self, word):
        """What a page's line on its area says: [(place, {"except": [places]} or {"less": n} or {"n": n} or {})].

        A cuisine by province has the places its sources name, less the parts that are another's: up to NAMED of
        them by name, more by their number (less). One of a people has whole provinces, and else the places by
        name if they are few, or the province with the number of its counties (n)."""
        have = {leaf for leaf in self.at if self.has(leaf, word)}
        entry = self.entries[word]
        lines = []
        if not entry.get("peoples"):
            for one in entry["area"]:
                inner = self.leaves(one)
                missing = {leaf for leaf in inner if leaf not in have}
                if len(missing) == len(inner):
                    continue
                named = self.rolled(missing)
                lines.append((one, {} if not named else {"except": named} if len(named) <= NAMED else {"less": self.counties(missing)}))
            return lines
        by_province = {}
        for leaf in have:
            by_province.setdefault(self.above(leaf)[-1], set()).add(leaf)
        parts = {province: self.rolled(leaves) for province, leaves in by_province.items()}
        few = sum(len(named) for named in parts.values()) <= NAMED
        for province in sorted(parts, key=lambda one: (-(parts[one] == [one]), -self.counties(by_province[one]), one)):
            if few or parts[province] == [province]:
                lines += [(one, {}) for one in parts[province]]
            else:
                lines.append((province, {"n": self.counties(by_province[province])}))
        return lines

    def shared(self, word):
        """[(another cuisine or branch, in how many counties it shares a place with this one, the province if
        that is all of one, or None)], most first.

        A regional branch elsewhere goes by its cuisine (川菜 beside 藏菜, not 上河帮); on the page of a cuisine what
        its own branches share between them is left out."""
        found = {}
        for place, here in self.at.items():
            if len(here) < 2 or not self.has(place, word):
                continue
            mine = [one for one in here if one == word or self.of.get(one) == word]
            for one in here:
                if one in mine:
                    continue
                other = one if one in self.ethnic else self.of.get(one, one)
                found.setdefault(other, set()).add(place)
        whole = lambda there: next((one for one in self.kids[None] if set(self.leaves(one)) == there), None)
        return sorted(((one, self.counties(there), whole(there)) for one, there in found.items()), key=lambda row: (-row[1], list(self.entries).index(row[0])))


# ---------- shapes ----------

SCALE = 1000  # steps to a degree, as in js/data/regions.js
NEAR = 16  # steps: how far apart two files may draw the same border, about 1.5 km
FINE = 1  # steps: how far a line may leave its points to have fewer of them
SHORT = 40  # steps: a stretch of a border too short to be with another neighbour than the rest
SMALL = {"cn:820000": {"near": 8, "gap": 20}}  # a province too small for the two measures of its borders, NEAR and GAP: its own
GAP = 125  # and one with no neighbour at all, between two that have one, where the files leave a gap: no coast is so short
SPECK = 60  # steps around a hole with nothing in it: a gap between the files' shapes, not a coast
# Land of one province inside another's, which counts with the one around it (加格达奇区 in 呼伦贝尔市).
INSIDE = {"cn:232761": "cn:150000"}


def polygons(geometry):
    return [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]


def steps_of(ring):
    """A ring's points in steps, each once, closed."""
    points = []
    for lon, lat in ring:
        point = (round(lon * SCALE), round(lat * SCALE))
        if not points or points[-1] != point:
            points.append(point)
    if points and points[0] != points[-1]:
        points.append(points[0])
    return points if len(points) > 3 else []


def surface(ring):
    """Twice the signed surface of a ring."""
    return sum(ax * by - bx * ay for (ax, ay), (bx, by) in zip(ring, ring[1:]))


def middle(ring):
    twice = surface(ring) or 1
    x = sum((ax + bx) * (ax * by - bx * ay) for (ax, ay), (bx, by) in zip(ring, ring[1:]))
    y = sum((ay + by) * (ax * by - bx * ay) for (ax, ay), (bx, by) in zip(ring, ring[1:]))
    return x / (3 * twice), y / (3 * twice)


def in_ring(ring, x, y):
    odd = False
    for (ax, ay), (bx, by) in zip(ring, ring[1:]):
        if (ay > y) != (by > y) and x < ax + (y - ay) * (bx - ax) / (by - ay):
            odd = not odd
    return odd


def length(points):
    return sum(((bx - ax) ** 2 + (by - ay) ** 2) ** 0.5 for (ax, ay), (bx, by) in zip(points, points[1:]))


def thinned(points):
    """A line with fewer points, none of those left out farther than FINE from it."""
    keep = {0, len(points) - 1}
    todo = [(0, len(points) - 1)]
    while todo:
        i, j = todo.pop()
        (ax, ay), (bx, by) = points[i], points[j]
        dx, dy = bx - ax, by - ay
        long = (dx * dx + dy * dy) ** 0.5
        far, at = FINE, None
        for k in range(i + 1, j):
            x, y = points[k]
            off = abs((x - ax) * dy - (y - ay) * dx) / long if long else ((x - ax) ** 2 + (y - ay) ** 2) ** 0.5
            if off > far:
                far, at = off, k
        if at is not None:
            keep.add(at)
            todo += [(i, at), (at, j)]
    return [points[k] for k in sorted(keep)]


def settled(label, ring, gap):
    """The zones across a ring, step by step, without the short stretches where the files differ."""
    label = list(label)
    count = len(label)
    for _ in range(4):
        starts = [i for i in range(count) if label[i] != label[i - 1]]
        if len(starts) < 2:
            break
        runs = [(a, (b - a) % count or count) for a, b in zip(starts, starts[1:] + starts[:1])]
        changed = False
        for at, many in runs:
            before, after = label[at - 1], label[(at + many) % count]
            whole = [ring[(at + i) % count] for i in range(many + 1)]
            if (before == after or label[at] == -1) and length(whole) < (gap if label[at] == -1 else SHORT):
                for i in range(many):
                    label[(at + i) % count] = before
                changed = True
        if not changed:
            break
    return label


def shapes(places, sign):
    """[(place, file, its rings)] for the whole map: a city whole where all of it has the same
    cuisines (sign), else its counties; from the detailed files, one for each province or city."""
    found = []

    def add(place, name, geometry):
        rings = [steps_of(ring) for polygon in polygons(geometry) for ring in polygon]
        for part, cut in APART.items():
            if cut["of"] == place:
                south = [ring for ring in rings if ring and max(y for _, y in ring) < cut["south"] * SCALE]
                found.append((part, name, south))
                rings = [ring for ring in rings if ring not in south]
        found.append((place, name, [ring for ring in rings if ring]))

    def leaves(place):
        inner = [one for part, cut in APART.items() if cut["of"] == place for one in (part,)]
        return inner + ([leaf for kid in places.kids[place] for leaf in leaves(kid)] if place in places.kids else [place])

    for province in places.kids[None]:
        name = os.path.join("level-2", province.replace(":", "-") + ".geojson")
        for city in read_json("regions", name)["features"]:
            place = city["id"]
            deeper = os.path.join("level-3", place.replace(":", "-") + ".geojson")
            if len({sign(leaf) for leaf in leaves(place)}) == 1 or not os.path.exists(os.path.join(REGIONS, deeper)):
                add(place, name, city["geometry"])
                continue
            for county in read_json("regions", deeper)["features"]:
                add(county["id"], deeper, county["geometry"])
    return found


def zones(places, marks):
    """The shapes of js/data/areas.js: the map in zones, each all the places of a province with the
    same cuisines (and the same marks, {place: ids of the pages that mark it}), and the lines between them.

    {"zones": [{"p": province, "w": cuisines, "i": marks, "r": rings, "u": its places}], "lines": [ring or
    line, as points], "sides": [zone, the zone across or -1 for a coast, ...]}. A ring is a list of lines by
    number, one taken backwards as -1 - number. A place in "u" is its middle (hundredths of a degree) and its
    surface in km2, for the names on the map.
    """
    leaf_of = {}

    def leaf(place):
        """A place that stands for all of one that has the same cuisines throughout."""
        if place not in leaf_of:
            leaf_of[place] = place if place in places.at else leaf(places.kids[place][0])
        return leaf_of[place]

    def sign(place):
        place = leaf(place)
        province = INSIDE.get(place) or places.above(place)[-1]
        return province, tuple(places.at[place]), tuple(sorted(marks(place)))

    pieces = [one for one in shapes(places, sign) if places.at[leaf(one[0])]]
    # The small ones first: of two lines along a border, the page draws that of the first zone (js/areas.js).
    keys = sorted({sign(place) for place, _, _ in pieces}, key=lambda key: (key[0] not in SMALL, key))
    number = {key: n for n, key in enumerate(keys)}
    zone_of = [number[sign(place)] for place, _, _ in pieces]

    # Every step between two points, with the pieces it runs along.
    sides = {}
    for n, (_, _, rings) in enumerate(pieces):
        for ring in rings:
            for a, b in zip(ring, ring[1:]):
                sides.setdefault((a, b) if a < b else (b, a), []).append(n)
    # What is left once the borders inside a zone are gone, by zone and file, as the shapes of one file meet
    # without a gap or an overlap. A step taken twice by a zone cancels out, so that every ring closes.
    group_of = [(zone_of[n], name) for n, (_, name, _) in enumerate(pieces)]
    lasting = {}
    for step, of in sides.items():
        odd = [group for group in {group_of[n]: 0 for n in of} if sum(group_of[n] == group for n in of) % 2]
        if odd:
            lasting[step] = odd
    # A step of one zone is a coast, or a border with a shape from another file, which draws it a little
    # differently: then a step of that one is near.
    lone = {}
    for step, of in lasting.items():
        if len(of) == 1:
            (ax, ay), (bx, by) = step
            parts = max(abs(bx - ax), abs(by - ay)) // NEAR + 1  # a long straight one is in every cell it crosses
            for cell in {(round(ax + (bx - ax) * k / parts) // NEAR, round(ay + (by - ay) * k / parts) // NEAR) for k in range(parts + 1)}:
                lone.setdefault(cell, []).append((step, of[0]))

    def across(step, group):
        """The zone nearest to a step among the shapes of the other files, or -1."""
        (ax, ay), (bx, by) = step
        x, y = (ax + bx) / 2, (ay + by) / 2
        best, least = -1, NEAR
        small = SMALL.get(keys[group[0]][0])
        cx, cy = int(x) // NEAR, int(y) // NEAR
        reach = 2
        for i in range(cx - reach, cx + reach + 1):
            for j in range(cy - reach, cy + reach + 1):
                for ((px, py), (qx, qy)), m in lone.get((i, j), ()):
                    if m[1] == group[1]:
                        continue
                    dx, dy = qx - px, qy - py
                    k = max(0, min(1, ((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy or 1)))
                    far = ((x - px - k * dx) ** 2 + (y - py - k * dy) ** 2) ** 0.5
                    of = small or SMALL.get(keys[m[0]][0])
                    if far < min(least, of["near"] if of else NEAR):
                        best, least = m[0], far
        return best

    edges = {}  # (zone, file) -> {step: the zone across, or -1}
    for step, of in lasting.items():
        for n, group in enumerate(of):
            edges.setdefault(group, {})[step] = of[n - 1][0] if len(of) > 1 else across(step, group)

    piece_boxes = [(min(x for ring in rings for x, _ in ring), min(y for ring in rings for _, y in ring),
                    max(x for ring in rings for x, _ in ring), max(y for ring in rings for _, y in ring)) for _, _, rings in pieces]

    def beneath(point, zone):
        """The other zone whose shape a small ring lies on, as another file has it, or -1 for an island."""
        x, y = point
        for n, (x0, y0, x1, y1) in enumerate(piece_boxes):
            if x0 <= x <= x1 and y0 <= y <= y1 and zone_of[n] != zone and sum(in_ring(ring, x, y) for ring in pieces[n][2]) % 2:
                return zone_of[n]
        return -1

    lines, line_sides, by_points = [], [], {}
    out = [{"p": p, "w": list(w), **({"i": list(i)} if i else {}), "r": [], "u": []} for p, w, i in keys]

    def line(points, zone, other):
        """The number of a line, kept once for the two zones along it; -1 - number if taken backwards."""
        turned = points[::-1]
        key = min(points, turned) if points[0] != points[-1] else None
        if key is None:  # a closed line: from its first point, the same way around for both
            loop = points[:-1]
            at = loop.index(min(loop))
            loop = loop[at:] + loop[:at]
            back = [loop[0]] + loop[:0:-1]
            key = min(loop, back) + [loop[0]]
            points = loop + [loop[0]]
        name = tuple(key)
        if name not in by_points:
            by_points[name] = len(lines)
            lines.append(key)
            line_sides.append([zone, other])
        return by_points[name] if points == key else -1 - by_points[name]

    for (zone, _), steps in sorted(edges.items()):
        links = {}
        for a, b in steps:
            links.setdefault(a, []).append(b)
            links.setdefault(b, []).append(a)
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
        boxes = [(min(x for x, _ in ring), min(y for _, y in ring), max(x for x, _ in ring), max(y for _, y in ring)) for ring in rings]
        for n, ring in enumerate(rings):
            label = [steps[(a, b) if a < b else (b, a)] for a, b in zip(ring, ring[1:])]
            (ax, ay), (bx, by) = ring[0], ring[1]
            inside = sum(1 for m, other in enumerate(rings) if m != n and boxes[m][0] <= ax <= boxes[m][2] and boxes[m][1] <= ay <= boxes[m][3] and in_ring(other, (ax + bx) / 2, (ay + by) / 2))
            label = settled(label, ring[:-1], SMALL.get(keys[zone][0], {"gap": GAP})["gap"])
            if inside % 2 and set(label) == {-1} and sum(abs(q[0] - p[0]) + abs(q[1] - p[1]) for p, q in zip(ring, ring[1:])) < SPECK * 4:
                continue  # a gap in the files, filled
            if set(label) == {-1} and length(ring) < SPECK * 4:
                label = [beneath(((ax + bx) / 2, (ay + by) / 2), zone)] * len(label)
            # Shapes run one way around and holes the other, so that overlaps between files fill too.
            if (surface(ring) > 0) == bool(inside % 2):
                ring, label = ring[::-1], label[::-1]
            turns = [i for i in range(len(label)) if label[i] != label[i - 1]]
            if not turns:
                out[zone]["r"].append([line(ring, zone, label[0])])
                continue
            at = turns[0]
            loop, label = ring[:-1][at:] + ring[:-1][:at], label[at:] + label[:at]
            loop.append(loop[0])
            run, taken = [], 0
            for i in range(1, len(label) + 1):
                if i == len(label) or label[i] != label[i - 1]:
                    run.append(line(loop[taken:i + 1], zone, label[i - 1]))
                    taken = i
            out[zone]["r"].append(run)
    for n, (place, _, rings) in enumerate(pieces):
        largest = max(rings, key=lambda ring: abs(surface(ring)))
        x, y = middle(largest)
        out[zone_of[n]]["u"].append([round(x / 10), round(y / 10), abs(surface(largest)), y])
    return {"zones": out, "lines": [thinned(points) for points in lines], "sides": line_sides}
