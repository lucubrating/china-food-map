"""Areas on the map: which members of one of the topic's sorts each place has, and the shapes of their areas,
for built/areas.js, which core/js/areas.js draws.

A member (and a branch of one) has an "area", a list of places of any level, less those under "except".
Places works out what each place has from that; a topic that shares places out in another way does so in a
class of its own over it (members_at). zones() joins the places that have the same members into one shape each.
"""
import math
import os

from build_places import SCALE, encode_points
from common import CORE_DATA, read_json

REGIONS = os.path.join(CORE_DATA, "regions")
NAMED = 6  # places a line on an area names; more are given by their number
# Land of one province inside another's, which counts with the one around it (加格达奇区 in 呼伦贝尔市).
INSIDE = {"cn:232761": "cn:150000"}


class Places:
    """The places of the map at the finest level an area needs, each with its members: `at`, {place: [one or two
    members or branches, the larger first]}.

    `entries` has every member and branch by its word, with its "area", and `of` the member each branch is of.
    """

    # A place in two parts far from each other, one of which has other members than the rest: {an id for that
    # part, which has no page: {"of": the place, "name": the part's, "south": the latitude it lies south of}}.
    apart = {}

    def __init__(self, divisions, entries, of):
        self.divisions = divisions
        self.entries = entries
        self.of = of
        self.kids = {}
        for unit in divisions.values():
            self.kids.setdefault(unit["parent"], []).append(unit["id"])
        self.at = {}
        for place in self._finest():
            self.at[place] = self.members_at(place)

    def above(self, place):
        """A place and those it lies in, from itself up."""
        chain = []
        if place in self.apart:
            chain.append(place)
            place = self.apart[place]["of"]
        while place:
            chain.append(place)
            place = self.divisions[place]["parent"]
        return chain

    def _finest(self):
        """Every place without parts of its own, and the parts that are apart from their place."""
        found = [one for one in self.divisions if one not in self.kids]
        return found + list(self.apart)

    def holds(self, word, place):
        """Whether the area of a member or branch, as its entry gives it, has a place."""
        entry, chain = self.entries[word], self.above(place)
        return any(one in entry.get("area", []) for one in chain) and not any(one in entry.get("except", []) for one in chain)

    def narrowest(self, place, among=None):
        """The members whose areas have a place, each giving way to a branch of its own there."""
        found = [one for one in (self.entries if among is None else among) if self.holds(one, place)]
        return [one for one in found if not any(self.of.get(other) == one for other in found)]

    def members_at(self, place):
        return self.narrowest(place)[:2]

    def stands_alone(self, word):
        """Whether a branch goes by its own name on the pages of other members, not by that of the member it is of."""
        return False

    def home(self, member):
        """The provinces of a member's own area; a branch of it may reach out of them."""
        return {self.above(one)[-1] for one in self.entries[member]["area"]}

    def outside(self, place):
        """The branches of a place that are out of their member's own provinces there."""
        province = INSIDE.get(place) or self.above(place)[-1]
        return [one for one in self.at[place] if one in self.of and province not in self.home(self.of[one])]

    def has(self, place, word):
        """Whether a place has a member or a branch: a member where a branch of it is, in its own provinces."""
        here = self.at[place]
        return word in here or any(self.of.get(one) == word and one not in self.outside(place) for one in here)

    def leaves(self, place):
        """The places at the finest level that make one up, itself if it has no parts."""
        parts = [part for part, cut in self.apart.items() if cut["of"] == place]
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
        return len({self.apart[leaf]["of"] if leaf in self.apart else leaf for leaf in leaves})

    def row(self, one, leaf):
        """A member or branch as a place's page names it: "member", "member/branch" for a branch in the provinces that
        are its member's, and "branch" for one that reaches out of them."""
        member = self.of.get(one)
        if not member or one in self.outside(leaf) or self.above(leaf)[-1] not in self.entries[member]["area"]:
            return one
        return member + "/" + one

    def named(self, place):
        """What a place's own page says of its members, as rows (see row()): each member with its branches there
        after it, [row] where it is one county or has the same throughout, the larger first, and else
        [[row, in how many of its counties]], most first. A member's row counts the counties of its branches too, and
        ends in "/" where some of it there is in no branch, beside those that are: "member/", "member/branch"."""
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

        # Between two of one rank, the one whose entry comes first.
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
        """What a page's line on its area says: [(place, {"except": [places]} or {"less": n} or {})]: the places its
        entry names, less the parts that are another's, up to NAMED of them by name, more by their number (less)."""
        have = {leaf for leaf in self.at if self.has(leaf, word)}
        lines = []
        for one in self.entries[word]["area"]:
            inner = self.leaves(one)
            missing = {leaf for leaf in inner if leaf not in have}
            if len(missing) == len(inner):
                continue
            named = self.rolled(missing)
            lines.append((one, {} if not named else {"except": named} if len(named) <= NAMED else {"less": self.counties(missing)}))
        return lines

    def shared(self, word):
        """[(another member or branch, in how many counties it shares a place with this one, the province if
        that is all of one, or None)], most first.

        A branch elsewhere goes by its member, but for one that stands alone; on the page of a member what
        its own branches share between them is left out."""
        found = {}
        for place, here in self.at.items():
            if len(here) < 2 or not self.has(place, word):
                continue
            mine = [one for one in here if one == word or self.of.get(one) == word]
            for one in here:
                if one in mine:
                    continue
                other = one if self.stands_alone(one) else self.of.get(one, one)
                found.setdefault(other, set()).add(place)
        whole = lambda there: next((one for one in self.kids[None] if set(self.leaves(one)) == there), None)
        return sorted(((one, self.counties(there), whole(there)) for one, there in found.items()), key=lambda row: (-row[1], list(self.entries).index(row[0])))


