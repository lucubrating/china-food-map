/**
 * The regional cuisines, a part of the topic: their pages, what the pages of places, entries and kinds of food
 * say of them, and what core/js/app.js asks for to draw their areas on the map. The colours of their areas are in
 * topic/js/settings.js, and their contents in built/cuisines.js, loaded when one of their pages needs them.
 */
window.AtlasTopic.push(function (core) {
  'use strict';

  const {
    addresslessLink, areaOver, areaShow, areasTinted, bilingual, chainOf, CHINESE, collectionLink, collectionName,
    COLLECTIONS, DATA, el, foldSection, inCollectionAt, joinNames, joinNodes, LAYER, layerAt, linkedText,
    loadScript, memberButton, metaLine, NAMES_TAG, openCollection, openMember, panel, placeName, placesInSources,
    provinceIdOf, regionName, section, selectRegion, SETTINGS, showsArea, showsAreas, showsOnMap, showWithin,
    SORTS, sourceList, state, store, svgEl, t, TEXT, textShows, whereRow,
  } = core;

  // The regional cuisines: an overview of them all (`cuisine` in COLLECTIONS), a page for each
  // (cuisine:sichuan, with `cuisine` its id and `branches` their pages), a page for each branch
  // (cuisine:shanghe, `of` the cuisine's page). A kind of food the cuisines name says so on its page
  // (`cuisines` on the kind's). An entry has its cuisines, or branches, in `cuisines`. One of the eight,
  // 徽菜, is also a branch of a cuisine outside them (`around`, the page of 安徽菜): its page is its
  // own, and the overview of them all leaves the other out.
  const CUISINE_PAGES = new Map(Object.keys(COLLECTIONS).filter((id) => COLLECTIONS[id].cuisine).map((id) => [COLLECTIONS[id].cuisine, id]));

  const colourOf = (word) => SETTINGS.areas.colours[word] || 0; // which of the four an ethnic cuisine has; 0 for amber

  /**
   * The names of a cuisine or branch: in the English interface its Chinese one as the map has it, then the
   * English one (滇菜, Yunnan cuisine (Dian cuisine)); in a Chinese one its name alone. `asBranch` gives a
   * cuisine that is a branch too (徽菜) the name that says which place it is of.
   */
  function cuisineNames(page, asBranch) {
    const name = t('cuisine.' + page.cuisine + (asBranch && page.around ? '.branch' : ''));
    return CHINESE ? [name] : [shortZh(page), name];
  }

  /** The Chinese name of a cuisine or branch without what it has in brackets: 滇菜, not 滇菜（云南菜）. */
  const shortZh = (page) => page.zh.replace(/（.*）/, '');

  /** Names from cuisineNames as they go into a line, the Chinese one tagged as such where both are there. */
  function namesInLine(names) {
    return names.length > 1 ? [el('span', { class: 'cuisine-zh', lang: NAMES_TAG, text: names[0] }), ' ' + names[1]] : names;
  }

  /**
   * The classes that put a bar in the colour a cuisine or branch has on the map beside its name, where the name
   * has a line of its own; inside a sentence it has none. An ethnic cuisine has its own colour, the others
   * amber, paler for a cuisine than for a branch (徽菜 is one).
   */
  function cuisineBar(id) {
    const page = COLLECTIONS[id];
    const amber = page.of || page.around ? '' : ' is-whole';
    return 'cuisine-bar' + [amber, ' is-colour-1', ' is-colour-2', ' is-colour-3', ' is-colour-4'][colourOf(page.cuisine)];
  }

  let cuisinesLoad = null;
  let cuisineFile = null; // what it gave, once it is in

  /** What the cuisines' pages hold: { facts: { page id: ... }, members: the entries of every cuisine }. */
  function loadCuisines() {
    if (!cuisinesLoad) {
      cuisinesLoad = loadScript('built/cuisines.js?v=' + DATA.cuisinesVersion).then(function () {
        const file = window.ATLAS_CUISINES;
        if (!file) throw new Error('nothing in built/cuisines.js');
        TEXT.localise(file);
        cuisineFile = file;
        return file;
      });
      cuisinesLoad.catch(() => (cuisinesLoad = null)); // tried again next time
    }
    return cuisinesLoad;
  }

  /** The cuisine and its branches, by id, whose entries a cuisine's page holds; a branch's page, its own. */
  function cuisinesOn(id) {
    const page = COLLECTIONS[id];
    return [page.cuisine].concat((page.branches || []).map((branch) => COLLECTIONS[branch].cuisine));
  }

  /** The entries of a cuisine's or a branch's page, from the cuisines' file. */
  function cuisineMembers(file, id) {
    const own = cuisinesOn(id);
    return file.members.filter((row) => row.cuisines.some((one) => own.indexOf(one) !== -1));
  }

  /** The entries a cuisine's or a branch's ingredients lead to, in the order of the ingredients. */
  function cuisineFoods(file, id) {
    return (file.facts[id].foods || []).map((food) => file.foods.find((row) => row.id === food));
  }

  // ---------- their pages ----------

  /** The line under a cuisine page's title: what the page is of, a branch's with a link to its cuisine. */
  function cuisineLine(page) {
    if (page.of) return linkedText('collection.cuisine.branch', { name: cuisineLink(page.of) });
    const line = t(page.cuisine ? 'collection.cuisine' : 'collection.overview');
    return page.around ? [line + ' · ', ...linkedText('collection.cuisine.branch', { name: cuisineLink(page.around) })] : [line];
  }

  /**
   * The pages of the cuisines, drawn under the title renderCollection has put up once their file is
   * in: the overview of them all, a cuisine's and a branch's.
   */
  function renderCuisinePage(id, collection) {
    const more = el('div', null, el('p', { class: 'hint', text: t('common.loading') }));
    panel.append(more);
    loadCuisines().then(
      function (file) {
        if (state.collection !== id || !more.isConnected) return;
        more.textContent = '';
        if (collection.cuisine) renderCuisine(more, file, id, collection);
        else renderCuisines(more, file, collection);
      },
      function (error) {
        console.warn(error.message);
        if (more.isConnected) more.textContent = '';
      }
    );
  }

  /** The entries of a cuisine's or a branch's page, at the chosen year with the time axis on. */
  function cuisineEntries(file, id) {
    return cuisineMembers(file, id).filter((member) => inCollectionAt(COLLECTIONS[id], member));
  }

  /** A row for a cuisine or a branch: its name as a link, and the lines under it, each a list of nodes. */
  function cuisineRow(id, ...lines) {
    return el('li', null, el('div', { class: cuisineBar(id) }, collectionLink(id), ...lines.map((line) => el('span', { class: 'meta' }, ...line))));
  }

  /**
   * Cuisines and branches in a list, a line for each with a bar in its colour, the branches indented under
   * their cuisine beside its bar. A row is [the page's id, whether it is a branch of the cuisine before it,
   * the nodes after its name, if any]. A branch out of its cuisine's provinces (彝菜 in 四川) is a line of its own.
   */
  function cuisineList(rows) {
    const list = el('ul', { class: 'cuisine-list' });
    let branches = null; // the list of the last cuisine's branches
    for (const [id, under, more] of rows) {
      const item = el('li', { class: cuisineBar(id) }, el('span', { class: 'cuisine-text' }, cuisineLink(id, under), ...(more || [])));
      if (!under) {
        list.append(item);
        branches = null;
        continue;
      }
      if (!branches) list.lastElementChild.append(branches = el('ul'));
      branches.append(item);
    }
    return list;
  }

  /** A place of a cuisine as a link that opens it: a county after its city, as on an entry's page, but not beside that city's own name (`within`). */
  function areaLink(one, within) {
    const city = one.city && one.city.id !== within ? TEXT.writtenAs(one.city.id, 'name', one.city.name) : '';
    return addresslessLink({ text: city + placeName(one.id, one.name, one.en, one.tag) }, () => selectRegion(one.id, { fly: true }));
  }

  /**
   * How much of a place a cuisine has, in the page's language, as `linkedText` gives it: all but some parts named
   * (婺源县 of 赣菜), all but a number of its counties, or only that number of them; nothing for all of it.
   */
  function areaShare(one, nodeOf) {
    if (one.except) return linkedText('cuisine.except', [joinNodes(one.except.map(nodeOf))]);
    if (one.less) return [t('cuisine.less', { n: one.less })];
    return one.n ? [t('cuisine.counties', { n: one.n })] : [];
  }

  /** The places of a cuisine, as links. */
  function areaLinks(facts) {
    return el('span', { class: 'places', lang: NAMES_TAG }, ...facts.area.map((one) => el('span', null, areaLink(one), ...areaShare(one, (part) => areaLink(part, one.id)))));
  }

  /** The places of a cuisine as plain text, for a list of cuisines. */
  function areaText(facts) {
    const name = (one) => TEXT.writtenAs(one.id, 'name', one.name);
    return facts.area.map((one) => name(one) + areaShare(one, (part) => document.createTextNode(name(part))).map((part) => part.textContent || part).join('')).join('、');
  }

  /** The cuisines and branches that share some of a cuisine's places, a line for each, with where or in how many counties. */
  function sharedList(facts) {
    const list = cuisineList(
      facts.shared.map(function ([id, n, province]) {
        // All of a province goes by its name (澳门), left out where that is all the area there is.
        if (province) return [id, false, facts.area.length > 1 ? [el('span', { class: 'counties' }, ...linkedText('cuisine.sharedIn', [areaLink(province)]))] : []];
        return [id, false, [el('span', { class: 'counties', text: t('cuisine.counties', { n: n }) })]];
      })
    );
    list.querySelectorAll('.cuisine-text').forEach((text, i) => showsArea(text, facts.shared[i][0], true)); // in the rows' order
    return list;
  }

  /** On what a cuisine's area rests where it follows the census, and the places set apart from that. */
  function censusLine(census) {
    const line = el('p', { class: 'hint' }, t('cuisine.census', { n: census.peoples }));
    if (census.byHand) line.append(CHINESE ? '' : ' ', ...linkedText('cuisine.census.byHand', [joinNodes(census.byHand.map((one) => areaLink(one)))], { n: census.byHand.length }));
    return line;
  }

  /**
   * The lines on the branches and cuisines next door that a page's cuisine influences, on what influences the page's, and
   * on those it is close to. A cuisine's page names the branch of it that each is about, as plain text: its links
   * are to the neighbours, and its own branches are linked further down.
   */
  function neighbourLines(facts) {
    const line = (key, nodes, values) => el('p', { class: 'hint' }, ...linkedText(key, nodes, values));
    const link = (one) => branchLink(one.page);
    const own = (id) => el('span', { lang: TEXT.tag }, ...namesInLine(cuisineNames(COLLECTIONS[id], true)));
    const cityName = (city) => placeName(city.id, city.name, city.en);
    const inCity = (key) => (one) => (one.city ? el('span', null, ...linkedText(key, [link(one), cityName(one.city)])) : link(one));
    const out = [];
    // The strong influences first, then the plain ones, which are not said to be strong.
    for (const plain of [false, true]) {
      const influences = (facts.influences || []).filter((one) => !!one.plain === plain);
      for (const by of new Set(influences.map((one) => one.by))) {
        const some = influences.filter((one) => one.by === by);
        const nodes = [joinNodes(some.map(inCity('cuisine.influences.in')))];
        const key = plain ? 'cuisine.influences.plain' : 'cuisine.influences';
        out.push(by ? line(key + '.by', nodes.concat(own(by)), { n: some.length }) : line(key, nodes, { n: some.length }));
      }
    }
    if (facts.influenced) {
      const city = facts.influenced[0].city;
      // All of them in one city: it is named once.
      const oneCity = city && facts.influenced.length > 1 && facts.influenced.every((one) => one.city && one.city.id === city.id);
      const nodes = oneCity ? [joinNodes(facts.influenced.map(link)), cityName(city)] : [joinNodes(facts.influenced.map(inCity('cuisine.influenced.in')))];
      const mild = facts.influenced.some((one) => one.mild);
      if (oneCity) out.push(line('cuisine.influenced.city', nodes));
      else if (facts.influenced.every((one) => one.by)) {
        // Each through a branch of its own: the cuisines first, then their branches, in the same order.
        const branches = joinNodes(facts.influenced.map((one) => branchLink(one.by)));
        out.push(line(mild ? 'cuisine.influenced.mild.by' : 'cuisine.influenced.by', nodes.concat(branches), { n: facts.influenced.length }));
      } else out.push(line(mild ? 'cuisine.influenced.mild' : 'cuisine.influenced', nodes));
    }
    for (const one of facts.alike || []) out.push(one.of ? line('cuisine.alike.' + one.how + '.of', [link(one), own(one.of)]) : line('cuisine.alike.' + one.how, [link(one)]));
    return out;
  }

  /** What a branch's "also" line links: an entry, or a place with its English name after. */
  function alsoLink(one) {
    if (one.title) {
      const link = memberButton(one);
      link.lang = NAMES_TAG;
      return link;
    }
    return el('button', { type: 'button', class: 'rec', lang: NAMES_TAG, text: placeName(one.id, one.name, one.en, one.tag), onclick: () => selectRegion(one.id, { fly: true }) });
  }

  /** A food's name inside a line: in the English interface its Chinese one, then the English one, weaker, whose first word stays with it. */
  function foodNames(zh, en) {
    const name = el('span', { class: 'zh-name', lang: NAMES_TAG, text: zh });
    return CHINESE ? [name] : [name, '\u00a0', el('span', { class: 'second-name', text: en })];
  }

  /**
   * An ingredient as a link: to its entry, or to the page of the kind of food it is, by the kind's
   * name or a narrower one of its own (Yellow River carp, on the page of common carp), with the kind's
   * on hover. In the English interface a link to a kind is in English and one to an entry in Chinese,
   * as the pages they open are titled; an entry and a narrower food have their other name after the link.
   */
  function ingredientLink(one) {
    if (one.item) {
      const [name, ...english] = foodNames(one.title, one.en);
      const link = addresslessLink({ title: t('record.show') }, () => openMember({ id: one.item, region: one.region }));
      link.append(name);
      return el('span', null, link, ...english);
    }
    const id = SORTS.kind.pages.get(one.kind);
    if (!one.zh) return collectionLink(id);
    const link = addresslessLink({ lang: TEXT.tag, title: collectionName(COLLECTIONS[id]), text: bilingual(one) }, () => openCollection(id));
    return CHINESE ? link : el('span', null, link, '\u00a0', el('span', { class: 'zh-name second-name', lang: NAMES_TAG, text: one.zh }));
  }

  /** The section of a page's sources, with where in each (`places`) when two or more say so. */
  function cuisineSources(refs, places) {
    const src = section(t('sources.title'), null);
    src.append(sourceList(Array.from(new Set(refs.map((ref) => ref.w))), false, places));
    return src;
  }

  /** A section of dishes or other entries, each with the line `metaOf` gives. */
  function cuisineSection(title, members, metaOf) {
    const sec = section(title, members.length);
    const list = el('ul', { class: 'records', lang: NAMES_TAG });
    for (const member of members) {
      list.append(el('li', null, memberButton(member), metaLine(metaOf(member))));
    }
    sec.append(list);
    return sec;
  }

  /**
   * The cuisines beyond the eight on the overview of them all, less one that another of them holds
   * (辽菜, a branch of 东北菜), which that one's row and area already take in.
   */
  function otherCuisines(overview) {
    return overview.others.filter((id) => overview.others.indexOf(COLLECTIONS[id].around) === -1);
  }

  /** A link to a branch's page that runs on with the text around it, as its long names need. */
  function branchLink(id) {
    return cuisineLink(id, true);
  }

  /** A cuisine named inside a line, as a link that breaks with the words around it. */
  function cuisineLink(id, asBranch) {
    const link = addresslessLink({ lang: TEXT.tag }, () => openCollection(id));
    link.append(...namesInLine(cuisineNames(COLLECTIONS[id], asBranch)));
    return link;
  }

  /**
   * A cuisine named in a note, as a link: in the English interface by both its names, as wherever else a cuisine
   * is linked, in the Chinese ones by its name without what it has in brackets, as the note's other words are.
   */
  function nameLink(id) {
    return CHINESE ? addresslessLink({ lang: TEXT.tag, text: t('cuisine.' + COLLECTIONS[id].cuisine).replace(/（.*/, '') }, () => openCollection(id)) : cuisineLink(id, true);
  }

  /** A square like a piece of a cuisine's area, for before its name inside a sentence: never on another line than the name's start. */
  function cuisineSquare() {
    return el('span', { class: 'has-square' }, el('span', { class: 'cuisine-square' }), '\u2060');
  }

  /** A branch's name; that of a cuisine that is one too (徽菜) says which place it is of. */
  function branchName(id) {
    return cuisineNames(COLLECTIONS[id], true).join(' ');
  }

  /**
   * The dishes of a cuisine, as pills like those of a place's panel: under a heading for each of
   * its branches, which links to the branch's page and names its cities, then those its sources
   * place in no one branch, with what there is to say of them, each group beside a bar in its
   * colour, the last in the cuisine's.
   * Without branches (a branch's own page, or 徽菜) they are one block.
   */
  function dishSection(file, id, branches, dishes) {
    const sec = foldSection('cuisine-dishes', t(branches.length ? 'cuisine.dishes.byBranch' : 'cuisine.dishes'), dishes.length);
    const pills = function (some) {
      const list = el('ul', { class: 'chips', lang: NAMES_TAG });
      for (const dish of some) list.append(el('li', null, memberButton(dish)));
      return list;
    };
    if (!branches.length) {
      sec.body.append(pills(dishes));
      return sec;
    }
    const group = (of, name, places, some, note) =>
      sec.body.append(
        el(
          'div',
          { class: cuisineBar(of) },
          el('h4', { class: 'branch' }, el('span', { class: 'cuisine-text' }, name, el('span', { class: 'branch-meta' }, places ? el('span', { lang: NAMES_TAG, text: places }) : null, el('span', { class: 'count', text: String(some.length) })))),
          note ? el('p', { class: 'hint', text: note }) : null,
          some.length ? pills(some) : null
        )
      );
    const placed = new Set();
    for (const branch of branches) {
      const own = dishes.filter((dish) => dish.cuisines.indexOf(COLLECTIONS[branch].cuisine) !== -1);
      for (const dish of own) placed.add(dish);
      // A branch with no dish yet keeps its heading: this is where its page is opened from.
      group(branch, branchLink(branch), areaText(file.facts[branch]), own);
      // The heading, not its dishes. The cities are in a box of their own, whose empty room does nothing.
      const show = areaShow(branch);
      const heading = showsOnMap(sec.body.lastElementChild.querySelector('.cuisine-text'), show);
      textShows(showsOnMap(heading.querySelector('.branch-meta'), null), show);
    }
    const rest = dishes.filter((dish) => !placed.has(dish));
    const said = 'cuisine.' + COLLECTIONS[id].cuisine + '.noBranch';
    if (rest.length) group(id, el('span', { text: t('cuisine.noBranch') }), '', rest, TEXT.has(said) ? t(said) : '');
    return sec;
  }

  /**
   * A cuisine's or a branch's page: its area and characteristics, its dishes, by branch
   * on a cuisine's, then its other entries, branch by branch, each line saying which it is of,
   * and the entries its ingredients lead to, which are not counted as the cuisine's.
   */
  function renderCuisine(more, file, id, collection) {
    const facts = file.facts[id];
    const branches = collection.branches || [];
    const ours = (text) => el('span', { lang: TEXT.tag, text: text });
    const list = el('dl', { class: 'facts' });
    const fact = (key, node) => list.append(el('dt', { text: t(key) }), el('dd', null, node));
    fact('cuisine.area', areaLinks(facts));
    // The flavours and techniques are the sources' own terms, in Chinese in every interface.
    for (const key of ['tastes', 'techniques']) if (facts[key]) fact('cuisine.' + key, el('span', { lang: NAMES_TAG, text: facts[key].join('、') }));
    if (facts.ingredients) fact('cuisine.ingredients', joinNodes(facts.ingredients.map(ingredientLink)));
    // Last of what is said of the cuisine itself: it is long on some, and explains the stripes on the map.
    if (facts.shared) fact('cuisine.shared', sharedList(facts));
    const places = placesInSources(facts.refs);
    if (!places) list.append(...whereRow(facts.refs));
    more.append(list);
    // A branch that some count as a cuisine of its own: who does, with links to what the map holds of it, if anything.
    if (facts.also) more.append(el('p', { class: 'hint' }, ...linkedText('cuisine.' + collection.cuisine + '.also', facts.also.map(alsoLink))));
    const note = 'cuisine.' + collection.cuisine + '.note';
    if (TEXT.has(note)) more.append(el('p', { class: 'hint' }, ...linkedText(note, (facts.noteLinks || []).map(nameLink))));
    // Where the terms rest on several sources: what they agree on, or one names and none disputes.
    if (facts.agree) more.append(el('p', { class: 'hint', text: t('cuisine.terms') }));
    if (facts.census) more.append(censusLine(facts.census));
    more.append(...neighbourLines(facts));

    const members = cuisineEntries(file, id);
    const dishes = members.filter((member) => member.layer === 'dishes');
    const others = members.filter((member) => member.layer !== 'dishes');
    const foods = cuisineFoods(file, id).filter((member) => inCollectionAt(collection, member));
    // What the map shows of it: the entries only where there are some, the dishes likewise (豫北菜 has none).
    const shows = !others.length && !foods.length ? 'cuisine.mapArea' : dishes.length ? 'cuisine.map' : 'cuisine.mapEntries';
    const over = COLLECTIONS[collection.of || collection.around];
    const says = [t(shows, { tint: areasTinted() ? 1 : 0 })];
    if (areasTinted()) {
      if (branches.length) says.push(t(facts.whole ? 'cuisine.mapWhole' : branches.length > 1 ? 'cuisine.mapBranches' : 'cuisine.mapBranch'));
      // A branch's page, or that of a cuisine another holds, also shows the rest of the cuisine: its other branches, if any.
      if (over) says.push(t(over.branches.length > 1 ? 'cuisine.mapSiblings' : 'cuisine.mapParent'));
      // Where two cuisines share a place: on a cuisine's page a click there opens the branch, elsewhere the other of the two.
      if (branches.some((one) => COLLECTIONS.cuisine.ethnic.indexOf(one) !== -1) || (branches.length && facts.shared)) says.push(t('cuisine.mapStripesInside'));
      else if (facts.shared) says.push(t('cuisine.mapStripes'));
      says.push(t('cuisine.mapOthers'));
    } else {
      // Over a shading, outlines alone, with nothing to tell the areas apart by but what a click opens.
      says.push(t(branches.length || (over && over.branches.length > 1) ? 'cuisine.mapClick' : 'cuisine.mapClickOthers'));
    }
    more.append(...says.map((text) => el('p', { class: 'hint', text: text })));

    // Which branch an entry is of, and its province where it is not the cuisine's own.
    const order = cuisinesOn(id);
    const placeOf = (member) => {
      const at = Math.min(...member.cuisines.map((one) => order.indexOf(one)).filter((i) => i !== -1));
      return at || order.length; // the cuisine itself after its branches
    };
    // An entry of no branch is the cuisine itself (川菜烹饪技艺, of the kind `cuisine`) or a food that
    // its sources put in none.
    const unbranched = (member) => ((member.kinds || []).indexOf('cuisine') !== -1 ? 'whole' : 'noBranch');
    const branchOf = (member) => (!branches.length ? null : ours(placeOf(member) === order.length ? t('cuisine.' + unbranched(member)) : branchName(branches[placeOf(member) - 1])));
    const home = provinceIdOf(facts.area[0].id);
    const regionOf = (member) => (member.region === home ? '' : TEXT.writtenAs(member.region, 'name', regionName(member.region)));
    const byBranch = (a, b) => placeOf(a) - placeOf(b); // a stable sort: as the file has them within a branch
    if (dishes.length) more.append(dishSection(file, id, branches, dishes));
    const about = function (member) {
      const year = member.earlier || member.since;
      return [ours(layerAt(member, LAYER[member.layer] || LAYER.products).one), regionOf(member) + (member.where || ''), year ? String(year) : ''];
    };
    if (others.length) more.append(cuisineSection(t('cuisine.entries'), others.sort(byBranch), (member) => [branchOf(member)].concat(about(member))));
    if (foods.length) more.append(cuisineSection(t('cuisine.foods'), foods, about));
    more.append(cuisineSources(facts.refs, places));
  }

  /**
   * The name of one of the eight great cuisines without 菜 (鲁, 淮扬) in brush characters, for the background
   * of its row: their outlines, Simplified in every language, as the font has no 魯, 粵, 揚 or 閩.
   * Two characters (淮扬) stand one at the top left and one at the bottom right, together as wide as one.
   * They are for the eye only; the row has the name and the link.
   */
  function brushMark(outlines) {
    const mark = el('span', { class: 'cuisine-brush' + (outlines.length > 1 ? ' is-two' : ''), 'aria-hidden': 'true' });
    for (const outline of outlines) {
      const drawing = svgEl('svg', { viewBox: '0 0 1000 1000' });
      drawing.append(svgEl('path', { d: outline }));
      mark.append(drawing);
    }
    return mark;
  }

  /**
   * The overview of the cuisines: each with its area and entries, and its branches under it. The
   * eight come first and are what the line above them counts; the others have a section after them,
   * and those of a people the last.
   */
  function renderCuisines(more, file, collection) {
    const all = new Set(collection.cuisines.flatMap((id) => cuisineEntries(file, id)));
    const dishes = Array.from(all).filter((member) => member.layer === 'dishes').length;
    const branches = collection.cuisines.reduce((n, id) => n + COLLECTIONS[id].branches.length, 0);
    const named = (id) => showsArea(cuisineLink(id), id);
    more.append(el('p', { class: 'hint', text: t(areasTinted() ? 'cuisines.map' : 'cuisines.outlines') }));
    const listOf = function (ids) {
      const list = el('ul', { class: 'records cuisines' });
      for (const id of ids) {
        const places = areaText(file.facts[id]);
        const lines = [[el('span', { lang: NAMES_TAG, text: places }), ' · ' + t('collection.overview.entries', { n: cuisineEntries(file, id).length })]];
        if ((COLLECTIONS[id].branches || []).length) lines.push([t(COLLECTIONS[id].branches.length > 1 ? 'cuisine.branches.of' : 'cuisine.branch.of'), joinNodes(COLLECTIONS[id].branches.map(named))]);
        // A branch (壮菜, of 桂菜), or a cuisine that is also one (徽菜, of 安徽菜): the cuisine it is
        // of, and that one's other branches, if it has any (蒙古族菜 is the only one of 内蒙古菜).
        const around = COLLECTIONS[id].of || COLLECTIONS[id].around;
        if (around) {
          const beside = COLLECTIONS[around].branches.filter((one) => one !== id);
          // The cuisine has its square; the branches beside it have none.
          const over = named(around);
          (over.querySelector('.cuisine-zh') || over).prepend(cuisineSquare());
          lines.push(linkedText(beside.length ? 'cuisines.around' : 'cuisines.within', { cuisine: over, others: joinNodes(beside.map(named)) }));
        }
        const row = cuisineRow(id, ...lines);
        // Its name and the line on its area light it; the line on its branches, or on what it is of, only the names there.
        const show = areaShow(id);
        for (const line of Array.from(row.firstElementChild.children).slice(0, 2)) textShows(line, show);
        if (collection.cuisines.indexOf(id) !== -1) {
          row.classList.add('has-brush');
          row.prepend(brushMark(file.brush[COLLECTIONS[id].cuisine]));
        }
        list.append(row);
      }
      return list;
    };
    // The eight, the four great cuisines among them first, each group under a heading of its own.
    const eight = section(t('cuisines.eight'), collection.cuisines.length);
    eight.append(el('p', { class: 'hint', text: t('cuisines.note', { branches: branches, n: all.size, dishes: dishes }) }));
    const four = collection.four || [];
    const added = collection.cuisines.filter((id) => four.indexOf(id) === -1);
    const group = (key, ids) => el('h4', null, el('span', { text: t(key) }), el('span', { class: 'count', text: String(ids.length) }));
    // Pointed at, a heading lights all of its cuisines: the four with 淮扬菜, the eight with 苏菜 in its place, as
    // most lists have them.
    const [huaiyang, whole] = ['huaiyang', 'jiangsu'].map((word) => CUISINE_PAGES.get(word));
    showsAreas(eight.firstElementChild, collection.cuisines.map((id) => (id === huaiyang ? whole : id)));
    const jiangsu = showsArea(nameLink(whole), whole);
    jiangsu.prepend(cuisineSquare());
    eight.append(showsAreas(group('cuisines.four', four), four), el('p', { class: 'hint' }, ...linkedText('cuisines.four.note', [jiangsu])), listOf(four));
    eight.append(group('cuisines.added', added), listOf(added));
    more.append(eight);
    // A cuisine that holds one of the eight (安徽菜, 苏菜) is named and linked in that one's row, so
    // it is not listed again; its area is still drawn. One held by another of the others (辽菜 in
    // 东北菜) is a branch in that one's row, so it is not listed either.
    const holders = new Set(collection.cuisines.map((id) => COLLECTIONS[id].around).filter(Boolean));
    // Those of a people rather than of a province have a section of their own, after the rest: whole
    // cuisines (藏菜), and branches (壮菜), which stay in the row of their cuisine too.
    const listed = otherCuisines(collection).filter((id) => !holders.has(id) && collection.ethnic.indexOf(id) === -1);
    for (const [title, note, ids] of [
      [t('cuisines.others'), t('cuisines.others.note'), listed],
      [t('cuisines.ethnic'), t('cuisines.ethnic.note'), collection.ethnic],
    ]) {
      if (!ids.length) continue;
      const part = section(title, ids.length);
      showsAreas(part.firstElementChild, ids);
      part.append(el('p', { class: 'hint', text: note }), listOf(ids));
      more.append(part);
    }
    more.append(cuisineSources(collection.cuisines.concat(collection.others, collection.ethnic).flatMap((id) => file.facts[id].refs)));
  }

  // ---------- on other pages ----------

  /** The cuisines that use a food, on the page of its kind or its entry: [[page id, the name it gives the food, where that is another]]. */
  function cuisineUsers(users) {
    const sec = section(t('collection.kind.users'), users.length);
    const list = el('ul', { class: 'records' });
    for (const [user, name] of users) {
      const meta = (COLLECTIONS[user].of ? cuisineLine(COLLECTIONS[user]) : []).concat(name ? [(COLLECTIONS[user].of ? ' · ' : ''), ...foodNames(name.zh, name.en)] : []);
      list.append(meta.length ? cuisineRow(user, meta) : cuisineRow(user));
    }
    sec.append(list);
    return sec;
  }

  /**
   * What the cuisines say of a kind of food, on its page: those that name it, with the narrower
   * name each gives it where it has one, put in `box`; and the sources of that, put in `after`.
   */
  function renderKindCuisines(box, after, id) {
    loadCuisines().then(
      function (file) {
        const facts = file.facts[id];
        if (state.collection !== id || !box.isConnected || !facts) return;
        box.append(cuisineUsers(facts.users));
        const places = placesInSources(facts.refs);
        const src = cuisineSources(facts.refs, places);
        if (!places) src.firstElementChild.after(el('dl', { class: 'facts' }, ...whereRow(facts.refs)));
        after.append(src);
      },
      function (error) {
        console.warn(error.message);
      }
    );
  }

  /** An entry's cuisines, as a list of links: a branch under the cuisine it is of. */
  function cuisinesOf(record) {
    const found = new Map(); // each cuisine, with its branches
    for (const one of record.cuisines) {
      const id = CUISINE_PAGES.get(one);
      if (!id) continue;
      const over = COLLECTIONS[id].of || id;
      if (!found.has(over)) found.set(over, []);
      if (over !== id) found.get(over).push(id);
    }
    return cuisineList(Array.from(found).flatMap(([over, branches]) => [[over, false]].concat(branches.map((id) => [id, true]))));
  }

  /**
   * What a file says of the cuisines of a place, or of the lowest one around it that it names: [[page id,
   * whether it is a branch of the cuisine before it, in how many of its counties or 0, whether some of the
   * cuisine there is in none of the branches after it]], or null.
   */
  function cuisineRowsOf(given, unit) {
    const from = chainOf(unit.id).reverse().find((one) => given[one.id]);
    if (!from) return null;
    return given[from.id].map(function (one) {
      const [row, n] = Array.isArray(one) ? one : [one, 0];
      // A cuisine or branch, or a cuisine and its branch, always after it; "xinjiang/" is a cuisine partly in no branch.
      const [over, branch] = row.split('/');
      return ['cuisine:' + (branch || over), Boolean(branch), n, branch === ''];
    });
  }

  /**
   * The cuisines of a place, in a section that folds: a list of them with their branches there (cuisineList),
   * and where they differ within the place, in how many of its counties each is. A branch out of its cuisine's
   * provinces (彝菜 in 四川) has no cuisine over it. The heading has no count, as a cuisine and its branches are
   * lines of their own. The province's file has them, in their order, only for the places that differ from the
   * one they lie in. Null for a place without any.
   */
  function placeCuisines(unit, province) {
    const found = cuisineRowsOf(store.get(province.id).cuisines, unit);
    if (!found) return null;
    const rows = found.map(([id, under, n]) => [id, under, n ? [' ', el('span', { class: 'n', text: t('place.counties', { n: n }) })] : null]);
    const sec = foldSection('cuisines', t('place.cuisines'), null);
    const list = cuisineList(rows);
    list.querySelectorAll('.cuisine-text').forEach((text, i) => showsOnMap(text, () => showWithin(rows[i][0], unit))); // in the rows' order
    sec.body.append(list);
    return sec;
  }

  // ---------- on the map ----------

  /** The name of a cuisine or branch on the map: the short Chinese one, as those of places are. */
  const mapName = (id) => shortZh(COLLECTIONS[id]);

  /** The box over an area that opens a page: the cuisine or branch, what it is and its entries, and in a place two share, which two. */
  function areaSummary(id, shared) {
    const page = COLLECTIONS[id];
    const of = page.of || (page.around === state.collection ? page.around : null); // as a branch on the page it is one of
    const kind = of ? t('collection.cuisine.branch', { name: collectionName(COLLECTIONS[of]) }) : t('collection.cuisine');
    const lines = [of ? branchName(id) : collectionName(page), kind, t('collection.overview.entries', { n: cuisineEntries(cuisineFile, id).length })];
    if (shared) lines.push(t('tip.shared', { a: collectionName(COLLECTIONS[shared[0]]), b: collectionName(COLLECTIONS[shared[1]]) }));
    lines.push(t('tip.openPage'));
    lines.bar = cuisineBar(id);
    return lines;
  }

  /**
   * The cuisines of a place for its hover box, while they colour the land or have their boundaries shown: [a line], or [] for none. `given`
   * is what a file says of the cuisines around it, `areas` what core/js/areas.js makes of the shapes.
   * A province that is not open has no line for its regional branches on the map, and names one only if all of the
   * cuisine there is that branch's (下河帮 in 重庆), or if the branch is known as a cuisine too (淮扬菜, 徽菜, 潮州菜, 客家菜, 孔府菜).
   */
  function cuisinesHere(unit, given, areas) {
    const rows = cuisineRowsOf(given, unit);
    if (!rows) return [];
    const found = []; // each cuisine, with its branches there and whether they are only a part of it there
    for (const [id, under, , more] of rows) {
      const page = COLLECTIONS[id];
      const name = CHINESE ? mapName(id) : cuisineNames(page, under).join(' ');
      if (!under) {
        found.push({ name: name, branches: [], partly: more });
        continue;
      }
      const over = found[found.length - 1];
      const wide = unit.depth === 1 && areas.isWide(id, unit.id);
      if (wide) over.wide = true;
      const known = page.around || cuisineFile.facts[id].also || colourOf(page.cuisine);
      if (unit.depth > 1 || wide || known) over.branches.push(name);
      else over.partly = true;
    }
    // "a, b and c" in English, 甲、乙、丙 in Chinese. Beside a cuisine that has its branches after it the mark is a semicolon:
    // 滇菜（含彝菜）；壮菜、藏菜.
    const listed = (names) => joinNames(names, ' and ');
    const said = found.map(function ({ name, branches, partly, wide }) {
      return branches.length ? t(partly && !wide ? 'tip.branchesPartly' : 'tip.branches', { name: name, branches: listed(branches) }) : name;
    });
    const names = !found.some((one) => one.branches.length) ? listed(said) : said.reduce(function (line, name, i) {
      const apart = found[i - 1].branches.length || found[i].branches.length;
      return line + (apart ? (CHINESE ? '；' : '; ') : (CHINESE ? '、' : ', ')) + name;
    });
    return [t(said.length > 1 ? 'tip.cuisines' : 'tip.cuisine', { names: names })];
  }

  /** What the legend says of the colours, while the cuisines colour the land: [its text, the colours, none for a place two share]. */
  function legendOf(land) {
    return [
      ['cuisines.eight', 'first'],
      ['cuisines.others', 'second'],
      ...(land.branches ? [['legend.branches', 'branch']] : []),
      ['cuisines.ethnic', 'colour-1', 'colour-2', 'colour-3', 'colour-4'],
      ...(land.shared ? [['legend.shared']] : []),
    ];
  }

  /** The branches and cuisines next door that a page marks on the map: those it influences or is close to, on a cuisine's page through a branch too. */
  function marksOf(id) {
    const facts = cuisineFile.facts[id];
    return (facts.influences || []).concat(facts.alike || []);
  }

  /** Whether a cuisine's page lists an entry: one of the cuisine's, or one its ingredients lead to. */
  function listsRecord(id, record) {
    const own = cuisinesOn(id);
    return (record.cuisines || []).some((one) => own.indexOf(one) !== -1) || Boolean(cuisineFile && cuisineFoods(cuisineFile, id).some((row) => (row.entry || row.id) === record.id));
  }

  /** The entries with rings on a cuisine's page. A dish has no place of its own on the map, so they are its other entries and its ingredients'. */
  function ringedOf(id) {
    return loadCuisines().then((file) => cuisineMembers(file, id).filter((row) => row.layer !== 'dishes').concat(cuisineFoods(file, id)));
  }

  // ---------- what this adds ----------

  return {
    areas: {
      first: COLLECTIONS.cuisine.cuisines, // the eight
      load: loadCuisines,
      marks: marksOf,
      mapName: mapName,
      summary: areaSummary,
      here: cuisinesHere,
      legend: legendOf,
    },
    pages: [
      {
        fits: (page) => Boolean(page.cuisine) || page.overview === 'cuisine',
        names: (page) => (page.cuisine ? cuisineNames(page) : [t('cuisines.title')]),
        inLink: (page) => namesInLine(cuisineNames(page)),
        mark: (id) => (COLLECTIONS[id].cuisine ? cuisineBar(id) : null),
        line: cuisineLine,
        above: (id) => (COLLECTIONS[id].cuisine ? areaOver(id) || 'cuisine' : null),
        lists: listsRecord,
        members: ringedOf,
        draw: renderCuisinePage,
      },
    ],
    searched: () => [
      {
        sort: 'cuisine',
        sub: (row) => (COLLECTIONS[row[0]].of ? t('collection.cuisine.branch', { name: collectionName(COLLECTIONS[COLLECTIONS[row[0]].of]) }) : t('collection.cuisine')),
        mark: (row) => cuisineBar(row[0]),
      },
    ],
    saysOf: (id, page) => (page.cuisines ? (before, after) => renderKindCuisines(before, after, id) : null),
    placeSections: (unit, province) => [placeCuisines(unit, province)].filter(Boolean),
    entryFacts: (record) => (record.cuisines ? [[t('item.cuisine'), cuisinesOf(record)]] : []),
    entrySections: (record) => (record.usedBy ? [cuisineUsers(record.usedBy.users)] : []),
    entryCites: (record) => (record.usedBy ? [record.usedBy] : []),
  };
});
