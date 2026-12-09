export default {
  query: (artwork) => ({
    mainArtwork:
      (artwork.isReusedArtwork
        ? artwork.mainArtwork
        : artwork),
  }),

  relations: (relation, query, artwork) => ({
    referencesArtworksLink:
      relation('linkReferencedArtworks', artwork),

    referencedByArtworksLink:
      relation('linkReferencingArtworks', query.mainArtwork),
  }),

  data: (query, artwork) => ({
    references:
      artwork.referencedArtworks.length,

    referencedBy:
      query.mainArtwork.referencedByArtworks.length,
  }),

  generate(data, relations, {html, language}) {
    const referencesArtworksText =
      language.$('connection.artwork.artwork.references.inline', {
        [language.onlyIfOptions]: ['artworks'],

        artworks:
          language.countArtworks(data.references, {blankIfZero: true}),
      });

    const referencedByArtworksText =
      language.$('connection.artwork.artwork.referenced.inline', {
        [language.onlyIfOptions]: ['artworks'],

        artworks:
          language.countArtworks(data.referencedBy, {blankIfZero: true}),
      });

    return (
      html.tag('p', {class: 'image-details'},
        {[html.onlyIfContent]: true},
        {[html.joinChildren]: html.tag('br')},

        {class: 'reference-details'},

        [
          !html.isBlank(referencesArtworksText) &&
            relations.referencesArtworksLink.slot('content', referencesArtworksText),

          !html.isBlank(referencedByArtworksText) &&
            relations.referencedByArtworksLink.slot('content', referencedByArtworksText),
        ])
    );
  },
}
