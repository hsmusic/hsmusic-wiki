import {empty, stitchArrays} from '#sugar';
import {sortMotifConnectionsChronologically} from '#sort';
import {chunkByDivisions} from '#wiki-data';

export default {
  sprawl: ({wikiInfo}) => ({
    divideMusicBy:
      wikiInfo.divideMusicBy,
  }),

  query(sprawl, motifConnections) {
    const wikiDivisions = sprawl.divideMusicBy;

    const wikiDivisionResults =
      chunkByDivisions(motifConnections, wikiDivisions, {
        getDivisions: connection =>
          connection.track.divisions,
      });

    const undividedConnections =
      (wikiDivisionResults.at(-1) &&
       wikiDivisionResults.at(-1).division === null
        ? wikiDivisionResults.pop().things
        : []);

    const divisions =
      wikiDivisionResults.map(({division}) => division);

    const dividedConnections =
      wikiDivisionResults.map(({things}) => things);

    return {divisions, dividedConnections, undividedConnections};
  },

  relations: (relation, query, sprawl, connections, context) => ({
    items:
      sortMotifConnectionsChronologically(connections)
        .map(connection =>
          relation('generateMotifConnectionListItem', connection, context)),

    contentHeading:
      relation('generateContentHeading'),

    divisionLinks:
      query.divisions
        .map(division => relation('linkAnythingMan', division)),

    dividedConnectionLists:
      query.dividedConnections
        .map(connections =>
          relation('generateMotifConnectionList', connections, context)),

    undividedConnectionList:
      (empty(query.undividedConnections)
        ? null
        : relation('generateMotifConnectionList', query.undividedConnections, context)),
  }),

  generate: (relations, slots, {html, language}) =>
    relations.flatList ??

    html.tag('dl', {class: 'division-list'},
      {[html.onlyIfContent]: true},

      language.encapsulate('trackList', listCapsule => [
        stitchArrays({
          divisionLink: relations.divisionLinks,
          connectionList: relations.dividedConnectionLists,
        }).map(({
            divisionLink,
            connectionList,
          }) => [
            html.tag('dt',
              language.$(listCapsule, 'fromDivision', {
                division: divisionLink,
              })),

            html.tag('dd', connectionList),
          ]),

        html.tags([
          html.tag('dt', {[html.onlyIfSiblings]: true},
            language.$(listCapsule, 'notFromDivision')),

          html.tag('dd', {[html.onlyIfContent]: true},
            relations.undividedConnectionList),
        ]),
      ]))
};
