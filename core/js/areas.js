/**
 * Areas: one sort of thing, such as dialects, that each place of the map belongs to. Its members may have
 * branches, and a place may be shared by two. built/areas.js holds the map in zones, each with the one or
 * two members of its places (the larger first), and the lines between the zones. This works out what a
 * member's page, a branch's or the overview shows of them: what each zone is painted, what a click on
 * it opens, which lines are drawn and what lights up under the pointer. core/js/app.js puts it on the map.
 * For any other page it gives the boundaries (boundariesOf), the land coloured by the areas (landOf),
 * and where one of a place's members is in it (withinOf).
 *
 * A page is a collection's id ('dialect:min'), or null for the overview. A zone names the finest there is, a
 * branch where one covers it; on a page the branches with a colour of their own are told apart and those of
 * the page's own member, and any other branch counts as its member. A page has `provinces`, those its member
 * is of, and may have `branches`, their pages; a branch's page has `of`, its member's. A member that is one of
 * the first group may also be a branch of one beyond it (`around`): it has a page of its own either way.
 *
 * A paint is the name of a variable in the styles less its "--area-", or two of them for a place
 * two members share, [the thin lines, the wide ones], the wide being the larger's.
 */
(function () {
  'use strict';

  const ISLET = 3; // the length, in the map's units, of a coast so short that a heavy line would cover its island

  const ISLET_SHARE = 0.05; // of the largest piece of an area in sight, by their boxes: what is smaller holds no name
  const SAME = 0.95; // of the land of each, for a province and a member to be the same ground, but for a county or so

  /**
   * file: what built/areas.js holds. collections: the pages. options:
   * - sort: the word of the sort, which starts its pages' ids and names the field that holds a page's member;
   * - first: the pages of the members the overview puts first, which have the stronger colour there;
   * - colours: the members and branches with a colour of their own, by a number from 1. They are told apart
   *   wherever they are, and the others share one colour in several strengths;
   * - marks(id): the pages of the neighbours that a page marks, [{ page, city: part of it only, or null }].
   */
  function Areas(file, collections, geo, projector, options) {
    const { sort, marks } = options;
    const first = new Set(options.first);
    const COLOURS = options.colours || {};
    const wordOf = (id) => collections[id][sort];
    const pageOf = (word) => sort + ':' + word;

    // ---------- shapes ----------

    const lines = file.lines.map((text) => geo.decodeRing(text, file.scale).map(([lon, lat]) => projector.project(lon, lat)));
    const written = lines.map((points) => points.map((p) => p[0].toFixed(3) + ' ' + p[1].toFixed(3)));
    const islet = lines.map(function (points, n) {
      const last = points[points.length - 1];
      if (file.sides[n][1] !== -1 || points[0][0] !== last[0] || points[0][1] !== last[1]) return false;
      let far = 0;
      for (let i = 1; i < points.length && far < ISLET; i++) far += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      return far < ISLET;
    });
    const perDegree = projector.project(1, 0)[0] - projector.project(0, 0)[0];
    const zones = file.zones.map(function (zone) {
      let d = '';
      const rings = [];
      for (const ring of zone.r) {
        const points = [];
        for (const n of ring) {
          const line = n < 0 ? written[-1 - n].slice().reverse() : written[n];
          points.push(...(points.length ? line.slice(1) : line));
        }
        d += 'M' + points.slice(0, -1).join('L') + 'Z';
        rings.push(points);
      }
      // Its places, for the names: the middle of each, its surface in km2 and that on the map.
      const places = zone.u.map(function ([lon, lat, km2]) {
        const [x, y] = projector.project(lon / 100, lat / 100);
        return { x: x, y: y, km2: km2, size: km2 * (perDegree / (111.3 * Math.cos((lat * Math.PI) / 18000))) ** 2 };
      });
      return { province: zone.p, words: zone.w, cities: zone.i || [], d: d, rings: rings, places: places };
    });
    // Two zones whose shapes are from different files each have their own line along the border: the
    // first one's is drawn. A line between two parts of one zone is a seam and is not.
    const borders = [];
    file.sides.forEach(function ([a, b], n) {
      if (a === b || (b !== -1 && b < a)) return;
      borders.push({ a: zones[a], b: b === -1 ? null : zones[b], d: 'M' + written[n].join('L'), islet: islet[n] });
    });

    /** The rings of a zone as numbers, each with its box and the size of that. */
    function edgesOf(zone) {
      if (!zone.edges) {
        // Worked out for the zones that are asked about only: each ring as numbers, with its box.
        zone.edges = zone.rings.map(function (points) {
          const at = points.map((point) => point.split(' ').map(Number));
          const xs = at.map((p) => p[0]);
          const ys = at.map((p) => p[1]);
          const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
          return Object.assign(box, { at: at, size: (box.x1 - box.x0) * (box.y1 - box.y0) });
        });
      }
      return zone.edges;
    }

    /** Whether a point of the map is in a zone, its rings smaller than `least` left out. */
    function isIn(zone, x, y, least) {
      let odd = false;
      for (const { at, x0, x1, y0, y1, size } of edgesOf(zone)) {
        if (size < least || x < x0 || x > x1 || y < y0 || y > y1) continue;
        for (let i = 1; i < at.length; i++) {
          const [ax, ay] = at[i - 1];
          const [bx, by] = at[i];
          if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) odd = !odd;
        }
      }
      return odd;
    }

    /** The borders where test(zone, its neighbour or null along a coast) is true, as path data. */
    function linesWhere(test) {
      let d = '';
      for (const line of borders) if (test(line.a, line.b)) d += line.d;
      return d;
    }

    // ---------- what is where ----------

    /** The member a branch is of, also for those of the first group that are one, or null. */
    function parentOf(word) {
      const page = collections[pageOf(word)];
      const over = page.of || page.around;
      return over ? wordOf(over) : null;
    }

    const familyOf = (word) => parentOf(word) || word;

    /** Whether a zone is in the provinces a member is of. */
    const within = (zone, word) => collections[pageOf(word)].provinces.indexOf(zone.province) !== -1;

    /** A zone's members as the page of `word` tells them apart, the larger first. */
    function seen(zone, word) {
      return zone.words.map(function (one) {
        if (COLOURS[one] || !parentOf(one)) return one;
        return (word ? parentOf(one) === familyOf(word) : first.has(pageOf(one))) ? one : parentOf(one);
      });
    }

    /** The larger member of a zone, as the overview tells them apart. */
    const main = (zone) => seen(zone, null)[0];

    /** Whether a member or branch is in a zone: a member is wherever a branch of it is, inside its own provinces. */
    const has = (zone, word) => zone.words.some((one) => one === word || (parentOf(one) === word && within(zone, word)));

    /** What opens first for one in a zone: a branch's member, but only inside that one's own provinces. */
    const firstOf = (zone, word) => (parentOf(word) && within(zone, parentOf(word)) ? parentOf(word) : word);

    /** The branches and members next door that a page marks. */
    const markedOn = (word) => marks(pageOf(word)).map((one) => ({ word: wordOf(one.page), city: one.city || null }));

    /** The one of them a zone is in, if any. */
    function markOn(zone, word) {
      if (!word || has(zone, word)) return null;
      return markedOn(word).find((one) => zone.words.indexOf(one.word) !== -1 && (!one.city || zone.cities.indexOf(one.city.id) !== -1)) || null;
    }

    /**
     * What one in a zone is to a page: its own ('own' a branch, 'whole' a member), a 'branch' of it,
     * a 'sibling' or the 'parent' of a branch; any other, and all on the overview, 'first' or 'second' by its group.
     */
    function toneOf(one, word, zone) {
      const up = word && parentOf(word);
      if (word && one === word) return up ? 'own' : 'whole';
      if (word && parentOf(one) === word && within(zone, word)) return 'branch';
      if (up && one === up) return 'parent';
      if (up && parentOf(one) === up && within(zone, up)) return 'sibling';
      return first.has(pageOf(one)) ? 'first' : 'second';
    }

    const shadeOf = (one, word, zone) => (COLOURS[one] ? 'colour-' + COLOURS[one] : toneOf(one, word, zone));

    /** On a branch's page, what a zone outside it is of the same member: [another branch, 'sibling'] or [the member, 'parent'], or null. */
    function kinOf(zone, word) {
      if (!word || !parentOf(word) || has(zone, word)) return null;
      for (const tone of ['sibling', 'parent']) {
        const one = seen(zone, word).find((other) => toneOf(other, word, zone) === tone);
        if (one) return [one, tone];
      }
      return null;
    }

    /** Both members of a shared zone, as lines of the smaller on the colour of the larger. */
    const stripes = (zone, word) => seen(zone, word).map((one) => shadeOf(one, word, zone)).reverse();

    function paintOf(zone, word) {
      const own = seen(zone, word);
      if (!word) return [shadeOf(own[0], null, zone)];
      if (has(zone, word)) return stripes(zone, word);
      const kin = kinOf(zone, word);
      if (kin) return [COLOURS[kin[0]] ? 'kin-' + COLOURS[kin[0]] : kin[1]];
      return [markOn(zone, word) ? 'near' : 'other'];
    }

    /**
     * What a click on a zone opens, or null for nothing, so that it goes to the land. On the overview, the
     * member, or a branch at once where it is outside its member's provinces. On a member's page, the branch
     * there; on a branch's, the other one of a shared place. Around a page, another branch of its
     * member, a branch it marks, or the member there.
     */
    function targetOf(zone, word) {
      const own = seen(zone, word);
      if (!word) return firstOf(zone, own[0]);
      if (has(zone, word)) return own.find((one) => parentOf(one) === word) || own.find((one) => one !== word) || null;
      const kin = kinOf(zone, word);
      if (kin) return kin[1] === 'sibling' ? kin[0] : null;
      const mark = markOn(zone, word);
      return mark ? mark.word : firstOf(zone, own[0]);
    }

    // ---------- what a page shows ----------

    /** The zones of a page, joined by what they open and what they hold: [{ target: a page's id or null, paint, shared: the
        pages of the two that share it, or null, other: whether it is the page's own and opens the other of the two, d }]. */
    function fillsOf(id) {
      const word = id && wordOf(id);
      const out = new Map();
      for (const zone of zones) {
        const target = targetOf(zone, word);
        const own = seen(zone, word);
        const paint = paintOf(zone, word);
        const other = Boolean(target) && Boolean(word) && has(zone, word) && parentOf(target) !== word;
        const key = [target, own.join('+'), paint.join('+'), other].join(' ');
        if (!out.has(key)) out.set(key, { target: target && pageOf(target), paint: paint, shared: own.length > 1 ? own.map(pageOf) : null, other: other, d: '' });
        out.get(key).d += zone.d;
      }
      return Array.from(out.values());
    }

    /**
     * The lines of a page, the lowest first, as [class, path data]. Between two zones the higher
     * counts: the page's own, then its kin on a branch's page, then the others.
     */
    function linesOf(id) {
      const word = id && wordOf(id);
      const about = new Map();
      for (const zone of zones) {
        const own = seen(zone, word);
        const kin = kinOf(zone, word);
        const level = !word ? 0 : has(zone, word) ? 2 : kin ? 1 : 0;
        const area = !word ? own[0] : [firstOf(zone, own[0]), kin && kin[0], own.slice().sort().join('+')][level];
        about.set(zone, { level: level, area: area, larger: own[0], province: zone.province });
      }
      const differ = (a, b) => !b || about.get(a).level !== about.get(b).level || about.get(a).area !== about.get(b).area;
      const acrossProvinces = (a, b) => Boolean(b) && !differ(a, b) && a.province !== b.province;
      if (!word) return drawn([['is-inner', linesWhere(acrossProvinces)], ['is-edge', linesWhere(differ)]]);
      const top = (a, b) => Math.max(about.get(a).level, b ? about.get(b).level : 0);
      const turns = (a, b) => Boolean(b) && !differ(a, b) && about.get(a).larger !== about.get(b).larger;
      const own = (zone) => has(zone, word);
      const out = [
        ['is-province', linesWhere((a, b) => top(a, b) === 0 && Boolean(b) && a.province !== b.province)],
        ['is-other', linesWhere((a, b) => top(a, b) === 0 && differ(a, b))],
        ['is-inner', linesWhere((a, b) => top(a, b) > 0 && (acrossProvinces(a, b) || turns(a, b)))],
        ['is-kin', linesWhere((a, b) => top(a, b) === 1 && differ(a, b))],
        ['is-edge', linesWhere((a, b) => Boolean(b) && about.get(a).level === 2 && about.get(b).level === 2 && differ(a, b))],
      ];
      // Around each one it marks, but not where that meets the page's own area: there the dark line is.
      for (const mark of markedOn(word)) out.push(...outlineOf((zone) => (markOn(zone, word) || {}).word === mark.word, 'is-near', own));
      return drawn(out.concat(outlineOf(own, 'is-outer')));
    }

    let around = null; // the boundaries of the members, the same for every page

    /**
     * The boundaries of the areas for a page that is not one of theirs, as [class, path data]: those of the
     * overview, and in the provinces given also the finer ones between the branches of one member. A place
     * that two share is in the larger's.
     */
    function boundariesOf(provinces) {
      if (around === null) around = linesWhere((a, b) => !b || main(a) !== main(b));
      const between = (a, b) => Boolean(b) && a.province === b.province && provinces.indexOf(a.province) !== -1 && main(a) === main(b) && a.words[0] !== b.words[0];
      return drawn([['is-between', linesWhere(between)], ['is-edge', around]]);
    }

    const drawn = (list) => list.filter((line) => line[1]);

    /**
     * The land coloured by the areas on a page that is not one of theirs: { fills: as fillsOf(), with nothing
     * to open, lines: as linesOf(), branches, shared: whether it tells branches apart, or shared places }. It
     * is as on the overview, but in the provinces given each branch is apart, and a place that two share has both.
     */
    function landOf(provinces) {
      const inside = (zone) => provinces.indexOf(zone.province) !== -1;
      const shade = (one) => (!COLOURS[one] && parentOf(one) ? 'branch' : shadeOf(one, null));
      const out = new Map();
      for (const zone of zones) {
        const paint = inside(zone) ? zone.words.map(shade).reverse() : [shadeOf(main(zone), null)];
        const key = paint.join(' ');
        if (!out.has(key)) out.set(key, { target: null, paint: paint, d: '' });
        out.get(key).d += zone.d;
      }
      const words = (zone) => zone.words.slice().sort().join('+');
      const together = (a, b) => Boolean(b) && a.province === b.province && inside(a);
      const same = (a, b) => together(a, b) && words(a) === words(b);
      return {
        fills: Array.from(out.values()),
        lines: drawn([
          ['is-province', linesWhere((a, b) => Boolean(b) && a.province !== b.province)],
          ['is-inner', linesWhere((a, b) => same(a, b) && a.words[0] !== b.words[0])],
          ['is-between', linesWhere((a, b) => together(a, b) && !same(a, b) && main(a) === main(b))],
          ['is-edge', linesWhere((a, b) => !b || (!same(a, b) && main(a) !== main(b)))],
        ]),
        branches: zones.some((zone) => inside(zone) && zone.words.some((one) => shade(one) === 'branch')),
        shared: zones.some((zone) => inside(zone) && zone.words.length > 1),
      };
    }

    /** The outline of some zones, finer around islets, but not where they meet a zone for which `but` is true. */
    function outlineOf(test, name, but) {
      let usual = '';
      let small = '';
      for (const line of borders) {
        if (test(line.a) === Boolean(line.b && test(line.b)) || (but && (but(line.a) || (line.b && but(line.b))))) continue;
        if (line.islet) small += line.d;
        else usual += line.d;
      }
      return drawn([[name + ' is-islet', small], [name, usual]]);
    }

    /**
     * What lights up on a page while the pointer is on an area that opens `target`. On the overview,
     * all of that member: a line around everywhere it is, and its shared places in stripes. On a page, all
     * the area as one, with a tint by what it is to the page; or, with `own`, the places the page's
     * member shares with it.
     */
    function reachOf(id, target, own) {
      const word = id && wordOf(id);
      const what = wordOf(target);
      if (own) return { shared: [], lit: ['is-colour', zones.filter((zone) => has(zone, word) && targetOf(zone, word) === what).map((zone) => zone.d).join('')], lines: [] };
      const mark = word && markedOn(word).some((one) => one.word === what);
      const other = Boolean(word) && !mark && familyOf(what) !== familyOf(word); // another member: what is not the page's
      const marked = (zone) => (mark ? (markOn(zone, word) || {}).word === what : has(zone, what) && !(other && (has(zone, word) || kinOf(zone, word))));
      const shared = new Map();
      let all = '';
      for (const zone of zones) {
        if (!marked(zone)) continue;
        all += zone.d;
        if (word || zone.words.length < 2) continue;
        const paint = stripes(zone, null);
        const key = paint.join('+');
        if (!shared.has(key)) shared.set(key, { paint: paint, d: '' });
        shared.get(key).d += zone.d;
      }
      const tint = !word ? null : other ? 'is-other' : COLOURS[what] ? 'is-colour' : parentOf(word) ? 'is-sibling' : 'is-branch';
      return { shared: Array.from(shared.values()), lit: tint && [tint, all], lines: other ? [] : outlineOf(marked, 'is-reach') };
    }

    /**
     * What lights up on a page while a line of its panel that names a member or branch is pointed at, as
     * reachOf(), with `rest`, the page's own area around that, which fades, and `paint`, the colour it has where
     * the areas do not colour the map. With `shared` it is the places the two share, where a branch
     * elsewhere without a colour of its own goes by its member.
     */
    function lineOf(id, named, shared) {
      if (!id) return reachOf(null, named);
      const word = wordOf(id);
      const what = wordOf(named);
      const called = (one) => (one === word || parentOf(one) === word ? null : COLOURS[one] ? one : familyOf(one));
      const both = (zone) => has(zone, word) && zone.words.some((one) => called(one) === what);
      const lit = shared ? both : (zone) => has(zone, what);
      const reach = shared ? { shared: [], lit: ['is-colour', zones.filter(both).map((zone) => zone.d).join('')], lines: outlineOf(both, 'is-reach') } : reachOf(id, named);
      return Object.assign(reach, { paint: colourOf(what), rest: zones.filter((zone) => has(zone, word) && !lit(zone)).map((zone) => zone.d).join('') });
    }

    /** The colour of a member or branch by itself, as a paint. */
    const colourOf = (word) => [COLOURS[word] ? 'colour-' + COLOURS[word] : parentOf(word) ? 'branch' : 'whole'];

    /** Where a member or branch is within a province: { paint, d, lines: the line around it }. */
    function withinOf(id, province) {
      const word = wordOf(id);
      const there = (zone) => zone.province === province && has(zone, word);
      return { paint: colourOf(word), d: zones.filter(there).map((zone) => zone.d).join(''), lines: outlineOf(there, 'is-reach') };
    }

    // ---------- names ----------

    /** The surface of the zones where test(zone) is true. */
    const land = (test) => zones.reduce((all, zone) => (test(zone) ? zone.places.reduce((n, place) => n + place.km2, all) : all), 0);

    const orders = new Map(); // inOrder() of two, by their words

    /**
     * The two members or branches of a shared area in the order their names have on every page: first the
     * one that is the larger, as the wide stripes show, over more of all the land they share. A member is
     * wherever a branch of it is, but for those with a colour of their own, which are named apart.
     */
    function inOrder(words) {
      if (words.length < 2) return words;
      const [a, b] = words.slice().sort();
      const key = a + '+' + b;
      const is = (one, word) => one === word || (!COLOURS[one] && parentOf(one) === word);
      const under = (larger, other) => land((zone) => zone.words.length > 1 && is(zone.words[0], larger) && is(zone.words[1], other));
      if (!orders.has(key)) orders.set(key, under(b, a) > under(a, b) ? [b, a] : [a, b]);
      return orders.get(key);
    }

    /**
     * The names a page has on the map: [{ ids: the pages of the one or the two that share an area, as
     * inOrder() has them, city: the one the page marks part of it for, marked: whether the page marks it,
     * places, within(sight) }]. The others around a page have none, nor has what is in no branch
     * around a branch's page. within
     * gives, for the part of the map in sight, whether a point of it is in the area; not an islet far
     * smaller than the largest piece in sight, as a name there would stand alone at sea.
     */
    function namesOf(id) {
      const word = id && wordOf(id);
      const out = new Map();
      for (const zone of zones) {
        const own = seen(zone, word);
        const kin = kinOf(zone, word);
        const mark = markOn(zone, word);
        const names = !word ? own.slice(0, 1) : has(zone, word) ? inOrder(own) : kin && kin[1] === 'sibling' ? kin.slice(0, 1) : mark ? [mark.word] : [];
        if (!names.length) continue;
        const key = names.join('+');
        if (!out.has(key)) out.set(key, { ids: names.map(pageOf), city: (mark && mark.city) || null, marked: Boolean(mark), zones: [], places: [] });
        out.get(key).zones.push(zone);
        out.get(key).places.push(...zone.places);
      }
      return Array.from(out.values(), function (name) {
        const within = function (sight) {
          let largest = 0;
          for (const zone of name.zones) for (const ring of edgesOf(zone)) if (ring.x0 < sight.x1 && ring.x1 > sight.x0 && ring.y0 < sight.y1 && ring.y1 > sight.y0) largest = Math.max(largest, ring.size);
          return (x, y) => name.zones.some((zone) => isIn(zone, x, y, largest * ISLET_SHARE));
        };
        return Object.assign(name, { within: within });
      });
    }

    const wide = new Map(); // province -> the pages of the branches that are all of their member there, once asked for

    /** Whether a branch is wherever its member is in a province, or nearly. */
    function isWide(id, province) {
      if (!wide.has(province)) {
        const inside = (word) => land((zone) => zone.province === province && has(zone, word));
        const words = Array.from(new Set(zones.filter((zone) => zone.province === province).flatMap((zone) => zone.words)));
        wide.set(province, words.filter((word) => parentOf(word) && inside(word) >= SAME * inside(parentOf(word))).map(pageOf));
      }
      return wide.get(province).indexOf(id) !== -1;
    }

    /**
     * The provinces that a member's name on the overview says already: the two are the same ground,
     * each nearly all of the other. A member's branches count as its ground, but for those with a colour of
     * their own. `named` tells whether a member's name is that of a province at all.
     */
    function saidProvinces(named) {
      const said = new Set();
      for (const word of new Set(zones.map(main))) {
        if (!named(pageOf(word))) continue;
        const ground = (zone) => main(zone) === word || (parentOf(main(zone)) === word && !COLOURS[main(zone)]);
        const all = land(ground);
        for (const province of new Set(zones.filter(ground).map((zone) => zone.province))) {
          const shared = land((zone) => ground(zone) && zone.province === province);
          if (shared >= SAME * all && shared >= SAME * land((zone) => zone.province === province)) said.add(province);
        }
      }
      return said;
    }

    return { fillsOf: fillsOf, linesOf: linesOf, boundariesOf: boundariesOf, landOf: landOf, reachOf: reachOf, lineOf: lineOf, withinOf: withinOf, namesOf: namesOf, saidProvinces: saidProvinces, isWide: isWide };
  }

  window.AtlasAreas = Areas;
})();
