import * as abcRenderModule from './abc-render.js';
import * as additionalNamesBoxModule from './additional-names-box.js';
import * as albumCommentarySidebarModule from './album-commentary-sidebar.js';
import * as artTagGalleryFilterModule from './art-tag-gallery-filter.js';
import * as artTagNetworkModule from './art-tag-network.js';
import * as artistExternalLinkTooltipModule from './artist-external-link-tooltip.js';
import * as artistRollingWindowModule from './artist-rolling-window.js';
import * as datetimestampTooltipModule from './datetimestamp-tooltip.js';
import * as draggedLinkModule from './dragged-link.js';
import * as galleryStyleSelectorModule from './gallery-style-selector.js';
import * as groupContributionsTableModule from './group-contributions-table.js';
import * as hashLinkModule from './hash-link.js';
import * as hoverableTooltipModule from './hoverable-tooltip.js';
import * as imageOverlayModule from './image-overlay.js';
import * as intrapageDotSwitcherModule from './intrapage-dot-switcher.js';
import * as liveMousePositionModule from './live-mouse-position.js';
import * as memorableDetailsModule from './memorable-details.js';
import * as quickDescriptionModule from './quick-description.js';
import * as randomizedCarouselModule from './randomized-carousel.js';
import * as revealAllGridControlModule from './reveal-all-grid-control.js';
import * as scriptedLinkModule from './scripted-link.js';
import * as showMoreLessSwitcherModule from './show-more-less-switcher.js';
import * as sidebarSearchModule from './sidebar-search.js';
import * as stickyHeadingModule from './sticky-heading.js';
import * as textWithTooltipModule from './text-with-tooltip.js';
import * as wikiSearchModule from './wiki-search.js';

export const modules = [
  // must be earlier than hoverableTooltipModule
  abcRenderModule,

  // order agnostic, as far as we know or are fortunate
  additionalNamesBoxModule,
  albumCommentarySidebarModule,
  artTagGalleryFilterModule,
  artTagNetworkModule,
  artistExternalLinkTooltipModule,
  artistRollingWindowModule,
  datetimestampTooltipModule,
  draggedLinkModule,
  galleryStyleSelectorModule,
  groupContributionsTableModule,
  hashLinkModule,
  hoverableTooltipModule,
  imageOverlayModule,
  intrapageDotSwitcherModule,
  liveMousePositionModule,
  memorableDetailsModule,
  quickDescriptionModule,
  randomizedCarouselModule,
  revealAllGridControlModule,
  scriptedLinkModule,
  showMoreLessSwitcherModule,
  sidebarSearchModule,
  stickyHeadingModule,
  textWithTooltipModule,
  wikiSearchModule,
];

const clientInfo = window.hsmusicClientInfo = Object.create(null);

// These steps are always run in the listed order, on page load.
// So for example, all modules' getPageReferences steps are evaluated, then
// all modules' addInternalListeners steps are evaluated, and so on.
const setupSteps = {
  bindSessionStorage: [],
  getPageReferences: [],
  addInternalListeners: [],
  mutatePageContent: [],
  initializeState: [],
  addPageListeners: [],
};

// These steps are run only on certain triggers. Those are global events,
// so all modules (which specify that step) respond in sequence.
const situationalSteps = {
  /* There's none yet... sorry... */
};

const stepInfoSymbol = Symbol();

const boundSessionStorage =
  window.hsmusicBoundSessionStorage =
  Object.create(null);

const getSessionStorageSpecAndDefaultValue = (entry) => {
  if (typeof entry === 'object' && entry !== null) {
    return {
      spec: entry,
      defaultValue: entry.default ?? null,
    };
  } else {
    return {
      spec: null,
      defaultValue: entry,
    };
  }
};

const getFormatReadWriteForSessionStorageSpec = (spec) => {
  if (spec && spec.type) {
    switch (spec.type) {
      case 'number':
        return {
          formatRead: parseFloat,
          formatWrite: String,
        };

      case 'boolean':
        return {
          formatRead: value => value === 'true' ? true : false,
          formatWrite: String,
        };

      case 'string':
        return {
          formatRead: String,
          formatWrite: String,
        };

      case 'json':
        return {
          formatRead: JSON.parse,
          formatWrite: JSON.stringify,
        };

      default:
        throw new Error(`Unknown type for session storage spec "${spec.type}"`);
    }
  } else {
    return {
      formatRead: value => value,
      formatWrite: value => value,
    };
  }
};

