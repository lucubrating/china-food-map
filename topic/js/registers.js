/**
 * The registers' own pages: what the page of each sort of collection says (core/js/app.js, "the topic").
 *
 *   an item     of the national register of heritage, with two or more entries on the map (collection=heritage:VIII-145)
 *   a batch     of the national list of farm heritage (collection=farm:2)
 *   an element  on UNESCO's Representative List, whose parts are items of the register
 *   the sites   on FAO's GIAHS list, all in one collection, each designated in its own year
 *   the names   in the China–EU agreement on geographical indications, in its annexes
 *
 * The last three are on international lists. topic/data/collections.json names their parts.
 */
window.AtlasTopic.push(function (core) {
  'use strict';

  const {
    bilingual, CHINESE, collectionLink, COLLECTIONS, englishFact, joinNodes, linkedText, listsAt, listTags, onMap,
    partnerLink, reaches, recognitionSection, sortOf, t, yearSpan,
  } = core;

  /** The one of a collection's named groups ({ key: { members } }) that holds an entry, as [key, group], or null. */
  const groupOf = (groups, id) => Object.entries(groups).find(([, group]) => group.members.indexOf(id) >= 0) || null;

  /** How many of those groups have any of the entries given, or, for null, how many there are. */
  function groupsOn(groups, members) {
    if (!members) return Object.keys(groups).length;
    const ids = new Set(members.map((member) => member.id));
    return Object.values(groups).filter((group) => group.members.some((one) => ids.has(one))).length;
  }

  /** What an item's entries are: their kind where they share it, or else the family of their kinds. */
  const familyText = (page) => (page.family ? t('kind.family.' + page.family) : '');

  const item = {
    fits: (page) => Boolean(page.number),
    asWritten: true,
    line: (page) => [t('collection.item'), page.alike ? sortOf(page) : familyText(page)].filter(Boolean).join(' · '),
    lists: (id, record) => record.id.indexOf(id + ':') === 0,
    // Its English name, as an entry's is shown, its number and category, the years it was listed and extended in,
    // and its entries on the map; then the international collections the whole item is part of, as its entries' pages name them.
    facts(page, at) {
      const [first, ...later] = page.years;
      const rows = [
        [t('collection.number'), page.number],
        [t('collection.category'), t('collection.category.' + page.category)],
        [t('collection.listed'), later.length ? t('collection.listed.extended', { year: first, years: joinNodes(later.map(String)).textContent }) : String(first)],
        [t('collection.onmap'), onMap(at)],
      ];
      const english = englishFact(page.english);
      if (english) rows.unshift(english);
      return { rows: rows, notes: [t('collection.hint.item'), recognitionSection(page)].filter(Boolean) };
    },
    // Its rows give an entry's own name in the brackets after the item's, where it has one, and its kind only where the
    // item's entries differ in kind.
    row: (member, page) => ({ name: member.part, alike: page.alike }),
    // A part not on the map: who declared it and when.
    absent: () => ({ hint: 'collection.absent.hint.item', meta: (part) => [part.by, part.since] }),
    // On the overview, its number and its kind; where its entries differ, their family, or else their kinds, most
    // entries first. One wholly in an element carries its tag.
    listing: (page) => ({ before: [page.number, familyText(page) || sortOf(page)], tags: listTags(page) }),
    searchLine: (page) => t('collection.item') + ' · ' + page.number,
  };

  const batch = {
    fits: (page) => Boolean(page.batch),
    line: () => t('collection.batch'),
    lists: (id, record) => record.batch === COLLECTIONS[id].batch,
    // When and by whom it was announced, and its entries on the map.
    facts: (page, at) => ({
      rows: [
        [t('item.batch'), t('item.batch.value', { n: page.batch })],
        [t('collection.announced'), String(page.year)],
        [t('collection.announcedBy'), bilingual(page.by)],
        [t('collection.onmap'), onMap(at)],
      ],
      notes: [],
    }),
    // On the overview, its year, and how many of its entries are on each international list, as it is partly on one.
    listing(page, members) {
      const onList = new Map();
      for (const member of members) {
        for (const x of listsAt(member)) onList.set(x.list, (onList.get(x.list) || 0) + 1);
      }
      return { before: [String(page.year)], after: Array.from(onList, ([list, n]) => t('collection.overview.tagged', { n: n, tag: bilingual(list.tag) })) };
    },
  };

  const names = {
    fits: (page) => Boolean(page.names),
    // When it was signed and came into force, and how many of its names are on the map.
    facts: (page, at) => ({
      rows: [
        [t('collection.signed'), String(page.signed)],
        [t('collection.inforce'), String(page.year)],
        [t('collection.parties'), t('collection.parties.eu')],
        [t('collection.onmap'), at.count ? t('collection.onmap.names', { names: at.namesOn, all: Object.keys(page.names).length + page.absent, n: at.count, provinces: at.provinces }) : t('count.none')],
      ],
      notes: [t('collection.hint.names')],
    }),
    figures: (page, members) => ({ namesOn: groupsOn(page.names, members) }),
    row(member, page) {
      const annex = annexOf(page, member.id);
      return { more: [annex && t('collection.inForce.' + annex)] };
    },
    // A name not on the map: its annex and why.
    absent: () => ({
      title: 'collection.absent.names',
      hint: 'collection.absent.hint.names',
      meta: (part) => [t('collection.annex.' + part.annex), t('collection.reason.' + part.reason)],
      ours: true,
    }),
    // The tag only for names in force: those of Annex III.
    tagged: (page, id) => annexOf(page, id) === 'III',
    // The annex, and so when it is protected, and the Chinese name the agreement gives it, where that is not the entry's own title.
    partOf(record, x) {
      const found = groupOf(x.collection.names, record.entry || record.id);
      if (!found) return [collectionLink(x.id)];
      const annex = annexIn(found);
      const named = found[1].zh;
      if (named !== record.title) return linkedText('recognition.annexNamed.' + annex, { name: collectionLink(x.id) }, { site: named });
      return linkedText('recognition.annex.' + annex, { name: collectionLink(x.id) });
    },
  };

  /** The annex of a name the agreement gives, whose key starts with it: III-12. */
  const annexIn = ([key]) => key.split('-')[0];

  /** The annex an entry is named in, or null. */
  function annexOf(page, id) {
    const found = groupOf(page.names, id);
    return found && annexIn(found);
  }

  /** The years up to the chosen one in which a page's sites were designated. */
  const siteYears = (page) => Object.values(page.sites).map((site) => site.year).filter(reaches);

  const sites = {
    fits: (page) => Boolean(page.sites),
    facts: (page, at) => ({
      rows: [
        [t('collection.designated'), yearSpan(page.year, at.to)],
        [t('collection.by'), bilingual(page.by)],
        [t('collection.onmap'), at.count ? t('collection.onmap.sites', { sites: at.sitesOn, n: at.count, provinces: at.provinces }) : t('count.none')],
      ],
      notes: [t('collection.hint.sites')],
    }),
    figures: (page, members) => ({ sitesOn: groupsOn(page.sites, members), to: members ? Math.max(page.year, ...siteYears(page)) : page.to }),
    year: siteYear,
    // The year its site was designated, worded so that it is not taken for the entry's own year.
    row: (member, page) => ({ more: [siteYear(page, member.id) && t('collection.designatedIn', { year: siteYear(page, member.id) })] }),
    // The year its site was designated, in Chinese the name it was designated under, and the
    // other entries where the site is more than this entry.
    partOf(record, x) {
      const id = record.entry || record.id;
      const found = groupOf(x.collection.sites, id);
      if (!found) return [collectionLink(x.id)];
      const site = found[1];
      if (site.members.length === 1) {
        // In Chinese, the name FAO designated it under, where that is not the entry's own title. In
        // English the facts above already give FAO's name, as the official English name.
        if (CHINESE && site.zh && site.zh !== record.title) return linkedText('recognition.siteNamed', { name: collectionLink(x.id) }, { year: site.year, site: site.zh });
        return linkedText('recognition.site', { name: collectionLink(x.id) }, { year: site.year });
      }
      // The other entries of the site, each a link to its page: by English name in English, as their
      // pages head their facts, by name in Chinese.
      const links = site.members.filter((one) => one !== id).map((one) => partnerLink(one, (x.collection.partners || {})[one] || { title: one, region: null }));
      return linkedText('recognition.sitePart', { name: collectionLink(x.id), others: joinNodes(links) }, { year: site.year, site: CHINESE ? site.zh || site.en : site.en });
    },
    homeLine(page, count) {
      const years = count === null ? null : siteYears(page);
      return t('recognition.home.sites', {
        years: yearSpan(page.year, !years ? page.to : years.length ? Math.max(...years) : page.year),
        sites: years ? years.length : Object.keys(page.sites).length,
        n: count === null ? page.count : count,
      });
    },
  };

  /** The year the site of an entry was designated, or null. */
  function siteYear(page, id) {
    const found = groupOf(page.sites, id);
    return found && found[1].year;
  }

  const element = {
    fits: (page) => Boolean(page.list) && !page.names && !page.sites,
    facts: (page, at) => ({
      rows: [
        [t('collection.year'), String(page.year)],
        [t('collection.decision'), page.decision],
        [t('collection.by'), bilingual(page.by)],
        [t('collection.onmap'), at.count ? t('collection.onmap.value', { items: at.items, n: at.count, provinces: at.provinces }) : t('count.none')],
      ],
      notes: [t('collection.hint')],
    }),
    // The items of its entries: an entry's id begins with its item's.
    figures: (page, members) => (members ? { items: new Set(members.map((member) => itemOf(member.id))).size } : {}),
    // A part not on the map: its item and who declared it.
    absent: () => ({ meta: (part) => [part.loc, part.body] }),
  };

  /** The id of the register's item that an entry is of, as its own begins: heritage:VIII-145. */
  const itemOf = (id) => id.split(':').slice(0, 2).join(':');

  // An entry FAO designated as part of a GIAHS site before China's own list took it in (six sites, from 2005,
  // before the national list began in 2013) shows from the site's year with the time axis on; the
  // national list's batches still hold it from its own year.
  const designatedIn = new Map(); // record id -> the year its site was designated
  for (const page of Object.values(COLLECTIONS)) {
    for (const site of Object.values(page.sites || {})) {
      for (const id of site.members) if (!(designatedIn.get(id) <= site.year)) designatedIn.set(id, site.year);
    }
  }

  return {
    pages: [item, batch, names, sites, element],
    designated: (record) => designatedIn.get(record.id),

    /** A register item's number opens the item's page, where the item has one (two or more entries on the map). */
    sourceLink(record, ref) {
      const id = itemOf(record.id);
      const page = COLLECTIONS[id];
      if (!page || page.number !== ref.loc) return null;
      const link = collectionLink(id);
      link.textContent = ref.loc; // as the places beside it
      link.title = t('item.loc.item', { name: page.zh, n: page.count });
      return link;
    },
  };
});
