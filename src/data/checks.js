// checks.js - general validation and error/warning reporting for data objects

import {inspect as nodeInspect} from 'node:util';
import {colors, ENABLE_COLOR} from '#cli';

import CacheableObject from '#cacheable-object';
import {MultipleMatchesFindError, nativeGetMatchableDirectories} from '#find';
import {replacerSpec, parseContentNodes} from '#replacer';
import {compareArrays, cut, cutStart, empty, getNestedProp, iterateMultiline}
  from '#sugar';
import Thing from '#thing';
import thingConstructors from '#things';
import {combineWikiDataArrays} from '#wiki-data';

import {
  annotateError,
  annotateErrorWithIndex,
  conditionallySuppressError,
  decorateErrorWithIndex,
  filterAggregate,
  openAggregate,
  withAggregate,
} from '#aggregate';

function inspect(value, opts = {}) {
  return nodeInspect(value, {colors: ENABLE_COLOR, ...opts});
}

// Warn about problems to do with directories.
//
// * Duplicate directories: these are the unique identifier for referencable
//   data objects across the wiki, so duplicates introduce ambiguity where it
//   can't fit.
//
// * Missing directories: in almost all cases directories can be computed,
//   but in particularly brutal internal cases, it might not be possible, and
//   a thing's directory is just null. This leaves it unable to be referenced.
//
export function reportDirectoryErrors(wikiData, {
  getAllFindSpecs,
}) {
  const duplicateSets = [];
  const missingDirectoryThings = new Set();

  for (const findSpec of Object.values(getAllFindSpecs())) {
    if (!findSpec.bindTo) continue;

    const directoryPlaces = Object.create(null);
    const duplicateDirectories = new Set();

    const thingData = wikiData[findSpec.bindTo];
    if (!thingData) continue;

    for (const thing of thingData) {
      if (findSpec.include && !findSpec.include(thing, thingConstructors)) {
        continue;
      }

      const directories =
        (findSpec.getMatchableDirectories
          ? findSpec.getMatchableDirectories(thing, nativeGetMatchableDirectories)
          : [thing.directory]);

      for (const directory of directories) {
        if (directory === '' || directory === null || directory === undefined) {
          missingDirectoryThings.add(thing);
          continue;
        }

        const effectiveDirectory = directory.toLowerCase();
        if (effectiveDirectory in directoryPlaces) {
          directoryPlaces[effectiveDirectory].push(thing);
          duplicateDirectories.add(effectiveDirectory);
        } else {
          directoryPlaces[effectiveDirectory] = [thing];
        }
      }
    }

    const sortedDuplicateDirectories =
      Array.from(duplicateDirectories)
        .sort((a, b) => {
          const aL = a.toLowerCase();
          const bL = b.toLowerCase();
          return aL < bL ? -1 : aL > bL ? 1 : 0;
        });

    for (const directory of sortedDuplicateDirectories) {
      const places = directoryPlaces[directory];
      duplicateSets.push({directory, places});
    }
  }

  // Multiple find functions may effectively have duplicates across the same
  // things. These only need to be reported once, because resolving one of them
  // will resolve the rest, so cut out duplicate sets before reporting.

  // This map isn't actually going to get reused later, it's just the state for
  // tracking what's been seen so far.
  const seenDuplicateSets = new Map();

  const deduplicateDuplicateSets = [];

  iterateSets:
  for (const set of duplicateSets) {
    if (seenDuplicateSets.has(set.directory)) {
      const placeLists = seenDuplicateSets.get(set.directory);
      for (const places of placeLists) {
        // We're iterating globally over all duplicate directories, which may
        // span multiple kinds of things, but that isn't going to cause an
        // issue because we're comparing the contents by identity, anyway.
        // Two artists named Foodog aren't going to match two tracks named
        // Foodog.
        if (compareArrays(places, set.places, {checkOrder: false})) {
          continue iterateSets;
        }
      }

      placeLists.push(set.places);
    } else {
      seenDuplicateSets.set(set.directory, [set.places]);
    }

    deduplicateDuplicateSets.push(set);
  }

  withAggregate({message: `Directory errors detected`}, ({push}) => {
    for (const {directory, places} of deduplicateDuplicateSets) {
      push(new Error(
        `Duplicate directory ${colors.green(`"${directory}"`)}:\n` +
        places.map(thing => ` - ` + inspect(thing)).join('\n')));
    }

    if (!empty(missingDirectoryThings)) {
      push(new Error(
        `Couldn't figure out an implicit directory for:\n` +
        Array.from(missingDirectoryThings)
          .map(thing => `- ` + inspect(thing))
          .join('\n')));
    }
  });
}

