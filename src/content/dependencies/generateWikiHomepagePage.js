export default {
  sprawl: ({wikiInfo}) => ({
    wikiName:
      wikiInfo.name,

    canonicalBase:
      wikiInfo.canonicalBase,

    enableNews:
      wikiInfo.enableNews,
  }),

  relations: (relation, sprawl, homepageLayout) => ({
    layout:
      relation('generatePageLayout'),

    banner:
      relation('generateWikiBanner'),

    bannerStyle:
      relation('generateWikiBannerStyleTag'),

    sidebar:
      relation('generatePageSidebar'),

    customSidebarBox:
      relation('generatePageSidebarBox'),

    customSidebarContent:
      relation('transformContent', homepageLayout.sidebarContent),

    newsSidebarBox:
      (sprawl.enableNews
        ? relation('generateWikiHomepageNewsBox')
        : null),

    customNavLinkContents:
      homepageLayout.navbarLinks
        .map(content => relation('transformContent', content)),

    updateNavLinks:
      relation('generateWikiHomepageNavUpdateLinks'),

    sections:
      homepageLayout.sections
        .map(section => relation('generateWikiHomepageSection', section)),
  }),

  data: (sprawl) => ({
    wikiName:
      sprawl.wikiName,

    canonicalBase:
      sprawl.canonicalBase,
  }),

  generate: (data, relations, {html}) =>
    relations.layout.slots({
      title: data.wikiName,
      showWikiNameInTitle: false,
      wallpaper: 'meta',

      styleTags: [relations.bannerStyle],

      metaTags: [
        data.canonicalBase &&
          html.tag('script', {type: 'application/ld+json'},
            `{\n` +
            `  "@context": "https://schema.org",\n` +
            `  "@type": "WebSite",\n` +
            `  "name": ${JSON.stringify(data.wikiName)},\n` +
            `  "url": ${JSON.stringify(data.canonicalBase)}\n` +
            `}`),
      ],

      mainClasses: ['top-index'],
      headingMode: 'static',

      mainContent: [
        relations.sections,
      ],

      leftSidebar:
        relations.sidebar.slots({
          wide: true,

          boxes: [
            relations.customSidebarBox.slots({
              attributes: {class: 'custom-content-sidebar-box'},
              hideForNarrowLayout: false,

              content:
                relations.customSidebarContent
                  .slot('mode', 'multiline'),
            }),

            relations.newsSidebarBox,
          ],
        }),

      navLinkStyle: 'index',
      navLinks: [
        {auto: 'home', current: true},

        ...
          relations.customNavLinkContents.map(content => ({
            html:
              content.slots({
                mode: 'single-link',
                preferShortLinkNames: true,
              }),
          })),
      ],

      navRightEndContent:
        relations.updateNavLinks,

      banner: relations.banner,
      bannerPosition: 'top',
    }),
};
