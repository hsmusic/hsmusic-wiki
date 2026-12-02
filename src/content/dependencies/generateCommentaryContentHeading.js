import {empty} from '#sugar';

export default {
  query: (thing) => ({
    entries:
      (thing.isTrack
        ? [...thing.commentary, ...thing.commentaryFromMainRelease]
        : thing.commentary),
  }),

  relations: (relation, _query, thing) => ({
    contentHeading:
      relation('generateContentHeading', thing),
  }),

  data: (query, _thing) => ({
    hasWikiEditorCommentary:
      query.entries.some(entry => entry.isWikiEditorCommentary),

    onlyWikiEditorCommentary:
      !empty(query.entries) &&
      query.entries.every(entry => entry.isWikiEditorCommentary),

    hasAnyCommentary:
      !empty(query.entries),
  }),

  generate: (data, relations, {language}) =>
    relations.contentHeading.slots({
      // It's #artist-commentary for legacy reasons... Sorry...
      attributes: {id: 'artist-commentary'},

      title:
        (data.onlyWikiEditorCommentary
          ? language.$('misc.wikiCommentary')
       : data.hasWikiEditorCommentary
          ? language.$('misc.artistAndWikiWikiCommentary')
       : data.hasAnyCommentary
          ? language.$('misc.artistCommentary')
          : null),
    }),
};
