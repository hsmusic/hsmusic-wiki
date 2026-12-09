export default {
  relations: (relation) => ({
    sidebarBox:
      relation('generatePageSidebarBox'),
  }),

  generate: (relations, {html, language}) =>
    language.encapsulate('misc.search', capsule =>
      relations.sidebarBox.slots({
        attributes: {class: 'wiki-search-sidebar-box'},
        hideForNarrowLayout: false,

        content: [
          html.tag('label', {class: 'wiki-search-label'},
            html.tag('input', {class: 'wiki-search-input'},
              {type: 'search'},

              {
                placeholder:
                  language.$(capsule, 'placeholder').toString(),
              })),

          html.tag('template', {class: 'wiki-search-preparing-string'},
            language.$(capsule, 'preparing')),

          html.tag('template', {class: 'wiki-search-loading-data-string'},
            language.$(capsule, 'loadingData')),

          html.tag('template', {class: 'wiki-search-searching-string'},
            language.$(capsule, 'searching')),

          html.tag('template', {class: 'wiki-search-failed-string'},
            language.$(capsule, 'failed')),

          html.tag('template', {class: 'wiki-search-no-results-string'},
            language.$(capsule, 'noResults')),

          html.tag('template', {class: 'wiki-search-many-results-string'},
            language.$(capsule, 'manyResults')),

          html.tag('template', {class: 'wiki-search-back-string'},
            language.$(capsule, 'back', {
              page: html.tag('slot', {name: 'page'}),
            })),

          html.tag('template', {class: 'wiki-search-current-result-string'},
            language.$(capsule, 'currentResult')),

          html.tag('template', {class: 'wiki-search-end-search-string'},
            language.$(capsule, 'endSearch')),

          html.tag('template', {class: 'wiki-search-from-division-string'},
            language.$(capsule, 'fromDivision', {
              division: html.tag('slot', {name: 'division'}),
            })),

          language.encapsulate(capsule, 'resultKind', capsule => [
            html.tag('template', {class: 'wiki-search-album-result-kind-string'},
              language.$(capsule, 'album')),

            html.tag('template', {class: 'wiki-search-artist-result-kind-string'},
              language.$(capsule, 'artist')),

            html.tag('template', {class: 'wiki-search-flash-result-kind-string'},
              language.$(capsule, 'flash')),

            html.tag('template', {class: 'wiki-search-group-result-kind-string'},
              language.$(capsule, 'group')),

            html.tag('template', {class: 'wiki-search-single-result-kind-string'},
              language.$(capsule, 'single')),

            html.tag('template', {class: 'wiki-search-tag-result-kind-string'},
              language.$(capsule, 'artTag')),

            html.tag('template', {class: 'wiki-search-vgm-album-result-kind-string'},
              language.$(capsule, 'vgmAlbum')),
          ]),

          language.encapsulate(capsule, 'resultDisambiguator', capsule => [
            html.tag('template', {class: 'wiki-search-group-result-disambiguator-string'},
              language.$(capsule, 'group', {
                category:
                  html.tag('slot', {name: 'disambiguator'}),
              })),

            html.tag('template', {class: 'wiki-search-flash-result-disambiguator-string'},
              language.$(capsule, 'flash', {
                act:
                  html.tag('slot', {name: 'disambiguator'}),
              })),

            html.tag('template', {class: 'wiki-search-track-result-album-disambiguator-string'},
              language.$(capsule, 'track.album', {
                album:
                  html.tag('slot', {name: 'disambiguator'}),
              })),

            html.tag('template', {class: 'wiki-search-track-result-artist-disambiguator-string'},
              language.$(capsule, 'track.artists', {
                artists:
                  html.tag('slot', {name: 'disambiguator'}),
              })),
          ]),

          language.encapsulate(capsule, 'resultFilter', capsule => [
            html.tag('template', {class: 'wiki-search-album-result-filter-string'},
              language.$(capsule, 'album')),

            html.tag('template', {class: 'wiki-search-artist-result-filter-string'},
              language.$(capsule, 'artist')),

            html.tag('template', {class: 'wiki-search-flash-result-filter-string'},
              language.$(capsule, 'flash')),

            html.tag('template', {class: 'wiki-search-group-result-filter-string'},
              language.$(capsule, 'group')),

            html.tag('template', {class: 'wiki-search-track-result-filter-string'},
              language.$(capsule, 'track')),

            html.tag('template', {class: 'wiki-search-tag-result-filter-string'},
              language.$(capsule, 'artTag')),
          ]),
        ],
      })),
};
