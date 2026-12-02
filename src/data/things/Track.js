import {inspect} from 'node:util';

import CacheableObject from '#cacheable-object';
import {colors} from '#cli';
import {input, V} from '#composite';
import find, {keyRefRegex} from '#find';
import {empty, onlyItem, unique} from '#sugar';
import {sortByDate} from '#sort';
import Thing from '#thing';
import {compareKebabCase} from '#wiki-data';

import {
  anyOf,
  is,
  isBoolean,
  isColor,
  isContentString,
  isContributionList,
  isDate,
  isDirectory,
  isExcludingURLsReason,
  isFileExtension,
  isName,
  isNumber,
  isString,
  strictArrayOf,
  validateReference,
} from '#validators';

import {
  flipBoolean,
  parseAdditionalFiles,
  parseAdditionalNames,
  parseAlwaysReferenceByDirectory,
  parseAnnotatedReferences,
  parseArtwork,
  parseCommentary,
  parseContributors,
  parseCreditingSources,
  parseExcludingURLs,
  parseDate,
  parseDimensions,
  parseDuration,
  parseFeaturedMotifs,
  parseLyrics,
  parseMidiProjectFiles,
  parseMusicVideos,
  parseReferencingSources,
  parseSheetMusicFiles,
  parseURLs,
} from '#yaml';

import {
  exitWithoutDependency,
  exitWithoutUpdateValue,
  exposeConstant,
  exposeDependency,
  exposeDependencyOrContinue,
  exposeUpdateValueOrContinue,
  exposeWhetherDependencyAvailable,
  withAvailabilityFilter,
  withResultOfAvailabilityCheck,
} from '#composite/control-flow';

import {
  fillMissingListItems,
  withFilteredList,
  withFlattenedList,
  withIndexInList,
  withMappedList,
  withPropertiesFromObject,
  withPropertyFromList,
  withPropertyFromObject,
  withUniqueItemsOnly,
} from '#composite/data';

import {
  withDirectory,
  withRecontextualizedContributionList,
  withRedatedContributionList,
  withResolvedContribs,
  withResolvedReference,
} from '#composite/wiki-data';

import {
  commentatorArtists,
  constitutibleArtworkList,
  contentString,
  dimensions,
  directory,
  duration,
  flag,
  name,
  referenceList,
  referencedArtworkList,
  reverseReferenceList,
  simpleDate,
  simpleString,
  soupyFind,
  soupyReverse,
  thing,
  thingList,
  urls,
  wikiData,
} from '#composite/wiki-properties';

import {
  featuredInFlashes,
  inheritContributionListFromMainRelease,
  inheritFromMainRelease,
  withDirectorySuffixes,
} from '#composite/things/track';

export class Track extends Thing {
  static [Thing.referenceType] = 'track';
  static [Thing.wikiData] = 'trackData';

  static [Thing.constitutibleProperties] = [
    // Contributions currently aren't being observed for constitution.
    // 'artistContribs', // from main release or album
    // 'contributorContribs', // from main release
    // 'coverArtistContribs', // from main release

    'trackArtworks', // from inline fields
  ];