for (const module of modules) {
  const {info} = module;

  if (!info) {
    throw new Error(`Module missing info`);
  }

  const {id: infoKey} = info;

  if (!infoKey) {
    throw new Error(`Module info missing id: ` + JSON.stringify(info));
  }

  clientInfo[infoKey] = info;

  for (const obj of [
    info,
    info.state,
    info.settings,
    info.event,
  ]) {
    if (!obj) continue;

    if (obj !== info) {
      obj[Symbol.for('hsmusic.clientInfo')] = info;
    }

    Object.preventExtensions(obj);
  }

  if (info.session) {
    const sessionSpecs = info.session;

    let disconnectSessionStorage = false;
    let restoreWrittenValues = {};

    info.session = {};

    for (const [key, entry] of Object.entries(sessionSpecs)) {
      const {spec, defaultValue} = getSessionStorageSpecAndDefaultValue(entry);
      const {formatRead, formatWrite} = getFormatReadWriteForSessionStorageSpec(spec);

      let getMaxLength =
        (spec === null
          ? () => Infinity
       : typeof spec.maxLength === 'function'
          ? (info.settings
              ? () => spec.maxLength(info.settings)
              : () => spec.maxLength())
          : () => spec.maxLength);

      const storageKey = `hsmusic.${infoKey}.${key}`;

      // There are two storage systems besides actual session storage in play.
      //
      // "Fallback" is for if session storage is not available, which may
      // suddenly become the case, i.e. access is temporarily revoked or fails.
      // The fallback value is controlled completely internally i.e. in this
      // infrastructure, in this lexical scope.
      //
      // "Bound" is for if the value kept in session storage was saved to
      // the page when the page was initially loaded, rather than a living
      // window on session storage (which may be affected by pages later in
      // the history stack). Whether or not bound storage is in effect is
      // controlled at page load (of course), by each module's own logic.
      //
      // Asterisk: Bound storage can't work miracles and if the page is
      // actually deloaded with its JavaScript state discarded, the bound
      // values are lost, even if the browser recreates on-page form state.

      let fallbackValue = defaultValue;
      let boundValue = undefined;

      const updateBoundValue = (givenValue = undefined) => {
        if (givenValue === undefined) {
          boundValue = boundSessionStorage[infoKey]?.[key];
        } else {
          if (
            infoKey in boundSessionStorage &&
            key in boundSessionStorage[infoKey]
          ) {
            boundSessionStorage[infoKey][key] = givenValue;
          }
        }
      };

      Object.defineProperty(info.session, key, {
        get: () => {
          updateBoundValue();

          let value;
          if (boundValue !== undefined) {
            value = boundValue ?? defaultValue;
          } else if (disconnectSessionStorage) {
            value = fallbackValue;
          } else try {
            value = sessionStorage.getItem(storageKey) ?? defaultValue;
          } catch (error) {
            if (error instanceof DOMException) {
              value = fallbackValue;
            } else {
              throw error;
            }
          }

          if (value === null) {
            return null;
          }

          return formatRead(value);
        },

        set: (value) => {
          if (value !== null && value !== '') {
            value = formatWrite(value);
          }

          if (value === null) {
            value = '';
          }

          let sessionOperation;
          if (value === '') {
            fallbackValue = null;
            updateBoundValue(null);
            sessionOperation = () => {
              sessionStorage.removeItem(storageKey);
            };
          } else {
            fallbackValue = value;
            updateBoundValue(value);
            sessionOperation = () => {
              sessionStorage.setItem(storageKey, value);
            };
          }

          const maxLength = getMaxLength();
          if (!disconnectSessionStorage && value.length > maxLength) {
            disconnectSessionStorage = true;
            console.warn(
              `Requested to set session storage ${storageKey} ` +
              `beyond maximum length ${maxLength}, ` +
              `disconnecting ${infoKey} from storage and only saving to memory.`);
            console.trace();

            try {
              for (const [storageKey, oldValue] of Object.entries(restoreWrittenValues)) {
                if (oldValue === null) {
                  sessionStorage.removeItem(storageKey);
                } else {
                  sessionStorage.setItem(storageKey, oldValue);
                }
              }
            } catch {
              if (!(error instanceof DOMException)) {
                throw error;
              }
            }
          }

          if (disconnectSessionStorage) {
            return;
          }

          try {
            if (storageKey in restoreWrittenValues) {
              sessionOperation();
            } else {
              const oldValue = sessionStorage.getItem(storageKey);
              sessionOperation();
              restoreWrittenValues[storageKey] = oldValue;
            }
          } catch (error) {
            if (!(error instanceof DOMException)) {
              throw error;
            }
          }
        },
      });

      const clearOnHomepage =
        spec.clearOnHomepage ?? true;

      if (
        clearOnHomepage &&
        document.documentElement.dataset.urlKey === 'localized.home'
      ) {
        info.session[key] = null;
      }
    }

    Object.preventExtensions(info.session);
  }

  for (const stepsObject of [setupSteps, situationalSteps]) {
    for (const key of Object.keys(stepsObject)) {
      if (Object.hasOwn(module, key)) {
        const fn = module[key];

        fn[stepInfoSymbol] = info;

        Object.defineProperty(fn, 'name', {
          value: `${infoKey}/${fn.name}`,
        });

        stepsObject[key].push(fn);
      }
    }
  }
}

