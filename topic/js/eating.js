/**
 * What people eat: the tables on the home panel and on a province's page (core/js/app.js, "the topic").
 *
 * The mainland's provinces have the household survey of the statistical yearbook (DATA.indicators), whose figures also shade
 * the map. Taiwan has its own food balance sheet, and Hong Kong and Macau FAO's (DATA.supply), which sets all four side by
 * side on the home panel; those figures are for the panel only.
 */
window.AtlasTopic.push(function (core) {
  'use strict';

  const { CHINESE, columnName, DATA, el, figureTable, provinceById, section, sourceList, t } = core;
  const { compared, taiwan } = DATA.supply;
  const YEARBOOK = 'nbs-yearbook-2025';

  const hint = (key, values) => el('p', { class: 'hint', text: t(key, values) });
  const worksOf = (table) => sourceList(table.refs.map((ref) => ref.w));
  const mainland = { label: t('supply.mainland'), values: compared.areas.mainland };

  /** What the panel has under the heading. */
  const eating = (...nodes) => {
    const sec = section(t('eat.title'), null);
    sec.append(...nodes);
    return [sec];
  };

  return {
    // The mainland, Hong Kong, Macau and Taiwan side by side, from one food balance sheet, in its own order.
    homeSections() {
      const areas = Object.keys(compared.areas).map((key) => (provinceById.has(key) ? { label: columnName(provinceById.get(key)), values: compared.areas[key] } : mainland));
      return eating(hint('supply.compare.hint', { year: compared.year }), figureTable(compared.columns, areas), hint('supply.compare.note'));
    },

    provinceSections(unit) {
      const { columns, rows, national, year } = DATA.indicators;
      if (rows[unit.id]) {
        const areas = [{ label: columnName(unit), values: rows[unit.id] }, { label: t('eat.national'), values: national }];
        return eating(hint('eat.hint', { year: year }), figureTable(columns, areas, { difference: true, shades: true }));
      }
      if (taiwan.areas[unit.id]) {
        const own = [{ label: t('supply.kg'), values: taiwan.areas[unit.id] }];
        return eating(hint('supply.taiwan.hint', { year: taiwan.year }), figureTable(taiwan.columns, own), hint('supply.taiwan.note', { year: taiwan.year }), worksOf(taiwan));
      }
      if (compared.areas[unit.id]) {
        // Beside the mainland's figure from the same sheet.
        const areas = [{ label: columnName(unit), values: compared.areas[unit.id] }, mainland];
        return eating(hint('supply.hint', { year: compared.year }), figureTable(compared.columns, areas, { difference: true }), hint('supply.note'), worksOf(compared));
      }
      return eating(hint('eat.missing', { place: CHINESE ? unit.name : unit.en }));
    },

    provinceWorks: (unit) => (DATA.indicators.rows[unit.id] ? [YEARBOOK] : []),
  };
});