  static [Thing.getPropertyDescriptors] = ({
    AdditionalName,
    Album,
    ArtTag,
    Artwork,
    CommentaryEntry,
    CreditingSourcesEntry,
    FeaturedMotifConnection,
    Group,
    LyricsEntry,
    MidiProjectFile,
    MiscellaneousAdditionalFile,
    MusicVideo,
    ReferencingSourcesEntry,
    SheetMusicFile,
    TrackArtistContribution,
    TrackSection,
    WikiInfo,
  }) => ({
    // > Update & expose - Internal relationships

    album: thing(V(Album)),
    trackSection: thing(V(TrackSection)),

    // > Update & expose - Identifying metadata

    name: name(V('Unnamed Track')),
    nameText: contentString(),

    shortName: {
      flags: {update: true, expose: true},
      update: {validate: isName},
    },

    nameStyle: [
      exposeUpdateValueOrContinue({
        validate: input.value(is(...[
          'normal',
          'long',
          'utility',
          'unofficial',
          'unofficial localization',
        ])),
      }),

      exposeConstant(V('normal')),
    ],

    directory: directory({
      suffix: 'suffixDirectory',
    }),

    suffixDirectory: [
      withDirectorySuffixes({
        from:
          input.updateValue({
            validate:
              anyOf(
                is(false),
                is('album', 'section'),
                isDirectory,
                strictArrayOf(
                  anyOf(
                    is('album', 'section'),
                    isDirectory))),
          }),
      }),

      exposeDependency('#directorySuffix'),
    ],

    referenceByDirectory: [
      exposeUpdateValueOrContinue({
        validate: input.value(
          is(...[
            'always',
            'outside album',
            // 'outside groups',
            'normally',
          ])),
      }),

      withPropertyFromObject('album', V('referenceTracksByDirectory')),

      {
        dependencies: ['#album.referenceTracksByDirectory'],
        compute: (continuation, {
          ['#album.referenceTracksByDirectory']: referenceTracksByDirectory,
        }) =>
          (referenceTracksByDirectory === 'normally'
            ? continuation()
            : referenceTracksByDirectory),
      },

      exitWithoutDependency('_mainRelease', V('normally')),
      exitWithoutDependency('mainReleaseTrack', V('normally')),

      withPropertyFromObject('mainReleaseTrack', V('name')),

      {
        dependencies: ['name', '#mainReleaseTrack.name'],
        compute: ({
          ['name']: name,
          ['#mainReleaseTrack.name']: mainReleaseName,
        }) =>
          (compareKebabCase(name, mainReleaseName)
            ? 'always'
            : 'normally'),
      },
    ],

    // Album or track. The exposed value is really just what's provided here,
    // whether or not a matching track is found on a provided album, for
    // example. When presenting or processing, read `mainReleaseTrack`.
    mainRelease: [
      exitWithoutUpdateValue({
        validate: input.value(
          validateReference(['album', 'track'])),
      }),

      {
        dependencies: ['name'],
        transform: (ref, continuation, {name: ownName}) =>
          (ref === 'same name single'
            ? continuation(ref, {
                ['#albumOrTrackReference']: null,
                ['#sameNameSingleReference']: ownName,
              })
            : continuation(ref, {
                ['#albumOrTrackReference']: ref,
                ['#sameNameSingleReference']: null,
              })),
      },

      withResolvedReference({
        ref: '#albumOrTrackReference',
        find: soupyFind.input('trackMainReleasesOnly'),
      }).outputs({
        '#resolvedReference': '#matchingTrack',
      }),

      withResolvedReference({
        ref: '#albumOrTrackReference',
        find: soupyFind.input('album'),
      }).outputs({
        '#resolvedReference': '#matchingAlbum',
      }),

      withResolvedReference({
        ref: '#sameNameSingleReference',
        find: soupyFind.input('albumSinglesOnly'),
        findOptions: input.value({
          fuzz: {
            capitalization: true,
            kebab: true,
          },
        }),
      }).outputs({
        '#resolvedReference': '#sameNameSingle',
      }),

      exposeDependencyOrContinue('#sameNameSingle'),
      exposeDependencyOrContinue('#matchingAlbum'),
      exposeDependency('#matchingTrack'),
    ],

    bandcampTrackIdentifier: simpleString(),
    bandcampArtworkIdentifier: simpleString(),

    dateFirstReleased: simpleDate(),
    datePosted: simpleDate(),

    additionalNames: thingList(V(AdditionalName)),

    // > Update & expose - Groups

    ownGroups: referenceList({
      class: input.value(Group),
      find: soupyFind.input('group'),
    }),

    // > Update & expose - Credits and contributors

    artistText: [
      exposeUpdateValueOrContinue({
        validate: input.value(isContentString),
      }),

      // Access the update value directly - so the presence of
      // the `Artists` field means this track's artistText no longer inherits.
      withResultOfAvailabilityCheck('_artistContribs')
        .outputs({'#availability': '#hasOwnArtistContribsList'}),

      {
        dependencies: ['#hasOwnArtistContribsList'],
        compute: (continuation, {
          ['#hasOwnArtistContribsList']: hasOwnArtistContribsList,
        }) =>
          (hasOwnArtistContribsList
            ? continuation.exit(null)
            : continuation()),
      },

      withPropertyFromObject('album', V('trackArtistText')),
      exposeDependency('#album.trackArtistText'),
    ],

    artistTextInLists: [
      exposeUpdateValueOrContinue({
        validate: input.value(isContentString),
      }),

      exposeDependency('artistText'),
    ],

    artistTextOnOwnPage: [
      exposeUpdateValueOrContinue({
        validate: input.value(isContentString),
      }),

      exposeDependency('artistText'),
    ],

    artistContribs: [
      withResolvedContribs({
        from: input.updateValue({validate: isContributionList}),
        class: input.value(TrackArtistContribution),
        date: 'date',
        thingProperty: input.thisProperty(),
        artistProperty: input.value('trackArtistContributions'),
      }).outputs({
        '#resolvedContribs': '#artistContribs',
      }),

      exposeDependencyOrContinue('#artistContribs', V('empty')),

      withPropertyFromObject('album', V('trackArtistContribs')),

      withRecontextualizedContributionList({
        list: '#album.trackArtistContribs',
        artistProperty: input.value('trackArtistContributions'),
      }),

      withRedatedContributionList({
        list: '#album.trackArtistContribs',
        date: 'date',
      }),

      exposeDependency('#album.trackArtistContribs'),
    ],

    contributorText: contentString(),

    contributorContribs: [
      withResolvedContribs({
        from: input.updateValue({validate: isContributionList}),
        date: 'date',
        thingProperty: input.thisProperty(),
        artistProperty: input.value('trackContributorContributions'),
      }).outputs({
        '#resolvedContribs': '#contributorContribs',
      }),

      exposeDependencyOrContinue('#contributorContribs', V('empty')),

      inheritContributionListFromMainRelease(),

      withPropertyFromObject('album', V('trackContributorContribs')),

      withRecontextualizedContributionList({
        list: '#album.trackContributorContribs',
        artistProperty: input.value('trackContributorContributions'),
      }),

      withRedatedContributionList({
        list: '#album.trackContributorContribs',
        date: 'date',
      }),

      exposeDependency('#album.trackContributorContribs'),
    ],

    // > Update & expose - General configuration

    countInAlbumDuration: [
      exposeUpdateValueOrContinue({
        validate: input.value(isBoolean),
      }),

      withPropertyFromObject('trackSection', V('countTracksInAlbumDuration')),
      exposeDependency('#trackSection.countTracksInAlbumDuration'),
    ],

    // This matters to total-counting, but doesn't directly figure in - it's
    // part of methods countOwnContributionIn{Contribution,Duration}Totals,
    // accessed in turn by Contribution.countIn{Contribution,Duration}Totals.
    countInArtistTotals: [
      exposeUpdateValueOrContinue({
        validate: input.value(isBoolean),
      }),

      withPropertyFromObject('trackSection', V('countTracksInArtistTotals')),
      exposeDependency('#trackSection.countTracksInArtistTotals'),
    ],

    showInReferenceLists: flag(V(true)),

    nameDetailOnTrackPage: [
      {
        dependencies: [
          input.updateValue({
            validate:
              anyOf(isString, isBoolean),
          }),
        ],

        compute: (continuation, {[input.updateValue()]: value}) =>
          (typeof value === 'string'
            ? value
         : value === false
            ? null
            : continuation()),
      },

      withPropertyFromObject('trackSection', V('showNameDetailsOnTrackPages')),

      {
        dependencies: [
          '#trackSection.showNameDetailsOnTrackPages',
          'nameDetailWithinAlbum',
        ],

        compute: ({
          ['#trackSection.showNameDetailsOnTrackPages']:
            showNameDetailsOnTrackPages,

          ['nameDetailWithinAlbum']:
            nameDetailWithinAlbum,
        }) =>
          (showNameDetailsOnTrackPages
            ? nameDetailWithinAlbum
            : null),
      },
    ],

    // This property doesn't resolve any references, i.e. doesn't interact
    // with find/reverse, so it's safe to depend on when constituting artworks
    // (or elsewhere while loading data).
    hasUniqueCoverArt: {
      flags: {update: true, expose: true},

      update: {validate: isBoolean},

      expose: {
        dependencies: [
           'album',
          '_trackArtworks',
          '_coverArtistContribs',
        ],

        transform(hasUniqueCoverArtUpdateValue, {
          [ 'album']: album,
          ['_trackArtworks']: trackArtworksUpdateValue,
          ['_coverArtistContribs']: coverArtistContribsUpdateValue,
        }) {
          if (hasUniqueCoverArtUpdateValue === true) {
            return true;
          }

          if (hasUniqueCoverArtUpdateValue === false) {
            return false;
          }

          if (!empty(trackArtworksUpdateValue)) {
            return true;
          }

          if (!empty(coverArtistContribsUpdateValue)) {
            return true;
          }

          if (album) {
            const trackCoverArtistContribsUpdateValue =
              CacheableObject.getUpdateValue(album, 'trackCoverArtistContribs');

            if (!empty(trackCoverArtistContribsUpdateValue)) {
              return true;
            }
          }

          return false;
        },
      },
    },

    disableDate: flag(V(false)),

    // > Update & expose - General metadata

    trackNumber: [
      exposeUpdateValueOrContinue({
        validate: input.value(isNumber),
      }),

      // Zero is the fallback, not one, but in most albums the first track
      // (and its intended output by this composition) will be one.

      exitWithoutDependency('trackSection', V(0)),
      withPropertiesFromObject('trackSection', V(['tracks', 'startCountingFrom'])),

      withIndexInList('#trackSection.tracks', input.myself()),
      exitWithoutDependency('#index', V(0), V('index')),

      {
        dependencies: ['#trackSection.startCountingFrom', '#index'],
        compute: ({
          ['#trackSection.startCountingFrom']: startCountingFrom,
          ['#index']: index,
        }) => startCountingFrom + index,
      },
    ],

    duration: duration(),

    color: [
      exposeUpdateValueOrContinue({
        validate: input.value(isColor),
      }),

      withPropertyFromObject('trackSection', V('color')),
      exposeDependency('#trackSection.color'),
    ],

    needsLyrics: [
      exposeUpdateValueOrContinue({
        mode: input.value('falsy'),
        validate: input.value(isBoolean),
      }),

      exitWithoutDependency('_lyrics', {
        value: input.value(false),
        mode: input.value('empty'),
      }),

      withPropertyFromList('_lyrics', V('helpNeeded')),

      {
        dependencies: ['#lyrics.helpNeeded'],
        compute: ({
          ['#lyrics.helpNeeded']: helpNeeded,
        }) =>
          helpNeeded.includes(true)
      },
    ],

    excludingURLs: [
      exposeUpdateValueOrContinue({
        validate: input.value(
          anyOf(
            is(false),
            isExcludingURLsReason)),
      }),

      withPropertyFromObject('trackSection', V('excludingTrackURLs')),
      exposeDependency('#trackSection.excludingTrackURLs'),
    ],

    urls: [
      {
        dependencies: ['excludingURLs'],
        compute: (continuation, {excludingURLs}) =>
          (excludingURLs
            ? continuation.exit([])
            : continuation()),
      },

      urls(),
    ],

    additionalURLs: urls(),

    // > Update & expose - Artworks

    trackArtworks: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value([]),
        mode: input.value('falsy'),
      }),