# ---------- what the map frames ----------


def outer_points(place, divisions):
    """The outermost points of a city's or a county's shape in eight directions, since the page has no
    shape of either until its province's or its city's file is loaded."""
    unit = divisions[place]
    path = os.path.join(REGIONS, "level-%d" % unit["depth"], unit["parent"].replace(":", "-") + ".geojson")
    geometry = next(feature["geometry"] for feature in read_json(path)["features"] if feature["id"] == place)
    outline = [point for polygon in polygons(geometry) for point in polygon[0]]
    points = []
    for dx, dy in ((1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)):
        x, y = max(outline, key=lambda point: point[0] * dx + point[1] * dy)
        points.append([round(x, 3), round(y, 3)])
    return points


def area_frame(area, places):
    """{"frame": ...} where the map should frame less than the provinces of an area.

    The province the area begins in is framed whole, and so is any that belongs to it whole; of
    another province, only the cities the area reaches into. "provinces" are those framed whole, and
    "points" the outer points of the cities.
    """
    if not area:
        return {}
    chains = [places.above(one) for one in area]  # each from the place itself up to its province
    whole = {chains[0][-1]} | {chain[0] for chain in chains if len(chain) == 1}
    cities = {chain[-2] for chain in chains if chain[-1] not in whole}
    if not cities:
        return {}
    return {"frame": {"provinces": sorted(whole), "points": [point for city in sorted(cities) for point in outer_points(city, places.divisions)]}}


# ---------- shapes ----------

NEAR = 16  # steps: how far apart two files may draw the same border, about 1.5 km
FINE = 1  # steps: how far a line may leave its points to have fewer of them
SHORT = 40  # steps: a stretch of a border too short to be with another neighbour than the rest
SMALL = {"cn:820000": {"near": 8, "gap": 20}}  # a province too small for the two measures of its borders, NEAR and GAP: its own
GAP = 125  # and one with no neighbour at all, between two that have one, where the files leave a gap: no coast is so short
SPECK = 60  # steps around a hole with nothing in it: a gap between the files' shapes, not a coast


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
    members (sign), else its counties; from the detailed files, one for each province or city."""
    found = []

    def add(place, name, geometry):
        rings = [steps_of(ring) for polygon in polygons(geometry) for ring in polygon]
        for part, cut in places.apart.items():
            if cut["of"] == place:
                south = [ring for ring in rings if ring and max(y for _, y in ring) < cut["south"] * SCALE]
                found.append((part, name, south))
                rings = [ring for ring in rings if ring not in south]
        found.append((place, name, [ring for ring in rings if ring]))

    def leaves(place):
        inner = [part for part, cut in places.apart.items() if cut["of"] == place]
        return inner + ([leaf for kid in places.kids[place] for leaf in leaves(kid)] if place in places.kids else [place])

    for province in places.kids[None]:
        name = os.path.join("level-2", province.replace(":", "-") + ".geojson")
        for city in read_json(os.path.join(REGIONS, name))["features"]:
            place = city["id"]
            deeper = os.path.join("level-3", place.replace(":", "-") + ".geojson")
            if len({sign(leaf) for leaf in leaves(place)}) == 1 or not os.path.exists(os.path.join(REGIONS, deeper)):
                add(place, name, city["geometry"])
                continue
            for county in read_json(os.path.join(REGIONS, deeper))["features"]:
                add(county["id"], deeper, county["geometry"])
    return found


def zones(places, marks):
    """The shapes of built/areas.js: the map in zones, each all the places of a province with the
    same members (and the same marks, {place: ids of the pages that mark it}), and the lines between them.

    {"zones": [{"p": province, "w": members, "i": marks, "r": rings, "u": its places}], "lines": [ring or
    line, as points], "sides": [zone, the zone across or -1 for a coast, ...]}. A ring is a list of lines by
    number, one taken backwards as -1 - number. A place in "u" is its middle (hundredths of a degree) and its
    surface in km2, for the names on the map.
    """
    leaf_of = {}

    def leaf(place):
        """A place that stands for all of one that has the same members throughout."""
        if place not in leaf_of:
            leaf_of[place] = place if place in places.at else leaf(places.kids[place][0])
        return leaf_of[place]

    def sign(place):
        place = leaf(place)
        province = INSIDE.get(place) or places.above(place)[-1]
        return province, tuple(places.at[place]), tuple(sorted(marks(place)))

    pieces = [one for one in shapes(places, sign) if places.at[leaf(one[0])]]
    # The small ones first: of two lines along a border, the page draws that of the first zone (core/js/areas.js).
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


def encode_zones(found, provinces):
    """What built/areas.js holds: the zones of the map by their members, from zones(), with the lines between
    them written as other boundaries are, and each place's middle and surface for the names; and what each
    province as a whole has (`provinces`)."""
    out = []
    for zone in found["zones"]:
        # A place: its middle in hundredths of a degree, and its surface in square kilometres (111.3 to a degree).
        units = [[x, y, round(twice / 2 * (0.1113 ** 2) * math.cos(math.radians(lat / SCALE)))] for x, y, twice, lat in zone["u"]]
        out.append(dict({key: zone[key] for key in ("p", "w", "i", "r") if key in zone}, u=units))
    return {"scale": SCALE, "zones": out, "lines": [encode_points(points) for points in found["lines"]], "sides": found["sides"], "provinces": provinces}
