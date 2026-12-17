export default {
  relations: (relation, contribution) => ({
    artistLink:
      relation('linkArtist', contribution.artist),

    textWithTooltip:
      relation('generateTextWithTooltip'),

    tooltip:
      relation('generateContributionTooltip', contribution),
  }),

  data: (contribution) => ({
    artistText: contribution.artistText,
    annotationParts: contribution.annotationParts,
    urls: contribution.artist.urls,
  }),

  slots: {
    content: {type: 'html', mutable: false},

    showAnnotation: {type: 'boolean', default: false},
    showMainName: {type: 'boolean', default: false},
    showExternalLinks: {type: 'boolean', default: false},
    showChronology: {type: 'boolean', default: false},

    preventWrapping: {type: 'boolean', default: false},
    preventTooltip: {type: 'boolean', default: false},

    chronologyKind: {type: 'string'},
  },

  generate: (data, relations, slots, {html, language}) =>
    html.tag('span', {class: 'contribution'},
      {[html.noEdgeWhitespace]: true},

      slots.preventWrapping &&
        {class: 'nowrap'},

      language.encapsulate('misc.artistLink', workingCapsule => {
        const workingOptions = {};

        if (!html.isBlank(slots.content)) {
          relations.artistLink.setSlot('content', slots.content);
        }

        // Filling slots early is necessary to actually give the tooltip
        // content. Otherwise, the coming-up html.isBlank() always reports
        // the tooltip as blank!
        relations.tooltip.setSlots({
          showMainName: slots.showMainName,
          showExternalLinks: slots.showExternalLinks,
          showChronology: slots.showChronology,
          chronologyKind: slots.chronologyKind,
        });

        if (data.artistText) {
          relations.artistLink.setSlots({
            content: language.sanitize(data.artistText),
          });
        }

        workingOptions.artist =
          (html.isBlank(relations.tooltip) || slots.preventTooltip
            ? relations.artistLink
            : relations.textWithTooltip.slots({
                customInteractionCue: true,

                text:
                  relations.artistLink.slots({
                    attributes: {class: 'text-with-tooltip-interaction-cue'},
                  }),

                tooltip:
                  relations.tooltip,
              }));

        const annotation =
          language.formatUnitList(data.annotationParts);

        if (slots.showAnnotation && !html.isBlank(annotation)) {
          workingCapsule += '.withContribution';
          workingOptions.contrib = annotation;
        }

        return language.formatString(workingCapsule, workingOptions);
      })),
};
