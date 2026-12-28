/**
 * The page: the map, the panel and all they do.
 *
 * One SVG holds the whole map. Geometry is projected once; panning and zooming only change the
 * SVG viewBox. Data arrives as generated scripts built from the files in data/. Two load at the
 * start: the province shapes (built/regions.js) and a summary (built/summary.js). The rest
 * load when they are needed: the shapes inside a province and its records when it is opened
 * (built/units/, built/records/), and the search index when the search box is first used.
 *
 * The page starts once core/js/i18n.js says the language is ready. In Traditional Chinese that is
 * when the table of converted names has loaded; each file of data is then put into that script
 * as it arrives, with TEXT.localise.
 */
window.AtlasText.ready.then(function () {
  'use strict';

  const { decodeRing, Projector } = window.AtlasGeo;
  const Timeline = window.AtlasTimeline;
  const REGIONS = window.ATLAS_REGIONS;
  const DATA = window.ATLAS_DATA;
  const TEXT = window.AtlasText;
  const t = TEXT.t; // the words of the interface, by key: see core/js/i18n.js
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

  // What this map's topic sets (window.AtlasSettings) and, once its parts are in, what they add (see "the topic").
  const SETTINGS = window.AtlasSettings || {};
  // The one sort of thing with areas on the map, or null: `sort`, the word of its pages, and what else is
  // said of it in the settings and by its part of the topic.
  const AREAS = SETTINGS.areas || null;
  // The table of figures the provinces may be shaded by; without one the menu has none.
  const FIGURES = DATA.indicators || { columns: [] };
  const parts = [];

  /** The first answer the topic's parts have to `name`, or null: each may have a function of that name. */
  function ask(name, ...args) {
    for (const part of parts) {
      const answer = part[name] ? part[name](...args) : null;
      if (answer != null) return answer;
    }
    return null;
  }

  /** All their answers, each a list, as one. */
  function gather(name, ...args) {
    return parts.flatMap((part) => (part[name] ? part[name](...args) || [] : []));
  }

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
    features: {
      // The time axis is built but hidden. See core/js/timeline.js.
      timeline: false,
    },
  };

  // The categories of the entries that have dots, in the settings' order, which is that of every list of
  // them: switches, legend, counts, panels. CATEGORIES in the topic's own file for the build (topic.py) holds the
  // same order, and must change with it: the search file names a category by its place there, and the home panel's
  // sources follow it.
  //
  // Naming rule: `label` is the one official name of a category and is used everywhere text has
  // room (panel, legend, search, hover). `one` is its singular. `short` appears only on the
  // switches above the map, where space is tight; each short name uses a different word, and
  // the switch shows the full name on hover and to screen readers. The names themselves are among the
  // topic's texts, under layer.<key>.
  const LAYERS = (SETTINGS.categories || []).map((key) => ({
    key: key,
    label: t('layer.' + key + '.label'),
    one: t('layer.' + key + '.one'),
    short: t('layer.' + key + '.short'),
  }));
  const LAYER = {};
  for (const layer of LAYERS) LAYER[layer.key] = layer;
  // One more category may be of entries tied to a province, not a point: they have no dots and no switch.
  const PROVINCIAL = SETTINGS.provincial ? { key: SETTINGS.provincial, label: t(SETTINGS.provincial + '.label'), one: t(SETTINGS.provincial + '.one') } : null;
  // Two of the categories may share entries. One of the first that is also in the second ("dual" in its
  // record) is drawn, listed and searched as one of the first, with a small dot of the second's colour after its name in
  // lists. Either switch shows it, and it counts in both categories; a place's total counts it once.
  const PAIR = SETTINGS.pair ? Object.assign({}, SETTINGS.pair, { first: LAYER[SETTINGS.pair.first], second: LAYER[SETTINGS.pair.second] }) : null;
  // The category of a row in the files of entries by family that names none, as most do.
  const USUAL = SETTINGS.usual || (LAYERS[0] || {}).key;
  // One-hue ramp for shading provinces by a number. On the light theme it runs from pale to
  // deep. On the dark theme it runs the other way, from a blue close to the dark land up to a
  // bright one, so that in both a low figure stays quiet and a high one stands out.
  const THEME = window.AtlasTheme;
  const RAMPS = {
    dark: ['#16263a', '#1a3352', '#1c416b', '#1e4f85', '#215e9f', '#256dba', '#2a78d6', '#3987e5', '#5598e7', '#6da7ec', '#86b6ef', '#9ec5f4', '#b7d3f6'],
    light: ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b'],
  };
  let RAMP = RAMPS[THEME.scheme()];
  // A phone or a wide screen: core/js/theme.js holds the rule, the same as the styles'.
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

  /** The names of a sort's members (SORTS), joined with "&" before the last, because "and" is part of some names. */
  function memberNames(sort, members) {
    return joinNames((members || []).map((member) => t(sort + '.' + member)));
  }

  /** Names as one text: "a, b & c", or with another word before the last, and 甲、乙、丙 in Chinese. */
  function joinNames(names, last) {
    return withMarks(names, last).join('');
  }

  /** The same for nodes, or texts and nodes: a list of them with the marks between. */
  function withMarks(items, last = ' & ') {
    return items.flatMap((item, i) => (!i ? [item] : [CHINESE ? '、' : i === items.length - 1 ? last : ', ', item]));
  }

  /** The members of a sort that an entry (or a page whose entries share them) has. */
  const membersIn = (record, sort) => record[SORTS[sort].field] || [];

  /**
   * The sort an entry goes by, or null: the one that `leads` where the entry has members of it, as another
   * sort's then say something else of it; or the first it has any of.
   */
  function sortKey(record) {
    const has = Object.keys(SORTS).filter((sort) => membersIn(record, sort).length);
    return has.find((sort) => SORTS[sort].leads) || has[0] || null;
  }

  /** What an entry is: the names of its members of the sort it goes by; '' for one with none. */
  function sortOf(record) {
    const sort = sortKey(record);
    return sort ? memberNames(sort, membersIn(record, sort)) : '';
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
   * The line above a name: "‹" and what the page is in, one level up; Esc does the same (goUp).
   * The two stand side by side, so a long name wraps in its own column, in line with its first
   * word. The arrow is not read out; the button is named "Up to …" instead.
   */
  function upLine(above) {
    const label = t('panel.up', { place: above });
    return el(
      'button',
      { type: 'button', class: 'up', 'aria-label': label, title: t('tip.key', { label: label, key: 'Esc' }), onclick: goUp },
      el('span', { class: 'up-arrow', 'aria-hidden': 'true', text: '‹' }),
      el('span', { text: above })
    );
  }

  /** The head of a page in the panel: its title, and the button that leaves it, as X does. */
  function panelHead(title) {
    const label = t('panel.close');
    return el('div', { class: 'panel-head' }, title, el('button', { type: 'button', class: 'close', 'aria-label': label, title: t('tip.key', { label: label, key: 'X' }), onclick: leavePage }, crossIcon()));
  }

  /** A chevron, pointing to a page a block opens (on screens without hover, where nothing else shows it). */
  function chevronIcon() {
    const icon = svgEl('svg', { class: 'chevron', viewBox: '0 0 16 16', 'aria-hidden': 'true' });
    icon.append(svgEl('path', { d: 'M6 3.5l4.5 4.5L6 12.5' }));
    return icon;
  }

  /** A cross for the panel's close button, drawn like the one that closes the search. */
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
  // The entries of a collection whose page is open, over everything else (see "rings").
  const gRings = svgEl('g', { id: 'g-rings', class: LAYERS.length ? 'layer-' + LAYERS[0].key : null });
  gPoints.after(gRings);
  // The areas of the pages that have them, over the land and under everything else (see "areas").
  const gAreas = svgEl('g', { id: 'g-areas' });
  // Their boundaries alone, on any other page (see "boundaries of the areas").
  const gBoundaries = svgEl('g', { id: 'g-boundaries' });
  const openOutline = document.getElementById('open-outline');
  // One of them within the selected place, while its line in the panel is pointed at (see "an area within a place").
  const gWithin = svgEl('g', { id: 'g-within' });
  openOutline.before(gAreas, gBoundaries, gWithin);
  const gAreaNames = svgEl('g', { class: 'area-names' });
  gLabels.append(gAreaNames);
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
    metricBefore: null, // on the areas' own pages, the shading before one chosen over them; null while the areas have the colours
    hidden: new Set(),
    boundaries: false, // whether the areas' boundaries are shown on the pages that are not theirs
    boundariesOver: true, // and whether they are there while the areas colour the land
    focus: null,
    item: null, // the entry whose own page fills the panel, as its id
    collection: null, // the collection whose own page fills the panel, as its id; no place is chosen then
  };
  const timeline = new Timeline({
    enabled: CONFIG.features.timeline || params.get('timeline') === '1',
    designated: (record) => ask('designated', record), // see "the topic"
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

  /** A box with nothing in it yet, for growBox. */
  const noBox = () => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

  /** Make a box take in another, or a point given as one, and give it back. */
  function growBox(box, other) {
    box.x0 = Math.min(box.x0, other.x0);
    box.y0 = Math.min(box.y0, other.y0);
    box.x1 = Math.max(box.x1, other.x1);
    box.y1 = Math.max(box.y1, other.y1);
    return box;
  }

  /** Path data for a list of encoded polygons, and the box that frames their main body. */
  function trace(polys, scale, whole) {
    let d = '';
    const boxes = [];
    for (const poly of polys) {
      const box = noBox();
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
      if (whole || (b.x1 > main.x0 - reachX && b.x0 < main.x1 + reachX && b.y1 > main.y0 - reachY && b.y0 < main.y1 + reachY)) growBox(frame, b);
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

  /** The same for a place known by a file's row: its id, its name as the file has it, its English name and that one's tag, if any. */
  function placeName(id, name, en, tag) {
    return TEXT.writtenAs(id, 'name', name) + (en && !CHINESE ? ' ' + englishName(en, tag) : '');
  }

  /** The same as fullName with the short name: 四川 Sichuan, 阿坝 Ngawa, or 四川 and 阿坝. */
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

  /** The name of a column of figures the provinces may be shaded by. */
  function figureName(column) {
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
      if (p && id === enclave.to) p.enclosed = { from: enclave.from, d: ring };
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

  const RECORD_KEYS = (PROVINCIAL ? [PROVINCIAL.key] : []).concat(LAYERS.map((layer) => layer.key));
  // province id -> { category: its entries, … }, once loaded.
  // An entry with several places has them in `parts`, each a record of its own for its dot (see splitPlaces).
  const store = new Map();
  let everyLoaded = false; // with the time axis on, every province is loaded (loadEveryProvince)
  const recordLoads = new Map(); // province id -> Promise for its file
  // record id -> { record, layer }, for the provinces loaded. The id of any place of an entry
  // with several places leads to the entry itself.
  const recordById = new Map();
  // Every entry by id, those without dots too: { record, layer }, where they have no layer.
  const entryById = new Map();
  // An entry's title as its source writes it: Simplified for the mainland's sources, Traditional
  // for those of the other regions. Kept from before the file is put into the script of
  // the interface, for the name in the address.
  const sourceNames = new Map();
  const ownScript = new Set(); // the ids of entries whose source writes in Traditional Chinese
  let wantedFocus = null; // { id, options }: a record to mark once its province's records are in

  function loadRecords(province) {
    if (!recordLoads.has(province.id)) {
      const src = 'built/records/' + province.id.replace(':', '-') + '.js?v=' + DATA.recordsVersion;
      recordLoads.set(
        province.id,
        loadScript(src).then(function () {
          const file = (window.ATLAS_RECORDS || {})[province.id];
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
                if (known.layer) recordById.set(one.id, known);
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
      const src = 'built/details/' + (TEXT.converted ? TEXT.lang + '/' : '') + provinceId.replace(':', '-') + '.js?v=' + DATA.detailsVersion;
      detailLoads.set(
        provinceId,
        loadScript(src).then(
          () => (window.ATLAS_DETAILS || {})[provinceId] || {},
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

  // With the time axis on, an entry of the pair's first category that was in the second before (the year it
  // joined the first is in the field PAIR.firstSince names) is in the second alone until that year: a dot
  // in its colour, shown by its switch, and counted and listed with it, with no
  // mark of an entry in both. One that was in the first before the second
  // (PAIR.secondSince) is in the first alone until then. From the later year it is in both,
  // as with the axis off. An entry's own page still gives all it is.

  /** Whether an entry of the pair's first category is in the second alone at the chosen year. */
  function secondAlone(record) {
    return Boolean(PAIR && record[PAIR.firstSince]) && !timeline.reaches(record[PAIR.firstSince]);
  }

  /** Whether an entry is in both categories of the pair at the chosen year. */
  function dualAt(record) {
    return Boolean(record.dual) && timeline.reaches(record[PAIR.firstSince] || record[PAIR.secondSince]);
  }

  /** The keys of the categories an entry of category `key` is in at the chosen year, the one it is listed in first. */
  function keysAt(record, key) {
    return secondAlone(record) ? [PAIR.second.key] : dualAt(record) ? [PAIR.first.key, PAIR.second.key] : [key];
  }

  /** The category an entry of `layer` is in at the chosen year. */
  function layerAt(record, layer) {
    return secondAlone(record) ? PAIR.second : layer;
  }

  /**
   * A province's entries in one category at the chosen year: those of the pair's first that are in the second
   * alone then are among the second's, by their first year, and not among the first's.
   */
  function inCategory(own, key) {
    const there = own[key].filter((r) => timeline.accepts(r) && !secondAlone(r));
    if (!PAIR || key !== PAIR.second.key) return there;
    const alone = own[PAIR.first.key].filter((r) => secondAlone(r) && timeline.accepts(r));
    return alone.length ? there.concat(alone).sort((a, b) => timeline.firstYear(a) - timeline.firstYear(b)) : there;
  }

  /** How many records a province has in one category, at the chosen year. */
  function countOf(province, key) {
    const own = store.get(province.id);
    if (own) return inCategory(own, key).length + (PAIR && key === PAIR.second.key ? dualOf(province) : 0);
    return (DATA.counts[province.id] || {})[key] || 0;
  }

  /** How many of a province's entries are in both categories of the pair, at the chosen year. */
  function dualOf(province) {
    if (!PAIR) return 0;
    const own = store.get(province.id);
    if (own) return own[PAIR.first.key].filter((r) => dualAt(r) && timeline.accepts(r)).length;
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
  // one generated file per opened unit (built/units/). One branch is open at a time: the
  // selected unit and the units above it.

  const lower = new Map(); // id -> { id, name, short, parent }: places known by name only
  const lowerKids = new Map(); // unit id -> the ids of such places directly under it
  const loads = new Map(); // unit id -> Promise for the file that describes its parts
  const drawn = new Map(); // unit id -> { group, base, labels } while its parts are on the map
  const tallies = new Map(); // province id -> Map(place id -> number of records there)
  let wanted = null; // { id, options, on }: a selection waiting for the file of the unit `on`

  // Places opened on the map without being chosen: one by a soft click, which a new soft
  // click replaces, and any number by background clicks (Cmd or Ctrl). A hard
  // choice (a click, Esc, the trail, search) clears them all. See "soft, view, background and outline clicks".
  // outlined: the places whose parts an outline click shows, which are not open: their dots stay faint.
  // round: moved on by each clearing. history: the steps that opened or erased them, for Z.
  const peeks = { soft: null, background: new Set(), outlined: new Set(), round: 0, history: [], future: [] };

  // The cities and regions that are provinces of their own: a page with an area shows them whole.
  const CITY_PROVINCES = new Set(['cn:110000', 'cn:120000', 'cn:310000', 'cn:500000', 'cn:810000', 'cn:820000']);

  /** The places whose parts are shown though they are not open: by outline clicks, and, for the
   *  member whose page, or whose branch's page, is open, its provinces and the cities that only
   *  some counties of are in its area. */
  function outlinedIds() {
    return Array.from(peeks.outlined).concat(areaProvinces().filter((id) => !CITY_PROVINCES.has(id)), areaCities());
  }

  /** The ids of the places open on the map: the chosen one and the ones opened without choosing. */
  function openIds() {
    const ids = [];
    if (state.region) ids.push(state.region);
    if (peeks.soft) ids.push(peeks.soft);
    for (const id of peeks.background) ids.push(id);
    return ids;
  }

  /** Every unit drawn with its parts: each open or outlined place's chain, the units that open,
   *  parents first. */
  function openBranch() {
    const branch = [];
    for (const id of openIds().concat(outlinedIds())) for (const unit of chainOf(id)) if (opens(unit) && branch.indexOf(unit) === -1) branch.push(unit);
    return branch;
  }

  /** The provinces open on the map, whose dots are drawn; not those only outlined. */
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
      const src = 'built/units/' + unit.id.replace(':', '-') + '.js?v=' + REGIONS.unitsVersion;
      loads.set(
        unit.id,
        loadScript(src).then(function () {
          const file = (window.ATLAS_UNITS || {})[unit.id];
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

  /** The line around each unit the selected one sits in, and each place opened or outlined without choosing. */
  function syncOpenOutline() {
    const around = new Set(chainOf(state.region).slice(0, -1));
    for (const id of [peeks.soft].concat(Array.from(peeks.background), Array.from(peeks.outlined))) if (units.has(id)) around.add(units.get(id));
    openOutline.setAttribute('d', Array.from(around, outlineOf).join(''));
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
  // The entries in both categories of the pair have groups of their own, after the first's, as
  // either switch shows them.
  const dual = { key: 'dual' };
  // The dots are drawn in another order from the lists' (the settings' `dotOrder`): the many first and the few
  // last, on top, so they are not hidden.
  const DOT_ORDER = (SETTINGS.dotOrder || LAYERS.map((layer) => layer.key)).flatMap((key) => (PAIR && PAIR.first.key === key ? [LAYER[key], dual] : [LAYER[key]]));
  // The faint grey dots of the entries outside the families the map singles out (see "families
  // on the overviews of the sorts"), one group for each category as the file of positions has them,
  // under every coloured faint dot.
  const greyGroups = new Map(DOT_ORDER.map((layer) => [layer.key, svgEl('g', { class: 'others' })]));
  for (const group of greyGroups.values()) gFaint.append(group);
  // Under each faint dot in colour, while grey ones are drawn, a dot of the land's colour hides
  // any grey dot in the same place, so the colour is not dulled.
  const knockGroup = svgEl('g', { class: 'knock' });
  gFaint.append(knockGroup);
  // The dots that carry a ring (see "rings") are in a second set of groups over all of the others', so no
  // other dot covers them.
  for (const set of ['group', 'ringed', 'faint']) {
    for (const layer of DOT_ORDER) {
      layer[set] = svgEl('g', { class: 'layer ' + (layer === dual ? 'layer-' + PAIR.first.key + ' layer-dual' : 'layer-' + layer.key) });
      (set === 'faint' ? gFaint : gPoints).append(layer[set]);
    }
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

  /** The group a dot is drawn in: its category's, at the chosen year (see secondAlone), of those with a ring if it has one. */
  function groupOf(entry) {
    const layer = secondAlone(entry.record) ? PAIR.second : dualAt(entry.record) ? dual : entry.layer;
    return entry.ringed ? layer.ringed : layer.group;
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
  // time axis on they are drawn from the records instead, and on the overview of a sort from the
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
    // The file keeps the entries in both categories of the pair apart, under "dual".
    const kinds = LAYERS.flatMap((layer) => [layer].concat(PAIR && layer === PAIR.first ? [dual] : []));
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
   * Faint dots in the form of built/dots.js, from entries at hand. `each(visit)` calls
   * visit(entry, category, province id) for every entry; each place of an entry is a dot, shown
   * from its own year when the time axis is on.
   */
  function faintFrom(each) {
    const file = {};
    each(function (entry, key, region) {
      const own = file[region] || (file[region] = {});
      const at = secondAlone(entry) ? PAIR.second.key : dualAt(entry) ? 'dual' : key;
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
        for (const row of familyRows) visit(row, row.layer || USUAL, row.region);
      });
      if (!timeline.enabled) grey = withoutFamilies(window.ATLAS_DOTS);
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
    } else file = window.ATLAS_DOTS || null;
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
      const key = row.dual ? 'dual' : row.layer || USUAL;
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

  // ---------- families on the overviews of the sorts, and on their members' pages ----------
  //
  // The map singles out families of a sort's members (SORTS), in three tiers. On a sort's overview
  // they are the families open in the panel; on a member's
  // page, its family, whose own entries are ringed above the rest (see "rings"). The
  // families' entries are faint dots in colour, and dots in the provinces opened; every other entry
  // (on the overview of one sort those that only another sorts among them) is a faint grey
  // dot, in open provinces too, where it is drawn among the dots (as `.is-other`), since a browser
  // was seen to leave faint dots over an opened province undrawn. All follow the category switches
  // (and the chosen year, with the time axis on). The legend counts the families' entries by
  // category and the others in one line. On an overview each province not open shows the number of
  // the families' entries; a member's page, like every collection's, shows none. With the filter
  // off, the map is as on any other collection's page. The entries come from the families' files,
  // fetched as they are needed.

  // What is chosen on each overview (SORTS), none at first: the families open in the
  // panel, and single members the map singles out besides them, set only by the
  // address (filter=<sort>:<family>,1544, see readFilter): no button, fold or text shows those, and
  // nothing public names them. A member whose family is chosen is left out, as the family holds it;
  // "All" clears both.
  const chosen = {};
  for (const sort of Object.keys(SETTINGS.sorts || {})) chosen[sort] = { families: new Set(), members: new Set() };
  // The overviews whose filter is off: nothing chosen, not even "All", so the
  // map shows every entry in its own colour, as on other pages. Off is never the first state.
  const filterOff = new Set();
  let familyRows = null; // while the map follows families: their entries, each once
  let following = null; // and what it follows: { field, every, members }
  let shownKey = ''; // the key of familiesWanted() they were drawn for

  /** The members of a family, those with entries, in the overview's order. */
  function sortMembers(sort, family) {
    return Object.keys(COLLECTIONS[sort].members).filter((member) => SORTS[sort].familyOf[member] === family);
  }

  /**
   * What the map should single out now, as a key: '' for nothing, else the sort and its members
   * (sort:one,another) or * for every one. A member's page singles out its family; an overview, the
   * families and members chosen there, or every family under "All".
   */
  function familiesWanted() {
    const collection = state.collection && COLLECTIONS[state.collection];
    for (const sort of Object.keys(SORTS)) {
      if (collection && collection[sort]) return sort + ':' + sortMembers(sort, SORTS[sort].familyOf[collection[sort]]).sort().join(',');
    }
    const sort = state.collection;
    if (!SORTS[sort]) return '';
    if (filterOff.has(sort)) return '';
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
    Promise.all(Array.from(new Set(Array.from(members, file))).map((name) => loadFamily(sort, name))).then(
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
   * The overview's filter from an address (filter=<sort>:<family>,<family>), into `chosen`. A value with a
   * prefix starts a group, and the values after it belong to it, so another group can follow.
   * Values before any prefix, groups other than the
   * overview's own and values not known are left out. The group takes families by their codes
   * and single members by their
   * numbers, as a member's page does (1544; also 01544 or a former
   * number); a member whose family is in it too is left out. No filter is "All", every family; the
   * value off (filter=<sort>:off) is nothing chosen, and counts only alone in its group.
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
   * their pages' addresses write them, smallest first, so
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
    return switchedOn(row, row.layer || USUAL);
  }

  /** How many of the families' entries each province has, by the switches and the year. */
  function familyCounts() {
    const counts = new Map();
    for (const row of familyRows) {
      if (timeline.accepts(row) && rowVisible(row)) counts.set(row.region, (counts.get(row.region) || 0) + 1);
    }
    return counts;
  }

  /** How many of the families' entries are in a category, at the year; one in both of the pair is in each. */
  function familyPlaced(layer) {
    return familyRows.filter((row) => timeline.accepts(row) && keysAt(row, row.layer || USUAL).indexOf(layer.key) !== -1).length;
  }

  // ---------- pointing on the overviews ----------
  //
  // While a row of an overview is pointed at in the panel (or has the keys), what it stands for has rings: a
  // member's entries, as on its own page (syncRings), those of a family, open or not, by its heading,
  // those of a collection or, by its heading, a list's collections together, or
  // on a category's overview an entry in no collection. The counts under the provinces, which are of the families chosen, are hidden meanwhile; the colours of
  // the other dots stay by what is chosen. The headings of the sections of a category's overview,
  // which open nothing, do nothing. The address stays as it is.

  const POINT_WAIT = 60; // ms before the map follows, so that it is still while the pointer crosses from line to line
  let pointedAt = null; // what the map shows for it, on the overview `on`: { on, page }, { on, entry }, { on, family } or { on, list }, or null
  let pointTimer = 0;

  /** Have the map follow what is pointed at (see pointedAt), or null for nothing; `now` without the wait. */
  function pointRow(what, now) {
    clearTimeout(pointTimer);
    if (!what && !pointedAt) return;
    const follow = function () {
      pointedAt = what;
      syncRings();
    };
    if (now) follow();
    else pointTimer = setTimeout(follow, POINT_WAIT);
  }

  // ---------- rings ----------
  //
  // While a collection's page is open, its entries are drawn as dots of their category with a ring around
  // them, over every other dot and every name, so the collection can be seen whole; names move off them where
  // there is room (layoutLabels). They answer to the pointer as dots do: their box on hover, their entry's page
  // on a click. On an overview, those of the row pointed at in the panel have rings meanwhile
  // (see "pointing on the overviews"); nothing moves for these. In a province whose
  // dots are on the map, an entry's own dot (or hollow dot) takes the ring, so each entry shows
  // once, in its place among the other dots. Elsewhere rings are drawn of their own; the place's
  // name is not shown there, and a row under it, a fixed distance on screen, could reach outside
  // the place at a far zoom, so they gather round the point itself.

  const rings = new Map(); // member id -> { node, x, y, member, wide }
  const ringBlocks = new Map(); // province id -> a block of hollow rings, as in wideBlocks
  let ringsFor = null; // the collection whose entries are drawn, or the family, list or entry pointed at
  let ringsOpen = ''; // the provinces whose dots were on the map when they were drawn
  let ringsPointed = false; // whether they are of a row pointed at, not of the page open
  const RING_SPREAD = 1.4;

  /** The page whose entries have rings: the one open, or on an overview the one pointed at, the family (sort:family), the list or the entry (its id). */
  function ringedPage() {
    const id = state.collection && COLLECTIONS[state.collection] ? state.collection : null;
    if (!id || !pointedAt || pointedAt.on !== id) return id;
    return pointedAt.page || pointedAt.list || (pointedAt.family ? pointedAt.on + ':' + pointedAt.family : pointedAt.entry.id);
  }

  /** Those entries, as membersOf gives them. */
  function ringedMembers(id) {
    if (COLLECTIONS[id]) return membersOf(id);
    if (pointedAt.entry) return Promise.resolve({ members: [pointedAt.entry] });
    if (pointedAt.list) {
      // Those of all its collections at the chosen year, each once.
      const held = Object.keys(COLLECTIONS).filter((one) => COLLECTIONS[one].list === id);
      return loadCollections().then((file) => ({ members: Array.from(new Map(held.flatMap((one) => file[one].members.filter((member) => inCollectionAt(COLLECTIONS[one], member)).map((member) => [member.id, member]))).values()) }));
    }
    const { field, familyOf, file } = SORTS[pointedAt.on];
    const family = pointedAt.family;
    return loadFamily(pointedAt.on, file(sortMembers(pointedAt.on, family)[0])).then((rows) => ({ members: rows.filter((row) => row[field].some((member) => familyOf[member] === family)) }));
  }

  /** The category of that page's entries; those of another say so in `layer`. */
  function ringLayer() {
    const page = COLLECTIONS[ringedPage()] || COLLECTIONS[state.collection]; // an entry's is its overview's
    const sort = SORTS[state.collection]; // and a family's its sort's
    return LAYER[(page && page.layer) || (sort && sort.layer)] || LAYERS[0];
  }

  function syncRings() {
    const id = ringedPage();
    const pointed = id !== null && id !== state.collection;
    const open = () => Array.from(pointsFor).sort().join(',');
    if (id === ringsFor && pointed === ringsPointed && open() === ringsOpen) return;
    gRings.textContent = '';
    // The last first, so that each finds the dot it was drawn before where it was.
    for (const ring of Array.from(rings.values()).reverse()) if (ring.dot) unringDot(ring.dot);
    rings.clear();
    ringBlocks.clear();
    ringsFor = null;
    ringsPointed = pointed;
    svg.classList.toggle('is-pointed', pointed); // hides the counts, which are of whole families
    syncLegend();
    refreshCounts(); // none on a collection's page
    layoutLabels();
    // An overview would ring its whole category.
    if (!id || (COLLECTIONS[id] && COLLECTIONS[id].overview)) return;
    ringedMembers(id).then(function (own) {
      if (ringedPage() !== id || ringsFor === id || !own) return;
      ringsFor = id;
      ringsOpen = open();
      gRings.setAttribute('class', 'layer-' + ringLayer().key);
      if (!ringsPointed) refreshPoints();
      drawRings(own.members);
      // The legend has its lines on the rings now, so what must show beside it is framed again.
      if (!ringsPointed && lastFrame && lastFrame.box.beside && !movedByHand) fitBox(lastFrame.box, lastFrame.pad, true);
    }, () => null);
  }

  /** Put a collection's ring on a dot of the map, for `member`, and draw it over the dots without one. */
  function ringDot(dot, member) {
    dot.ringed = true;
    dot.before = dot.node.nextSibling;
    groupOf(dot).append(dot.node);
    dot.node.classList.add('member');
    dot.node.classList.remove('is-other'); // whole, though its family may not be chosen
    dot.node.setAttribute('data-member', member.id);
    dot.node.insertBefore(svgEl('path', { class: 'member-ring', d: dot.node.querySelector('.pt-ring').getAttribute('d') }), dot.node.querySelector('.pt-ring'));
    rings.set(member.id, { node: dot.node, x: dot.x, y: dot.y, off: dot.off, member: member, wide: dot.wide, dot: dot });
  }

  /** Take it off again, and put the dot back in its place. */
  function unringDot(dot) {
    const node = dot.node;
    dot.ringed = false;
    if (points.get(dot.record.id) === dot) {
      const group = groupOf(dot);
      group.insertBefore(node, dot.before && dot.before.parentNode === group ? dot.before : null);
    } // else the dots were drawn again since
    dot.before = null;
    node.classList.remove('member');
    node.classList.toggle('is-other', !inShownFamilies(dot.owner));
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
      if (wide && !ringsPointed) ringBlocks.set(stack[0].region, { n: stack.length, across: across, spread: RING_SPREAD, shown: () => gRings.style.display !== 'none', nodes: stack.map((member) => ({ node: rings.get(member.id).node, off: rings.get(member.id).off })) });
    }
    showRings();
    syncLegend();
    layoutLabels();
  }

  /** The box over a ring: its entry's name, category, place and year (the earliest its sources give, as in the lists). */
  function memberSummary(member) {
    const year = member.earlier || member.since;
    return [member.title, layerAt(member, LAYER[member.layer] || ringLayer()).one, regionName(member.region) + (member.where || ''), year ? String(year) : ''].filter(Boolean);
  }

  /** Whether a collection's entry is shown, by its category's switch and, with the time axis on, its year. */
  function ringVisible(member) {
    if (!ringJoined(member)) return false;
    return switchedOn(member, member.layer || ringLayer().key);
  }

  /** Whether an entry of the collection whose rings are drawn is in it at the chosen year (a list's are taken so). */
  function ringJoined(member) {
    return !ringsFor || Boolean(LISTS[ringsFor]) || inCollectionAt(COLLECTIONS[ringsFor] || {}, member);
  }

  /**
   * Show each ring by its own entry's switch, as its dot would be: one in both categories of the pair by
   * either switch.
   */
  function showRings() {
    for (const ring of rings.values()) {
      if (!ring.dot) {
        ring.node.style.display = ringVisible(ring.member) ? '' : 'none';
        // One of the pair's first category that is in the second alone at the chosen year, in the second's colour.
        if (PAIR && !ring.member.layer) ring.node.classList.toggle('layer-' + PAIR.second.key, secondAlone(ring.member));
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

  /** Whether the entries in both categories of the pair are shown: by either switch. */
  function dualVisible() {
    return layerVisible(PAIR.first) || layerVisible(PAIR.second);
  }

  /** Whether a dot's category is switched on: { record, layer }, as in `points`. */
  function dotVisible(entry) {
    return switchedOn(entry.record, entry.layer.key);
  }

  /** Whether an entry of category `key` is switched on: by the switch of any category it is in at the chosen year. */
  function switchedOn(record, key) {
    return keysAt(record, key).some((one) => layerVisible(LAYER[one]));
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
    if (PAIR && layerVisible(PAIR.first) && layerVisible(PAIR.second)) n -= dualOf(p); // counted once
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
   * the overview of a sort while the map follows families: their entries.
   */
  function refreshCounts() {
    const open = openProvinces();
    const collection = Boolean(state.collection && COLLECTIONS[state.collection]);
    // On the overview of a sort, the entries of the families the map singles out.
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
    for (const layer of DOT_ORDER) {
      const on = layer === dual ? dualVisible() : layerVisible(layer);
      for (const group of [layer.group, layer.ringed, layer.faint]) group.style.display = on ? '' : 'none';
    }
    for (const [key, group] of greyGroups) group.style.display = (key === dual.key ? dualVisible() : layerVisible(LAYER[key])) ? '' : 'none';
    showRings();
    for (const entry of points.values()) {
      entry.node.style.display = timeline.accepts(entry.record) && !wideHidden(entry) ? '' : 'none';
      // One that was in one category of the pair alone first moves between the groups as the year changes.
      if (entry.record.dual && entry.node.parentNode !== groupOf(entry)) groupOf(entry).append(entry.node);
      // Outside the families the map singles out, a small grey dot that cannot be picked.
      entry.node.classList.toggle('is-other', !entry.ringed && !inShownFamilies(entry.owner));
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
  let aim = null; // the view a flight under way is going to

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
    turnAreaPatterns();
    svg.style.setProperty('--px', (1 / scale).toFixed(5) + 'px');
    svg.classList.toggle('is-far', scale < 1.6);
    if (scale < FAINT_SMALL !== faintSmall) {
      faintSmall = scale < FAINT_SMALL;
      for (const line of faintLines) line.path.setAttribute('d', faintSmall ? line.small : line.usual);
    }
    clearTimeout(labelTimer);
    labelTimer = setTimeout(layoutLabels, 90);
  }

  // Where a place's name may move to keep clear of a collection's rings, in screen pixels:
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
    // A collection's rings are drawn over the names, so names and blocks keep clear of them,
    // moving off them where one would cover them (LABEL_SHIFTS). Counts are not shown there.
    // For the rings of a page only pointed at nothing moves, as they come and go with the pointer.
    const ringBoxes = [];
    if (rings.size && !ringsPointed && gRings.style.display !== 'none') {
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
        if (!heads.has(id)) heads.set(id, { p: p, boxes: [], rings: null, nodes: (faintWide.get(id) || []).slice() });
        const head = heads.get(id);
        const step = 11 * block.spread;
        const across = Math.min(block.n, block.across);
        const rows = Math.ceil(block.n / block.across);
        head.boxes.push({ x: p.anchor[0] * scale - (across * step) / 2, y: p.anchor[1] * scale - 15 * block.spread - (rows - 1) * step - step / 2, w: across * step, h: rows * step });
        if (blocks === ringBlocks) head.rings = head.boxes[head.boxes.length - 1];
        head.nodes.push(...block.nodes);
      }
    }
    const ZERO = [0, 0];
    const headed = new Map(); // province id -> where its name went: { at, box }
    const ringedHeads = []; // the boxes of the blocks of rings above the names, for the areas' names
    // A province only outlined keeps its name and count, as it is not open; its parts' names give way.
    for (const p of provinces) {
      if (!p.label || !p.anchor || !p.badge.shown || heads.has(p.id) || !drawn.has(p.id)) continue;
      headed.set(p.id, { at: ZERO, box: nameBox(p), counted: true });
      placed.push(nameBox(p), countBox(p));
    }
    for (const [id, head] of heads) {
      const p = head.p;
      const group = head.boxes.concat([nameBox(p)]);
      const at = (group.some(hitsRing) && LABEL_SHIFTS.find((s) => fitsAll(p, group, s))) || ZERO;
      for (const box of group) placed.push(moved(box, at));
      if (head.rings) ringedHeads.push(moved(head.rings, at));
      for (const item of head.nodes) shiftBy(item.node, [item.off[0] + at[0], item.off[1] + at[1]]);
      headed.set(id, { at: at, box: moved(nameBox(p), at) });
    }
    const partNames = []; // the names of parts that have room, with their boxes
    const partBox = function (kid) {
      const w = kid.short.length * 12 + 4;
      return { x: kid.anchor[0] * scale - w / 2, y: kid.anchor[1] * scale - 8, w: w, h: 16 };
    };
    const holdsName = (kid, box) => !kid.frame || ((kid.frame.x1 - kid.frame.x0) * scale >= box.w * 0.8 && (kid.frame.y1 - kid.frame.y0) * scale >= 15);
    /** Name a part `at` so far from its own place, in screen pixels, or not at all. */
    const showPart = function (kid, box, at) {
      kid.label.style.display = at ? '' : 'none';
      kid.label.style.transform = at && (at[0] || at[1]) ? 'translate(calc(var(--px) * ' + at[0] + '), calc(var(--px) * ' + at[1] + '))' : '';
      if (!at) return;
      placed.push(moved(box, at));
      partNames.push({ box: moved(box, at), node: kid.label });
    };
    // An open unit shows either the names of its parts or its own name, never both. Its own
    // name stays until at least a third of its parts have room for theirs. A part's name that
    // would cover a ring moves off it as a province's does (below), after those that fit where
    // they stand, but keeps its middle over its own part.
    const named = new Set();
    for (const id of Array.from(drawn.keys()).reverse()) {
      const kids = units.get(id).bySize.filter((kid) => kid.label);
      const before = placed.length;
      let shown = 0;
      const onRings = [];
      for (const kid of kids) {
        const box = partBox(kid);
        const room = !named.has(kid.id) && holdsName(kid, box);
        const fits = room && clear(box);
        showPart(kid, box, fits ? ZERO : null);
        if (fits) shown += 1;
        else if (room && hitsRing(box)) onRings.push([kid, box]);
      }
      for (const [kid, box] of onRings) {
        const at = LABEL_SHIFTS.find((shift) => clear(moved(box, shift)) && covers(kid, kid.anchor[0] + shift[0] / scale, kid.anchor[1] + shift[1] / scale));
        if (!at) continue;
        showPart(kid, box, at);
        shown += 1;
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
      if (headed.has(p.id) && headed.get(p.id).counted) {
        p.counted = true; // its room was kept above
        continue;
      }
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
    if (!areaNames.length) return;
    // On the overview of the areas, a province that the name of its member says already is not named.
    if (!areaSaid) areaSaid = areas.saidProvinces((id) => (AREAS.otherNames || []).indexOf(id) === -1);
    const said = memberOn(areasFor) ? new Set() : areaSaid;
    const others = ringBoxes.concat(ringedHeads).map((box) => ({ box: box }));
    for (const one of partNames) if (one.node.style.display !== 'none') others.push({ box: one.box, hide: () => (one.node.style.display = 'none') });
    for (const p of shown) {
      const hide = () => (p.label.style.display = 'none');
      if (said.has(p.id)) hide();
      else others.push({ box: p.box, hide: hide });
    }
    layoutAreaNames(scale, others);
  }

  function stopFlight() {
    cancelAnimationFrame(flight);
    clearTimeout(flightTimer);
    aim = null;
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
    if (box.beside) showBeside(target, box, side, cover);
    moveView(target, animate);
  }

  /**
   * Move the view `target` of a box, at the zoom it has, so that some of what lies beside the box
   * (`box.beside`) is in sight too, not behind the legend, which is at the lower left: two thirds of it, by the
   * shortest way right and up, or as much as there is room for with all of the box still in view.
   */
  function showBeside(target, box, side, cover) {
    const scale = size.W / target.w;
    const gap = 12;
    const px = (one) => ({
      x0: (one.x0 - target.cx) * scale + size.W / 2,
      x1: (one.x1 - target.cx) * scale + size.W / 2,
      y0: (one.y0 - target.cy) * scale + size.H / 2,
      y1: (one.y1 - target.cy) * scale + size.H / 2,
    });
    const own = px(box);
    const beside = px(box.beside);
    const rect = legend.getBoundingClientRect();
    const over = { x0: rect.left - size.left, x1: rect.right - size.left, y0: rect.top - size.top, y1: rect.bottom - size.top };
    const shared = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const free = { x0: 0, x1: size.W - side, y0: 0, y1: size.H - cover };
    const right = Math.max(0, free.x1 - gap - own.x1);
    const up = Math.max(0, own.y0 - gap);
    const steps = 12;
    let best = null;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const [dx, dy] = [(right * i) / steps, (-up * j) / steps];
        const at = { x0: beside.x0 + dx, x1: beside.x1 + dx, y0: beside.y0 + dy, y1: beside.y1 + dy };
        const seen = Math.min(2 / 3, (shared(at, free) - shared(at, over)) / ((at.x1 - at.x0) * (at.y1 - at.y0)));
        const way = Math.hypot(dx, dy);
        if (!best || seen > best.seen + 0.001 || (seen > best.seen - 0.001 && way < best.way)) best = { dx: dx, dy: dy, seen: seen, way: way };
      }
    }
    target.cx -= best.dx / scale;
    target.cy -= best.dy / scale;
  }

  /** Move the view to `target`, { cx, cy, w }, in a short flight if `animate`. */
  function moveView(target, animate) {
    stopFlight();
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animate || document.hidden || still) {
      setView(target.cx, target.cy, target.w);
      return;
    }
    aim = target;
    const from = Object.assign({}, view);
    const started = performance.now();
    const step = function (now) {
      const t = clamp((now - started) / 450, 0, 1);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      // Interpolate the width on a log scale so zooming feels even.
      const w = Math.exp(Math.log(from.w) + (Math.log(target.w) - Math.log(from.w)) * e);
      setView(from.cx + (target.cx - from.cx) * e, from.cy + (target.cy - from.cy) * e, w);
      if (t < 1) flight = requestAnimationFrame(step);
      else stopFlight();
    };
    flight = requestAnimationFrame(step);
    // If frames are paused the flight never runs, so land on the target once it should be over.
    flightTimer = setTimeout(function () {
      stopFlight();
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
    const going = aim;
    stopFlight();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false, target: e.target, going: going };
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
    lightArea(null);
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
    if (finished && !finished.moved && !finished.pinch && e.type === 'pointerup') {
      const mode = clickMode(e);
      const area = finished.target.closest('.area-link');
      if (area && !mode) {
        hideTooltip();
        openCollection(area.getAttribute('data-collection'));
      } else activate(area ? landUnder(e) : finished.target, mode, finished.going);
    }
  }

  /** The place under an area: what a click with a key held acts on there. */
  function landUnder(e) {
    const on = document.elementsFromPoint(e.clientX, e.clientY);
    return on.find((node) => svg.contains(node) && node.closest('.unit, .base, .prov')) || svg;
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

  // ---------- soft, view, background and outline clicks ----------
  //
  // Five clicks on the map, and the same presses of Enter on a place reached with Tab. A
  // click does three things: it moves the view to the place, opens it into its parts, and chooses
  // it. Shift keeps the view's move, Cmd or Ctrl the opening; Alt or Option alone shows the borders of
  // its parts. With Shift, Cmd or Ctrl held too, Alt changes nothing.
  //                         moves the view   opens its parts   chooses
  //   click (hard)                yes              yes             yes
  //   Shift + Cmd/Ctrl: soft      yes              yes             -     one; the next replaces it
  //   Shift: view click           yes              -               -
  //   Cmd/Ctrl: background        -                yes             -     many, adding up
  //   Alt: outline            if cut off      outlines only       -     many, adding up
  // An outline click shows the place's parts and no more, so the dots stay faint and the count
  // stays; it zooms out only for a place that is cut off (widenTo). A background click inside a
  // province only outlined opens the province.
  // On a dot, the view's move centres it and there is nothing to open: a soft or view click
  // centres it, a background or outline click does nothing, a click opens its entry. A background,
  // soft or outline click on an open place lands on one of its parts and opens or outlines that. Any change of the choice,
  // and Esc at the whole map, closes what soft, background and outline clicks opened, as a step that Z
  // undoes (see "undoing openings"). A view click leaves them.

  // Where Ctrl with a click is the right-click (some systems), the browser opens its menu for it
  // instead; such a press is then not a background click (menuOpened, kept from the press on).
  let menuOpened = false;
  svg.addEventListener('pointerdown', () => (menuOpened = false), true);
  svg.addEventListener('contextmenu', () => (menuOpened = true));

  /** Which click a press with these keys held is: 'soft', 'view', 'background', 'outline', 'none'
   *  or null (hard). */
  function clickMode(e) {
    const command = e.metaKey || e.ctrlKey;
    if (command && e.ctrlKey && menuOpened) return 'none';
    if (e.shiftKey) return command ? 'soft' : 'view';
    if (command) return 'background';
    return e.altKey ? 'outline' : null;
  }

  // ---------- undoing openings ----------
  //
  // Each soft click, background click, outline click, A, B and Q is a step in peeks.history, with the view from
  // just before it (hidden keys, like A and B):
  //   Z        undoes the last step; the view stays
  //   Shift+Z  undoes it and puts the view back as it was before it
  //   Q        closes every place opened without choosing, keeping the choice and the view; a
  //            step itself, so Z brings them back
  //   Y        redoes the last step undone; Shift+Y also moves the view as the step did (a soft
  //            click's place is framed again, an outline click zooms out if it has to). A new
  //            step clears what Y could redo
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
    else if (step.kind === 'outline') for (const id of step.ids) peeks.outlined.add(id);
    else if (step.kind === 'erase') {
      peeks.soft = null;
      for (const id of step.ids) peeks.background.delete(id);
      for (const id of step.outlined) peeks.outlined.delete(id);
    }
    peeks.history.push(step);
    refreshMap();
    if (withView && step.kind === 'soft') {
      const unit = units.get(step.after);
      if (unit && unit.frame) fitBox(unit.frame, 0.35, true);
    } else if (withView && step.kind === 'outline') widenTo(units.get(step.ids[0]), view);
  }

  function undoStep(withView) {
    let step = peeks.history.pop();
    while (step && step.kind === 'add' && !step.ids.length) step = peeks.history.pop(); // opened nothing
    if (!step) return;
    step.undone = true; // files still arriving for it (B) add nothing
    peeks.future.push(step); // for Y
    if (step.kind === 'soft') peeks.soft = step.before;
    else if (step.kind === 'add') for (const id of step.ids) peeks.background.delete(id);
    else if (step.kind === 'outline') for (const id of step.ids) peeks.outlined.delete(id);
    else if (step.kind === 'erase') {
      peeks.soft = step.before;
      for (const id of step.ids) peeks.background.add(id);
      for (const id of step.outlined) peeks.outlined.add(id);
    }
    refreshMap();
    if (withView) {
      // The view exactly as it was, not framed again (framing would make room for the card).
      stopFlight();
      setView(step.view.cx, step.view.cy, step.view.w);
      movedByHand = true;
    }
  }

  /** The close button of every page (and X): nothing chosen and the view as it is; like any
   *  change of the choice, it closes the places opened without choosing as a step. */
  function leavePage() {
    selectRegion(null, { fly: false });
  }

  /** Whether soft, background or outline clicks have opened anything. */
  function hasPeeks() {
    return Boolean(peeks.soft || peeks.background.size || peeks.outlined.size);
  }

  /** Close the places opened without choosing, as one step that Z undoes (Q, and any change of
   *  the choice). `quiet` leaves the redrawing to the caller. */
  function erasePeeks(quiet) {
    if (!hasPeeks()) return;
    const step = newStep('erase');
    step.before = peeks.soft;
    step.ids = Array.from(peeks.background);
    step.outlined = Array.from(peeks.outlined);
    pushStep(step);
    peeks.soft = null;
    peeks.background.clear();
    peeks.outlined.clear();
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
    let unit = units.get(shape.getAttribute('data-id'));
    const province = unit && chainOf(unit.id)[0];
    if (province && openProvinces().indexOf(province) === -1) unit = province; // only outlined, if that
    if (!unit || !opens(unit) || peeks.background.has(unit.id)) return;
    const step = newStep('add');
    addToBackground(step, [unit.id]);
    pushStep(step);
    refreshMap();
  }

  /** Show the borders of a place's parts. `going` is the view a flight was on its way to when the
   *  click stopped it, or null: the click counts from there, and the flight goes on. */
  function outlineOpen(shape, going) {
    const unit = units.get(shape.getAttribute('data-id'));
    if (!unit || !opens(unit)) return;
    const from = going || view;
    if (openBranch().indexOf(unit) === -1) {
      const step = newStep('outline');
      step.view = { cx: from.cx, cy: from.cy, w: from.w };
      step.ids.push(unit.id);
      pushStep(step);
      peeks.outlined.add(unit.id);
      refreshMap();
    }
    if (!widenTo(unit, from) && going && going !== aim) moveView(going, true);
  }

  /**
   * Bring a place that is cut off at the edge of the view `from` into sight, together with the
   * open and outlined places in sight there, the area of the page open among them. The
   * view moves over if they fit as it is, or zooms out, and never in. It stays where the whole
   * place is in sight, and where it is zoomed in on the place itself with nothing else open in
   * sight. Returns whether it moved.
   */
  function widenTo(unit, from) {
    if (!unit || !unit.frame) return false;
    const margin = 0.15;
    const scale = size.W / from.w;
    const seen = seenSize();
    const left = from.cx - from.w / 2;
    const top = from.cy - size.H / scale / 2;
    const sight = { x0: left, y0: top, x1: left + seen.w / scale, y1: top + seen.h / scale };
    const f = unit.frame;
    if (f.x0 >= sight.x0 && f.x1 <= sight.x1 && f.y0 >= sight.y0 && f.y1 <= sight.y1) return false;
    const box = { x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y1 };
    const above = chainOf(unit.id); // the place itself and those it lies in
    const places = new Set(openIds().concat(Array.from(peeks.outlined)));
    const others = Array.from(places, (id) => units.get(id)).filter((other) => other && above.indexOf(other) === -1 && showsIn(other, sight)).map((other) => other.frame);
    const page = areaFrame();
    if (page && meets(page, sight)) others.push(page);
    for (const other of others) growBox(box, other);
    const w = (box.x1 - box.x0) * (1 + margin);
    const h = (box.y1 - box.y0) * (1 + margin);
    if (w > sight.x1 - sight.x0 || h > sight.y1 - sight.y0) {
      if (!others.length && covers(unit, (sight.x0 + sight.x1) / 2, (sight.y0 + sight.y1) / 2)) return false;
      fitBox(box, margin, true);
      return true;
    }
    // They fit: over by no more than it takes to have them in sight with the margin.
    const over = (a0, a1, s0, s1, room) => Math.min(0, a0 - room - s0) || Math.max(0, a1 + room - s1);
    movedByHand = true;
    moveView(
      {
        cx: from.cx + over(box.x0, box.x1, sight.x0, sight.x1, (w - (box.x1 - box.x0)) / 2),
        cy: from.cy + over(box.y0, box.y1, sight.y0, sight.y1, (h - (box.y1 - box.y0)) / 2),
        w: from.w,
      },
      true
    );
    return true;
  }

  /** Whether two boxes meet. */
  function meets(a, b) {
    return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  }

  /** Whether a point of the map lies in a place's shape. */
  function covers(unit, x, y) {
    const path = drawn.has(unit.id) ? drawn.get(unit.id).base : unit.path;
    if (!path) return false;
    const probe = svg.createSVGPoint();
    probe.x = x;
    probe.y = y;
    return path.isPointInFill(probe);
  }

  /** Whether a place shows in a box, by its shape: 内蒙古's own box takes in most of the north. */
  function showsIn(unit, box) {
    const f = unit.frame;
    if (!f || !meets(f, box)) return false;
    const [x0, x1] = [Math.max(f.x0, box.x0), Math.min(f.x1, box.x1)];
    const [y0, y1] = [Math.max(f.y0, box.y0), Math.min(f.y1, box.y1)];
    for (let i = 0.5; i < 12; i++) for (let j = 0.5; j < 12; j++) if (covers(unit, x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * j) / 12)) return true;
    return false;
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

  /** A press that did not turn into a drag: open whatever was under it, as `mode` says. `going` is
   *  the view a flight it stopped was going to. */
  function activate(target, mode, going) {
    if (!target || !target.closest) return;
    const ring = target.closest('.member');
    if (ring) {
      // A collection's entry: a click opens its page, a soft or view click centres it.
      const found = rings.get(ring.getAttribute('data-member'));
      if (!found || (mode && mode !== 'soft' && mode !== 'view')) return;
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
      if (dot && (mode === 'soft' || mode === 'view')) {
        const box = boxOfDot(dot.getAttribute('data-id'), true);
        if (box) fitBox(box, 0, true);
      } else if (shape && mode === 'soft') softOpen(shape);
      else if (shape && mode === 'view') viewShape(shape);
      else if (shape && mode === 'outline') outlineOpen(shape, going);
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
      // Enter with Shift, Cmd/Ctrl or Alt is a soft, view, background or outline Enter, as those clicks are.
      menuOpened = false; // a key press opens no menu
      const mode = e.key === 'Enter' ? clickMode(e) : null;
      if (mode === 'soft') softOpen(shape);
      else if (mode === 'view') viewShape(shape);
      else if (mode === 'background') backgroundOpen(shape);
      else if (mode === 'outline') outlineOpen(shape, aim);
      else selectRegion(shape.getAttribute('data-id'), { fly: true });
    });
  }

  /** Bring a shape's place into view without choosing or opening it. */
  function viewShape(shape) {
    const unit = units.get(shape.getAttribute('data-id'));
    if (unit && unit.frame) fitBox(unit.frame, 0.35, true);
  }

  /** The size in pixels of the part of the map in view: above the phone's sheet or left of the wide
   *  screen's card, where it covers part of the map, as fitBox frames places. */
  function seenSize() {
    const cover = SHEET ? sheetCover() : 0;
    const side = SHEET ? cardCover() : 0;
    return {
      w: side > 0 && side < size.W * 0.8 ? size.W - side : size.W,
      h: cover > 0 && cover < size.H * 0.8 ? size.H - cover : size.H,
    };
  }

  // The buttons zoom about the middle of the map in view.
  function zoomMiddle(factor) {
    const seen = seenSize();
    zoomAt(size.left + seen.w / 2, size.top + seen.h / 2, factor);
  }
  document.getElementById('zoom-in').addEventListener('click', () => zoomMiddle(1 / 1.6));
  document.getElementById('zoom-out').addEventListener('click', () => zoomMiddle(1.6));
  document.getElementById('zoom-reset').addEventListener('click', () => fitBox(home, CONFIG.margin, true));

  // ---------- hover ----------

  /** The box over the map: the first line bold, followed by `lines.tags` if there are any. */
  function showTooltip(e, lines) {
    tooltip.textContent = '';
    const bar = lines.bar ? el('div', { class: lines.bar }) : null; // beside the first two lines, a name and what it is
    if (bar) tooltip.append(bar);
    lines.forEach(function (line, i) {
      const node = el(i === 0 ? 'strong' : 'span', { text: line });
      if (i === 0 && lines.tags) node.append(...lines.tags);
      (bar && i < 2 ? bar : tooltip).append(node);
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
   * The line under an entry's name in a list: where it is and who stands behind it. Every list
   * uses this, so an entry reads the same wherever it is met. `options.top` is the unit the
   * place is named from; `options.lead` goes in front; `options.kind` false leaves out its members of the
   * sort it goes by, for a list whose entries share them. What follows its place is its category's (`lineParts`), or
   * its year alone.
   */
  function detailLine(record, layer, options) {
    const o = options || {};
    const parts = [o.lead];
    if (layer && o.kind !== false) parts.push(sortOf(record));
    if (layer && o.top) parts.push(whereText(record, o.top));
    // One of the pair's first category, while it is listed with the second (see secondAlone), keeps its own line.
    const own = layer && record.dual ? PAIR.first : layer;
    if (own) parts.push(...(ask('lineParts', record, own) || [record.earlier || record.since]));
    return parts.filter(Boolean).join(' · ');
  }

  function recordSummary(entry) {
    const r = entry.record;
    const lines = [r.title, layerAt(r, entry.layer).one];
    lines.push(regionName(r.region) + whereText(r, r.region));
    lines.push(...gather('boxParts', r));
    // The bare year, as in the lists: the earliest the sources give.
    if (r.since) lines.push(String(r.earlier || r.since));
    lines.tags = listTags(r);
    return lines;
  }

  /**
   * One line per category that has records in a unit, with how many. Only
   * the categories switched on are counted, so the lines match what the map shows.
   */
  function countLines(unit) {
    const lines = [];
    if (unit.depth !== 1 && !store.has(provinceIdOf(unit.id))) return lines; // on their way (syncMap)
    for (const layer of LAYERS) {
      if (!layerVisible(layer)) continue;
      let n = unit.depth === 1 ? countOf(unit, layer.key) : recordsIn(layer, unit).length;
      if (PAIR && unit.depth !== 1 && layer === PAIR.second) n += recordsIn(PAIR.first, unit).filter(dualAt).length;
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
    const area = e.target.closest ? e.target.closest('.area-link') : null;
    const finger = e.pointerType === 'touch';
    if (area) {
      const id = area.getAttribute('data-collection');
      const shared = e.target.getAttribute('data-shared');
      if (!finger) lightArea(id, null, e.target.hasAttribute('data-other'));
      const lines = AREAS.summary(id, shared && shared.split(' '));
      const land = currentMetric() && document.elementsFromPoint(e.clientX, e.clientY).find((node) => node.matches('.unit, .prov'));
      if (land) lines.splice(-1, 0, shadedFigure(chainOf(land.getAttribute('data-id'))[0]));
      showTooltip(e, lines);
      return;
    }
    const part = e.target.closest ? e.target.closest('.unit') : null;
    const under = part || (e.target.closest ? e.target.closest('.prov') : null);
    lightArea(null, areasFor && under && !finger ? outlineOf(units.get(under.getAttribute('data-id'))) : null);
    if (part) {
      const unit = units.get(part.getAttribute('data-id'));
      if (hovered.id !== unit.id || !hovered.lines.length) hovered = { id: unit.id, lines: countLines(unit) };
      const lines = [fullName(unit)];
      if (currentMetric()) lines.push(shadedFigure(chainOf(unit.id)[0]));
      showTooltip(e, lines.concat(hovered.lines, areasHere(unit)));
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
        lines.push(v == null ? t('value.noneCap') : t('value.figure', { v: formatNumber(v) }));
        lines.push(fullName(p) + ' · ' + figureName(metric.column));
      } else {
        lines.push(fullName(p));
      }
      showTooltip(e, lines.concat(hovered.lines, areasHere(p), [t('tip.open')]));
      return;
    }
    hideTooltip();
  });
  svg.addEventListener('pointerleave', function () {
    hideTooltip();
    lightArea(null);
  });

  // ---------- shading provinces by a number ----------
  //
  // The areas may colour the map too (AREAS.sort in the menu), on any page by choice. On their own
  // pages they do so unasked. A shading chosen before waits until these pages are left. One chosen on them
  // is shown there, the areas being outlines over it, until the menu is set back or the pages are left; it then stays.

  const plainMap = el('option', { value: '', text: t('metric.none') });
  const byArea = AREAS && el('option', { value: AREAS.sort, text: t('metric.' + AREAS.sort) });

  /** The member or branch a page is of, among those with areas; null for their overview and for any other page. */
  function memberOn(id) {
    const page = AREAS && id && COLLECTIONS[id];
    return (page && page[AREAS.sort]) || null;
  }

  /** Whether a page is one of the areas' own: a member's, a branch's or the overview. */
  const ofAreas = (id) => Boolean(memberOn(id) || (AREAS && id && id === AREAS.sort));

  /** Whether the areas have the colours of the map. */
  const areasTinted = () => (ofAreas(state.collection) ? state.metricBefore === null : Boolean(AREAS) && state.metric === AREAS.sort);

  let shadedBy = null; // what the menu said when the map was last shaded

  /** Bring the menu and the map's colours in line with the page. */
  function syncShading() {
    // An entry opened from an area's page leads back there, to the map as it was.
    const opener = entryFromCollection();
    if (!ofAreas(state.collection) && !(opener && ofAreas(opener.collection))) state.metricBefore = null;
    const by = areasTinted() ? AREAS.sort : state.metric;
    // What a page shows by itself comes first in the menu.
    const first = ofAreas(state.collection) ? byArea : plainMap;
    if (first !== metricSelect.firstElementChild) {
      metricSelect.prepend(first);
      metricSelect.value = by;
    }
    if (by === shadedBy) return;
    shadedBy = by;
    metricSelect.value = by;
    svg.classList.toggle('has-tints', areasTinted());
    applyMetric();
    renderLegend();
    syncOptionsToggle();
  }

  /** The figure a province is shaded by, in words. */
  function shadedFigure(province) {
    const metric = currentMetric();
    const v = metric.values.get(province.id);
    return t('tip.whole', { place: province.name, value: v == null ? t('value.none') : t('value.figure', { v: formatNumber(v) }), name: figureName(metric.column) });
  }

  function currentMetric() {
    if (!state.metric || areasTinted()) return null;
    const columns = FIGURES.columns;
    const index = columns.findIndex((c) => c.key === state.metric);
    if (index < 0) return null;
    const values = new Map();
    let min = Infinity;
    let max = -Infinity;
    for (const p of provinces) {
      const row = FIGURES.rows[p.id];
      if (!row) continue;
      values.set(p.id, row[index]);
      if (row[index] < min) min = row[index];
      if (row[index] > max) max = row[index];
    }
    return { column: columns[index], index: index, values: values, min: min, max: max, national: FIGURES.national[index] };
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
      parts.base.classList.toggle('is-thin', areaCities().indexOf(id) !== -1);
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
    // The colours of the areas, while they colour the land; their own pages tell of them in the panel.
    const fields = el('ul', { class: 'legend-marks legend-areas' + (state.boundariesOver ? '' : ' is-edgeless') });
    if (land) {
      const field = (name, ...paints) => {
        const swatch = el('span', { class: 'swatch-area' + (paints.length ? '' : ' is-shared') }, ...paints.map(() => el('span', {})));
        paints.forEach((paint, i) => (swatch.children[i].style.background = areaPaint([paint])));
        fields.append(el('li', {}, swatch, el('span', { class: 'legend-name', text: t(name) })));
      };
      for (const [name, ...paints] of AREAS.legend(land)) field(name, ...paints);
    }
    if (boundariesShown()) marks.append(el('li', {}, el('span', { class: 'swatch-line' }), el('span', { class: 'legend-name', text: t('boundaries.label') })));
    legend.classList.toggle('has-marks', marks.childNodes.length + fields.childNodes.length > 0);
    for (const some of [marks, fields]) if (some.childNodes.length) legend.append(some);
    const metric = currentMetric();
    if (metric) {
      const block = el('div', { class: 'legend-metric' });
      block.append(el('div', { class: 'legend-title', text: t('legend.metric', { name: figureName(metric.column), year: FIGURES.year }) }));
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
      for (const key of keysAt(entry.record, entry.layer.key)) drawn.get(LAYER[key]).add(entry.record.entry || entry.record.id);
      if (entry.wide && dotVisible(entry)) hollow = true;
    }
    const ringed = new Set();
    const ringColours = new Set(); // the colours of the ringed dots: one, or the legend shows the ring alone
    for (const ring of ringsPointed ? [] : rings.values()) {
      if (!timeline.accepts(ring.member) || !ringJoined(ring.member)) continue;
      ringed.add(ring.member.entry || ring.member.id);
      ringColours.add(keysAt(ring.member, ring.member.layer || ringLayer().key)[0]);
      if (ring.wide && ringVisible(ring.member)) hollow = true;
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

  // Series of sources that the home panel's list folds into one line each, opened by a click (the settings'
  // `sourceGroups`): the sources whose ids start with the prefix (and, with `served`, whose link is on that host)
  // or, with `scheme`, those of that scheme, whoever issued them, under the heading
  // of the text key. The first group that fits a source takes it.
  const SOURCE_GROUPS = SETTINGS.sourceGroups || [];

  function sourceGroup(id) {
    const w = DATA.works[id];
    return SOURCE_GROUPS.find((g) => (g.scheme ? w.scheme === g.scheme : id.startsWith(g.prefix)) && (!g.served || (w.url && new URL(w.url).host === g.served)));
  }

  function sourceItem(id, inGroup, where) {
    const w = DATA.works[id];
    const item = el('li');
    // Inside a folded series the heading spells the issuer out, so its sources use the short form.
    const title = CHINESE ? w.zh : (inGroup && w.enShort) || w.en;
    const note = CHINESE ? w.noteZh : w.note;
    if (w.url) item.append(el('a', { href: w.url, target: '_blank', rel: 'noopener', text: title }));
    else item.append(el('span', { text: title }));
    if (where) item.append(' · ', el('span', { lang: NAMES_TAG, text: where }));
    if (note) item.append(el('span', { class: 'source-note', text: ' ' + note }));
    return item;
  }

  /**
   * Where in each source some facts are, by source, for the list of sources to show beside it; null
   * unless two or more sources (`least`) say where, as one place alone has a row among the facts (item.loc).
   * A page within a range of pages given too (第44页, 第43至44页) is left out.
   */
  function placesInSources(refs, least = 2) {
    const places = new Map();
    for (const ref of refs) if (ref.loc) places.set(ref.w, (places.get(ref.w) || new Set()).add(ref.loc));
    if (places.size < least) return null;
    const pagesOf = function (loc) {
      const found = /^第(\d+)(?:至(\d+))?[页頁]$/.exec(loc);
      return found && [Number(found[1]), Number(found[2] || found[1])];
    };
    const within = (a, b) => a !== b && pagesOf(a) && pagesOf(b) && pagesOf(b)[0] <= pagesOf(a)[0] && pagesOf(a)[1] <= pagesOf(b)[1];
    return new Map(Array.from(places, ([w, locs]) => [w, Array.from(locs).filter((loc) => !Array.from(locs).some((other) => within(loc, other))).join('、')]));
  }

  /** The row of facts that says where in its source something is, for one that a single source says (see placesInSources). */
  function whereRow(refs) {
    return [el('dt', { text: t('item.loc') }), el('dd', { lang: NAMES_TAG, text: refs.map((ref) => ref.loc).join('；') })];
  }

  /** A list of sources. With `grouped`, each series of SOURCE_GROUPS is folded into one line, at
   * the place of its first source, and opens to show its sources. `places` says where in a source
   * (placesInSources). */
  // Every list of sources keeps the home panel's order (DATA.works, ordered by the build), so the
  // sources of one kind stay together wherever they are listed.
  const WORK_ORDER = new Map(Object.keys(DATA.works).map((id, i) => [id, i]));

  function sourceList(ids, grouped, places) {
    const list = el('ul', { class: 'sources' });
    const groups = new Map();
    const ordered = ids.slice().sort((a, b) => (WORK_ORDER.has(a) ? WORK_ORDER.get(a) : 1e9) - (WORK_ORDER.has(b) ? WORK_ORDER.get(b) : 1e9));
    for (const id of ordered) {
      if (!DATA.works[id]) continue;
      const group = grouped && sourceGroup(id);
      if (!group) {
        list.append(sourceItem(id, false, places && places.get(id)));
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
   * count, if it has one. What it holds goes into `.body`. `key` names the list, the same in every place.
   */
  function foldSection(key, title, count) {
    const body = el('div', { class: 'fold-body', id: 'fold-' + key });
    const open = !foldedLists.has(key);
    body.hidden = !open;
    const button = el(
      'button',
      { type: 'button', class: 'fold', 'aria-expanded': String(open), 'aria-controls': body.id },
      el('span', { class: 'fold-title', text: title }),
      count == null ? null : el('span', { class: 'count', text: String(count) })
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
   * A table of figures per place. `columns` are the figures, a row each, [{ en, zh, partOf }]; `areas` the places, a
   * column each, [{ label, values }]. With `difference`, a last column sets the first place against the second.
   * With `shades`, each row's name shades the map by its figure.
   */
  function figureTable(columns, areas, options) {
    const { difference, shades } = options || {};
    const out = el('table', { class: 'figures' });
    const head = el('tr', null, el('th', { text: t('figures.name') }));
    for (const area of areas) head.append(el('th', { class: 'num', text: area.label }));
    if (difference) head.append(el('th', { class: 'num', text: t('figures.difference') }));
    out.append(el('thead', null, head));
    const body = el('tbody');
    columns.forEach(function (c, i) {
      const name = shades ? el('button', { type: 'button', class: 'rec', text: figureName(c), title: t('figures.shade'), onclick: () => setMetric(c.key) }) : figureName(c);
      const tr = el('tr', { class: [c.partOf && 'sub', shades && c.key === state.metric && 'is-metric'].filter(Boolean).join(' ') }, el('td', null, name));
      areas.forEach((area, at) => tr.append(el('td', { class: 'num' + (difference && at ? ' muted' : ''), text: formatNumber(area.values[i]) })));
      if (difference) {
        const [own, other] = areas.map((area) => area.values[i]);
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
      onclick: () => openItem(record.id, { fly: true, keepOpener: true }),
    });
    button.append(record.title);
    if (!options || options.tags !== false) button.append(...listTags(record));
    item.append(button);
    if (meta) item.append(el('span', { class: 'meta', text: meta }));
    return item;
  }

  // ---------- collections and the lists they are on ----------
  //
  // A collection is a set of entries with a page of its own (topic/data/collections.json). It names parts of a
  // source, and the build gives every record of them the
  // collection's id in `collections`. A collection on an
  // international list is named in a section of its entries' pages, and their names carry the
  // list's short tag wherever they are shown, never in the line under them, which is place and
  // time. What the pages of one sort of collection say, and the topic's own pages, are set by its parts (`pages`, see "the topic").

  const LISTS = DATA.lists || {}; // international lists, each with its full name and short tag
  const COLLECTIONS = DATA.collections || {}; // collections that have a page of their own, by id

  // The ways the map sorts entries (the settings' `sorts`), by the word that starts their pages' ids. A sort has
  // members in families, a page for every member (<sort>:<number> in COLLECTIONS, with its id under the sort's
  // word), an overview, and a list of members on a record
  // (`field`); `layers` are the categories whose entries have them, `layer` the usual one, `leads` whether an entry goes by
  // it before any other sort, `file` the rows' file a member
  // is in (its family's, or the one the settings name), `numbers` its page's number (and former numbers) to the member. A page's
  // address writes the number with as many digits as `digits` says; one in
  // another form, or after a family (sort:family:1544), opens the same page and is written anew, and a
  // former number opens the member that took its entries. Their texts follow one
  // pattern: <sort>.title, <sort>.<member>, <sort>.family.<family> (and .short), <sort>.entries.<family>, <sort>.families.all and .label,
  // collection.<sort>, collection.hint.<sort>, collection.map.<sort> (and .overview), collection.overview.note.<sort>, item.<sort>.link, item.alike.<sort>.
  const SORTS = {};
  for (const [sort, set] of Object.entries(SETTINGS.sorts || {})) {
    const { families, numbers } = DATA.sorts[sort];
    const pages = new Map(Object.keys(COLLECTIONS).filter((id) => COLLECTIONS[id][sort]).map((id) => [COLLECTIONS[id][sort], id]));
    SORTS[sort] = Object.assign({}, set, { familyOf: families, numbers: numbers, pages: pages, file: (member) => set.file || families[member] });
  }

  /** The sort a page is of a member of, or null. */
  const sortOn = (page) => Object.keys(SORTS).find((sort) => page[sort]) || null;

  /** How many members and families of a sort have entries: at the chosen year with the time axis on. */
  function sortSizes(sort) {
    const at = sortAtYear(sort);
    if (at) return { members: at.members.size, families: at.families.size };
    const members = Object.keys(COLLECTIONS[sort].members);
    return { members: members.length, families: new Set(members.map((member) => SORTS[sort].familyOf[member])).size };
  }

  /** A text given in both languages ({en, zh}), in the interface's language. */
  function bilingual(value) {
    return CHINESE ? value.zh : value.en;
  }

  /**
   * A collection's name in the interface's language. One whose page is `asWritten` has only its Chinese name, as an entry has, and is tagged as names are. An
   * overview is named by its category. A page of the topic's own may have two names, as a place has in English.
   */
  function collectionName(collection) {
    const sort = sortOn(collection);
    if (sort) return t(sort + '.' + collection[sort]);
    if (SORTS[collection.overview]) return t(collection.overview + '.title');
    const own = ownPage(collection);
    if (own && own.names) return own.names(collection).join(' ');
    return own && own.asWritten ? collection.zh : collection.overview ? LAYER[collection.overview].label : bilingual(collection);
  }

  /** What the topic's parts say of a page, as the first of their `pages` that fits it does (see "the topic"), or null. */
  function ownPage(page) {
    for (const part of parts) for (const sort of part.pages || []) if (sort.fits(page)) return sort;
    return null;
  }

  function collectionLang(collection) {
    const own = ownPage(collection);
    return own && own.asWritten ? NAMES_TAG : TEXT.tag;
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
   * collection's (or that of the entry's part of it, `year`) where that is later. A collection on no list, as a sort's member, holds
   * its entries from their own years, not from an international designation that came before.
   */
  function joinedYear(collection, member) {
    const own = collection.list ? timeline.firstYear(member) : timeline.ownYear(member);
    const page = ownPage(collection);
    const listed = !collection.list ? null : page && page.year ? page.year(collection, member.id) : collection.year;
    return Number.isFinite(listed) && !(listed <= own) ? listed : own;
  }

  /** Whether the chosen year has reached one (always, with the time axis off). */
  const reaches = (year) => timeline.reaches(year);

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
      // A collection may tag only some of its entries.
      const page = ownPage(x.collection);
      if (page && page.tagged && !page.tagged(x.collection, record.entry || record.id)) continue;
      if (seen.has(x.collection.list)) continue;
      seen.add(x.collection.list);
      tags.push(el('abbr', { class: 'tag', lang: TEXT.tag, title: bilingual(x.list), text: bilingual(x.list.tag) }));
    }
    // One in both categories of the pair: a small dot of the second's colour, with no text, as it
    // says something other than the lists' tags.
    if (whole ? record.dual : dualAt(record)) tags.push(el('span', { class: 'dual-mark', role: 'img', title: t('item.dual'), 'aria-label': t('item.dual') }));
    return tags;
  }

  /**
   * A text from t() with nodes, or texts, in place of some of what it has in braces, as a list of texts and nodes
   * (spaceLinks): a node's text cannot go through t(). `nodes` gives them by name, or as a list for {a}, {b}…;
   * `values` is what else the text has.
   */
  function linkedText(key, nodes, values) {
    const named = Array.isArray(nodes) ? nodes.map((node, i) => [String.fromCharCode(97 + i), node]) : Object.entries(nodes);
    const marks = Object.assign({}, values);
    named.forEach(([name], i) => (marks[name] = '\u0000' + i + '\u0000'));
    return spaceLinks(t(key, marks).split('\u0000').map((part, i) => (i % 2 ? named[Number(part)][1] : part)));
  }

  /**
   * The texts and nodes of a sentence, with a small gap between a link and a Chinese character right beside it
   * (.gap), as Chinese has no spaces; none beside punctuation. The gap follows what stands before it, so that no
   * line starts with one.
   */
  function spaceLinks(parts) {
    const chinese = /[\u3400-\u9fff]/;
    const bracket = /[（）《》“”]/; // as wide as a character, much of it blank
    // The link a node starts or ends with, if any.
    const linkAt = function (node, side) {
      while (node && !(node.classList && node.classList.contains('rec'))) node = node[side];
      return node || null;
    };
    const shown = parts.filter((part) => part !== '');
    return shown.flatMap(function (part, i) {
      if (typeof part !== 'string') {
        const link = linkAt(part, 'lastChild');
        const next = shown[i + 1];
        if (link && typeof next === 'string' && chinese.test(next[0]) && !bracket.test(link.textContent.slice(-1))) link.classList.add('gap');
        return [part];
      }
      const next = shown[i + 1];
      const link = next && typeof next !== 'string' ? linkAt(next, 'firstChild') : null;
      if (!link || !chinese.test(part.slice(-1)) || bracket.test(link.textContent[0])) return [part];
      return [part.slice(0, -1), el('span', { class: 'gap', text: part.slice(-1) })];
    });
  }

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
    if (collection && SORTS[collection.split(':')[0]]) return numberedPageFrom(collection);
    return collection && COLLECTIONS[collection] && !COLLECTIONS[collection].overview ? collection : null;
  }

  /** The page of a sort's member that `<sort>:<number>` names (also with a family before the number), or null. */
  function numberedPageFrom(value) {
    const found = /^[a-z]+(?::[a-z-]+)?:(\d{1,6})$/i.exec(value);
    const { numbers, pages } = SORTS[value.split(':')[0]];
    const member = found && numbers[String(Number(found[1]))];
    return (member && pages.get(member)) || null;
  }

  /** A page's id as its address writes it: the number of a sort's member with its sort's digits (0001). */
  function pageValue(id) {
    const [word, number] = id.split(':');
    return SORTS[word] && /^\d+$/.test(number || '') ? word + ':' + number.padStart(SORTS[word].digits, '0') : id;
  }

  /**
   * Whether a page of COLLECTIONS is reached by a real link (`<a href>`): an overview or an
   * international collection, the pages the home panel links to. Every other page (another
   * collection's, an entry's, a place's) is opened by a button styled as a link, with no
   * address in the page for a crawler to follow; its address exists only once it is opened. The
   * rule goes by where a link leads, not where it is, so two links to one page behave alike.
   */
  function isPublic(id) {
    const collection = COLLECTIONS[id];
    return Boolean(collection && (collection.overview || collection.list));
  }

  /**
   * A link to a collection's page, by its name in full: a real link to a public page (isPublic), whose address is the
   * one the page shows once opened (addressFor), so that it has one address; otherwise a button.
   * A plain click opens the page in place either way; on a real link, a click with a key held or
   * another button is left to the browser (a new tab or window).
   */
  function collectionLink(id) {
    const lang = collectionLang(COLLECTIONS[id]);
    const text = collectionName(COLLECTIONS[id]);
    if (!isPublic(id)) {
      const own = ownPage(COLLECTIONS[id]);
      const names = own && own.inLink ? own.inLink(COLLECTIONS[id]) : [text];
      return el('button', { type: 'button', class: 'rec', lang: lang, onclick: () => openCollection(id) }, ...names);
    }
    return el('a', {
      class: 'rec', // so that the two look the same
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
          el('p', null, ...partOf(record, x))
        )
      );
    }
    return sec;
  }

  /**
   * What an entry's page says of a collection it is in: what its sort of page says (`partOf`), or
   * the year it is part of it.
   */
  function partOf(record, x) {
    const page = ownPage(x.collection);
    return (page && page.partOf && page.partOf(record, x)) || linkedText('recognition.part', { name: collectionLink(x.id) }, { year: x.collection.year });
  }

  /** Nodes joined as a list: "a, b and c" in English, 甲、乙、丙 in Chinese. No line starts with a comma. */
  function joinNodes(nodes) {
    const list = el('span');
    nodes.forEach(function (node, i) {
      const left = nodes.length - 1 - i;
      if (!left || (left === 1 && !CHINESE)) {
        list.append(...(left ? [node, ' and '] : [node]));
        return;
      }
      const item = el('span', { class: 'with-comma' });
      item.append(node, CHINESE ? '、' : ',');
      list.append(item, CHINESE ? el('wbr') : ' ');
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
      const opener = entryFromCollection();
      const before = state.metricBefore; // the place chosen on the way would drop it, as it drops the opener
      selectRegion(partner.region, { fly: false });
      state.item = id;
      state.metricBefore = before;
      passOpener(opener, id);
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
    // Lists in the order topic/data/collections.json gives them, and each list's collections oldest first.
    const listOrder = Object.keys(LISTS);
    ids.sort((a, b) => listOrder.indexOf(COLLECTIONS[a].list) - listOrder.indexOf(COLLECTIONS[b].list) || COLLECTIONS[a].year - COLLECTIONS[b].year);
    const sec = section(t('recognition.title'), null);
    const blocks = new Map();
    for (const id of ids) {
      const collection = COLLECTIONS[id];
      // With the time axis on, a collection from its year, with what it holds at the chosen year.
      if (!timeline.reaches(collection.year)) continue;
      const at = countAt(id);
      const page = ownPage(collection);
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
            text: page && page.homeLine ? page.homeLine(collection, at) : t('recognition.home.line', { year: collection.year, n: at === null ? collection.count : at }),
          })
        )
      );
    }
    return blocks.size ? sec : null;
  }

  /**
   * With the time axis on, how many entries an international collection holds at the chosen year, from the
   * records (every province is loaded then). Null with the axis off, where the summary's figures
   * hold, and until every province is in.
   */
  function countAt(id) {
    if (!timeline.enabled || !everyLoaded) return null;
    let count = 0;
    for (const own of store.values()) {
      for (const layer of LAYERS) {
        for (const record of own[layer.key]) if ((record.collections || []).indexOf(id) !== -1 && inCollectionAt(COLLECTIONS[id], record)) count += 1;
      }
    }
    return count;
  }

  // ---------- a collection's own page ----------
  //
  // At ?collection=<id> (an overview at ?overview=<id>), with no place chosen: the collection's facts, its entries, grouped by
  // province, and its parts that are not on the map. The entries come from built/collections.js,
  // loaded when a page first needs them. Choosing a place leaves it, as it leaves an entry's page.
  //
  // The line above a title, and Esc, go one level up (pageAbove), wherever the page was opened
  // from: a part to what it is a part of, a sort's member to its overview. A page right under the whole
  // map (an overview, a list's page that no overview holds) has no line, as a province has none: the
  // close button leaves it, and Esc goes to the whole map. Where the reader was before is the
  // browser's to say, with its back button.

  // { item, collection }: an entry opened from a collection's page, which is what the entry is in
  // while that page is being browsed; any other entry is in its place. An entry opened from that
  // entry's page takes it over (passOpener, `passed`) if the page lists it too. A dot, search, or
  // a place drops it.
  let entryFrom = null;
  let collectionsLoad = null;

  /** `entryFrom`, while the entry it names is the one shown, and the page it names lists it. */
  function entryFromCollection() {
    if (!entryFrom || entryFrom.item !== state.item || !COLLECTIONS[entryFrom.collection]) return null;
    const known = entryFrom.passed && entryById.get(entryFrom.item);
    return known && !listsEntry(entryFrom.collection, known) ? null : entryFrom;
  }

  /** Give another entry, opened from an entry's page, the collection's page `opener` names. */
  function passOpener(opener, id) {
    entryFrom = opener ? { item: id, collection: opener.collection, passed: opener.item !== id || Boolean(opener.passed) } : null;
  }

  /** Whether a collection's page lists an entry. */
  function listsEntry(id, entry) {
    const page = COLLECTIONS[id];
    const record = entry.record;
    const own = ownPage(page);
    if (own && own.lists) return own.lists(id, record);
    const sort = sortOn(page);
    if (sort) return membersIn(record, sort).indexOf(page[sort]) !== -1;
    // A category's overview lists the entries that the page of no collection under it holds.
    if (page.overview) return Boolean(entry.layer && entry.layer.key === page.overview) && !Object.keys(COLLECTIONS).some((other) => !COLLECTIONS[other].list && pageAbove(other) === id && listsEntry(other, entry));
    return (record.collections || []).indexOf(id) !== -1;
  }

  function loadCollections() {
    if (!collectionsLoad) {
      collectionsLoad = loadScript('built/collections.js?v=' + DATA.collectionsVersion).then(function () {
        const file = window.ATLAS_COLLECTIONS || {};
        TEXT.localise(file);
        return file;
      });
      collectionsLoad.catch(() => (collectionsLoad = null)); // tried again next time
    }
    return collectionsLoad;
  }

  const familyLoads = new Map(); // a file of a sort's entries -> the promise of them

  /** The entries of a family, or of a whole sort where its settings name one file, one row each, as a collection's members are. */
  function loadFamily(sort, name) {
    if (!familyLoads.has(name)) {
      const load = loadScript('built/families/' + name + '.js?v=' + DATA.familiesVersion).then(function () {
        const rows = (window.ATLAS_FAMILIES || {})[name];
        if (!rows) throw new Error('nothing for ' + name + ' in built/families');
        TEXT.localise(rows);
        return rows;
      });
      load.catch(() => familyLoads.delete(name)); // tried again next time
      familyLoads.set(name, load);
    }
    return familyLoads.get(name);
  }

  /** A collection's entries and its parts not on the map, { members, absent }, once they are in. */
  function membersOf(id) {
    const own = ownPage(COLLECTIONS[id]);
    if (own && own.members) return own.members(id).then((members) => ({ members: members, absent: [] }));
    const sort = sortOn(COLLECTIONS[id]);
    const one = sort && COLLECTIONS[id][sort];
    if (sort) return loadFamily(sort, SORTS[sort].file(one)).then((rows) => ({ members: rows.filter((row) => membersIn(row, sort).indexOf(one) !== -1), absent: [] }));
    return loadCollections().then((file) => file[id]);
  }

  /** The page one level above a collection's page, or null where that is the whole map. */
  function pageAbove(id) {
    const page = COLLECTIONS[id];
    const own = ownPage(page);
    if (own && own.above) return own.above(id);
    if (sortOn(page)) return sortOn(page);
    // Any other collection: the overview of its entries' category, which lists it, if that has one.
    return !page.overview && COLLECTIONS[page.layer] ? page.layer : null;
  }

  /** Open a collection's page. */
  function openCollection(id) {
    if (!COLLECTIONS[id]) return;
    state.collection = id;
    state.item = null;
    selectRegion(null, { fly: true, keepCollection: true });
  }

  /**
   * One level up from the page shown, as the line above its title says (and Esc): from an entry to
   * the collection's page it is browsed from, or its place, where it stays marked; from a
   * collection's page to the one above it; from a place to the place above. What is above keeps
   * its scroll position from when it was last shown.
   */
  function goUp() {
    const opener = entryFromCollection();
    const above = state.collection ? pageAbove(state.collection) : opener ? opener.collection : null;
    const toPlace = !above && Boolean(state.item);
    goingUp = true;
    if (above) openCollection(above);
    else if (toPlace) {
      state.item = null;
      entryFrom = null;
      renderPanel();
      syncUrl();
    } else selectRegion(state.collection ? null : parentOf(state.region), { fly: true });
    goingUp = false;
    restoreScroll(shownScroll.get(panelShows));
    if (toPlace) revealFocus();
  }

  /** Open a member's own page at its own place, as search does; the line above it leads back up here. */
  function openMember(member) {
    const id = member.entry || member.id; // a ring on any place of an entry opens the entry
    const back = { item: id, collection: state.collection };
    const before = state.metricBefore;
    selectRegion(member.region, { fly: false });
    state.item = id;
    state.metricBefore = before;
    entryFrom = back;
    showItem(id, { search: true });
  }

  /** A button that opens a member's page (openMember): its name, or the one given for it, and any list tags. */
  function memberButton(member, name) {
    return el('button', { type: 'button', class: 'rec', title: t('record.show'), onclick: () => openMember(member) }, name || member.title, ...listTags(member));
  }

  /** The line under an entry's name, or null: its parts, texts or nodes, with a dot between them; what is empty is left out. */
  function metaLine(parts) {
    const shown = parts.filter(Boolean);
    return shown.length ? el('span', { class: 'meta' }, ...shown.flatMap((part, i) => (i ? [' · ', part] : [part]))) : null;
  }

  /**
   * A row for an entry of a collection: its name, then its members of the sort it goes by, its places and its year (the
   * earliest its sources give, as in every list). The page's sort may say otherwise (`row`): another name for it there,
   * `alike` where the members are the page's own and go without saying, and texts to follow.
   */
  function memberRow(member, page) {
    const own = ownPage(page);
    const { name, alike, more } = (own && own.row && own.row(member, page)) || {};
    return el(
      'li',
      null,
      memberButton(member, name),
      el('span', { class: 'meta', text: [alike ? '' : sortOf(member), member.where, member.earlier || member.since].concat(more || []).filter(Boolean).join(' · ') })
    );
  }

  /**
   * A row for an entry of a sort's member, whose entries are of every category: its name,
   * then its members of a sort where it has several, its category, its places below the province and its year, the
   * earliest its sources give.
   */
  function sortedRow(member) {
    const ours = (text) => el('span', { lang: TEXT.tag, text: text });
    const year = member.earlier || member.since;
    const several = Object.keys(SORTS).find((sort) => membersIn(member, sort).length > 1);
    return el('li', null, memberButton(member), metaLine([several ? ours(memberNames(several, membersIn(member, several))) : null, ours(layerAt(member, LAYER[member.layer || USUAL]).one), member.where, year ? String(year) : null]));
  }

  function renderCollection(id) {
    const collection = COLLECTIONS[id];
    const above = pageAbove(id);

    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    if (above) title.append(upLine(collectionName(COLLECTIONS[above])));
    const own = ownPage(collection);
    const names = own && own.names ? own.names(collection) : [];
    const bar = own && own.mark ? own.mark(id) : null; // beside the name and the line under it
    if (names.length > 1) title.append(el('h2', { class: bar }, el('span', { lang: NAMES_TAG, text: names[0] }), el('span', { class: 'en', text: names[1] })));
    else title.append(el('h2', { class: bar, lang: collectionLang(collection), text: collectionName(collection) }));
    const sort = sortOn(collection);
    const line = own && own.line ? own.line(collection)
      : sort ? t('collection.' + sort) + ' · ' + t(sort + '.family.' + SORTS[sort].familyOf[collection[sort]])
      : collection.overview ? t('collection.overview') : bilingual(LISTS[collection.list]);
    if (typeof line === 'string') title.append(el('p', { class: 'kind', lang: TEXT.tag, text: line }));
    else title.append(el('p', { class: bar ? 'kind ' + bar : 'kind' }, ...line));
    panel.append(panelHead(title));

    if (SORTS[collection.overview]) {
      renderSortOverview(collection.overview, collection);
      return;
    }
    if (own && own.draw) {
      own.draw(id, collection);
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
      if (sort) {
        // A member of a sort: how many entries it has, in how many provinces, and of which categories.
        fact(t('collection.onmap'), onMap(at));
        // Those in both categories of the pair count in the first, whose line says how many
        // they are, so the second's line counts only the rest.
        const countLine = (layer) => {
          const n = at.by[layer.key] || 0;
          if (PAIR && layer === PAIR.second) return t('layer.' + layer.key + '.countOnly', { n: n });
          if (!PAIR || layer !== PAIR.first || !at.dual) return t('layer.' + layer.key + '.count', { n: n });
          const part = at.dual === n ? t('collection.pair.all', { n: n }) : t('collection.pair.some', { n: at.dual });
          return t('collection.pair', { n: n, part: part });
        };
        const by = LAYERS.filter((layer) => at.by[layer.key]).map((layer) => el('span', { class: 'line', text: countLine(layer) }));
        if (by.length) facts.append(el('dt', { text: t('collection.categories') }), el('dd', null, ...by));
        head.append(facts);
        head.append(el('p', { class: 'hint', text: t('collection.hint.' + sort) }));
        if (at.count) head.append(el('p', { class: 'hint', text: t('collection.map.' + sort, { family: t(sort + '.entries.' + SORTS[sort].familyOf[collection[sort]]) }) }));
      } else {
        // What its sort of page says: rows of facts, [label, text] or a row ready made, then notes.
        const { rows, notes } = own && own.facts ? own.facts(collection, at) : { rows: [[t('collection.onmap'), onMap(at)]], notes: [] };
        for (const row of rows) row[0] instanceof Node ? facts.append(...row) : fact(...row);
        head.append(facts);
        for (const note of notes) head.append(note instanceof Node ? note : el('p', { class: 'hint', text: note }));
      }
    };
    if (!timeline.enabled) drawFacts(collectionAt(collection, null));

    // The entries and the parts not on the map arrive with the collections' file (a member's of a sort, with
    // its family's). A sort is the map's own, so such a page names no source, but for what another
    // part of the topic says of it, which comes before its entries, with its sources after them.
    const before = el('div');
    const more = el('div', null, el('p', { class: 'hint', text: t('common.loading') }));
    panel.append(before, more);
    const says = ask('saysOf', id, collection);
    if (says) {
      const after = el('div');
      panel.append(after);
      says(before, after);
    }

    if (!sort) {
      const src = section(t('sources.title'), null);
      src.append(sourceList(collection.sources));
      panel.append(src);
    }

    membersOf(id).then(
      function (held) {
        if (state.collection !== id || !more.isConnected || !held) return;
        more.textContent = '';
        // One row for each entry; with the time axis on, each entry there at the chosen year.
        const shown = timeline.enabled ? held.members.filter((member) => inCollectionAt(collection, member)) : held.members;
        if (timeline.enabled) drawFacts(collectionAt(collection, shown));
        // A member with no entries, which has a page for what is said of it there.
        if (!shown.length && says) return;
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
          for (const member of rows) list.append(sort ? sortedRow(member) : memberRow(member, collection));
          members.append(list);
        }
        more.append(members);
        // With the time axis on, a part not on the map is there from the list's year, and
        // from its own where it has one.
        const parts = timeline.enabled ? held.absent.filter((part) => timeline.reaches(collection.list ? collection.year : null) && timeline.reaches(part.since)) : held.absent;
        if (parts.length) {
          // What each is, and the words over and under them, are the page's sort's (`absent`).
          const { title, hint, meta, ours } = Object.assign({ title: 'collection.absent', hint: 'collection.absent.hint', meta: () => [] }, own && own.absent && own.absent(collection));
          const absent = section(t(title), parts.length);
          const list = el('ul', { class: 'records', lang: NAMES_TAG });
          for (const part of parts) {
            list.append(el('li', null, el('span', { class: 'name', text: part.title }), el('span', { class: 'meta', lang: ours ? TEXT.tag : null, text: meta(part).filter(Boolean).join(' · ') })));
          }
          absent.append(list);
          absent.append(el('p', { class: 'hint', text: t(hint) }));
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
   * A collection's figures on the map, as the summary gives them ({ count, provinces, by, dual }), or, from
   * `members`, those of the entries given (with the time axis on, those at the chosen year). Its sort of page
   * may add more (`figures`).
   */
  function collectionAt(collection, members) {
    const own = ownPage(collection);
    const more = own && own.figures ? own.figures(collection, members) : null;
    if (!members) return Object.assign({}, collection, more);
    // A sort's member's entries by category, those in both of the pair in the first.
    const by = {};
    for (const member of members) {
      const key = layerAt(member, LAYER[member.layer || USUAL]).key;
      by[key] = (by[key] || 0) + 1;
    }
    return Object.assign({}, collection, {
      count: members.length,
      provinces: new Set(members.map((member) => member.region)).size,
      by: sortOn(collection) ? by : collection.by,
      dual: members.filter(dualAt).length,
    }, more);
  }

  /** How many entries a page has on the map, in how many provinces, from its figures (collectionAt). */
  function onMap(at) {
    return at.count ? t(at.provinces === 1 ? 'collection.onmap.itemOne' : 'collection.onmap.item', { n: at.count, provinces: at.provinces }) : t('count.none');
  }

  /**
   * An overview of a category, drawn under the title renderCollection
   * has put up: how many entries its own collections hold, then, in a section for each source in
   * the order of its numbers, each collection with its count, or an
   * entry in none; then the international collections with how many of its entries each holds.
   * With the time axis on, only the entries there at the chosen year count, and collections with
   * none then are left out.
   */
  function renderOverviewOf(id, collection) {
    pointRow(null, true); // nothing of the page before is pointed at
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
    // Where the sorts, each on an overview of its own, list these entries too, if a text says so.
    if (TEXT.has('collection.overview.link.' + id)) {
      const links = Object.fromEntries(Object.keys(SORTS).filter((sort) => COLLECTIONS[sort]).map((sort) => [sort, collectionLink(sort)]));
      panel.append(el('p', { class: 'hint' }, ...linkedText('collection.overview.link.' + id, links)));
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
        // The entries a list of rows stands for, each once (an entry can be in two collections).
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
          for (const row of rows) {
            const what = row.collection ? { on: id, page: row.collection } : { on: id, entry: row };
            list.append(rowShows(row.collection ? collectionRow(row.collection, membersAt(row.collection)) : overviewEntryRow(row), () => pointRow(what)));
          }
          sec.append(list);
          more.append(sec);
        }
        // How many of this category's entries each international collection holds, under its list's name.
        const international = own.international
          .map((row) => ({ collection: row.collection, n: timeline.enabled ? membersAt(row.collection).filter((member) => member.id.startsWith(id + ':')).length : row.n }))
          .filter((row) => row.n);
        if (international.length) {
          const sec = section(t('collection.overview.international'), null);
          const lists = new Map();
          for (const row of international) {
            const of = COLLECTIONS[row.collection].list;
            if (!lists.has(of)) {
              lists.set(of, el('ul', { class: 'records' }));
              const name = textShows(el('span', { lang: TEXT.tag, text: bilingual(LISTS[of]) }), () => pointRow({ on: id, list: of }));
              sec.append(el('h4', null, name), lists.get(of));
            }
            const link = collectionLink(row.collection);
            const li = el('li', null, link, el('span', { class: 'meta', text: t('collection.overview.alsoIn', { n: row.n }) }));
            lists.get(of).append(rowShows(li, () => pointRow({ on: id, page: row.collection })));
          }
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
  const picksOpen = new Map(); // sort -> true or false, once its arrow is clicked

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
   * The overview of a sort (SORTS). Each family, folded, with how many entries it has, opens to its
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
    pointRow(null, true); // nothing of the page before is pointed at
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
        { type: 'button', class: 'fold is-shown', 'aria-controls': body.id },
        el('span', { class: 'fold-title', text: t(sort + '.family.' + family) }),
        el('span', { class: 'count', text: String(familyCount(family)) })
      );
      const ring = () => pointRow({ on: sort, family: family });
      for (const part of button.children) showsOnMap(part, ring);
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
        const li = el('li', null, collectionLink(pages.get(member)), el('span', { class: 'meta', text: t('collection.overview.entries', { n: memberCount(member) }) }));
        list.append(rowShows(li, () => pointRow({ on: sort, page: pages.get(member) })));
      }
      body.append(list);
      panel.append(el('section', { class: 'panel-section is-foldable' }, el('h3', null, button), body));
    }
    show();
    picks.lay();
  }

  // ---------- areas ----------
  //
  // One sort of page may have areas on the map (AREAS): members, some with branches, and an overview of them
  // all (core/js/areas.js says what their pages hold). While one of these pages is open the map is tinted by
  // them. core/js/areas.js works out what is painted how, what a click opens and which lines are drawn; this puts it on the map. What opens one page is one group, so that it lights up as one. Where
  // a click would open nothing it goes to the land beneath, as does any click with a key held.

  const LAND = 'land'; // what stands for a page in areasFor on those that are not the areas' own, while they colour the land
  let areasFor = null; // the page whose areas are drawn, or being fetched
  let landIn = null; // on LAND, the provinces that are open, whose branches are told apart
  let land = null; // what core/js/areas.js makes of LAND, while it is drawn
  let areas = null; // what core/js/areas.js makes of the file, once it is in
  let areasLoad = null;
  let areasFile = null; // what AREAS.load gives, once an area is drawn: { facts: { page id: { cities, … } } }
  let areaNames = []; // the names of the page's areas, for layoutAreaNames
  let areaSaid = null; // the provinces that a member's name on the overview says already
  const areaPatterns = new Map(); // the stripes of a pair of paints, by their name

  function loadAreas() {
    if (!areasLoad) {
      areasLoad = Promise.all([AREAS.load(), loadScript('built/areas.js?v=' + DATA.areasVersion)]).then(function ([file]) {
        if (!window.ATLAS_AREAS) throw new Error('nothing in built/areas.js');
        areasFile = file;
        areas = window.AtlasAreas(window.ATLAS_AREAS, COLLECTIONS, window.AtlasGeo, projector, AREAS);
      });
      areasLoad.catch(() => (areasLoad = null)); // tried again next time
    }
    return areasLoad;
  }

  /** The page of the member a page is a branch of, or null. One of the first group is not a branch here, though it may be one too. */
  function areaOver(id) {
    const page = COLLECTIONS[id];
    return page.of || (AREAS.first.indexOf(id) === -1 && page.around) || null;
  }

  /** The cities that only some counties of are in the area of the page that is open. */
  function areaCities() {
    return (memberOn(state.collection) && areasFile && areasFile.facts[state.collection].cities) || [];
  }

  function syncAreas() {
    const id = ofAreas(state.collection) ? state.collection : areasTinted() ? LAND : null;
    const open = id === LAND ? openProvinces().map((province) => province.id) : null;
    if (id === areasFor && String(open) === String(landIn)) {
      if (id && areas) drawAreaBorders(); // a place was opened or closed meanwhile
      return;
    }
    areasFor = id;
    landIn = open;
    if (land) {
      land = null;
      if (id !== LAND) renderLegend();
    }
    gAreas.textContent = '';
    areaPatterns.clear();
    areaNames = [];
    gAreaNames.textContent = '';
    lightArea(null);
    svg.classList.toggle('has-areas', Boolean(id));
    if (!id) return;
    if (areas) drawAreas(id);
    else {
      loadAreas().then(
        function () {
          if (areasFor !== id) return; // another page was opened meanwhile
          if (areaCities().length) refreshMap();
          drawAreas(id);
        },
        function (error) {
          console.warn(error.message);
          if (areasFor === id) areasFor = null; // tried again with the next change
        }
      );
    }
  }

  function drawAreas(id) {
    land = id === LAND ? areas.landOf(landIn) : null;
    const page = !land && memberOn(id) ? id : null;
    const fills = svgEl('g', { class: 'area-fills' });
    const groups = new Map(); // by what a click opens
    gAreas.replaceChildren(svgEl('defs', {}), fills, svgEl('g', { class: 'area-lit' }), svgEl('g', { class: 'area-borders' }), svgEl('g', { class: 'area-lines' }), svgEl('g', { class: 'area-reach' }), svgEl('path', { class: 'area-focus' }));
    for (const fill of land ? land.fills : areas.fillsOf(page)) {
      if (!groups.has(fill.target)) {
        groups.set(fill.target, svgEl('g', fill.target ? { class: 'area-link', 'data-collection': fill.target } : {}));
        fills.append(groups.get(fill.target));
      }
      const path = svgEl('path', { class: 'area', d: fill.d });
      if (fill.shared) path.setAttribute('data-shared', fill.shared.join(' '));
      if (fill.other) path.setAttribute('data-other', '');
      path.style.fill = path.style.stroke = areaPaint(fill.paint);
      groups.get(fill.target).append(path);
    }
    drawAreaLines('lines', land ? land.lines : areas.linesOf(page));
    drawAreaBorders();
    markFocus();
    turnAreaPatterns();
    if (land) renderLegend();
    areaNames = (land ? [] : areas.namesOf(page)).map((one) => Object.assign(one, { text: one.ids.map(AREAS.mapName).join('＋') + (one.city ? '（' + one.city.short + '）' : '') }));
    layoutLabels();
  }

  const areaPart = (name) => gAreas.querySelector('.area-' + name);

  /** The borders of the opened and outlined places, again over the tints, which cover them. */
  function drawAreaBorders() {
    if (areaPart('borders')) areaPart('borders').replaceChildren(...areaBorders());
  }

  function areaBorders() {
    const lines = { 'is-city': '', 'is-county': '' };
    for (const id of drawn.keys()) {
      const unit = units.get(id);
      for (const border of unit.borders) lines[unit.depth === 1 ? 'is-city' : 'is-county'] += border.d;
      if (unit.depth > 1) lines['is-city'] += unit.fine || unit.d;
    }
    return Object.entries(lines).map(([name, d]) => svgEl('path', { class: 'area-border ' + name, d: d }));
  }

  /** A paint of core/js/areas.js as a fill: a colour of the style sheet, or a pattern of two. */
  function areaPaint(paint) {
    if (paint.length === 1) return 'var(--area-' + paint[0] + ')';
    const id = 'stripes-' + paint.join('-');
    if (!areaPatterns.has(id)) {
      // Thin lines of the first on the second, as wide apart on screen at every zoom.
      const pattern = svgEl('pattern', { id: id, patternUnits: 'userSpaceOnUse', width: 2 * STRIPE, height: 20 });
      [2 * STRIPE, STRIPE * 0.4].forEach(function (width, i) {
        const bar = svgEl('rect', { width: width, height: 20 });
        const name = paint[1 - i];
        bar.style.fill = 'var(--area-striped-' + name + ', var(--area-' + name + '))';
        pattern.append(bar);
      });
      gAreas.firstElementChild.append(pattern);
      areaPatterns.set(id, pattern);
    }
    return 'url(#' + id + ')';
  }

  const STRIPE = 5; // half the way from one thin line to the next, in screen pixels

  function turnAreaPatterns() {
    for (const pattern of areaPatterns.values()) pattern.setAttribute('patternTransform', 'rotate(45) scale(' + (view.w / size.W).toFixed(5) + ')');
  }

  let litArea = null; // the page whose area is lit, or a place's outline

  /**
   * Light up what is under the pointer: all of the area that opens the page `target` (reachOf in
   * core/js/areas.js), or with `own` the part of the page's that does; or a place with the outline
   * `shape`, as the tints cover the land's own. Neither takes the light away.
   */
  function lightArea(target, shape, own) {
    lightReach(target ? (own ? 'own ' : '') + target : shape || null, function () {
      if (shape) return { shared: [], lit: ['is-colour', shape], lines: [] };
      return areas.reachOf(memberOn(areasFor) ? areasFor : null, target, own);
    });
  }

  /** Light up what `reachOf` gives, in the form of reachOf() or lineOf() in core/js/areas.js; `what` tells it from what is lit already, and is null for nothing. */
  function lightReach(what, reachOf) {
    if (litArea === what) return;
    litArea = what;
    for (const node of gAreas.querySelectorAll('.area-lit, .area-reach')) node.textContent = '';
    if (!areas || !areaPart('lit') || !litArea) return;
    const reach = reachOf();
    if (reach.rest && areasTinted()) areaPart('lit').append(svgEl('path', { class: 'within-rest', d: reach.rest }));
    if (reach.lit) {
      const path = svgEl('path', { class: reach.lit[0], d: reach.lit[1] });
      if (reach.paint && !areasTinted()) path.style.fill = areaPaint(reach.paint);
      areaPart('lit').append(path);
    }
    for (const part of areasTinted() ? reach.shared : []) {
      const path = svgEl('path', { d: part.d });
      path.style.fill = areaPaint(part.paint);
      areaPart('lit').append(path);
    }
    turnAreaPatterns();
    drawAreaLines('reach', reach.lines);
  }

  /** A line around the place that has the keys, as the tints cover its own. */
  function markFocus() {
    const node = areaPart('focus') && svg.querySelector('.unit:focus-visible, .prov:focus-visible');
    if (areaPart('focus')) areaPart('focus').setAttribute('d', node ? outlineOf(units.get(node.getAttribute('data-id'))) : '');
  }
  svg.addEventListener('focusin', markFocus);
  svg.addEventListener('focusout', () => setTimeout(markFocus, 0));

  const drawAreaLines = (part, lines) => areaPart(part).append(...linePaths(lines));

  /** Lines of core/js/areas.js, each on a wider one of its own, which the styles hide over the tints. */
  function linePaths(lines) {
    return ['area-line area-casing ', 'area-line '].flatMap((under) => lines.map(([name, d]) => svgEl('path', { class: under + name, d: d })));
  }

  // ---------- an area within a place ----------
  //
  // While the line of a member or branch in a place's panel is pointed at, the map shows where in the place it is: in its
  // own colour, over whatever the map is coloured by, with a line around it. A part that two share counts for both.

  let withinWanted = null; // the page's id of the one pointed at, or null

  function showWithin(id, unit) {
    if (id === withinWanted) return;
    withinWanted = id;
    gWithin.textContent = '';
    if (!id) return;
    loadAreas().then(
      function () {
        if (withinWanted !== id || state.region !== unit.id) return; // it was left meanwhile
        const found = areas.withinOf(id, provinceIdOf(unit.id));
        const clip = function (name, ...shapes) {
          const node = svgEl('clipPath', { id: name });
          node.append(...shapes.map((d) => svgEl('path', { d: d, 'clip-rule': 'evenodd' })));
          return node;
        };
        const fillOf = function (d, more) {
          const node = svgEl('path', Object.assign({ class: 'area', d: d }, more));
          node.style.fill = node.style.stroke = areaPaint(found.paint);
          return node;
        };
        const clips = [clip('within-place', outlineOf(unit))];
        const parts = [found.d];
        const fills = [fillOf(found.d)];
        // Its land inside another province's shape (加格达奇区) counts with the land around it there. On the
        // province's page that is cut to its own ring, so that nothing shows along the border of the two.
        const enclosed = provinceById.get(provinceIdOf(unit.id)).enclosed;
        if (enclosed) {
          parts.push(areas.withinOf(id, enclosed.from).d);
          clips.push(clip('within-enclosed', enclosed.d));
          fills.push(fillOf(parts[1], provinceById.has(unit.id) ? { 'clip-path': 'url(#within-enclosed)' } : {}));
        }
        clips.push(clip('within-part', ...parts));
        const borders = svgEl('g', areasTinted() ? {} : { 'clip-path': 'url(#within-part)' }); // which the colour covers
        borders.append(...areaBorders());
        const all = svgEl('g', { 'clip-path': 'url(#within-place)' });
        // Where the areas colour the land, the rest of the place fades, as a neighbour may have the same colour.
        if (areasTinted()) all.append(svgEl('path', { class: 'within-rest', d: outlineOf(unit) }));
        all.append(...fills, borders, ...linePaths(found.lines));
        gWithin.replaceChildren(...clips, all);
      },
      (error) => console.warn(error.message) // tried again with the next one
    );
  }

  // ---------- lines of the panel that light up the map ----------
  //
  // A line that names a member or branch with an area lights it on the map while it is pointed at, or while a link in it has
  // the keys; a touch does nothing. So do the rows of the other overviews, and the headings of families and sectors
  // (see "pointing on the overviews"). In a place's panel it is lit within the place; on the areas' own pages as
  // it is when its area is pointed at, with the rest of the page's area faded, or in its own colour over a
  // shading. A name inside such a line (a branch in its member's row) goes before it.

  const lineShows = new WeakMap(); // what each of them does; two parts of one line do the same
  let lineShown = null; // what the one that is lit does, or null

  /** Have a node of the panel call `show` while it is pointed at; null for nothing, whatever it is in. */
  function showsOnMap(node, show) {
    lineShows.set(node, show);
    return node;
  }

  /** Have the text in a box of the panel, not the empty room beside it (a last line is often short), call `show`. */
  function textShows(box, show) {
    box.append(showsOnMap(el('span', { class: 'line-text' }, ...box.childNodes), show));
    return box;
  }

  /** The same for a row: its name, with the tags after it, and the line under it. */
  function rowShows(li, show) {
    for (const line of li.children) textShows(line, show);
    return li;
  }

  /** Light what the node pointed at, or one around it, stands for; null for nothing. */
  function pointLine(node) {
    while (node && node !== panel && !lineShows.has(node)) node = node.parentElement;
    const show = node && node !== panel ? lineShows.get(node) : null;
    if (show === lineShown) return;
    if (lineShown) {
      showWithin(null);
      lightArea(null);
      pointRow(null);
    }
    lineShown = show;
    if (show) show();
  }

  /** The line that a button or link with the keys stands for: the one it holds, or is in. */
  function lineOfKeys(target) {
    if (!target.matches(':focus-visible')) return null;
    return Array.from(target.children).find((part) => lineShows.has(part)) || target;
  }
  let lineByKeys = false; // whether the line shown is that of the keys: a click moves the focus too, and leaves the pointer's line
  panel.addEventListener('pointerover', function (e) {
    lineByKeys = false;
    pointLine(e.pointerType === 'touch' ? null : e.target);
  });
  panel.addEventListener('pointerleave', () => pointLine(null));
  panel.addEventListener('focusin', function (e) {
    const line = lineOfKeys(e.target);
    if (!line) return;
    lineByKeys = true;
    pointLine(line);
  });
  panel.addEventListener('focusout', function () {
    if (lineByKeys) pointLine(null);
    lineByKeys = false;
  });

  /** Have a line or a name on one of the areas' pages light that member or branch, or with `shared` the places it shares with the page's own. */
  function showsArea(node, id, shared) {
    return showsOnMap(node, areaShow(id, shared));
  }

  /** What such a node does. */
  function areaShow(id, shared) {
    return function () {
      const page = state.collection;
      if (areasFor === page) lightReach((shared ? 'shared ' : 'line ') + id, () => areas.lineOf(memberOn(page) ? page : null, id, shared));
    };
  }

  /** Have the title and count of a heading on the areas' overview light these members, each with a line around it. */
  function showsAreas(heading, ids) {
    const show = function () {
      if (areasFor !== state.collection) return;
      lightReach('lines ' + ids.join(), function () {
        const each = ids.map((id) => areas.lineOf(null, id));
        return { shared: each.flatMap((one) => one.shared), lines: each.flatMap((one) => one.lines) };
      });
    };
    heading.classList.add('is-shown');
    for (const part of heading.children) showsOnMap(part, show);
    return heading;
  }

  // ---------- boundaries of the areas ----------
  //
  // On any page that is not one of the areas' own, their boundaries can be shown over whatever the map
  // shows: the lines alone, with no names and nothing to click. Where the areas colour the land, the lines
  // come with the colours, and the switch, ticked at first, hides them; it has a setting of its own there.
  // The areas' own pages always have theirs.

  const boundariesBox = el('input', { type: 'checkbox', id: 'boundaries', 'aria-label': t('boundaries.label') });
  const boundariesToggle = el('label', { class: 'toggle', for: 'boundaries' }, boundariesBox, el('span', { class: 'swatch-line' }), el('span', { text: t('boundaries.short') }));
  boundariesBox.addEventListener('change', () => setBoundaries(boundariesBox.checked));

  const boundariesFixed = () => ofAreas(state.collection);
  const landColoured = () => !ofAreas(state.collection) && areasTinted();
  const boundariesShown = () => state.boundaries && !boundariesFixed() && !landColoured();
  let boundariesIn = null; // the provinces with the branches' boundaries too, once the lines are drawn

  function syncBoundaries() {
    if (!AREAS) return;
    const always = boundariesFixed();
    boundariesBox.checked = always || (landColoured() ? state.boundariesOver : state.boundaries);
    boundariesBox.disabled = always;
    boundariesToggle.classList.toggle('is-fixed', always);
    svg.classList.toggle('no-boundaries', landColoured() && !state.boundariesOver);
    const tip = t(always ? 'boundaries.always' : 'boundaries.label');
    if (tip === t('boundaries.short')) boundariesToggle.removeAttribute('data-tip'); // it would only repeat the switch
    else boundariesToggle.setAttribute('data-tip', tip);
    if (boundariesShown() && !areas) {
      loadAreas().then(syncBoundaries, (error) => console.warn(error.message)); // tried again with the next change
      return;
    }
    const open = boundariesShown() ? openProvinces().map((province) => province.id) : null;
    if (String(open) === String(boundariesIn)) return;
    boundariesIn = open;
    gBoundaries.replaceChildren(...(open ? linePaths(areas.boundariesOf(open)) : []));
  }

  function setBoundaries(on) {
    state[landColoured() ? 'boundariesOver' : 'boundaries'] = on;
    syncBoundaries();
    renderLegend();
    syncOptionsToggle();
    syncUrl();
  }

  /**
   * What is said of the areas of a place in its hover box, while they colour the land or have their boundaries shown:
   * a list of lines, empty before they are known. `given` is what a file says of the places around it (AREAS.here).
   */
  function areasHere(unit) {
    if (!(boundariesShown() || areasFor === LAND) || !areas) return [];
    const given = unit.depth === 1 ? window.ATLAS_AREAS.provinces : (store.get(provinceIdOf(unit.id)) || {})[AREAS.field];
    return (given && AREAS.here(unit, given, areas)) || [];
  }

  // What it costs an area's name, in pixels gone from the middle of its area, to cover the name of a place or an entry's
  // ring, to stand closer to one than the gap (the two would read as one label), and to have an end outside the area.
  const NAME_COVERS = 160;
  const NAME_CLOSE = 30;
  const NAME_GAP = 6;
  const NAME_OUTSIDE = 25;
  const NAME_STEPS = []; // how far a name may go, the nearest first
  for (let x = -240; x <= 240; x += 8) for (let y = -240; y <= 240; y += 6) if (Math.hypot(x, y) <= 240) NAME_STEPS.push([x, y, Math.hypot(x, y)]);
  NAME_STEPS.sort((a, b) => a[2] - b[2]);

  /**
   * Put the names of the areas among those of the places, which layoutLabels has placed: each moves
   * about its own area to leave them uncovered, and a place's name it has to cover is left out. The
   * smallest area is named first, as it has the least choice, and the branches a page marks last. On the
   * overview a member that finds no room so is named before the others, if that leaves fewer without
   * a name. In screen pixels, from the corner of the map's own units. `others`: the boxes of the names that show,
   * [{ box: { x, y, w, h }, hide: what leaves it out }], and of the rings, which stay.
   */
  function layoutAreaNames(scale, others) {
    gAreaNames.textContent = '';
    const h = view.w * (size.H / size.W);
    // The part of the map in sight, beside the wide screen's card and above the phone's sheet.
    const sight = { x0: (view.cx - view.w / 2) * scale, y0: (view.cy - h / 2) * scale };
    sight.x1 = sight.x0 + size.W - (SHEET ? cardCover() : 0);
    sight.y1 = sight.y0 + size.H - (SHEET ? sheetCover() : 0);
    const wanted = [];
    for (const name of areaNames) {
      const places = name.places.map((place) => ({ x: place.x * scale, y: place.y * scale, size: place.size * scale * scale })).filter((place) => place.x > sight.x0 && place.x < sight.x1 && place.y > sight.y0 && place.y < sight.y1);
      const total = places.reduce((sum, place) => sum + place.size, 0);
      if (!total) continue;
      // On the overview a branch stands in its member's area, and is named only where it is more than a speck.
      if (!memberOn(areasFor) && total < 256 && COLLECTIONS[name.ids[0]].of) continue;
      const mid = ['x', 'y'].map((axis) => places.reduce((sum, place) => sum + place[axis] * place.size, 0) / total);
      const far = (place) => Math.hypot(place.x - mid[0], place.y - mid[1]) - Math.sqrt(place.size) * 0.8;
      wanted.push({ name: name, total: total, from: places.reduce((best, place) => (far(place) < far(best) ? place : best)) });
    }
    wanted.sort((a, b) => a.name.marked - b.name.marked || a.total - b.total);
    const meet = (a, b, gap) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
    /** The box of each name that finds room, named in this order. */
    const place = function (order) {
      const found = new Map();
      for (const one of order) {
        const { name, from } = one;
        const taken = Array.from(found.values());
        const w = name.text.length * 12;
        const holds = name.within({ x0: sight.x0 / scale, x1: sight.x1 / scale, y0: sight.y0 / scale, y1: sight.y1 / scale });
        const inside = (x, y) => holds(x / scale, y / scale);
        let best = null;
        let least = Infinity;
        for (const [right, down, far] of NAME_STEPS) {
          if (far >= least) break;
          const x = from.x + right;
          const y = from.y + down;
          const box = { x: x - w / 2, y: y - 8, w: w, h: 16 };
          if (box.x < sight.x0 + 6 || box.x + w > sight.x1 - 6 || y < sight.y0 + 8 || y > sight.y1 - 8 || taken.some((other) => meet(box, other, 0))) continue;
          let cost = far;
          for (const other of others) if (meet(box, other.box, NAME_GAP)) cost += meet(box, other.box, 0) ? NAME_COVERS : NAME_CLOSE;
          if (cost >= least || !inside(x, y)) continue;
          for (const end of [box.x, box.x + w]) if (!inside(end, y)) cost += NAME_OUTSIDE;
          if (cost >= least) continue;
          least = cost;
          best = box;
        }
        if (best) found.set(one, best);
      }
      return found;
    };
    let named = place(wanted);
    if (!memberOn(areasFor)) {
      const members = wanted.filter((one) => !COLLECTIONS[one.name.ids[0]].of);
      const bare = (found) => members.filter((one) => !found.has(one));
      let order = wanted;
      for (const one of bare(named)) {
        if (named.has(one)) continue;
        const next = [one].concat(order.filter((other) => other !== one));
        const again = place(next);
        if (bare(again).length < bare(named).length) [named, order] = [again, next];
      }
    }
    for (const [{ name }, box] of named) {
      const node = svgEl('text', { class: 'place-label' + (name.marked ? ' is-near' : ''), x: ((box.x + box.w / 2) / scale).toFixed(2), y: ((box.y + 8) / scale).toFixed(2) });
      node.textContent = name.text;
      // Light only where all of it is on deep shading: one that reaches over the coast is read by its edge.
      node.classList.toggle('on-dark', [0, box.w / 2, box.w].every((along) => onDark((box.x + along) / scale, (box.y + 8) / scale)));
      gAreaNames.append(node);
    }
    const taken = Array.from(named.values());
    for (const other of others) if (other.hide && taken.some((box) => meet(box, other.box, 0))) other.hide();
  }

  /** Whether a point of the map is on a province so deeply shaded that names on it are light. */
  function onDark(x, y) {
    const probe = svg.createSVGPoint();
    probe.x = x;
    probe.y = y;
    return provinces.some((p) => p.dark && p.path.isPointInFill(probe));
  }

  /** A link to the page of a sort's member, by its name, with how many entries it has on hover; its name alone where it has no page. */
  function sortLink(sort, member) {
    const id = SORTS[sort].pages.get(member);
    const name = t(sort + '.' + member);
    if (!id) return el('span', { text: name });
    const link = collectionLink(id);
    link.title = t('item.' + sort + '.link', { name: name, n: COLLECTIONS[id].count });
    return link;
  }

  /**
   * A collection on an overview: its name, with any tags, then how many entries: `members`, those there at the
   * chosen year; before and after that, what its sort of page gives (`listing`), as its number.
   */
  function collectionRow(cid, members) {
    const own = ownPage(COLLECTIONS[cid]);
    const { before, tags, after } = Object.assign({ before: [], tags: [], after: [] }, own && own.listing && own.listing(COLLECTIONS[cid], members));
    const meta = [...before, t('collection.overview.entries', { n: members.length }), ...after];
    return el('li', null, el('span', null, collectionLink(cid), ...tags), el('span', { class: 'meta', text: meta.filter(Boolean).join(' · ') }));
  }

  /** An entry in none of its category's collections, on an overview: its number, place and year. */
  function overviewEntryRow(member) {
    const province = provinceById.get(member.region);
    // In the English interface a place from a Traditional source is written as there.
    const where = (province ? TEXT.writtenAs(province.id, 'name', province.name) : '') + (member.where || '');
    return el(
      'li',
      { lang: NAMES_TAG },
      memberButton(member),
      // What it is, by the sort it goes by, is in the interface's language, the rest of the line in the names'.
      metaLine([member.number, sortOf(member) ? el('span', { lang: TEXT.tag, text: sortOf(member) }) : null, where, member.since ? String(member.since) : null])
    );
  }

  /**
   * The home panel's section for what sorts the entries, under the counts of the categories: a row for each
   * overview the settings name (`browse`), those of a sort of the entries with how many there are. Each row says what is inside and opens the overview.
   */
  function browseHome() {
    const sec = section(t('browse.title'), null);
    const list = el('ul', { class: 'browse' });
    for (const id of SETTINGS.browse || []) {
      if (!COLLECTIONS[id]) continue;
      const name = collectionName(COLLECTIONS[id]);
      const link = collectionLink(id);
      link.className = 'browse-link';
      link.removeAttribute('lang');
      link.textContent = '';
      link.title = t('collection.overview.of', { name: name });
      const title = el('span', null, el('strong', { text: name }));
      if (SORTS[id]) title.append(' ', el('span', { class: 'size', text: t('browse.' + id + '.size', sortSizes(id)) }));
      link.append(title, el('span', { class: 'inside', text: t('browse.' + id + '.inside') }), chevronIcon());
      list.append(el('li', null, link));
    }
    sec.append(list);
    return sec;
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
    // The categories, with the same names and in the same order as in the legend.
    const stats = el('ul', { class: 'stats' });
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
    // Those in both categories of the pair are in both figures above, so the two do not add up.
    const dual = provinces.reduce((n, p) => n + dualOf(p), 0);
    if (dual) panel.append(el('p', { class: 'hint', text: t('overview.pair', { first: nationalCount(PAIR.first.key), dual: dual }) }));

    const metric = currentMetric();
    if (metric) {
      const sec = section(t('overview.metric.title', { name: figureName(metric.column), year: FIGURES.year }), null);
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

    if ((SETTINGS.browse || []).length) panel.append(browseHome());

    const recognition = recognitionHome();
    if (recognition) panel.append(recognition);

    panel.append(...gather('homeSections'));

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
        el('a', { href: SETTINGS.repository, target: '_blank', rel: 'noopener', text: t('overview.about.repoLink') })
      )
    );
    panel.append(about);

    // Every source, in a section of its own, as on a place's panel and an entry's page; the long
    // series are folded.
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
    const provincial = top && PROVINCIAL ? recordsOf(unit.id, PROVINCIAL.key) : [];
    const found = {};
    for (const layer of LAYERS) found[layer.key] = recordsIn(layer, unit);
    const all = LAYERS.flatMap((layer) => found[layer.key]);
    placeCount = all.length;

    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    if (!top) { // a province has no line: the whole map above it is the trail's first item
      const up = units.get(unit.parent);
      title.append(upLine(fullName(up)));
    }
    title.append(el('h2', null, el('span', { lang: NAMES_TAG, text: unit.name }), unit.en && !CHINESE ? el('span', { class: 'en', text: englishName(unit.en, unit.tag) }) : null));
    if (unitKind(unit.kind)) title.append(el('p', { class: 'kind', text: unitKind(unit.kind) }));
    panel.append(panelHead(title));

    if (!store.has(province.id)) {
      // The province's records are still on their way. The panel is drawn again when they arrive.
      panel.append(el('p', { class: 'lede', text: province.noRecords ? t('place.failed', { place: province.name }) : t('common.loading') }));
      return;
    }

    if (unit.n) panel.append(placesSection(unit, province, all));
    panel.append(...gather('placeSections', unit, province));
    if (!top && !all.length) panel.append(el('p', { class: 'lede', text: t('place.empty', { place: unit.name }) }));

    // Each list of entries folds under its heading.
    if (provincial.length) {
      const sec = foldSection(PROVINCIAL.key, PROVINCIAL.label, provincial.length);
      // In one group, or in the topic's, each with its note.
      for (const { records, note } of ask('provincialGroups', provincial) || [{ records: provincial }]) {
        if (!records.length) continue;
        const list = el('ul', { class: 'chips', lang: NAMES_TAG });
        for (const d of records) list.append(el('li', null, el('button', { type: 'button', class: 'rec', text: d.title, onclick: () => openItem(d.id, { fly: false }) })));
        sec.body.append(list);
        if (note) sec.body.append(el('p', { class: 'hint', text: note }));
      }
      panel.append(sec);
    }

    // The dot categories follow, in the same order as the switches and the legend.
    for (const layer of LAYERS) {
      const records = found[layer.key];
      if (!records.length) continue;
      const sec = foldSection(layer.key, layer.label, records.length);
      // Those in both categories of the pair are listed with the first, so the second's list says
      // how the place's divide, as the legend counts both.
      const dual = PAIR && layer === PAIR.second ? found[PAIR.first.key].filter(dualAt).length : 0;
      if (dual) sec.body.append(el('p', { class: 'hint lead-hint', text: t('place.pair', { all: records.length + dual, only: records.length, dual: dual }) }));
      // A category's note on where its entries come from comes before the
      // entries, after that count.
      if (TEXT.has(layer.key + '.hint')) sec.body.append(el('p', { class: 'hint lead-hint', text: t(layer.key + '.hint') }));
      const list = el('ul', { class: 'records', lang: NAMES_TAG });
      for (const r of records) list.append(recordButton(r, detailLine(r, layer, { top: unit.id })));
      sec.body.append(list);
      panel.append(sec);
    }

    if (top) {
      panel.append(...gather('provinceSections', unit));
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
      // What a province's page has that is recorded for whole provinces only, if a text says so.
      if (TEXT.has('place.whole')) {
        panel.append(
          el(
            'p',
            { class: 'hint aside' },
            t('place.whole', { place: province.name }) + GAP,
            el('button', { type: 'button', class: 'rec', text: t('place.see', { place: fullName(province) }), onclick: () => selectRegion(province.id, { fly: true }) })
          )
        );
      }
    }

    const src = section(t('sources.title'), null);
    const cited = top ? gather('provinceWorks', unit) : []; // the sources of those sections
    src.append(sourceList(worksFor(provincial.concat(all), cited)));
    if (provincial.length || all.length || cited.length) panel.append(src);
  }

  // ---------- an entry's own page ----------
  //
  // The page is a run of parts, each drawn only when the entry has something for it, so a new
  // part (a picture, a season) is one more block here and one more field in the data. An
  // introduction is already provided for: topic/data/intros.json, which the build puts in the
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
   * `shown`: those with the same member of the sort it goes by, earliest first, then the rest of the member's
   * family, member by member; for an entry without a dot, the others of its category.
   */
  function alikeSections(r, layer, own, shown) {
    const others = (layer ? inCategory(own, layer.key) : own[PROVINCIAL.key]).filter((x) => x !== r && !shown.has(x));
    const place = regionName(r.region);
    const byYear = (a, b) => listedYear(a) - listedYear(b);
    // A list, if it has entries; `named` says whether an entry's line names its members of the sort.
    const list = (key, title, records, named) => (records.length ? [relatedSection(key, title, records, (x) => detailLine(x, layer, { top: x.region, kind: named(x) }))] : []);
    if (!layer) return list(PROVINCIAL.key, t('item.alike.' + PROVINCIAL.key, { place: place }), others, () => false);
    const sort = sortKey(r);
    if (!sort) return [];
    // `mine` are the entry's members, `of` gives another entry's.
    const mine = membersIn(r, sort);
    const of = (x) => membersIn(x, sort);
    const familyOf = SORTS[sort].familyOf;
    const candidates = others.filter((x) => sortKey(x) === sort);
    const isSame = (x) => of(x).some((one) => mine.indexOf(one) !== -1);
    const families = Array.from(new Set(mine.map((one) => familyOf[one])));
    // Where an entry goes in the family: the place, in the list's order, of its first member there.
    const order = Object.keys(familyOf).filter((one) => families.indexOf(familyOf[one]) !== -1);
    const placeOf = (x) => order.indexOf(of(x).find((one) => order.indexOf(one) !== -1));
    const rest = candidates.filter((x) => !isSame(x) && placeOf(x) !== -1).sort((a, b) => placeOf(a) - placeOf(b) || byYear(a, b));
    const family = joinNames(families.map((one) => t(sort + '.entries.' + one)));
    return [
      // Members are named only where an entry has several, to show which of them is shared.
      ...list(sort, t('item.alike.' + sort, { place: place }), candidates.filter(isSame).sort(byYear), (x) => mine.length > 1 || of(x).length > 1),
      ...list('family', t('item.alike.family', { family: family, place: place }), rest, () => true),
    ];
  }

  // How an entry's English name stands: the name its source gives the entry; built on part, the
  // official English name of what the entry is about; or not official.
  const ENGLISH_KINDS = { official: 'item.english.official', partial: 'item.english.partial', translated: 'item.english.translated' };

  /**
   * The row of an entry's or a collection's English name, as [label, value], or null where the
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
    const category = layer ? layer.one : PROVINCIAL.one;

    // It is in the collection's page it was opened from, or in the place it is shown at.
    const opener = entryFromCollection();
    panel.textContent = '';
    const title = el('div', { class: 'panel-title' });
    title.append(upLine(opener ? collectionName(COLLECTIONS[opener.collection]) : fullName(from)));
    title.append(el('h2', null, el('span', { lang: NAMES_TAG, text: r.title }), ...listTags(r, true)));
    // Each member of the sort it goes by is a link to its page.
    const sort = sortKey(r);
    const linkedMembers = sort ? membersIn(r, sort).filter((one) => SORTS[sort].pages.has(one)) : [];
    if (linkedMembers.length) title.append(el('p', { class: 'kind' }, category + ' · ', ...withMarks(linkedMembers.map((one) => sortLink(sort, one)))));
    else title.append(el('p', { class: 'kind', text: sort ? category + ' · ' + sortOf(r) : category }));
    panel.append(panelHead(title));

    // An introduction, when one has been written. It arrives with the details below.
    const intro = el('div');
    panel.append(intro);

    const facts = el('dl', { class: 'facts' });
    const page = { facts: facts, fact: fact }; // what the topic's parts add rows to
    function fact(label, value) {
      if (value == null || value === '') return;
      facts.append(el('dt', { text: label }), typeof value === 'string' ? el('dd', { lang: NAMES_TAG, text: value }) : el('dd', null, value));
    }
    // An entry with several places names each on a line of its own, with what differs between
    // them, as the year.
    const parts = r.parts || [r];
    const same = (key) => new Set(parts.map((part) => part[key])).size === 1;
    const year = same('since') ? r.since || r.listed : null;
    // Its year, in the rows its category gives (`entryYear`) or one; then what else its source says of it.
    if (year && !ask('entryYear', r, layer, String(year), page)) fact(t('item.since'), String(year));
    gather('entrySource', r, layer, page, same);
    if (r.parts) {
      const list = el('ul', { class: 'plain parts' });
      for (const part of r.parts) {
        const more = [same('since') ? '' : part.since, ...gather('partNotes', part, same)];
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
    for (const [label, value] of gather('entryFacts', r)) fact(label, value);
    const written = sourceNames.get(r.id);
    // Shown where the source's wording is not what the page shows: a Traditional name in an
    // interface that writes Simplified.
    if (ownScript.has(r.id) && written !== r.title) facts.append(el('dt', { text: t('item.own') }), el('dd', { text: written }));
    // Where in its source, which may be a link to a page (`sourceLink`), as an item's number to the item's.
    // Where in several sources is said beside each, in the list of sources, as is where those of what else the
    // page says of it (`also`) are; one that is a link stays here.
    const locs = (r.refs || []).filter((ref) => ref.loc);
    const nodes = locs.map((ref) => ask('sourceLink', r, ref) || ref.loc);
    const linked = nodes.some((node) => typeof node !== 'string');
    const also = gather('entryCites', r);
    const places = placesInSources((linked ? [] : locs).concat(also.flatMap((one) => one.refs)), also.length ? 1 : 2);
    if (locs.length && (linked || !places)) {
      const value = el('span', { lang: NAMES_TAG });
      nodes.forEach((node, i) => value.append(...(i ? ['；', node] : [node])));
      fact(t('item.loc'), value);
    }
    panel.append(facts);

    // What a text of its own says of it, if it has one, and what its category or its sources call for.
    if (TEXT.has('item.note.' + r.id)) panel.append(el('p', { class: 'hint', text: t('item.note.' + r.id) }));
    for (const note of gather('entryNotes', r, layer)) panel.append(el('p', { class: 'hint', text: note }));
    // What a source lists in several provinces is an entry in each; each links to the others.
    if (r.elsewhere) {
      const links = r.elsewhere.map((one) => partnerLink(one.id, { region: one.region }, fullName(provinceById.get(one.region), true)));
      panel.append(el('p', { class: 'hint elsewhere' }, ...linkedText('item.elsewhere', { name: joinNodes(links) })));
    }
    const note = dotNote(entry);
    if (note) panel.append(el('p', { class: 'hint', text: note }));
    const recognition = recognitionSection(r);
    if (recognition) panel.append(recognition);

    // The place is named in a list's line only for an entry that is not in exactly the places of
    // this one.
    const placesOf = (x) => (x.areas || []).slice().sort().join();
    const samePlaces = (x) => placesOf(x) === placesOf(r);
    // Entries related to this one (topic/data/related.json), all in its province: the same thing, one
    // within the other, one made from the other or using
    // it. What the other entry is to this one (its role, set by the build) leads its line, then
    // its category. The lists below leave them out.
    const related = [];
    for (const [id, role] of r.related || []) {
      const other = LAYERS.find((one) => own[one.key].some((x) => x.id === id));
      const x = other ? own[other.key].find((one) => one.id === id) : PROVINCIAL && own[PROVINCIAL.key].find((one) => one.id === id);
      if (x && (!other || timeline.accepts(x))) related.push({ record: x, layer: other || null, role: role });
    }
    const shown = new Set(related.map((x) => x.record));
    if (related.length) {
      const lines = new Map(related.map((x) => [x.record, detailLine(x.record, x.layer, { lead: t('item.related.' + x.role) + ' · ' + (x.layer ? layerAt(x.record, x.layer).one : PROVINCIAL.one), top: samePlaces(x.record) ? null : r.region })]));
      panel.append(relatedSection('related', t('item.related'), related.map((x) => x.record), (x) => lines.get(x)));
    }
    panel.append(...gather('entrySections', r));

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
    const citing = [r].concat(also);
    sources.append(sourceList(worksFor(citing), false, places));
    src.append(sources);
    panel.append(src);

    loadDetails(r.region).then(function (all) {
      const more = all[r.id];
      if (!more || state.item !== r.id || !facts.isConnected) return;
      const cited = worksFor(more.intro ? citing.concat(more.intro) : citing);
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
      if (more.intro || english) {
        sources.textContent = '';
        sources.append(sourceList(cited, false, places));
      }
      gather('entryDetails', r, more, page);
    });
  }

  /**
   * Show an entry's own page, and mark the entry on the map as `focusRecord` does. An entry with
   * a hollow dot, opened while a place inside its province is chosen, chooses the province, where
   * its dot shows. `options.keepOpener`: opened from a list on another entry's page, it is in
   * the collection's page that one is in, if that page lists it.
   */
  function openItem(id, options) {
    // The id of one place of an entry with several opens the entry, under its own id.
    const shown = entryById.get(id);
    const asked = id;
    if (shown) id = shown.record.id;
    const opener = entryFromCollection();
    const kept = opener && (opener.item === asked || (options && options.keepOpener));
    passOpener(kept ? opener : null, id);
    const known = recordById.get(id);
    const at = known && !known.record.coord ? known.record.region : null;
    if (at && state.region && state.region !== at && provinceIdOf(state.region) === at) selectRegion(at, { fly: false, keepItem: true });
    state.item = id;
    syncShading();
    focusRecord(id, options);
    syncUrl();
  }

  /** The province of an entry, looked up by id in the search file. Rejects if it is not there. */
  function provinceOfItem(id) {
    loadSearch();
    return searchLoad.then(function () {
      const file = window.ATLAS_SEARCH;
      for (const province of Object.keys((file && file.records) || {})) {
        if (file.records[province].some((row) => row[2] === id || (row[3] && row[3].indexOf(id) !== -1))) return province;
      }
      throw new Error('no entry ' + id);
    });
  }

  /**
   * The place an entry is shown at: the lowest unit that holds every unit it belongs to. An entry
   * in one county is shown at that county, one in several counties of a city at the city, and one
   * placed at its province only at the province. Needs the province's file,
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

  // Where each page was read to, for a page shown again: `shownScroll` by what the panel showed, for
  // the way up, and `stepScroll` by the step of the browser's history, for back and forward, as a
  // page may be in several. A link to a page opens it at its head. Both are forgotten on a reload.
  const shownScroll = new Map();
  const stepScroll = new Map();
  let stepNow = (history.state && history.state.step) || 0; // the step shown
  let scrollBefore = null; // what was shown at the last press, click or key, before it changed anything

  /** What the panel shows, and how far the panel (where it scrolls on its own) and the page are scrolled. */
  function readScroll() {
    return { shows: panelShows, step: stepNow, panel: panel.scrollTop, page: window.scrollY };
  }

  function keepScroll(was) {
    if (!was || was.shows === null) return;
    shownScroll.set(was.shows, was);
    stepScroll.set(was.step, was);
  }

  // The browser's own restoring would come after this one's, on a phone, with the position the page
  // had once it was redrawn; it is left on for a reload alone.
  history.scrollRestoration = 'manual';
  window.addEventListener('pagehide', () => (history.scrollRestoration = 'auto'));
  window.addEventListener('pageshow', () => (history.scrollRestoration = 'manual'));

  let stopRestoring = null;

  /**
   * Scroll what the panel shows now to where it was (`was`, from readScroll). Its lists may still
   * be on their way, so the position is set again as they come in, for two seconds at most, or
   * until the reader does something.
   */
  function restoreScroll(was) {
    if (stopRestoring) stopRestoring();
    if (!was || was.shows !== panelShows) return;
    const own = getComputedStyle(panel).overflowY !== 'visible';
    // Where the panel lies below or over the map, only a position within the panel is one; the
    // map in view is left in view.
    const top = SHEET ? sheetScrolls()[2] : Math.round(panel.getBoundingClientRect().top + window.scrollY);
    if (own ? !was.panel : !panelShows || was.page <= top) return;
    const set = function () {
      if (panelShows !== was.shows) stop(); // another page by now
      else if (own) panel.scrollTop = was.panel;
      else window.scrollTo({ top: was.page, behavior: 'auto' });
    };
    const watch = new MutationObserver(set);
    const acts = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const timer = setTimeout(() => stop(), 2000);
    const stop = function () {
      stopRestoring = null;
      clearTimeout(timer);
      watch.disconnect();
      for (const type of acts) window.removeEventListener(type, stop, true);
    };
    stopRestoring = stop;
    for (const type of acts) window.addEventListener(type, stop, { capture: true, passive: true });
    watch.observe(panel, { childList: true, subtree: true });
    set();
  }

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
    pointLine(null); // the line is about to go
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
    const scroll = key === panelShows ? panel.scrollTop : 0;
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
  // them, as on any article. The top bar and the map are pinned by the styles (core/css/style.css says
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
  const SHEET = window.AtlasTheme ? window.AtlasTheme.layout() === 'sheet' : false;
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
        // scroll would be pulled back to the stop (the class is-reading in core/css/style.css).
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
    optionsToggle.classList.toggle('is-set', (ofAreas(state.collection) ? !areasTinted() : Boolean(state.metric)) || state.hidden.size > 0 || boundariesShown());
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
   * The address of a view, { collection, filter, region, item, metric, hide, boundary, timeline, year }, as the
   * address bar shows it and the real links give it: the one place it is put together, so that a page
   * has one address. Its keys are singular, however many values they take. The language comes in when
   * one was chosen; colons and commas are written as they are.
   */
  function addressFor(view) {
    const q = new URLSearchParams();
    if (view.collection) q.set(pageKey(view.collection), pageValue(view.collection));
    if (view.filter) q.set('filter', view.filter); // the page's own filter, with it
    if (view.region) q.set('region', view.region);
    if (view.item) q.set('item', view.item);
    if (view.metric) q.set('metric', view.metric);
    // In the switches' order, not that of the clicks, so that a view has one address.
    if (view.hide && view.hide.size) q.set('hide', LAYERS.map((layer) => layer.key).filter((key) => view.hide.has(key)).join(','));
    if (view.boundary) q.set('boundary', view.boundary);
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

  let goingUp = false; // while goUp runs
  let returning = 0; // the timer set while the browser goes back to the step above; 0 otherwise

  /** The browser is at the step above, or never went (after a second). */
  function returned() {
    clearTimeout(returning);
    returning = 0;
    stepNow = (history.state && history.state.step) || 0;
    syncUrl();
  }

  function syncUrl() {
    if (returning) return;
    // A selection still waiting for its file keeps its own id in the address.
    const region = wanted ? wanted.id : state.region;
    const text = addressFor({
      collection: state.collection,
      filter: filterValue(),
      region: region,
      item: state.item,
      // On the areas' own pages only what was chosen over them, a plain map too.
      metric: !ofAreas(state.collection) ? state.metric : areasTinted() ? null : state.metric || 'none',
      hide: state.hidden,
      // What they are of, which leaves room for others; none, only where the areas colour the land.
      boundary: landColoured() && !state.boundariesOver ? 'none' : state.boundaries ? AREAS.sort : null,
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
    const titleBefore = document.title;
    document.title = named ? t('site.pageTitleOf', { name: named }) : t('site.pageTitle');
    // A new place or entry chosen by a click or a key is a step of its own for the browser's
    // back and forward. Anything else, and anything that follows in the same step once a file
    // has loaded, rewrites the current step.
    const here = new URLSearchParams(location.search);
    // Each step keeps its number, the address of the step before it, and the collection's page an
    // entry was opened from, for its line after back and forward.
    const now = history.state || {};
    const kept = { step: stepNow, before: now.before === undefined ? null : now.before, entryFrom: entryFromCollection() };
    const moved =
      (here.get('region') || null) !== (region || null) ||
      (here.get('item') || null) !== (state.item || null) ||
      pageFrom(here) !== (state.collection || null);
    const address = text ? '?' + text : location.pathname;
    if (moved && stepPending) {
      stepPending = false;
      keepScroll(scrollBefore);
      if (goingUp && kept.before === address) {
        // Up to the very page the step before this one shows: go back to that step, so that the
        // browser's back does not lead down again. The address and the title wait until it is there.
        document.title = titleBefore;
        returning = setTimeout(returned, 1000);
        history.back();
        return;
      }
      kept.before = location.search || location.pathname;
      kept.step = stepNow = Date.now(); // a number no other step has, after a reload too
      history.pushState(kept, '', address);
    } else {
      history.replaceState(kept, '', address);
    }
    TEXT.refreshLinks(); // the language switch leads to this same view in another language
  }

  // Set by a press (the map acts on pointerup, before the click), a click or a key, and spent by the first change of place or entry it causes.
  let stepPending = false;
  for (const type of ['pointerup', 'click', 'keydown']) {
    document.addEventListener(type, function () {
      stepPending = true;
      scrollBefore = readScroll();
      setTimeout(function () { stepPending = false; }, 0);
    }, true);
  }

  /** Back or forward: show the place and entry the address names. The shading and the switches stay as they are. */
  window.addEventListener('popstate', function (e) {
    const at = new URLSearchParams(location.search);
    const region = at.get('region') || null;
    const item = at.get('item') || null;
    const collection = pageFrom(at);
    if (returning) {
      returned();
      return;
    }
    if (region === state.region && item === state.item && collection === state.collection) {
      stepNow = (e.state && e.state.step) || 0;
      return;
    }
    stepPending = false;
    keepScroll(readScroll());
    stepNow = (e.state && e.state.step) || 0;
    if (collection) {
      state.collection = collection;
      state.item = null;
      if (SORTS[collection]) readFilter(at); // the overview's filter as the step left it
      selectRegion(null, { fly: true, keepCollection: true });
      restoreScroll(stepScroll.get(stepNow));
      return;
    }
    state.collection = null;
    state.item = item;
    const opener = e.state && e.state.entryFrom;
    entryFrom = item && opener && opener.item === item ? opener : null;
    selectRegion(region, { fly: true, keepItem: true });
    if (item) showItem(item);
    restoreScroll(stepScroll.get(stepNow));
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
    // A heavy line around the selected unit, and a lighter one around others (syncOpenOutline).
    selectionOutline.setAttribute('d', unit ? outlineOf(unit) : '');
    syncOpenOutline();
    // Dots are for the open provinces, once their records are here. Every other province shows a
    // count.
    const open = openProvinces();
    for (const province of open) requestRecords(province);
    // The parts of a province only outlined show how many entries they hold when hovered.
    for (const above of branch) if (above.depth === 1 && open.indexOf(above) === -1) requestRecords(above);
    const dotted = open.filter((province) => store.has(province.id));
    const same = dotted.length === pointsFor.size && dotted.every((province) => pointsFor.has(province.id));
    if (!same) drawPoints(dotted);
    refreshCounts();
    syncRings();
    syncFamilies();
    syncShading(); // before the areas, whose names follow the shade they stand on
    syncAreas();
    syncBoundaries();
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
      // A page with an area, or a branch's, opens over the member's provinces; anything else over the whole map.
      const area = areaFrame();
      if (area && (move.fly || move.jump)) fitBox(area, 0.35, !move.jump);
      else if (move.fly) fitBox(home, CONFIG.margin, true);
    } else if (unit.frame && (move.jump || (move.fly && !wanted))) {
      fitBox(unit.frame, 0.35, !move.jump);
    }
  }

  /**
   * The box the map moves to for the page with an area that is open, or null when none is: around its
   * member's provinces, or, where the area only reaches into a province, around the cities it reaches
   * there (`frame`: { provinces, points }). `beside` names the places of a neighbour
   * it marks that are to be seen in part too (showBeside). A branch's page has its member's, so
   * that the view holds still from the one to the other, unless the branch reaches out of it.
   */
  function areaFrame() {
    const page = areaPage();
    if (!page) return null;
    const box = frameOfAreas({ areas: page.frame ? page.frame.provinces : page.provinces });
    for (const [lon, lat] of box && page.frame ? page.frame.points : []) {
      const [x, y] = projector.project(lon, lat);
      growBox(box, { x0: x, y0: y, x1: x, y1: y });
    }
    if (box && page.beside) box.beside = frameOfAreas({ areas: page.beside });
    return box;
  }

  /** The page of the member whose page, or whose branch's page, is open, or null: what the map frames and outlines. */
  function areaPage() {
    const page = state.collection && COLLECTIONS[state.collection];
    if (!page || !memberOn(state.collection)) return null;
    const within = areaOver(state.collection);
    return within && !(page.of && page.provinces) ? COLLECTIONS[within] : page;
  }

  /** Its provinces; none when no such page is open. */
  function areaProvinces() {
    const page = areaPage();
    return page ? page.provinces : [];
  }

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
      if (unit) box = growBox(box || noBox(), unit.frame);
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
      const box = frameOfAreas(known.record) || noBox();
      for (const dot of dots) growBox(box, { x0: dot.x, y0: dot.y, x1: dot.x, y1: dot.y });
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
    else if (!unit && areaFrame()) fitBox(areaFrame(), 0.35, false);
    else if (!unit) fitBox(home, CONFIG.margin, false);
  }

  /**
   * Mark one record of the open province: its dot on the map and its row in the panel.
   * `options.fly` moves the map to its dot, or to the selected unit if it has no dot.
   */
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
    if (!ofAreas(state.collection)) {
      state.metric = key;
      if (AREAS && key === AREAS.sort) state.metricBefore = null; // on an entry opened from an area's page, for that page too
    } else if (key !== AREAS.sort) {
      if (areasTinted()) state.metricBefore = state.metric;
      state.metric = key;
    } else if (!areasTinted()) {
      state.metric = state.metricBefore;
      state.metricBefore = null;
    }
    syncShading();
    syncAreas();
    syncBoundaries();
    renderPanel();
    syncUrl();
    if (areasFor) layoutLabels(); // the names of the areas follow the ground they stand on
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
  // are hidden (class is-immersive on the root; core/css/style.css), in either layout and on any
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
  // core/css/style.css reads.
  //   P  the panel's next height: in the modern layout low, middle, high, then hidden (Shift+P
  //      the other way); in the simple layout shown or hidden. Hidden, the map takes the panel's room, keeping its
  //      centre and zoom.
  //   L  the legend off and on.
  //   C  a clean map: the trail, the time axis, the map buttons and the legend off and on.
  //   E  every fold in the panel open, or, if all are open already, all folded; Shift+E folds them
  //      all. On the overviews of the sorts an open family is a chosen one, so E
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

  // What D steps through: every dot as usual; the full ones alone (those of the opened places and the ringed
  // ones); every dot faint, with none to pick; and no dots. The styles do the rest.
  const DOT_STEPS = ['', 'dots-selected', 'dots-faint', 'dots-none'];
  let dotStep = 0;
  function cycleDots(back) {
    dotStep = (dotStep + (back ? DOT_STEPS.length - 1 : 1)) % DOT_STEPS.length;
    DOT_STEPS.forEach((name, i) => name && document.documentElement.classList.toggle(name, i === dotStep));
    hideTooltip(); // that of a dot which may be gone
  }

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

  // ---------- the topic ----------
  //
  // Nothing in core/js/ says what this map is of. That is in a folder of its own, which gives settings
  // (window.AtlasSettings, in its settings.js, which explains each) and parts (window.AtlasTopic). A part is a function: it is given
  // `core`, what it may use of this file, and gives back what it adds, each of these if it has it:
  //
  // Pages
  //   pages           sorts of page of COLLECTIONS, each with fits(page), whether a page is of it, and any of the following, in place
  //                   of what a page has without:
  //                     asWritten          its name is in Chinese alone, as an entry's
  //                     names(page)        its name, or two, as a place has in English; inLink(page) what a link to it holds; mark(id) classes for it, or null
  //                     line(page)         what is under its title: a text, or nodes
  //                     above(id)          the page one level up, or null; lists(id, record) whether it lists an entry
  //                     members(id)        the promise of its entries, where they are not in the collections' file
  //                     facts(page, at)    { rows: [label, text] or a row ready made, notes: texts or nodes }, `at` its figures (collectionAt)
  //                     figures(page, members)  figures to add to those, of the entries given or, for null, of all
  //                     row(member, page)  its entries' rows (memberRow); absent(page) { title, hint, meta(part), ours }, the parts not on the map
  //                     listing(page, members)  its row on an overview (collectionRow); searchLine(page) the line under it in the search
  //                     draw(id, page)     all below the title, in place of facts, entries and sources
  //                   and for one on an international list:
  //                     year(page, id)     the year an entry joined it, where each has its own; tagged(page, id) whether an entry has the list's tag
  //                     partOf(record, x)  what the entry's page says of it, as nodes; homeLine(page, count) its line in the home panel, `count` null for all it has
  //   areas           what the areas of its pages need (AREAS): { first: the pages of the overview's first group,
  //                   load(): their file, with `facts` by page id, marks(id): the neighbours a page marks, mapName(id),
  //                   summary(id, shared): the box over an area, here(unit, given, areas): lines of a place's
  //                   box, legend(land) }; core/js/areas.js says what their pages hold
  //   searched()      the sorts of page the search finds, as the search file has them: { sort, sub(row), mark(row) }
  //   saysOf(id, page)          what it says on another part's page: a function given the boxes before and after its entries
  // The panel's other pages
  //   homeSections()            sections of the home panel, before what it says of the map
  //   placeSections(unit, province)  sections of a place's page, after its places
  //   provinceSections(unit), provinceWorks(unit)  sections at the end of a province's page, and the ids of their sources
  //   provincialGroups(records) the entries without dots in groups, { records, note }
  // Entries
  //   lineParts(record, layer)  the line of an entry in a list, after its place; boxParts(record) lines of its hover box
  //   designated(record)        the year an international list took it in, which may come before its own (for the time axis)
  //   entryYear(record, layer, year, page)  puts the rows of its year among its facts and says so; `page` has `facts`, the list, and
  //                             fact(label, value), which adds a row
  //   entrySource(record, layer, page, same)  adds the rows after it; same(field) says whether all its places have the same
  //   partNotes(part, same)     what sets one of its several places apart, besides the year
  //   entryFacts(record)        rows after its places, [label, value]
  //   sourceLink(record, ref)   a link for where in its source it is, or null
  //   entryNotes(record, layer) notes under its facts
  //   entrySections(record)     sections after its related entries
  //   entryCites(record)        what else on its page has sources, each with `refs`
  //   entryDetails(record, more, page)  adds the rows of its details (built/details/)

  const core = {
    addresslessLink, areaOver, areaShow, areasTinted, bilingual, chainOf, CHINESE, collectionLink, collectionName,
    COLLECTIONS, columnName, DATA, el, englishFact, figureTable, foldSection, inCollectionAt, joinNames, joinNodes, LAYER, layerAt, linkedText,
    listsAt, listTags, loadScript, memberButton, memberNames, metaLine, NAMES_TAG, onMap, openCollection, openMember, panel, partnerLink, placeName, placesInSources,
    provinceById, provinceIdOf, reaches, recognitionSection, regionName, section, selectRegion, SETTINGS, showsArea, showsAreas, showsOnMap, showWithin,
    sortKey, sortOf, SORTS, sourceList, state, store, svgEl, t, TEXT, textShows, whereRow, yearSpan,
  };
  for (const part of window.AtlasTopic || []) parts.push(part(core));
  if (AREAS) Object.assign(AREAS, ...parts.map((part) => part.areas || {}));

  // ---------- controls ----------

  // The title fades out at its end only where it is cut short (class is-cut): on a phone beside
  // its buttons, on a narrow wide screen under the search box. It is never narrower than its
  // first part, the name in the page's language, with room after it for the fade when a second
  // part follows (--title-min on its holder; the fade is 32 px, in core/css/style.css).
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

  metricSelect.append(plainMap);
  if (AREAS) metricSelect.append(byArea);
  for (const c of FIGURES.columns) {
    metricSelect.append(el('option', { value: c.key, text: (c.partOf ? '– ' : '') + t('metric.option', { name: figureName(c) }) }));
  }
  metricSelect.addEventListener('change', () => setMetric(metricSelect.value));
  metricSelect.closest('.filter').hidden = metricSelect.length < 2; // nothing to choose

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

  if (AREAS) layerToggles.append(boundariesToggle);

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
   * A name or a search as it is compared: `plain`, without quotation marks, and for letters without accents,
   * spaces, apostrophes or hyphens, with ü and v as u. So a name with quotation marks is found without them, and
   * "Hua Lian", "zoige" and "lvliang" find 花蓮縣, Zoigê and Lüliang. fold() in core/scripts/common.py copies the rule
   * for letters and must change with it: the build leaves out of the search file a name that folds to the place's
   * English name.
   */
  function fold(text) {
    return plain(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/v/g, 'u').replace(/[\s'’.\-"“”‘「」『』]/g, '');
  }

  /** How the English name in a record's row of the search file stands; a translation leaves it out. */
  function englishKind(file, row) {
    return row[6] === undefined || row[6] === '' ? 'translated' : file.englishKinds[row[6]];
  }

  function loadSearch() {
    if (searchLoad) return;
    searchLoad = loadScript('built/search.js?v=' + DATA.searchVersion).then(
      function () {
        const file = window.ATLAS_SEARCH;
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
          index.push({ names: names([row[1], row[3]].concat(row[5] || [])), label: placeName(row[0], row[1], row[3], row[4]), sub: t('search.place', { path: path }), region: row[0] });
        }
        // The members of the sorts, after the places and before the entries, so that one
        // comes before its entries when both match as well; a result opens its page.
        // row: id, member, name, English name, pinyin (or a list of readings), other names, each
        // [name, pinyin], other English names, English forms, and the narrower ones it includes,
        // each [name, pinyin, English names]. The forms are matched, never shown;
        // another name is shown with a result it matched better than the member's own names, an
        // English one only in the English interface. So is a narrower one, as one it includes, its
        // first English name beside it there.
        // The pages of the topic's own follow in the same way (`searched`).
        const sorts = Object.keys(SORTS).map((sort) => ({ sort: sort, sub: (row) => t('collection.' + sort) + ' · ' + t(sort + '.family.' + SORTS[sort].familyOf[row[1]]) }));
        for (const { sort, sub, mark } of sorts.concat(gather('searched'))) {
          for (const row of (file.sorts || {})[sort] || []) {
            const others = (row[5] || []).map((other) => ({ names: names(other), name: other[0], english: '' }));
            for (const other of row[6] || []) others.push({ names: names([other]), name: CHINESE ? '' : other, english: '' });
            for (const inner of row[8] || []) others.push({ names: names([inner[0], inner[1]].concat(inner[2])), name: inner[0] + (CHINESE ? '' : ' ' + inner[2][0]), english: '', held: true });
            index.push({
              names: names([row[2], row[3]].concat(row[4] || [], row[7] || [])),
              others: others,
              label: collectionName(COLLECTIONS[row[0]]),
              sub: sub(row),
              bar: mark ? mark(row) : null,
              collection: row[0],
            });
          }
        }
        // Other collections found by name, before the
        // entries, so that one comes before its entries when both match as well.
        // row: id, name, number, English name, pinyin (or a list of readings), English kind.
        for (const row of file.items || []) {
          const kind = row[5] === '' || row[5] == null ? 'translated' : file.englishKinds[row[5]];
          index.push({
            names: names([row[1], row[3]].concat(row[4] || [])),
            english: row[3] ? fold(row[3]) : '',
            englishText: !CHINESE || kind === 'official' ? row[3] || '' : '',
            label: row[1],
            sub: ownPage(COLLECTIONS[row[0]]).searchLine(COLLECTIONS[row[0]]),
            collection: row[0],
          });
        }
        for (const id of Object.keys(file.records)) {
          for (const row of file.records[id]) {
            const key = file.kinds[row[1]];
            const one = LAYER[key] ? LAYER[key].one : PROVINCIAL.one;
            // row: title, kind, id, the ids of its other places, English name, pinyin of the title, or a list of its
            // readings (matched, never shown), the English name's kind, a position in englishKinds
            // (left out for a translation), and its other names, each [name, English name,
            // pinyin or a list of readings], or an English one alone, ["", English name].
            // The English name is matched in every interface; the English one shows it with a
            // result it matched, and so do the Chinese ones where it is official.
            const english = row[4] ? fold(row[4]) : '';
            // Another name (another source's, an earlier one) and its English name are matched as well,
            // and the name is shown with a result it matched better than the entry's own names; its
            // English name, a translation, only in the English interface, as is an English one alone.
            const others = (row[7] || []).map((other) => ({ names: names([other[0], other[1]].concat(other[2] || [])), name: other[0] || (CHINESE ? '' : other[1]), english: CHINESE || !other[0] ? '' : other[1] || '' }));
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
    // 肃州区 first. Within each group the order is provinces, places, members of the sorts, other collections,
    // entries.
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
      const button = el('button', { type: 'button' });
      const lines = hit.bar ? el('span', { class: hit.bar }) : button; // the lines of what has an area stand beside its bar
      if (hit.bar) button.append(lines);
      lines.append(el('span', { class: 'hit-label', text: hit.label }));
      // An other name is not shown where the name shown already holds it (in Traditional the two may be one word).
      if (found.other && found.other.name && hit.label.indexOf(found.other.name) === -1) {
        const other = found.other;
        lines.append(el('span', { class: 'hit-en', text: t(other.held ? 'search.includes' : 'search.alsoNamed', { name: other.name + (other.english && fold(other.english).includes(q) ? ' ' + other.english : '') }) }));
      } else if (hit.englishText && hit.english.includes(q)) lines.append(el('span', { class: 'hit-en', lang: 'en', text: hit.englishText }));
      lines.append(el('span', { class: 'hit-sub', text: hit.sub }));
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
      } else if (state.collection || state.item || state.region) {
        // One level up, as the line above the title: an entry to what it is in, a city to its
        // province; and from a province or an overview, which have no line, to the whole map.
        goUp();
      } else if (hasPeeks()) {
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
  //   X  the panel's close button: from any page, nothing chosen, the view unchanged (0 also
  //      frames the whole map) and the places opened without choosing closed as an undoable step
  //   Shift+0 to Shift+3  that level's place in view, without choosing it (Shift+0 is H); read
  //      by the key's position, as Shift turns the digits into other characters
  //   M  map only (immersive view)  F  full screen, with the map only
  //   P  the panel's next height, or hidden   L  the legend   C  the trail, buttons and legend
  //   N  the names on the map, with the counts under them   D  the dots: as usual, the full ones
  //      alone, all faint, none (Shift+D: the other way)
  //      (no button shows these five; see "views by key alone")
  //   A  every province opened in the background   B  every city of the open provinces
  //   Z  undo the last opening (Shift+Z: and its move of the view)   Q  close all those openings
  //   Y  redo what Z undid (Shift+Y: and its move of the view)
  //      (also hidden; see "soft, view, background and outline clicks" and "undoing openings")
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
   * and R shows it, or the provinces of the area whose page is open.
   */
  function trailKey(key) {
    const items = trail.hidden ? [] : trail.querySelectorAll('li > button');
    if (!items.length) {
      if (key === '0') selectRegion(null, { fly: true });
      else if ((key === 'r' || key === 'R') && areaFrame()) fitBox(areaFrame(), 0.35, true);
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
      // The panel's close button: nothing chosen, and the view stays.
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
    else if (key === 'n' || key === 'N') toggleRootClass('is-nameless');
    else if (key === 'd' || key === 'D') cycleDots(e.shiftKey);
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
  // Both switches load the page again (core/js/i18n.js says so with the event atlas:switch just
  // before). The view goes along, in this tab's session storage, for the next load only: a view
  // framed on purpose is framed again for the new layout, one moved by hand keeps its centre and
  // zoom. So do the places opened without choosing, with their history for Z. Any other load (a
  // reload, back, a link) starts afresh.

  const CARRY_KEY = THEME.storeKey('view');

  document.addEventListener('atlas:switch', function () {
    const saved = {
      region: state.region,
      item: state.item,
      collection: state.collection,
      entryFrom: entryFromCollection(),
      shading: { metric: state.metric, metricBefore: state.metricBefore, boundaries: state.boundaries, boundariesOver: state.boundariesOver }, // the address leaves out what waits
      view: { cx: view.cx, cy: view.cy, w: view.w },
      frame: !movedByHand && lastFrame && lastFrame.region === state.region ? { box: lastFrame.box, pad: lastFrame.pad } : null,
      // The places opened without choosing go along too, with their history for Z.
      peeks: { soft: peeks.soft, background: Array.from(peeks.background), outlined: Array.from(peeks.outlined), history: peeks.history, future: peeks.future },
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
  //   T  the time axis on and off, with a key only, as the axis itself is hidden (core/js/timeline.js).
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
      faintLoading = loadScript('built/dots.js?v=' + DATA.dotsVersion).then(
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
  state.boundaries = Boolean(AREAS) && params.get('boundary') === AREAS.sort;
  const startMetric = params.get('metric') || '';
  if ((AREAS && startMetric === AREAS.sort) || FIGURES.columns.some((c) => c.key === startMetric)) state.metric = startMetric;

  measure();
  fitBox(home, CONFIG.margin, false);
  syncShading();
  refreshCounts();
  refreshPoints();
  // A collection's page has no place or entry chosen.
  state.collection = pageFrom(params);
  if (ofAreas(state.collection) && state.metric === AREAS.sort) state.metric = ''; // it is these pages' own
  else if (ofAreas(state.collection) && (state.metric || startMetric === 'none')) state.metricBefore = '';
  state.boundariesOver = !(params.get('boundary') === 'none' && landColoured());
  if (SORTS[state.collection]) readFilter(params);
  state.item = state.collection ? null : params.get('item') || null;
  // A switch of layout or language reloads the page; it saves the view first (below), and the
  // page takes it back, once, if it opens on the same place and entry.
  const carried = takeCarriedView();
  if (carried && carried.shading) Object.assign(state, carried.shading);
  if (state.item) {
    const opener = (carried && carried.entryFrom) || (history.state && history.state.entryFrom);
    entryFrom = opener && opener.item === state.item ? opener : null;
  }
  selectRegion(state.collection ? null : params.get('region'), { jump: !carried, keepItem: true, keepCollection: true });
  if (state.item) showItem(state.item);
  if (carried) {
    if (carried.peeks) {
      peeks.soft = carried.peeks.soft || null;
      peeks.background = new Set(carried.peeks.background || []);
      peeks.outlined = new Set(carried.peeks.outlined || []);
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
  window.atlas = {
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
