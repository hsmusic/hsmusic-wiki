export default {
  query: (artwork) => ({
    mainArtwork:
      (artwork.isReusedArtwork
        ? artwork.mainArtwork
        : artwork),
  }),

  relations: (relation, query, artwork) => ({
    referencedArtworksLink:
      relation('linkReferencedArtworks', artwork),

    referencingArtworksLink:
      relation('linkReferencingArtworks', query.mainArtwork),
  }),

  data: (query, artwork) => ({
    referenced:
      artwork.referencedArtworks.length,

    referencedBy:
      query.mainArtwork.referencedByArtworks.length,
  }),

  generate(data, relations, {html, language}) {
    const referencedText =
      language.$('connection.artwork.artwork.referenced.inline', {
        [language.onlyIfOptions]: ['artworks'],

        artworks:
          language.countArtworks(data.referenced, {blankIfZero: true}),
      });

    const referencingText =
      language.$('connection.artwork.artwork.references.inline', {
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
          !html.isBlank(referencedText) &&
            relations.referencedArtworksLink.slot('content', referencedText),

          !html.isBlank(referencingText) &&
            relations.referencingArtworksLink.slot('content', referencingText),
        ])
    );
  },
}
