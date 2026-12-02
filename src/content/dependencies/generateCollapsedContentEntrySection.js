export default {
  relations: (relation, entries) => ({
    contentHeading:
      relation('generateContentHeading'),

    entries:
      entries
        .map(entry => relation('generateContentEntry', entry)),
  }),

  slots: {
    id: {type: 'string'},
    string: {type: 'string'},
  },

  generate: (relations, slots, {html, language}) =>
    html.tag('details',
      {[html.onlyIfContent]: true},

      slots.id && [
        {class: 'memorable'},
        {'data-memorable-id': slots.id},
      ],

      // The string slot is totally expected, but like... this element can get
      // tested for blankness before slots are actually provided.
      slots.string &&
        relations.contentHeading.slots({
          attributes: [
            slots.id && {id: slots.id},
          ],

          tag: 'summary',
          title: language.$(slots.string),
        }),

      relations.entries),
};