function bindFindArtistOrAlias(boundFind) {
  return artistRef => {
    const alias = boundFind.artistAlias(artistRef, {mode: 'quiet'});
    if (alias) {
      // No need to check if the original exists here. Aliases are automatically
      // created from a field on the original, so the original certainly exists.
      const original = alias.aliasedArtist;
      throw new Error(`Reference ${colors.red(artistRef)} is to an alias, should be ${colors.green(original.name)}`);
    }

    return boundFind.artist(artistRef);
  };
}

function getFieldPropertyMessage(yamlDocumentSpec, property) {
  const {fields} = yamlDocumentSpec;

  const field =
    Object.entries(fields ?? {})
      .find(([field, fieldSpec]) => fieldSpec.property === property)
      ?.[0];

  const fieldPropertyMessage =
    (field
      ? ` in field ${colors.green(field)}`
      : ` in property ${colors.green(property)}`);

  return fieldPropertyMessage;
}

function decoAnnotateFindErrors(findFn) {
  function annotateMultipleNameMatchesIncludingUnfortunatelyUnsecondary(error) {
    if (!(error instanceof MultipleMatchesFindError)) return;

    const {matches} = error;

    const notSoSecondary =
      matches
        .map(match => match.thing ?? match)
        .filter(match =>
          match.isTrack &&
          match.isMainRelease &&
          CacheableObject.getUpdateValue(match, 'mainRelease'));

    if (empty(notSoSecondary)) return;

    let {message} = error;
    message += (message.includes('\n') ? '\n\n' : '\n');
    message += colors.bright(colors.yellow('<!>')) + ' ';
    message += colors.yellow(`Some of these tracks are meant to be secondary releases,`) + '\n';
    message += ' '.repeat(4);
    message += colors.yellow(`but another error is keeping that from processing correctly!`) + '\n';
    message += ' '.repeat(4);
    message += colors.yellow(`Probably look for an error to do with "Main Release", first.`);
    Object.assign(error, {message});
  }

  return (...args) => {
    try {
      return findFn(...args);
    } catch (caughtError) {
      throw annotateError(caughtError, ...[
        annotateMultipleNameMatchesIncludingUnfortunatelyUnsecondary,
      ]);
    }
  };
}

function decoSuppressFindErrors(findFn, {property}) {
  void property;

  return conditionallySuppressError(_error => {
    // We're not suppressing any errors at the moment.
    // An old suppression is kept below for reference.

    /*
    if (property === 'sampledTracks') {
      // Suppress "didn't match anything" errors in particular, just for samples.
      // In hsmusic-data we have a lot of "stub" sample data which don't have
      // corresponding tracks yet, so it won't be useful to report such reference
      // errors until we take the time to address that. But other errors, like
      // malformed reference strings or miscapitalized existing tracks, should
      // still be reported, as samples of existing tracks *do* display on the
      // website!
      if (error.message.includes(`Didn't match anything`)) {
        return true;
      }
    }
    */

    return false;
  }, findFn);
}

function decoFindThing(findFn, thing) {
  return (ref, opts) => {
    if (opts) {
      return findFn(ref, {...opts, from: thing});
    } else {
      return findFn(ref, {from: thing});
    }
  };
}

