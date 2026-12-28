/**
 * What the entries' own pages, and their lines in lists, say by category: heritage, farm heritage systems, products
 * with a geographical indication (GI products, which may also be Agri-GIs), those that are Agri-GIs only, and
 * signature dishes; and the terms the home panel explains (core/js/app.js, "the topic").
 */
window.AtlasTopic.push(function (core) {
  'use strict';

  const { collectionLink, collectionName, COLLECTIONS, DATA, el, linkedText, memberNames, NAMES_TAG, section, sortKey, t, TEXT } = core;

  /**
   * The body a heritage entry is filed under, when it is an organisation. Most entries are filed
   * under a place, which the line gives already.
   */
  function filedUnder(record) {
    if (record.parts) return Array.from(new Set(record.parts.filter((part) => part.body).map((part) => part.place))).join('、');
    return record.body ? record.place : '';
  }

  /** The level of a heritage entry, named only where it is not the national register. */
  function levelName(record) {
    const key = 'heritage.level.' + record.level;
    return record.level && TEXT.has(key) ? t(key) : '';
  }

  /** Whether an entry cites a source of a kind. */
  const cites = (record, kind) => (record.refs || []).some((ref) => (DATA.works[ref.w] || {}).kind === kind);

  const named = (name) => el('span', { lang: NAMES_TAG, text: name });

  /** Each Agri-GI an entry is, as a shaded group of facts under its heading. */
  function agiGroup(agi, record) {
    const group = el('div', { class: 'facts-group', role: 'group', 'aria-label': t('item.agi') },
      el('div', { class: 'facts-group-title', 'aria-hidden': 'true', text: t('item.agi') }));
    const row = (label, value) => group.append(el('dt', { text: label }), typeof value === 'string' ? el('dd', { lang: NAMES_TAG, text: value }) : value);
    // Its own name, where the register writes it otherwise than the product's.
    if (agi.name) row(t('item.agi.name'), agi.name);
    // Its number, with the year it was registered and the year CNIPA recognised it, where it did.
    row(t('item.agi.no'), el('dd', null, named(agi.no), el('span', { class: 'english-kind', text: agi.converted ? t('item.agi.converted', { year: agi.year, notice: agi.notice || record.since }) : t('item.agi.registered', { year: agi.year }) })));
    // Its holder where that is not the applicant, and its area where the two offices protect it side by side.
    if (agi.holder && agi.holder !== record.applicant) row(t('item.agi.holder'), agi.holder);
    if (agi.area) row(t('item.agi.area'), agi.area);
    return group;
  }

  return {
    // A product's applicant is left out when it is the government of the place just named. Its year is the
    // earliest the sources give: the notice it replaces, an origin mark it was, or its own.
    lineParts(record, layer) {
      if (layer.key === 'products') return [record.gov ? '' : record.applicant, record.earlier || record.since];
      if (layer.key === 'agi') return [record.gov ? '' : record.holder, record.since];
      if (layer.key === 'heritage') return [filedUnder(record), levelName(record), record.since];
      return null;
    },

    boxParts: (record) => [filedUnder(record), levelName(record)].filter(Boolean),

    // A product leads with the first year it was protected, by its notice, a notice its notice
    // replaces or an Agri-GI it is; the year of its own notice follows where that is later. The Agri-GIs' rows go between
    // the two when the details arrive (entryDetails).
    entryYear(record, layer, year, page) {
      const { fact } = page;
      if (layer && layer.key === 'agi') {
        fact(t('item.agi.year'), year);
        fact(t('item.agi.no'), record.no);
        return true;
      }
      if (!layer || layer.key !== 'products') return null;
      fact(t('item.first'), String(record.earlier || year));
      // The name an earlier notice gave it, where a later notice renamed it, with that notice's year.
      for (const [name, then] of record.earlier_names || []) {
        fact(t('item.formerName'), el('span', null, ...linkedText('item.formerName.value', { name: named(name) }, { year: then })));
      }
      // The first year it was registered as an origin mark, under the scheme before, with the name it
      // had there where that is another one.
      if (record.mark) {
        const [then, name] = record.mark;
        fact(t('item.mark'), name ? el('span', null, ...linkedText('item.mark.named', { name: named(name) }, { year: then })) : String(then));
      }
      page.beforeAgi = page.facts.lastElementChild;
      if (record.earlier) fact(t('item.since.products'), year);
      return true;
    },

    entrySource(record, layer, { fact }, same) {
      // A product protected under an earlier scheme than geographical indication products.
      if (record.scheme) fact(t('item.scheme'), el('span', { text: t('item.scheme.' + record.scheme) }));
      if (layer && layer.key === 'heritage') fact(t('item.register'), levelName(record) || t('item.level.national'));
      if (!record.batch || !same('batch')) return;
      // The batch opens its page, as a register number does.
      const id = 'farm:' + record.batch;
      const text = t('item.batch.value', { n: record.batch });
      if (COLLECTIONS[id]) {
        const link = collectionLink(id);
        link.removeAttribute('lang');
        link.textContent = text;
        link.title = t('item.batch.link', { name: collectionName(COLLECTIONS[id]), n: COLLECTIONS[id].count });
        fact(t('item.batch'), link);
      } else fact(t('item.batch'), text);
    },

    partNotes: (part, same) => [same('batch') || !part.batch ? '' : t('item.batch.value', { n: part.batch })],

    entryFacts(record) {
      const facts = [];
      // What it produces, when that has been filled in; it is empty for every entry so far.
      if (sortKey(record) === 'farming' && (record.kinds || []).length) facts.push([t('item.produces'), el('span', { text: memberNames('kind', record.kinds) })]);
      if (record.applicant) facts.push([t(record.id.indexOf('tw-mark:') === 0 ? 'item.holder' : 'item.applicant'), record.applicant]);
      if (record.holder) facts.push([t('item.agi.holder'), record.holder]);
      return facts;
    },

    // An entry not read in an official source says so: a notice reposted by an association, for the
    // whole entry or only for the origin mark it was, or a private website, which gives the whole
    // entry (but for what the Agri-GI register gives) or only the place that such a notice leaves out.
    entryNotes(record, layer) {
      const notes = [];
      const repost = cites(record, 'repost');
      if (repost) notes.push(t(record.mark || record.dual ? 'item.repost.mark' : 'item.repost'));
      if (cites(record, 'aggregator')) notes.push(t(repost && !record.mark ? 'item.repost.place' : record.dual ? 'item.aggregator.agi' : 'item.aggregator'));
      if (layer && layer.key === 'agi') notes.push(t('item.agi.alone', { year: record.since }));
      return notes;
    },

    entryDetails(record, more, page) {
      const { facts, fact, beforeAgi } = page;
      if (more.agi && beforeAgi && beforeAgi.isConnected) {
        beforeAgi.after(...more.agi.map((agi) => agiGroup(agi, record)));
        const first = more.agi[0];
        facts.after(el('p', { class: 'hint', text: first.converted ? t('item.agi.note', { year: first.year, notice: first.notice || record.since }) : t(record.scheme === 'mark' ? 'item.agi.marked' : 'item.agi.both', { year: first.year }) }));
      }
      fact(t('item.listedBy'), [record, more].map((from) => from.listed_by).find(Boolean)); // the record's own is as written, in English
      if (more.marks) fact(t('item.marks'), el('ul', { class: 'plain' }, ...more.marks.map((mark) => el('li', { text: mark }))));
      fact(t('item.area'), more.area);
      fact(t('item.remark'), more.remark);
    },

    // The dishes on the association's list, then those only other sources name, each with its note.
    provincialGroups: (dishes) => [
      { records: dishes.filter((dish) => dish.listed), note: t('dishes.hint') },
      { records: dishes.filter((dish) => !dish.listed), note: t('dishes.hint.others') },
    ],

    // The terms readers mix up (GI products, Agri-GIs, GI trademarks, the two heritage lists), and
    // which office ran each system when.
    homeSections() {
      const terms = section(t('terms.title'), null);
      const list = el('dl', { class: 'terms' });
      for (const key of ['heritage', 'farm', 'gi', 'agi', 'mark']) {
        list.append(el('dt', { text: t('terms.' + key + '.term') }), el('dd', { class: 'hint', text: t('terms.' + key + '.text') }));
      }
      const offices = el('dl', { class: 'facts terms-years' });
      for (const year of ['1999', '2001', '2005', '2008', '2018', '2022', '2025']) {
        offices.append(el('dt', { text: year }), el('dd', { text: t('terms.offices.' + year) }));
      }
      terms.append(list, el('h4', { class: 'terms-sub', text: t('terms.offices.title') }), offices);
      return [terms];
    },
  };
});