      constitutibleArtworkList.fromYAMLFieldSpec
        .call(this, 'Track Artwork'),
    ],

    coverArtistContribs: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value([]),
        mode: input.value('falsy'),
      }),

      withResolvedContribs({
        from: input.updateValue({validate: isContributionList}),
        date: 'coverArtDate',
        thingProperty: input.value('coverArtistContribs'),
        artistProperty: input.value('trackCoverArtistContributions'),
      }),

      exposeDependencyOrContinue('#resolvedContribs', V('empty')),

      withPropertyFromObject('album', V('trackCoverArtistContribs')),

      withRecontextualizedContributionList({
        list: '#album.trackCoverArtistContribs',
        artistProperty: input.value('trackCoverArtistContributions'),
      }),

      withRedatedContributionList({
        list: '#album.trackCoverArtistContribs',
        date: 'coverArtDate',
      }),

      exposeDependency('#album.trackCoverArtistContribs'),
    ],

    coverArtDate: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value(null),
        mode: input.value('falsy'),
      }),

      exposeUpdateValueOrContinue({
        validate: input.value(isDate),
      }),

      withPropertyFromObject('album', V('trackArtDate')),
      exposeDependencyOrContinue('#album.trackArtDate'),

      exposeDependency('date'),
    ],

    coverArtFileExtension: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value(null),
        mode: input.value('falsy'),
      }),

      exposeUpdateValueOrContinue({
        validate: input.value(isFileExtension),
      }),

      withPropertyFromObject('album', V('trackCoverArtFileExtension')),
      exposeDependencyOrContinue('#album.trackCoverArtFileExtension'),

      exposeConstant(V('jpg')),
    ],

    coverArtDimensions: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value(null),
        mode: input.value('falsy'),
      }),

      exposeUpdateValueOrContinue(),

      withPropertyFromObject('album', V('trackDimensions')),
      exposeDependencyOrContinue('#album.trackDimensions'),

      dimensions(),
    ],

    artTags: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value([]),
        mode: input.value('falsy'),
      }),

      referenceList({
        class: input.value(ArtTag),
        find: soupyFind.input('artTag'),
      }),
    ],

    referencedArtworks: [
      exitWithoutDependency('hasUniqueCoverArt', {
        value: input.value([]),
        mode: input.value('falsy'),
      }),

      referencedArtworkList(),
    ],

    // > Update & expose - Referenced tracks

    referencedTracks: [
      inheritFromMainRelease(),

      referenceList({
        class: input.value(Track),
        find: soupyFind.input('trackReference'),
      }),
    ],

    sampledTracks: [
      inheritFromMainRelease(),

      referenceList({
        class: input.value(Track),
        find: soupyFind.input('trackReference'),
      }),
    ],

    // TODO: inheritance??? (means recontextualizing the connections to be on
    // this track, and means adapting reverse.tracksWhichFeatureMotif to...
    // actually be based on trackData... instead of bloody "connectionData")
    // (Can you tell this note is written post-hoc)
    featuredMotifs: thingList({
      class: input.value(FeaturedMotifConnection),
    }),

    // > Update & expose - Music videos

    musicVideos: [
      exposeUpdateValueOrContinue(),

      // TODO: Same situation as lyrics. Inherited music videos don't set
      // the proper .thing property back to this track... but then, it needs
      // to keep a reference to its original .thing to get its proper path,
      // so maybe this is okay...
      inheritFromMainRelease(),

      thingList(V(MusicVideo)),
    ],

    // > Update & expose - Additional files

    additionalFiles: thingList(V(MiscellaneousAdditionalFile)),
    sheetMusicFiles: thingList(V(SheetMusicFile)),
    midiProjectFiles: thingList(V(MidiProjectFile)),

    // > Update & expose - Content entries

    lyrics: [
      exposeUpdateValueOrContinue(),

      // TODO: Inherited lyrics are literally the same objects, so of course
      // their .thing properties aren't going to point back to this one, and
      // certainly couldn't be recontextualized...
      inheritFromMainRelease(),

      thingList(V(LyricsEntry)),
    ],

    commentary: thingList(V(CommentaryEntry)),
    creditingSources: thingList(V(CreditingSourcesEntry)),
    referencingSources: thingList(V(ReferencingSourcesEntry)),

    // > Update only

    nameDetail: {
      flags: {update: true},
      update: {
        validate:
          anyOf(
            is('album', 'album name detail', 'section'),
            isString),
      },
    },

    find: soupyFind(),
    reverse: soupyReverse(),

    // used for referencedArtworkList (mixedFind)
    artworkData: wikiData(V(Artwork)),

    // used for withMatchingContributionPresets (indirectly by Contribution)
    wikiInfo: thing(V(WikiInfo)),

    // > Expose only

    isTrack: exposeConstant(V(true)),

    nameForReferencingAcrossWiki: [
      // When referencing without any particular context,
      // all referenceByDirectory values except for 'normally'
      // count against referencing by name.
      {
        dependencies: ['referenceByDirectory'],
        compute: (continuation, {referenceByDirectory}) =>
          (referenceByDirectory !== 'normally'
            ? continuation.exit(null)
            : continuation()),
      },

      exposeDependency('nameForSorting'),
    ],

    nameForReferencingWithinAlbum: [
      {
        dependencies: ['referenceByDirectory'],
        compute: (continuation, {referenceByDirectory}) =>
          (referenceByDirectory === 'always'
            ? continuation.exit(null)
            : continuation()),
      },

      {
        dependencies: ['name', 'nameDetailWithinAlbum'],
        compute: ({name, nameDetailWithinAlbum}) =>
          (nameDetailWithinAlbum
            ? `${name} (${nameDetailWithinAlbum})`
            : `${name}`),
      },
    ],

    nameForSorting: [
      {
        dependencies: ['name', 'nameDetailAcrossWiki'],
        compute: ({name, nameDetailAcrossWiki}) =>
          (nameDetailAcrossWiki
            ? `${name} (${nameDetailAcrossWiki})`
            : `${name}`),
      },
    ],

    directoryWithinAlbum: [
      withDirectorySuffixes(),

      withDirectory({
        directory: '_directory',
        name: 'name',
        suffix: '#directorySuffixWithinAlbum',
      }),

      exposeDependency('#directory'),
    ],

    suffixDirectoryWithinAlbum: [
      withDirectorySuffixes(),
      exposeDependency('#directorySuffixWithinAlbum'),
    ],

    commentatorArtists: commentatorArtists(),

    date: [
      {
        dependencies: ['disableDate'],
        compute: (continuation, {disableDate}) =>
          (disableDate
            ? null
            : continuation()),
      },

      exposeDependencyOrContinue('dateFirstReleased'),
      exposeDependencyOrContinue('datePosted'),

      withPropertyFromObject('album', V('date')),
      exposeDependency('#album.date'),
    ],

    dateStyle: [
      exitWithoutDependency('date'),

      {
        dependencies: ['_dateFirstReleased', '_datePosted'],
        compute: (continuation, {
          ['_dateFirstReleased']: dateFirstReleased,
          ['_datePosted']: datePosted,
        }) =>
          (dateFirstReleased ? 'released'
         : datePosted        ? 'posted'
                             : continuation()),
      },

      withPropertyFromObject('album', V('dateStyle')),
      exposeDependency('#album.dateStyle'),
    ],

    divisions: [
      {
        dependencies: ['ownGroups', 'groups'],
        compute: (continuation, {ownGroups, groups}) =>
          continuation({
            ['#groups']:
              unique([...ownGroups, ...groups]),
          }),
      },

      withPropertyFromList('#groups', V('category')),
      withUniqueItemsOnly('#groups.category'),

      {
        dependencies: [
          'album',
          '#groups',
          '#groups.category',
        ],

        compute: ({
          ['album']: album,
          ['#groups']: groups,
          ['#groups.category']: groupCategories,
        }) => [
          album,
          ...groups,
          ...groupCategories,
        ],
      },
    ],

    nameDetailWithinSection: [
      {
        dependencies: ['_nameDetail'],
        compute: ({
          ['_nameDetail']: nameDetail,
        }) =>
          (nameDetail === 'album name detail'
            ? null
         : nameDetail === 'album'
            ? null
         : nameDetail === 'section'
            ? null
            : nameDetail),
      },
    ],

    nameDetailWithinAlbum: [
      withPropertyFromObject('trackSection', V('nameDetailForTracks')),

      {
        dependencies: [
          '_nameDetail',
          '#trackSection.nameDetailForTracks',
        ],

        compute: ({
          ['_nameDetail']: nameDetail,

          ['#trackSection.nameDetailForTracks']:
            trackSectionNameDetailForTracks,
        }) =>
          (nameDetail === 'album name detail'
            ? null
         : nameDetail === 'album'
            ? null
         : nameDetail === 'section'
            ? trackSectionNameDetailForTracks
            : nameDetail),
      },
    ],

    nameDetailAcrossWiki: [
      withPropertiesFromObject('album', V(['nameDetail', 'nameDetailForTracks'])),
      withPropertyFromObject('trackSection', V('nameDetailForTracks')),

      {
        dependencies: [
          '_nameDetail',
          '#album.nameDetail',
          '#album.nameDetailForTracks',
          '#trackSection.nameDetailForTracks',
        ],

        compute: ({
          ['_nameDetail']: nameDetail,

          ['#album.nameDetail']:
            albumNameDetail,

          ['#album.nameDetailForTracks']:
            albumNameDetailForTracks,

          ['#trackSection.nameDetailForTracks']:
            trackSectionNameDetailForTracks,
        }) =>
          (nameDetail === 'album name detail'
            ? albumNameDetail
         : nameDetail === 'album'
            ? albumNameDetailForTracks
         : nameDetail === 'section'
            ? trackSectionNameDetailForTracks
            : nameDetail),
      },
    ],

    isMainRelease:
      exposeWhetherDependencyAvailable({
        dependency: 'mainReleaseTrack',
        negate: input.value(true),
      }),

    isSecondaryRelease:
      exposeWhetherDependencyAvailable({
        dependency: 'mainReleaseTrack',
      }),

    mainReleaseTrack: [
      exitWithoutDependency('mainRelease'),

      withPropertyFromObject('mainRelease', V('isTrack')),

      {
        dependencies: ['mainRelease', '#mainRelease.isTrack'],
        compute: (continuation, {
          ['mainRelease']: mainRelease,
          ['#mainRelease.isTrack']: mainReleaseIsTrack,
        }) =>
          (mainReleaseIsTrack
            ? mainRelease
            : continuation()),
      },

      {
        dependencies: ['name', '_directory'],
        compute: (continuation, {
          ['name']: ownName,
          ['_directory']: ownDirectory,
        }) => continuation({
          ['#mapItsNameLikeName']:
            itsName => compareKebabCase(itsName, ownName),

          ['#mapItsDirectoryLikeDirectory']:
            (ownDirectory
              ? itsDirectory => itsDirectory === ownDirectory
              : () => false),

          ['#mapItsNameLikeDirectory']:
            (ownDirectory
              ? itsName => compareKebabCase(itsName, ownDirectory)
              : () => false),

          ['#mapItsDirectoryLikeName']:
            itsDirectory => compareKebabCase(itsDirectory, ownName),
        }),
      },

      withPropertyFromObject('mainRelease', V('tracks')),

      withPropertyFromList('#mainRelease.tracks', {
        property: input.value('mainRelease'),
        internal: input.value(true),
      }),

      withAvailabilityFilter({from: '#mainRelease.tracks.mainRelease'}),

      withMappedList({
        list: '#availabilityFilter',
        map: input.value(item => !item),
      }).outputs({
        '#mappedList': '#availabilityFilter',
      }),

      withFilteredList('#mainRelease.tracks', '#availabilityFilter')
        .outputs({'#filteredList': '#mainRelease.tracks'}),

      withPropertyFromList('#mainRelease.tracks', V('name')),

      withPropertyFromList('#mainRelease.tracks', {
        property: input.value('directory'),
        internal: input.value(true),
      }),

      withMappedList('#mainRelease.tracks.name', '#mapItsNameLikeName')
        .outputs({'#mappedList': '#filterItsNameLikeName'}),

      withMappedList('#mainRelease.tracks.directory', '#mapItsDirectoryLikeDirectory')
        .outputs({'#mappedList': '#filterItsDirectoryLikeDirectory'}),

      withMappedList('#mainRelease.tracks.name', '#mapItsNameLikeDirectory')
        .outputs({'#mappedList': '#filterItsNameLikeDirectory'}),

      withMappedList('#mainRelease.tracks.directory', '#mapItsDirectoryLikeName')
        .outputs({'#mappedList': '#filterItsDirectoryLikeName'}),

      withFilteredList('#mainRelease.tracks', '#filterItsNameLikeName')
        .outputs({'#filteredList': '#matchingItsNameLikeName'}),

      withFilteredList('#mainRelease.tracks', '#filterItsDirectoryLikeDirectory')
        .outputs({'#filteredList': '#matchingItsDirectoryLikeDirectory'}),

      withFilteredList('#mainRelease.tracks', '#filterItsNameLikeDirectory')
        .outputs({'#filteredList': '#matchingItsNameLikeDirectory'}),

      withFilteredList('#mainRelease.tracks', '#filterItsDirectoryLikeName')
        .outputs({'#filteredList': '#matchingItsDirectoryLikeName'}),

      {
        dependencies: [
          '#matchingItsNameLikeName',
          '#matchingItsDirectoryLikeDirectory',
          '#matchingItsNameLikeDirectory',
          '#matchingItsDirectoryLikeName',
        ],

        compute: (continuation, {
          ['#matchingItsNameLikeName']:           NLN,
          ['#matchingItsDirectoryLikeDirectory']: DLD,
          ['#matchingItsNameLikeDirectory']:      NLD,
          ['#matchingItsDirectoryLikeName']:      DLN,
        }) => continuation({
          ['#mainReleaseTrack']:
            onlyItem(DLD) ??
            onlyItem(NLN) ??
            onlyItem(DLN) ??
            onlyItem(NLD) ??
            null,
        }),
      },

      {
        dependencies: ['#mainReleaseTrack', input.myself()],
        compute: ({
          ['#mainReleaseTrack']: mainReleaseTrack,
          [input.myself()]: thisTrack,
        }) =>
          (mainReleaseTrack === thisTrack
            ? null
            : mainReleaseTrack),
      },
    ],

    // Only has any value for main releases, because secondary releases
    // are never secondary to *another* secondary release.
    secondaryReleases: reverseReferenceList({
      reverse: soupyReverse.input('tracksWhichAreSecondaryReleasesOf'),
    }),

    allReleases: [
      {
        dependencies: [
          'mainReleaseTrack',
          'secondaryReleases',
          input.myself(),
        ],

        compute: (continuation, {
          mainReleaseTrack,
          secondaryReleases,
          [input.myself()]: thisTrack,
        }) =>
          (mainReleaseTrack
            ? continuation({
                ['#mainReleaseTrack']: mainReleaseTrack,
                ['#secondaryReleaseTracks']: mainReleaseTrack.secondaryReleases,
              })
            : continuation({
                ['#mainReleaseTrack']: thisTrack,
                ['#secondaryReleaseTracks']: secondaryReleases,
              })),
      },

      {
        dependencies: [
          '#mainReleaseTrack',
          '#secondaryReleaseTracks',
        ],

        compute: ({
          ['#mainReleaseTrack']: mainReleaseTrack,
          ['#secondaryReleaseTracks']: secondaryReleaseTracks,
        }) =>
          sortByDate([mainReleaseTrack, ...secondaryReleaseTracks]),
      },
    ],

    otherReleases: [
      {
        dependencies: [input.myself(), 'allReleases'],
        compute: ({
          [input.myself()]: thisTrack,
          ['allReleases']: allReleases,
        }) =>
          allReleases.filter(track => track !== thisTrack),
      },
    ],

    commentaryFromMainRelease: [
      exitWithoutDependency('mainReleaseTrack', V([])),

      withPropertyFromObject('mainReleaseTrack', V('commentary')),
      exposeDependency('#mainReleaseTrack.commentary'),
    ],

    groups: [
      withPropertyFromObject('album', V('groups')),
      exposeDependency('#album.groups'),
    ],

    referencedByTracks: reverseReferenceList({
      reverse: soupyReverse.input('tracksWhichReference'),
    }),

    sampledByTracks: reverseReferenceList({
      reverse: soupyReverse.input('tracksWhichSample'),
    }),

    ownFeaturedInFlashes: reverseReferenceList({
      reverse: soupyReverse.input('flashesWhichFeature'),
    }),

    ownPreviouslyFeaturedInFlashes: reverseReferenceList({
      reverse: soupyReverse.input('flashesWhichPreviouslyFeatured'),
    }),

    featuredInFlashes:
      featuredInFlashes(V('ownFeaturedInFlashes')),

    previouslyFeaturedInFlashes:
      featuredInFlashes(V('ownPreviouslyFeaturedInFlashes')),
  });

  static [Thing.yamlDocumentSpec] = {
    fields: {
      // Identifying metadata

      'Track': {property: 'name'},
      'Track Text': {property: 'nameText'},
      'Short Name': {property: 'shortName'},

      'Name Style': {property: 'nameStyle'},
      'Name Detail': {property: 'nameDetail'},

      'Directory': {property: 'directory'},

      'Suffix Directory': {
        property: 'suffixDirectory',
        transform: value =>
          (value === true
            ? 'album'
            : value),
      },

      'Reference By Directory': {property: 'referenceByDirectory'},

      'Always Reference By Directory': {
        property: 'referenceByDirectory',
        transform: parseAlwaysReferenceByDirectory,
      },

      'Main Release': {property: 'mainRelease'},

      'Bandcamp Track ID': {
        property: 'bandcampTrackIdentifier',
        transform: String,
      },

      'Bandcamp Artwork ID': {
        property: 'bandcampArtworkIdentifier',
        transform: String,
      },

      'Date First Released': {property: 'dateFirstReleased', transform: parseDate},
      'Date Posted': {property: 'datePosted', transform: parseDate},

      'Additional Names': {
        property: 'additionalNames',
        transform: parseAdditionalNames,
      },

      // Groups

      'Groups': {property: 'ownGroups'},

      // Credits and contributors

      'Artist Text': {property: 'artistText'},
      'Artist Text In Lists': {property: 'artistTextInLists'},
      'Artist Text On Own Page': {property: 'artistTextOnOwnPage'},

      'Artists': {
        property: 'artistContribs',
        transform: parseContributors,
      },

      'Contributor Text': {property: 'contributorText'},

      'Contributors': {
        property: 'contributorContribs',
        transform: parseContributors,
      },

      // General configuration

      'Count In Album Duration': {property: 'countInAlbumDuration'},
      'Count In Artist Totals': {property: 'countInArtistTotals'},
      'Show In Reference Lists': {property: 'showInReferenceLists'},
      'Show Name Detail On Track Page': {property: 'nameDetailOnTrackPage'},

      'Has Cover Art': {property: 'hasUniqueCoverArt'},
      'Has Date': {property: 'disableDate', transform: flipBoolean},

      // General metadata

      'Track Number': {
        property: 'trackNumber',
      },

      'Duration': {
        property: 'duration',
        transform: parseDuration,
      },

      'Color': {
        property: 'color',
      },

      'Needs Lyrics': {
        property: 'needsLyrics',
      },

      'Excluding URLs': {
        property: 'excludingURLs',
        transform: parseExcludingURLs,
      },

      'URLs': {
        property: 'urls',
        transform: parseURLs,
      },

      'Additional URLs': {
        property: 'additionalURLs',
        transform: parseURLs,
      },

      // Artworks

      'Track Artwork': {
        property: 'trackArtworks',
        transform:
          parseArtwork({
            artworkClass: 'TrackArtwork',
            thingProperty: 'trackArtworks',
            dimensionsFromThingProperty: 'coverArtDimensions',
            fileExtensionFromThingProperty: 'coverArtFileExtension',
            dateFromThingProperty: 'coverArtDate',
            artTagsFromThingProperty: 'artTags',
            referencedArtworksFromThingProperty: 'referencedArtworks',
            artistContribsFromThingProperty: 'coverArtistContribs',
            artistContribsArtistProperty: 'trackCoverArtistContributions',
          }),
      },

      'Cover Artists': {
        property: 'coverArtistContribs',
        transform: parseContributors,
      },

      'Cover Art Date': {
        property: 'coverArtDate',
        transform: parseDate,
      },

      'Cover Art File Extension': {property: 'coverArtFileExtension'},

      'Cover Art Dimensions': {
        property: 'coverArtDimensions',
        transform: parseDimensions,
      },

      'Art Tags': {property: 'artTags'},

      'Referenced Artworks': {
        property: 'referencedArtworks',
        transform: parseAnnotatedReferences,
      },

      // Referenced tracks

      'Referenced Tracks': {property: 'referencedTracks'},
      'Sampled Tracks': {property: 'sampledTracks'},

      'Featured Motifs': {
        property: 'featuredMotifs',
        transform: parseFeaturedMotifs,
      },

      // Music videos

      'Music Videos': {
        property: 'musicVideos',
        transform: parseMusicVideos,
      },

      // Additional files

      'Additional Files': {
        property: 'additionalFiles',
        transform: parseAdditionalFiles,
      },

      'Sheet Music Files': {
        property: 'sheetMusicFiles',
        transform: parseSheetMusicFiles,
      },

      'MIDI Project Files': {
        property: 'midiProjectFiles',
        transform: parseMidiProjectFiles,
      },

      // Content entries

      'Lyrics': {
        property: 'lyrics',
        transform: parseLyrics,
      },

      'Commentary': {
        property: 'commentary',
        transform: parseCommentary,
      },

      'Crediting Sources': {
        property: 'creditingSources',
        transform: parseCreditingSources,
      },

      'Referencing Sources': {
        property: 'referencingSources',
        transform: parseReferencingSources,
      },

      // Shenanigans

      'Franchises': {ignore: true},
      'Inherit Franchises': {ignore: true},
      'Review Points': {ignore: true},
    },

    invalidFieldCombinations: [
      {
        message: `Secondary releases never count in artist totals`,

        fields: [
          'Main Release',
          'Count In Artist Totals',
        ],

        drop: ['Count In Artist Totals'],
      },

      {
        message: `Secondary releases inherit references from the main one`,

        fields: [
          'Main Release',
          'Referenced Tracks',
        ],

        drop: ['Referenced Tracks'],
      },

      {
        message: `Secondary releases inherit samples from the main one`,

        fields: [
          'Main Release',
          'Sampled Tracks',
        ],

        drop: ['Sampled Tracks'],
      },

      {
        message: ({'Has Cover Art': hasCoverArt}) =>
          (hasCoverArt
            ? `"Has Cover Art: true" is inferred from cover artist credits`
            : `Tracks without cover art must not have cover artist credits`),

        fields: [
          'Has Cover Art',
          'Cover Artists',
        ],

        // We ball - data code handles this as it might.
        drop: [],
      },

      {message: `Only one unique date per track is supported`, fields: [
        'Date First Released',
        'Date Posted',
      ]},

      {
        message: `Don't include URLs alongside Excluding URLs, unless Excluding URLs is false`,

        fields: [
          'URLs',
          ['Excluding URLs', v => v !== false],
        ],

        drop: ['URLs'],
      },

      {
        message: `Only a custom name detail will be shown on the track page`,

        fields: [
          ['Name Detail', v => v === 'album'],
          ['Show Name Detail On Track Page', v => v === true],
        ],

        drop: ['Show Name Detail On Track Page'],
      },
    ],
  };

  static [Thing.findSpecs] = {
    track: {
      referenceTypes: ['track'],
      bindTo: 'trackData',
    },

    trackMainReleasesOnly: {
      referenceTypes: ['track'],
      bindTo: 'trackData',

      include: track =>
        !CacheableObject.getUpdateValue(track, 'mainRelease'),
    },

    trackReference: {
      referenceTypes: ['track'],
      bindTo: 'trackData',

      byob(fullRef, data, opts) {
        const {from} = opts;

        const acontextual = () =>
          find.trackMainReleasesOnly(fullRef, data, opts);

        const regexMatch = fullRef.match(keyRefRegex);
        if (!regexMatch || regexMatch?.keyPart) {
          // It's a reference by directory or it's malformed.
          // Either way, we can't handle it here!
          return acontextual();
        }

        if (!from?.isTrack) {
          throw new Error(
            `Expected to find starting from a track, got: ` +
            inspect(from, {compact: true}));
        }

        const referencingTrack = from;
        const referencedName = fullRef;

        for (const track of referencingTrack.album.tracks) {
          if (track.referenceByDirectory === 'always') {
            continue;
          }

          if (track.nameForReferencingWithinAlbum === referencedName) {
            if (track.isSecondaryRelease) {
              return track.mainReleaseTrack;
            } else {
              return track;
            }
          }
        }

        return acontextual();
      },
    },

    trackWithArtwork: {
      referenceTypes: [
        'track',
        'track-referencing-artworks',
        'track-referenced-artworks',
      ],

      bindTo: 'trackData',

      include: track =>
        track.hasUniqueCoverArt,
    },

    trackPrimaryArtwork: {
      [Thing.findThisThingOnly]: false,

      referenceTypes: [
        'track',
        'track-referencing-artworks',
        'track-referenced-artworks',
      ],

      bindTo: 'artworkData',

      include: (artwork) =>
        artwork.isArtwork &&
        artwork.thing.isTrack &&
        artwork.thingProperty === 'trackArtworks' &&
        artwork.isPrimaryArtwork,

      getMatchableNames: (artwork, nativeGetMatchableNames) =>
        nativeGetMatchableNames(artwork.thing),

      getMatchableDirectories: (artwork, nativeGetMatchableDirectories) =>
        nativeGetMatchableDirectories(artwork.thing),
    },

    trackArtwork: {
      [Thing.findThisThingOnly]: false,

      referenceTypes: ['track'],

      bindTo: 'artworkData',

      include: (artwork) =>
        artwork.isArtwork &&
        artwork.thing.isTrack &&
        artwork.thingProperty === 'trackArtworks',

      getMatchableNames(artwork, nativeGetMatchableNames) {
        const trackNames = nativeGetMatchableNames(artwork.thing);
        const artworkLabel = artwork.label;

        const pairTrackArtworkNames =
          (artworkLabel
            ? trackNames.map(name => `${name} (${artworkLabel})`)
            : []);

        if (artwork.isPrimaryArtwork) {
          return [...trackNames, ...pairTrackArtworkNames];
        } else {
          return pairTrackArtworkNames;
        }
      },

      getMatchableDirectories(artwork, nativeGetMatchableDirectories) {
        const trackDirectories = nativeGetMatchableDirectories(artwork.thing);
        const artworkDirectory = artwork.unqualifiedDirectory;

        const pairTrackArtworkDirectories =
          (artworkDirectory
            ? trackDirectories.map(directory => directory + '/' + artworkDirectory)
            : []);

        // Note that this is completely unconditional on whether the artwork
        // is the track's primary artwork. It's actually possible for secondary
        // artworks to not have an unqualified directory, in which case THOSE
        // are the ones matched by the `track:` reference...
        if (artworkDirectory) {
          return pairTrackArtworkDirectories;
        } else {
          return trackDirectories;
        }
      },
    },
  };

  static [Thing.reverseSpecs] = {
    tracksWhichReference: {
      bindTo: 'trackData',

      referencing: track =>
        (track.isMainRelease &&
         track.showInReferenceLists
          ? [track]
          : []),

      referenced: track => track.referencedTracks,
    },

    tracksWhichSample: {
      bindTo: 'trackData',

      referencing: track =>
        (track.isMainRelease &&
         track.showInReferenceLists
          ? [track]
          : []),

      referenced: track => track.sampledTracks,
    },

    // TODO: see note above about motif connection inheritence
    // no idea why this is coded based on. connectionData
    // except to be spicy I guess
    tracksWhichFeatureMotif: {
      bindTo: 'connectionData',

      include: (connection, {FeaturedMotifConnection}) =>
        connection instanceof FeaturedMotifConnection,

      referencing: connection => [connection],
      referenced: connection => [connection.motif],
    },

    tracksWhoseArtworksFeature: {
      bindTo: 'trackData',

      referencing: track => [track],
      referenced: track => track.artTags,
    },

    tracksWhoseOwnGroupsInclude: {
      bindTo: 'trackData',

      referencing: track => [track],
      referenced: track => track.ownGroups,
    },

    trackArtistContributionsBy:
      soupyReverse.contributionsBy('trackData', 'artistContribs'),

    trackContributorContributionsBy:
      soupyReverse.contributionsBy('trackData', 'contributorContribs'),

    trackCoverArtistContributionsBy:
      soupyReverse.artworkContributionsBy('trackData', 'trackArtworks'),

    tracksWithCommentaryBy: {
      bindTo: 'trackData',

      referencing: track => [track],
      referenced: track => track.commentatorArtists,
    },

    tracksWhichAreSecondaryReleasesOf: {
      bindTo: 'trackData',

      referencing: track => track.isSecondaryRelease ? [track] : [],
      referenced: track => [track.mainReleaseTrack],
    },
  };

  getOwnAdditionalFilePath(file, filename) {
    if (!this.album) return null;

    return this.album.getOwnAdditionalFilePath(file, filename);
  }

  getOwnArtworkPath(artwork) {
    if (!this.album) return null;

    const ext = artwork.fileExtension;
    const basename =
      (artwork.unqualifiedDirectory
        ? this.directoryWithinAlbum + '-' + artwork.unqualifiedDirectory
        : this.directoryWithinAlbum);

    return this.album.getAlbumArtPath(`${basename}.${ext}`);
  }

  getOwnMusicVideoCoverPath(musicVideo) {
    if (!this.album) return null;
    if (!musicVideo.unqualifiedDirectory) return null;

    const isSingleFirstTrack =
      this.album.style === 'single' &&
      this.album.tracks[0] === this;

    const trackPrefix =
      (isSingleFirstTrack
        ? ''
        : this.directoryWithinAlbum + '-');

    const filename =
      trackPrefix +
      musicVideo.unqualifiedDirectory +
      `.${musicVideo.coverArtFileExtension}`;

    return this.album.getAlbumArtPath(filename);
  }

  countOwnContributionInContributionTotals(contrib) {
    if (!this.countInArtistTotals) {
      return false;
    }

    if (this.isSecondaryRelease) {
      const correspondingContrib =
        this.getCorrespondingMainReleaseContrib(contrib);

      if (correspondingContrib) {
        return false;
      }
    }

    return true;
  }

  countOwnContributionInDurationTotals(contrib) {
    if (!this.countInArtistTotals) {
      return false;
    }

    if (this.isSecondaryRelease) {
      const correspondingContrib =
        this.getCorrespondingMainReleaseContrib(contrib);

      if (correspondingContrib) {
        return false;
      }
    }

    return true;
  }

  getCorrespondingMainReleaseContrib(contrib) {
    if (!this.isSecondaryRelease) return null;

    const filterMatchingContrib = c =>
      c.artist === contrib.artist &&
      c.annotation === contrib.annotation;

    const myList =
      this[contrib.thingProperty]
        .filter(filterMatchingContrib);

    const mainList =
      this.mainReleaseTrack[contrib.thingProperty]
        .filter(filterMatchingContrib);

    const index = myList.indexOf(contrib);

    if (index === -1) {
      const key = contrib.thingProperty;
      throw new Error(`Couldn't find contribution in track's own ${key}`);
    }

    return mainList.at(index) ?? null;
  }

  [inspect.custom](depth) {
    const parts = [];

    parts.push(Thing.prototype[inspect.custom].apply(this));

    if (CacheableObject.getUpdateValue(this, 'mainRelease')) {
      parts.unshift(`${colors.yellow('[secrelease]')} `);
    }

    let album;

    if (depth >= 0) {
      album = this.album;
    }

    if (album) {
      const albumName = album.name;
      const albumIndex = album.tracks.indexOf(this);
      const trackNum =
        (albumIndex === -1
          ? 'indeterminate position'
          : `#${albumIndex + 1}`);
      parts.push(` (${colors.yellow(trackNum)} in ${colors.green(albumName)})`);
    }

    return parts.join('');
  }
}