// Warn about references across data which don't match anything.  This involves
// using the find() functions on all references, setting it to 'error' mode, and
// collecting everything in a structured logged (which gets logged if there are
// any errors). At the same time, we remove errored references from the thing's
// data array.
export function filterReferenceErrors(wikiData, {
  find,
  bindFind,
}) {
  const additionalFileShape = {
    artistContribs: '_contrib',
  };

  const referenceSpec = [
    ['albumData', {
      artistContribs: '_contrib',
      trackArtistContribs: '_contrib',
      trackContributorContribs: '_contrib',
      coverArtistContribs: '_contrib',
      trackCoverArtistContribs: '_contrib',
      wallpaperArtistContribs: '_contrib',
      bannerArtistContribs: '_contrib',
      groups: 'group',
      artTags: '_artTag',
      referencedArtworks: '_artwork',
      commentary: '_content',
      creditingSources: '_content',
    }],

    ['albumCarouselTileData', {
      album: 'album',
      randomizeFromAlbums: 'album',
    }],

    ['artTagData', {
      directDescendantArtTags: 'artTag',
    }],

    ['artworkData', {
      referencedArtworks: '_artwork',
      artistContribs: '_contrib',
      artTags: 'artTag',
      mainArtwork: '_mainArtwork',
    }],

    ['flashData', {
      commentary: '_content',
      creditingSources: '_content',
    }],

    ['groupCategoryData', {
      groups: 'group',
    }],

    ['groupData', {
      closelyLinkedArtists: '_closelyLinkedArtist',
    }],

    ['homepageLayout.sections.rows', {
      _include: row => row.type === 'album grid',
      sourceGroup: '_homepageSourceGroup',
      sourceAlbums: 'album',
    }],

    ['flashData', {
      contributorContribs: '_contrib',
      featuredTracks: 'track',
      previouslyFeaturedTracks: 'track',
    }],

    ['midiProjectFileData', additionalFileShape],
    ['miscellaneousAdditionalFileData', additionalFileShape],

    ['musicVideoData', {
      artistContribs: '_contrib',
      contributorContribs: '_contrib',
    }],

    ['seriesData', {
      things: '_albumOrTrackAlbumPreferred',
    }],

    ['sheetMusicFileData', additionalFileShape],

    ['trackData', {
      artistContribs: '_contrib',
      contributorContribs: '_contrib',
      coverArtistContribs: '_contrib',
      referencedTracks: '_trackReference',
      sampledTracks: '_trackReference',
      artTags: '_artTag',
      referencedArtworks: '_artwork',
      mainRelease: '_mainRelease',
      ownGroups: 'group',
      commentary: '_content',
      creditingSources: '_content',
      referencingSources: '_content',
      lyrics: '_content',
    }],

    ['wikiInfo', {
      divideTrackListsByGroups: 'group',
      divideMusicBy: '_wikiMusicDivisions',
    }],

    ['wikiUpdateData', {
      newsEntry: 'newsEntry',
    }],
  ];

  const boundFind = bindFind(wikiData, {mode: 'error'});
  const findArtistOrAlias = bindFindArtistOrAlias(boundFind);

  const aggregate = openAggregate({message: `Errors validating between-thing references in data`});
  for (const [thingDataProp, propSpec] of referenceSpec) {
    const thingData = getNestedProp(wikiData, thingDataProp);
    const things =
      (Array.isArray(thingData)
        ? thingData.flat(Infinity)
        : [thingData]);

    aggregate.nest({message: `Reference errors in ${colors.green('wikiData.' + thingDataProp)}`}, ({nest}) => {
      for (const thing of things) {
        if (propSpec._include && !propSpec._include(thing)) {
          continue;
        }

        nest({message: `Reference errors in ${inspect(thing)}`}, ({nest, push, filter}) => {
          for (const [property, findFnKey] of Object.entries(propSpec)) {
            if (property === '_include') {
              continue;
            }

            let value = CacheableObject.getUpdateValue(thing, property);
            let writeProperty = true;

            switch (findFnKey) {
              case '_content':
                // note: quoted artists ("Quoted Artists" field)`) currently
                // not handled here at all. limitation of current code! oops!

                if (value) {
                  value =
                    value.map(entry =>
                      CacheableObject.getUpdateValue(entry, 'artists') ??
                      []);
                }

                writeProperty = false;
                break;

              case '_contrib':
                // Don't write out contributions - these'll be filtered out
                // for content and data purposes automatically, and they're
                // handy to keep around when update values get checked for
                // art tags below. (Possibly no reference-related properties
                // need writing, humm...)
                writeProperty = false;
                break;
            }

            if (value === undefined) {
              push(new TypeError(`Property ${colors.red(property)} isn't valid for ${colors.green(thing.constructor.name)}`));
              continue;
            }

            if (value === null) {
              continue;
            }

            let findFn;

            switch (findFnKey) {
              case '_albumOrTrackAlbumPreferred': {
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

                findFn = ref => mixed(ref, data, {mode: 'error'});

                break;
              }

              case '_artwork': {
                const mixed =
                  find.mixed({
                    album: find.albumPrimaryArtwork,
                    track: find.trackPrimaryArtwork,
                  });

                const data =
                  wikiData.artworkData;

                findFn = ref => mixed(ref.reference, data, {mode: 'error'});

                break;
              }

              case '_artTag':
                findFn = boundFind.artTag;
                break;

              case '_content':
                findFn = findArtistOrAlias;
                break;

              case '_contrib':
              case '_closelyLinkedArtist':
                findFn = contribRef => findArtistOrAlias(contribRef.artist);
                break;

              case '_homepageSourceGroup':
                findFn = groupRef => {
                  if (groupRef === 'new-additions' || groupRef === 'new-releases') {
                    return true;
                  }

                  return boundFind.group(groupRef);
                };
                break;

              case '_mainArtwork':
                findFn = ref => {
                  // Mocking what's going on in various byob implementations
                  // at once because screw everything! Accesses the current thing
                  // to determine which implementation is really relevant,
                  // watch out.

                  const fromArtwork = thing;

                  let toThing;
                  if (fromArtwork.isAlbumCoverArtwork) {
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

                    toThing =
                      mixed(ref, data, {mode: 'error'});
                  } else if (fromArtwork.isTrackArtwork) {
                    const fromTrack = fromArtwork.thing;

                    toThing =
                      (ref === 'main release'
                        ? fromTrack.mainReleaseTrack
                        : boundFind.track(ref, {mode: 'error'}));
                  }

                  const toArtworkList =
                    (toThing.isTrack
                      ? toThing.trackArtworks
                      : toThing.coverArtworks);

                  const toArtwork =
                    toArtworkList.find(artwork =>
                      artwork.label === fromArtwork.label &&
                      artwork.unqualifiedDirectory === fromArtwork.unqualifiedDirectory);

                  if (toArtwork) {
                    return toArtwork;
                  } else {
                    throw new Error(
                      `No artwork matches label ${colors.green("${fromArtwork.label}")} ` +
                      `and directory ${colors.blue(fromArtwork.unqualifiedDirectory)} on ` +
                      inspect(toThing));
                  }
                };

                break;

              case '_mainRelease':
                findFn = ref => {
                  // Mocking what's going on in `withMainRelease`.

                  if (ref === 'same name single') {
                    // Accessing the current thing here.
                    try {
                      return boundFind.albumSinglesOnly(thing.name, {
                        fuzz: {
                          capitalization: true,
                          kebab: true,
                        },
                      });
                    } catch (caughtError) {
                      throw new Error(
                        `Didn't match a single with the same name`,
                        {cause: caughtError});
                    }
                  }

                  let track, trackError;
                  let album, albumError;

                  try {
                    track = boundFind.trackMainReleasesOnly(ref);
                  } catch (caughtError) {
                    trackError = new Error(
                      `Didn't match a track`, {cause: caughtError});
                  }

                  try {
                    album = boundFind.album(ref);
                  } catch (caughtError) {
                    albumError = new Error(
                      `Didn't match an album`, {cause: caughtError});
                  }

                  if (track && album) {
                    if (album.tracks.includes(track)) {
                      return track;
                    } else {
                      throw new Error(
                        `Unrelated album and track matched for reference "${ref}". Please resolve:\n` +
                        `- ${inspect(track)}\n` +
                        `- ${inspect(album)}\n` +
                        `Returning null for this reference.`);
                    }
                  }

                  if (track) {
                    return track;
                  }

                  if (album) {
                    // At this point verification depends on the thing itself,
                    // which is currently in lexical scope, but if this code
                    // gets refactored, there might be trouble here...

                    if (thing.mainReleaseTrack === null) {
                      if (album === thing.album) {
                        throw new Error(
                          `Matched album for reference "${ref}":\n` +
                          `- ` + inspect(album) + `\n` +
                          `...but this is the album that includes this secondary release, itself.\n` +
                          `Please resolve by pointing to aonther album here, or by removing this\n` +
                          `Main Release field, if this track is meant to be the main release.`);
                      } else {
                        throw new Error(
                          `Matched album for reference "${ref}":\n` +
                          `- ` + inspect(album) + `\n` +
                          `...but none of its tracks automatically match this secondary release.\n` +
                          `Please resolve by specifying the track here, instead of the album.`);
                      }
                    } else {
                      return album;
                    }
                  }

                  const aggregateCause =
                    new AggregateError([albumError, trackError]);

                  aggregateCause[Symbol.for('hsmusic.aggregate.translucent')] = true;

                  throw new Error(`Trouble matching "${ref}"`, {
                    cause: aggregateCause,
                  });
                }

                break;

              case '_trackArtwork':
                findFn = ref => boundFind.track(ref.reference);
                break;

              case '_trackReference':
                findFn = trackRef => {
                  let track = boundFind.trackReference(trackRef, {mode: 'quiet', from: thing});
                  if (track) {
                    return track;
                  }

                  // Will error normally, if this can't unambiguously resolve
                  // or doesn't match any track.
                  track = boundFind.track(trackRef);

                  const mainRef = CacheableObject.getUpdateValue(track, 'mainRelease');
                  if (mainRef) {
                    // It's possible for the main release to not actually exist, in this case.
                    // It should still be reported since the 'Main Release' field was present.
                    const main = boundFind.track(mainRef, {mode: 'quiet'});

                    // Prefer references by name, but only if it's unambiguous.
                    const mainByName =
                      (main
                        ? boundFind.track(main.name, {mode: 'quiet'})
                        : null);

                    const shouldBeMessage =
                      (mainByName
                        ? colors.green(main.name)
                     : main
                        ? colors.green('track:' + main.directory)
                        : colors.green(mainRef));

                    throw new Error(`Reference ${colors.red(trackRef)} is to a rerelease, should be ${shouldBeMessage}`);
                  }

                  return track;
                };
                break;

              case '_wikiMusicDivisions': {
                const mixed =
                  find.mixed({
                    'album': find.album,
                    'group': find.group,
                    'group-category': find.groupCategory,
                  });

                const data =
                  combineWikiDataArrays([
                    wikiData.albumData,
                    wikiData.groupData,
                    wikiData.groupCategoryData,
                  ]);

                findFn = ref => mixed(ref, data, {mode: 'error'});

                break;
              }

              default:
                if (findFnKey.startsWith('_')) {
                  throw new Error(`Unknown specially handled find function "${findFnKey}"`);
                }

                findFn = boundFind[findFnKey];

                if (!findFn) {
                  throw new Error(`Unknown find function "${findFnKey}"`);
                }

                break;
            }

            findFn = decoSuppressFindErrors(findFn, {property});
            findFn = decoAnnotateFindErrors(findFn);
            findFn = decoFindThing(findFn, thing);

            const fieldPropertyMessage =
              getFieldPropertyMessage(
                thing.constructor[Thing.yamlDocumentSpec],
                property);

            const findFnMessage =
              (findFnKey.startsWith('_')
                ? ``
                : ` (${colors.green('find.' + findFnKey)})`);

            const errorMessage =
              (Array.isArray(value)
                ? `Reference errors` + fieldPropertyMessage + findFnMessage
                : `Reference error` + fieldPropertyMessage + findFnMessage);

            let newPropertyValue = value;

            determineNewPropertyValue: {
              // TODO: The special-casing for artTag is obviously a bit janky.
              // It would be nice if this could be moved to processDocument ala
              // fieldCombinationErrors, but art tags are only an error if the
              // thing doesn't have an artwork - which can't be determined from
              // the track document on its own, thanks to inheriting contribs
              // from the album.
              if (findFnKey === '_artTag') {
                let hasCoverArtwork =
                  !empty(CacheableObject.getUpdateValue(thing, 'coverArtistContribs'));

                if (thing.constructor === thingConstructors.Track) {
                  if (thing.album) {
                    hasCoverArtwork ||=
                      !empty(CacheableObject.getUpdateValue(thing.album, 'trackCoverArtistContribs'));
                  }

                  if (thing.disableUniqueCoverArt) {
                    hasCoverArtwork = false;
                  }
                }

                if (thing.constructor === thingConstructors.Album) {
                  if (
                    thing.style === 'in-game vgm' &&
                    CacheableObject.getUpdateValue(thing, 'hasCoverArt') !== false
                  ) {
                    hasCoverArtwork = true;
                  }
                }

                if (!hasCoverArtwork) {
                  nest({message: errorMessage}, ({push}) => {
                    push(new TypeError(`No cover artwork, so this shouldn't have art tags specified`));
                  });

                  newPropertyValue = [];
                  break determineNewPropertyValue;
                }
              }

              if (findFnKey === '_content') {
                filter(
                  value, {message: errorMessage},
                  decorateErrorWithIndex(refs =>
                    (refs.length === 1
                      ? findFn(refs[0])
                      : filterAggregate(
                          refs, {message: `Errors in entry's artist references`},
                          decorateErrorWithIndex(findFn))
                            .aggregate
                            .close())));

                // Commentary doesn't write a property value, so no need to set
                // anything on `newPropertyValue`.
                break determineNewPropertyValue;
              }

              if (Array.isArray(value)) {
                newPropertyValue = filter(
                  value, {message: errorMessage},
                  decorateErrorWithIndex(findFn));
                break determineNewPropertyValue;
              }

              nest({message: errorMessage}, ({call}) => {
                try {
                  call(findFn, value);
                } catch (error) {
                  newPropertyValue = null;
                  throw error;
                }
              });
            }

            if (writeProperty) {
              thing[property] = newPropertyValue;
            }
          }
        });
      }
    });
  }

  return aggregate;
}

