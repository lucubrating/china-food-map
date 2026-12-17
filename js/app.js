/**
 * China Food Map: page controller.
 *
 * One SVG holds the whole map. Geometry is projected once; panning and zooming only change the
 * SVG viewBox. Data arrives as generated scripts built from the files in data/. Two load at the
 * start: the province shapes (js/data/regions.js) and a summary (js/data/summary.js). The rest
 * load when they are needed: the shapes inside a province and its records when it is opened
 * (js/data/units/, js/data/records/), and the search index when the search box is first used.
 *
 * The page starts once js/i18n.js says the language is ready. In Traditional Chinese that is
 * when the table of converted names has loaded; each file of data is then put into that script
 * as it arrives, with TEXT.localise.
 */
window.FoodMapText.ready.then(function () {
  'use strict';

  const { decodeRing, Projector } = window.FoodMapGeo;
  const Timeline = window.FoodMapTimeline;
  const REGIONS = window.FOODMAP_REGIONS;
  const DATA = window.FOODMAP_DATA;
  const TEXT = window.FoodMapText;
  const t = TEXT.t; // the words of the interface, by key: see js/i18n.js and data/text.json
  // True in a Chinese interface, which shows no English at all. The English interface is mixed:
  // it keeps the Chinese names of places and records beside its own text.
  const CHINESE = TEXT.chinese;
  // What goes between two sentences, or between a sentence and the button that follows it.
  const GAP = CHINESE ? '' : ' ';
  TEXT.localise(REGIONS);
  // A collection's Chinese name as the data writes it (Simplified), kept from before the texts are
  // put into the script of the interface, for the name in the address, as an entry's is.
  const collectionNames = new Map(Object.entries(DATA.collections || {}).map(([id, collection]) => [id, collection.zh]));
  TEXT.localise(DATA);
  // The language tag of the Chinese names on the page, for the browser's choice of font.
  const NAMES_TAG = TEXT.namesTag();
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const CONFIG = {
    // The window of the earth the map covers. Widen it to add other countries later.
    bounds: { west: 72.5, east: 136, south: 2.5, north: 54.5 },
    width: 1000,
    // The view the page opens at, and returns to from the trail's first item and Reset. Zooming
    // out still reaches the whole window above.
    home: { west: 72.5, east: 136, south: 17.5, north: 54.5 },
    // The space left around a frame the map fits, as a share of the frame.
    margin: 0.04,
    // Close enough to read the smallest districts. Boundaries are stored to 0.001 of a degree,
    // which is about four pixels on screen at this zoom.
    maxZoom: 320,
    // Where the code and data are published, linked from the "About this map" box.
    repository: 'https://github.com/lucubrating/china-food-map',
    features: {
      // The time axis is built but hidden. See js/timeline.js.
      timeline: false,
    },
  };

  // Point layers. Colours are the first three slots of the chart palette, which stay
  // distinguishable from each other for colour-blind readers, and a purple for the agricultural
  // product geographical indications (Agri-GIs).
  //
  // A geographical indication product that is also an Agri-GI ("dual" in its record) is drawn,
  // listed and searched as a product, with a small dot of the Agri-GIs' colour after its name in
  // lists. Either switch shows it,
  // and it counts in both categories; a place's total counts it once.
  //
  // Naming rule: `label` is the one official name of a category and is used everywhere text has
  // room (panel, legend, search, hover). `one` is its singular. `short` appears only on the
  // switches above the map, where space is tight; each short name uses a different word, and
  // the switch shows the full name on hover and to screen readers. The names themselves are in
  // data/text.json, under layer.<key>.
  // The categories go in this order everywhere text lists them: switches, legend, counts, panels.
  // RECORD_KEYS in scripts/build.py holds the same order (dishes first), and must change with it:
  // the search file names a kind by its place there, and the home panel's sources follow it.
  const LAYERS = ['heritage', 'farm', 'products', 'agi'].map((key) => ({
    key: key,
    label: t('layer.' + key + '.label'),
    one: t('layer.' + key + '.one'),
    short: t('layer.' + key + '.short'),
  }));
  const LAYER = {};
  for (const layer of LAYERS) LAYER[layer.key] = layer;
  // Dishes are tied to a province, not a point, so they have no dots and no switch.
  const DISHES = { label: t('dishes.label'), one: t('dishes.one') };
  // One-hue ramp for shading provinces by a number. On the light theme it runs from pale to
  // deep. On the dark theme it runs the other way, from a blue close to the dark land up to a
  // bright one, so that in both a low figure stays quiet and a high one stands out.
  const THEME = window.FoodMapTheme;
  const RAMPS = {
    dark: ['#16263a', '#1a3352', '#1c416b', '#1e4f85', '#215e9f', '#256dba', '#2a78d6', '#3987e5', '#5598e7', '#6da7ec', '#86b6ef', '#9ec5f4', '#b7d3f6'],
    light: ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b'],
  };
  let RAMP = RAMPS[THEME.scheme()];
  // A phone or a wide screen: js/theme.js holds the rule, the same as the styles'.
  const PHONE = THEME.phone;
  const wide = () => !(PHONE && PHONE.matches);

  /** Whether the map is shown over the whole page (immersive view, below). */
  const isImmersive = () => document.documentElement.classList.contains('is-immersive');

  /** Call `listener` whenever the screen turns from a phone's into a wide one, or back. */
  function onLayoutChange(listener) {
    if (!PHONE) return;
    if (PHONE.addEventListener) PHONE.addEventListener('change', listener);
    else if (PHONE.addListener) PHONE.addListener(listener);
  }

  /** What sort of unit a place is ('county'), in words. Empty for one with no name. */
  function unitKind(kind) {
    const key = 'unit.kind.' + kind;
    return kind && TEXT.has(key) ? t(key) : '';
  }

  /**
   * The names of kinds of food (scripts/kinds.py): "Pork, Duck & Goose". "&" stands between kinds
   * because "and" is part of some names ("Grass and black carp").
   */
  function kindNames(kinds) {
    return joinNames((kinds || []).map((kind) => t('kind.' + kind)));
  }

  /** The names of ways of farming, joined as kindNames joins kinds ("Paddy fish and duck farming"). */
  function farmingWayNames(farmingWays) {
    return joinNames((farmingWays || []).map((farmingWay) => t('farming.' + farmingWay)));
  }

  function joinNames(names) {
    if (CHINESE || names.length < 2) return names.join('、');
    return names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
  }

  /** Nodes for kinds, joined as kindNames joins their names. */
  function joinKinds(nodes) {
    return nodes.flatMap((node, i) => (!i ? [node] : [CHINESE ? '、' : i === nodes.length - 1 ? ' & ' : ', ', node]));
  }

  /**
   * What an entry is: its ways of farming, for a farm system or a tradition of growing, catching or
   * gathering, whose kinds would be what it produces; its kinds of food for any other.
   */
  function sortOf(record) {
    return farmed(record) ? farmingWayNames(record.farmingWays) : kindNames(record.kinds);
  }

  /** Whether an entry (or a register item whose entries share them) has ways of farming. */
  function farmed(record) {
    return Boolean(record.farmingWays && record.farmingWays.length);
  }

  // ---------- small helpers ----------

  function el(tag, props) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const value = props[key];
        if (value == null) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
        else node.setAttribute(key, value);
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const child = arguments[i];
      if (child != null) node.append(child);
    }
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
    return node;
  }

  /**
   * The line back up, above a name: "‹" and the place, side by side, so a long name wraps in its
   * own column, in line with its first word. The arrow is not read out; the button is named
   * "Back to …" instead.
   */
  function backLine(place, onclick) {
    return el(
      'button',
      { type: 'button', class: 'up', 'aria-label': t('back.to', { place: place }), onclick: onclick },
      el('span', { class: 'up-arrow', 'aria-hidden': 'true', text: '‹' }),
      el('span', { text: place })
    );
  }

  /** A cross for the panel's close button, drawn like the one that closes the search. */
  /** A chevron, pointing to a page a block opens (on screens without hover, where nothing else shows it). */
  function chevronIcon() {
    const icon = svgEl('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' });
    icon.append(svgEl('path', { d: 'M6 3.5l4.5 4.5L6 12.5' }));
    return icon;
  }

  function crossIcon() {
    const icon = svgEl('svg', { viewBox: '0 0 16 16', 'aria-hidden': 'true' });
    icon.append(svgEl('path', { d: 'M4 4l8 8M12 4l-8 8' }));
    return icon;
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  /** Add one of the generated scripts to the page. Resolves once it has run. */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('could not load ' + src));
      document.head.append(script);
    });
  }

  function hexToRgb(hex) {
    return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  }

  function rampColor(t) {
    const n = RAMP.length - 1;
    const f = clamp(t, 0, 1) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const a = hexToRgb(RAMP[i]);
    const b = hexToRgb(RAMP[i + 1]);
    const k = f - i;
    return 'rgb(' + [0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * k)).join(',') + ')';
  }

  function formatNumber(v) {
    return v == null ? t('value.none') : v.toFixed(1);
  }

  // ---------- elements ----------

  const svg = document.getElementById('map');
  const mapWrap = svg.parentNode;
  const gProvinces = document.getElementById('g-provinces');
  const gUnits = document.getElementById('g-units');
  const gMaritime = document.getElementById('g-maritime');
  const gLabels = document.getElementById('g-labels');
  const gPoints = document.getElementById('g-points');
  const gFaint = document.getElementById('g-faint');
  // The entries of a collection whose page is open, drawn under the names, so these stay readable (see "rings").
  const gRings = svgEl('g', { id: 'g-rings', class: 'layer-heritage' });
  gLabels.before(gRings);
  const openOutline = document.getElementById('open-outline');
  const selectionOutline = document.getElementById('selection-outline');
  const trail = document.getElementById('trail');
  const tooltip = document.getElementById('tooltip');
  const legend = document.getElementById('legend');
  const panel = document.getElementById('panel');
  const metricSelect = document.getElementById('metric-select');
  const layerToggles = document.getElementById('layer-toggles');
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');

  // ---------- state ----------

  const params = new URLSearchParams(location.search);
  const state = {
    region: null, // the selected unit at any level, as its id: cn:510000, cn:510100
    metric: '',
    hidden: new Set(),
    focus: null,
    item: null, // the entry whose own page fills the panel, as its id
    collection: null, // the collection whose own page fills the panel, as its id; no place is chosen then
  };
  // With the time axis on, an entry FAO designated as part of a GIAHS site before China's own
  // list took it in (six sites, from 2005, before the national list began in 2013) shows from
  // the site's year; the national list's batches still hold it from its own year (joinedYear).
  const designatedIn = new Map(); // record id -> the year its GIAHS site was designated
  for (const collection of Object.values(DATA.collections || {})) {
    for (const site of Object.values(collection.sites || {})) {
      for (const id of site.members) if (!(designatedIn.get(id) <= site.year)) designatedIn.set(id, site.year);
    }
  }
  const timeline = new Timeline({
    enabled: CONFIG.features.timeline || params.get('timeline') === '1',
    designated: (record) => designatedIn.get(record.id),
    element: document.getElementById('timeline'),
    label: t('timeline.label'),
    // The year in the address (&year=2010), if any; a year that is not a whole number is ignored.
    year: /^\d{1,4}$/.test(params.get('year') || '') ? Number(params.get('year')) : undefined,
    onChange: function () {
      tallies.clear();
      sortTallies.clear();
      hovered.id = null;
      redrawFaint();
      refreshPoints();
      refreshCounts();
      renderPanel();
      renderLegend();
      syncUrl(); // the year chosen goes into the address
    },
  });

  // ---------- geometry ----------

  const projector = new Projector(CONFIG.bounds, CONFIG.width);
  const full = { x0: 0, y0: 0, x1: projector.width, y1: projector.height };
  const home = (function () {
    const [x0, y0] = projector.project(CONFIG.home.west, CONFIG.home.north);
    const [x1, y1] = projector.project(CONFIG.home.east, CONFIG.home.south);
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  })();

  /** Path data for a list of encoded polygons, and the box that frames their main body. */
  function trace(polys, scale, whole) {
    let d = '';
    const boxes = [];
    for (const poly of polys) {
      const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const ringText of poly) d += projector.ringPath(decodeRing(ringText, scale), box);
      boxes.push(box);
    }
    // Frame the main body, not distant islands: start from the largest piece and add the
    // pieces that sit close to it. A unit marked `whole` is a group of islands with no main
    // body, and is framed with every piece.
    boxes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
    const main = Object.assign({}, boxes[0]);
    const reachX = (main.x1 - main.x0) * 0.5;
    const reachY = (main.y1 - main.y0) * 0.5;
    const frame = Object.assign({}, main);
    for (const b of boxes.slice(1)) {
      if (whole || (b.x1 > main.x0 - reachX && b.x0 < main.x1 + reachX && b.y1 > main.y0 - reachY && b.y0 < main.y1 + reachY)) {
        frame.x0 = Math.min(frame.x0, b.x0);
        frame.y0 = Math.min(frame.y0, b.y0);
        frame.x1 = Math.max(frame.x1, b.x1);
        frame.y1 = Math.max(frame.y1, b.y1);
      }
    }
    return { d: d, frame: frame, size: (main.x1 - main.x0) * (main.y1 - main.y0) };
  }

  // Every administrative unit the page has a shape for: the provinces from the start, and the
  // units inside a province once its file has loaded (see "inside a province" below).
  const units = new Map();

  function makeUnit(src, parent, scale) {
    const shape = src.polys && src.polys.length ? trace(src.polys, scale, src.frame === 'all') : null;
    const at = src.anchor || src.at;
    const unit = {
      id: src.id,
      name: src.name,
      short: src.short,
      en: src.en || '',
      tag: src.tag || '', // tells apart places that share an English name: Suzhou (Jiangsu)
      enShort: src.enShort || '', // the English name as the trail shortens it: Ngawa
      namesake: Boolean(src.namesake), // its short name would be its parent's: 长沙县 under 长沙市
      likeProvince: Boolean(src.likeProvince), // its short name is a province's: 海南藏族自治州
      kind: src.kind || '',
      parent: parent ? parent.id : null,
      depth: parent ? parent.depth + 1 : 1,
      n: src.n || 0, // how many units it divides into
      kids: null, // those units, once their file has loaded
      d: shape ? shape.d : '',
      frame: shape ? shape.frame : null,
      size: shape ? shape.size : 0,
      anchor: at ? projector.project(at[0], at[1]) : null,
      path: null,
      label: null,
    };
    units.set(unit.id, unit);
    return unit;
  }

  const provinces = REGIONS.provinces.map((p) => makeUnit(p, null, REGIONS.scale));
  const provinceById = new Map(provinces.map((p) => [p.id, p]));
  const labelOrder = provinces.slice().sort((a, b) => b.size - a.size);

  function regionName(id) {
    const p = provinceById.get(id);
    return p ? p.name : id;
  }

  /**
   * A place's English name, with the tag that tells it apart from places of the same name:
   * Suzhou (Jiangsu). `bare` leaves the tag out, where the places around it already say it.
   */
  function englishName(en, tag, bare) {
    return tag && !bare ? t('place.tagged', { name: en, tag: tag }) : en;
  }

  /**
   * A place's name as text: 四川省 Sichuan in the English interface, 四川省 in a Chinese one.
   * `bare` leaves out the tag of a shared English name (see englishName).
   */
  function fullName(unit, bare) {
    return unit.name + (unit.en && !CHINESE ? ' ' + englishName(unit.en, unit.tag, bare) : '');
  }

  /** The same with the short name: 四川 Sichuan, 阿坝 Ngawa, or 四川 and 阿坝. */
  function briefName(unit) {
    const en = unit.enShort || unit.en;
    return unit.short + (en && !CHINESE ? ' ' + en : '');
  }

  /**
   * A place in the trail just above a place that shares its name, or one whose short name is a
   * province's: a longer form made from its kind, so the two are told apart: 长沙市 Changsha City
   * above 长沙县, 阿坝州 Ngawa Prefecture above 阿坝县, 海南州 Hainan Prefecture in Qinghai.
   * A kind with no such form gives the full name.
   */
  function namesakeName(unit) {
    const key = 'trail.long.' + unit.kind;
    if (!TEXT.has(key)) return fullName(unit, true);
    const en = unit.enShort || unit.en;
    return TEXT.namesText(key, { name: unit.short }) + (en && !CHINESE ? ' ' + t(key, { name: en }) : '');
  }

  /** The name of a food in the eating table. */
  function foodName(column) {
    return CHINESE ? column.zh : column.en;
  }

  // ---------- drawing the base map ----------

  for (const p of provinces) {
    const path = svgEl('path', { class: 'prov', d: p.d, 'data-id': p.id, tabindex: '0', role: 'button', 'aria-label': fullName(p) });
    p.path = path;
    gProvinces.append(path);
    // The name, with a count of the province's records under it while the province is closed.
    // Sizes inside are in em, so they stay the same on screen as the map is zoomed.
    const label = svgEl('g', { class: 'prov-name', transform: 'translate(' + p.anchor[0].toFixed(2) + ' ' + p.anchor[1].toFixed(2) + ')' });
    const name = svgEl('text', { class: 'place-label' });
    name.textContent = p.short;
    const badge = svgEl('g', { class: 'badge' });
    const plate = svgEl('rect', { y: '0.85em', height: '1.3em', rx: '0.65em' });
    const number = svgEl('text', { y: '1.5em' });
    badge.append(plate, number);
    label.append(name, badge);
    p.label = label;
    p.badge = { node: badge, plate: plate, number: number, shown: false, width: 0 };
    gLabels.append(label);
  }
  {
    let d = '';
    for (const poly of REGIONS.maritime) for (const ringText of poly) d += projector.ringPath(decodeRing(ringText, REGIONS.scale));
    gMaritime.append(svgEl('path', { class: 'maritime', d: d }));
  }
  // Land of one province inside another's shape (加格达奇区: Heilongjiang's, inside Inner
  // Mongolia). The national map shows the provinces as the source draws them. While a province is
  // open, the piece is added to both shapes: the fill rule makes it a hole in the one and a part
  // of the other, so it shows, and opens, as its own province (see syncEnclaves).
  for (const enclave of REGIONS.enclaves || []) {
    const ring = projector.ringPath(decodeRing(enclave.ring, REGIONS.scale));
    for (const id of [enclave.from, enclave.to]) {
      const p = provinceById.get(id);
      if (p) p.dOpen = (p.dOpen || p.d) + ring;
    }
  }

  /** Draw the two shapes an enclave belongs to as the national map or a province needs them. */
  function syncEnclaves(provinceOpen) {
    for (const p of provinces) if (p.dOpen) p.path.setAttribute('d', provinceOpen ? p.dOpen : p.d);
  }

  // ---------- records ----------
  //
  // Records are kept by province, because that is how the page uses them: a panel lists the
  // records of one province, and the map shows dots for the open province only. Each province's
  // records are in a file of their own, loaded when the province is first opened. Until then the
  // page works from the counts in the summary it loads at the start.

  const RECORD_KEYS = ['dishes'].concat(LAYERS.map((layer) => layer.key));
  // province id -> { dishes: [], heritage: [], farm: [], products: [], agi: [] }, once loaded.
  // An entry with several places has them in `parts`, each a record of its own for its dot (see splitPlaces).
  const store = new Map();
  let everyLoaded = false; // with the time axis on, every province is loaded (loadEveryProvince)
  const recordLoads = new Map(); // province id -> Promise for its file
  // record id -> { record, layer }, for the provinces loaded. The id of any place of an entry
  // with several places leads to the entry itself.
  const recordById = new Map();
  // Every entry by id, dishes too: { record, layer }, where a dish has no layer.
  const entryById = new Map();
  // An entry's title as its source writes it: Simplified for the mainland's sources, Traditional
  // for Hong Kong's, Macau's and Taiwan's. Kept from before the file is put into the script of
  // the interface, for the name in the address.
  const sourceNames = new Map();
  const ownScript = new Set(); // the ids of entries whose source writes in Traditional Chinese
  let wantedFocus = null; // { id, options }: a record to mark once its province's records are in

  function loadRecords(province) {
    if (!recordLoads.has(province.id)) {
      const src = 'js/data/records/' + province.id.replace(':', '-') + '.js?v=' + DATA.recordsVersion;
      recordLoads.set(
        province.id,
        loadScript(src).then(function () {
          const file = (window.FOODMAP_RECORDS || {})[province.id];
          if (!file) throw new Error('nothing for ' + province.id + ' in ' + src);
          for (const key of RECORD_KEYS) {
            for (const record of file[key]) {
              sourceNames.set(record.id, record.own || record.title);
              if (record.own) ownScript.add(record.id);
              delete record.own; // already in its own script: not for `localise`
            }
          }
          TEXT.localise(file);
          for (const key of RECORD_KEYS) {
            for (const record of file[key]) {
              record.region = province.id; // left out of the file, which is all one province
              if (record.parts) record.parts = splitPlaces(record);
              const known = { record: record, layer: LAYER[key] || null };
              for (const one of record.parts || [record]) {
                if (LAYER[key]) recordById.set(one.id, known);
                entryById.set(one.id, known);
              }
              // Ids the entry had before, which old addresses may still name.
              for (const old of record.was || []) entryById.set(old, known);
            }
          }
          store.set(province.id, file);
        })
      );
    }
    return recordLoads.get(province.id);
  }

  /**
   * The places of an entry with several (the build lists them in `parts`), each as a record of its
   * own, for its dot and its line on the entry's page: the entry's fields with that place's own,
   * and `entry`, the entry's id. A collection's members are given the same way.
   */
  function splitPlaces(record) {
    return record.parts.map(function (part) {
      const one = Object.assign({}, record, part, { entry: record.id });
      delete one.parts;
      return one;
    });
  }

  // What an entry's own page shows beyond its record (the source's wording of its area, remarks,
  // an introduction) is in one more file per province, fetched when a page is first opened there.
  const detailLoads = new Map(); // province id -> Promise for { record id: details }

  function loadDetails(provinceId) {
    if (!detailLoads.has(provinceId)) {
      const none = Promise.resolve({});
      if (DATA.detailed.indexOf(provinceId) === -1) return none;
      const src = 'js/data/details/' + (TEXT.converted ? TEXT.lang + '/' : '') + provinceId.replace(':', '-') + '.js?v=' + DATA.detailsVersion;
      detailLoads.set(
        provinceId,
        loadScript(src).then(
          () => (window.FOODMAP_DETAILS || {})[provinceId] || {},
          function (error) {
            console.warn(error.message);
            return {};
          }
        )
      );
    }
    return detailLoads.get(provinceId);
  }

  /** Fetch a province's records if they are not here yet, and redraw once they are. */
  function requestRecords(province) {
    if (store.has(province.id) || province.fetching || province.noRecords) return;
    province.fetching = true;
    loadRecords(province).then(
      function () {
        province.fetching = false;
        tallies.delete(province.id);
        hovered.id = null;
        if (chainOf(state.region)[0] !== province) {
          if (openProvinces().indexOf(province) !== -1) refreshMap(); // opened without choosing
          return;
        }
        applySelection();
        if (wantedFocus) {
          const waiting = wantedFocus;
          wantedFocus = null;
          focusRecord(waiting.id, waiting.options);
        }
      },
      function (error) {
        province.fetching = false;
        province.noRecords = true;
        console.warn(error.message);
        if (chainOf(state.region)[0] === province) renderPanel();
      }
    );
  }

  /** One province's entries in one category. Empty until the province's file has loaded. */
  function recordsOf(provinceId, key) {
    const own = store.get(provinceId);
    return own ? own[key] : [];
  }

  // With the time axis on, a product that was an Agri-GI before it became a geographical
  // indication product (`gi_since`, the year it did) is an Agri-GI alone until that year: a dot
  // in the Agri-GIs' colour, shown by their switch, and counted and listed with them, with no
  // mark of a product that is also one. One that was a product before it became an Agri-GI
  // (`agi_since`) is a product alone until then. From the later year it is a product that is
  // also an Agri-GI, as with the axis off. An entry's own page still gives all it is.

  /** Whether a product is an Agri-GI alone at the chosen year. */
  function agiAlone(record) {
    return Boolean(record.gi_since) && !timeline.reaches(record.gi_since);
  }

  /** Whether a product is also an Agri-GI at the chosen year. */
  function dualAt(record) {
    return Boolean(record.dual) && timeline.reaches(record.gi_since || record.agi_since);
  }

  /** The category an entry of `layer` is in at the chosen year. */
  function layerAt(record, layer) {
    return agiAlone(record) ? LAYER.agi : layer;
  }

  /**
   * A province's entries in one category at the chosen year: the products that are Agri-GIs alone
   * then are among the Agri-GIs, by their first year, and not among the products.
   */
  function inCategory(own, key) {
    const there = own[key].filter((r) => timeline.accepts(r));
    if (key === 'products') return there.filter((r) => !agiAlone(r));
    if (key !== 'agi') return there;
    const alone = own.products.filter((r) => agiAlone(r) && timeline.accepts(r));
    return alone.length ? there.concat(alone).sort((a, b) => timeline.firstYear(a) - timeline.firstYear(b)) : there;
  }

  /** How many records a province has in one category, at the chosen year. */
  function countOf(province, key) {
    const own = store.get(province.id);
    if (own) return key === 'dishes' ? own.dishes.length : inCategory(own, key).length + (key === 'agi' ? dualOf(province) : 0);
    return (DATA.counts[province.id] || {})[key] || 0;
  }

  /** How many of a province's products are also Agri-GIs, at the chosen year. */
  function dualOf(province) {
    const own = store.get(province.id);
    if (own) return own.products.filter((r) => dualAt(r) && timeline.accepts(r)).length;
    return (DATA.counts[province.id] || {}).dual || 0;
  }

  /** The same across the country. */
  function nationalCount(key) {
    let n = 0;
    for (const p of provinces) n += countOf(p, key);
    return n;
  }

  // ---------- inside a province ----------
  //
  // A province opens into the units directly under it, and a unit that has shapes below it
  // opens the same way: a city into its districts and counties. The shapes arrive on demand,
  // one generated file per opened unit (js/data/units/). One branch is open at a time: the
  // selected unit and the units above it.

  const lower = new Map(); // id -> { id, name, short, parent }: places known by name only
  const lowerKids = new Map(); // unit id -> the ids of such places directly under it
  const loads = new Map(); // unit id -> Promise for the file that describes its parts
  const drawn = new Map(); // unit id -> { group, base, labels } while its parts are on the map
  const tallies = new Map(); // province id -> Map(place id -> number of records there)
  let wanted = null; // { id, options, on }: a selection waiting for the file of the unit `on`

  // Places opened on the map without being chosen: one by a soft click (Shift), which a new soft
  // click replaces, and any number by background clicks (Cmd or Ctrl). A hard
  // choice (a click, Esc, the trail, search) clears them all. See "soft, view and background clicks".
  // round: moved on by each clearing. history: the steps that opened or erased them, for Z.
  const peeks = { soft: null, background: new Set(), round: 0, history: [], future: [] };

  /** The ids of the places open on the map: the chosen one and the ones opened without choosing. */
  function openIds() {
    const ids = [];
    if (state.region) ids.push(state.region);
    if (peeks.soft) ids.push(peeks.soft);
    for (const id of peeks.background) ids.push(id);
    return ids;
  }

  /** Every unit open on the map: each open place's chain, the units that open, parents first. */
  function openBranch() {
    const branch = [];
    for (const id of openIds()) for (const unit of chainOf(id)) if (opens(unit) && branch.indexOf(unit) === -1) branch.push(unit);
    return branch;
  }

  /** The provinces open on the map, whose dots are drawn. */
  function openProvinces() {
    const list = [];
    for (const id of openIds()) {
      const province = chainOf(id)[0];
      if (province && list.indexOf(province) === -1) list.push(province);
    }
    return list;
  }

  /** The province an id belongs to, read from the id alone. */
  function provinceIdOf(id) {
    const parts = String(id || '').split(':');
    if (parts[0] === 'cn') return /^\d{6}$/.test(parts[1] || '') ? 'cn:' + parts[1].slice(0, 2) + '0000' : null;
    return REGIONS.prefixes[parts[0]] || null;
  }

  /** A unit with a shape or, failing that, a place known by name only. */
  function place(id) {
    return units.get(id) || lower.get(id) || null;
  }

  function parentOf(id) {
    const found = place(id);
    return found ? found.parent : null;
  }

  /** True if `id` is the unit `ancestor` or lies inside it. */
  function within(id, ancestor) {
    for (let at = id; at; at = parentOf(at)) if (at === ancestor) return true;
    return false;
  }

  /** The units from the province down to `id`. Empty if `id` is not a unit the page has loaded. */
  function chainOf(id) {
    const chain = [];
    for (let unit = units.get(id); unit; unit = units.get(unit.parent)) chain.unshift(unit);
    return chain;
  }

  /** The names on the way down from a unit to a place inside it: 成都市蒲江县, seen from Sichuan. */
  function pathBelow(id, top) {
    let text = '';
    for (let at = id; at && at !== top; at = parentOf(at)) {
      const found = place(at);
      if (!found) return '';
      text = found.name + text;
    }
    return text;
  }

  /** Whether a unit's parts have shapes to load. */
  function opens(unit) {
    return unit.n > 0 && !unit.failed && REGIONS.unitLevels.indexOf(unit.depth + 1) !== -1;
  }

  /**
   * The borders between the parts of a unit, each as one line, so that the page draws a border
   * once and can hide it (see applySelection). Parts that share a border have the same points
   * along it, which is how a border is found: by matching the steps from point to point. The
   * outer edge of the parts together is left out, because the outline of the unit they make up
   * is drawn there.
   */
  function bordersBetween(file) {
    const sides = new Map(); // one step between two points -> the parts it runs along
    const rings = [];
    file.units.forEach(function (part, index) {
      for (const poly of part.polys || []) {
        for (const text of poly) {
          const ring = decodeRing(text, file.scale);
          const steps = [];
          for (let i = 1; i < ring.length; i++) {
            const a = ring[i - 1];
            const b = ring[i];
            const key = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]) ? a + ';' + b : b + ';' + a;
            steps.push(key);
            if (sides.has(key)) sides.get(key).push(index);
            else sides.set(key, [index]);
          }
          rings.push({ index: index, ring: ring, steps: steps });
        }
      }
    });
    const found = new Map(); // "3|7" -> path data for the border between parts 3 and 7
    for (const item of rings) {
      let other = -1; // the part on the far side of the current run of steps
      let run = [];
      const close = function () {
        // Each border turns up twice, once from either side. Keep the one from the earlier part.
        if (other > item.index) {
          const key = item.index + '|' + other;
          found.set(key, (found.get(key) || '') + projector.linePath(run));
        }
      };
      item.steps.forEach(function (key, i) {
        const across = sides.get(key).find((index) => index !== item.index);
        const next = across === undefined ? -1 : across;
        if (next !== other || !run.length) {
          close();
          other = next;
          run = [item.ring[i]];
        }
        run.push(item.ring[i + 1]);
      });
      close();
    }
    return Array.from(found, function (entry) {
      const pair = entry[0].split('|');
      return { a: file.units[pair[0]].id, b: file.units[pair[1]].id, d: entry[1], path: null };
    });
  }

  /** Load the file that describes the parts of a unit. Resolves once they are in `units`. */
  function loadKids(unit) {
    if (!loads.has(unit.id)) {
      const src = 'js/data/units/' + unit.id.replace(':', '-') + '.js?v=' + REGIONS.unitsVersion;
      loads.set(
        unit.id,
        loadScript(src).then(function () {
          const file = (window.FOODMAP_UNITS || {})[unit.id];
          if (!file) throw new Error('nothing for ' + unit.id + ' in ' + src);
          TEXT.localise(file);
          unit.kids = file.units.map((part) => makeUnit(part, unit, file.scale));
          unit.bySize = unit.kids.slice().sort((a, b) => b.size - a.size);
          unit.borders = bordersBetween(file);
          // The outer boundary of the parts together. An opened unit is drawn with it, because
          // its own shape comes from a coarser file and does not follow its parts exactly.
          unit.fine = '';
          for (const ringText of file.outline || []) unit.fine += projector.ringPath(decodeRing(ringText, file.scale));
          const below = file.below || {};
          for (const id of Object.keys(below)) {
            const row = below[id];
            lower.set(id, TEXT.asWritten({ id: id, name: row[0], short: row[1], parent: row[2] }));
            if (!lowerKids.has(row[2])) lowerKids.set(row[2], []);
            lowerKids.get(row[2]).push(id);
          }
          return unit;
        })
      );
    }
    return loads.get(unit.id);
  }

  /** The parts of a unit, for listing: units with shapes if they have loaded, names otherwise. */
  function partsOf(unit) {
    if (unit.kids) return unit.kids;
    return (lowerKids.get(unit.id) || []).map((id) => lower.get(id));
  }

  function recordIn(record, unit) {
    if (unit.depth === 1) return record.region === unit.id;
    return (record.areas || []).some((area) => within(area, unit.id));
  }

  /** The records of one layer in a unit, at the chosen year: those whose places are the unit or lie inside it. */
  function recordsIn(layer, unit) {
    const own = store.get(provinceIdOf(unit.id));
    return own ? inCategory(own, layer.key).filter((r) => recordIn(r, unit)) : [];
  }

  /**
   * How many records each place in a province holds. A record that spans several places counts
   * once in each, so the numbers can add up to more than the province's total.
   */
  function tallyOf(province) {
    if (!tallies.has(province.id)) {
      const counts = new Map();
      for (const layer of LAYERS) {
        for (const record of recordsOf(province.id, layer.key)) {
          if (!timeline.accepts(record)) continue;
          const touched = new Set();
          for (const area of record.areas || []) {
            for (let at = area; at && at !== province.id; at = parentOf(at)) touched.add(at);
          }
          for (const id of touched) counts.set(id, (counts.get(id) || 0) + 1);
        }
      }
      tallies.set(province.id, counts);
    }
    return tallies.get(province.id);
  }

  /** The outline to draw around a unit: the detailed one while its parts are on the map. */
  function outlineOf(unit) {
    return drawn.has(unit.id) && unit.fine ? unit.fine : unit.d;
  }

  function drawKids(unit) {
    const depth = unit.depth + 1;
    const group = svgEl('g', { class: 'units depth-' + depth });
    // The opened unit itself, in its detailed outline, lies under its parts. Its usual shape is
    // hidden meanwhile (see .is-open in the styles).
    const base = svgEl('path', { class: 'base', d: unit.fine || unit.d, 'data-id': unit.id });
    group.append(base);
    const labels = svgEl('g', { class: 'unit-labels depth-' + depth });
    for (const kid of unit.kids) {
      if (!kid.d) continue; // the boundary source has no shape for this unit
      kid.path = svgEl('path', { class: 'unit', d: kid.d, 'data-id': kid.id, tabindex: '0', role: 'button', 'aria-label': fullName(kid) });
      group.append(kid.path);
      if (kid.anchor) {
        kid.label = svgEl('text', { class: 'place-label', x: kid.anchor[0].toFixed(2), y: kid.anchor[1].toFixed(2) });
        kid.label.textContent = kid.short;
        labels.append(kid.label);
      }
    }
    // The borders between the parts lie on top of them.
    const lines = svgEl('g', { class: 'borders' });
    for (const border of unit.borders) {
      border.path = svgEl('path', { class: 'border', d: border.d });
      lines.append(border.path);
    }
    group.append(lines);
    gUnits.append(group);
    gLabels.append(labels);
    drawn.set(unit.id, { group: group, base: base, labels: labels });
  }

  function eraseKids(id) {
    const parts = drawn.get(id);
    parts.group.remove();
    parts.labels.remove();
    for (const kid of units.get(id).kids) {
      kid.path = null;
      kid.label = null;
    }
    for (const border of units.get(id).borders) border.path = null;
    drawn.delete(id);
  }

  /** Put the open branch on the map: the parts of each open unit (openBranch). */
  function syncOpen() {
    const branch = openBranch();
    for (const unit of branch) {
      if (unit.kids || unit.loading) continue;
      unit.loading = true;
      loadKids(unit).then(
        function () {
          unit.loading = false;
          tallies.delete(provinceIdOf(unit.id));
          if (wanted && wanted.on === unit.id) {
            selectRegion(wanted.id, wanted.options);
            // A frame made while waiting (the one a switch of layout or language carried over) was
            // made for the place waited for, so it moves to it; otherwise the next switch would
            // find it under the parent and carry only the zoom (reframe, CARRY_KEY).
            if (lastFrame && lastFrame.region === unit.id) lastFrame.region = state.region;
          } else if (chainOf(state.region).indexOf(unit) !== -1) applySelection();
          else if (openBranch().indexOf(unit) !== -1) refreshMap();
        },
        function (error) {
          unit.loading = false;
          unit.failed = true;
          console.warn(error.message);
          if (wanted && wanted.on === unit.id) wanted = null;
          if (chainOf(state.region).indexOf(unit) !== -1) applySelection();
          else if (openBranch().indexOf(unit) !== -1) refreshMap();
        }
      );
    }
    const keep = new Set(branch.filter((unit) => unit.kids).map((unit) => unit.id));
    for (const id of Array.from(drawn.keys())) if (!keep.has(id)) eraseKids(id);
    for (const unit of branch) if (unit.kids && !drawn.has(unit.id)) drawKids(unit);
  }

  // ---------- points ----------
  //
  // Dots are drawn for the open provinces only (openProvinces). A closed province shows a count
  // instead (see refreshCounts), so the whole map is not buried under thousands of dots.
  // An entry its source places no more closely than its province (or Hong Kong or Macau as a
  // whole) has a hollow dot, lined up with the province's others above its name. It gives way
  // while a place inside the province is chosen, as that place's panel does not list it.

  // record id -> { node, x, y, record, layer, owner }, for the open provinces: one for each dot,
  // so an entry with several places has several, each with its place's own record; `owner` is
  // the entry's record.
  const points = new Map();
  let pointsFor = new Set(); // the ids of the provinces whose dots are on the map
  let legendKey = null; // what the legend's counts last showed, so it is drawn again only when they change
  // The blocks of hollow dots, by province id: { n, across, spread, shown(), nodes }, nodes being
  // { node, off } for each dot. A block moves with its province's name and count where they move
  // off a collection's rings (layoutLabels). Rings make blocks of their own (see "rings").
  const wideBlocks = new Map();
  // The products that are also Agri-GIs have groups of their own, after the products', as
  // either switch shows them.
  const dual = {};
  // The faint grey dots of the entries outside the families the map singles out (see "families
  // on the overview of kinds"), one group for each category as the file of positions has them,
  // under every coloured faint dot.
  const greyGroups = new Map(['products', 'dual', 'agi', 'heritage', 'farm'].map((key) => [key, svgEl('g', { class: 'others' })]));
  for (const group of greyGroups.values()) gFaint.append(group);
  // Under each faint dot in colour, while grey ones are drawn, a dot of the land's colour hides
  // any grey dot in the same place, so the colour is not dulled.
  const knockGroup = svgEl('g', { class: 'knock' });
  gFaint.append(knockGroup);
  // The dots are drawn in another order from the lists': the many products first and the fewer
  // heritage and farm heritage dots last, on top, so they are not hidden.
  for (const layer of ['products', 'agi', 'heritage', 'farm'].map((key) => LAYER[key])) {
    layer.group = svgEl('g', { class: 'layer layer-' + layer.key, 'data-layer': layer.key });
    gPoints.append(layer.group);
    layer.faint = svgEl('g', { class: 'layer layer-' + layer.key });
    gFaint.append(layer.faint);
    if (layer.key !== 'products') continue;
    dual.group = svgEl('g', { class: 'layer layer-products layer-dual', 'data-layer': layer.key });
    gPoints.append(dual.group);
    dual.faint = svgEl('g', { class: 'layer layer-products layer-dual' });
    gFaint.append(dual.faint);
  }

  /**
   * Where the i-th of n dots at one position goes, as an offset on screen in pixels.
   * Dots placed at the centre of a unit, for want of anything more exact, line up under the
   * unit's name, `across` to a row (five unless given); a province's hollow dots line up above
   * its name instead (`above`), so its count keeps its place under the name, the last row next
   * to the name. Dots at the same exact position fan out in a spiral.
   */
  function offsetOf(i, n, approx, across, above) {
    if (approx) {
      const per = across || 5;
      const row = Math.floor(i / per);
      const inRow = Math.min(per, n - row * per);
      const x = ((i % per) - (inRow - 1) / 2) * 11;
      return [x, above ? -15 - (Math.ceil(n / per) - 1 - row) * 11 : 15 + row * 11];
    }
    if (i === 0) return [0, 0];
    const angle = i * 2.399963;
    const radius = 9 * Math.sqrt(i);
    return [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))];
  }

  /** How many to a row in a block of n hollow dots: five, or a square for a large block. */
  function wideRow(n) {
    return Math.max(5, Math.ceil(Math.sqrt(n)));
  }

  /** The offset as a style, kept the same on screen at every zoom by --px (see applyView). */
  function shiftBy(node, off) {
    node.style.transform = off[0] || off[1] ? 'translate(calc(var(--px) * ' + off[0] + '), calc(var(--px) * ' + off[1] + '))' : '';
  }

  /** True while an entry's hollow dot gives way: a place inside its province is chosen. */
  function wideHidden(entry) {
    return Boolean(entry.wide && state.region && state.region !== entry.record.region && provinceIdOf(state.region) === entry.record.region);
  }

  /** The group a dot is drawn in: its category's, at the chosen year (see agiAlone). */
  function groupOf(entry) {
    if (agiAlone(entry.record)) return LAYER.agi.group;
    return dualAt(entry.record) ? dual.group : entry.layer.group;
  }

  function drawPoints(list) {
    for (const entry of points.values()) entry.node.remove();
    points.clear();
    wideBlocks.clear();
    pointsFor = new Set(list.map((province) => province.id));
    refreshFaint();
    const stacks = new Map(); // position, or "wide" and the province -> the records there
    for (const province of list) for (const layer of LAYERS) {
      // An entry with several places has a dot for each.
      for (const entry of recordsOf(province.id, layer.key)) {
        for (const record of entry.parts || [entry]) {
          if (!record.coord && !province.anchor) continue;
          const key = record.coord ? record.coord[0] + ',' + record.coord[1] : 'wide ' + province.id;
          if (!stacks.has(key)) stacks.set(key, []);
          stacks.get(key).push({ record: record, layer: layer, owner: entry });
        }
      }
    }
    for (const stack of stacks.values()) {
      const wide = !stack[0].record.coord;
      const xy = wide ? provinceById.get(stack[0].record.region).anchor : projector.project(stack[0].record.coord[0], stack[0].record.coord[1]);
      // A near-zero-length line with round ends draws a dot whose size does not change with
      // zoom, because strokes are set not to scale. The line is short enough to stay a round
      // dot at the closest zoom.
      const d = 'M' + xy[0].toFixed(2) + ' ' + xy[1].toFixed(2) + 'h0.001';
      const approx = wide || stack.every((item) => item.record.approx);
      const across = wide ? wideRow(stack.length) : 5;
      stack.forEach(function (item, i) {
        // A dot that shares its position has a smaller area that answers to the pointer, so
        // that each dot in the group can be picked out.
        const node = svgEl('g', { class: 'pt' + (wide ? ' is-wide' : '') + (stack.length > 1 ? ' is-stacked' : ''), 'data-id': item.record.id });
        node.append(svgEl('path', { class: 'pt-hit', d: d }), svgEl('path', { class: 'pt-ring', d: d }), svgEl('path', { class: 'pt-dot', d: d }));
        if (wide) node.append(svgEl('path', { class: 'pt-hole', d: d }));
        const off = offsetOf(i, stack.length, approx, across, wide);
        shiftBy(node, off);
        points.set(item.record.id, { node: node, x: xy[0], y: xy[1], off: off, record: item.record, layer: item.layer, wide: wide, owner: item.owner });
        groupOf(points.get(item.record.id)).append(node);
      });
      if (wide) {
        const entries = stack.map((item) => points.get(item.record.id));
        const shown = () => entries.some((entry) => dotVisible(entry) && entry.node.style.display !== 'none');
        wideBlocks.set(stack[0].record.region, { n: stack.length, across: across, spread: 1, shown: shown, nodes: entries.map((entry) => ({ node: entry.node, off: entry.off })) });
      }
    }
    syncLegend(); // its counts of the dots on the map
  }

  // ---------- faint dots ----------
  //
  // A province that is not open shows where its entries lie as small quiet dots that cannot be
  // picked, so the whole map is a picture of where things are. They come from one small file of
  // positions, fetched after the map is first drawn. All of a province's dots in one category
  // are a single path, so the map carries a hundred or so elements for them, not thousands.
  // The open province shows its real dots in their place. The file holds no years, so with the
  // time axis on they are drawn from the records instead, and on the overview of kinds from the
  // families' files while the map follows families (redrawFaint).

  const faintOf = new Map(); // province id -> the paths of its faint dots
  const faintWide = new Map(); // province id -> { node, off } of its faint dots above its name, which move with it
  // Each dot is a line too short to see, drawn with round ends. A mobile browser draws nothing
  // for a line whose length on screen falls below a tiny limit, so where the whole map is shown
  // very small (a narrow phone, zoomed out) the lines are ten times as long: still far under a
  // pixel there. Everywhere else they keep their usual length.
  const FAINT_SMALL = 0.6; // the scale (screen px per map unit) below which the longer lines are used
  const faintLines = []; // { path, usual, small }: each path's two forms
  let faintSmall = false;

  function drawFaint(file, grey) {
    // The file keeps the products that are also Agri-GIs apart, under "dual".
    const kinds = LAYERS.flatMap((layer) => [{ key: layer.key, faint: layer.faint }].concat(layer.key === 'products' ? [{ key: 'dual', faint: dual.faint }] : []));
    // `grey`, in the same form, is drawn in grey under them.
    const tiers = [{ file: file, kinds: kinds }];
    if (grey) tiers.unshift({ file: grey, kinds: kinds.map((layer) => ({ key: layer.key, faint: greyGroups.get(layer.key), grey: true })) });
    const knock = new Map(); // province id -> [usual, small], the dots in colour where grey ones lie
    for (const tier of tiers) {
      for (const layer of tier.kinds) {
        for (const province of provinces) {
          const flat = (tier.file[province.id] || {})[layer.key];
          if (!flat || !flat.length) continue;
          let usual = '';
          let small = '';
          for (let i = 0; i + 1 < flat.length; i += 2) {
            const xy = projector.project(flat[i], flat[i + 1]);
            const at = 'M' + xy[0].toFixed(1) + ' ' + xy[1].toFixed(1);
            usual += at + 'h0.001';
            small += at + 'h0.01';
          }
          addFaint(province, layer, usual, small);
          if (!grey || layer.grey) continue;
          const both = knock.get(province.id) || ['', ''];
          knock.set(province.id, [both[0] + usual, both[1] + small]);
        }
      }
    }
    for (const province of provinces) if (knock.has(province.id)) addFaint(province, { faint: knockGroup }, knock.get(province.id)[0], knock.get(province.id)[1]);
    // The entries placed at a province alone: one dot for each category (grey ones first), where
    // the first of their hollow dots goes once the province is open.
    for (const province of provinces) {
      if (!province.anchor) continue;
      const here = tiers.flatMap((tier) => tier.kinds.filter((layer) => ((tier.file[province.id] || {}).wide || {})[layer.key]));
      if (!here.length) continue;
      const at = 'M' + province.anchor[0].toFixed(1) + ' ' + province.anchor[1].toFixed(1);
      faintWide.set(province.id, here.map(function (layer, i) {
        const off = offsetOf(i, here.length, true, 5, true);
        const node = addFaint(province, layer, at + 'h0.001', at + 'h0.01');
        shiftBy(node, off);
        return { node: node, off: off };
      }));
    }
    refreshFaint();
  }

  function addFaint(province, layer, usual, small) {
    const path = svgEl('path', { d: faintSmall ? small : usual });
    faintLines.push({ path: path, usual: usual, small: small });
    layer.faint.append(path);
    if (!faintOf.has(province.id)) faintOf.set(province.id, []);
    faintOf.get(province.id).push(path);
    return path;
  }

  /** Hide the faint dots of the provinces whose real dots are on the map. */
  function refreshFaint() {
    for (const [id, paths] of faintOf) {
      for (const path of paths) path.style.display = pointsFor.has(id) ? 'none' : '';
    }
  }

  /** Take every faint dot away, to draw them again from other entries. */
  function clearFaint() {
    for (const paths of faintOf.values()) for (const path of paths) path.remove();
    faintOf.clear();
    faintWide.clear();
    faintLines.length = 0;
  }

  /**
   * Faint dots in the form of js/data/dots.js, from entries at hand. `each(visit)` calls
   * visit(entry, category, province id) for every entry; each place of an entry is a dot, shown
   * from its own year when the time axis is on.
   */
  function faintFrom(each) {
    const file = {};
    each(function (entry, key, region) {
      const own = file[region] || (file[region] = {});
      const at = agiAlone(entry) ? 'agi' : dualAt(entry) ? 'dual' : key;
      for (const place of entry.parts || [entry]) {
        if (!timeline.accepts(place)) continue;
        if (place.coord) (own[at] || (own[at] = [])).push(place.coord[0], place.coord[1]);
        else {
          const wide = own.wide || (own.wide = {});
          wide[at] = (wide[at] || 0) + 1;
        }
      }
    });
    return file;
  }

  /**
   * Draw the faint dots again for what the map shows now: the entries of the families it singles
   * out (see below) in colour, and every other entry in grey; with the time axis on, every entry
   * there at the chosen year, from the records, which are all loaded then; otherwise the file of
   * positions, which holds no years.
   */
  function redrawFaint() {
    let file = null;
    let grey = null;
    if (familyRows) {
      file = faintFrom(function (visit) {
        for (const row of familyRows) visit(row, row.layer || 'products', row.region);
      });
      if (!timeline.enabled) grey = withoutFamilies(window.FOODMAP_DOTS);
      else if (everyLoaded) {
        const mine = new Set(familyRows.map((row) => row.id));
        grey = faintFrom(function (visit) {
          for (const [region, own] of store) for (const layer of LAYERS) for (const record of own[layer.key]) if (!mine.has(record.id)) visit(record, layer.key, region);
        });
      }
    } else if (timeline.enabled) {
      file = everyLoaded
        ? faintFrom(function (visit) {
            for (const [region, own] of store) for (const layer of LAYERS) for (const record of own[layer.key]) visit(record, layer.key, region);
          })
        : null;
    } else file = window.FOODMAP_DOTS || null;
    clearFaint();
    if (file) drawFaint(file, grey);
    layoutLabels();
  }

  /**
   * The file of positions without the entries of the families singled out: each of their places
   * takes away one dot of its province and category at its position, which the file rounds to two
   * decimals (to the nearest hundredth either way, as the two roundings can differ by one); a place
   * at its province alone takes one from the count of those.
   */
  function withoutFamilies(file) {
    if (!file) return null;
    const hundredths = (v) => Math.round(v * 100);
    const keyOf = (region, key, x, y) => region + ' ' + key + ' ' + x + ' ' + y;
    // How many dots the file has at each province, category and position.
    const left = new Map();
    for (const region of Object.keys(file)) {
      for (const key of Object.keys(file[region])) {
        if (key === 'wide') continue;
        const flat = file[region][key];
        for (let i = 0; i + 1 < flat.length; i += 2) {
          const at = keyOf(region, key, hundredths(flat[i]), hundredths(flat[i + 1]));
          left.set(at, (left.get(at) || 0) + 1);
        }
      }
    }
    const taken = new Map(); // a position as above, or province and category for those placed there alone -> how many
    const take = (at) => taken.set(at, (taken.get(at) || 0) + 1);
    for (const row of familyRows) {
      const key = row.dual ? 'dual' : row.layer || 'products';
      for (const place of row.parts || [row]) {
        if (!place.coord) {
          take(row.region + ' ' + key);
          continue;
        }
        const x = hundredths(place.coord[0]);
        const y = hundredths(place.coord[1]);
        search: for (const dx of [0, -1, 1]) {
          for (const dy of [0, -1, 1]) {
            const at = keyOf(row.region, key, x + dx, y + dy);
            if (!left.get(at)) continue;
            left.set(at, left.get(at) - 1);
            take(at);
            break search;
          }
        }
      }
    }
    const out = {};
    for (const region of Object.keys(file)) {
      const own = file[region];
      const mine = (out[region] = {});
      for (const key of Object.keys(own)) {
        if (key === 'wide') {
          mine.wide = {};
          for (const one of Object.keys(own.wide)) mine.wide[one] = Math.max(0, own.wide[one] - (taken.get(region + ' ' + one) || 0));
          continue;
        }
        const kept = [];
        for (let i = 0; i + 1 < own[key].length; i += 2) {
          const at = keyOf(region, key, hundredths(own[key][i]), hundredths(own[key][i + 1]));
          const n = taken.get(at);
          if (n) taken.set(at, n - 1);
          else kept.push(own[key][i], own[key][i + 1]);
        }
        mine[key] = kept;
      }
    }
    return out;
  }

  // ---------- families on the overviews of kinds and ways, and on their pages ----------
  //
  // The map singles out families, of kinds or of ways of farming (SORTS), in three tiers. On an
  // overview (overview=kind, overview=farming) they are the families open in the panel; on a kind's
  // or a way's page, its family, whose own entries are ringed above the rest (see "rings"). The
  // families' entries are faint dots in colour, and dots in the provinces opened; every other entry
  // (on the overview of kinds the farm systems among them, as they have no kind) is a faint grey
  // dot, in open provinces too, where it is drawn among the dots (as `.is-other`), since a browser
  // was seen to leave faint dots over an opened province undrawn. All follow the category switches
  // (and the chosen year, with the time axis on). The legend counts the families' entries by
  // category and the others in one line. On an overview each province not open shows the number of
  // the families' entries; a member's page, like every collection's, shows none. With the filter
  // off, the map is as on any other collection's page. The entries come from the families' files,
  // fetched as they are needed.

  // What is chosen on each overview (SORTS), none at first: the families (sectors) open in the
  // panel, and single members (kinds, ways) the map singles out besides them, set only by the
  // address (filter=kind:fruit,1544, see readFilter): no button, fold or text shows those, and
  // nothing public names them. A member whose family is chosen is left out, as the family holds it;
  // "All" clears both.
  const chosen = { kind: { families: new Set(), members: new Set() }, farming: { families: new Set(), members: new Set() } };
  // The overviews ('kind', 'farming') whose filter is off: nothing chosen, not even "All", so the
  // map shows every entry in its own colour, as on other pages. Off is never the first state.
  const filterOff = new Set();
  let familyRows = null; // while the map follows families: their entries, each once
  let following = null; // and what it follows: { field, every, members }
  let shownKey = ''; // the key of familiesWanted() they were drawn for

  /** The members of a family (a sector's ways), those with entries, in the overview's order. */
  function sortMembers(sort, family) {
    return Object.keys(COLLECTIONS[sort].members).filter((member) => SORTS[sort].familyOf[member] === family);
  }

  /**
   * What the map should single out now, as a key: '' for nothing, else the sort and its members
   * (kind:peach,pear) or * for every one. A member's page singles out its family; an overview, the
   * families and members chosen there, every family under "All".
   */
  function familiesWanted() {
    const collection = state.collection && COLLECTIONS[state.collection];
    for (const sort of Object.keys(SORTS)) {
      if (collection && collection[sort]) return sort + ':' + sortMembers(sort, SORTS[sort].familyOf[collection[sort]]).sort().join(',');
    }
    const sort = state.collection;
    if (!SORTS[sort] || filterOff.has(sort)) return '';
    const open = chosen[sort];
    if (!open.families.size && !open.members.size) return sort + ':*'; // "All": every family
    const members = new Set(open.members);
    for (const family of open.families) for (const member of sortMembers(sort, family)) members.add(member);
    return sort + ':' + Array.from(members).sort().join(',');
  }

  /** Make the map follow the families and members wanted, once their files are in. */
  function syncFamilies() {
    const wanted = familiesWanted();
    if (wanted === shownKey && Boolean(wanted) === Boolean(familyRows)) return;
    if (!wanted) {
      showFamilies('', null, null);
      return;
    }
    const sort = wanted.slice(0, wanted.indexOf(':'));
    const { field, familyOf, file } = SORTS[sort];
    const every = wanted.slice(sort.length + 1) === '*';
    const members = new Set(every ? Object.keys(COLLECTIONS[sort].members) : wanted.slice(sort.length + 1).split(','));
    Promise.all(Array.from(new Set(Array.from(members, file))).map(loadKindFamily)).then(
      function (lists) {
        if (familiesWanted() !== wanted) return; // changed meanwhile, and that change follows
        const rows = new Map();
        for (const list of lists) for (const row of list) if (row[field].some((member) => members.has(member))) rows.set(row.id, row);
        showFamilies(wanted, { field: field, every: every, familyOf: familyOf, members: members }, Array.from(rows.values()));
      },
      (error) => console.warn(error.message)
    );
  }

  function showFamilies(key, what, rows) {
    shownKey = key;
    following = what;
    familyRows = rows;
    redrawFaint();
    refreshPoints();
    refreshCounts();
    layoutLabels();
    renderLegend();
  }

  /** Whether an entry is in a family or member the map follows; every entry while it follows none. */
  function inShownFamilies(record) {
    if (!familyRows) return true;
    return (record[following.field] || []).some((member) => (following.every ? following.familyOf[member] : following.members.has(member)));
  }

  /**
   * The overview's filter from an address (filter=kind:fruit,nut), into `chosen`. A value with a
   * prefix starts a group, and the values after it belong to it, so another group can follow
   * (filter=kind:fruit,farming:fishery). Values before any prefix, groups other than the
   * overview's own and values not known are left out. The group takes families by their codes
   * (sectors on the overview of ways: farming:cropping,fishery) and single members by their
   * numbers, as a member's page does (kind:fruit,1544; farming:fishery,001; also 01544 or a former
   * number); a member whose family is in it too is left out. No filter is "All", every family; the
   * value off (filter=kind:off) is nothing chosen, and counts only alone in its group.
   */
  function readFilter(at) {
    for (const open of Object.values(chosen)) {
      open.families.clear();
      open.members.clear();
    }
    filterOff.clear();
    const own = state.collection;
    if (!SORTS[own] || !COLLECTIONS[own]) return;
    const open = chosen[own];
    let group = null;
    for (const token of (at.get('filter') || '').split(',')) {
      const colon = token.indexOf(':');
      if (colon !== -1) group = token.slice(0, colon).trim().toLowerCase();
      const value = (colon === -1 ? token : token.slice(colon + 1)).trim().toLowerCase();
      if (group !== own || !value) continue;
      if (value === 'off') filterOff.add(own);
      else if (/^\d{1,6}$/.test(value)) {
        const member = SORTS[own].numbers[String(Number(value))];
        if (member && SORTS[own].pages.has(member)) open.members.add(member);
      } else if (Object.prototype.hasOwnProperty.call(COLLECTIONS[own].families, value)) {
        open.families.add(value);
      }
    }
    for (const member of open.members) if (open.families.has(SORTS[own].familyOf[member])) open.members.delete(member);
    if (open.families.size || open.members.size) filterOff.clear();
  }

  /**
   * The overview's filter as its address writes it, '' for "All" or on another page, off when
   * nothing is chosen: the families in the overview's order, then the single members' numbers as
   * their pages' addresses write them (four digits for kinds, three for ways), smallest first, so
   * that a view has one address.
   */
  function filterValue() {
    const sort = state.collection;
    if (!SORTS[sort]) return '';
    if (filterOff.has(sort)) return sort + ':off';
    const open = chosen[sort];
    if (!open.families.size && !open.members.size) return '';
    const families = Object.keys(COLLECTIONS[sort].families).filter((family) => open.families.has(family));
    const numbers = Array.from(open.members).map((member) => pageValue(SORTS[sort].pages.get(member)).slice(sort.length + 1)).sort();
    return sort + ':' + families.concat(numbers).join(',');
  }

  // With the time axis on, what each sort (SORTS) holds at the chosen year, from the records (every
  // province is loaded then): { count, members: Map(member -> n), families: Map(family -> n) }, each
  // entry once in a member and once in a family, even one with two of its members. Null with the
  // axis off, where the summary's figures hold, and until every province is in.
  const sortTallies = new Map();
  function sortAtYear(sort) {
    if (!timeline.enabled || !everyLoaded) return null;
    if (sortTallies.has(sort)) return sortTallies.get(sort);
    const { field, layers, familyOf } = SORTS[sort];
    const members = new Map();
    const families = new Map();
    let count = 0;
    for (const own of store.values()) {
      for (const key of layers) {
        for (const record of own[key]) {
          const known = (record[field] || []).filter((member) => familyOf[member]);
          if (!known.length || !timeline.accepts(record)) continue;
          count += 1;
          for (const member of known) members.set(member, (members.get(member) || 0) + 1);
          for (const family of new Set(known.map((member) => familyOf[member]))) families.set(family, (families.get(family) || 0) + 1);
        }
      }
    }
    sortTallies.set(sort, { count: count, members: members, families: families });
    return sortTallies.get(sort);
  }

  /** Whether an entry of a family's file is switched on, as its dot would be. */
  function rowVisible(row) {
    return switchedOn(row, row.layer || 'products');
  }

  /** How many of the families' entries each province has, by the switches and the year. */
  function familyCounts() {
    const counts = new Map();
    for (const row of familyRows) {
      if (timeline.accepts(row) && rowVisible(row)) counts.set(row.region, (counts.get(row.region) || 0) + 1);
    }
    return counts;
  }

  /** How many of the families' entries are in a category, at the year; one also an Agri-GI is in both. */
  function familyPlaced(layer) {
    return familyRows.filter(function (row) {
      if (!timeline.accepts(row)) return false;
      if (layer.key === 'products') return !row.layer && !agiAlone(row);
      if (layer.key === 'agi') return row.layer === 'agi' || agiAlone(row) || dualAt(row);
      return row.layer === layer.key;
    }).length;
  }

  // ---------- rings ----------
  //
  // While a collection's page is open, its entries are drawn as dots of their category with a ring around
  // them, over the faint dots and under the names, so the collection can be seen whole. They answer to
  // the pointer as dots do: their box on hover, their entry's page on a click. In a province whose
  // dots are on the map, an entry's own dot (or hollow dot) takes the ring, so each entry shows
  // once, in its place among the other dots. Elsewhere rings are drawn of their own; the place's
  // name is not shown there, and a row under it, a fixed distance on screen, could reach outside
  // the place at a far zoom, so they gather round the point itself.

  const rings = new Map(); // member id -> { node, x, y, member, wide }
  const ringBlocks = new Map(); // province id -> a block of hollow rings, as in wideBlocks
  let ringsFor = null; // the collection whose entries are drawn
  let ringsOpen = ''; // the provinces whose dots were on the map when they were drawn
  const RING_SPREAD = 1.4;

  /**
   * The category of the open collection's entries (heritage, farm heritage for GIAHS, GI products
   * for the China–EU agreement, whose Agri-GIs say so in `layer`).
   */
  function ringLayer() {
    const collection = state.collection && COLLECTIONS[state.collection];
    return LAYER[(collection && collection.layer) || 'heritage'];
  }

  function syncRings() {
    const id = state.collection && COLLECTIONS[state.collection] ? state.collection : null;
    const open = () => Array.from(pointsFor).sort().join(',');
    if (id === ringsFor && open() === ringsOpen) return;
    gRings.textContent = '';
    for (const ring of rings.values()) if (ring.onDot) unringDot(ring.node);
    rings.clear();
    ringBlocks.clear();
    ringsFor = null;
    syncLegend();
    refreshCounts(); // none on a collection's page
    layoutLabels();
    if (!id || COLLECTIONS[id].overview) return; // an overview would ring its whole category
    membersOf(id).then(function (own) {
      if (state.collection !== id || ringsFor === id || !own) return;
      ringsFor = id;
      ringsOpen = open();
      gRings.setAttribute('class', 'layer-' + ringLayer().key);
      refreshPoints();
      drawRings(own.members);
    }, () => null);
  }

  /** Put a collection's ring on a dot of the map, for `member`. */
  function ringDot(dot, member) {
    dot.node.classList.add('member');
    dot.node.setAttribute('data-member', member.id);
    dot.node.insertBefore(svgEl('path', { class: 'member-ring', d: dot.node.querySelector('.pt-ring').getAttribute('d') }), dot.node.querySelector('.pt-ring'));
    rings.set(member.id, { node: dot.node, x: dot.x, y: dot.y, off: dot.off, member: member, wide: dot.wide, onDot: true });
  }

  /** Take it off again. */
  function unringDot(node) {
    node.classList.remove('member');
    node.removeAttribute('data-member');
    const ring = node.querySelector('.member-ring');
    if (ring) ring.remove();
  }

  function drawRings(members) {
    const stacks = new Map(); // position, or "wide" and the province -> the members there
    for (const member of members.flatMap((entry) => (entry.parts ? splitPlaces(entry) : [entry]))) {
      // In a province whose dots are on the map, the entry's own dot takes the ring.
      if (pointsFor.has(member.region) && points.has(member.id)) {
        ringDot(points.get(member.id), member);
        continue;
      }
      const province = provinceById.get(member.region);
      if (!member.coord && !(province && province.anchor)) continue;
      const key = member.coord ? member.coord[0] + ',' + member.coord[1] : 'wide ' + member.region;
      if (!stacks.has(key)) stacks.set(key, []);
      stacks.get(key).push(member);
    }
    for (const stack of stacks.values()) {
      // A member placed at its province alone is hollow above the province's name, as its dot is.
      const wide = !stack[0].coord;
      const xy = wide ? provinceById.get(stack[0].region).anchor : projector.project(stack[0].coord[0], stack[0].coord[1]);
      const d = 'M' + xy[0].toFixed(2) + ' ' + xy[1].toFixed(2) + 'h0.001';
      const approx = wide;
      const across = wide ? wideRow(stack.length) : 5;
      stack.forEach(function (member, i) {
        const node = svgEl('g', { class: 'pt member' + (wide ? ' is-wide' : '') + (stack.length > 1 ? ' is-stacked' : '') + (member.layer ? ' layer-' + member.layer : ''), 'data-member': member.id });
        node.append(svgEl('path', { class: 'pt-hit', d: d }), svgEl('path', { class: 'member-ring', d: d }), svgEl('path', { class: 'pt-ring', d: d }), svgEl('path', { class: 'pt-dot', d: d }));
        if (wide) node.append(svgEl('path', { class: 'pt-hole', d: d }));
        const off = offsetOf(i, stack.length, approx, across, wide).map((v) => Math.round(v * RING_SPREAD));
        shiftBy(node, off);
        gRings.append(node);
        rings.set(member.id, { node: node, x: xy[0], y: xy[1], off: off, member: member, wide: wide });
      });
      if (wide) ringBlocks.set(stack[0].region, { n: stack.length, across: across, spread: RING_SPREAD, shown: () => gRings.style.display !== 'none', nodes: stack.map((member) => ({ node: rings.get(member.id).node, off: rings.get(member.id).off })) });
    }
    showRings();
    syncLegend();
    layoutLabels();
  }

  /** The box over a ring: its entry's name, category, place and year (for a product, the earliest its sources give, as in the lists). */
  function memberSummary(member) {
    const year = member.earlier || member.since;
    return [member.title, layerAt(member, LAYER[member.layer] || ringLayer()).one, regionName(member.region) + (member.where || ''), year ? String(year) : ''].filter(Boolean);
  }

  /** Whether a collection's entry is shown, by its category's switch and, with the time axis on, its year. */
  function ringVisible(member) {
    if (!ringJoined(member)) return false;
    return switchedOn(member, member.layer || ringLayer().key);
  }

  /** Whether an entry of the collection whose rings are drawn is in it at the chosen year. */
  function ringJoined(member) {
    return !ringsFor || inCollectionAt(COLLECTIONS[ringsFor], member);
  }

  /**
   * Show each ring by its own entry's switch, as its dot would be: an Agri-GI by the Agri-GI
   * switch, a product that is also one by either switch.
   */
  function showRings() {
    for (const ring of rings.values()) {
      if (!ring.onDot) {
        ring.node.style.display = ringVisible(ring.member) ? '' : 'none';
        // A product that is an Agri-GI alone at the chosen year, in the Agri-GIs' colour.
        if (!ring.member.layer) ring.node.classList.toggle('layer-agi', agiAlone(ring.member));
        continue;
      }
      // A dot of the map that carries a ring: the ring only once its entry is in the collection.
      const joined = ringJoined(ring.member);
      ring.node.classList.toggle('member', joined);
      const path = ring.node.querySelector('.member-ring');
      if (path) path.style.display = joined ? '' : 'none';
    }
    gRings.style.display = !rings.size || anyRingVisible() ? '' : 'none';
  }

  /** Whether any entry of the open collection is shown. */
  function anyRingVisible() {
    return Array.from(rings.values()).some((ring) => ringVisible(ring.member));
  }

  function layerVisible(layer) {
    return !state.hidden.has(layer.key);
  }

  /** Whether the products that are also Agri-GIs are shown: by either switch. */
  function dualVisible() {
    return layerVisible(LAYER.products) || layerVisible(LAYER.agi);
  }

  /** Whether a dot's category is switched on: { record, layer }, as in `points`. */
  function dotVisible(entry) {
    return switchedOn(entry.record, entry.layer.key);
  }

  /**
   * Whether an entry of category `key` is switched on: a product that is also an Agri-GI by
   * either switch, but by the Agri-GIs' while it is one alone (see agiAlone).
   */
  function switchedOn(record, key) {
    if (agiAlone(record)) return layerVisible(LAYER.agi);
    return dualAt(record) ? dualVisible() : layerVisible(LAYER[key]);
  }

  /** How many records of a category have a dot on the map, in all provinces: all of them. */
  function placedCount(layer) {
    if (familyRows) return familyPlaced(layer);
    // The summary's figure holds while the time axis is off. With it on, every province has
    // been loaded (see the start-up code), so the records themselves can be counted.
    if (!timeline.enabled) return DATA.placed[layer.key];
    return nationalCount(layer.key);
  }

  /** How many entries a province has in the categories switched on, at the chosen year, each once. */
  function shownCount(p) {
    let n = 0;
    for (const layer of LAYERS) if (layerVisible(layer)) n += countOf(p, layer.key);
    if (layerVisible(LAYER.products) && layerVisible(LAYER.agi)) n -= dualOf(p); // counted once
    return n;
  }

  /** How many entries are grey on the map: those switched on, at the year, outside the families. */
  function greyCount() {
    const mine = familyRows.filter((row) => timeline.accepts(row) && rowVisible(row)).length;
    return provinces.reduce((n, p) => n + shownCount(p), 0) - mine;
  }

  /**
   * Set the number under each closed province: its records in the categories switched on. None
   * on a collection's page, where a province's count would not be the collection's, except on
   * the overview of kinds while the map follows families: their entries.
   */
  function refreshCounts() {
    const open = openProvinces();
    const collection = Boolean(state.collection && COLLECTIONS[state.collection]);
    // On the overview of kinds, the entries of the families the map singles out.
    const families = familyRows && SORTS[state.collection] ? familyCounts() : null;
    for (const p of provinces) {
      const n = families ? families.get(p.id) || 0 : shownCount(p);
      const badge = p.badge;
      badge.shown = n > 0 && open.indexOf(p) === -1 && (!collection || Boolean(families));
      badge.node.style.display = badge.shown ? '' : 'none';
      if (!badge.shown) continue;
      const text = String(n);
      badge.width = 0.62 * text.length + 0.9; // in em
      badge.number.textContent = text;
      badge.plate.setAttribute('x', (-badge.width / 2).toFixed(2) + 'em');
      badge.plate.setAttribute('width', badge.width.toFixed(2) + 'em');
    }
  }

  function refreshPoints() {
    for (const layer of LAYERS) {
      layer.group.style.display = layerVisible(layer) ? '' : 'none';
      layer.faint.style.display = layerVisible(layer) ? '' : 'none';
    }
    dual.group.style.display = dualVisible() ? '' : 'none';
    dual.faint.style.display = dualVisible() ? '' : 'none';
    for (const [key, group] of greyGroups) group.style.display = (key === 'dual' ? dualVisible() : layerVisible(LAYER[key])) ? '' : 'none';
    showRings();
    for (const entry of points.values()) {
      entry.node.style.display = timeline.accepts(entry.record) && !wideHidden(entry) ? '' : 'none';
      // A product that was an Agri-GI or a product alone first moves between the groups as the year changes.
      if (entry.record.dual && entry.node.parentNode !== groupOf(entry)) groupOf(entry).append(entry.node);
      // Outside the families the map singles out, a small grey dot that cannot be picked.
      entry.node.classList.toggle('is-other', !inShownFamilies(entry.owner));
      // Every dot of the entry shown, one for each of its places.
      const focus = Boolean(state.focus) && (entry.record.entry || entry.record.id) === state.focus;
      entry.node.classList.toggle('is-focus', focus);
      if (focus) entry.node.parentNode.append(entry.node); // drawn on top
    }
    syncLegend();
  }

  // ---------- camera ----------

  let size = { W: 1, H: 1, left: 0, top: 0 };
  let view = { cx: (full.x0 + full.x1) / 2, cy: (full.y0 + full.y1) / 2, w: full.x1 - full.x0 };
  let frameRequest = 0;
  let frameTimer = 0;
  let labelTimer = 0;
  let flight = 0;
  let flightTimer = 0;

  function measure() {
    const r = svg.getBoundingClientRect();
    size = { W: Math.max(1, r.width), H: Math.max(1, r.height), left: r.left, top: r.top };
  }

  function widthToFit(box, pad) {
    const aspect = size.H / size.W;
    return Math.max((box.x1 - box.x0) * (1 + pad), ((box.y1 - box.y0) * (1 + pad)) / aspect);
  }

  function setView(cx, cy, w) {
    const maxW = widthToFit(full, CONFIG.margin);
    const minW = (full.x1 - full.x0) / CONFIG.maxZoom;
    view = {
      cx: clamp(cx, full.x0, full.x1),
      cy: clamp(cy, full.y0, full.y1),
      w: clamp(w, minW, maxW),
    };
    // Browsers pause animation frames while a page is in the background, so apply at once there.
    if (document.hidden) {
      applyView();
    } else if (!frameRequest) {
      frameRequest = requestAnimationFrame(applyView);
      // A page embedded in a hidden pane can have its frames paused without being told it is
      // hidden. The timer makes sure the view is still applied.
      frameTimer = setTimeout(applyView, 150);
    }
  }

  function applyView() {
    cancelAnimationFrame(frameRequest);
    clearTimeout(frameTimer);
    frameRequest = 0;
    const h = view.w * (size.H / size.W);
    svg.setAttribute('viewBox', [view.cx - view.w / 2, view.cy - h / 2, view.w, h].map((v) => v.toFixed(3)).join(' '));
    // Keep label text the same size on screen at every zoom.
    const scale = size.W / view.w;
    gLabels.setAttribute('font-size', (12 / scale).toFixed(4));
    svg.style.setProperty('--px', (1 / scale).toFixed(5) + 'px');
    svg.classList.toggle('is-far', scale < 1.6);
    if (scale < FAINT_SMALL !== faintSmall) {
      faintSmall = scale < FAINT_SMALL;
      for (const line of faintLines) line.path.setAttribute('d', faintSmall ? line.small : line.usual);
    }
    clearTimeout(labelTimer);
    labelTimer = setTimeout(layoutLabels, 90);
  }

  // Where a province's name may move to keep clear of a collection's rings, in screen pixels:
  // north first, then round clockwise in sixteen directions, nearest distances first.
  const LABEL_SHIFTS = [];
  for (const d of [6, 12, 18, 24, 32, 40]) {
    for (let k = 0; k < 16; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 8;
      LABEL_SHIFTS.push([Math.round(d * Math.cos(a)), Math.round(d * Math.sin(a))]);
    }
  }

  /**
   * Show the names that have room. The parts of an open unit come first, and a part is named
   * only once it is large enough on screen to hold its name. Provinces follow. Within each
   * group, larger places are named before smaller ones.
   */
  function layoutLabels() {
    const scale = size.W / view.w;
    const placed = [];
    const clear = (box) => !placed.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y);
    const moved = (box, at) => ({ x: box.x + at[0], y: box.y + at[1], w: box.w, h: box.h });
    const nameBox = function (p) {
      const w = p.short.length * 13 + 4;
      return { x: p.anchor[0] * scale - w / 2, y: p.anchor[1] * scale - 8, w: w, h: 16 };
    };
    const countBox = function (p) {
      const w = p.badge.width * 11 + 4;
      return { x: p.anchor[0] * scale - w / 2, y: p.anchor[1] * scale + 8, w: w, h: 17 };
    };
    // A moved name or block must not be read as another province's: its middle stays over
    // its own province or off every province (over the sea, say), never over a neighbour.
    const probe = svg.createSVGPoint();
    const ownGround = function (p, box) {
      probe.x = (box.x + box.w / 2) / scale;
      probe.y = (box.y + box.h / 2) / scale;
      if (p.path.isPointInFill(probe)) return true;
      return !provinces.some(function (q) {
        if (q === p || !q.path) return false;
        if (!q.bb) q.bb = q.path.getBBox();
        const b = q.bb;
        return probe.x >= b.x && probe.x <= b.x + b.width && probe.y >= b.y && probe.y <= b.y + b.height && q.path.isPointInFill(probe);
      });
    };
    const fitsAt = (p, box, at) => clear(moved(box, at)) && ownGround(p, moved(box, at));
    const fitsAll = (p, boxes, at) => boxes.every((box) => fitsAt(p, box, at));
    // A collection's rings are drawn under the names, so names and blocks keep clear of them,
    // moving off them where they would cover one (LABEL_SHIFTS). Counts are not shown there.
    const ringBoxes = [];
    if (rings.size && gRings.style.display !== 'none') {
      const r = 8; // half a ring's width on screen
      for (const ring of rings.values()) {
        if (!ring.wide && ring.node.style.display !== 'none') ringBoxes.push({ x: ring.x * scale + ring.off[0] - r, y: ring.y * scale + ring.off[1] - r, w: 2 * r, h: 2 * r });
      }
      placed.push(...ringBoxes);
    }
    const hitsRing = (box) => ringBoxes.some((b) => box.x < b.x + b.w && box.x + box.w > b.x && box.y < b.y + b.h && box.y + box.h > b.y);
    // A province's hollow dots line up above its name, so the name stays while they show, and the
    // block and the name are placed first, kept clear of every other name and count. Where they
    // would cover a ring, block and name move off it as one; where no place is free, they stay
    // where they stand, since the block holds entries.
    for (const list of faintWide.values()) for (const item of list) shiftBy(item.node, item.off);
    const heads = new Map(); // province id -> { p, boxes, nodes }
    for (const blocks of [wideBlocks, ringBlocks]) {
      for (const [id, block] of blocks) {
        const p = provinceById.get(id);
        if (!p || !p.anchor || !block.shown()) continue;
        if (!heads.has(id)) heads.set(id, { p: p, boxes: [], nodes: (faintWide.get(id) || []).slice() });
        const head = heads.get(id);
        const step = 11 * block.spread;
        const across = Math.min(block.n, block.across);
        const rows = Math.ceil(block.n / block.across);
        head.boxes.push({ x: p.anchor[0] * scale - (across * step) / 2, y: p.anchor[1] * scale - 15 * block.spread - (rows - 1) * step - step / 2, w: across * step, h: rows * step });
        head.nodes.push(...block.nodes);
      }
    }
    const ZERO = [0, 0];
    const headed = new Map(); // province id -> where its name went: { at, box }
    for (const [id, head] of heads) {
      const p = head.p;
      const group = head.boxes.concat([nameBox(p)]);
      const at = (group.some(hitsRing) && LABEL_SHIFTS.find((s) => fitsAll(p, group, s))) || ZERO;
      for (const box of group) placed.push(moved(box, at));
      for (const item of head.nodes) shiftBy(item.node, [item.off[0] + at[0], item.off[1] + at[1]]);
      headed.set(id, { at: at, box: moved(nameBox(p), at) });
    }
    const show = function (unit, charWidth, mustFit) {
      if (!unit.label) return false;
      const w = unit.short.length * charWidth + 4;
      let ok = true;
      if (mustFit && unit.frame) {
        ok = (unit.frame.x1 - unit.frame.x0) * scale >= w * 0.8 && (unit.frame.y1 - unit.frame.y0) * scale >= 15;
      }
      const box = { x: unit.anchor[0] * scale - w / 2, y: unit.anchor[1] * scale - 8, w: w, h: 16 };
      if (ok) ok = clear(box);
      unit.label.style.display = ok ? '' : 'none';
      if (ok) placed.push(box);
      return ok;
    };
    // An open unit shows either the names of its parts or its own name, never both. Its own
    // name stays until at least a third of its parts have room for theirs.
    const named = new Set();
    for (const id of Array.from(drawn.keys()).reverse()) {
      const kids = units.get(id).bySize.filter((kid) => kid.label);
      const before = placed.length;
      let shown = 0;
      for (const kid of kids) {
        if (named.has(kid.id)) kid.label.style.display = 'none';
        else if (show(kid, 12, true)) shown += 1;
      }
      if (shown && shown * 3 >= kids.length) {
        named.add(id);
      } else {
        for (const kid of kids) kid.label.style.display = 'none';
        placed.length = before;
      }
    }
    // A province's name that would cover a ring moves off it, in the first direction and at the
    // shortest distance that leaves everything uncovered and keeps it off other provinces; only
    // where none does is it left out. Names that fit where they stand are placed first, so a
    // name moved off a ring never takes another's place.
    const shown = [];
    const blocked = [];
    for (const p of labelOrder) {
      p.shift = [0, 0];
      p.box = null;
      if (!p.label) continue;
      p.label.style.transform = '';
      if (headed.has(p.id)) {
        p.shift = headed.get(p.id).at;
        p.box = headed.get(p.id).box;
        p.label.style.display = '';
        shown.push(p);
        continue;
      }
      const base = nameBox(p);
      const fits = !named.has(p.id) && clear(base);
      p.label.style.display = fits ? '' : 'none';
      if (fits) {
        p.box = base;
        placed.push(base);
        shown.push(p);
      } else if (!named.has(p.id) && hitsRing(base)) blocked.push(p);
    }
    for (const p of blocked) {
      const base = nameBox(p);
      const at = LABEL_SHIFTS.find((s) => fitsAt(p, base, s));
      if (!at) continue;
      p.label.style.display = '';
      p.shift = at;
      p.box = moved(base, at);
      placed.push(p.box);
      shown.push(p);
    }
    // A province's count is added under its name only where that leaves every name and every
    // count already placed uncovered.
    for (const p of shown) {
      p.counted = false;
      if (!p.badge.shown) continue;
      const box = moved(countBox(p), p.shift);
      if (clear(box)) {
        p.counted = true;
        placed.push(box);
      }
    }
    for (const p of shown) {
      p.label.classList.toggle('no-room', !p.counted);
      const [dx, dy] = p.shift;
      if (dx || dy) p.label.style.transform = 'translate(' + p.anchor[0].toFixed(2) + 'px, ' + p.anchor[1].toFixed(2) + 'px) translate(calc(var(--px) * ' + dx + '), calc(var(--px) * ' + dy + '))';
    }
  }

  function stopFlight() {
    cancelAnimationFrame(flight);
    clearTimeout(flightTimer);
  }

  // The last box framed on purpose (by choosing, R, H, Shift and a digit), with the place it was
  // framed for, so that framing again for a new shape of the map (reframe) keeps it; and whether
  // the view has been moved by hand since (a drag, a pinch, the wheel, the zoom keys, the arrows).
  let lastFrame = null;
  let movedByHand = false;

  function fitBox(box, pad, animate) {
    lastFrame = { box: Object.assign({}, box), pad: pad, region: state.region };
    movedByHand = false;
    const target = { cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2, w: widthToFit(box, pad) };
    // With the phone's sheet raised over the map, fit the box into the part left in view above
    // it; with the wide screen's card over the map's right, into the part left of it.
    const cover = SHEET ? sheetCover() : 0;
    if (cover > 0 && cover < size.H * 0.8) {
      const seen = (size.H - cover) / size.W;
      target.w = Math.max((box.x1 - box.x0) * (1 + pad), ((box.y1 - box.y0) * (1 + pad)) / seen);
      target.cy += (cover / 2) * (target.w / size.W);
    }
    const side = SHEET ? cardCover() : 0;
    if (side > 0 && side < size.W * 0.8) {
      target.w = Math.max(((box.x1 - box.x0) * (1 + pad) * size.W) / (size.W - side), ((box.y1 - box.y0) * (1 + pad) * size.W) / size.H);
      target.cx += (side / 2) * (target.w / size.W);
    }
    stopFlight();
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || document.hidden || still) {
      setView(target.cx, target.cy, target.w);
      return;
    }
    const from = Object.assign({}, view);
    const started = performance.now();
    const step = function (now) {
      const t = clamp((now - started) / 450, 0, 1);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      // Interpolate the width on a log scale so zooming feels even.
      const w = Math.exp(Math.log(from.w) + (Math.log(target.w) - Math.log(from.w)) * e);
      setView(from.cx + (target.cx - from.cx) * e, from.cy + (target.cy - from.cy) * e, w);
      if (t < 1) flight = requestAnimationFrame(step);
      else clearTimeout(flightTimer);
    };
    flight = requestAnimationFrame(step);
    // If frames are paused the flight never runs, so land on the target once it should be over.
    flightTimer = setTimeout(function () {
      cancelAnimationFrame(flight);
      setView(target.cx, target.cy, target.w);
    }, 900);
  }

  function zoomAt(clientX, clientY, factor) {
    stopFlight();
    movedByHand = true;
    const scale = size.W / view.w;
    const h = view.w * (size.H / size.W);
    const ux = view.cx - view.w / 2 + (clientX - size.left) / scale;
    const uy = view.cy - h / 2 + (clientY - size.top) / scale;
    const maxW = widthToFit(full, CONFIG.margin);
    const minW = (full.x1 - full.x0) / CONFIG.maxZoom;
    const w = clamp(view.w * factor, minW, maxW);
    const k = w / view.w;
    setView(ux + (view.cx - ux) * k, uy + (view.cy - uy) * k, w);
  }

  // ---------- pointer input ----------

  const pointers = new Map();
  let drag = null;

  svg.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopFlight();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, target: e.target };
    } else if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      drag = {
        pinch: true,
        moved: true,
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        w: view.w,
      };
    }
  });

  window.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId) || !drag) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (drag.pinch) {
      if (pointers.size < 2) return;
      const pts = Array.from(pointers.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const wanted = drag.w * (drag.dist / dist);
      zoomAt((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2, wanted / view.w);
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    svg.classList.add('is-dragging');
    hideTooltip();
    const scale = size.W / view.w;
    movedByHand = true;
    setView(drag.cx - dx / scale, drag.cy - dy / scale, view.w);
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    const finished = drag;
    if (pointers.size === 0) {
      drag = null;
      svg.classList.remove('is-dragging');
    }
    if (finished && !finished.moved && !finished.pinch && e.type === 'pointerup') activate(finished.target, clickMode(e));
  }
  window.addEventListener('pointerup', endPointer);
  window.addEventListener('pointercancel', endPointer);

  svg.addEventListener(
    'wheel',
    function (e) {
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(delta * (e.ctrlKey ? 0.01 : 0.0018)));
    },
    { passive: false }
  );

  // ---------- soft, view and background clicks ----------
  //
  // Four clicks on the map, and the same four presses of Enter on a place reached with Tab. A
  // click does three things: it moves the view to the place, opens it into its parts, and chooses
  // it. Each modifier keeps some of them: Shift keeps the view's move, Cmd or Ctrl the opening.
  //                         moves the view   opens its parts   chooses
  //   click (hard)                yes              yes             yes
  //   Shift + Cmd/Ctrl: soft      yes              yes             -     one; the next replaces it
  //   Shift: view click           yes              -               -
  //   Cmd/Ctrl: background        -                yes             -     many, adding up
  // On a dot, the view's move centres it and there is nothing to open: a soft or view click
  // centres it, a background click does nothing, a click opens its entry. A background or soft
  // click on an open place lands on one of its parts and opens that. Any change of the choice,
  // and Esc at the whole map, closes what soft and background clicks opened, as a step that Z
  // undoes (see "undoing openings"). A view click leaves them.

  // Where Ctrl with a click is the right-click (some systems), the browser opens its menu for it
  // instead; such a press is then not a background click (menuOpened, kept from the press on).
  let menuOpened = false;
  svg.addEventListener('pointerdown', () => (menuOpened = false), true);
  svg.addEventListener('contextmenu', () => (menuOpened = true));

  /** Which click a press with these keys held is: 'soft', 'view', 'background', 'none' or null
   *  (hard). */
  function clickMode(e) {
    const command = e.metaKey || e.ctrlKey;
    if (command && e.ctrlKey && menuOpened) return 'none';
    if (e.shiftKey) return command ? 'soft' : 'view';
    return command ? 'background' : null;
  }

  // ---------- undoing openings ----------
  //
  // Each soft click, background click, A, B and Q is a step in peeks.history, with the view from
  // just before it (hidden keys, like A and B):
  //   Z        undoes the last step; the view stays
  //   Shift+Z  undoes it and puts the view back as it was before it
  //   Q        closes every place opened without choosing, keeping the choice and the view; a
  //            step itself, so Z brings them back
  //   Y        redoes the last step undone; Shift+Y also moves the view as the step did (only a
  //            soft click moved it: its place is framed again). A new step clears what Y could
  //            redo
  // Undoing a soft click brings back the soft place it replaced. A and B are one step each, and
  // only when they open something new. Any change of the choice (a click, the trail, search,
  // the digit keys, Esc, back and forward, the close button) closes them as a step too, like Q;
  // Z then brings the places back, not the old choice. Only a fresh load starts a new history.

  function newStep(kind) {
    return { kind: kind, ids: [], view: { cx: view.cx, cy: view.cy, w: view.w } };
  }

  function pushStep(step) {
    peeks.history.push(step);
    peeks.future = []; // a new step: nothing left to redo
  }

  function redoStep(withView) {
    const step = peeks.future.pop();
    if (!step) return;
    step.undone = false;
    if (step.kind === 'soft') peeks.soft = step.after;
    else if (step.kind === 'add') for (const id of step.ids) peeks.background.add(id);
    else if (step.kind === 'erase') {
      peeks.soft = null;
      for (const id of step.ids) peeks.background.delete(id);
    }
    peeks.history.push(step);
    refreshMap();
    if (withView && step.kind === 'soft') {
      const unit = units.get(step.after);
      if (unit && unit.frame) fitBox(unit.frame, 0.35, true);
    }
  }

  function undoStep(withView) {
    let step = peeks.history.pop();
    while (step && step.kind === 'add' && !step.ids.length) step = peeks.history.pop(); // opened nothing
    if (!step) return;
    step.undone = true; // files still arriving for it (B) add nothing
    peeks.future.push(step); // for Y
    if (step.kind === 'soft') peeks.soft = step.before;
    else if (step.kind === 'add') for (const id of step.ids) peeks.background.delete(id);
    else if (step.kind === 'erase') {
      peeks.soft = step.before;
      for (const id of step.ids) peeks.background.add(id);
    }
    refreshMap();
    if (withView) {
      // The view exactly as it was, not framed again (framing would make room for the card).
      stopFlight();
      setView(step.view.cx, step.view.cy, step.view.w);
      movedByHand = true;
    }
  }

  /** The close button of a place's page (and X there): no place chosen and the view as it is;
   *  like any change of the choice, it closes the places opened without choosing as a step. */
  function closePlace() {
    selectRegion(null, { fly: false });
  }

  /** Close the places opened without choosing, as one step that Z undoes (Q, and any change of
   *  the choice). `quiet` leaves the redrawing to the caller. */
  function erasePeeks(quiet) {
    if (!peeks.soft && !peeks.background.size) return;
    const step = newStep('erase');
    step.before = peeks.soft;
    step.ids = Array.from(peeks.background);
    pushStep(step);
    peeks.soft = null;
    peeks.background.clear();
    if (!quiet) refreshMap();
  }

  /** Add places to the background as part of a step, recording only the ones that are new. */
  function addToBackground(step, ids) {
    if (step.undone) return;
    for (const id of ids) {
      if (peeks.background.has(id)) continue;
      peeks.background.add(id);
      step.ids.push(id);
    }
  }

  function softOpen(shape) {
    const unit = units.get(shape.getAttribute('data-id'));
    if (!unit) return;
    if (unit.id !== peeks.soft) {
      const step = newStep('soft');
      step.before = peeks.soft;
      step.after = unit.id;
      pushStep(step);
      peeks.soft = unit.id;
      refreshMap();
    }
    viewShape(shape);
  }

  function backgroundOpen(shape) {
    const unit = units.get(shape.getAttribute('data-id'));
    if (!unit || !opens(unit) || peeks.background.has(unit.id)) return;
    const step = newStep('add');
    addToBackground(step, [unit.id]);
    pushStep(step);
    refreshMap();
  }

  // Keys that background-click many places at once (hidden: no button or tip names them):
  //   A        every province
  //   B        every second-level place of each province open on the map in any way: chosen,
  //            soft-clicked or background-clicked, itself or a place inside it. A then B opens
  //            every one on the map (heavy: about 330 files of shapes); B straight after A works,
  //            since A marks the provinces open at once and B waits for the same files.

  function openAllProvinces() {
    const step = newStep('add');
    addToBackground(step, provinces.filter(opens).map((p) => p.id));
    if (step.ids.length) pushStep(step);
    refreshMap();
  }

  function openAllCities() {
    const list = openProvinces();
    const round = peeks.round;
    // One step, filled in as the provinces' files arrive; Z on it before then undoes what is in.
    const step = newStep('add');
    pushStep(step);
    for (const p of list) {
      if (!opens(p)) continue;
      addToBackground(step, [p.id]); // the province itself too, where its places open no further
      // A province's places are known once its own file is in; a hard choice meanwhile wins.
      loadKids(p).then(
        function () {
          if (peeks.round !== round) return;
          addToBackground(step, (p.kids || []).filter(opens).map((kid) => kid.id));
          refreshMap();
        },
        (error) => console.warn(error.message)
      );
    }
    refreshMap();
  }

  /** A press that did not turn into a drag: open whatever was under it, as `mode` says. */
  function activate(target, mode) {
    if (!target || !target.closest) return;
    const ring = target.closest('.member');
    if (ring) {
      // A collection's entry: a click opens its page, a soft or view click centres it.
      const found = rings.get(ring.getAttribute('data-member'));
      if (!found || mode === 'none' || mode === 'background') return;
      if (!mode) {
        hideTooltip();
        openMember(found.member);
        return;
      }
      const half = Math.min(view.w, (full.x1 - full.x0) / 7) / 2;
      fitBox({ x0: found.x - half, x1: found.x + half, y0: found.y - half * 0.6, y1: found.y + half * 0.6 }, 0, true);
      return;
    }
    if (mode) {
      const dot = target.closest('.pt');
      const shape = dot ? null : target.closest('.unit, .base, .prov');
      if (mode === 'none') return;
      if (dot && mode !== 'background') {
        const box = boxOfDot(dot.getAttribute('data-id'), true);
        if (box) fitBox(box, 0, true);
      } else if (shape && mode === 'soft') softOpen(shape);
      else if (shape && mode === 'view') viewShape(shape);
      else if (shape) backgroundOpen(shape);
      if (dot || shape) return;
    }
    const pt = target.closest('.pt');
    if (pt) {
      const entry = points.get(pt.getAttribute('data-id'));
      if (entry) {
        const current = units.get(state.region);
        // keepItem: a place whose city has not been opened is selected once that city's file is in,
        // and the entry opened below must still be open then.
        if (!current || !recordIn(entry.record, current)) selectRegion(homeOf(entry.record, current), { fly: false, keepItem: true });
        openItem(entry.record.id, { fly: false });
      }
      return;
    }
    const shape = target.closest('.unit, .base, .prov');
    if (shape) selectRegion(shape.getAttribute('data-id'), { fly: true });
  }

  /**
   * The unit to select so that a record is listed in the panel. It stays at the level being
   * browsed: with one city of a province selected, a dot in another city selects that city, and
   * with a county selected, the county the dot is in. A record that is placed no further down
   * than a city selects the city.
   */
  function homeOf(record, current) {
    if (current && current.depth > 1 && provinceIdOf(current.id) === record.region) {
      for (const area of record.areas || []) {
        const path = [];
        for (let at = area; at; at = parentOf(at)) path.unshift(at);
        // `path` runs from the province down to the record's place, if every name on the way
        // has loaded. The unit may not have its shape yet; selectRegion fetches it.
        if (path[0] !== record.region || path.length < 2) continue;
        return path[Math.min(current.depth, path.length) - 1];
      }
    }
    return record.region;
  }

  for (const group of [gProvinces, gUnits]) {
    group.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const shape = e.target.closest('.unit, .prov');
      if (!shape) return;
      e.preventDefault();
      // Enter with Shift and/or Cmd/Ctrl is a soft, view or background Enter, as those clicks are.
      menuOpened = false; // a key press opens no menu
      const mode = e.key === 'Enter' ? clickMode(e) : null;
      if (mode === 'soft') softOpen(shape);
      else if (mode === 'view') viewShape(shape);
      else if (mode === 'background') backgroundOpen(shape);
      else selectRegion(shape.getAttribute('data-id'), { fly: true });
    });
  }

  /** Bring a shape's place into view without choosing or opening it (a view click). */
  function viewShape(shape) {
    const unit = units.get(shape.getAttribute('data-id'));
    if (unit && unit.frame) fitBox(unit.frame, 0.35, true);
  }

  // The buttons zoom about the middle of the map in view: above the phone's sheet or left of the
  // wide screen's card, where it covers part of the map, as fitBox frames places.
  function zoomMiddle(factor) {
    const cover = SHEET ? sheetCover() : 0;
    const seen = cover > 0 && cover < size.H * 0.8 ? size.H - cover : size.H;
    const side = SHEET ? cardCover() : 0;
    const seenW = side > 0 && side < size.W * 0.8 ? size.W - side : size.W;
    zoomAt(size.left + seenW / 2, size.top + seen / 2, factor);
  }
  document.getElementById('zoom-in').addEventListener('click', () => zoomMiddle(1 / 1.6));
  document.getElementById('zoom-out').addEventListener('click', () => zoomMiddle(1.6));
  document.getElementById('zoom-reset').addEventListener('click', () => fitBox(home, CONFIG.margin, true));

  // ---------- hover ----------

  /** The box over the map: the first line bold, followed by `lines.tags` if there are any. */
  function showTooltip(e, lines) {
    tooltip.textContent = '';
    lines.forEach(function (line, i) {
      const node = el(i === 0 ? 'strong' : 'span', { text: line });
      if (i === 0 && lines.tags) node.append(...lines.tags);
      tooltip.append(node);
    });
    tooltip.hidden = false;
    const wrap = mapWrap.getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    let x = e.clientX - wrap.left + 14;
    let y = e.clientY - wrap.top + 14;
    if (x + box.width > wrap.width - 8) x = e.clientX - wrap.left - box.width - 14;
    if (y + box.height > wrap.height - 8) y = e.clientY - wrap.top - box.height - 14;
    tooltip.style.transform = 'translate(' + Math.max(8, x) + 'px,' + Math.max(8, y) + 'px)';
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  /**
   * Where a record is, as text, seen from a unit that contains it: the names of its places below
   * that unit. A record with a place outside the unit (an entry with places in two counties, seen
   * from one of them) names all its places from its province instead. Places whose names have not
   * loaded yet are left out.
   */
  function whereText(record, top) {
    const names = [];
    const from = (record.areas || []).every((area) => within(area, top)) ? top : record.region;
    for (const area of record.areas || []) {
      const text = pathBelow(area, from);
      if (text) names.push(text);
    }
    if (names.length > 3) return t('where.more', { list: names.slice(0, 3).join('、'), n: names.length - 3, total: names.length });
    return names.join('、');
  }

  /**
   * The body a heritage entry is filed under, when it is an organisation. Most entries are filed
   * under a place, which `whereText` already gives.
   */
  function filedUnder(record) {
    if (record.parts) return Array.from(new Set(record.parts.filter((part) => part.body).map((part) => part.place))).join('、');
    return record.body ? record.place : '';
  }

  /**
   * The line under an entry's name in a list: where it is and who stands behind it. Every list
   * uses this, so an entry reads the same wherever it is met. `options.top` is the unit the
   * place is named from; `options.lead` goes in front; `options.kind` false leaves out the kind
   * of food or way of farming, for a list whose entries share it.
   * A product's applicant is left out when it is the government of the place just named.
   */
  function detailLine(record, layer, options) {
    const o = options || {};
    const parts = [o.lead];
    if (layer && o.kind !== false) parts.push(sortOf(record));
    if (layer && o.top) parts.push(whereText(record, o.top));
    // A product listed with the Agri-GIs, while it is one alone (see agiAlone), has a product's line.
    const own = layer && record.dual ? LAYER.products : layer;
    // A product's year is the earliest the sources give: the notice it replaces, or its own.
    if (own && own.key === 'products') parts.push(record.gov ? '' : record.applicant, record.earlier || record.since);
    if (own && own.key === 'agi') parts.push(record.gov ? '' : record.holder, record.since);
    if (layer && layer.key === 'heritage') parts.push(filedUnder(record), levelName(record), record.since);
    if (layer && layer.key === 'farm') parts.push(record.since);
    return parts.filter(Boolean).join(' · ');
  }

  /** The level of a heritage entry, named only where it is not the national register. */
  function levelName(record) {
    const key = 'heritage.level.' + record.level;
    return record.level && TEXT.has(key) ? t(key) : '';
  }

  function recordSummary(entry) {
    const r = entry.record;
    const lines = [r.title, layerAt(r, entry.layer).one];
    lines.push(regionName(r.region) + whereText(r, r.region));
    if (filedUnder(r)) lines.push(filedUnder(r));
    if (levelName(r)) lines.push(levelName(r));
    // The bare year, as in the lists: for a product, the earliest the sources give.
    if (r.since) lines.push(String(r.earlier || r.since));
    lines.tags = listTags(r);
    return lines;
  }

  /**
   * One line per category that has records in a unit: "38 geographical indication products". Only
   * the categories switched on are counted, so the lines match what the map shows.
   */
  function countLines(unit) {
    const lines = [];
    for (const layer of LAYERS) {
      if (!layerVisible(layer)) continue;
      let n = unit.depth === 1 ? countOf(unit, layer.key) : recordsIn(layer, unit).length;
      if (unit.depth !== 1 && layer.key === 'agi') n += recordsIn(LAYER.products, unit).filter(dualAt).length;
      if (n) lines.push(t('layer.' + layer.key + '.count', { n: n }));
    }
    return lines.length ? lines : [t(state.hidden.size ? 'count.noneShown' : 'count.none')];
  }

  let hovered = { id: null, lines: [] }; // the last unit hovered, so its counts are worked out once

  svg.addEventListener('pointermove', function (e) {
    if (drag && drag.moved) return;
    const ring = e.target.closest ? e.target.closest('.member') : null;
    if (ring) {
      const found = rings.get(ring.getAttribute('data-member'));
      if (found) showTooltip(e, memberSummary(found.member));
      return;
    }
    const pt = e.target.closest ? e.target.closest('.pt') : null;
    if (pt) {
      const entry = points.get(pt.getAttribute('data-id'));
      if (entry) showTooltip(e, recordSummary(entry));
      return;
    }
    const part = e.target.closest ? e.target.closest('.unit') : null;
    if (part) {
      const unit = units.get(part.getAttribute('data-id'));
      if (hovered.id !== unit.id) hovered = { id: unit.id, lines: countLines(unit) };
      const lines = [fullName(unit)];
      const metric = currentMetric();
      if (metric) {
        // The numbers that shade the map exist for whole provinces only.
        const province = chainOf(unit.id)[0];
        const v = metric.values.get(province.id);
        lines.push(t('tip.whole', { place: province.name, value: v == null ? t('value.none') : t('value.kg', { v: formatNumber(v) }), food: foodName(metric.column) }));
      }
      showTooltip(e, lines.concat(hovered.lines));
      return;
    }
    const prov = e.target.closest ? e.target.closest('.prov') : null;
    if (prov) {
      const p = provinceById.get(prov.getAttribute('data-id'));
      if (hovered.id !== p.id) hovered = { id: p.id, lines: countLines(p) };
      const lines = [];
      const metric = currentMetric();
      if (metric) {
        const v = metric.values.get(p.id);
        lines.push(v == null ? t('value.noneCap') : t('value.kg', { v: formatNumber(v) }));
        lines.push(fullName(p) + ' · ' + foodName(metric.column));
      } else {
        lines.push(fullName(p));
      }
      showTooltip(e, lines.concat(hovered.lines, [t('tip.open')]));
      return;
    }
    hideTooltip();
  });
  svg.addEventListener('pointerleave', hideTooltip);

  // ---------- shading provinces by a number ----------

  function currentMetric() {
    if (!state.metric) return null;
    const columns = DATA.indicators.columns;
    const index = columns.findIndex((c) => c.key === state.metric);
    if (index < 0) return null;
    const values = new Map();
    let min = Infinity;
    let max = -Infinity;
    for (const p of provinces) {
      const row = DATA.indicators.rows[p.id];
      if (!row) continue;
      values.set(p.id, row[index]);
      if (row[index] < min) min = row[index];
      if (row[index] > max) max = row[index];
    }
    return { column: columns[index], index: index, values: values, min: min, max: max, national: DATA.indicators.national[index] };
  }

  function applyMetric() {
    const metric = currentMetric();
    for (const p of provinces) {
      let fill = '';
      let dark = false;
      let noData = false;
      if (metric) {
        const v = metric.values.get(p.id);
        if (v == null) {
          noData = true;
        } else {
          const t = metric.max > metric.min ? (v - metric.min) / (metric.max - metric.min) : 0.5;
          fill = rampColor(t);
          dark = t > 0.5;
        }
      }
      p.path.style.fill = fill;
      p.path.classList.toggle('no-data', noData);
      p.label.classList.toggle('on-dark', dark);
      p.dark = dark;
    }
    shadeOpen();
    svg.classList.toggle('has-metric', Boolean(metric));
  }

  /** An opened unit is drawn by its detailed outline, which takes on its province's shading. */
  function shadeOpen() {
    for (const [id, parts] of drawn) {
      const province = chainOf(id)[0];
      parts.labels.classList.toggle('on-dark', Boolean(province.dark));
      parts.base.style.fill = province.path.style.fill;
      parts.base.classList.toggle('no-data', province.path.classList.contains('no-data'));
    }
  }

  // ---------- legend ----------

  // On a phone the legend shows only the shading's scale, since the switches above the map already
  // show the colours of the dots, and the reader may fold it away.
  let legendFolded = false;

  function renderLegend() {
    legend.textContent = '';
    legend.classList.toggle('has-metric', Boolean(currentMetric()));
    legend.classList.toggle('is-folded', legendFolded);
    legend.append(
      el('button', {
        type: 'button',
        class: 'legend-fold',
        text: legendFolded ? t('legend.label') : t('legend.fold'),
        'aria-expanded': String(!legendFolded),
        onclick: function () {
          legendFolded = !legendFolded;
          renderLegend();
        },
      })
    );
    // With places open, each category's count reads "on the map / all": its entries with a dot
    // that can be clicked in the open provinces, of all its entries (the faint dots of the closed
    // provinces not counted).
    const tally = legendTally();
    legendKey = tally.key;
    const list = el('ul', { class: 'legend-layers' });
    for (const layer of LAYERS) {
      const placed = placedCount(layer);
      const shown = tally.drawn.get(layer);
      const open = pointsFor.size > 0;
      const item = el(
        'li',
        { class: layerVisible(layer) ? '' : 'is-off', title: open ? t('legend.shown', { shown: shown, total: placed }) : null },
        el('span', { class: 'swatch swatch-' + layer.key }),
        el('span', { class: 'legend-name', text: layer.label }),
        open
          ? el('span', { class: 'legend-count' }, String(shown), el('span', { class: 'legend-slash', text: '\u2009/\u2009' }), String(placed))
          : el('span', { class: 'legend-count', text: String(placed) })
      );
      list.append(item);
    }
    legend.append(list);
    // Marks drawn only now and then, each explained while it is on the map: the hollow dots, and
    // the rings of a collection whose page is open.
    const marks = el('ul', { class: 'legend-marks' });
    if (tally.hollow) marks.append(el('li', {}, el('span', { class: 'swatch swatch-hollow' }), el('span', { class: 'legend-name', text: t('legend.hollow') })));
    if (tally.ringed) {
      marks.append(
        el(
          'li',
          { class: anyRingVisible() ? '' : 'is-off' },
          el('span', { class: 'swatch swatch-ring swatch-ring-' + tally.ringMark }),
          el('span', { class: 'legend-name', text: t('legend.rings') }),
          el('span', { class: 'legend-count', text: String(tally.ringed) })
        )
      );
    }
    if (tally.others) {
      marks.append(
        el('li', {}, el('span', { class: 'swatch swatch-others' }), el('span', { class: 'legend-name', text: t('legend.others') }), el('span', { class: 'legend-count', text: String(tally.others) }))
      );
    }
    legend.classList.toggle('has-marks', marks.childNodes.length > 0);
    if (marks.childNodes.length) legend.append(marks);
    const metric = currentMetric();
    if (metric) {
      const block = el('div', { class: 'legend-metric' });
      block.append(el('div', { class: 'legend-title', text: t('legend.metric', { food: foodName(metric.column), year: DATA.indicators.year }) }));
      const bar = el('div', { class: 'ramp' });
      bar.style.background = 'linear-gradient(to right,' + RAMP.join(',') + ')';
      block.append(bar);
      block.append(el('div', { class: 'ramp-ends' }, el('span', { text: formatNumber(metric.min) }), el('span', { text: formatNumber(metric.max) })));
      block.append(el('div', { class: 'legend-nodata' }, el('span', { class: 'swatch swatch-nodata' }), el('span', { text: t('value.noneCap') })));
      legend.append(block);
    }
  }

  /**
   * What the legend counts: the entries in each category with a dot that can be clicked, whether
   * a hollow dot or ring is among them, and the entries with rings. An entry with several places
   * has a dot for each and counts once. `key` sums it up, to tell when it has changed.
   */
  function legendTally() {
    const drawn = new Map(LAYERS.map((layer) => [layer, new Set()]));
    let hollow = false;
    for (const entry of points.values()) {
      if (!timeline.accepts(entry.record) || wideHidden(entry) || !inShownFamilies(entry.owner)) continue;
      if (!agiAlone(entry.record)) drawn.get(entry.layer).add(entry.record.entry || entry.record.id);
      if (agiAlone(entry.record) || dualAt(entry.record)) drawn.get(LAYER.agi).add(entry.record.entry || entry.record.id);
      if (entry.wide && dotVisible(entry)) hollow = true;
    }
    const ringed = new Set();
    const ringColours = new Set(); // the colours of the ringed dots: one, or the legend shows the ring alone
    for (const ring of rings.values()) {
      if (!timeline.accepts(ring.member) || !ringJoined(ring.member)) continue;
      ringed.add(ring.member.entry || ring.member.id);
      ringColours.add(ring.member.layer || (agiAlone(ring.member) ? 'agi' : ringLayer().key));
      if (ring.wide && layerVisible(LAYER.heritage)) hollow = true;
    }
    const counts = new Map(LAYERS.map((layer) => [layer, drawn.get(layer).size]));
    const others = familyRows ? greyCount() : 0; // the grey dots' entries, while families are singled out
    const ringMark = ringColours.size === 1 ? Array.from(ringColours)[0] : 'mixed';
    const key = [pointsFor.size > 0, hollow, ringed.size, ringMark, others].concat(LAYERS.map((layer) => counts.get(layer))).join(' ');
    return { drawn: counts, hollow: hollow, ringed: ringed.size, ringMark: ringMark, others: others, key: key };
  }

  /** Draw the legend again if its counts have changed. */
  function syncLegend() {
    if (legendTally().key !== legendKey) renderLegend();
  }

  // ---------- side panel ----------

  function worksFor(records, extra) {
    const ids = new Set(extra || []);
    for (const r of records) for (const ref of r.refs || []) ids.add(ref.w);
    return Array.from(ids);
  }

  // Series of sources that the home panel's list folds into one line each, opened by a click:
  // the sources whose ids start with the prefix (and, with `served`, whose link is on that host),
  // under the heading of the text key. The first group that fits a source takes it. CNIPA's
  // notices 277 to 401 are served by its product search, as the former AQSIQ's are; the later
  // ones by its own notice pages.
  const SOURCE_GROUPS = [
    { prefix: 'moa-farm-heritage-', key: 'sources.group.farm' },
    { prefix: 'cnipa-notice-', served: 'ggfw.cnipa.gov.cn', key: 'sources.group.cnipaSearch' },
    { prefix: 'cnipa-notice-', key: 'sources.group.cnipa' },
    { prefix: 'aqsiq-', key: 'sources.group.aqsiq' },
    { prefix: 'moa-agi-', key: 'sources.group.agi' },
  ];

  function sourceGroup(id) {
    const w = DATA.works[id];
    return SOURCE_GROUPS.find((g) => id.startsWith(g.prefix) && (!g.served || (w.url && new URL(w.url).host === g.served)));
  }

  function sourceItem(id, inGroup) {
    const w = DATA.works[id];
    const item = el('li');
    // Inside a folded series the heading spells the issuer out, so its sources use the short form.
    const title = CHINESE ? w.zh : (inGroup && w.enShort) || w.en;
    const note = CHINESE ? w.noteZh : w.note;
    if (w.url) item.append(el('a', { href: w.url, target: '_blank', rel: 'noopener', text: title }));
    else item.append(el('span', { text: title }));
    if (note) item.append(el('span', { class: 'source-note', text: ' ' + note }));
    return item;
  }

  /** A list of sources. With `grouped`, each series of SOURCE_GROUPS is folded into one line, at
   * the place of its first source, and opens to show its sources. */
  // Every list of sources keeps the home panel's order (DATA.works, ordered by the build), so the
  // sources of one kind stay together wherever they are listed.
  const WORK_ORDER = new Map(Object.keys(DATA.works).map((id, i) => [id, i]));

  function sourceList(ids, grouped) {
    const list = el('ul', { class: 'sources' });
    const groups = new Map();
    const ordered = ids.slice().sort((a, b) => (WORK_ORDER.has(a) ? WORK_ORDER.get(a) : 1e9) - (WORK_ORDER.has(b) ? WORK_ORDER.get(b) : 1e9));
    for (const id of ordered) {
      if (!DATA.works[id]) continue;
      const group = grouped && sourceGroup(id);
      if (!group) {
        list.append(sourceItem(id));
        continue;
      }
      if (!groups.has(group)) {
        const inner = el('ul', { class: 'sources' });
        const count = el('span', { class: 'count' });
        list.append(el('li', { class: 'source-group' },
          el('details', null, el('summary', null, el('span', { text: t(group.key) }), count), inner)));
        groups.set(group, { inner, count });
      }
      const { inner, count } = groups.get(group);
      inner.append(sourceItem(id, true));
      count.textContent = String(inner.children.length);
    }
    return list;
  }

  function section(title, count) {
    const head = el('h3', null, el('span', { text: title }));
    if (count != null) head.append(el('span', { class: 'count', text: String(count) }));
    return el('section', { class: 'panel-section' }, head);
  }

  // The keys of the place panel's lists of entries that have been folded. A folded list stays
  // folded in every place until it is opened again, while the page is open.
  const foldedLists = new Set();

  /**
   * A section of the place panel whose heading folds and unfolds it: a button with its title and
   * count. What it holds goes into `.body`. `key` names the list, the same in every place.
   */
  function foldSection(key, title, count) {
    const body = el('div', { class: 'fold-body', id: 'fold-' + key });
    const open = !foldedLists.has(key);
    body.hidden = !open;
    const button = el(
      'button',
      { type: 'button', class: 'fold', 'aria-expanded': String(open), 'aria-controls': body.id },
      el('span', { class: 'fold-title', text: title }),
      el('span', { class: 'count', text: String(count) })
    );
    button.addEventListener('click', function () {
      const opening = body.hidden;
      body.hidden = !opening;
      button.setAttribute('aria-expanded', String(opening));
      if (opening) foldedLists.delete(key);
      else foldedLists.add(key);
    });
    const sec = el('section', { class: 'panel-section is-foldable' }, el('h3', null, button), body);
    sec.body = body;
    return sec;
  }

  /**
   * A table of food supply per person from a food balance sheet (DATA.supply). `areas` is the
   * list of columns, each {key, label}. With `difference`, a last column sets the first area
   * against the second. These figures are for the panel only: the food names are plain text,
   * because the map is never shaded by them.
   */
  function supplyTable(table, areas, difference) {
    const out = el('table', { class: 'eat' });
    const head = el('tr', null, el('th', { text: t('eat.food') }));
    for (const area of areas) head.append(el('th', { class: 'num', text: area.label }));
    if (difference) head.append(el('th', { class: 'num', text: t('eat.difference') }));
    out.append(el('thead', null, head));
    const body = el('tbody');
    table.columns.forEach(function (c, i) {
      const tr = el('tr', { class: c.partOf ? 'sub' : '' }, el('td', { text: foodName(c) }));
      areas.forEach(function (area, at) {
        tr.append(el('td', { class: 'num' + (difference && at ? ' muted' : ''), text: formatNumber(table.areas[area.key][i]) }));
      });
      if (difference) {
        const own = table.areas[areas[0].key][i];
        const other = table.areas[areas[1].key][i];
        const diff = other ? Math.round(((own - other) / other) * 100) : 0;
        tr.append(el('td', { class: 'num', text: (diff > 0 ? '+' : diff < 0 ? '−' : '') + Math.abs(diff) + '%' }));
      }
      body.append(tr);
    });
    out.append(body);
    return out;
  }

  /** A place's name as the heading of a column of figures: short in Chinese, English otherwise. */
  function columnName(place) {
    return CHINESE || !place.en ? place.short : place.en;
  }

  /** The areas of the comparison table that are places on the map, in the table's own order. */
  function supplyAreas(table) {
    return Object.keys(table.areas).map(function (key) {
      const p = provinceById.get(key);
      return { key: key, label: p ? columnName(p) : t('supply.mainland') };
    });
  }

  /**
   * A row of a list of entries: the name as a button, any list tags after it, and the line under
   * it. `options.tags` false leaves the tags out, for a list whose entries all carry the same one.
   */
  function recordButton(record, meta, options) {
    const item = el('li', { class: record.id === state.focus ? 'is-focus' : '' });
    const button = el('button', {
      type: 'button',
      class: 'rec',
      title: t('record.show'),
      onclick: () => openItem(record.id, { fly: true }),
    });
    button.append(record.title);
    if (!options || options.tags !== false) button.append(...listTags(record));
    item.append(button);
    if (meta) item.append(el('span', { class: 'meta', text: meta }));
    return item;
  }

  // ---------- collections and international recognition ----------
  //
  // A collection is a set of entries with a page of its own (data/collections.json), such as an
  // element on UNESCO's Representative List or China's sites on FAO's GIAHS list. It names
  // register items or sites as its parts, and the build gives every record of them the
  // collection's id in `collections`. A collection on an
  // international list is named in a section of its entries' pages, and their names carry the
  // list's short tag wherever they are shown, never in the line under them, which is place and
  // time.

  const LISTS = DATA.lists || {}; // international lists, each with its full name and short tag
  const COLLECTIONS = DATA.collections || {}; // collections that have a page of their own, by id
  // Each kind of food has a page too, kind:<number> in COLLECTIONS, with `kind` its id. Its
  // address writes the number with four digits and no family (collection=kind:1544). A number in
  // another form, or after a family (kind:fruit:1544), opens the same page and is written anew. A
  // former number (DATA.kindNumbers) opens the kind that took its entries.
  const KIND_PAGES = new Map(Object.keys(COLLECTIONS).filter((id) => COLLECTIONS[id].kind).map((id) => [COLLECTIONS[id].kind, id]));
  // Each way of farming has a page too, farming:<number> in COLLECTIONS, with `farming` its id, as a
  // kind's, but with three digits (collection=farming:001 for Terraces); a former number (DATA.farmingNumbers) opens the
  // way that took its entries.
  const FARMING_PAGES = new Map(Object.keys(COLLECTIONS).filter((id) => COLLECTIONS[id].farming).map((id) => [COLLECTIONS[id].farming, id]));

  // The two ways the map sorts entries: kinds of food (kind), by what the food is, and ways of
  // farming (farming), by how it is produced. Each has a page for every member (a kind, a way), its
  // members in families (a way's are sectors), an overview, and a list of members on a record
  // (`field`); `layers` are the categories whose entries have them, `file` the rows' file a member
  // is in, `numbers` its page's number (and former numbers) to the member. Their texts follow one
  // pattern: <sort>.<member>, <sort>.family.<family> (and .short), <sort>.families.all and .label,
  // collection.<sort>, collection.overview.note.<sort>, collection.map.<sort>.overview.
  const SORTS = {
    kind: { field: 'kinds', layers: ['heritage', 'products', 'agi'], familyOf: DATA.kindFamilies || {}, numbers: DATA.kindNumbers || {}, pages: KIND_PAGES, file: (kind) => DATA.kindFamilies[kind] },
    farming: { field: 'farmingWays', layers: ['heritage', 'farm'], familyOf: DATA.farmingFamilies || {}, numbers: DATA.farmingNumbers || {}, pages: FARMING_PAGES, file: () => 'farming' },
  };

  /** How many members of a sort have entries: at the chosen year with the time axis on. */
  function sortSize(sort) {
    const at = sortAtYear(sort);
    return at ? at.members.size : Object.keys(COLLECTIONS[sort].members).length;
  }

  /** A text given in both languages ({en, zh}), in the interface's language. */
  function bilingual(value) {
    return CHINESE ? value.zh : value.en;
  }

  /**
   * A collection's name in the interface's language. A national register item (one with a
   * `number`) has only its Chinese name, as an entry has, and is tagged as names are. An
   * overview is named by its category.
   */
  function collectionName(collection) {
    if (collection.kind) return t('kind.' + collection.kind);
    if (collection.overview === 'kind') return t('kinds.title');
    if (collection.farming) return t('farming.' + collection.farming);
    if (collection.overview === 'farming') return t('farming.title');
    return collection.number ? collection.zh : collection.overview ? LAYER[collection.overview].label : bilingual(collection);
  }

  function collectionLang(collection) {
    return collection.number ? NAMES_TAG : TEXT.tag;
  }

  /** The collections on an international list that a record is part of, each with its list. */
  function listsOf(record) {
    const out = [];
    for (const id of record.collections || []) {
      const collection = COLLECTIONS[id];
      if (collection && LISTS[collection.list]) out.push({ id: id, collection: collection, list: LISTS[collection.list] });
    }
    return out;
  }

  /**
   * The collections on an international list that a record is part of at the chosen year: with the
   * time axis on, from the later of its own first year and the collection's (see inCollectionAt).
   */
  function listsAt(record) {
    return listsOf(record).filter((x) => inCollectionAt(x.collection, record));
  }

  /**
   * The year an entry is in a collection from, for the time axis: its own first year, or the
   * collection's where that is later: a UNESCO element's inscription, the China–EU agreement's
   * entry into force, the designation of a GIAHS site. A kind, a register item or a batch holds
   * its entries from their own years, not from an international designation that came before.
   */
  function joinedYear(collection, member) {
    const own = collection.list ? timeline.firstYear(member) : timeline.ownYear(member);
    const listed = !collection.list ? null : collection.sites ? designatedYear(collection, member.id) : collection.year;
    return Number.isFinite(listed) && !(listed <= own) ? listed : own;
  }

  /** Whether an entry is in a collection at the chosen year (always, with the time axis off). */
  function inCollectionAt(collection, member) {
    return timeline.reaches(joinedYear(collection, member));
  }

  /**
   * The short tags of the lists a record is on, one per list, to follow its name: at the chosen
   * year, except on the entry's own page (`whole`), which gives all it is.
   */
  function listTags(record, whole) {
    const seen = new Set();
    const tags = [];
    for (const x of whole ? listsOf(record) : listsAt(record)) {
      // An agreement's tag only for names in force: Annex III of the China–EU agreement.
      if (x.collection.names && annexOf(x.collection, record.entry || record.id) !== 'III') continue;
      if (seen.has(x.collection.list)) continue;
      seen.add(x.collection.list);
      tags.push(el('abbr', { class: 'tag', lang: TEXT.tag, title: bilingual(x.list), text: bilingual(x.list.tag) }));
    }
    // A product that is also an Agri-GI: a small dot of the Agri-GIs' colour, with no text, as it
    // says something other than the lists' tags.
    if (whole ? record.dual : dualAt(record)) tags.push(el('span', { class: 'dual-mark', role: 'img', title: t('item.dual'), 'aria-label': t('item.dual') }));
    return tags;
  }

  /** A text from t() with a node in place of {name}: the node's text cannot go through t(). */
  function withNode(key, values, node) {
    const parts = t(key, Object.assign({}, values, { name: '\u0000' })).split('\u0000');
    return [parts[0], node, parts.slice(1).join('')];
  }

  /**
   * The name of a collection, full and official, in the interface's language, as a link to its
   * page. A real link, so that it can also be opened in a new tab.
   */
  /** The key a page of COLLECTIONS goes by in the address: `overview` for an overview, else `collection`. */
  function pageKey(id) {
    return COLLECTIONS[id] && COLLECTIONS[id].overview ? 'overview' : 'collection';
  }

  /**
   * The page of COLLECTIONS an address names, under its own key only: an overview under
   * `overview`, a collection under `collection`. Either under the other's key is not a page, so
   * every page has one address.
   */
  function pageFrom(at) {
    const overview = at.get('overview');
    if (overview && COLLECTIONS[overview] && COLLECTIONS[overview].overview) return overview;
    const collection = at.get('collection');
    if (collection && collection.slice(0, 5) === 'kind:') return kindPageFrom(collection);
    if (collection && collection.slice(0, 8) === 'farming:') return farmingPageFrom(collection);
    return collection && COLLECTIONS[collection] && !COLLECTIONS[collection].overview && !COLLECTIONS[collection].kind ? collection : null;
  }

  /** The page of a way of farming that `farming:<number>` names, or null. */
  function farmingPageFrom(value) {
    const found = /^farming:(\d{1,6})$/.exec(value);
    const farmingWay = found && (DATA.farmingNumbers || {})[String(Number(found[1]))];
    return (farmingWay && FARMING_PAGES.get(farmingWay)) || null;
  }

  /** The page of a kind that `kind:<number>` names (also with a family before it), or null. */
  function kindPageFrom(value) {
    const found = /^kind:(?:[a-z-]+:)?(\d{1,6})$/i.exec(value);
    const kind = found && (DATA.kindNumbers || {})[String(Number(found[1]))];
    return (kind && KIND_PAGES.get(kind)) || null;
  }

  /** A page's id as its address writes it: a kind's number with four digits (kind:0001), a way's with three (farming:001). */
  function pageValue(id) {
    const collection = COLLECTIONS[id];
    if (collection && collection.kind) return 'kind:' + id.split(':')[1].padStart(4, '0');
    if (collection && collection.farming) return 'farming:' + id.split(':')[1].padStart(3, '0');
    return id;
  }

  /**
   * Whether a page of COLLECTIONS is reached by a real link (`<a href>`): an overview or an
   * international collection, the pages the home panel links to. Every other page (a register
   * item's, a batch's, an entry's, a place's) is opened by a button styled as a link, with no
   * address in the page for a crawler to follow; its address exists only once it is opened. The
   * rule goes by where a link leads, not where it is, so two links to one page behave alike.
   */
  function isPublic(id) {
    const collection = COLLECTIONS[id];
    return Boolean(collection && (collection.overview || collection.list));
  }

  /**
   * A link to a collection's page: a real link to a public page (isPublic), whose address is the
   * one the page shows once opened (addressFor), so that it has one address; otherwise a button.
   * A plain click opens the page in place either way; on a real link, a click with a key held or
   * another button is left to the browser (a new tab or window).
   */
  function collectionLink(id) {
    const lang = collectionLang(COLLECTIONS[id]);
    const text = collectionName(COLLECTIONS[id]);
    if (!isPublic(id)) return el('button', { type: 'button', class: 'rec', lang: lang, text: text, onclick: () => openCollection(id) });
    return el('a', {
      href: '?' + addressFor({ collection: id }),
      lang: lang,
      text: text,
      onclick: function (e) {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openCollection(id);
      },
    });
  }

  /**
   * The section of an entry's page for the international lists it is part of: for each, the
   * list's name on a line of its own, and under it the collection the entry belongs to.
   */
  function recognitionSection(record) {
    const found = listsOf(record);
    if (!found.length) return null;
    const sec = section(t('recognition.title'), null);
    for (const x of found) {
      sec.append(
        el(
          'div',
          { class: 'recognition' },
          el('p', { class: 'recognition-list', lang: TEXT.tag, text: bilingual(x.list) }),
          el('p', null, ...recognitionLine(record, x))
        )
      );
    }
    return sec;
  }

  /**
   * What an entry's page says of its collection: the year it is part of, or for a collection of
   * sites, the year its site was designated, in Chinese the name it was designated under, and the
   * other entries where the site is more than this entry.
   */
  function recognitionLine(record, x) {
    if (x.collection.names) return annexLine(record, x);
    if (!x.collection.sites) return withNode('recognition.part', { year: x.collection.year }, collectionLink(x.id));
    const id = record.entry || record.id;
    const site = Object.values(x.collection.sites).find((one) => one.members.indexOf(id) >= 0);
    if (!site) return [collectionLink(x.id)];
    if (site.members.length === 1) {
      // In Chinese, the name FAO designated it under, where that is not the entry's own title. In
      // English the facts above already give FAO's name, as the official English name.
      if (CHINESE && site.zh && site.zh !== record.title) return withNode('recognition.siteNamed', { year: site.year, site: site.zh }, collectionLink(x.id));
      return withNode('recognition.site', { year: site.year }, collectionLink(x.id));
    }
    // The other entries of the site, each a link to its page: by English name in English, as their
    // pages head their facts, by name in Chinese.
    const links = site.members
      .filter((one) => one !== id)
      .map(function (one) {
        const partner = (x.collection.partners || {})[one] || { title: one, region: null };
        return partnerLink(one, partner);
      });
    const others = joinNodes(links);
    const line = withNode('recognition.sitePart', { year: site.year, site: CHINESE ? site.zh || site.en : site.en, others: '\u0001' }, collectionLink(x.id));
    // {others} is a node too: split the texts around it.
    return line.flatMap((part) => (typeof part === 'string' && part.indexOf('\u0001') >= 0 ? [part.split('\u0001')[0], others, part.split('\u0001').slice(1).join('')] : [part]));
  }

  /**
   * What an entry's page says of an agreement it is named in: the annex, and so when it is
   * protected, and the Chinese name the agreement gives it, where that is not the entry's own title.
   */
  function annexLine(record, x) {
    const id = record.entry || record.id;
    const key = Object.keys(x.collection.names).find((one) => x.collection.names[one].members.indexOf(id) >= 0);
    if (!key) return [collectionLink(x.id)];
    const annex = key.split('-')[0];
    const named = x.collection.names[key].zh;
    if (named !== record.title) return withNode('recognition.annexNamed.' + annex, { site: named }, collectionLink(x.id));
    return withNode('recognition.annex.' + annex, {}, collectionLink(x.id));
  }

  /** Nodes joined as a list: "a, b and c" in English, 甲、乙、丙 in Chinese. */
  function joinNodes(nodes) {
    const list = el('span');
    nodes.forEach(function (node, i) {
      if (i) list.append(CHINESE ? '、' : i === nodes.length - 1 ? ' and ' : ', ');
      list.append(node);
    });
    return list;
  }

  /**
   * A link with no address, for a page that is not public (isPublic) named inside a sentence: an
   * `<a>` with no `href`, which breaks across lines as the words around it do, where a button
   * would move to the next line whole. Without an `href` a crawler has nothing to follow, as with
   * a button; `role` and `tabindex` make it a link to the keyboard and to screen readers, and
   * Enter opens it, as it opens a link.
   */
  function addresslessLink(props, open) {
    const link = el('a', Object.assign({ class: 'rec', role: 'link', tabindex: '0', onclick: open }, props));
    link.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      open();
    });
    return link;
  }

  /**
   * A link with no address to another entry's page, inside a sentence, opened as search opens it:
   * at its own place. `text` replaces the entry's name as the link's text.
   */
  function partnerLink(id, partner, text) {
    const english = !CHINESE && partner.en;
    const props = { lang: text ? TEXT.tag : english ? 'en' : NAMES_TAG, text: text || (english ? partner.en : partner.title) };
    return addresslessLink(props, function () {
      if (!partner.region) return;
      selectRegion(partner.region, { fly: false });
      state.item = id;
      showItem(id, { search: true });
    });
  }

  /** "2005 to 2025", or "2005" alone where the span is one year. */
  function yearSpan(from, to) {
    return from === to ? t('collection.oneYear', { year: from }) : t('collection.years', { from: from, to: to });
  }

  /**
   * The collections on international lists, one block per list, in the lists' order: the list's
   * name once, then each of its collections, oldest first, as a link with its year and size.
   */
  function recognitionHome() {
    const ids = Object.keys(COLLECTIONS).filter((id) => LISTS[COLLECTIONS[id].list]);
    if (!ids.length) return null;
    // Lists in the order data/collections.json gives them (UNESCO's, for heritage, before FAO's, for
    // farm heritage, as the categories go everywhere else), and each list's collections oldest first.
    const listOrder = Object.keys(LISTS);
    ids.sort((a, b) => listOrder.indexOf(COLLECTIONS[a].list) - listOrder.indexOf(COLLECTIONS[b].list) || COLLECTIONS[a].year - COLLECTIONS[b].year);
    const sec = section(t('recognition.title'), null);
    const blocks = new Map();
    for (const id of ids) {
      const collection = COLLECTIONS[id];
      // With the time axis on, a collection from its year, with what it holds at the chosen year.
      if (!timeline.reaches(collection.year)) continue;
      const at = recognitionAt(id);
      if (!blocks.has(collection.list)) {
        const block = el('div', { class: 'recognition' }, el('p', { class: 'recognition-list', lang: TEXT.tag, text: bilingual(LISTS[collection.list]) }));
        blocks.set(collection.list, block);
        sec.append(block);
      }
      blocks.get(collection.list).append(
        el(
          'div',
          { class: 'recognition-item' },
          el('p', null, collectionLink(id)),
          el('p', {
            class: 'meta',
            text: collection.sites
              ? t('recognition.home.sites', { years: yearSpan(collection.year, at ? at.to : collection.to), sites: at ? at.sites : Object.keys(collection.sites).length, n: at ? at.count : collection.count })
              : t('recognition.home.line', { year: collection.year, n: at ? at.count : collection.count }),
          })
        )
      );
    }
    return blocks.size ? sec : null;
  }

  /**
   * With the time axis on, what an international collection holds at the chosen year, from the
   * records (every province is loaded then): { count, sites, to }, its entries and its sites
   * designated by then, the last in `to`. Null with the axis off, where the summary's figures
   * hold, and until every province is in.
   */
  function recognitionAt(id) {
    if (!timeline.enabled || !everyLoaded) return null;
    const collection = COLLECTIONS[id];
    let count = 0;
    for (const own of store.values()) {
      for (const layer of LAYERS) {
        for (const record of own[layer.key]) if ((record.collections || []).indexOf(id) !== -1 && inCollectionAt(collection, record)) count += 1;
      }
    }
    const years = Object.values(collection.sites || {}).map((site) => site.year).filter((year) => timeline.reaches(year));
    return { count: count, sites: years.length, to: years.length ? Math.max(...years) : collection.year };
  }

  // ---------- a collection's own page ----------
  //
  // At ?collection=<id> (an overview at ?overview=heritage), with no place chosen: the collection's facts, its entries, grouped by
  // province, and its parts that are not on the map. The entries come from js/data/collections.js,
  // loaded when a page first needs them. Its back line, Esc and X return to where it was opened
  // from; choosing a place leaves it, as it leaves an entry's page.

  let collectionFrom = null; // { region, item, entry }: where the collection's page was opened from
  // { item, collection, from }: an entry opened from a collection's page, whose back line, Esc and X
  // return to that page (and from there to where the page was opened from).
  let entryFrom = null;
  let collectionsLoad = null;

  /** `entryFrom`, while the entry it names is the one shown. */
  function entryFromCollection() {
    return entryFrom && entryFrom.item === state.item && COLLECTIONS[entryFrom.collection] ? entryFrom : null;
  }

  /** Where a page was opened from, as plain data for the browser's history and the session. */
  function plainFrom(from) {
    return from ? { region: from.region || null, item: from.item || null, entry: plainEntry(from.entry), collection: from.collection || null, from: plainFrom(from.from) } : null;
  }

  function plainEntry(entry) {
    return entry ? { item: entry.item, collection: entry.collection, from: plainFrom(entry.from) } : null;
  }

  function loadCollections() {
    if (!collectionsLoad) {
      collectionsLoad = loadScript('js/data/collections.js?v=' + DATA.collectionsVersion).then(function () {
        const file = window.FOODMAP_COLLECTIONS || {};
        TEXT.localise(file);
        return file;
      });
      collectionsLoad.catch(() => (collectionsLoad = null)); // tried again next time
    }
    return collectionsLoad;
  }

  const kindLoads = new Map(); // family -> the promise of its entries

  /** The entries of a family of kinds, one row each, as a collection's members are. */
  function loadKindFamily(family) {
    if (!kindLoads.has(family)) {
      const load = loadScript('js/data/kinds/' + family + '.js?v=' + DATA.kindsVersion).then(function () {
        const rows = (window.FOODMAP_KINDS || {})[family];
        if (!rows) throw new Error('nothing for ' + family + ' in js/data/kinds');
        TEXT.localise(rows);
        return rows;
      });
      load.catch(() => kindLoads.delete(family)); // tried again next time
      kindLoads.set(family, load);
    }
    return kindLoads.get(family);
  }

  /** A collection's entries and its parts not on the map, { members, absent }, once they are in. */
  function membersOf(id) {
    const kind = COLLECTIONS[id].kind;
    if (kind) return loadKindFamily(DATA.kindFamilies[kind]).then((rows) => ({ members: rows.filter((row) => row.kinds.indexOf(kind) !== -1), absent: [] }));
    const farmingWay = COLLECTIONS[id].farming;
    if (farmingWay) return loadKindFamily('farming').then((rows) => ({ members: rows.filter((row) => row.farmingWays.indexOf(farmingWay) !== -1), absent: [] }));
    return loadCollections().then((file) => file[id]);
  }

  /** Open a collection's page, remembering where from, unless one is already open. */
  function openCollection(id) {
    if (!COLLECTIONS[id]) return;
    if (!state.collection) collectionFrom = { region: state.region, item: state.item, entry: entryFromCollection() };
    // From another collection's page (an overview's), whose back line still leads where it did.
    else if (state.collection !== id) collectionFrom = { region: null, item: null, entry: null, collection: state.collection, from: collectionFrom };
    state.collection = id;
    state.item = null;
    selectRegion(null, { fly: true, keepCollection: true });
  }

  /** Leave a collection's page for where it was opened from: an entry, a place or the whole map. */
  function closeCollection() {
    const from = collectionFrom || { region: null, item: null };
    if (from.collection && COLLECTIONS[from.collection]) {
      collectionFrom = from.from || null;
      state.collection = from.collection;
      state.item = null;
      selectRegion(null, { fly: true, keepCollection: true });
      return;
    }
    collectionFrom = null;
    state.collection = null;
    state.item = from.item;
    entryFrom = from.item ? from.entry || null : null;
    selectRegion(from.region, { fly: true, keepItem: true });
    if (from.item) showItem(from.item);
  }

  /** Open a member's own page at its own place, as search does; its back line leads back here. */
  function openMember(member) {
    const id = member.entry || member.id; // a ring on any place of an entry opens the entry
    const back = { item: id, collection: state.collection, from: collectionFrom };
    collectionFrom = null;
    selectRegion(member.region, { fly: false });
    state.item = id;
    entryFrom = back;
    showItem(id, { search: true });
  }

  /**
   * A row for an entry of a collection: its name, then its kind, places and year (for a product,
   * the earliest its sources give, as in every list), and for a
   * collection of sites the year its site was designated, worded so that it is not taken for the
   * entry's own year. `item` is the register item whose page it is, if it is one: its rows give
   * an entry's own name in the brackets after the item's, where it has one, and its kind only
   * where the item's entries differ in kind (the item is not `alike`).
   */
  function memberRow(member, designated, annex, item) {
    // Only a batch's rows carry `collections`: a batch is partly on an international list.
    const button = el('button', { type: 'button', class: 'rec', title: t('record.show'), onclick: () => openMember(member) }, (item && member.part) || member.title, ...listTags(member));
    return el(
      'li',
      null,
      button,
      el('span', {
        class: 'meta',
        text: [item && item.alike ? '' : sortOf(member), member.where, member.earlier || member.since, designated ? t('collection.designatedIn', { year: designated }) : '', annex ? t('collection.inForce.' + annex) : '']
          .filter(Boolean)
          .join(' · '),
      })
    );
  }

  /**
   * A row for an entry of a kind's or a way's page, whose entries are of every category: its name,
   * then its kinds, or ways of farming, where it has several, its category, its places below the province and its year, the
   * earliest its sources give.
   */
  function kindRow(member) {
    const button = el('button', { type: 'button', class: 'rec', title: t('record.show'), onclick: () => openMember(member) }, member.title, ...listTags(member));
    const ours = (text) => el('span', { lang: TEXT.tag, text: text });
    const year = member.earlier || member.since;
    const parts = [(member.kinds || []).length > 1 ? ours(kindNames(member.kinds)) : (member.farmingWays || []).length > 1 ? ours(farmingWayNames(member.farmingWays)) : null, ours(layerAt(member, LAYER[member.layer] || LAYER.products).one), member.where, year ? String(year) : null];
    return el('li', null, button, el('span', { class: 'meta' }, ...parts.filter(Boolean).flatMap((part, i) => (i ? [' · ', part] : [part]))));
  }

  /** The annex an entry is named in, for a collection of an agreement's names; otherwise none. */
  function annexOf(collection, id) {
    const key = collection.names && Object.keys(collection.names).find((one) => collection.names[one].members.indexOf(id) >= 0);
    return key ? key.split('-')[0] : null;
  }

  /** The year the site of an entry was designated, for a collection of sites; otherwise none. */
  function designatedYear(collection, id) {
    const site = collection.sites && Object.values(collection.sites).find((one) => one.members.indexOf(id) >= 0);
    return site ? site.year : null;
  }

  function renderCollection(id) {
    const collection = COLLECTIONS[id];
    const from = collectionFrom || { region: null, item: null };
    const fromEntry = from.item ? entryById.get(from.item) : null;
    const fromUnit = place(from.region);
    const fromCollection = from.collection && COLLECTIONS[from.collection];
    const back = fromCollection ? collectionName(fromCollection) : fromEntry ? fromEntry.record.title : fromUnit ? fullName(fromUnit) : t('trail.root');
    if (((from.item && !fromEntry) || (from.region && !fromUnit)) && !from.fetched) {
      // After a switch of layout or language, the entry or place it was opened from is not
      // loaded yet: fetch its province's files, then draw the page again, so the back line names it.
      from.fetched = true;
      const province = provinceById.get(provinceIdOf(from.region));
      if (province) {
        Promise.all([loadRecords(province), opens(province) ? loadKids(province) : null]).then(function () {
          if (state.collection === id && collectionFrom === from) renderPanel();
        }, () => null);
      }
    }

    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    title.append(backLine(back, closeCollection));
    title.append(el('h2', { lang: collectionLang(collection), text: collectionName(collection) }));
    // A register item whose entries share a kind, or a family of kinds, names it, as an entry's
    // page names the entry's.
    const itemLine = collection.number ? [t('collection.item'), collection.alike ? sortOf(collection) : collection.family ? t('kind.family.' + collection.family) : ''].filter(Boolean).join(' · ') : '';
    const kindLine = collection.kind ? t('collection.kind') + ' · ' + t('kind.family.' + DATA.kindFamilies[collection.kind]) : '';
    const farmingLine = collection.farming ? t('collection.farming') + ' · ' + t('farming.family.' + DATA.farmingFamilies[collection.farming]) : '';
    title.append(el('p', { class: 'kind', lang: TEXT.tag, text: collection.kind ? kindLine : collection.farming ? farmingLine : collection.number ? itemLine : collection.batch ? t('collection.batch') : collection.overview ? t('collection.overview') : bilingual(LISTS[collection.list]) }));
    panel.append(
      el('div', { class: 'panel-head' }, title, el('button', { type: 'button', class: 'close', 'aria-label': t('back.to', { place: back }), title: t('tip.key', { label: t('back.to', { place: back }), key: 'X' }), onclick: closeCollection }, crossIcon()))
    );

    if (SORTS[collection.overview]) {
      renderSortOverview(collection.overview, collection);
      return;
    }
    if (collection.overview) {
      renderOverviewOf(id, collection);
      return;
    }

    // What the collection holds on the map. With the time axis on, the figures are those at the
    // chosen year, worked out from its entries once they are in (collectionAt).
    const head = el('div');
    panel.append(head);
    const drawFacts = function (at) {
      head.textContent = '';
      const facts = el('dl', { class: 'facts' });
      const fact = (label, value) => facts.append(el('dt', { text: label }), el('dd', { text: value }));
      if (collection.farming) {
        // A way of farming: how many entries it has, in how many provinces, and of which categories.
        fact(t('collection.onmap'), at.count ? t(at.provinces === 1 ? 'collection.onmap.itemOne' : 'collection.onmap.item', { n: at.count, provinces: at.provinces }) : t('count.none'));
        const by = LAYERS.filter((layer) => at.by[layer.key]).map((layer) => el('span', { class: 'line', text: t('layer.' + layer.key + '.count', { n: at.by[layer.key] }) }));
        facts.append(el('dt', { text: t('collection.kind.categories') }), el('dd', null, ...by));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.farming') }));
        head.append(el('p', { class: 'hint', text: t('collection.map.farming', { family: t('farming.entries.' + DATA.farmingFamilies[collection.farming]) }) }));
      } else if (collection.kind) {
        // A kind of food: how many entries it has, in how many provinces, and of which categories.
        fact(t('collection.onmap'), at.count ? t(at.provinces === 1 ? 'collection.onmap.itemOne' : 'collection.onmap.item', { n: at.count, provinces: at.provinces }) : t('count.none'));
        // Products that are also Agri-GIs count as products, and the products' line says how many
        // they are, so the Agri-GI line counts only the rest.
        const countLine = (layer) => {
          const n = at.by[layer.key] || 0;
          if (layer.key === 'agi') return t('layer.agi.countOnly', { n: n });
          if (layer.key !== 'products' || !at.dual) return t('layer.' + layer.key + '.count', { n: n });
          const part = at.dual === n ? t('collection.kind.dualAll', { n: n }) : t('collection.kind.dual', { n: at.dual });
          return t('collection.kind.products', { n: n, part: part });
        };
        const by = LAYERS.filter((layer) => at.by[layer.key]).map((layer) => el('span', { class: 'line', text: countLine(layer) }));
        facts.append(el('dt', { text: t('collection.kind.categories') }), el('dd', null, ...by));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.kind') }));
        head.append(el('p', { class: 'hint', text: t('collection.map.kind', { family: t('kind.entries.' + DATA.kindFamilies[collection.kind]) }) }));
      } else if (collection.batch) {
        // A batch of the national list of farm heritage: when and by whom it was announced, and its
        // entries on the map.
        fact(t('item.batch'), t('item.batch.value', { n: collection.batch }));
        fact(t('collection.announced'), String(collection.year));
        fact(t('collection.announcedBy'), bilingual(collection.by));
        fact(t('collection.onmap'), at.count ? t(at.provinces === 1 ? 'collection.onmap.itemOne' : 'collection.onmap.item', { n: at.count, provinces: at.provinces }) : t('count.none'));
        head.append(facts);
      } else if (collection.number) {
        // A national register item: its English name, as an entry's is shown, its number and
        // category, the years it was listed and extended in, and its entries on the map.
        const english = englishFact(collection.english);
        if (english) facts.append(...english);
        fact(t('collection.number'), collection.number);
        fact(t('collection.category'), t('collection.category.' + collection.category));
        const [first, ...later] = collection.years;
        fact(t('collection.listed'), later.length ? t('collection.listed.extended', { year: first, years: joinNodes(later.map(String)).textContent }) : String(first));
        fact(t('collection.onmap'), at.count ? t(at.provinces === 1 ? 'collection.onmap.itemOne' : 'collection.onmap.item', { n: at.count, provinces: at.provinces }) : t('count.none'));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.item') }));
        // The international collections the whole item is part of, as its entries' pages name them.
        const recognition = recognitionSection(collection);
        if (recognition) head.append(recognition);
      } else if (collection.names) {
        // An agreement's names: when it was signed and came into force, and how many are on the map.
        fact(t('collection.signed'), String(collection.signed));
        fact(t('collection.inforce'), String(collection.year));
        fact(t('collection.parties'), t('collection.parties.eu'));
        const all = Object.keys(collection.names).length + collection.absent;
        fact(t('collection.onmap'), at.count ? t('collection.onmap.names', { names: at.namesOn, all: all, n: at.count, provinces: at.provinces }) : t('count.none'));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.names') }));
      } else if (collection.sites) {
        // Sites designated one by one, each in its own year.
        fact(t('collection.designated'), yearSpan(collection.year, at.to));
        fact(t('collection.by'), bilingual(collection.by));
        fact(t('collection.onmap'), at.count ? t('collection.onmap.sites', { sites: at.sitesOn, n: at.count, provinces: at.provinces }) : t('count.none'));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.sites') }));
      } else {
        fact(t('collection.year'), String(collection.year));
        fact(t('collection.decision'), collection.decision);
        fact(t('collection.by'), bilingual(collection.by));
        fact(t('collection.onmap'), at.count ? t('collection.onmap.value', { items: at.items, n: at.count, provinces: at.provinces }) : t('count.none'));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint') }));
      }
    };
    if (!timeline.enabled) drawFacts(collectionAt(collection, null));

    // The entries and the parts not on the map arrive with the collections' file (a kind's, with
    // its family's). A kind is the map's own, so its page names no source.
    const more = el('div', null, el('p', { class: 'hint', text: t('common.loading') }));
    panel.append(more);

    if (!collection.kind && !collection.farming) {
      const src = section(t('sources.title'), null);
      src.append(sourceList(collection.sources));
      panel.append(src);
    }

    membersOf(id).then(
      function (own) {
        if (state.collection !== id || !more.isConnected || !own) return;
        more.textContent = '';
        // One row for each entry; with the time axis on, each entry there at the chosen year.
        const shown = timeline.enabled ? own.members.filter((member) => inCollectionAt(collection, member)) : own.members;
        if (timeline.enabled) drawFacts(collectionAt(collection, shown));
        const members = section(t('collection.members'), shown.length);
        const byProvince = new Map();
        for (const member of shown) {
          if (!byProvince.has(member.region)) byProvince.set(member.region, []);
          byProvince.get(member.region).push(member);
        }
        for (const province of provinces) {
          const rows = byProvince.get(province.id);
          if (!rows) continue;
          members.append(el('h4', null, el('span', { text: fullName(province) }), el('span', { class: 'count', text: String(rows.length) })));
          const list = el('ul', { class: 'records', lang: NAMES_TAG });
          for (const member of rows) list.append(collection.kind || collection.farming ? kindRow(member) : memberRow(member, designatedYear(collection, member.id), annexOf(collection, member.id), collection.number ? collection : null));
          members.append(list);
        }
        more.append(members);
        // With the time axis on, a part not on the map is there from the list's year, and a
        // register item's part from its own.
        const parts = timeline.enabled ? own.absent.filter((part) => timeline.reaches(collection.list ? collection.year : null) && timeline.reaches(part.since)) : own.absent;
        if (parts.length) {
          const names = Boolean(collection.names);
          const absent = section(t(names ? 'collection.absent.names' : 'collection.absent'), parts.length);
          const list = el('ul', { class: 'records', lang: NAMES_TAG });
          for (const part of parts) {
            // An agreement's name: its annex and why it is not on the map; a register item's part:
            // who declared it and when; otherwise the register's item and body.
            const meta = names ? [t('collection.annex.' + part.annex), t('collection.reason.' + part.reason)] : collection.number ? [part.by, part.since] : [part.loc, part.body];
            list.append(el('li', null, el('span', { class: 'name', text: part.title }), el('span', { class: 'meta', lang: names ? TEXT.tag : null, text: meta.filter(Boolean).join(' · ') })));
          }
          absent.append(list);
          absent.append(el('p', { class: 'hint', text: t(names ? 'collection.absent.hint.names' : collection.number ? 'collection.absent.hint.item' : 'collection.absent.hint') }));
          more.append(absent);
        }
      },
      function (error) {
        console.warn(error.message);
        if (more.isConnected) more.textContent = '';
      }
    );
  }

  /**
   * A collection's figures on the map, as the summary gives them ({ count, provinces, by, dual,
   * items }, with `namesOn` and `sitesOn`, its names and sites with entries on the map), or, from
   * `members`, those of the entries given (with the time axis on, those at the chosen year).
   */
  function collectionAt(collection, members) {
    const names = collection.names || {};
    const sites = collection.sites || {};
    if (!members) return Object.assign({}, collection, { namesOn: Object.keys(names).length, sitesOn: Object.keys(sites).length });
    const ids = new Set(members.map((member) => member.id));
    const touched = (groups) => Object.values(groups).filter((group) => group.members.some((one) => ids.has(one))).length;
    // A kind's entries by category: products (those also Agri-GIs among them), Agri-GIs only, heritage.
    const by = {};
    for (const member of members) {
      const key = layerAt(member, LAYER[member.layer || 'products']).key;
      by[key] = (by[key] || 0) + 1;
    }
    return Object.assign({}, collection, {
      count: members.length,
      provinces: new Set(members.map((member) => member.region)).size,
      by: collection.kind || collection.farming ? by : collection.by,
      dual: members.filter(dualAt).length,
      // The register items of a UNESCO element's entries: an entry's id begins with its item's.
      items: new Set(members.map((member) => member.id.split(':').slice(0, 2).join(':'))).size,
      namesOn: touched(names),
      sitesOn: touched(sites),
      // Sites designated up to the chosen year.
      to: collection.sites ? Math.max(collection.year, ...Object.values(sites).map((site) => site.year).filter((year) => timeline.reaches(year))) : collection.to,
    });
  }

  /**
   * An overview of a category (heritage, farm heritage), drawn under the title renderCollection
   * has put up: how many entries its own collections hold, then, in a section for each source in
   * the order of its numbers, each collection (a register item, a batch) with its count, or an
   * entry in none; then the international collections with how many of its entries each holds.
   * With the time axis on, only the entries there at the chosen year count, and collections with
   * none then are left out.
   */
  function renderOverviewOf(id, collection) {
    const drawNote = function (figures) {
      const note = !figures.count
        ? t('count.none')
        : figures.single
        ? t('collection.overview.note.' + id, { collections: figures.collections, held: figures.held, n: figures.count, single: figures.single })
        : t('collection.overview.noteAll.' + id, { collections: figures.collections, n: figures.count });
      head.textContent = '';
      head.append(el('p', { class: 'hint', text: note }));
    };
    const head = el('div');
    panel.append(head);
    if (!timeline.enabled) drawNote(collection);
    // Farm heritage is also listed by way of farming, and heritage by kind of food, each on an
    // overview of its own.
    if (id === 'farm' && COLLECTIONS.farming) panel.append(el('p', { class: 'hint' }, ...withNode('collection.overview.farming.link', {}, collectionLink('farming'))));
    if (id === 'heritage' && COLLECTIONS.kind && COLLECTIONS.farming) {
      // Two links in one sentence: the text is split where each goes.
      const [before, rest] = t('collection.overview.heritage.link', { kinds: '\u0000', farming: '\u0001' }).split('\u0000');
      const [between, after] = rest.split('\u0001');
      panel.append(el('p', { class: 'hint' }, before, collectionLink('kind'), between, collectionLink('farming'), after));
    }
    const more = el('div', null, el('p', { class: 'hint', text: t('common.loading') }));
    panel.append(more);
    const src = section(t('sources.title'), null);
    src.append(sourceList(collection.sources));
    panel.append(src);

    loadCollections().then(
      function (file) {
        const own = file[id];
        if (state.collection !== id || !more.isConnected || !own) return;
        more.textContent = '';
        // A collection's entries there at the chosen year (all with the time axis off).
        const membersAt = (cid) => file[cid].members.filter((member) => inCollectionAt(COLLECTIONS[cid], member));
        const rowsAt = (rows) => rows.filter((row) => (row.collection ? membersAt(row.collection).length : timeline.accepts(row)));
        // The entries a list of rows stands for, each once (an entry can be in two batches).
        const entriesOf = (rows) => new Set(rows.flatMap((row) => (row.collection ? membersAt(row.collection).map((member) => member.id) : [row.id])));
        if (timeline.enabled) {
          const rows = own.sections.flatMap((part) => rowsAt(part.rows));
          const held = entriesOf(rows.filter((row) => row.collection)).size;
          const single = rows.filter((row) => !row.collection).length;
          drawNote({ collections: rows.filter((row) => row.collection).length, held: held, single: single, count: held + single });
        }
        for (const part of own.sections) {
          const rows = rowsAt(part.rows);
          if (!rows.length) continue;
          const sec = section(t('collection.overview.section.' + part.key), entriesOf(rows).size);
          const list = el('ul', { class: 'records' });
          for (const row of rows) list.append(row.collection ? collectionRow(row.collection, membersAt(row.collection)) : overviewEntryRow(row));
          sec.append(list);
          more.append(sec);
        }
        // How many of this category's entries each international collection holds.
        const international = own.international
          .map((row) => ({ collection: row.collection, n: timeline.enabled ? membersAt(row.collection).filter((member) => member.id.startsWith(id + ':')).length : row.n }))
          .filter((row) => row.n);
        if (international.length) {
          const sec = section(t('collection.overview.international'), null);
          const list = el('ul', { class: 'records' });
          for (const row of international) {
            const link = collectionLink(row.collection);
            link.className = 'rec';
            list.append(el('li', null, link, el('span', { class: 'meta', text: t('collection.overview.alsoIn', { n: row.n }) })));
          }
          sec.append(list);
          more.append(sec);
        }
      },
      function (error) {
        console.warn(error.message);
        if (more.isConnected) more.textContent = '';
      }
    );
  }

  // The overviews' rows of buttons show their first line, fading out at its right end under an
  // arrow, as a folded list has, that opens the other lines and closes them again; as it was last put, for the
  // page's life. Until then, a row whose pressed buttons would be folded away (an address with a
  // filter) starts open. Each time the panel's width changes, the line is found again.
  const picksOpen = new Map(); // 'kind' or 'farming' -> true or false, once its arrow is clicked

  /**
   * A row of buttons for an overview (`key`), named `label` for screen readers: `all` ("All"), a
   * thin line, then the buttons the caller adds to its `row`. Call its `lay()` once they are in.
   */
  function pickRow(key, label, all) {
    const row = el('div', { class: 'family-picks', role: 'group', 'aria-label': label, id: 'picks-' + key }, all, el('span', { class: 'family-sep', 'aria-hidden': 'true' }));
    const arrow = el('button', { type: 'button', class: 'picks-more', 'aria-controls': row.id });
    const bar = el('div', { class: 'picks-bar' }, row, arrow);
    let open = picksOpen.get(key); // undefined until the row is first laid out
    const lay = () => {
      const items = Array.from(row.children);
      for (const x of items) {
        x.hidden = false;
        x.inert = false;
      }
      // The arrow lies over the first line's right end, open or folded, so the lines are the same.
      row.classList.remove('is-clipped');
      const top = items[0].offsetTop;
      // Half a button down is the next line (the thin line after "All" sits a little lower).
      const beyond = items.filter((x) => x.offsetTop > top + items[0].offsetHeight / 2);
      arrow.hidden = !beyond.length;
      if (open === undefined && beyond.length) open = beyond.some((x) => x.getAttribute('aria-pressed') === 'true');
      // Folded, the line runs on into the next button, which fades out under the arrow and takes
      // no clicks; the rest are hidden.
      row.classList.toggle('is-clipped', Boolean(!open && beyond.length));
      beyond.forEach((x, i) => {
        x.hidden = !open && i > 0;
        x.inert = !open && i === 0;
      });
      const name = t(open ? 'picks.collapse' : 'picks.expand');
      arrow.setAttribute('aria-expanded', String(Boolean(open)));
      arrow.setAttribute('aria-label', name);
      arrow.title = name;
    };
    arrow.addEventListener('click', function () {
      open = !open;
      picksOpen.set(key, open);
      lay();
    });
    let width = null;
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(function (entries, observer) {
        if (!bar.isConnected) return observer.disconnect(); // the panel was drawn again
        const w = entries[0].contentRect.width;
        if (w === width) return;
        width = w;
        if (w) lay(); // not while the panel is not shown
      }).observe(bar);
    }
    bar.row = row;
    bar.lay = lay;
    return bar;
  }

  /**
   * The overview of a sort (SORTS): of kinds (overview=kind) or of ways of farming
   * (overview=farming). Each family (sector), folded, with how many entries it has, opens to its
   * members, each a link to its page with its count. An entry of several members counts in each,
   * and once in a family. With the time axis on, the figures are those at the chosen year, and
   * members and families with no entries then are left out.
   *
   * Above the folds, a row of buttons, one per family, opens and closes them without scrolling:
   * a button is pressed while its family is open, and its fold follows it, as it follows the
   * fold; an open family is a chosen one, its entries in colour on the map and the rest grey.
   * "All" comes first, pressed while no family is open, standing for every family. Clicking it
   * closes them all; clicking it while pressed lets it go, and with nothing chosen the map shows
   * every entry in its own colour (filterOff). A pressed button keeps its width (see the styles),
   * so the row never wraps anew. The row folds to its first line (pickRow).
   */
  function renderSortOverview(sort, collection) {
    const { familyOf, pages } = SORTS[sort];
    const open = chosen[sort];
    const at = sortAtYear(sort);
    const memberCount = (member) => (at ? at.members.get(member) || 0 : collection.members[member]);
    const familyCount = (family) => (at ? at.families.get(family) || 0 : collection.families[family]);
    const members = Object.keys(collection.members).filter(memberCount);
    const families = Object.keys(collection.families).filter(familyCount);
    const note = { n: at ? at.count : collection.count, members: members.length, families: families.length };
    panel.append(el('p', { class: 'hint', text: t('collection.overview.note.' + sort, note) }));
    panel.append(el('p', { class: 'hint', text: t('collection.map.' + sort + '.overview') }));
    const tick = () => {
      const svg = svgEl('svg', { class: 'tick', viewBox: '0 0 12 12', 'aria-hidden': 'true' });
      svg.append(svgEl('path', { d: 'M2.5 6.4l2.4 2.4 4.6-5' }));
      return svg;
    };
    const pick = (text, title) => el('button', { type: 'button', class: 'family-pick', title: title }, tick(), el('span', { text: text }));
    const parts = new Map(); // family -> its button in the row, its fold's button and its fold
    const all = pick(t(sort + '.families.all'));
    // Shows each family's state, open or not, on its button, its fold and "All".
    const show = () => {
      for (const [family, part] of parts) {
        const isOpen = open.families.has(family);
        part.pick.setAttribute('aria-pressed', String(isOpen));
        part.fold.setAttribute('aria-expanded', String(isOpen));
        part.body.hidden = !isOpen;
      }
      all.setAttribute('aria-pressed', String(!open.families.size && !open.members.size && !filterOff.has(sort)));
    };
    const changed = () => {
      show();
      syncFamilies();
      syncUrl();
    };
    const toggle = (family) => {
      filterOff.delete(sort);
      if (open.families.has(family)) open.families.delete(family);
      else {
        open.families.add(family);
        for (const member of open.members) if (familyOf[member] === family) open.members.delete(member);
      }
      changed();
    };
    all.addEventListener('click', function () {
      if (!open.families.size && !open.members.size) {
        if (filterOff.has(sort)) filterOff.delete(sort);
        else filterOff.add(sort);
      }
      open.families.clear();
      open.members.clear();
      changed();
    });
    const picks = pickRow(sort, t(sort + '.families.label'), all);
    panel.append(picks);
    for (const family of families) {
      const body = el('div', { class: 'fold-body', id: 'fold-' + sort + '-' + family });
      const button = el(
        'button',
        { type: 'button', class: 'fold', 'aria-controls': body.id },
        el('span', { class: 'fold-title', text: t(sort + '.family.' + family) }),
        el('span', { class: 'count', text: String(familyCount(family)) })
      );
      button.addEventListener('click', function () {
        toggle(family);
      });
      const chip = pick(t(sort + '.family.' + family + '.short'), t(sort + '.family.' + family));
      chip.addEventListener('click', function () {
        toggle(family);
      });
      picks.row.append(chip);
      parts.set(family, { pick: chip, fold: button, body: body });
      const list = el('ul', { class: 'records' });
      for (const member of members) {
        if (familyOf[member] !== family) continue;
        const link = collectionLink(pages.get(member));
        link.className = 'rec';
        list.append(el('li', null, link, el('span', { class: 'meta', text: t('collection.overview.entries', { n: memberCount(member) }) })));
      }
      body.append(list);
      panel.append(el('section', { class: 'panel-section is-foldable' }, el('h3', null, button), body));
    }
    show();
    picks.lay();
  }

  /** A link to a kind's page, named by the kind, with how many entries it has on hover. */
  function kindLink(kind) {
    const id = KIND_PAGES.get(kind);
    if (!id) return el('span', { text: t('kind.' + kind) });
    const link = collectionLink(id);
    link.title = t('item.kind.link', { name: t('kind.' + kind), n: COLLECTIONS[id].count });
    return link;
  }

  /** A link to a way of farming's page, named by the way, with how many entries it has on hover. */
  function farmingWayLink(farmingWay) {
    const id = FARMING_PAGES.get(farmingWay);
    const link = collectionLink(id);
    link.title = t('item.farming.link', { name: t('farming.' + farmingWay), n: COLLECTIONS[id].count });
    return link;
  }

  /**
   * A collection on an overview: its name, then its number or year, and how many entries:
   * `members`, those there at the chosen year.
   */
  function collectionRow(cid, members) {
    const collection = COLLECTIONS[cid];
    const link = collectionLink(cid);
    link.className = 'rec';
    // A register item's kind; where its entries differ, their family, or else their kinds, most
    // entries first.
    const kindText = collection.family ? t('kind.family.' + collection.family) : sortOf(collection);
    const meta = [collection.number || (collection.batch ? String(collection.year) : ''), kindText, t('collection.overview.entries', { n: members.length })];
    // A register item wholly in an element carries its tag; a batch, partly on a list, says how
    // many of its entries are on it.
    const tags = collection.number ? listTags(collection) : [];
    if (collection.batch) {
      const onList = new Map();
      for (const member of members) {
        for (const x of listsAt(member)) onList.set(x.list, (onList.get(x.list) || 0) + 1);
      }
      for (const [list, n] of onList) meta.push(t('collection.overview.tagged', { n: n, tag: bilingual(list.tag) }));
    }
    return el('li', null, el('span', null, link, ...tags), el('span', { class: 'meta', text: meta.filter(Boolean).join(' · ') }));
  }

  /** An entry in none of its category's collections, on an overview: its number, place and year. */
  function overviewEntryRow(member) {
    const province = provinceById.get(member.region);
    // In the English interface a place from a Traditional source is written as there.
    const where = (province ? TEXT.writtenAs(province.id, 'name', province.name) : '') + (member.where || '');
    return el(
      'li',
      { lang: NAMES_TAG },
      el('button', { type: 'button', class: 'rec', title: t('record.show'), onclick: () => openMember(member) }, member.title, ...listTags(member)),
      // The kind is in the interface's language, the rest of the line in the names'.
      el('span', { class: 'meta' }, ...[member.number, sortOf(member) ? el('span', { lang: TEXT.tag, text: sortOf(member) }) : null, where, member.since ? String(member.since) : null]
        .filter(Boolean)
        .flatMap((part, i) => (i ? [' · ', part] : [part])))
    );
  }

  function renderOverview() {
    panel.textContent = '';
    panel.append(el('h2', { text: t('overview.title') }));
    panel.append(
      el('p', {
        class: 'lede',
        text: t('overview.lede'),
      })
    );
    const stats = el('ul', { class: 'stats' });
    // The kinds of food and the ways of farming first, each opening its overview, then the
    // categories. With the time axis on, the kinds and ways with entries at the chosen year.
    const overviews = [
      ['kind', () => sortSize('kind'), (n) => t('kinds.stat', { n: n }), t('kinds.title')],
      ['farming', () => sortSize('farming'), (n) => t('farming.stat', { n: n }), t('farming.title')],
    ];
    for (const [id, counted, label, name] of overviews) {
      if (!COLLECTIONS[id]) continue;
      const link = collectionLink(id);
      link.className = 'stat-link';
      link.removeAttribute('lang');
      link.textContent = '';
      link.title = t('collection.overview.of', { name: name });
      const count = counted();
      link.append(el('strong', { text: String(count) }), el('span', { text: label(count) }), chevronIcon());
      stats.append(el('li', { class: 'has-link' }, link));
    }
    // Same names and the same order as the legend.
    for (const key of LAYERS.map((layer) => layer.key)) {
      const count = nationalCount(key);
      const body = [el('strong', { text: String(count) }), el('span', { text: t('layer.' + key + '.stat', { n: count }) })];
      // A category with an overview opens it. The block looks like the others until it is
      // hovered or focused; on screens without hover a chevron says it can be opened.
      const layer = LAYERS.find((one) => one.key === key);
      if (layer && COLLECTIONS[layer.key] && COLLECTIONS[layer.key].overview) {
        const link = collectionLink(layer.key);
        link.className = 'stat-link';
        link.removeAttribute('lang');
        link.textContent = '';
        link.title = t('collection.overview.of', { name: layer.label });
        link.append(...body, chevronIcon());
        stats.append(el('li', { class: 'has-link' }, link));
      } else stats.append(el('li', null, ...body));
    }
    panel.append(stats);
    // GI products that are also Agri-GIs are in both figures above, so the two do not add up.
    const dual = provinces.reduce((n, p) => n + dualOf(p), 0);
    if (dual) panel.append(el('p', { class: 'hint', text: t('overview.dual', { gi: nationalCount('products'), dual: dual }) }));

    const metric = currentMetric();
    if (metric) {
      const sec = section(t('overview.metric.title', { food: foodName(metric.column), year: DATA.indicators.year }), null);
      sec.append(el('p', { class: 'hint', text: t('overview.metric.hint', { v: formatNumber(metric.national) }) }));
      const table = el('table', { class: 'rank' });
      const body = el('tbody');
      const ranked = provinces.filter((p) => metric.values.has(p.id)).sort((a, b) => metric.values.get(b.id) - metric.values.get(a.id));
      ranked.forEach(function (p, i) {
        body.append(
          el(
            'tr',
            null,
            el('td', { class: 'num', text: String(i + 1) }),
            el('td', null, el('button', { type: 'button', class: 'rec', text: fullName(p), onclick: () => selectRegion(p.id, { fly: true }) })),
            el('td', { class: 'num', text: formatNumber(metric.values.get(p.id)) })
          )
        );
      });
      table.append(body);
      sec.append(table);
      panel.append(sec);
    }

    const recognition = recognitionHome();
    if (recognition) panel.append(recognition);

    // The mainland, Hong Kong, Macau and Taiwan side by side, from one food balance sheet.
    const fao = DATA.supply.compared;
    const eat = section(t('eat.title'), null);
    eat.append(el('p', { class: 'hint', text: t('supply.compare.hint', { year: fao.year }) }));
    eat.append(supplyTable(fao, supplyAreas(fao), false));
    eat.append(el('p', { class: 'hint', text: t('supply.compare.note') }));
    panel.append(eat);

    // The terms readers mix up (GI products, Agri-GIs, GI trademarks, the two heritage lists), and
    // which office ran each system when.
    const terms = section(t('terms.title'), null);
    const list = el('dl', { class: 'terms' });
    for (const key of ['heritage', 'farm', 'gi', 'agi', 'mark']) {
      list.append(el('dt', { text: t('terms.' + key + '.term') }), el('dd', { class: 'hint', text: t('terms.' + key + '.text') }));
    }
    terms.append(list);
    terms.append(el('h4', { class: 'terms-sub', text: t('terms.offices.title') }));
    const offices = el('dl', { class: 'facts terms-years' });
    for (const year of ['1999', '2001', '2005', '2008', '2018', '2022', '2025']) {
      offices.append(el('dt', { text: year }), el('dd', { text: t('terms.offices.' + year) }));
    }
    terms.append(offices);
    panel.append(terms);

    const about = section(t('overview.about.title'), null);
    about.append(
      el('p', {
        class: 'hint',
        text: t('overview.about.text'),
      })
    );
    about.append(el('p', { class: 'hint', text: t('overview.about.disclaimer') }));
    about.append(
      el(
        'p',
        { class: 'hint' },
        t('overview.about.repo') + GAP,
        el('a', { href: CONFIG.repository, target: '_blank', rel: 'noopener', text: t('overview.about.repoLink') })
      )
    );
    panel.append(about);

    // Every source, in a section of its own, as on a place's panel and an entry's page; the long
    // series of notices are folded.
    const sources = section(t('sources.title'), null);
    sources.append(sourceList(Object.keys(DATA.works), true));
    panel.append(sources);
  }

  /** The places a unit divides into, each with the number of records there. */
  function placesSection(unit, province, records) {
    const sec = section(t('places.title'), unit.n);
    if (opens(unit) && !unit.kids) {
      sec.append(el('p', { class: 'hint', text: t('common.loading') }));
      return sec;
    }
    const parts = partsOf(unit);
    if (!parts.length) {
      sec.append(el('p', { class: 'hint', text: t('places.failed') }));
      return sec;
    }
    const counts = tallyOf(province);
    const list = el('ul', { class: 'places', lang: NAMES_TAG });
    for (const part of parts) {
      const n = counts.get(part.id) || 0;
      const name = el('span', { text: part.short });
      const count = el('span', { class: 'n', text: String(n) });
      // A place can be opened only if the page has its shape.
      const chip = units.has(part.id)
        ? el('button', { type: 'button', title: part.name, onclick: () => selectRegion(part.id, { fly: true }) }, name, count)
        : el('span', { title: part.name }, name, count);
      list.append(el('li', { class: n ? '' : 'is-empty' }, chip));
    }
    sec.append(list);
    const loose = records.filter((r) => (r.areas || []).every((area) => area === unit.id)).length;
    let note = t('places.note');
    if (loose) note += GAP + t('places.loose', { n: loose, place: unit.name });
    sec.append(el('p', { class: 'hint', text: note }));
    return sec;
  }

  /** The panel for a selected unit: a province, or a place inside one. */
  function renderPlace(unit) {
    const province = chainOf(unit.id)[0];
    const top = unit.depth === 1;
    const dishes = top ? recordsOf(unit.id, 'dishes') : [];
    const found = {};
    for (const layer of LAYERS) found[layer.key] = recordsIn(layer, unit);
    const all = LAYERS.flatMap((layer) => found[layer.key]);
    placeCount = all.length;

    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    if (!top) {
      const up = units.get(unit.parent);
      title.append(backLine(fullName(up), () => selectRegion(up.id, { fly: true })));
    }
    title.append(el('h2', null, el('span', { lang: NAMES_TAG, text: unit.name }), unit.en && !CHINESE ? el('span', { class: 'en', text: englishName(unit.en, unit.tag) }) : null));
    if (unitKind(unit.kind)) title.append(el('p', { class: 'kind', text: unitKind(unit.kind) }));
    panel.append(
      el('div', { class: 'panel-head' }, title, el('button', { type: 'button', class: 'close', 'aria-label': t('place.close'), title: t('tip.key', { label: t('place.close'), key: 'X' }), onclick: closePlace }, crossIcon()))
    );

    if (!store.has(province.id)) {
      // The province's records are still on their way. The panel is drawn again when they arrive.
      panel.append(el('p', { class: 'lede', text: province.noRecords ? t('place.failed', { place: province.name }) : t('common.loading') }));
      return;
    }

    if (unit.n) panel.append(placesSection(unit, province, all));
    if (!top && !all.length) panel.append(el('p', { class: 'lede', text: t('place.empty', { place: unit.name }) }));

    // Each list of entries folds under its heading.
    if (dishes.length) {
      const sec = foldSection('dishes', DISHES.label, dishes.length);
      const list = el('ul', { class: 'chips', lang: NAMES_TAG });
      for (const d of dishes) list.append(el('li', null, el('button', { type: 'button', class: 'rec', text: d.title, onclick: () => openItem(d.id, { fly: false }) })));
      sec.body.append(list);
      sec.body.append(el('p', { class: 'hint', text: t('dishes.hint') }));
      panel.append(sec);
    }

    // The dot categories follow, in the same order as the switches and the legend.
    for (const layer of LAYERS) {
      const records = found[layer.key];
      if (!records.length) continue;
      const sec = foldSection(layer.key, layer.label, records.length);
      // Agri-GIs that are also GI products are listed with the products, so the Agri-GI list says
      // how the place's Agri-GIs divide, as the legend counts both.
      const dual = layer.key === 'agi' ? found.products.filter(dualAt).length : 0;
      if (dual) sec.body.append(el('p', { class: 'hint lead-hint', text: t('agi.split', { all: records.length + dual, only: records.length, dual: dual }) }));
      // A category's note on where its entries come from (products, Agri-GIs) comes before the
      // entries, after the Agri-GIs' count.
      if (TEXT.has(layer.key + '.hint')) sec.body.append(el('p', { class: 'hint lead-hint', text: t(layer.key + '.hint') }));
      const list = el('ul', { class: 'records', lang: NAMES_TAG });
      for (const r of records) list.append(recordButton(r, detailLine(r, layer, { top: unit.id })));
      sec.body.append(list);
      panel.append(sec);
    }

    const row = top ? DATA.indicators.rows[unit.id] : null;
    if (top) {
      const eat = section(t('eat.title'), null);
      if (row) {
        eat.append(el('p', { class: 'hint', text: t('eat.hint', { year: DATA.indicators.year }) }));
        const table = el('table', { class: 'eat' });
        table.append(el('thead', null, el('tr', null, el('th', { text: t('eat.food') }), el('th', { class: 'num', text: columnName(unit) }), el('th', { class: 'num', text: t('eat.national') }), el('th', { class: 'num', text: t('eat.difference') }))));
        const body = el('tbody');
        DATA.indicators.columns.forEach(function (c, i) {
          const national = DATA.indicators.national[i];
          const diff = national ? Math.round(((row[i] - national) / national) * 100) : 0;
          const tr = el(
            'tr',
            { class: (c.partOf ? 'sub ' : '') + (c.key === state.metric ? 'is-metric' : '') },
            el('td', null, el('button', { type: 'button', class: 'rec', text: foodName(c), title: t('eat.shade'), onclick: () => setMetric(c.key) })),
            el('td', { class: 'num', text: formatNumber(row[i]) }),
            el('td', { class: 'num muted', text: formatNumber(national) }),
            el('td', { class: 'num', text: (diff > 0 ? '+' : diff < 0 ? '−' : '') + Math.abs(diff) + '%' })
          );
          body.append(tr);
        });
        table.append(body);
        eat.append(table);
      } else if (DATA.supply.taiwan.areas[unit.id]) {
        // Taiwan: its own food balance sheet.
        const own = DATA.supply.taiwan;
        eat.append(el('p', { class: 'hint', text: t('supply.taiwan.hint', { year: own.year }) }));
        eat.append(supplyTable(own, [{ key: unit.id, label: t('supply.kg') }], false));
        eat.append(el('p', { class: 'hint', text: t('supply.taiwan.note', { year: own.year }) }));
        eat.append(sourceList(own.refs.map((ref) => ref.w)));
      } else if (DATA.supply.compared.areas[unit.id]) {
        // Hong Kong and Macau: FAO's sheet, beside the mainland's figure from the same sheet.
        const fao = DATA.supply.compared;
        eat.append(el('p', { class: 'hint', text: t('supply.hint', { year: fao.year }) }));
        eat.append(supplyTable(fao, [{ key: unit.id, label: columnName(unit) }, { key: 'mainland', label: t('supply.mainland') }], true));
        eat.append(el('p', { class: 'hint', text: t('supply.note') }));
        eat.append(sourceList(fao.refs.map((ref) => ref.w)));
      } else {
        eat.append(el('p', { class: 'hint', text: t('eat.missing', { place: CHINESE ? unit.name : unit.en }) }));
      }
      panel.append(eat);
    } else {
      // What is recorded for a wider place applies here too, and is one step away.
      const up = units.get(unit.parent);
      if (up.depth > 1) {
        let wide = 0;
        for (const layer of LAYERS) wide += recordsIn(layer, up).filter((r) => (r.areas || []).indexOf(up.id) !== -1).length;
        if (wide) {
          panel.append(
            el(
              'p',
              { class: 'hint aside' },
              t('places.loose', { n: wide, place: up.name }) + GAP,
              el('button', { type: 'button', class: 'rec', text: t('place.see', { place: up.name }), onclick: () => selectRegion(up.id, { fly: true }) })
            )
          );
        }
      }
      // Dishes and the eating table are recorded for whole provinces only.
      panel.append(
        el(
          'p',
          { class: 'hint aside' },
          t('place.whole', { place: province.name }) + GAP,
          el('button', { type: 'button', class: 'rec', text: t('place.see', { place: fullName(province) }), onclick: () => selectRegion(province.id, { fly: true }) })
        )
      );
    }

    const src = section(t('sources.title'), null);
    src.append(sourceList(worksFor(dishes.concat(all), row ? ['nbs-yearbook-2025'] : [])));
    if (dishes.length || all.length || row) panel.append(src);
  }

  // ---------- an entry's own page ----------
  //
  // The page is a run of parts, each drawn only when the entry has something for it, so a new
  // part (a picture, a season) is one more block here and one more field in the data. An
  // introduction is already provided for: data/intros.json, which the build puts in the
  // province's file of details.

  const RELATED_SHOWN = 10;

  /** The places an entry belongs to, as buttons that open them. */
  function placeButtons(record) {
    const holder = el('span', { class: 'places', lang: NAMES_TAG });
    const province = provinceById.get(record.region);
    const add = (id, text) => holder.append(el('button', { type: 'button', class: 'rec', text: text, onclick: () => selectRegion(id, { fly: true }) }));
    for (const area of record.areas || []) {
      const text = area === record.region ? '' : pathBelow(area, record.region);
      if (text) add(area, text);
    }
    if (!holder.childNodes.length) add(province.id, fullName(province));
    return holder;
  }

  /** What to say about an entry's dot, where it is not simply the position its source gives. */
  function dotNote(entry) {
    const r = entry.record;
    if (!entry.layer) return '';
    if (r.parts) {
      if (!r.parts.every((part) => part.coord && part.approx)) return '';
      // Places listed together, in one line under "Places", share one dot.
      return r.parts.every((part) => (part.areas || []).length === 1) ? t('item.dot.parts') : t('item.dot.lines', { label: t('item.places') });
    }
    if (!r.coord) return t('item.dot.wide', { place: fullName(provinceById.get(r.region), true) });
    if (r.toward) {
      const named = place(r.toward);
      if (named) return t('item.dot.toward', { place: fullName(named, true) });
    }
    if (r.pulled) return t('item.dot.pulled');
    if (r.unused) return t('item.dot.unused');
    return r.approx ? t('item.dot.centre') : '';
  }

  // The lists shown in full by "and 12 more", as the entry's id and the list's key, so that a list
  // is still whole when its page is drawn again. Forgotten on a reload.
  const wholeLists = new Set();

  /**
   * A list of other entries under a heading with their number: the first few, and a button that
   * adds the rest. `key` names the list among those of the entry's page.
   */
  function relatedSection(key, title, records, metaOf) {
    const sec = section(title, records.length);
    const list = el('ul', { class: 'records', lang: NAMES_TAG });
    const add = (some) => list.append(...some.map((r) => recordButton(r, metaOf(r))));
    const id = state.item + ' ' + key;
    const rest = wholeLists.has(id) ? [] : records.slice(RELATED_SHOWN);
    add(records.slice(0, records.length - rest.length));
    sec.append(list);
    if (rest.length) {
      const more = el('p', { class: 'hint' });
      const button = el('button', { type: 'button', class: 'rec', text: t('item.more', { n: rest.length }) });
      button.addEventListener('click', function () {
        wholeLists.add(id);
        add(rest);
        more.remove();
        // The button is gone, so a keyboard goes on from the first entry it added.
        list.children[RELATED_SHOWN].querySelector('button').focus({ preventScroll: true });
      });
      more.append(button);
      sec.append(more);
    }
    return sec;
  }

  /** The year the lists show for an entry, for sorting: those without one go last. */
  const listedYear = (x) => x.earlier || x.since || 9999;

  /**
   * The lists of others of an entry's category in its province, leaving out those already
   * `shown`: those of the same kind, earliest first, then the rest of the kind's family, kind by
   * kind; for an entry with ways of farming, the same with its ways and their sectors; for a dish,
   * the other dishes.
   */
  function alikeSections(r, layer, own, shown) {
    const others = (layer ? inCategory(own, layer.key) : own.dishes).filter((x) => x !== r && !shown.has(x));
    const place = regionName(r.region);
    const byYear = (a, b) => listedYear(a) - listedYear(b);
    // A list, if it has entries; `named` says whether an entry's line names its kinds or ways.
    const list = (key, title, records, named) => (records.length ? [relatedSection(key, title, records, (x) => detailLine(x, layer, { top: x.region, kind: named(x) }))] : []);
    const never = () => false;
    if (!layer) return list('dishes', t('item.alike.dishes', { place: place }), others, never);
    // Kinds of food, or ways of farming: `mine` are the entry's, `of` gives another entry's,
    // `familyOf` the family (sector) of each, in the order of the list.
    const farming = farmed(r);
    const mine = farming ? r.farmingWays : r.kinds || [];
    const of = farming ? (x) => x.farmingWays : (x) => x.kinds;
    const familyOf = farming ? DATA.farmingFamilies : DATA.kindFamilies;
    const candidates = others.filter((x) => (farming ? farmed(x) : !farmed(x) && (x.kinds || []).length));
    const isSame = (x) => of(x).some((one) => mine.indexOf(one) !== -1);
    const families = Array.from(new Set(mine.map((one) => familyOf[one])));
    // Where an entry goes in the family: the place, in the list's order, of its first kind there.
    const order = Object.keys(familyOf).filter((one) => families.indexOf(familyOf[one]) !== -1);
    const placeOf = (x) => order.indexOf(of(x).find((one) => order.indexOf(one) !== -1));
    const rest = candidates.filter((x) => !isSame(x) && placeOf(x) !== -1).sort((a, b) => placeOf(a) - placeOf(b) || byYear(a, b));
    const family = families.map((one) => t((farming ? 'farming' : 'kind') + '.entries.' + one)).join(CHINESE ? '、' : ' & ');
    const same = farming ? list('farming', t('item.alike.farming', { place: place }), candidates.filter(isSame).sort(byYear), (x) => mine.length > 1 || of(x).length > 1)
      : list('kind', t('item.alike', { place: place }), candidates.filter(isSame).sort(byYear), (x) => mine.length > 1 || of(x).length > 1);
    return [
      // Kinds (ways) are named only where an entry has several, to show which of them is shared.
      ...same,
      ...list('family', t('item.alike.family', { family: family, place: place }), rest, () => true),
    ];
  }

  // How an entry's English name stands: the name its source gives the entry; built on part, the
  // official English name of what the entry is about; or not official.
  const ENGLISH_KINDS = { official: 'item.english.official', partial: 'item.english.partial', translated: 'item.english.translated' };

  /**
   * The row of an entry's or a register item's English name, as [label, value], or null where the
   * interface shows none. The English interface shows every one, with how it stands; the Chinese
   * ones show an official name alone, under a label that says so.
   */
  function englishFact(english) {
    if (!english || (CHINESE && english.kind !== 'official')) return null;
    const value = CHINESE
      ? el('dd', { lang: 'en', text: english.en })
      : el('dd', null, el('span', { text: english.en }), el('span', { class: 'english-kind', text: t(ENGLISH_KINDS[english.kind], { part: english.part }) }));
    return [el('dt', { text: t(CHINESE ? 'item.english.officialName' : 'item.english') }), value];
  }

  function renderItem(entry, from) {
    const r = entry.record;
    const layer = entry.layer;
    const own = store.get(r.region);
    const category = layer ? layer.one : DISHES.one;
    const kind = sortOf(r);

    // Back to the place it is shown at, or to the collection's page it was opened from.
    const opener = entryFromCollection();
    const back = opener ? collectionName(COLLECTIONS[opener.collection]) : fullName(from);
    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    title.append(backLine(back, closeItem));
    title.append(el('h2', null, el('span', { lang: NAMES_TAG, text: r.title }), ...listTags(r, true)));
    // Each kind of food is a link to its page, and so is a way of farming.
    const kinds = !farmed(r) && (r.kinds || []).filter((one) => KIND_PAGES.has(one));
    const farmingWays = (r.farmingWays || []).filter((one) => FARMING_PAGES.has(one));
    if (kinds && kinds.length) title.append(el('p', { class: 'kind' }, category + ' · ', ...joinKinds(kinds.map(kindLink))));
    else if (farmingWays.length) title.append(el('p', { class: 'kind' }, category + ' · ', ...joinKinds(farmingWays.map(farmingWayLink))));
    else title.append(el('p', { class: 'kind', text: kind ? category + ' · ' + kind : category }));
    panel.append(
      el('div', { class: 'panel-head' }, title, el('button', { type: 'button', class: 'close', 'aria-label': t('back.to', { place: back }), title: t('tip.key', { label: t('back.to', { place: back }), key: 'X' }), onclick: closeItem }, crossIcon()))
    );

    // An introduction, when one has been written. It arrives with the details below.
    const intro = el('div');
    panel.append(intro);

    const facts = el('dl', { class: 'facts' });
    const fact = function (label, value) {
      if (value == null || value === '') return;
      facts.append(el('dt', { text: label }), typeof value === 'string' ? el('dd', { lang: NAMES_TAG, text: value }) : el('dd', null, value));
    };
    // An entry with several places names each on a line of its own, with what differs between
    // them: the year or batch when they differ.
    const parts = r.parts || [r];
    const same = (key) => new Set(parts.map((part) => part[key])).size === 1;
    const year = same('since') ? r.since || r.listed : null;
    // A product leads with the first year it was protected, by its notice, a notice its notice
    // replaces or an agricultural product geographical indication (AGI) it is; the year of its own
    // notice follows where that is later. The AGI rows go between the two when the details arrive.
    let agiAfter = null;
    if (year && layer && layer.key === 'products') {
      fact(t('item.first'), String(r.earlier || year));
      // The name an earlier notice gave it, where a later notice renamed it, with that notice's year.
      for (const [name, then] of r.earlier_names || []) {
        fact(t('item.formerName'), el('span', null, ...withNode('item.formerName.value', { year: then }, el('span', { lang: NAMES_TAG, text: name }))));
      }
      agiAfter = facts.lastElementChild;
      if (r.earlier) fact(t('item.since.products'), String(year));
    } else if (year && layer && layer.key === 'agi') {
      fact(t('item.agi.year'), String(year));
      fact(t('item.agi.no'), r.no);
    } else if (year) fact(t('item.since'), String(year));
    // A product protected under an earlier scheme than geographical indication products.
    if (r.scheme) fact(t('item.scheme'), el('span', { text: t('item.scheme.' + r.scheme) }));
    if (layer && layer.key === 'heritage') fact(t('item.register'), levelName(r) || t('item.level.national'));
    if (r.batch && same('batch')) {
      // The batch opens its page, as a register number does.
      const batch = COLLECTIONS['farm:' + r.batch];
      if (batch) {
        const link = collectionLink('farm:' + r.batch);
        link.className = 'rec';
        link.removeAttribute('lang');
        link.textContent = t('item.batch.value', { n: r.batch });
        link.title = t('item.batch.link', { name: collectionName(batch), n: batch.count });
        fact(t('item.batch'), link);
      } else fact(t('item.batch'), t('item.batch.value', { n: r.batch }));
    }
    if (r.parts) {
      const list = el('ul', { class: 'plain parts' });
      for (const part of r.parts) {
        const more = [same('since') ? '' : part.since, same('batch') || !part.batch ? '' : t('item.batch.value', { n: part.batch })];
        const line = el('li', null, placeButtons(part));
        if (more.some(Boolean)) line.append(el('span', { class: 'meta', lang: NAMES_TAG, text: more.filter(Boolean).join(' · ') }));
        list.append(line);
      }
      fact(t('item.places'), list);
      // Every place or organisation it is filed under, in the order of the places above.
      fact(t('item.filed'), Array.from(new Set(r.parts.filter((part) => part.place).map((part) => part.place))).join('、'));
    } else {
      fact(t('item.place'), placeButtons(r));
      if (r.place) fact(t('item.filed'), r.place);
    }
    // What it produces, when that has been filled in; it is empty for every entry so far.
    if (farmed(r) && (r.kinds || []).length) fact(t('item.produces'), el('span', { text: kindNames(r.kinds) }));
    if (r.applicant) fact(t(r.id.indexOf('tw-mark:') === 0 ? 'item.holder' : 'item.applicant'), r.applicant);
    if (r.holder) fact(t('item.agi.holder'), r.holder);
    const written = sourceNames.get(r.id);
    // Shown where the source's wording is not what the page shows: a Traditional name in an
    // interface that writes Simplified.
    if (ownScript.has(r.id) && written !== r.title) facts.append(el('dt', { text: t('item.own') }), el('dd', { text: written }));
    // Where in its source; a national register item's number opens the item's page, where the
    // item has one (two or more entries on the map). The item's id is the start of the entry's.
    const locs = (r.refs || []).filter((ref) => ref.loc);
    if (locs.length) {
      const itemId = r.id.split(':').slice(0, 2).join(':');
      const nodes = locs.map(function (ref) {
        const item = COLLECTIONS[itemId] && COLLECTIONS[itemId].number === ref.loc ? itemId : null;
        if (!item) return ref.loc;
        const link = collectionLink(item);
        link.textContent = ref.loc;
        link.className = 'rec'; // as the places beside it
        link.title = t('item.loc.item', { name: COLLECTIONS[item].zh, n: COLLECTIONS[item].count });
        return link;
      });
      const value = el('span', { lang: NAMES_TAG });
      nodes.forEach((node, i) => value.append(...(i ? ['；', node] : [node])));
      fact(t('item.loc'), value);
    }
    panel.append(facts);

    // An entry taken from a source that is not official says so.
    if ((r.refs || []).some((ref) => (DATA.works[ref.w] || {}).kind === 'aggregator')) panel.append(el('p', { class: 'hint', text: t('item.aggregator') }));
    if (layer && layer.key === 'agi') panel.append(el('p', { class: 'hint', text: t('item.agi.alone', { year: r.since }) }));
    // A register item listed in several provinces is an entry in each; each links to the others.
    if (r.elsewhere) {
      const links = r.elsewhere.map((one) => partnerLink(one.id, { region: one.region }, fullName(provinceById.get(one.region), true)));
      panel.append(el('p', { class: 'hint elsewhere' }, ...withNode('item.elsewhere', {}, joinNodes(links))));
    }
    const note = dotNote(entry);
    if (note) panel.append(el('p', { class: 'hint', text: note }));
    const recognition = recognitionSection(r);
    if (recognition) panel.append(recognition);

    // The place is named in a list's line only for an entry that is not in exactly the places of
    // this one.
    const placesOf = (x) => (x.areas || []).slice().sort().join();
    const samePlaces = (x) => placesOf(x) === placesOf(r);
    // Entries related to this one (data/related.json), all in its province: the same food, one
    // within the other, one made from the other or from its breed, a dish or technique that uses
    // it. What the other entry is to this one (its role, set by the build) leads its line, then
    // its category. The lists below leave them out.
    const related = [];
    for (const [id, role] of r.related || []) {
      const other = LAYERS.find((one) => own[one.key].some((x) => x.id === id));
      const x = other ? own[other.key].find((one) => one.id === id) : own.dishes.find((one) => one.id === id);
      if (x && (!other || timeline.accepts(x))) related.push({ record: x, layer: other || null, role: role });
    }
    const shown = new Set(related.map((x) => x.record));
    if (related.length) {
      const lines = new Map(related.map((x) => [x.record, detailLine(x.record, x.layer, { lead: t('item.related.' + x.role) + ' · ' + (x.layer ? layerAt(x.record, x.layer).one : DISHES.one), top: samePlaces(x.record) ? null : r.region })]));
      panel.append(relatedSection('related', t('item.related'), related.map((x) => x.record), (x) => lines.get(x)));
    }

    // Other entries in the same places.
    const here = (r.areas || []).filter((area) => area !== r.region);
    if (layer && here.length) {
      const near = [];
      for (const other of LAYERS) {
        for (const x of inCategory(own, other.key)) {
          if (x !== r && !shown.has(x) && (x.areas || []).some((area) => here.indexOf(area) !== -1)) near.push({ record: x, layer: other });
        }
      }
      // The category leads, as the list mixes them.
      const lines = new Map(near.map((x) => [x.record, detailLine(x.record, x.layer, { lead: x.layer.one, top: samePlaces(x.record) ? null : r.region })]));
      if (near.length) panel.append(relatedSection('near', t('item.near', { place: whereText(r, r.region) }), near.map((x) => x.record), (x) => lines.get(x)));
    }
    panel.append(...alikeSections(r, layer, own, shown));

    const src = section(t('sources.title'), null);
    const sources = el('div');
    sources.append(sourceList(worksFor([r])));
    src.append(sources);
    panel.append(src);

    loadDetails(r.region).then(function (all) {
      const more = all[r.id];
      if (!more || state.item !== r.id || !facts.isConnected) return;
      const cited = worksFor(more.intro ? [r, more.intro] : [r]);
      if (more.intro) {
        const sec = section(t('item.intro'), null);
        sec.append(el('p', { class: 'lede', text: CHINESE ? more.intro.zh : more.intro.en }));
        intro.append(sec);
      }
      // The entry's English name at the head of its facts. The source of an official name, or of
      // the official part, joins the sources.
      const english = englishFact(more.english);
      if (english) {
        facts.prepend(...english);
        if (more.english.w && cited.indexOf(more.english.w) === -1) cited.push(more.english.w);
      }
      // Each AGI, as a shaded group under its heading: its number (and its name where that is not
      // the entry's), the year it was registered, the year CNIPA recognised it where it did, its
      // holder where that is not the applicant, and its area where the two offices protect it side
      // by side.
      if (more.agi && agiAfter && agiAfter.isConnected) {
        const rows = [];
        for (const agi of more.agi) {
          const group = el('div', { class: 'facts-group', role: 'group', 'aria-label': t('item.agi') },
            el('div', { class: 'facts-group-title', 'aria-hidden': 'true', text: t('item.agi') }));
          // Its own name, where the register writes it otherwise than the product's.
          if (agi.name) group.append(el('dt', { text: t('item.agi.name') }), el('dd', { lang: NAMES_TAG, text: agi.name }));
          const value = el('dd', null, el('span', { lang: NAMES_TAG, text: agi.no }));
          value.append(el('span', { class: 'english-kind', text: agi.converted ? t('item.agi.converted', { year: agi.year, notice: agi.notice || r.since }) : t('item.agi.registered', { year: agi.year }) }));
          group.append(el('dt', { text: t('item.agi.no') }), value);
          if (agi.holder && agi.holder !== r.applicant) group.append(el('dt', { text: t('item.agi.holder') }), el('dd', { lang: NAMES_TAG, text: agi.holder }));
          if (agi.area) group.append(el('dt', { text: t('item.agi.area') }), el('dd', { lang: NAMES_TAG, text: agi.area }));
          rows.push(group);
        }
        agiAfter.after(...rows);
        const first = more.agi[0];
        facts.after(el('p', { class: 'hint', text: first.converted ? t('item.agi.note', { year: first.year, notice: first.notice || r.since }) : t('item.agi.both', { year: first.year }) }));
      }
      if (more.intro || english) {
        sources.textContent = '';
        sources.append(sourceList(cited));
      }
      fact(t('item.listedBy'), r.listed_by || more.listed_by); // the record's own is as written, in English
      if (more.marks) {
        const list = el('ul', { class: 'plain' });
        for (const mark of more.marks) list.append(el('li', { text: mark }));
        fact(t('item.marks'), list);
      }
      fact(t('item.area'), more.area);
      fact(t('item.remark'), more.remark);
    });
  }

  /**
   * Show an entry's own page, and mark the entry on the map as `focusRecord` does. An entry with
   * a hollow dot, opened while a place inside its province is chosen, chooses the province, where
   * its dot shows.
   */
  function openItem(id, options) {
    // The id of one place of an entry with several opens the entry, under its own id.
    const shown = entryById.get(id);
    if (shown) id = shown.record.id;
    const known = recordById.get(id);
    const at = known && !known.record.coord ? known.record.region : null;
    if (at && state.region && state.region !== at && provinceIdOf(state.region) === at) selectRegion(at, { fly: false, keepItem: true });
    state.item = id;
    focusRecord(id, options);
    syncUrl();
  }

  /**
   * Leave an entry's page for the place it is shown at, where the entry stays marked, or for the
   * collection's page it was opened from.
   */
  function closeItem() {
    const opener = entryFromCollection();
    if (opener) {
      entryFrom = null;
      state.item = null;
      state.collection = opener.collection;
      collectionFrom = opener.from || null;
      selectRegion(null, { fly: true, keepCollection: true });
      return;
    }
    state.item = null;
    renderPanel();
    revealFocus();
    syncUrl();
  }

  /** The province of an entry, looked up by id in the search file. Rejects if it is not there. */
  function provinceOfItem(id) {
    loadSearch();
    return searchLoad.then(function () {
      const file = window.FOODMAP_SEARCH;
      for (const province of Object.keys((file && file.records) || {})) {
        if (file.records[province].some((row) => row[2] === id || (row[3] && row[3].indexOf(id) !== -1))) return province;
      }
      throw new Error('no entry ' + id);
    });
  }

  /**
   * The place an entry is shown at: the lowest unit that holds every unit it belongs to. An entry
   * in one county is shown at that county, one in several counties of a city at the city, and one
   * placed at its province only, such as a dish, at the province. Needs the province's file,
   * which says what each place lies in.
   */
  function placeOf(record) {
    const areas = record.areas || [];
    if (!areas.length) return record.region;
    for (let at = areas[0]; at; at = parentOf(at)) {
      if (areas.every((area) => within(area, at))) return at;
    }
    return record.region;
  }

  /**
   * Open the page of an entry by its id, from the address or from search. The place in the
   * address is tried first only because it says which province's file to fetch.
   * From the address, the place it names is kept if it holds the entry; otherwise, and always
   * from search, the entry's own place is selected (placeOf).
   */
  function showItem(id, options) {
    const fromSearch = Boolean(options && options.search);
    const settle = function (provinceId) {
      const province = provinceById.get(provinceId);
      if (!province) throw new Error('no entry ' + id);
      return loadRecords(province).then(function () {
        const entry = entryById.get(id);
        if (!entry || entry.record.region !== provinceId) throw new Error('no entry ' + id);
        // What each place lies in comes with the province's file. Without it, placeOf falls
        // back on the province.
        const unit = units.get(provinceId);
        return unit && opens(unit) ? loadKids(unit).catch(() => null) : null;
      });
    };
    const hinted = chainOf(state.region)[0];
    (hinted ? settle(hinted.id) : Promise.reject())
      .catch(() => provinceOfItem(id).then(settle))
      .then(
        function () {
          if (state.item !== id) return; // something else was picked meanwhile
          const record = entryById.get(id).record;
          const unit = units.get(state.region);
          if (fromSearch) {
            // A record with a dot moves the map to the dot, so the flight to its place is skipped.
            selectRegion(placeOf(record), { fly: !recordById.has(id), keepItem: true });
            openItem(id, { fly: true });
            return;
          }
          if (!unit || !recordIn(record, unit)) selectRegion(placeOf(record), { jump: true, keepItem: true });
          openItem(id, { fly: false });
        },
        function (error) {
          console.warn(error.message);
          if (state.item !== id) return;
          state.item = null;
          renderPanel();
          syncUrl();
        }
      );
  }

  let panelShows = null; // what the panel last showed, so a redraw of the same thing keeps its scroll position
  let listScroll = null; // { key, top }: where a place's panel was when an entry's page took its place

  /**
   * A heading's title that wraps is balanced by the CSS (text-wrap: balance), but its box keeps the
   * full width, which would push the count away from the words. Its box is narrowed here to its
   * longest line, measured again whenever the panel is drawn or changes width.
   */
  function fitHeadings() {
    for (const title of panel.querySelectorAll('.panel-section h3 > span:first-child, .panel-section h3 .fold-title')) {
      title.style.width = '';
      const range = document.createRange();
      range.selectNodeContents(title);
      const lines = range.getClientRects();
      if (lines.length < 2) continue;
      let left = Infinity;
      let right = -Infinity;
      for (const line of lines) {
        left = Math.min(left, line.left);
        right = Math.max(right, line.right);
      }
      if (right > left) title.style.width = Math.ceil(right - left + 1) + 'px';
    }
  }

  if (typeof ResizeObserver !== 'undefined') {
    let panelWidth = 0;
    new ResizeObserver(function () {
      if (panel.clientWidth === panelWidth) return;
      panelWidth = panel.clientWidth;
      fitHeadings();
    }).observe(panel);
  }

  function renderPanel() {
    drawPanel();
    fitHeadings();
  }

  function drawPanel() {
    if (state.collection && COLLECTIONS[state.collection]) {
      const shows = 'collection ' + state.collection;
      const top = shows === panelShows ? panel.scrollTop : 0;
      renderCollection(state.collection);
      panelShows = shows;
      panel.scrollTop = top;
      barText = collectionName(COLLECTIONS[state.collection]);
      syncBar();
      return;
    }
    const unit = units.get(state.region) || null;
    const entry = unit && state.item ? entryById.get(state.item) : null;
    const item = entry && entry.record.region === provinceIdOf(unit.id) ? entry : null;
    const key = item ? 'item ' + item.record.id : unit ? unit.id : '';
    const wasItem = typeof panelShows === 'string' && panelShows.indexOf('item ') === 0;
    if (item && panelShows !== null && !wasItem) listScroll = { key: panelShows, top: panel.scrollTop };
    let scroll = key === panelShows ? panel.scrollTop : 0;
    if (!item && wasItem && listScroll && listScroll.key === key) scroll = listScroll.top;
    if (item) renderItem(item, unit);
    else if (unit) renderPlace(unit);
    else renderOverview();
    panelShows = key;
    panel.scrollTop = scroll;
    barText = item ? item.record.title : unit ? t('bar.place', { name: fullName(unit, true), n: placeCount }) : '';
    syncBar();
  }

  /** Bring the focused record's row into view, where the panel scrolls on its own. */
  function revealFocus() {
    const row = panel.querySelector('li.is-focus');
    if (row && getComputedStyle(panel).overflowY !== 'visible') row.scrollIntoView({ block: 'nearest' });
  }

  function renderTrail() {
    const chain = chainOf(state.region);
    trail.textContent = '';
    trail.hidden = !chain.length;
    if (!chain.length) return;
    const list = el('ol');
    // Each item names its key (0 for China, then 1, 2, 3 down the levels; R for the last).
    list.append(el('li', null, el('button', { type: 'button', text: t('trail.root'), title: t('trail.go', { place: t('trail.root'), key: '0' }), onclick: () => selectRegion(null, { fly: true }) })));
    chain.forEach(function (unit, i) {
      // The place being shown has its full name; the places above it have their short ones.
      // Neither carries the tag of a shared English name: the trail itself shows where it is.
      if (i === chain.length - 1) {
        // A button too: it brings the view back to this place as it was first shown, after
        // the map has been moved or zoomed. The Reset button, by contrast, shows the whole map.
        list.append(
          el(
            'li',
            { 'aria-current': 'location' },
            el('button', {
              type: 'button',
              text: fullName(unit, true),
              title: t('trail.reframe', { place: fullName(unit, true) }),
              onclick: function () {
                if (unit.frame) fitBox(unit.frame, 0.35, true);
              },
            })
          )
        );
      } else {
        // Just above a place of the same name, or named like a province, a longer form tells
        // them apart (namesakeName). Provinces never have one: 吉林 Jilin above 吉林市.
        const label = chain[i + 1].namesake || unit.likeProvince ? namesakeName(unit) : briefName(unit);
        list.append(el('li', null, el('button', { type: 'button', text: label, title: t('trail.go', { place: label, key: String(i + 1) }), onclick: () => selectRegion(unit.id, { fly: true }) })));
      }
    });
    trail.append(list);
  }
  // ========== on a phone, and the modern layout ==========
  //
  // The sections from here to "actions" serve narrow screens, where the panel lies below or over
  // the map rather than beside it, and the modern layout on any screen: the bar between the map
  // and the panel (the simple layout on a phone), the modern layout (a sliding sheet on a phone, a
  // floating card on a wide screen), the options button and its layer, and the search button.
  // Elsewhere: fitBox and zoomMiddle (camera) frame and zoom in the part of the map the sheet or
  // the card leaves in view, and the legend (legend) folds on a phone. Comments that begin "a
  // mobile browser may" name behaviour of mobile browsers that the code works around.

  // ---------- phone: the bar between the map and the panel (simple layout) ----------

  // The panel lies below the map on a narrow screen. Once a place or an entry is chosen, a bar
  // between the two names it. Once the panel has been scrolled to, the bar is pinned to the head
  // of the screen and leads back to the map. On a wide screen it is not shown, as the panel
  // stands beside the map.
  //
  // The bar is pinned (class is-pinned) only while its own place is in the upper half of the
  // screen, never near the foot: a mobile browser may take the colour of a pinned element at the
  // foot of the screen, paint the strip around its address bar with it, hiding the page beneath,
  // and keep doing so until the page is reloaded.
  const panelBar = document.getElementById('panel-bar');
  let placeCount = 0;
  let barText = '';
  let barFrame = 0;

  /** Where the reader is: 'up' (the map mostly scrolled away) or 'here' (the bar in its own
   *  place between the map and the panel). */
  function barMode() {
    return mapWrap.getBoundingClientRect().bottom < window.innerHeight / 2 ? 'up' : 'here';
  }

  function syncBar() {
    cancelAnimationFrame(barFrame);
    if (SHEET) {
      panelBar.hidden = true;
      syncSheet();
      return;
    }
    panelBar.hidden = !barText;
    if (!barText) return;
    const mode = barMode();
    // The bar's own place is just above the panel, wherever the bar is pinned.
    const own = panel.getBoundingClientRect().top - panelBar.offsetHeight;
    panelBar.classList.toggle('is-pinned', own < window.innerHeight / 2);
    panelBar.setAttribute('data-mode', mode);
    panelBar.textContent = mode === 'up' ? t('bar.map') : barText;
    if (mode !== 'up') panelBar.lang = state.item ? NAMES_TAG : '';
    else panelBar.removeAttribute('lang');
  }

  function scrollToView(node) {
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }

  panelBar.addEventListener('click', function () {
    syncBar(); // where the reader is now, not at the last frame drawn
    if (panelBar.getAttribute('data-mode') !== 'up') {
      scrollToView(panel);
      return;
    }
    scrollToView(mapWrap);
    if (state.item) focusRecord(state.item, { fly: true });
  });
  for (const type of ['scroll', 'resize']) {
    window.addEventListener(type, function () {
      if (SHEET) return; // no bar in the modern layout
      cancelAnimationFrame(barFrame);
      barFrame = requestAnimationFrame(syncBar);
    }, { passive: true });
  }

  // ---------- the modern layout: a sliding sheet on a phone, a floating card on a wide screen ----------

  // On a phone the panel lies over the map as a sheet, as in map apps. It is part of the page:
  // swiping it up scrolls the page, so the browser's own bars shrink and the page passes behind
  // them, as on any article. The top bar and the map are pinned by the styles (css/style.css says
  // how, and why the map stops short of the screen's foot). The page comes to rest at three stops,
  // marked for the browser's snapping: low, with the panel's heading showing; half way; and the
  // top, where the panel covers the title and search. The handle is dragged like the rest of the
  // panel, or tapped to move up a stop and back down from the top.
  //
  // On a wide screen the map fills the width, and the panel is a card of fixed width floating at
  // its right, below a row of the map buttons. The card scrolls its own contents and rests at
  // three heights: low, with its heading showing; a third of its room; and all of it. Places are
  // framed in the part of the map left of the card only at the top stop; at the lower two the map
  // above the card is free, so places are framed in the whole map.
  // Its handle is dragged with a mouse, a trackpad or a finger, or tapped as on a phone.
  //
  // Either way the panel stays where it is when an entry is chosen; going back to the whole map
  // lowers the phone's sheet. The handle and the panel sit in one element (.sheet-card), which on a
  // phone the styles leave out of the layout.
  const SHEET = window.FoodMapTheme ? window.FoodMapTheme.layout() === 'sheet' : false;
  const sheetCard = SHEET ? el('div', { class: 'sheet-card', 'data-stop': 'high' }) : null;
  const sheetHandle = SHEET ? el('button', { type: 'button', class: 'sheet-handle', 'aria-label': t('sheet.handle') }) : null;
  const sheetStops = SHEET ? ['low', 'half', 'high'].map((stop) => el('div', { class: 'sheet-stop ' + stop, 'aria-hidden': 'true' })) : [];
  let sheetShown = ''; // what the panel last showed, so the overview lowers the sheet once
  let sheetTopH = 0; // the pinned top bar's height, where the map begins
  let cardStop = 'high'; // where the card rests on a wide screen

  /** How much of the map the phone's sheet covers, in pixels: from the handle to the map's foot. */
  function sheetCover() {
    if (wide() || isImmersive()) return 0;
    return Math.max(0, mapWrap.getBoundingClientRect().bottom - sheetHandle.getBoundingClientRect().top);
  }

  /** How much of the map the wide screen's card covers from the right, with its gap, in pixels;
   *  none at its two lower stops, which leave the map above it free. */
  function cardCover() {
    if (!wide() || cardStop !== 'high' || isImmersive()) return 0;
    return Math.max(0, mapWrap.getBoundingClientRect().right - sheetCard.getBoundingClientRect().left + 16);
  }

  /** The page's scroll position at each stop (on a phone). */
  function sheetScrolls() {
    return sheetStops.map((stop) => Math.round(stop.getBoundingClientRect().top + window.scrollY));
  }

  // A mobile browser may snap a smooth scroll started by the script back to the stop it left, so
  // snapping is switched off while such a scroll runs, and on again once it has ended, on a stop.
  let sheetGlide = 0;
  function scrollSheetTo(index) {
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const root = document.documentElement;
    const target = sheetScrolls()[index];
    root.style.scrollSnapType = 'none';
    const done = function () {
      clearTimeout(sheetGlide);
      window.removeEventListener('scroll', arrived);
      window.removeEventListener('scrollend', done);
      root.style.scrollSnapType = '';
    };
    // On again once the page is at the stop, or has stopped moving; at the latest after 2 s.
    const arrived = function () {
      if (Math.abs(window.scrollY - target) < 2) done();
    };
    clearTimeout(sheetGlide);
    window.addEventListener('scroll', arrived, { passive: true });
    window.addEventListener('scrollend', done);
    sheetGlide = setTimeout(done, 2000);
    window.scrollTo({ top: target, behavior: still ? 'auto' : 'smooth' });
  }

  /** The card's height at each stop (on a wide screen): low shows the handle and the heading,
   *  high reaches up to just below the row of map buttons, half (the middle stop) is a third of
   *  that. */
  function cardHeights() {
    const room = mapWrap.getBoundingClientRect();
    const tools = mapWrap.querySelector('.map-tools').getBoundingClientRect();
    const high = Math.max(0, Math.round(room.bottom - 16 - (tools.bottom + 12)));
    const head = panel.querySelector('.panel-head') || panel.querySelector('h2');
    const card = sheetCard.getBoundingClientRect();
    // 14 px below the heading, or less where the next row starts sooner, so none of it shows.
    const next = head && head.nextElementSibling;
    const foot = head ? Math.min(head.getBoundingClientRect().bottom + 14, next ? next.getBoundingClientRect().top : Infinity) : 0;
    const low = head ? Math.round(foot - card.top + panel.scrollTop) : sheetHandle.offsetHeight;
    return { low: Math.min(low, high), half: Math.min(Math.max(low, Math.round(high / 3)), high), high: high };
  }

  function setCard(stop, animate) {
    cardStop = stop;
    sheetCard.setAttribute('data-stop', stop);
    sheetCard.classList.toggle('is-moving', !animate);
    if (stop === 'low') panel.scrollTop = 0;
    document.documentElement.style.setProperty('--card-h', cardHeights()[stop] + 'px');
  }

  /** A measure for the styles: the pinned top bar's height, where the map begins (on a phone). */
  function syncSheetLayout() {
    if (!SHEET) return;
    const topH = document.querySelector('.topbar').offsetHeight;
    if (topH === sheetTopH) return;
    sheetTopH = topH;
    document.documentElement.style.setProperty('--top-h', topH + 'px');
  }

  function syncSheet() {
    if (!SHEET) return;
    const showing = state.collection ? 'collection ' + state.collection : state.item ? 'item ' + state.item : state.region || '';
    const changed = showing !== sheetShown;
    sheetShown = showing;
    if (wide()) {
      // New contents open from their heading; the low stop follows the heading's height.
      if (changed) panel.scrollTop = 0;
      setCard(cardStop, false);
      return;
    }
    syncSheetLayout();
    if (!changed) return;
    if (!state.region && !state.item && !state.collection && window.scrollY > 0) {
      scrollSheetTo(0);
    } else if (window.scrollY > sheetScrolls()[2]) {
      // New contents open from their heading, at the top stop, not where the old ones were read.
      window.scrollTo({ top: sheetScrolls()[2], behavior: 'auto' });
    }
  }

  if (SHEET) {
    document.documentElement.classList.add('sheet-layout');
    panel.parentNode.insertBefore(sheetCard, panel);
    sheetCard.append(sheetHandle, panel);
    document.body.append(...sheetStops);
    syncSheetLayout();
    if (wide()) setCard(cardStop, false);

    // On a wide screen the handle is dragged: the card follows, and on release settles at the
    // nearest stop, leaning the way a quick flick was going. A press that does not move is a tap.
    let cardDrag = null;
    let cardDragged = false;
    sheetHandle.addEventListener('pointerdown', function (e) {
      if (!wide()) return;
      cardDrag = { y: e.clientY, h: sheetCard.getBoundingClientRect().height, t: performance.now(), moved: false };
      sheetHandle.setPointerCapture(e.pointerId);
    });
    sheetHandle.addEventListener('pointermove', function (e) {
      if (!cardDrag) return;
      const dy = cardDrag.y - e.clientY;
      if (!cardDrag.moved && Math.abs(dy) <= 4) return;
      cardDrag.moved = true;
      sheetCard.classList.add('is-moving');
      const heights = cardHeights();
      document.documentElement.style.setProperty('--card-h', clamp(cardDrag.h + dy, heights.low, heights.high) + 'px');
    });
    const release = function () {
      if (!cardDrag) return;
      const was = cardDrag;
      cardDrag = null;
      if (!was.moved) return; // a tap: the click below moves the card
      cardDragged = true;
      setTimeout(() => (cardDragged = false), 0);
      const heights = cardHeights();
      const now = sheetCard.getBoundingClientRect().height;
      const aim = now + ((now - was.h) / Math.max(performance.now() - was.t, 1)) * 200;
      let best = 'low';
      for (const stop of ['low', 'half', 'high']) if (Math.abs(heights[stop] - aim) < Math.abs(heights[best] - aim)) best = stop;
      setCard(best, true);
    };
    sheetHandle.addEventListener('pointerup', release);
    sheetHandle.addEventListener('pointercancel', release);

    // A tap on the handle: up a stop, and from the top back down to the lowest.
    sheetHandle.addEventListener('click', function () {
      if (wide()) {
        if (!cardDragged) setCard(cardStop === 'low' ? 'half' : cardStop === 'half' ? 'high' : 'low', true);
        return;
      }
      const scrolls = sheetScrolls();
      let here = 0;
      scrolls.forEach((y, i) => {
        if (Math.abs(y - window.scrollY) < Math.abs(scrolls[here] - window.scrollY)) here = i;
      });
      scrollSheetTo(here === scrolls.length - 1 ? 0 : here + 1);
    });

    window.addEventListener(
      'scroll',
      function () {
        if (wide()) return;
        // From the top stop on, the reader is reading the panel: no snapping there, or a short
        // scroll would be pulled back to the stop (the class is-reading in css/style.css).
        document.documentElement.classList.toggle('is-reading', window.scrollY >= sheetScrolls()[2] - 1);
        // The map options would be hidden under the sheet at the top: close them.
        if (sheetHandle.getBoundingClientRect().top < sheetTopH) {
          openOptions(false);
        }
      },
      { passive: true }
    );
    window.addEventListener('resize', function () {
      if (wide()) setCard(cardStop, false);
      else syncSheetLayout();
    });
    window.addEventListener('load', () => syncSheetLayout());
    // Across the breakpoint: the wide card starts with the page at its top.
    onLayoutChange(function () {
      if (!wide()) return;
      window.scrollTo(0, 0);
      setCard(cardStop, false);
    });
  }

  // ---------- phone: the options button and its layer ----------

  /** The options button on a phone is marked while the shading or a hidden layer is in effect. */
  function syncOptionsToggle() {
    optionsToggle.classList.toggle('is-set', Boolean(state.metric) || state.hidden.size > 0);
  }

  const optionsToggle = document.getElementById('options-toggle');
  const filters = document.getElementById('filters');
  // On a phone the open options are a layer over the map, dropping from the top bar; the styles
  // place it from --options-top and move the trail and map buttons down by --options-h.
  function openOptions(open) {
    filters.classList.toggle('is-open', open);
    optionsToggle.setAttribute('aria-expanded', String(open));
    placeOptions();
  }
  function placeOptions() {
    const root = document.documentElement;
    const open = filters.classList.contains('is-open');
    const bar = document.querySelector('.topbar');
    root.style.setProperty('--options-top', Math.round(bar.offsetTop + bar.offsetHeight) + 'px');
    if (open) {
      // The labels' shared width: the wider one's own.
      root.style.removeProperty('--options-label');
      const labels = filters.querySelectorAll('.filter > label, .filter > .filter-label');
      const widest = Math.max(0, ...Array.from(labels, (label) => label.getBoundingClientRect().width));
      root.style.setProperty('--options-label', Math.ceil(widest) + 'px');
    }
    root.style.setProperty('--options-h', (open ? filters.offsetHeight : 0) + 'px');
  }
  window.addEventListener('resize', placeOptions);
  optionsToggle.addEventListener('click', function () {
    openOptions(!filters.classList.contains('is-open'));
  });
  // Esc folds the open options away, and nothing else, as it closes the switches' menus.
  document.addEventListener(
    'keydown',
    function (e) {
      if (e.key !== 'Escape' || !filters.classList.contains('is-open') || !optionsToggle.offsetParent) return;
      openOptions(false);
      optionsToggle.focus();
      e.stopPropagation();
    },
    true
  );

  // ---------- phone: the search button ----------

  // On a phone the search box is folded behind a button beside the title, and opens over the
  // title (the class is-searching on the top bar). It folds again when closed, when a result is
  // chosen, on Esc, and on a tap elsewhere while empty.
  const topbarEl = document.querySelector('.topbar');
  const searchToggle = document.getElementById('search-toggle');
  function openSearch(open) {
    topbarEl.classList.toggle('is-searching', open);
    searchToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      searchInput.focus();
    } else {
      searchResults.hidden = true;
      searchInput.value = '';
      searchInput.blur();
    }
  }
  const searchFolded = () => getComputedStyle(searchToggle).display !== 'none';
  searchToggle.addEventListener('click', () => openSearch(true));
  document.getElementById('search-close').addEventListener('click', function () {
    openSearch(false);
    searchToggle.focus();
  });

  // ---------- actions ----------

  /**
   * The address of a view, { collection, filter, region, item, metric, hide, timeline, year }, as the address
   * bar shows it and the real links give it: the one place it is put together, so that a page
   * has one address. The language comes in when one was chosen; colons and commas are written as
   * they are.
   */
  function addressFor(view) {
    const q = new URLSearchParams();
    if (view.collection) q.set(pageKey(view.collection), pageValue(view.collection));
    if (view.filter) q.set('filter', view.filter); // the page's own filter, with it
    if (view.region) q.set('region', view.region);
    if (view.item) q.set('item', view.item);
    if (view.metric) q.set('metric', view.metric);
    if (view.hide && view.hide.size) q.set('hide', Array.from(view.hide).join(','));
    if (view.timeline) q.set('timeline', '1');
    if (view.year) q.set('year', String(view.year));
    if (TEXT.explicit) q.set('lang', TEXT.lang);
    // The name comes last, so that an address cut short still leads there.
    const name = addressName(view);
    if (name) q.set('name', name);
    return q.toString().replace(/%3A/g, ':').replace(/%2C/g, ',');
  }

  /**
   * The entry's or collection's name in its address, for whoever reads it: the page itself goes
   * by `item`, `collection` or `overview` alone. Always the name the data gives now, never one
   * carried over, so an address with an old or wrong name (after a rename, say) is corrected
   * once the name is known. Only until an entry's province is in does the address keep the name
   * it came with, and only for the entry it came with.
   */
  function addressName(view) {
    if (view.item) return sourceNames.get(view.item) || (view.item === params.get('item') ? params.get('name') : null);
    return view.collection ? collectionNames.get(view.collection) || null : null;
  }

  function syncUrl() {
    // A selection still waiting for its file keeps its own id in the address.
    const region = wanted ? wanted.id : state.region;
    const text = addressFor({
      collection: state.collection,
      filter: filterValue(),
      region: region,
      item: state.item,
      metric: state.metric,
      hide: state.hidden,
      timeline: timeline.enabled && !CONFIG.features.timeline, // on by the address or by T, not by the setting
      // The chosen year, left out when it is the latest; until the records' years are known, the
      // year the address came with.
      year: !timeline.enabled ? null : timeline.min === null ? params.get('year') : timeline.addressYear(),
    });
    // The tab names the entry or place shown, before the step is recorded, so that each step in
    // the browser's history carries its own name.
    const shown = state.item && entryById.get(state.item);
    const unit = units.get(state.region);
    const collection = state.collection && COLLECTIONS[state.collection];
    const named = collection ? collectionName(collection) : shown ? shown.record.title : unit ? fullName(unit, true) : '';
    document.title = named ? t('site.pageTitleOf', { name: named }) : t('site.pageTitle');
    // A new place or entry chosen by a click or a key is a step of its own for the browser's
    // back and forward. Anything else, and anything that follows in the same step once a file
    // has loaded, rewrites the current step.
    const here = new URLSearchParams(location.search);
    // A collection's page keeps in its step where it was opened from, for its back line after back and forward.
    // So does an entry opened from a collection's page.
    const kept = state.collection
      ? { collectionFrom: plainFrom(collectionFrom) || { region: null, item: null, entry: null } }
      : entryFromCollection()
        ? { entryFrom: plainEntry(entryFrom) }
        : null;
    const moved =
      (here.get('region') || null) !== (region || null) ||
      (here.get('item') || null) !== (state.item || null) ||
      pageFrom(here) !== (state.collection || null);
    if (moved && stepPending) {
      stepPending = false;
      history.pushState(kept, '', text ? '?' + text : location.pathname);
    } else {
      history.replaceState(kept, '', text ? '?' + text : location.pathname);
    }
    TEXT.refreshLinks(); // the language switch leads to this same view in another language
  }

  // Set by a press (the map acts on pointerup, before the click), a click or a key, and spent by the first change of place or entry it causes.
  let stepPending = false;
  for (const type of ['pointerup', 'click', 'keydown']) {
    document.addEventListener(type, function () {
      stepPending = true;
      setTimeout(function () { stepPending = false; }, 0);
    }, true);
  }

  /** Back or forward: show the place and entry the address names. The shading and the switches stay as they are. */
  window.addEventListener('popstate', function (e) {
    const at = new URLSearchParams(location.search);
    const region = at.get('region') || null;
    const item = at.get('item') || null;
    const collection = pageFrom(at);
    if (region === state.region && item === state.item && collection === state.collection) return;
    stepPending = false;
    if (collection) {
      // The step says where the page was first opened from; failing that, it leads back to
      // where it was left from.
      const kept = e.state && e.state.collectionFrom;
      if (kept) collectionFrom = kept;
      else if (!state.collection) collectionFrom = { region: state.region, item: state.item, entry: entryFromCollection() };
      state.collection = collection;
      state.item = null;
      if (collection === 'kind' || collection === 'farming') readFilter(at); // the overview's filter as the step left it
      selectRegion(null, { fly: true, keepCollection: true });
      return;
    }
    state.collection = null;
    collectionFrom = null;
    state.item = item;
    const opener = e.state && e.state.entryFrom;
    entryFrom = item && opener && opener.item === item ? opener : null;
    selectRegion(region, { fly: true, keepItem: true });
    if (item) showItem(item);
  });

  /** Bring the map, the trail, the panel and the address in line with `state.region`. */
  function applySelection() {
    syncMap();
    renderTrail();
    renderPanel();
    refreshPoints();
    syncUrl();
    layoutLabels();
  }

  /** The map's part of a selection, also what places opened without choosing need. */
  function refreshMap() {
    syncMap();
    refreshPoints();
    layoutLabels();
  }

  function syncMap() {
    const chain = chainOf(state.region);
    const unit = chain.length ? chain[chain.length - 1] : null;
    const branch = openBranch();
    syncEnclaves(chain.length > 0 || branch.length > 0);
    syncOpen();
    for (const node of svg.querySelectorAll('.is-selected, .is-open')) node.classList.remove('is-selected', 'is-open');
    if (unit && unit.path) unit.path.classList.add('is-selected');
    for (const above of branch) {
      if (!above.path || !drawn.has(above.id)) continue;
      above.path.classList.add('is-open');
      // Its borders with its neighbours come from the same coarser file as its shape, so they
      // give way too: its detailed outline is drawn in their place.
      const around = units.get(above.parent);
      for (const border of around ? around.borders : []) {
        if (border.path && (border.a === above.id || border.b === above.id)) border.path.classList.add('is-open');
      }
    }
    if (unit && drawn.has(unit.id)) drawn.get(unit.id).base.classList.add('is-selected');
    shadeOpen();
    // A heavy line around the selected unit, and a lighter one around each unit it sits in and
    // around each place opened without choosing.
    selectionOutline.setAttribute('d', unit ? outlineOf(unit) : '');
    const extra = [peeks.soft].concat(Array.from(peeks.background)).map((id) => units.get(id)).filter(Boolean);
    openOutline.setAttribute('d', chain.slice(0, -1).concat(extra).map(outlineOf).join(''));
    // Dots are for the open provinces, once their records are here. Every other province shows a
    // count.
    const open = openProvinces();
    for (const province of open) requestRecords(province);
    const dotted = open.filter((province) => store.has(province.id));
    const same = dotted.length === pointsFor.size && dotted.every((province) => pointsFor.has(province.id));
    if (!same) drawPoints(dotted);
    refreshCounts();
    syncRings();
    syncFamilies();
  }

  /**
   * Select a unit by id, or nothing. `options.fly` moves the map to it with a short flight,
   * `options.jump` at once. An entry's page gives way to the place, unless `options.keepItem`,
   * and so does a collection's page, unless `options.keepCollection`.
   */
  function selectRegion(id, options) {
    const move = options || {};
    // Any change of the choice closes the places opened without choosing, as a step Z undoes;
    // files still arriving for them add no more.
    erasePeeks(true);
    peeks.round += 1;
    wanted = null;
    wantedFocus = null;
    if (!move.keepItem) {
      state.item = null;
      entryFrom = null;
    }
    if (!move.keepCollection) {
      state.collection = null;
      collectionFrom = null;
    }
    let unit = units.get(id) || null;
    if (!unit && id) {
      // Not loaded yet, or not a unit with a shape. Settle on the nearest unit above it, and
      // come back once the file that should describe it has arrived (see syncOpen).
      const low = lower.get(id);
      unit = units.get(low ? low.parent : provinceIdOf(id)) || null;
      if (unit && opens(unit) && !unit.kids) wanted = { id: id, options: options, on: unit.id };
    }
    state.region = unit ? unit.id : null;
    const marked = recordById.get(state.focus);
    if (!unit || !marked || !recordIn(marked.record, unit)) state.focus = null;
    applySelection();
    if (!unit) {
      if (move.fly) fitBox(home, CONFIG.margin, true);
    } else if (unit.frame && (move.jump || (move.fly && !wanted))) {
      fitBox(unit.frame, 0.35, !move.jump);
    }
  }

  /**
   * Mark one record of the open province: its dot on the map and its row in the panel.
   * `options.fly` moves the map to its dot, or to the selected unit if it has no dot.
   */
  /**
   * The box around the units a record belongs to, or null if none of them has a shape. A unit
   * whose shape has not loaded (a county of a city that has not been opened) or that has none
   * is stood in for by the nearest unit above it that has one.
   */
  function frameOfAreas(record) {
    let box = null;
    for (const area of record.areas || []) {
      const below = lower.get(area);
      let unit = units.get(area) || (below ? units.get(below.parent) : null);
      while (unit && !unit.frame) unit = units.get(unit.parent);
      if (!unit) continue;
      const f = unit.frame;
      box = box
        ? { x0: Math.min(box.x0, f.x0), x1: Math.max(box.x1, f.x1), y0: Math.min(box.y0, f.y0), y1: Math.max(box.y1, f.y1) }
        : { x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y1 };
    }
    return box;
  }

  /**
   * The box that shows an entry's dot, or null if it has none. Its width is the narrowest of
   * three: the view as it is, a seventh of the whole map, and the units the entry belongs to
   * with room around them. So an entry in a small unit is shown close up, and one in a wide unit
   * is not shown from further away than before. A hollow dot's box is its province's.
   * An entry with several places is framed whole: the box around all its places, with half as
   * much again around them, so every one of its dots is in view. `alone` frames the one dot of
   * the place `id` names, as a soft click on it does.
   */
  function boxOfDot(id, alone) {
    const entry = points.get(id);
    const known = recordById.get(id);
    if (!entry || !known) return null;
    const dots = alone ? [] : (known.record.parts || []).map((part) => points.get(part.id)).filter(Boolean);
    if (dots.length > 1) {
      const f = frameOfAreas(known.record) || { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
      const box = { x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y1 };
      for (const dot of dots) {
        box.x0 = Math.min(box.x0, dot.x);
        box.x1 = Math.max(box.x1, dot.x);
        box.y0 = Math.min(box.y0, dot.y);
        box.y1 = Math.max(box.y1, dot.y);
      }
      const padX = (box.x1 - box.x0) / 4;
      const padY = (box.y1 - box.y0) / 4;
      return { x0: box.x0 - padX, x1: box.x1 + padX, y0: box.y0 - padY, y1: box.y1 + padY };
    }
    if (entry.wide) {
      // A hollow dot stands for its whole province, so the province is framed, as choosing it is.
      const f = units.get(known.record.region).frame;
      if (!f) return null;
      const half = [((f.x1 - f.x0) * 1.35) / 2, ((f.y1 - f.y0) * 1.35) / 2];
      const mid = [(f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2];
      return { x0: mid[0] - half[0], x1: mid[0] + half[0], y0: mid[1] - half[1], y1: mid[1] + half[1] };
    }
    let width = Math.min(view.w, (full.x1 - full.x0) / 7);
    const home = frameOfAreas(known.record);
    if (home) width = Math.min(width, widthToFit(home, 0.5));
    const half = width / 2;
    return { x0: entry.x - half, x1: entry.x + half, y0: entry.y - half * 0.6, y1: entry.y + half * 0.6 };
  }

  /**
   * Frame again, at once, what is shown: the box last framed on purpose while the same place is
   * chosen (a view moved up a level with Shift stays there, with an entry opened or closed in
   * the meantime), otherwise the entry's dot, the place, or the whole map.
   */
  function reframe() {
    measure();
    const last = lastFrame;
    if (last && last.region === state.region) {
      fitBox(last.box, last.pad, false);
      return;
    }
    const box = state.focus ? boxOfDot(state.focus) : null;
    const unit = units.get(state.region);
    if (box) fitBox(box, 0, false);
    else if (unit && unit.frame) fitBox(unit.frame, 0.35, false);
    else if (!unit) fitBox(home, CONFIG.margin, false);
  }

  function focusRecord(id, options) {
    const province = chainOf(state.region)[0];
    if (province && !store.has(province.id)) {
      // Its province's records are still on their way. Come back when they are in.
      wantedFocus = { id: id, options: options };
      return;
    }
    const known = recordById.get(id);
    state.focus = known && province && known.record.region === province.id ? id : null;
    refreshPoints();
    renderPanel();
    revealFocus();
    if (!state.focus || !options || !options.fly) return;
    const entry = points.get(id);
    if (entry) {
      const fly = function () {
        if (state.focus !== id || !points.has(id)) return; // something else was picked meanwhile
        fitBox(boxOfDot(id), 0, true);
      };
      // A county's shape comes with its city's file, which is loaded when the city is first
      // opened. Fetch the files that are missing first, so the view fits the county itself.
      // An entry spread over many cities is shown wide in any case, and their own boxes do.
      const cities = new Set();
      for (const area of known.record.areas || []) {
        const below = lower.get(area);
        const city = !units.has(area) && below ? units.get(below.parent) : null;
        if (city && !city.kids) cities.add(city);
      }
      if (cities.size && cities.size <= 4) {
        Promise.all(Array.from(cities, loadKids)).then(fly, fly);
      } else {
        fly();
      }
    } else {
      const unit = units.get(state.region);
      if (unit.frame) fitBox(unit.frame, 0.35, true);
    }
  }

  function setMetric(key) {
    state.metric = key || '';
    metricSelect.value = state.metric;
    applyMetric();
    renderLegend();
    renderPanel();
    syncOptionsToggle();
    syncUrl();
  }

  function setLayerHidden(key, hidden) {
    if (hidden) state.hidden.add(key);
    else state.hidden.delete(key);
    hovered.id = null;
    refreshPoints();
    refreshCounts();
    layoutLabels();
    renderLegend();
    syncOptionsToggle();
    syncUrl();
  }

  // ---------- immersive view ----------
  //
  // The map over the whole page, for looking at it alone: the top bar, the options and the panel
  // are hidden (class is-immersive on the root; css/style.css), in either layout and on any
  // screen. It lasts until the page is left, neither remembered nor in the address, so the page
  // never opens without them. The map works as usual, and the hidden panel keeps up, so leaving
  // shows it for what is selected. Esc leaves it only from the whole map; while a place or an
  // entry is chosen, Esc steps back out as always (see search, below).

  const immersiveButton = document.getElementById('immersive');
  // Four corners, pointing out to enter and in to leave.
  const CORNERS_OUT = 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4';
  const CORNERS_IN = 'M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4';

  function setImmersive(on) {
    if (on) {
      if (filters.classList.contains('is-open')) openOptions(false);
      if (topbarEl.classList.contains('is-searching')) openSearch(false);
      searchResults.hidden = true;
      if (SHEET && !wide()) window.scrollTo(0, 0); // the phone's sheet back down, out of sight
    }
    if (!on) fullscreenMadeImmersive = false; // left by hand: full screen no longer owns it
    document.documentElement.classList.toggle('is-immersive', on);
    immersiveButton.setAttribute('aria-label', t(on ? 'map.immersive.off' : 'map.immersive'));
    immersiveButton.title = t(on ? 'map.immersive.off.tip' : 'map.immersive.tip');
    immersiveButton.querySelector('path').setAttribute('d', on ? CORNERS_IN : CORNERS_OUT);
    if (!on && SHEET) {
      if (wide()) setCard(cardStop, false);
      else syncSheetLayout();
    }
    // The map has changed size: what is shown is framed again for it, once it is laid out.
    setTimeout(reframe, 0);
  }

  immersiveButton.addEventListener('click', () => setImmersive(!isImmersive()));

  // ---------- views by key alone ----------
  //
  // Three more ways to see more of the map, with keys only (mapKey, below) and no button. Like
  // immersive view, none is remembered or in the address. Each is a class on the root that
  // css/style.css reads.
  //   P  the panel's next height: in the modern layout low, middle, high, then hidden (Shift+P
  //      the other way); in the simple layout shown or hidden. Hidden, the map takes the panel's room, keeping its
  //      centre and zoom.
  //   L  the legend off and on.
  //   C  a clean map: the trail, the time axis, the map buttons and the legend off and on.
  //   E  every fold in the panel open, or, if all are open already, all folded; Shift+E folds them
  //      all. On the overviews of kinds and of ways an open family or sector is a chosen one, so E
  //      chooses every one.
  // T, the time axis itself on and off, is further down.

  /** Opens every fold in the panel (its sections, a row of buttons, the sources' groups), or folds them all. */
  function unfoldPanel(foldAll) {
    const folds = Array.from(panel.querySelectorAll('button.fold, button.picks-more:not([hidden])'));
    const groups = Array.from(panel.querySelectorAll('details'));
    const isOpen = (button) => button.getAttribute('aria-expanded') === 'true';
    const opening = !foldAll && (folds.some((button) => !isOpen(button)) || groups.some((group) => !group.open));
    // A click keeps each fold's own bookkeeping (what stays folded, the map's families).
    for (const button of folds) if (isOpen(button) !== opening) button.click();
    for (const group of groups) group.open = opening;
  }

  function setPanelOff(off) {
    document.documentElement.classList.toggle('is-panel-off', off);
    if (!off && SHEET) {
      if (wide()) setCard(cardStop, false);
      else syncSheetLayout();
    }
    if (off && SHEET && !wide()) window.scrollTo(0, 0);
    // The map is not framed again: it keeps its centre and zoom and simply gets more room, as
    // when the panel moves between its stops.
  }

  /** The panel's next height, or with `back` (Shift+P) the one before: low, middle, high, hidden. */
  function cyclePanel(back) {
    if (isImmersive()) return; // the panel is hidden there already
    const off = document.documentElement.classList.contains('is-panel-off');
    const order = ['low', 'half', 'high'];
    if (off) {
      // Out of hidden: forward to low, back to high.
      if (SHEET && wide()) setCard(back ? 'high' : 'low', false);
      setPanelOff(false);
      if (SHEET && !wide() && back) scrollSheetTo(2);
      return;
    }
    if (!SHEET) {
      setPanelOff(true);
      return;
    }
    let here = order.indexOf(cardStop);
    if (!wide()) {
      const scrolls = sheetScrolls();
      here = 0;
      scrolls.forEach((y, i) => {
        if (Math.abs(y - window.scrollY) < Math.abs(scrolls[here] - window.scrollY)) here = i;
      });
    }
    const next = here + (back ? -1 : 1);
    if (next < 0 || next > 2) setPanelOff(true);
    else if (wide()) setCard(order[next], true);
    else scrollSheetTo(next);
  }

  const toggleRootClass = (name) => document.documentElement.classList.toggle(name);

  // ---------- full screen ----------
  //
  // F asks the browser for full screen, with immersive view if it is not on already, and F again
  // leaves both, back to how the page was: immersive view stays if it was on before. A browser
  // usually ends full screen at one press of Esc, before the page sees it. Where it can, the page
  // keeps Esc for itself (Keyboard Lock, Chromium on a computer): a short press works on the map
  // as everywhere, holding it leaves full screen, and the browser says so. Esc at the whole map,
  // in immersive view, leaves full screen too. Where the browser has no full screen for a page
  // (a phone), F turns immersive view on and off.

  let fullscreenMadeImmersive = false;
  const fullscreenNow = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);

  function exitFullscreen() {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) exit.call(document);
  }

  function toggleFullscreen() {
    if (fullscreenNow()) {
      exitFullscreen();
      return;
    }
    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) {
      setImmersive(!isImmersive());
      return;
    }
    if (!isImmersive()) {
      setImmersive(true);
      fullscreenMadeImmersive = true;
    }
    const asked = request.call(root);
    const lockEsc = function () {
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock(['Escape']).catch(() => {});
    };
    if (asked && asked.then) asked.then(lockEsc, () => {});
    else lockEsc();
  }

  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(type, function () {
      // The screen has a new shape, which a browser may give the page only after saying so:
      // what is shown is framed again now, and once more at the first resize within a second.
      const settle = function () {
        window.removeEventListener('resize', settle);
        setTimeout(reframe, 0);
      };
      window.addEventListener('resize', settle);
      setTimeout(() => window.removeEventListener('resize', settle), 1000); // or not at all
      setTimeout(reframe, 0);
      if (fullscreenNow()) return;
      if (navigator.keyboard && navigator.keyboard.unlock) navigator.keyboard.unlock();
      if (fullscreenMadeImmersive) setImmersive(false);
    });
  }

  // ---------- controls ----------

  // The title fades out at its end only where it is cut short (class is-cut): on a phone beside
  // its buttons, on a narrow wide screen under the search box. It is never narrower than its
  // first part, the name in the page's language, with room after it for the fade when a second
  // part follows (--title-min on its holder; the fade is 32 px, in css/style.css).
  const titleEl = document.querySelector('.brand h1');
  if (titleEl && window.ResizeObserver) {
    const first = titleEl.firstElementChild;
    const syncTitle = function () {
      const pad = parseFloat(getComputedStyle(titleEl).paddingLeft) || 0;
      const second = first.nextElementSibling;
      const fade = second && !second.hidden ? 32 : 0;
      titleEl.parentNode.style.setProperty('--title-min', Math.ceil(first.offsetWidth + pad + fade) + 'px');
      titleEl.classList.toggle('is-cut', titleEl.scrollWidth > titleEl.clientWidth + 1);
    };
    new ResizeObserver(syncTitle).observe(titleEl);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncTitle);
  }

  metricSelect.append(el('option', { value: '', text: t('metric.none') }));
  for (const c of DATA.indicators.columns) {
    metricSelect.append(el('option', { value: c.key, text: (c.partOf ? '– ' : '') + t('metric.option', { food: foodName(c) }) }));
  }
  metricSelect.addEventListener('change', () => setMetric(metricSelect.value));

  for (const layer of LAYERS) {
    // The switch shows the short name; the full name is its hover tip and its spoken label.
    const box = el('input', { type: 'checkbox', id: 'layer-' + layer.key, 'aria-label': layer.label });
    box.checked = true;
    box.addEventListener('change', () => setLayerHidden(layer.key, !box.checked));
    layer.checkbox = box;
    layerToggles.append(
      el('label', { class: 'toggle', for: 'layer-' + layer.key, 'data-tip': layer.label }, box, el('span', { class: 'swatch swatch-' + layer.key }), el('span', { text: layer.short }))
    );
  }

  // ---------- search ----------
  //
  // The list of titles and place names is a file of its own, loaded the first time the search
  // box is used.

  let searchIndex = null; // [{ names, label, sub, region, record }], once the file has loaded
  let searchLoad = null;
  let searchFailed = false;
  let alike = null; // Map: a character -> the one that stands for its group, from the search file

  /**
   * A text as the search compares it: in lower case, and with each Chinese character replaced by
   * the one that stands for its group, so that 发, 發 and 髮 are the same. A search typed in
   * Simplified or in Traditional Chinese then finds the same things, in any interface.
   */
  function plain(text) {
    text = text.toLowerCase();
    if (!alike) return text;
    let out = '';
    for (const char of text) out += alike.get(char) || char;
    return out;
  }

  /**
   * A name or a search as it is compared: `plain`, and for letters without accents, spaces,
   * apostrophes or hyphens, with ü and v as u. So "Hua Lian", "zoige" and "lvliang" find 花蓮縣,
   * Zoigê and Lüliang. fold() in scripts/build.py copies the rule for letters and must change with
   * it: the build leaves out of the search file a name that folds to the place's English name.
   */
  function fold(text) {
    return plain(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/v/g, 'u').replace(/[\s'’.\-]/g, '');
  }

  /** How the English name in a record's row of the search file stands; a translation leaves it out. */
  function englishKind(file, row) {
    return row[6] === undefined || row[6] === '' ? 'translated' : file.englishKinds[row[6]];
  }

  function loadSearch() {
    if (searchLoad) return;
    searchLoad = loadScript('js/data/search.js?v=' + DATA.searchVersion).then(
      function () {
        const file = window.FOODMAP_SEARCH;
        alike = new Map();
        for (const group of (file.alike || '').split(' ')) {
          const chars = Array.from(group);
          for (const char of chars.slice(1)) alike.set(char, chars[0]);
        }
        TEXT.localise(file);
        const index = [];
        const names = (list) => list.filter(Boolean).map(fold);
        for (const p of provinces) {
          const other = (file.provinces && file.provinces[p.id]) || [];
          index.push({ names: names([p.name, p.short, p.en].concat(other)), label: fullName(p), sub: t('search.province'), region: p.id });
        }
        // Places come in the order of the divisions table, so a third-level place belongs to
        // the nearest second-level one above it.
        let above = null;
        for (const row of file.places) {
          if (row[2] === 2) above = row;
          // In the English interface a name from a Traditional source is shown as written there.
          const path = regionName(provinceIdOf(row[0])) + (row[2] === 3 && above ? TEXT.writtenAs(above[0], 'name', above[1]) : '');
          // row: id, name, depth, English name, its tag, other names (matched, never shown).
          const label = TEXT.writtenAs(row[0], 'name', row[1]) + (row[3] && !CHINESE ? ' ' + englishName(row[3], row[4]) : '');
          index.push({ names: names([row[1], row[3]].concat(row[5] || [])), label: label, sub: t('search.place', { path: path }), region: row[0] });
        }
        // Kinds of food and then ways of farming, after the places and before the entries, so that a
        // kind comes before the entries of it when both match as well; a result opens its page.
        // row: id, member, name, English name, pinyin (or a list of readings), other names, each
        // [name, pinyin], other English names, English forms. The forms are matched, never shown;
        // another name is shown with a result it matched better than the member's own names, an
        // English one only in the English interface.
        for (const sort of Object.keys(SORTS)) {
          for (const row of (file.sorts || {})[sort] || []) {
            const others = (row[5] || []).map((other) => ({ names: names(other), name: other[0], english: '' }));
            for (const other of row[6] || []) others.push({ names: names([other]), name: CHINESE ? '' : other, english: '' });
            index.push({
              names: names([row[2], row[3]].concat(row[4] || [], row[7] || [])),
              others: others,
              label: t(sort + '.' + row[1]),
              sub: t('collection.' + sort) + ' · ' + t(sort + '.family.' + SORTS[sort].familyOf[row[1]]),
              collection: row[0],
            });
          }
        }
        // National register items with a page of their own, after the places and before the
        // entries, so that an item comes before its entries when both match as well.
        // row: id, name, number, English name, pinyin (or a list of readings), English kind.
        for (const row of file.items || []) {
          const kind = row[5] === '' || row[5] == null ? 'translated' : file.englishKinds[row[5]];
          index.push({
            names: names([row[1], row[3]].concat(row[4] || [])),
            english: row[3] ? fold(row[3]) : '',
            englishText: !CHINESE || kind === 'official' ? row[3] || '' : '',
            label: row[1],
            sub: t('collection.item') + ' · ' + row[2],
            collection: row[0],
          });
        }
        for (const id of Object.keys(file.records)) {
          for (const row of file.records[id]) {
            const key = file.kinds[row[1]];
            const one = LAYER[key] ? LAYER[key].one : DISHES.one;
            // row: title, kind, id, the ids of its other places, English name, pinyin of the title, or a list of its
            // readings (matched, never shown), the English name's kind, a position in englishKinds
            // (left out for a translation), and a product's other names, each [name, English name,
            // pinyin or a list of readings].
            // The English name is matched in every interface; the English one shows it with a
            // result it matched, and so do the Chinese ones where it is official.
            const english = row[4] ? fold(row[4]) : '';
            // Another name (an AGI's, an earlier notice's) and its English name are matched as well,
            // and the name is shown with a result it matched better than the entry's own names; its
            // English name, a translation, only in the English interface.
            const others = (row[7] || []).map((other) => ({ names: names([other[0], other[1]].concat(other[2] || [])), name: other[0], english: CHINESE ? '' : other[1] || '' }));
            index.push({ names: names([row[0], row[4]].concat(row[5] || [])), others: others, english: english, englishText: !CHINESE || englishKind(file, row) === 'official' ? row[4] || '' : '', label: TEXT.writtenAs(row[2], 'title', row[0]), sub: one + ' · ' + regionName(id), region: id, record: row[2] || null });
          }
        }
        searchIndex = index;
        runSearch();
      },
      function (error) {
        searchFailed = true;
        console.warn(error.message);
        runSearch();
      }
    );
  }

  function runSearch() {
    const q = fold(searchInput.value.trim());
    searchResults.textContent = '';
    if (!q) {
      searchResults.hidden = true;
      return;
    }
    searchResults.hidden = false;
    if (!searchIndex) {
      loadSearch();
      searchResults.append(el('li', { class: 'empty', text: searchFailed ? t('search.failed') : t('common.loading') }));
      return;
    }
    // Whole-name matches first, then names that start with what was typed, then the rest. Each
    // of a thing's names counts (Chinese, English, pinyin), so "suzhou" puts 苏州市, 宿州市 and
    // 肃州区 first. Within each group the order is provinces, places, kinds of food, register items,
    // dishes and other records.
    const hits = [];
    const rankOf = (names) => Math.min(3, ...names.map((name) => (name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3)));
    for (const item of searchIndex) {
      let rank = rankOf(item.names);
      // The other name that matched better than the entry's own names, if any.
      let other = null;
      for (const one of item.others || []) {
        const better = rankOf(one.names);
        if (better < rank) {
          rank = better;
          other = one;
        }
      }
      if (rank < 3) hits.push({ item: item, rank: rank, other: other });
    }
    hits.sort((a, b) => a.rank - b.rank);
    if (!hits.length) {
      searchResults.append(el('li', { class: 'empty', text: t('search.none') }));
    }
    for (const found of hits.slice(0, 12)) {
      const hit = found.item;
      const button = el('button', { type: 'button' }, el('span', { class: 'hit-label', text: hit.label }));
      // An other name is not shown where the name shown already holds it (菜苔 is 菜薹 in Traditional).
      if (found.other && found.other.name && hit.label.indexOf(found.other.name) === -1) {
        const other = found.other;
        button.append(el('span', { class: 'hit-en', text: t('search.alsoNamed', { name: other.name + (other.english && fold(other.english).includes(q) ? ' ' + other.english : '') }) }));
      } else if (hit.englishText && hit.english.includes(q)) button.append(el('span', { class: 'hit-en', lang: 'en', text: hit.englishText }));
      button.append(el('span', { class: 'hit-sub', text: hit.sub }));
      button.addEventListener('click', function () {
        searchResults.hidden = true;
        searchInput.value = '';
        if (topbarEl.classList.contains('is-searching')) openSearch(false);
        if (hit.collection) {
          openCollection(hit.collection);
        } else if (hit.record) {
          // The entry's province is selected at once, then its own place once the files are in.
          selectRegion(hit.region, { fly: false });
          state.item = hit.record;
          showItem(hit.record, { search: true });
        } else {
          selectRegion(hit.region, { fly: true });
        }
      });
      searchResults.append(el('li', null, button));
    }
  }
  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('focus', function () {
    loadSearch();
    runSearch();
  });
  document.addEventListener('pointerdown', function (e) {
    if (!e.target.closest || !e.target.closest('.search')) {
      searchResults.hidden = true;
      // An empty search opened on a phone folds away again on a tap elsewhere.
      if (topbarEl.classList.contains('is-searching') && !searchInput.value && !e.target.closest('.topbar')) openSearch(false);
    }
  });

  document.addEventListener('keydown', function (e) {
    const typing = /^(input|select|textarea)$/i.test(e.target.tagName || '');
    if (e.key === '/' && !typing) {
      e.preventDefault();
      if (searchFolded()) openSearch(true);
      else searchInput.focus();
    } else if (e.key === 'Escape') {
      if (topbarEl.classList.contains('is-searching')) {
        openSearch(false);
        searchToggle.focus();
      } else if (!searchResults.hidden) {
        searchResults.hidden = true;
        searchInput.blur();
      } else if (state.collection) {
        closeCollection();
      } else if (state.item) {
        closeItem();
      } else if (state.region) {
        // Step back out one level: a city to its province, a province to the whole map.
        selectRegion(parentOf(state.region), { fly: true });
      } else if (peeks.soft || peeks.background.size) {
        // At the whole map, Esc first closes what soft and background clicks opened (as Q) ...
        erasePeeks();
      } else if (fullscreenNow()) {
        // ... then leaves full screen (and the immersive view F brought with it) ...
        exitFullscreen();
      } else if (isImmersive()) {
        // ... or immersive view.
        setImmersive(false);
      }
    } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      mapKey(e);
    }
  });

  // Single keys for the map, where no field is being typed in and no modifier is held, so the
  // browser's own shortcuts (Cmd + for the page's zoom) are left alone. The hover tips name them.
  //   + (or =)  zoom in            − (or _)  zoom out            H  the whole map in view (the house)
  //   0  China, nothing chosen      1, 2, 3  the place at that level of the trail, as a click on it
  //   R  the place shown back in view (the trail's last item)
  //   X  the panel's close button: from a place, no place chosen, the view unchanged (0 also
  //      frames the whole map) and the places opened without choosing closed as an undoable
  //      step; from an entry, back to its place
  //   Shift+0 to Shift+3  that level's place in view, without choosing it (Shift+0 is H); read
  //      by the key's position, as Shift turns the digits into other characters
  //   M  map only (immersive view)  F  full screen, with the map only
  //   P  the panel's next height, or hidden   L  the legend   C  the trail, buttons and legend
  //      (no button shows these three; see "views by key alone")
  //   A  every province opened in the background   B  every city of the open provinces
  //   Z  undo the last opening (Shift+Z: and its move of the view)   Q  close all those openings
  //   Y  redo what Z undid (Shift+Y: and its move of the view)
  //      (also hidden; see "soft, view and background clicks" and "undoing openings")
  //   arrows  move the map while it has the focus (Tab to a place on it), or after a click on
  //           it while nothing else has the focus (a click that opens a place replaces the
  //           shape clicked, and the focus falls back to the page), so they never take over
  //           the scrolling of the panel or the page
  let mapClickedLast = false;
  document.addEventListener('pointerdown', (e) => (mapClickedLast = Boolean(e.target.closest && e.target.closest('#map'))), true);
  document.addEventListener('focusin', (e) => (mapClickedLast = mapClickedLast && Boolean(e.target.closest && e.target.closest('#map'))));
  const mapHasKeys = (e) => (e.target.closest && e.target.closest('#map')) || (mapClickedLast && e.target === document.body);

  /**
   * A key for the trail does what a click on its item does: 0 is China, 1 to 3 the levels below
   * it, R the last item. A level the trail does not reach is ignored. With nothing chosen, there
   * is no trail: 0 still chooses the whole map, closing what soft and background clicks opened,
   * and R shows it.
   */
  function trailKey(key) {
    const items = trail.hidden ? [] : trail.querySelectorAll('li > button');
    if (!items.length) {
      if (key === '0') selectRegion(null, { fly: true });
      else if (key === 'r' || key === 'R') fitBox(home, CONFIG.margin, true);
      return;
    }
    const item = key === 'r' || key === 'R' ? items[items.length - 1] : items[Number(key)];
    if (item) item.click();
  }

  /** Frame the place at a level of the trail (0 is the whole map) without choosing it. */
  function viewLevel(level) {
    if (level === 0) {
      fitBox(home, CONFIG.margin, true);
      return;
    }
    const unit = chainOf(state.region)[level - 1];
    if (unit && unit.frame) fitBox(unit.frame, 0.35, true);
  }

  function mapKey(e) {
    const key = e.key;
    let done = true;
    if (key === '+' || key === '=') zoomMiddle(1 / 1.6);
    else if (key === '-' || key === '_' || key === '−') zoomMiddle(1.6);
    else if (key === 'h' || key === 'H') fitBox(home, CONFIG.margin, true);
    else if (key === 'x' || key === 'X') {
      // The panel's close button: from a place, no place chosen (the view stays); from an entry,
      // back to its place.
      const close = panel.querySelector('.panel-head .close');
      if (close) close.click();
    }
    else if (/^[0-3]$/.test(key) || key === 'r' || key === 'R') trailKey(key);
    else if (e.shiftKey && /^Digit[0-3]$/.test(e.code)) viewLevel(Number(e.code.slice(5)));
    else if (key === 'm' || key === 'M') setImmersive(!isImmersive());
    else if (key === 'f' || key === 'F') toggleFullscreen();
    else if (key === 'p' || key === 'P') cyclePanel(e.shiftKey);
    else if (key === 'l' || key === 'L') toggleRootClass('is-legend-off');
    else if (key === 'c' || key === 'C') toggleRootClass('is-bare');
    else if (key === 't' || key === 'T') toggleTimeline();
    else if (key === 'e' || key === 'E') unfoldPanel(e.shiftKey);
    else if (key === 'a' || key === 'A') openAllProvinces();
    else if (key === 'b' || key === 'B') openAllCities();
    else if (key === 'z' || key === 'Z') undoStep(e.shiftKey);
    else if (key === 'y' || key === 'Y') redoStep(e.shiftKey);
    else if (key === 'q' || key === 'Q') erasePeeks();
    else if (key.slice(0, 5) === 'Arrow' && mapHasKeys(e)) {
      // A tenth of the map in view per press.
      const h = view.w * (size.H / size.W);
      const dx = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
      const dy = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
      stopFlight();
      movedByHand = true;
      setView(view.cx + (dx * view.w) / 10, view.cy + (dy * h) / 10, view.w);
    } else done = false;
    if (done) e.preventDefault();
  }

  // ---------- the view across a switch of layout or language ----------
  //
  // Both switches load the page again (js/i18n.js says so with the event foodmap:switch just
  // before). The view goes along, in this tab's session storage, for the next load only: a view
  // framed on purpose is framed again for the new layout, one moved by hand keeps its centre and
  // zoom. So do the places opened without choosing, with their history for Z. Any other load (a
  // reload, back, a link) starts afresh.

  const CARRY_KEY = 'foodmap-view';

  document.addEventListener('foodmap:switch', function () {
    const saved = {
      region: state.region,
      item: state.item,
      collection: state.collection,
      collectionFrom: plainFrom(collectionFrom),
      entryFrom: plainEntry(entryFromCollection()),
      view: { cx: view.cx, cy: view.cy, w: view.w },
      frame: !movedByHand && lastFrame && lastFrame.region === state.region ? { box: lastFrame.box, pad: lastFrame.pad } : null,
      // The places opened without choosing go along too, with their history for Z.
      peeks: { soft: peeks.soft, background: Array.from(peeks.background), history: peeks.history, future: peeks.future },
    };
    try {
      sessionStorage.setItem(CARRY_KEY, JSON.stringify(saved));
    } catch (error) {
      // Without storage the new page frames the place afresh.
    }
  });

  /** The view saved by a switch, if this load opens on the same place and entry; used once. */
  function takeCarriedView() {
    let saved = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(CARRY_KEY) || 'null');
      sessionStorage.removeItem(CARRY_KEY);
    } catch (error) {
      return null;
    }
    if (!saved || !saved.view) return null;
    const region = params.get('region') || null;
    const item = params.get('item') || null;
    const collection = pageFrom(params);
    return saved.region === region && saved.item === item && (saved.collection || null) === collection ? saved : null;
  }

  // ---------- the time axis on and off ----------
  //
  //   T  the time axis on and off, with a key only, as the axis itself is hidden (js/timeline.js).
  //      While it is on, the address carries timeline=1 and the chosen year; turned off and on
  //      again in the same page, it comes back at the year it had.

  let everyLoading = null; // the loading of every province for the time axis, once started
  let faintLoading = null; // the loading of the faint dots' file, once started

  /** The time axis needs every record's year, so with it on, every province is loaded, once. */
  function loadEveryProvince() {
    if (!everyLoading) {
      everyLoading = Promise.all(provinces.map(loadRecords)).then(
        function () {
          const all = [];
          for (const own of store.values()) for (const layer of LAYERS) for (const record of own[layer.key]) all.push(record);
          everyLoaded = true;
          timeline.setRecords(all);
          redrawFaint();
          applySelection();
          renderLegend();
          syncUrl(); // a year beyond the span is held within it, and the latest leaves the address
        },
        (error) => console.warn(error.message)
      );
    }
    return everyLoading;
  }

  /** The faint dots' file, which the map uses while the time axis is off; loaded once. */
  function loadFaintDots() {
    if (!faintLoading) {
      faintLoading = loadScript('js/data/dots.js?v=' + DATA.dotsVersion).then(
        () => redrawFaint(),
        (error) => console.warn(error.message)
      );
    }
    return faintLoading;
  }

  function toggleTimeline() {
    timeline.enabled = !timeline.enabled;
    timeline.render(); // shown once the records' years are known, hidden when off
    if (timeline.enabled) loadEveryProvince();
    else loadFaintDots();
    timeline.onChange(timeline.year); // everything that follows the year, and the address
  }

  // ---------- start ----------

  if (timeline.enabled) loadEveryProvince();

  const hide = (params.get('hide') || '').split(',').filter(Boolean);
  for (const layer of LAYERS) {
    if (hide.indexOf(layer.key) !== -1) {
      state.hidden.add(layer.key);
      layer.checkbox.checked = false;
    }
  }
  const startMetric = params.get('metric') || '';
  if (DATA.indicators.columns.some((c) => c.key === startMetric)) state.metric = startMetric;
  metricSelect.value = state.metric;

  measure();
  fitBox(home, CONFIG.margin, false);
  applyMetric();
  renderLegend();
  syncOptionsToggle();
  refreshCounts();
  refreshPoints();
  // A collection's page has no place or entry chosen.
  state.collection = pageFrom(params);
  if (state.collection === 'kind' || state.collection === 'farming') readFilter(params);
  state.item = state.collection ? null : params.get('item') || null;
  // A switch of layout or language reloads the page; it saves the view first (below), and the
  // page takes it back, once, if it opens on the same place and entry.
  const carried = takeCarriedView();
  if (state.collection) {
    collectionFrom = (carried && carried.collectionFrom) || (history.state && history.state.collectionFrom) || null;
  } else if (state.item) {
    const opener = (carried && carried.entryFrom) || (history.state && history.state.entryFrom);
    entryFrom = opener && opener.item === state.item ? opener : null;
  }
  selectRegion(state.collection ? null : params.get('region'), { jump: !carried, keepItem: true, keepCollection: true });
  if (state.item) showItem(state.item);
  if (carried) {
    if (carried.peeks) {
      peeks.soft = carried.peeks.soft || null;
      peeks.background = new Set(carried.peeks.background || []);
      peeks.history = carried.peeks.history || [];
      peeks.future = carried.peeks.future || [];
      refreshMap();
    }
    measure();
    if (carried.frame) fitBox(carried.frame.box, carried.frame.pad, false);
    else {
      setView(carried.view.cx, carried.view.cy, carried.view.w);
      movedByHand = true;
    }
  }

  if (!timeline.enabled) loadFaintDots();

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(function () {
      measure();
      setView(view.cx, view.cy, view.w);
    }).observe(svg);
  }
  window.addEventListener('scroll', measure, { passive: true });
  // Across the breakpoint the map changes size and the panel moves, so what was framed is framed
  // again for the new layout, once it is laid out (after the modern layout's own step, above).
  onLayoutChange(() => setTimeout(reframe, 0));

  // The shading is painted by this script, so it is painted again when the theme changes.
  THEME.onChange(function (scheme) {
    RAMP = RAMPS[scheme];
    applyMetric();
    renderLegend();
  });

  // A small handle for trying things from the browser console.
  window.foodMap = {
    state: state,
    config: CONFIG,
    units: units,
    selectRegion: selectRegion,
    setMetric: setMetric,
    focusRecord: focusRecord,
    openItem: openItem,
    view: () => Object.assign({ pixelsPerUnit: size.W / view.w }, view),
  };
});
