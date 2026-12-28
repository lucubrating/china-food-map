/**
 * What the topic of this map sets for the scripts in core/js/, which know nothing of food. The parts of the topic
 * that are code are in the other files of this folder; each adds itself to window.AtlasTopic, and core/js/app.js
 * says under "the topic" what a part may add.
 */
(function () {
  'use strict';

  window.AtlasTopic = [];

  window.AtlasSettings = {
    // Where the code and data are published, linked from the "About this map" box.
    repository: 'https://github.com/lucubrating/china-food-map',

    // The categories with dots, in their order in every list, and in that of their dots, the many products under the rest.
    // Colours are the first three slots of the chart palette, which stay distinguishable from each other for
    // colour-blind readers, and a purple for the agricultural product geographical indications (Agri-GIs).
    categories: ['heritage', 'farm', 'products', 'agi'],
    dotOrder: ['products', 'agi', 'heritage', 'farm'],
    provincial: 'dishes', // signature dishes are a province's
    usual: 'products',

    // A geographical indication product may also be an Agri-GI, registered as one before it or after.
    pair: { first: 'products', second: 'agi', firstSince: 'gi_since', secondSince: 'agi_since' },

    // The two ways the map sorts entries: kinds of food, by what the food is, and ways of farming, by how it is
    // produced, in sectors for families. A farm system or a tradition of growing, catching or gathering goes by its
    // ways, as its kinds would be what it produces. Both are set in topic/scripts/kinds.py.
    sorts: {
      kind: { field: 'kinds', layer: 'products', layers: ['heritage', 'products', 'agi'], digits: 4 },
      farming: { field: 'farmingWays', layer: 'farm', layers: ['heritage', 'farm'], digits: 3, leads: true, file: 'farming' },
    },

    // The series of sources the home panel folds: an id's prefix or a scheme, and the text of the heading. CNIPA's
    // notices 277 to 401 are served by its product search, as the former AQSIQ's are; the later ones by its own
    // notice pages.
    sourceGroups: [
      { prefix: 'moa-farm-heritage-', key: 'sources.group.farm' },
      { prefix: 'cnipa-notice-', served: 'ggfw.cnipa.gov.cn', key: 'sources.group.cnipaSearch' },
      { prefix: 'cnipa-notice-', key: 'sources.group.cnipa' },
      { prefix: 'aqsiq-mark-', key: 'sources.group.marks' },
      { scheme: 'origin', key: 'sources.group.origin' },
      { prefix: 'aqsiq-', key: 'sources.group.aqsiq' },
      { prefix: 'moa-agi-', key: 'sources.group.agi' },
    ],

    // The overviews with a row in the home panel, under the counts of the categories.
    browse: ['cuisine', 'kind', 'farming'],

    // The sort of page with areas on the map: the regional cuisines (topic/js/cuisines.js).
    areas: {
      sort: 'cuisine', // starts their pages' ids, and stands for them in the address and in the shading menu
      field: 'cuisines', // what a province's file of records calls those of its places
      // The ethnic cuisines have four colours between them, so that they stand out no more than they need
      // to: no two that share a place or a border have the same, nor two on one page, but for 藏菜 and
      // 滇西南民族菜 on 滇菜's, which lie apart. The regional ones are all amber. The build checks that they
      // are those of CUISINE_ETHNIC in topic/scripts/kinds.py.
      colours: {
        tibetan: 1, korean: 1, macanese: 1, kazakh: 1, dianxinan: 1, xiangxi: 1,
        mongolian: 2, dianxibei: 2, qiannan: 2,
        uyghur: 3, yi: 3, li: 3,
        zhuang: 4, halal: 4,
      },
      otherNames: ['cuisine:shanghai'], // whose names on the map (本帮菜) are not those of a province
    },
  };
})();