export class ContentNodeError extends Error {
  constructor({
    length,
    columnNumber,
    containingLine,
    where,
    message,
  }) {
    const headingLine =
      (message.includes('\n\n')
        ? `(${where})\n\n` + message + '\n'
     : message.includes('\n')
        ? `(${where})\n` + message
        : `(${where}) ${message}`);

    const textUpToNode =
      containingLine.slice(0, columnNumber);

    const nodeText =
      containingLine.slice(columnNumber, columnNumber + length);

    const textPastNode =
      containingLine.slice(columnNumber + length);

    const containingLines =
      containingLine.split('\n');

    const formattedSourceLines =
      containingLines.map((_, index, {length}) => {
        let line = ' ⋮ ';

        if (index === 0) {
          line += colors.dim(cutStart(textUpToNode, 20));
        }

        line += nodeText;

        if (index === length - 1) {
          line += colors.dim(cut(textPastNode, 20));
        }

        return line;
      });

    super([
      headingLine,
      ...formattedSourceLines,
    ].filter(Boolean).join('\n'));
  }
}

export function reportContentTextErrors(wikiData, {
  bindFind,
}) {
  const additionalFileShape = {
    description: 'description',
  };

  const artworkShape = {
    source: 'artwork source',
    originDetails: 'artwork origin details',
  };

  const commentaryShape = {
    body: 'commentary body',
    headingArtistText: 'commentary artist text',
    annotation: 'commentary annotation',
  };

  const lyricsShape = {
    body: 'lyrics body',
    headingArtistText: 'lyrics artist text',
    annotation: 'lyrics annotation',
  };

  const contentTextSpec = [
    ['albumData', {
      additionalFiles: additionalFileShape,
      commentary: commentaryShape,
      creditingSources: commentaryShape,
      coverArtworks: artworkShape,
    }],

    ['artTagData', {
      description: '_content',
    }],

    ['artistData', {
      contextNotes: '_content',
    }],

    ['flashData', {
      commentary: commentaryShape,
      creditingSources: commentaryShape,
      coverArtwork: artworkShape,
    }],

    ['flashActData', {
      listTerminology: '_content',
    }],

    ['flashSideData', {
      listTerminology: '_content',
    }],

    ['groupData', {
      description: '_content',
    }],

    ['homepageLayout', {
      sidebarContent: '_content',
    }],

    ['newsData', {
      content: '_content',
    }],

    ['staticPageData', {
      content: '_content',
    }],

    ['trackData', {
      additionalFiles: additionalFileShape,
      commentary: commentaryShape,
      creditingSources: commentaryShape,
      referencingSources: commentaryShape,
      lyrics: lyricsShape,
      midiProjectFiles: additionalFileShape,
      sheetMusicFiles: additionalFileShape,
      trackArtworks: artworkShape,
    }],

    ['wikiInfo', {
      description: '_content',
      footerContent: '_content',
    }],

    ['wikiUpdateSectionData', {
      changes: '_content',
    }],
  ];

  const boundFind =
    bindFind(wikiData, {
      mode: 'error',
      fuzz: {
        capitalization: true,
        kebab: true,
      },
    });

  const findArtistOrAlias = bindFindArtistOrAlias(boundFind);

  function* processContent(input) {
    const nodes = parseContentNodes(input);

    for (const node of nodes) {
      const index = node.i;
      const length = node.iEnd - node.i;

      if (node.type === 'tag') {
        const replacerKeyImplied = !node.data.replacerKey;
        const replacerKey = replacerKeyImplied ? 'track' : node.data.replacerKey.data;
        const spec = replacerSpec[replacerKey];

        if (!spec) {
          yield {
            index, length,
            message:
              `Unknown tag key ${colors.red(`"${replacerKey}"`)}`,
          };

          // No spec, no further errors to report.
          continue;
        }

        const replacerValue = node.data.replacerValue[0].data;

        if (spec.find) {
          let findFn;

          switch (spec.find) {
            case 'artist':
              findFn = findArtistOrAlias;
              break;

            default:
              findFn = boundFind[spec.find];
              break;
          }

          findFn = decoSuppressFindErrors(findFn, {property: null});
          findFn = decoAnnotateFindErrors(findFn);

          const findRef =
            (replacerKeyImplied
              ? replacerValue
              : replacerKey + `:` + replacerValue);

          try {
            findFn(findRef);
          } catch (error) {
            yield {
              index, length,
              message: error.message,
            };

            // It's only possible to have one error per node at the moment.
            continue;
          }
        }
      } else if (node.type === 'external-link') {
        try {
          new URL(node.data.href);
        } catch {
          yield {
            index, length,
            message:
              `Invalid URL ${colors.red(`"${node.data.href}"`)}`,
          };
        }
      }
    }
  }

  function callProcessContent({
    nest,
    push,
    value,
    message,
    annotateError = error => error,
  }) {
    const processContentIterator =
      nest({message}, ({call}) =>
        call(processContent, value));

    if (!processContentIterator) return;

    const multilineIterator =
      iterateMultiline(value, processContentIterator, {
        formatWhere: true,
        getContainingLine: true,
      });

    const errors = [];

    for (const result of multilineIterator) {
      errors.push(new ContentNodeError(result));
    }

    if (empty(errors)) return;

    push(
      annotateError(
        new AggregateError(errors, message)));
  }

  withAggregate({message: `Errors validating content text`}, ({nest}) => {
    for (const [thingDataProp, propSpec] of contentTextSpec) {
      const thingData = getNestedProp(wikiData, thingDataProp);
      const things = Array.isArray(thingData) ? thingData : [thingData];
      nest({message: `Content text errors in ${colors.green('wikiData.' + thingDataProp)}`}, ({nest}) => {
        for (const thing of things) {
          nest({message: `Content text errors in ${inspect(thing)}`}, ({nest, push}) => {

            for (let [property, shape] of Object.entries(propSpec)) {
              let value = thing[property];

              if (value === undefined) {
                push(new TypeError(`Property ${colors.red(property)} isn't valid for ${colors.green(thing.constructor.name)}`));
                continue;
              }

              if (value === null) {
                continue;
              }

              const fieldPropertyMessage =
                getFieldPropertyMessage(
                  thing.constructor[Thing.yamlDocumentSpec],
                  property);

              const topMessage =
                `Content text errors` + fieldPropertyMessage;

              const checkShapeEntries = (entry, callProcessContentOpts) => {
                for (const [key, annotation] of Object.entries(shape)) {
                  const value = entry[key];

                  // TODO: This should be an undefined/null check, like above,
                  // but it's not, because sometimes the stuff we're checking
                  // here isn't actually coded as a Thing - so the properties
                  // might really be undefined instead of null. Terrifying and
                  // awful. And most of all, citation needed.
                  if (!value) continue;

                  callProcessContent({
                    ...callProcessContentOpts,

                    // TODO: `nest` isn't provided by `callProcessContentOpts`
                    //`but `push` is - this is to match the old code, but
                    // what's the deal here?
                    nest,

                    value,
                    message: `Error in ${colors.green(annotation)}`,
                  });
                }
              };

              if (shape === '_content') {
                callProcessContent({
                  nest,
                  push,
                  value,
                  message: topMessage,
                });
              } else if (Array.isArray(value)) {
                nest({message: topMessage}, ({push}) => {
                  for (const [index, entry] of value.entries()) {
                    checkShapeEntries(entry, {
                      push,
                      annotateError: error =>
                        annotateErrorWithIndex(error, index),
                    });
                  }
                });
              } else {
                checkShapeEntries(value, {push});
              }
            }
          });
        }
      });
    }
  });
}

export function reportOrphanedArtworks(wikiData) {
  const aggregate =
    openAggregate({message: `Artwork objects are orphaned`});

  const assess = ({
    message,
    filterThing,
    filterContribs,
    link,
  }) => {
    aggregate.nest({message: `Orphaned ${message}`}, ({push}) => {
      const ostensibleArtworks =
        wikiData.artworkData
          .filter(artwork =>
            artwork.thing instanceof filterThing &&
            artwork.artistContribsFromThingProperty === filterContribs);

      const orphanedArtworks =
        ostensibleArtworks
          .filter(artwork => !artwork.thing[link].includes(artwork));

      for (const artwork of orphanedArtworks) {
        push(new Error(`Orphaned: ${inspect(artwork)}`));
      }
    });
  };

  const {Album, Track} = thingConstructors;

  assess({
    message: `album cover artworks`,
    filterThing: Album,
    filterContribs: 'coverArtistContribs',
    link: 'coverArtworks',
  });

  assess({
    message: `track artworks`,
    filterThing: Track,
    filterContribs: 'coverArtistContribs',
    link: 'trackArtworks',
  });

  aggregate.close();
}
