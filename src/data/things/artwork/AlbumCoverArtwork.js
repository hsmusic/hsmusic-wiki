import {inspect} from 'node:util';

import {V} from '#composite';
import find from '#find';
import Thing from '#thing';
import {combineWikiDataArrays} from '#wiki-data';

import {exposeConstant} from '#composite/control-flow';
import {singleReference, soupyFind} from '#composite/wiki-properties';

import {Artwork} from './Artwork.js';

export class AlbumCoverArtwork extends Artwork {
  static [Thing.getPropertyDescriptors] = () => ({
    // Update & expose

    mainArtwork: singleReference({
      find: soupyFind.input('albumCoverArtworkMainArtwork'),
    }),

    // Expose only

    isAlbumCoverArtwork: exposeConstant(V(true)),
  });

  static [Thing.findSpecs] = {
    albumCoverArtworkMainArtwork: {
      referenceTypes: ['album', 'track'],
      bindTo: 'wikiData',

      byob(fullRef, wikiData, opts) {
        if (!opts.from?.isAlbumCoverArtwork) {
          throw new Error(
            `Expected to find starting from an album cover artwork, got: ` +
            inspect(opts.from, {compact: true}));
        }

        const fromArtwork = opts.from;

        const mixed =
          find.mixed({
            prioritize: ['album'],
            album: find.album,
            track: find.track,
          });

        const data =
          combineWikiDataArrays([
            wikiData.albumData,
            wikiData.trackData,
          ]);

        const toThing =
          mixed(fullRef, data, {...opts, mode: 'quiet'});

        if (!toThing) {
          return null;
        }

        const toArtworkList =
          (toThing.isTrack
            ? toThing.trackArtworks
            : toThing.coverArtworks);

        const toArtwork =
          toArtworkList.find(artwork =>
            artwork.label === fromArtwork.label &&
            artwork.unqualifiedDirectory === fromArtwork.unqualifiedDirectory);

        // This may be null, if no artwork on the target thing matches the
        // directory and label of the artwork we're finding from.
        return toArtwork;
      },
    },
  };

  static [Thing.yamlDocumentSpec] = {
    fields: {
      'Reuse From': {property: 'mainArtwork'},
    },
  };
}
