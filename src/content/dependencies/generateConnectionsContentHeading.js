export default {
  relations: (relation, _thing) => ({
    contentHeading:
      relation('generateContentHeading'),
  }),

  data: (thing) => ({
    name: thing.name,
    nameStyle: thing.nameStyle,
    shortName: thing.shortName ?? thing.nameShort ?? null,
  }),

  slots: {
    attributes: {type: 'attributes', mutable: false},
    string: {type: 'string'},
    nameSlot: {type: 'string'},

    italicize: {type: 'boolean', default: false},
  },

  generate(data, relations, slots, {html, language}) {
    const nameText =
      (data.nameStyle === 'long'
        ? (data.shortName === data.name
            ? null
            : data.shortName)
     : data.nameStyle === 'utility' ||
       data.nameStyle === 'unofficial' ||
       data.nameStyle === 'unofficial localization'
        ? null
        : data.name);

    const namePart =
      (slots.italicize && nameText
        ? html.tag('i', language.sanitize(nameText))
     : nameText
        ? language.sanitize(nameText)
        : null);

    const title =
      (namePart
        ? language.$(slots.string, {[slots.nameSlot]: namePart})
        : language.$(slots.string, 'withoutName'));

    const stickyTitle =
      language.$(slots.string, 'sticky');

    return relations.contentHeading.slots({
      attributes: slots.attributes,
      title,
      stickyTitle,
    });
  },
};