window.addEventListener('pageshow', domEvent => {
  if (!domEvent.persisted) {
    return;
  }

  // As of testing in August 2026, Safari and Chrome both reflect the current
  // actual state of sessionStorage, which is associated with the tab and not
  // the page ('s state as recorded in bfcache/memory). So for those browsers
  // we can just check where boundSessionStorage differs and write that.
  //
  // Firefox on the other hand reveals the actual state of sessionStorage
  // at the time the page was cached, but it's a fake: the values presented
  // don't refelct what will be carried through in a following navigation.
  //
  // It's slower (more session storage ops) but not otherwise an issue to
  // brashly enter ALL of boundSessionStorage on top of whatever's inside
  // the (apparent) real sessionStorage, so right now that's the approach
  // we take, across all browsers.
  //
  const onlyApplyDifference = false;

  if (onlyApplyDifference) {
    const difference = {};
    try {
      for (const [infoKey, entries] of Object.entries(boundSessionStorage)) {
        for (const [key, boundValue] of Object.entries(entries)) {
          const spec = clientInfo[infoKey].session[key];
          const {formatWrite} = getFormatReadWriteForSessionStorageSpec(spec);
          const desiredValue = formatWrite(boundValue);

          const storageKey = `hsmusic.${infoKey}.${key}`;
          if (sessionStorage.getItem(storageKey) !== desiredValue) {
            difference[storageKey] = desiredValue;
          }
        }
      }
    } catch (error) {
      if (error instanceof DOMException) {
        return;
      } else {
        throw error;
      }
    }

    if (Object.keys(difference).length) {
      console.debug(`Restoring page-bound session storage: (difference only)`, difference);
      try {
        for (const [storageKey, desiredValue] of Object.entries(difference)) {
          if (desiredValue === null) {
            sessionStorage.removeItem(storageKey);
          } else {
            sessionStorage.setItem(storageKey, desiredValue);
          }
        }
      } catch (error) {
        if (error instanceof DOMException) {
          console.warn(`Failed to restore page-bound session storage`, error);
        } else {
          throw error;
        }
      }
    }
  } else if (Object.keys(boundSessionStorage).length) {
    try {
      for (const [infoKey, entries] of Object.entries(boundSessionStorage)) {
        for (const [key, boundValue] of Object.entries(entries)) {
          const spec = clientInfo[infoKey].session[key];
          const {formatWrite} = getFormatReadWriteForSessionStorageSpec(spec);
          const desiredValue = formatWrite(boundValue);

          const storageKey = `hsmusic.${infoKey}.${key}`;

          if (desiredValue === null) {
            sessionStorage.removeItem(storageKey);
          } else {
            // Firefox is being a real pain and basically giving us a window
            // into what it thinks the session storage was at the time, only
            // it's not ACTUALLY going to carry that session storage through
            // to the next tab (that's kind of the whole thing we're trying
            // to address here!). Firefox won't store the value that BELONGS
            // there since it thinks that value is ALREADY there, so first
            // remove it, then add it. Fortunately this works synchronously,
            // no need for setTimeout shenanigans.
            sessionStorage.removeItem(storageKey);
            sessionStorage.setItem(storageKey, desiredValue);
          }
        }
      }
    } catch (error) {
      if (error instanceof DOMException) {
        return;
      } else {
        throw error;
      }
    }

    console.debug(`Restored page-bound session storage: (the whole thing)`, boundSessionStorage);
  }
});

function evaluateBindSessionStorageStep(bindSessionStorage) {
  const {id: infoKey, session: moduleExposedSessionObject} =
    bindSessionStorage[stepInfoSymbol];

  const generator = bindSessionStorage();

  let lastBoundValue;
  while (true) {
    const generatorResult = generator.next(lastBoundValue);
    if (generatorResult.done) break;

    const key = generatorResult.value;
    const storageKey = `hsmusic.${infoKey}.${key}`;

    let value = undefined;
    try {
      value = sessionStorage.getItem(storageKey);
    } catch (error) {
      if (!(error instanceof DOMException)) {
        throw error;
      }
    }

    if (value === undefined) {
      // This effectively gets the default value.
      value = moduleExposedSessionObject[key];
    }

    boundSessionStorage[infoKey] ??= Object.create(null);
    boundSessionStorage[infoKey][key] = value;

    lastBoundValue = value;
  }
}

function evaluateStep(stepsObject, key) {
  for (const step of stepsObject[key]) {
    try {
      if (key === 'bindSessionStorage') {
        evaluateBindSessionStorageStep(step);
      } else {
        step();
      }
    } catch (error) {
      console.error(`During ${key}, failed to run ${step.name}`);
      console.error(error);
    }
  }
}

for (const key of Object.keys(setupSteps)) {
  evaluateStep(setupSteps, key);
}
