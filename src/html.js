// Some really, really simple functions for formatting HTML content.

import {inspect} from 'node:util';

import striptags from 'striptags';

import {decorateErrorWithIndex, withAggregate} from '#aggregate';
import {colors} from '#cli';
import {empty, transposeArrays, typeAppearance, unique} from '#sugar';
import * as commonValidators from '#validators';

const {
  anyOf,
  is,
  isArray,
  isBoolean,
  isNumber,
  isString,
  isSymbol,
  looseArrayOf,
  validateAllPropertyValues,
  validateArrayItems,
  validateInstanceOf,
} = commonValidators;

// COMPREHENSIVE!
// https://html.spec.whatwg.org/multipage/syntax.html#void-elements
export const selfClosingTags = [
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
];

// Every element under:
// https://html.spec.whatwg.org/multipage/text-level-semantics.html
export const textLevelSemanticTags = [
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'br',
  'cite',
  'code',
  'data',
  'dfn',
  'em',
  'i',
  'kbd',
  'mark',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
];

// Not so comprehensive!!
export const attributeSpec = {
  'class': {
    arraylike: true,
    join: ' ',
    unique: true,
  },

  'style': {
    arraylike: true,
    join: '; ',
  },
};

let disabledSlotValidation = false;
let disabledTagTracing = false;

export function disableSlotValidation() {
  disabledSlotValidation = true;
}

export function disableTagTracing() {
  disabledTagTracing = true;
}

// Pass to tag() as an attributes key to make tag() return a 8lank tag if the
// provided content is empty. Useful for when you'll only 8e showing an element
// according to the presence of content that would 8elong there.
export const onlyIfContent = Symbol();

// Pass to tag() as an attributes key to make tag() return a blank tag if
// this tag doesn't get shown beside any siblings! (I.e, siblings who don't
// also have the [html.onlyIfSiblings] attribute.) Since they'd just be blank,
// tags with [html.onlyIfSiblings] never make the difference in counting as
// content for [html.onlyIfContent]. Useful for <summary> and such.
export const onlyIfSiblings = Symbol();

// Pass to tag() as an attributes key to make children be joined together by the
// provided string. This is handy, for example, for joining lines by <br> tags,
// or putting some other divider between each child. Note this will only have an
// effect if the tag content is passed as an array of children and not a single
// string.
export const joinChildren = Symbol();

// Pass to tag() as an attributes key to prevent additional whitespace from
// being added to the inner start and end of the tag's content - basically,
// ensuring that the start of the content begins immediately after the ">"
// ending the opening tag, and ends immediately before the "<" at the start of
// the closing tag. This has effect when a single child spans multiple lines,
// or when there are multiple children.
export const noEdgeWhitespace = Symbol();

// Pass as a value on an object-shaped set of attributes to indicate that it's
// always, absolutely, no matter what, a valid attribute addition. It will be
// completely exempt from validation, which may provide a significant speed
// boost IF THIS OPERATION IS REPEATED MANY TENS OF THOUSANDS OF TIMES.
// Basically, don't use this unless you're 1) providing a constant set of
// attributes, and 2) writing a very basic building block which loads of other
// content will build off of!
export const blessAttributes = Symbol();

// Don't pass this directly, use html.metatag('blockwrap') instead.
// Causes *following* content (past the metatag) to be placed inside a span
// which is styled 'inline-block', which ensures that the words inside the
// metatag all stay together, line-breaking only if needed, and following
// text is displayed immediately after the last character of the last line of
// the metatag (provided there's room on that line for the following word or
// character).
export const blockwrap = Symbol();

// Don't pass this directly, use html.metatag('chunkwrap') instead.
// Causes *contained* content to be split by the metatag's "split" attribute,
// and each chunk to be considered its own unit for word wrapping. All these
// units are *not* wrapped in any containing element, so only the chunks are
// considered wrappable units, not the entire element!
export const chunkwrap = Symbol();

// Don't pass this directly, use html.metatag('breakout') instead.
// Causes *contained* content to be excluded from any *containing* metatag
// to do with special line breaking, i.e. blockwrap or chunkwrap, regardless
// the hierarchical distance. Practically, that means momentarily concluding
// the containing metatag's behavior wherever it operates, then starting more
// or less anew, so the metatag still applies to any following content.
export const breakout = Symbol();

// Don't pass this directly, use html.metatag('imaginary-sibling') instead.
// A tag without any content, which is completely ignored when serializing,
// but makes siblings with [onlyIfSiblings] feel less shy and show up on
// their own, even without a non-blank (and non-onlyIfSiblings) sibling.
export const imaginarySibling = Symbol();

// Recursive helper function for isBlank, which basically flattens an array
// and returns as soon as it finds any content - a non-blank case - and doesn't
// traverse templates of its own accord. If it doesn't find directly non-blank
// content nor any templates, it returns true; if it saw templates, but no
// other content, then those templates are returned in a flat array, to be
// traversed externally.
function isBlankArrayHelper(content) {
  // First look for string items. These are the easiest to
  // test blankness.

  const nonStringContent = [];

  for (const item of content) {
    if (typeof item === 'string') {
      if (item.length > 0) {
        return false;
      }
    } else {
      nonStringContent.push(item);
    }
  }

  // Analyze the content more closely. Put arrays (and
  // content of tags marked onlyIfContent) into one array,
  // and templates into another. And if there's anything
  // else, that's a non-blank condition we'll detect now.
  // We'll flat-out skip items marked onlyIfSiblings,
  // since they could never count as content alone
  // (some other item will have to count).

  const arrayContent = [];
  const templateContent = [];

  for (const item of nonStringContent) {
    if (item instanceof Tag) {
      if (item.onlyIfSiblings) {
        continue;
      } else if (item.onlyIfContent || item.contentOnly) {
        arrayContent.push(item.content);
      } else {
        return false;
      }
    } else if (Array.isArray(item)) {
      arrayContent.push(item);
    } else if (item instanceof Template) {
      templateContent.push(item);
    } else {
      return false;
    }
  }

  // Iterate over arrays and tag content recursively.
  // The result will always be true/false (blank or not),
  // or an array of templates. Defer accessing templates
  // until later - we'll check on them from the outside
  // end only if nothing else matches.

  for (const item of arrayContent) {
    const result = isBlankArrayHelper(item);
    if (result === false) {
      return false;
    } else if (Array.isArray(result)) {
      templateContent.push(...result);
    }
  }

  // Return templates, if there are any. We don't actually
  // handle the base case of evaluating these templates
  // inside this recursive function - the topmost caller
  // will handle that.

  if (!empty(templateContent)) {
    return templateContent;
  }

  // If there weren't any templates found (as direct or
  // indirect descendants), then we're good to go!
  // This content is definitely blank.

  return true;
}

// Checks if the content provided would be represented as nothing if included
// on a page. This can be used on its own, and is the underlying "interface"
// layer for specific classes' `blank` getters, so its definition and usage
// tend to be recursive.
//
// Note that this shouldn't be used to infer anything about non-content values
// (e.g. attributes) - it's only suited for actual page content.
export function isBlank(content) {
  if (typeof content === 'string') {
    return content.length === 0;
  }

  if (content instanceof Tag || content instanceof Template) {
    return content.blank;
  }

  if (Array.isArray(content)) {
    const result = isBlankArrayHelper(content);

    // If the result is true or false, the helper came to
    // a conclusive decision on its own.
    if (typeof result === 'boolean') {
      return result;
    }

    // Otherwise, it couldn't immediately find any content,
    // but did come across templates that prospectively
    // could include content. These need to be checked too.
    // Check each of the templates one at a time.
    for (const template of result) {
      // Resolve the content all the way down to a tag -
      // if it's a template that returns another template,
      // that won't do, because we need to detect if its
      // final content is a tag marked onlyIfSiblings.
      const content = normalize(template);

      if (content instanceof Tag && content.onlyIfSiblings) {
        continue;
      }

      if (isBlank(content)) {
        continue;
      }

      return false;
    }

    // If none of the templates included content either,
    // then there really isn't any content to find in this
    // tree at all. It's blank!
    return true;
  }

  return false;
}

export function ifelse(options) {
  for (const option of options) {
    if (!isBlank(option)) return option;
  }

  return blank();
}

export const validators = {
  isBlank(value) {
    if (!isBlank(value)) {
      throw new TypeError(`Expected blank content`);
    }

    return true;
  },

  isTag(value) {
    return isTag(value);
  },

  isTemplate(value) {
    return isTemplate(value);
  },

  isHTML(value) {
    return isHTML(value);
  },

  isAttributes(value) {
    return isAttributesAdditionSinglet(value);
  },
};

export function blank(...args) {
  if (args.length) {
    throw new Error(`Passed arguments - did you mean isBlank() instead?`)
  }

  return [];
}

export function blankAttributes() {
  return new Attributes();
}

export function tag(tagName, ...args) {
  const lastArg = args.at(-1);

  const classifyList = list => {
    try {
      return list.map(classify);
    } catch (caughtError) {
      const which = (list === args ? `argument list` : `array inside argument list`);
      throw new Error(`Error classifying ${which}`, {cause: caughtError});
    }
  };

  const classify =
    decorateErrorWithIndex(value => {
      if (value === false || value === null || value === undefined) {
        return 'nothing';
      }

      if (Array.isArray(value)) {
        const itemsClassified = new Set(classifyList(value));
        itemsClassified.delete('nothing');

        switch (itemsClassified.size) {
          case 0: return 'nothing';
          case 1: return [...itemsClassified][0];
          default:
            throw new Error(`html.tag() can't accept an array of multiple types of arguments`);
        }
      }

      if (value instanceof Tag) {
        return 'content';
      }

      if (value instanceof Attributes) {
        return 'attributes';
      }

      if (value instanceof Template) {
        if (value.looksLikeAttributes) {
          return 'attributes';
        } else {
          return 'content';
        }
      }

      // Not null and not an array, at this point.
      if (typeof value === 'object') {
        return 'attributes';
      }

      return 'content';
    });

  const argsClassified = classifyList(args);

  const firstContentIndex = argsClassified.indexOf('content');
  const lastAttributesIndex = argsClassified.lastIndexOf('attributes');

  if (lastAttributesIndex > firstContentIndex && firstContentIndex !== -1) {
    throw new Error(
      `Expected attributes not to follow content\n` +
      `Classified as: ${argsClassified.join(' ')}`);
  }

  const attributes =
    (lastAttributesIndex === -1
      ? null
   : firstContentIndex === args.length - 1
      ? args.slice(0, -1)
      : transposeArrays([args, argsClassified])
          .filter(([arg, classification]) => classification === 'attributes')
          .map(([arg]) => arg));

  const content =
    (firstContentIndex === -1
      ? null
   : firstContentIndex === args.length - 1
      ? args.at(-1)
      : transposeArrays([args, argsClassified])
          .filter(([arg, classification]) => classification === 'content')
          .map(([arg]) => arg));

  return new Tag(tagName, attributes, content);
}

export function tags(content, ...attributes) {
  return new Tag(null, attributes, content);
}

export function metatag(identifier, ...args) {
  let content;
  let opts = {};

  if (
    typeof args[0] === 'object' &&
    !(Array.isArray(args[0]) ||
      args[0] instanceof Tag ||
      args[0] instanceof Template)
  ) {
    opts = args[0];
    content = args[1];
  } else {
    content = args[0];
  }

  switch (identifier) {
    case 'blockwrap':
      return new Tag(null, {[blockwrap]: true}, content);

    case 'chunkwrap':
      return new Tag(null, {[chunkwrap]: true, ...opts}, content);

    case 'breakout':
      return new Tag(null, {[breakout]: true}, content);

    case 'imaginary-sibling':
      return new Tag(null, {[imaginarySibling]: true}, content);

    default:
      throw new Error(`Unknown metatag "${identifier}"`);
  }
}

export function normalize(content) {
  return Tag.normalize(content);
}

export function escape(string, {attribute = false} = {}) {
  // https://html.spec.whatwg.org/multipage/parsing.html#escapingString

  string = string
    .replaceAll('&', '&amp;')
    .replaceAll('\u00a0', '&nbsp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

  if (attribute) {
    string = string.replaceAll('"', '&quot;');
  }

  return string;
}

export function permit(string, adjustment) {
  if (typeof string === 'string') {
    if (string.length) {
      return new Tag(null, null, adjust(string, adjustment));
    } else {
      return blank();
    }
  } else if (string === null) {
    return blank();
  } else {
    throw new TypeError(`expected string or null`);
  }
}

export function adjust(string, {
  inline = false,
  strip = false,
} = {}) {
  // zalgo

  if (inline || strip) {
    string = string.replace(/<br\/?>/g, ' ');
  }

  if (strip) {
    string = striptags(string);
  }

  return string;
}

export class Tag {
  #tagName = '';
  #content = null;
  #attributes = null;

  #traceError = null;

  constructor(tagName, attributes, content) {
    this.tagName = tagName;
    this.attributes = attributes;
    this.content = content;

    if (!disabledTagTracing) {
      this.#traceError = new Error();
    }
  }

  clone() {
    return Reflect.construct(this.constructor, [
      this.tagName,
      this.attributes,
      this.content,
    ]);
  }

  set tagName(value) {
    if (value === undefined || value === null) {
      this.tagName = '';
      return;
    }

    if (typeof value !== 'string') {
      throw new Error(`Expected tagName to be a string`);
    }

    if (selfClosingTags.includes(value) && this.content.length) {
      throw new Error(`Tag <${value}> is self-closing but this tag has content`);
    }

    this.#tagName = value;
  }

  get tagName() {
    return this.#tagName;
  }

  set attributes(attributes) {
    if (attributes instanceof Attributes) {
      this.#attributes = attributes;
    } else {
      this.#attributes = new Attributes(attributes);
    }
  }

  get attributes() {
    if (this.#attributes === null) {
      this.attributes = {};
    }

    return this.#attributes;
  }

  set content(value) {
    const contentful =
      value !== null &&
      value !== undefined &&
      value &&
      (Array.isArray(value)
        ? !empty(value.filter(Boolean))
        : true);

    if (this.selfClosing && contentful) {
      throw new Error(`Tag <${this.tagName}> is self-closing but got content`);
    }

    if (this.imaginarySibling && contentful) {
      throw new Error(`html.metatag('imaginary-sibling') can't have content`);
    }

    const contentArray =
      (Array.isArray(value)
        ? value.flat(Infinity).filter(Boolean)
     : value
        ? [value]
        : []);

    if (this.chunkwrap) {
      if (contentArray.some(content => content?.blockwrap)) {
        throw new Error(`No support for blockwrap as a direct descendant of chunkwrap`);
      }
    }

    this.#content = contentArray;
    this.#content.toString = () => this.#stringifyContent();
    this.#content.toPlainText = () => this.#plainifyContent();
  }

  get content() {
    if (this.#content === null) {
      this.#content = [];
    }

    return this.#content;
  }

  get selfClosing() {
    if (this.tagName) {
      return selfClosingTags.includes(this.tagName);
    } else {
      return false;
    }
  }

  get blank() {
    // Tags don't have a reference to their parent, so this only evinces
    // something about this tag's own content or attributes. It does *not*
    // account for [html.onlyIfSiblings]!

    if (this.imaginarySibling) {
      return true;
    }

    if (this.onlyIfContent && isBlank(this.content)) {
      return true;
    }

    if (this.contentOnly && isBlank(this.content)) {
      return true;
    }

    return false;
  }

  get contentOnly() {
    if (this.tagName !== '') return false;
    if (this.chunkwrap) return true;
    if (!this.attributes.blank) return false;
    if (this.blockwrap) return false;
    return true;
  }

  #setAttributeFlag(attribute, value) {
    if (value) {
      this.attributes.set(attribute, true);
    } else {
      this.attributes.remove(attribute);
    }
  }

  #getAttributeFlag(attribute) {
    return !!this.attributes.get(attribute);
  }

  #setAttributeString(attribute, value) {
    // Note: This function accepts and records the empty string ('')
    // distinctly from null/undefined.

    if (value === undefined || value === null) {
      this.attributes.remove(attribute);
      return undefined;
    } else {
      this.attributes.set(attribute, String(value));
    }
  }

  #getAttributeString(attribute) {
    const value = this.attributes.get(attribute);

    if (value === undefined || value === null) {
      return undefined;
    } else {
      return String(value);
    }
  }

  #getAttributeRaw(attribute) {
    return this.attributes.get(attribute);
  }

  set onlyIfContent(value) {
    this.#setAttributeFlag(onlyIfContent, value);
  }

  get onlyIfContent() {
    return this.#getAttributeFlag(onlyIfContent);
  }

  set onlyIfSiblings(value) {
    this.#setAttributeFlag(onlyIfSiblings, value);
  }

  get onlyIfSiblings() {
    return this.#getAttributeFlag(onlyIfSiblings);
  }

  set joinChildren(value) {
    this.#setAttributeString(joinChildren, value);
  }

  get joinChildren() {
    // A chunkwrap - which serves as the top layer of a smush() when
    // stringifying that chunkwrap - is only meant to be an invisible
    // layer, so its own children are never specially joined.
    if (this.chunkwrap) {
      return '';
    }

    return this.#getAttributeString(joinChildren);
  }

  set noEdgeWhitespace(value) {
    this.#setAttributeFlag(noEdgeWhitespace, value);
  }

  get noEdgeWhitespace() {
    return this.#getAttributeFlag(noEdgeWhitespace);
  }

  set blockwrap(value) {
    this.#setAttributeFlag(blockwrap, value);
  }

  get blockwrap() {
    return this.#getAttributeFlag(blockwrap);
  }

  set chunkwrap(value) {
    this.#setAttributeFlag(chunkwrap, value);

    try {
      this.content = this.content;
    } catch (error) {
      this.#setAttributeFlag(chunkwrap, false);
      throw error;
    }
  }

  get chunkwrap() {
    return this.#getAttributeFlag(chunkwrap);
  }

  get breakout() {
    return this.#getAttributeFlag(breakout);
  }

  set breakout(value) {
    this.#setAttributeFlag(breakout, value);
  }

  set imaginarySibling(value) {
    this.#setAttributeFlag(imaginarySibling, value);

    try {
      this.content = this.content;
    } catch {
      this.#setAttributeFlag(imaginarySibling, false);
    }
  }

  get imaginarySibling() {
    return this.#getAttributeFlag(imaginarySibling);
  }

  toString() {
    if (this.onlyIfContent && isBlank(this.content)) {
      return '';
    }

    const attributesString = this.attributes.toString();
    const contentString = this.content.toString();

    if (!this.tagName) {
      return contentString;
    }

    const openTag = (attributesString
      ? `<${this.tagName} ${attributesString}>`
      : `<${this.tagName}>`);

    if (this.selfClosing) {
      return openTag;
    }

    const closeTag = `</${this.tagName}>`;

    if (!this.content.length) {
      return openTag + closeTag;
    }

    if (!contentString.includes('\n')) {
      return openTag + contentString + closeTag;
    }

    const parts = [
      openTag,
      contentString
        .split('\n')
        .map((line, i) =>
          (i === 0 && this.noEdgeWhitespace
            ? line
            : ' '.repeat(2) + line))
        .join('\n'),
      closeTag,
    ];

    return parts.join(
      (this.noEdgeWhitespace
        ? ''
        : '\n'));
  }

  toPlainText() {
    return this.content.toPlainText();
  }

  #getContentJoiner() {
    if (this.joinChildren === undefined) {
      return '\n';
    }

    if (this.joinChildren === '') {
      return '';
    }

    return `\n${this.joinChildren}\n`;
  }

  #stringifyContent() {
    if (this.selfClosing) {
      return '';
    }

    const joiner = this.#getContentJoiner();

    let blockwrapClosers = '';

    const chunkwrapSplitter =
      (this.chunkwrap
        ? this.#getAttributeRaw('split')
        : null);

    let insideOpenChunkwrapChunk = false;

    const contentItems =
      (this.chunkwrap
        ? smush(this).content
        : this.content);

    let content = this.#renderContentItems({
      from: '',
      items: contentItems,

      getItemContent: item => item.toString(),

      appendItemContent(content, itemContent, item) {
        // We can only place our own chunkwrap splits within text content -
        // we can't open a span and then close that span inside a tag that's
        // CONTAINED inside the very same span. So check for splits in text,
        // not in tags.
        const chunkwrapChunks =
          (typeof item === 'string' && chunkwrapSplitter
            ? Array.from(getChunkwrapChunks(itemContent, chunkwrapSplitter))
            : null);

        const itemIncludesChunkwrapSplit =
          (chunkwrapChunks
            ? chunkwrapChunks.length > 1
            : null);

        // However, we can detect chunkwraps contained *within* non-text
        // content, and adapt accordingly - by closing the current chunk and
        // "deferring" to the chunks contained within this item.
        const itemIncludesItsOwnChunkwrap =
          typeof item !== 'string' &&
          chunkwrapSplitter &&
          itemContent.includes('<span class="chunkwrap"');

        const itemIncludesBreakout =
          typeof item !== 'string' &&
          itemContent.includes(`<span class="breakout"`);

        if (content) {
          if (
            itemIncludesChunkwrapSplit && !insideOpenChunkwrapChunk ||
            itemIncludesItsOwnChunkwrap && !insideOpenChunkwrapChunk ||
            itemIncludesBreakout && chunkwrapSplitter && !insideOpenChunkwrapChunk
          ) {
            // The first time we see a chunkwrap splitter, backtrack and wrap
            // the content *so far* in a chunk. This will be treated just like
            // any other open chunkwrap, and closed after the first chunk of
            // this item! (That means the existing content is part of the same
            // chunk as the first chunk included in this content, which makes
            // sense, because that first chunk is really just more text that
            // precedes the first split.)
            content = `<span class="chunkwrap">` + content;
            insideOpenChunkwrapChunk = true;
          }

          content += joiner;
        } else if (itemIncludesChunkwrapSplit) {
          // We've encountered a chunkwrap split before any other content.
          // This means there's no content to wrap, no existing chunkwrap
          // to close, and no reason to add a joiner, but we *do* need to
          // enter a chunkwrap wrapper *now*, so the first chunk of this
          // item will be properly wrapped.
          content = `<span class="chunkwrap">`;
          insideOpenChunkwrapChunk = true;
        }

        // Blockwraps only apply if they actually contain some content whose
        // words should be kept together, so it's okay to put them beneath the
        // itemContent check. They also never apply at the very start of content,
        // because at that point there aren't any preceding words from which the
        // blockwrap would differentiate its content.
        if (item instanceof Tag && item.blockwrap && content) {
          content += `<span class="blockwrap">`;
          blockwrapClosers += `</span>`;
        }

        if (itemIncludesItsOwnChunkwrap || itemIncludesBreakout) {
          const trailingWhitespace = content.match(/\s*$/)?.[0];
          if (trailingWhitespace) {
            content = content.slice(0, -trailingWhitespace.length);
          }

          if (insideOpenChunkwrapChunk) {
            content += '</span>';
          } else if (blockwrapClosers) {
            content += blockwrapClosers;
            blockwrapClosers = '';
          }

          content += trailingWhitespace;
          content += itemContent;

          if (chunkwrapSplitter) {
            // Instate a new EVIL chunkwrap: it's not a chunkwrap chunk at all,
            // because it's treated as display: inline, but will be closed the
            // same as <span class="chunkwrap">, and can be detected in CSS.
            content += `<span class="chunkwrap chunkwrapnt">`;
            insideOpenChunkwrapChunk = true;
          }

          /* Bonus commentary re: above -
           * An item that item includes its own chunkwrap purposely causes
           * its last chunk to "grab" onto the following text out here.
           * The in-between stuff (up to the chunk we start next - if any)
           * isn't wrapped within a [display: inline-block] chunk at all,
           * instead splitting by natural language rules... which probably
           * isn't the right call, but it *is* the current approach without
           * introducing new external-attribute logic to handle real world
           * cases that just haven't come up yet. :pray:
           */
        } else if (itemIncludesChunkwrapSplit) {
          for (const [index, {chunk, following}] of chunkwrapChunks.entries()) {
            if (index === 0) {
              // The first chunk isn't actually a chunk all on its own, it's
              // text that should be appended to the previous chunk. We will
              // close this chunk as the first appended content as we process
              // the next chunk.
              content += chunk;
            } else {
              const followingWhitespace = following.match(/\s+$/) ?? '';
              const chunkWhitespace = chunk.match(/^\s+/) ?? '';

              if (followingWhitespace) {
                content += following.slice(0, -followingWhitespace.length);
              } else {
                content += following;
              }

              content += '</span>';

              content += followingWhitespace;
              content += chunkWhitespace;

              content += '<span class="chunkwrap">';

              if (chunkWhitespace) {
                content += chunk.slice(chunkWhitespace.length);
              } else {
                content += chunk;
              }
            }
          }
        } else {
          content += itemContent;
        }

        return content;
      },
    });

    if (!content.length) {
      return content;
    }

    if (chunkwrapSplitter) {
      if (insideOpenChunkwrapChunk) {
        content += '</span>';
      } else {
        // Since chunkwraps take responsibility for wrapping *away* from the
        // parent element, we generally always want there to be at least one
        // chunk that gets wrapped as a single unit. So if no chunkwrap has
        // been seen at all, just wrap everything in one now.
        content = `<span class="chunkwrap">${content}</span>`;
      }
    } else if (this.breakout) {
      content = `<span class="breakout">${content}</span>`;
    }

    content += blockwrapClosers;

    return content;
  }

  #plainifyContent() {
    // Doesn't play too nice with transformContent, because that function,
    // working with the Marked library to process markdown, returns a mix of
    // raw HTML strings and actual tags - this function only makes nice line
    // breaks out of actual tags.

    if (this.selfClosing) {
      return '';
    }

    let joiner = this.#getContentJoiner();

    if (joiner instanceof Tag && joiner.tagName === 'br') {
      joiner = '\n';
    }

    if (joiner === '\n') {
      joiner = ' ';
    }

    let content = this.#renderContentItems({
      from: '',
      items: this.content,

      getItemContent: item =>
        (item instanceof Tag
          ? item.toPlainText()
          : item.toString()),

      appendItemContent(content, itemContent, item) {
        if (joiner === ' ') {
          if (item instanceof Tag && !textLevelSemanticTags.includes(item.tagName)) {
            content += '\n\n';
          } else if (!content.endsWith(' ')) {
            content += ' ';
          }
        } else {
          content += joiner;
        }

        return content += itemContent;
      },
    });

    content =
      striptags(content)
        .replaceAll('&#39;', `'`)
        .replaceAll('&quot;', `"`);

    return content;
  }

  #renderContentItems(config) {
    let content = structuredClone(config.from);

    let seenSiblingIndependentContent = false;

    for (const [index, item] of config.items.entries()) {
      const nonTemplateItem = Template.resolve(item);

      if (nonTemplateItem instanceof Tag && nonTemplateItem.imaginarySibling) {
        seenSiblingIndependentContent = true;
        continue;
      }

      let itemContent;
      try {
        itemContent = config.getItemContent(nonTemplateItem);
      } catch (caughtError) {
        throw this.#annotateContentItemError(caughtError, index);
      }

      if (!itemContent) {
        continue;
      }

      const previousLength = content.length;

      content = config.appendItemContent(content, itemContent, nonTemplateItem);

      if (content.length === previousLength) {
        continue;
      }

      if (!(nonTemplateItem instanceof Tag) || !nonTemplateItem.onlyIfSiblings) {
        seenSiblingIndependentContent = true;
      }
    }

    // If we've only seen sibling-dependent content (or just no content),
    // then the content in total is blank.
    if (!seenSiblingIndependentContent) {
      return config.from;
    }

    return content;
  }

  #annotateContentItemError(caughtError, index) {
    const indexPart = colors.yellow(`child #${index + 1}`);

    const error =
      new Error(
        `Error in ${indexPart} ` +
        `of ${inspect(this, {compact: true})}`,
        {cause: caughtError});

    if (this.#traceError && !disabledTagTracing) {
      error[Symbol.for(`hsmusic.aggregate.alwaysTrace`)] = true;
      error[Symbol.for(`hsmusic.aggregate.traceFrom`)] = this.#traceError;

      error[Symbol.for(`hsmusic.aggregate.unhelpfulTraceLines`)] = [
        /content-function\.js/,
        /util\/html\.js/,
      ];

      error[Symbol.for(`hsmusic.aggregate.helpfulTraceLines`)] = [
        /content\/dependencies\/(.*\.js:.*(?=\)))/,
      ];
    }

    return error;
  }

  static normalize(content) {
    // Normalizes contents that are valid from an `isHTML` perspective so
    // that it's always a pure, single Tag object.

    if (content instanceof Template) {
      return Tag.normalize(Template.resolve(content));
    }

    if (content instanceof Tag) {
      return content;
    }

    return new Tag(null, null, content);
  }

  smush() {
    if (!this.contentOnly) {
      return tags([this]);
    }

    const joiner = this.#getContentJoiner();

    const result = [];
    const attributes = {};

    // Don't use built-in item joining, since we'll be handling it here -
    // we need to account for descendants having custom joiners too, and
    // simply using *this* tag's joiner would overwrite those descendants'
    // differing joiners.
    attributes[joinChildren] = '';

    let workingText = '';

    for (const item of this.content) {
      const smushed = smush(item);
      const smushedItems = smushed.content.slice();

      if (empty(smushedItems)) {
        continue;
      }

      if (typeof smushedItems[0] === 'string') {
        if (workingText) {
          workingText += joiner;
        }

        workingText += smushedItems.shift();
      }

      if (empty(smushedItems)) {
        continue;
      }

      if (workingText) {
        result.push(workingText + joiner);
      } else if (!empty(result)) {
        result.push(joiner);
      }

      if (typeof smushedItems.at(-1) === 'string') {
        // The last smushed item already had its joiner processed from its own
        // parent - this isn't an appropriate place for us to insert our own
        // joiner.
        workingText = smushedItems.pop();
      } else {
        workingText = '';
      }

      result.push(...smushedItems);
    }

    if (workingText) {
      result.push(workingText);
    }

    return new Tag(null, attributes, result);
  }

  [inspect.custom](depth, opts) {
    const lines = [];

    const niceAttributes = ['id', 'class'];
    const attributes = blankAttributes();

    for (const attribute of niceAttributes) {
      if (this.attributes.has(attribute)) {
        const value = this.attributes.get(attribute);

        if (!value) continue;
        if (Array.isArray(value) && empty(value)) continue;

        let string;
        let suffix = '';

        if (Array.isArray(value)) {
          string = value[0].toString();
          if (value.length > 1) {
            suffix = ` (+${value.length - 1})`;
          }
        } else {
          string = value.toString();
        }

        const trim =
          (string.length > 15
            ? `${string.slice(0, 12)}...`
            : string);

        attributes.set(attribute, trim + suffix);
      }
    }

    const attributesPart =
      (attributes.blank
        ? ``
        : ` ${attributes.toString({color: true})}`);

    const tagNamePart =
      (this.tagName
        ? colors.bright(colors.blue(this.tagName))
        : ``);

    const tagPart =
      (this.tagName
        ? [
            `<`,
            tagNamePart,
            attributesPart,
            (empty(this.content) ? ` />` : `>`),
          ].join(``)
        : ``);

    const accentText =
      (this.tagName
        ? (empty(this.content)
            ? ``
            : `(${this.content.length} items)`)
        : (empty(this.content)
            ? `(no name)`
            : `(no name, ${this.content.length} items)`));

    const accentPart =
      (accentText
        ? `${colors.dim(accentText)}`
        : ``);

    const headingParts = [
      `Tag`,
      tagPart,
      accentPart,
    ];

    const heading = headingParts.filter(Boolean).join(` `);

    lines.push(heading);

    if (!opts.compact && (depth === null || depth >= 0)) {
      const nextDepth =
        (depth === null
          ? null
          : depth - 1);

      for (const child of this.content) {
        const childLines = [];

        if (typeof child === 'string') {
          const childFlat = child.replace(/\n/g, String.raw`\n`);
          const childTrim =
            (childFlat.length >= 40
              ? childFlat.slice(0, 37) + '...'
              : childFlat);

          childLines.push(
            `  Text: ${opts.stylize(`"${childTrim}"`, 'string')}`);
        } else {
          childLines.push(...
            inspect(child, {depth: nextDepth})
              .split('\n')
              .map(line => `  ${line}`));
        }

        lines.push(...childLines);
      }
    }

    return lines.join('\n');
  }
}

export function* getChunkwrapChunks(content, splitter) {
  const splitString =
    (typeof splitter === 'string'
      ? splitter
      : null);

  if (splitString) {
    let following = '';
    for (const chunk of content.split(splitString)) {
      yield {chunk, following};
      following = splitString;
    }

    return;
  }

  const splitRegExp =
    (splitter instanceof RegExp
      ? new RegExp(
          splitter.source,
          (splitter.flags.includes('g')
            ? splitter.flags
            : splitter.flags + 'g'))
      : null);

  if (splitRegExp) {
    let following = '';
    let prevIndex = 0;
    for (const match of content.matchAll(splitRegExp)) {
      const chunk = content.slice(prevIndex, match.index);
      yield {chunk, following};

      following = match[0];
      prevIndex = match.index + match[0].length;
    }

    const chunk = content.slice(prevIndex);
    yield {chunk, following};

    return;
  }
}

export function attributes(attributes) {
  return new Attributes(attributes);
}

export function parseAttributes(string) {
  return Attributes.parse(string);
}

export class Attributes {
  #attributes = Object.create(null);

  constructor(attributes) {
    this.attributes = attributes;
  }

  clone() {
    return new Attributes(this);
  }

  set attributes(value) {
    this.#attributes = Object.create(null);

    if (value === undefined || value === null) {
      return;
    }

    this.add(value);
  }

  get attributes() {
    return this.#attributes;
  }

  get blank() {
    const keepAnyAttributes =
      Object.entries(this.attributes).some(([attribute, value]) =>
        this.#keepAttributeValue(attribute, value));

    return !keepAnyAttributes;
  }

  set(attribute, value) {
    if (value instanceof Template) {
      value = Template.resolve(value);
    }

    if (Array.isArray(value)) {
      value = value.flat(Infinity);
    }

    if (value === null || value === undefined) {
      this.remove(attribute);
    } else {
      this.#attributes[attribute] = value;
    }

    return value;
  }

  add(...args) {
    // Very common case: add({class: 'foo', id: 'bar'})¡
    // The argument is a plain object (no Template, no Attributes,
    // no blessAttributes symbol). We can skip the expensive
    // isAttributesAdditionSinglet() validation and flatten/array handling.
    if (
      args.length === 1 &&
      args[0] &&
      typeof args[0] === 'object' &&
      !Array.isArray(args[0]) &&
      !(args[0] instanceof Attributes) &&
      !(args[0] instanceof Template) &&
      !Object.hasOwn(args[0], blessAttributes)
    ) {
      const obj = args[0];

      // Preserve existing merge semantics by funnelling each key through
      // the internal #addOneAttribute helper (handles class/style union,
      // unique merging, etc.) but avoid *per-object* validation overhead.
      for (const key of Reflect.ownKeys(obj)) {
        this.#addOneAttribute(key, obj[key]);
      }

      // Match the original return style (list of results) so callers that
      // inspect the return continue to work.
      return obj;
    }

    // Fall back to the original slow-but-thorough implementation
    switch (args.length) {
      case 1:
        isAttributesAdditionSinglet(args[0]);
        return this.#addMultipleAttributes(args[0]);

      case 2:
        isAttributesAdditionPair(args);
        return this.#addOneAttribute(args[0], args[1]);

      default:
        throw new Error(
          'Expected array or object, or attribute and value');
    }
  }


  with(...args) {
    const clone = this.clone();
    clone.add(...args);
    return clone;
  }

  #addMultipleAttributes(attributes) {
    const flatInputAttributes =
      [attributes].flat(Infinity).filter(Boolean);

    const attributeSets =
      flatInputAttributes.map(attributes => this.#getAttributeSet(attributes));

    const resultList = [];

    for (const set of attributeSets) {
      const setResults = {};

      for (const key of Reflect.ownKeys(set)) {
        if (key === blessAttributes) continue;

        const value = set[key];
        setResults[key] = this.#addOneAttribute(key, value);
      }

      resultList.push(setResults);
    }

    return resultList;
  }

  #getAttributeSet(attributes) {
    if (attributes instanceof Attributes) {
      return attributes.attributes;
    }

    if (attributes instanceof Template) {
      const resolved = Template.resolve(attributes);
      isAttributesAdditionSinglet(resolved);
      return resolved;
    }

    if (typeof attributes === 'object') {
      return attributes;
    }

    throw new Error(
      `Expected Attributes, Template, or object, ` +
      `got ${typeAppearance(attributes)}`);
  }

  #addOneAttribute(attribute, value) {
    if (value === null || value === undefined) {
      return;
    }

    if (value instanceof Template) {
      return this.#addOneAttribute(attribute, Template.resolve(value));
    }

    if (Array.isArray(value)) {
      value = value.flat(Infinity);
    }

    if (!this.has(attribute)) {
      return this.set(attribute, value);
    }

    const descriptor = attributeSpec[attribute];
    const existingValue = this.get(attribute);

    let newValue = value;

    if (descriptor?.arraylike) {
      const valueArray =
        (Array.isArray(value)
          ? value
          : [value]);

      const existingValueArray =
        (Array.isArray(existingValue)
          ? existingValue
          : [existingValue]);

      newValue = existingValueArray.concat(valueArray);

      if (descriptor.unique) {
        newValue = unique(newValue);
      }

      if (newValue.length === 1) {
        newValue = newValue[0];
      }
    }

    return this.set(attribute, newValue);
  }

  get(attribute) {
    return this.#attributes[attribute];
  }

  has(attribute, pattern) {
    if (typeof pattern === 'undefined') {
      return attribute in this.#attributes;
    } else if (this.has(attribute)) {
      const value = this.get(attribute);
      if (Array.isArray(value)) {
        return value.includes(pattern);
      } else {
        return value === pattern;
      }
    }
  }

  remove(attribute) {
    return delete this.#attributes[attribute];
  }

  push(attribute, ...values) {
    const oldValue = this.get(attribute);
    const newValue =
      (Array.isArray(oldValue)
        ? oldValue.concat(values)
     : oldValue
        ? [oldValue, ...values]
        : values);
    this.set(attribute, newValue);
    return newValue;
  }

  toString({color = false} = {}) {
    const attributeKeyValues =
      Object.entries(this.attributes)
        .map(([key, value]) =>
          (this.#keepAttributeValue(key, value)
            ? [key, this.#transformAttributeValue(key, value), true]
            : [key, undefined, false]))
        .filter(([_key, _value, keep]) => keep)
        .map(([key, value]) => [key, value]);

    const attributeParts =
      attributeKeyValues
        .map(([key, value]) => {
          const keyPart = key;
          const escapedValue = escape(value.toString(), {attribute: true});
          const valuePart =
            (color
              ? colors.green(`"${escapedValue}"`)
              : `"${escapedValue}"`);

          return (
            (typeof value === 'boolean'
              ? `${keyPart}`
              : `${keyPart}=${valuePart}`));
        });

    return attributeParts.join(' ');
  }

  #keepAttributeValue(attribute, value) {
    switch (typeof value) {
      case 'undefined':
        return false;

      case 'object':
        if (Array.isArray(value)) {
          return value.some(Boolean);
        } else if (value === null) {
          return false;
        } else if (value instanceof RegExp) {
          // Oooooooo.
          return true;
        } else {
          // Other objects are an error.
          break;
        }

      case 'boolean':
        return value;

      case 'string':
      case 'number':
        return true;

      case 'array':
        return value.some(Boolean);
    }

    throw new Error(
      `Value for attribute "${attribute}" should be primitive or array, ` +
      `got ${typeAppearance(value)}: ${inspect(value)}`);
  }

  #transformAttributeValue(attribute, value) {
    const descriptor = attributeSpec[attribute];

    switch (typeof value) {
      case 'boolean':
        return value;

      case 'number':
        return value.toString();

      case 'object': {
        if (Array.isArray(value)) {
          const joiner =
            (descriptor?.arraylike && descriptor?.join)
              ?? ' ';

          return value.filter(Boolean).join(joiner);
        } else {
          return value;
        }
      }

      default:
        return value;
    }
  }

  static parse(string) {
    const attributes = Object.create(null);

    const skipWhitespace = i => {
      if (!/\s/.test(string[i])) {
        return i;
      }

      const match = string.slice(i).match(/[^\s]/);
      if (match) {
        return i + match.index;
      }

      return string.length;
    };

    for (let i = 0; i < string.length; ) {
      i = skipWhitespace(i);
      const aStart = i;
      const aEnd = i + string.slice(i).match(/[\s=]|$/).index;
      const attribute = string.slice(aStart, aEnd);
      i = skipWhitespace(aEnd);
      if (string[i] === '=') {
        i = skipWhitespace(i + 1);
        let end, endOffset;
        if (string[i] === '"' || string[i] === "'") {
          end = string[i];
          endOffset = 1;
          i++;
        } else {
          end = '\\s';
          endOffset = 0;
        }
        const vStart = i;
        const vEnd = i + string.slice(i).match(new RegExp(`${end}|$`)).index;
        const value = string.slice(vStart, vEnd);
        i = vEnd + endOffset;
        attributes[attribute] = value;
      } else {
        attributes[attribute] = attribute;
      }
    }

    return (
      Reflect.construct(this, [
        Object.fromEntries(
          Object.entries(attributes)
            .map(([key, val]) => [
              key,
              (val === 'true'
                ? true
             : val === 'false'
                ? false
             : val === key
                ? true
                : val),
            ])),
      ]));
  }

  [inspect.custom]() {
    const visiblePart = this.toString({color: true});

    const numSymbols = Object.getOwnPropertySymbols(this.#attributes).length;
    const numSymbolsPart =
      (numSymbols >= 2
        ? `${numSymbols} symbol`
     : numSymbols === 1
        ? `1 symbol`
        : ``);

    const symbolPart =
      (visiblePart && numSymbolsPart
        ? `(+${numSymbolsPart})`
     : numSymbols
        ? `(${numSymbolsPart})`
        : ``);

    const contentPart =
      (visiblePart && symbolPart
        ? `<${visiblePart} ${symbolPart}>`
     : visiblePart || symbolPart
        ? `<${visiblePart || symbolPart}>`
        : `<no attributes>`);

    return `Attributes ${contentPart}`;
  }
}

export function resolve(tagOrTemplate, {
  normalize = null,
  slots = null,
} = {}) {
  if (slots) {
    return Template.resolveForSlots(tagOrTemplate, slots);
  } else if (normalize === 'tag') {
    return Tag.normalize(tagOrTemplate);
  } else if (normalize === 'string') {
    return Tag.normalize(tagOrTemplate).toString();
  } else if (normalize === 'plain') {
    return Tag.normalize(tagOrTemplate).toPlainText();
  } else if (normalize) {
    throw new TypeError(`Expected normalize to be 'tag', 'string', or null`);
  } else {
    return Template.resolve(tagOrTemplate);
  }
}

export function smush(smushee) {
  if (
    typeof smushee === 'string' ||
    typeof smushee === 'number'
  ) {
    return tags([smushee.toString()]);
  }

  if (smushee instanceof Template) {
    // Smushing is only really useful if the contents are resolved, because
    // otherwise we can't actually inspect the boundaries. However, as usual
    // for smushing, we don't care at all about the contents of tags (which
    // aren't contentOnly) *within* the content we're smushing, so this won't
    // for example smush a template nested within a *tag* within the contents
    // of this template.
    return smush(Template.resolve(smushee));
  }

  if (smushee instanceof Tag) {
    return smushee.smush();
  }

  return smush(Tag.normalize(smushee));
}

// Much gentler version of smush - this only flattens nested html.tags(), and
// guarantees the result is itself an html.tags(). It doesn't manipulate text
// content, and it doesn't resolve templates.
export function smooth(smoothie) {
  // Helper function to avoid intermediate html.tags() calls.
  function helper(tag) {
    if (tag instanceof Tag && tag.contentOnly) {
      return tag.content.flatMap(helper);
    } else {
      return tag;
    }
  }

  return tags(helper(smoothie));
}

export function inside(insidee) {
  if (insidee instanceof Template) {
    return inside(Template.resolve(insidee));
  }

  if (insidee instanceof Tag) {
    return Array.from(smooth(tags(insidee.content)).content);
  }

  return [];
}

export function findInside(insidee, query) {
  if (typeof query === 'object' && query.slots) {
    return findInside(insidee, item =>
      Template.resolveForSlots(item, query.slots, 'null'));
  }

  if (typeof query === 'object' && query.annotation) {
    return findInside(insidee, item =>
      Template.resolveForAnnotation(item, query.annotation, 'null'));
  }

  if (typeof query === 'object' && query.tag) {
    return findInside(insidee, item => {
      const tag = normalize(item);
      if (tag.tagName === query) {
        return tag;
      } else {
        return null;
      }
    });
  }

  if (typeof query === 'string') {
    return findInside(insidee, item =>
      Template.resolveForContentFunction(item, query, 'null'));
  }

  if (typeof query !== 'function') {
    throw new Error(`Expected {slots}, {annotation}, or query function`);
  }

  for (const item of inside(insidee)) {
    const result = query(item);
    if (result && result === true) {
      return item;
    } else if (result) {
      return result;
    }
  }

  return null;
}

export function template(description) {
  return new Template(description);
}

export class Template {
  #description = {};
  #slotValues = {};
  #cachedContent = undefined;

  constructor(description) {
    if (!description[Stationery.validated]) {
      Template.validateDescription(description);
    }

    this.#description = description;
  }

  clone() {
    const clone = Reflect.construct(this.constructor, [this.#description]);

    // getSlotValue(), called via #getReadySlotValues(), is responsible for
    // preparing slot values for consumption, which includes cloning mutable
    // html/attributes. We reuse that behavior here, in a recursive manner,
    // so that clone() is effectively "deep" - slots that may be mutated are
    // cloned, so that this template and its clones will never mutate the same
    // identities.
    clone.setSlots(this.#getReadySlotValues());

    return clone;
  }

  cloneWithSlots(slots) {
    const clone = Reflect.construct(this.constructor, [this.#description]);

    try {
      this.setSlots(slots, {dry: true});
    } catch (caughtError) {
      const clonePart =
        (typeof this.description.annotation === 'string'
          ? `clone of "${this.description.annotation}"`
          : `clone`);

      const message = `Errors validating slots for ${clonePart}`;

      if (caughtError instanceof AggregateError) {
        throw new AggregateError(caughtError.errors, message);
      } else {
        throw new Error(message, {cause: caughtError});
      }
    }

    // Same as above but pass in the given slots to overshadow current slot
    // values. These values will NOT be prepared for safe subsequent mutation:
    // it's just the same as a subsequent setSlots() call.
    // (Passing into getReadySlotValues skips needless cloning work for values
    // that won't be used anyway.)
    clone.setSlots(this.#getReadySlotValues({shadow: slots}));

    return clone;
  }

  static validateDescription(description) {
    if (typeof description !== 'object') {
      throw new TypeError(`Expected object, got ${typeAppearance(description)}`);
    }

    if (description === null) {
      throw new TypeError(`Expected object, got null`);
    }

    const topErrors = [];

    if (!('content' in description)) {
      topErrors.push(new TypeError(`Expected description.content`));
    } else if (typeof description.content !== 'function') {
      topErrors.push(new TypeError(`Expected description.content to be function`));
    }

    if ('annotation' in description) {
      if (typeof description.annotation !== 'string') {
        topErrors.push(new TypeError(`Expected annotation to be string`));
      }
    }

    if ('slots' in description) validateSlots: {
      if (typeof description.slots !== 'object') {
        topErrors.push(new TypeError(`Expected description.slots to be object`));
        break validateSlots;
      }

      try {
        this.validateSlotsDescription(description.slots);
      } catch (slotError) {
        topErrors.push(slotError);
      }
    }

    if (!empty(topErrors)) {
      throw new AggregateError(topErrors,
        (typeof description.annotation === 'string'
          ? `Errors validating template "${description.annotation}" description`
          : `Errors validating template description`));
    }

    return true;
  }

  static validateSlotsDescription(slots) {
    const slotErrors = [];

    for (const [slotName, slotDescription] of Object.entries(slots)) {
      if (typeof slotDescription !== 'object' || slotDescription === null) {
        slotErrors.push(new TypeError(`(${slotName}) Expected slot description to be object`));
        continue;
      }

      if ('default' in slotDescription) validateDefault: {
        if (
          (slotDescription.default === null || slotDescription === undefined) &&
          ('type' in slotDescription && !('validate' in slotDescription))
        ) {
          slotErrors.push(new TypeError(`(${slotName}) Leave slot default unspecified unless using custom validator`));
          break validateDefault;
        }

        if (slotDescription.default === undefined) {
          slotErrors.push(new TypeError(`(${slotName}) Specify slot default as null, not undefined`));
          break validateDefault;
        }

        try {
          Template.validateSlotValueAgainstDescription(slotDescription.default, slotDescription);
        } catch (error) {
          error.message = `(${slotName}) Error validating slot default value: ${error.message}`;
          slotErrors.push(error);
        }
      }

      if ('validate' in slotDescription && 'type' in slotDescription) {
        slotErrors.push(new TypeError(`(${slotName}) Don't specify both slot validate and type`));
      } else if (!('validate' in slotDescription || 'type' in slotDescription)) {
        slotErrors.push(new TypeError(`(${slotName}) Expected either slot validate or type`));
      } else if ('validate' in slotDescription) {
        if (typeof slotDescription.validate !== 'function') {
          slotErrors.push(new TypeError(`(${slotName}) Expected slot validate to be function`));
        }
      } else if ('type' in slotDescription) {
        const acceptableSlotTypes = [
          'string',
          'number',
          'bigint',
          'boolean',
          'symbol',
          'html',
          'attributes',
        ];

        if (slotDescription.type === 'function') {
          slotErrors.push(new TypeError(`(${slotName}) Functions shouldn't be provided to slots`));
        } else if (slotDescription.type === 'object') {
          slotErrors.push(new TypeError(`(${slotName}) Provide validate function instead of type: object`));
        } else if (
          (slotDescription.type === 'html' || slotDescription.type === 'attributes') &&
          !('mutable' in slotDescription)
        ) {
          slotErrors.push(new TypeError(`(${slotName}) Specify mutable: true/false alongside type: ${slotDescription.type}`));
        } else if (!acceptableSlotTypes.includes(slotDescription.type)) {
          slotErrors.push(new TypeError(`(${slotName}) Expected slot type to be one of ${acceptableSlotTypes.join(', ')}`));
        }
      }

      if ('mutable' in slotDescription) {
        if (slotDescription.type !== 'html' && slotDescription.type !== 'attributes') {
          slotErrors.push(new TypeError(`(${slotName}) Only specify mutable alongside type: html or attributes`));
        }

        if (typeof slotDescription.mutable !== 'boolean') {
          slotErrors.push(new TypeError(`(${slotName}) Expected slot mutable to be boolean`));
        }
      }
    }

    if (!empty(slotErrors)) {
      throw new AggregateError(slotErrors, `Errors in slot descriptions`);
    }

    return true;
  }

  slot(slotName, value) {
    this.setSlot(slotName, value);
    return this;
  }

  slots(slotNamesToValues) {
    this.setSlots(slotNamesToValues);
    return this;
  }

  setSlot(slotName, value) {
    const description = this.#getSlotDescriptionOrError(slotName);

    try {
      Template.validateSlotValueAgainstDescription(value, description);
    } catch (error) {
      error.message =
        (this.description.annotation
          ? `Error validating template "${this.description.annotation}" slot "${slotName}" value: ${error.message}`
          : `Error validating template slot "${slotName}" value: ${error.message}`);
      throw error;
    }

    if (value !== this.#slotValues[slotName]) {
      this.#slotValues[slotName] = value;
      this.#cachedContent = undefined;
    }
  }

  setSlots(slotNamesToValues, {dry = false} = {}) {
    if (
      typeof slotNamesToValues !== 'object' ||
      Array.isArray(slotNamesToValues) ||
      slotNamesToValues === null
    ) {
      throw new TypeError(`Expected object mapping of slot names to values`);
    }

    const slotErrors = [];

    for (const [slotName, value] of Object.entries(slotNamesToValues)) {
      const description = this.#getSlotDescriptionNoError(slotName);
      if (!description) {
        slotErrors.push(new TypeError(`(${slotName}) Template doesn't have a "${slotName}" slot`));
        continue;
      }

      try {
        Template.validateSlotValueAgainstDescription(value, description);
      } catch (error) {
        error.message = `(${slotName}) ${error.message}`;
        slotErrors.push(error);
      }
    }

    if (!empty(slotErrors)) {
      throw new AggregateError(slotErrors,
        (this.description.annotation
          ? `Error validating template "${this.description.annotation}" slots`
          : `Error validating template slots`));
    }

    if (!dry) {
      let changedAny = false;

      for (const [name, newValue] of Object.entries(slotNamesToValues)) {
        if (newValue !== this.#slotValues[name]) {
          changedAny = true;
          this.#slotValues[name] = newValue;
        }
      }

      if (changedAny) {
        this.#cachedContent = undefined;
      }
    }
  }

  static validateSlotValueAgainstDescription(value, description) {
    if (disabledSlotValidation) {
      return true;
    }

    if (value === undefined) {
      throw new TypeError(`Specify value as null or don't specify at all`);
    }

    // Null is always an acceptable slot value.
    if (value === null) {
      return true;
    }

    if (Object.hasOwn(description, 'validate')) {
      description.validate({
        ...commonValidators,
        ...validators,
      })(value);

      return true;
    }

    if (Object.hasOwn(description, 'type')) {
      switch (description.type) {
        case 'html': {
          return isHTML(value);
        }

        case 'attributes': {
          return isAttributesAdditionSinglet(value);
        }

        case 'string': {
          if (typeof value === 'string')
            return true;

          // Tags and templates are valid in string arguments - they'll be
          // stringified when exposed to the description's .content() function.
          if (value instanceof Tag || value instanceof Template)
            return true;

          return true;
        }

        default: {
          if (typeof value !== description.type)
            throw new TypeError(`Slot expects ${description.type}, got ${typeof value}`);

          return true;
        }
      }
    }

    return true;
  }

  getSlotValue(slotName) {
    const description = this.#getSlotDescriptionOrError(slotName);
    const providedValue = this.#slotValues[slotName] ?? null;

    const preparedValue =
      this.#prepareSlotValue(providedValue, description);

    if (preparedValue) {
      return preparedValue;
    }

    if ('default' in description) {
      return description.default;
    }

    return null;
  }

  #prepareSlotValue(value, description, {cloneMutable = false} = {}) {
    // This function assumes the given value is already validated against
    // the given description.

    if (description.type === 'html') {
      // Take care of trivial blanks first:
      // null, undefined, false, and empty string.
      if (!value) {
        return blank();
      }

      // Handle tags and templates. These are good to go for exposing as
      // a value, but must be cloned if the slot is marked as mutable.
      if (
        value instanceof Tag ||
        value instanceof Template
      ) {
        if (cloneMutable && description.mutable) {
          return value.clone();
        } else {
          return value;
        }
      }

      // The only other possibilities are non-empty string and array.
      // Neither of these is HTML as-is, so wrap in a dummy html.tags()
      // element, which will also shuttle away nested trivial blanks.
      return tags(value);
    }

    if (description.type === 'attributes') {
      if (!value) {
        return blankAttributes();
      }

      if (value instanceof Attributes) {
        if (cloneMutable && description.mutable) {
          return value.clone();
        } else {
          return value;
        }
      }

      return new Attributes(value);
    }

    if (description.type === 'string') {
      if (value instanceof Tag || value instanceof Template) {
        return value.toString();
      }

      if (isBlank(value)) {
        return null;
      }
    }

    return value; // ...which may still be null, falsy etc
  }

  getSlotDescription(slotName) {
    return this.#getSlotDescriptionOrError(slotName);
  }

  #getSlotDescriptionNoError(slotName) {
    if (this.#description.slots) {
      if (Object.hasOwn(this.#description.slots, slotName)) {
        return this.#description.slots[slotName];
      }
    }

    return null;
  }

  #getSlotDescriptionOrError(slotName) {
    const description = this.#getSlotDescriptionNoError(slotName);

    if (!description) {
      throw new TypeError(
        (this.description.annotation
          ? `Template "${this.description.annotation}" doesn't have a "${slotName}" slot`
          : `Template doesn't have a "${slotName}" slot`));
    }

    return description;
  }

  #getReadySlotValues({shadow = null} = {}) {
    const slots = {};

    const keys =
      unique([
        ...Object.keys(this.description.slots ?? {}),
        ...Object.keys(shadow ?? {}),
      ]);

    for (const slotName of keys) {
      const description = this.#getSlotDescriptionOrError(slotName);

      if (shadow && Object.hasOwn(shadow, slotName)) {
        slots[slotName] =
          this.#prepareSlotValue(
            shadow[slotName],
            description,
            {cloneMutable: false});
      } else {
        slots[slotName] =
          this.#prepareSlotValue(
            this.#slotValues[slotName] ?? null,
            description,
            {cloneMutable: true});
      }

      if (slots[slotName] === null && 'default' in description) {
        slots[slotName] = description.default;
      }
    }

    return slots;
  }

  set content(_value) {
    throw new Error(`Template content can't be changed after constructed`);
  }

  get content() {
    // This value starts as undefined and is reset to undefined when
    // slot values change.
    if (this.#cachedContent !== undefined) {
      return this.#cachedContent;
    }

    // No shadow passed so all values are taken from the template's regularly
    // provided slots, and all mutable values get cloned before going into
    // the content() function. (That's the point of marking them mutable!)
    const slots = this.#getReadySlotValues();

    try {
      this.#cachedContent = this.description.content(slots)
    } catch (caughtError) {
      throw new Error(
        `Error in content of ${inspect(this, {compact: true})}`,
        {cause: caughtError});
    }

    return this.#cachedContent;
  }

  set description(_value) {
    throw new Error(`Template description can't be changed after constructed`);
  }

  get description() {
    return this.#description;
  }

  get looksLikeAttributes() {
    return (
      this.#description.looksLikeAttributes ??
      (
        this.#description.annotation?.endsWith('Attribute') ||
        this.#description.annotation?.endsWith('Attributes') ||
        false
      )
    );
  }

  get blank() {
    return isBlank(this.content);
  }

  toString() {
    return this.content.toString();
  }

  static resolve(content) {
    // Flattens contents of a template, recursively "resolving" until a
    // non-template is ready (or just returns a provided non-template
    // argument as-is).

    while (content instanceof Template) {
      content = content.content;
    }

    return content;
  }

  static resolveForSlots(content, slots, without = 'throw') {
    if (!slots || typeof slots !== 'object') {
      throw new Error(
        `Expected slots to be an object or array, ` +
        `got ${typeAppearance(slots)}`);
    }

    if (!Array.isArray(slots)) {
      return Template.resolveForSlots(content, Object.keys(slots)).slots(slots);
    }

    while (content instanceof Template) {
      try {
        for (const slot of slots) {
          content.getSlotDescription(slot);
        }

        return content;
      } catch {
        content = content.content;
      }
    }

    if (without === 'throw') {
      throw new Error(
        `Didn't find slots ${inspect(slots, {compact: true})} ` +
        `resolving ${inspect(content, {compact: true})}`);
    } else {
      return null;
    }
  }

  static resolveForAnnotation(content, annotation, without = 'throw') {
    if (!annotation || typeof annotation !== 'string') {
      throw new Error(
        `Expected annotation to be a string, ` +
        `got ${typeAppearance(annotation)}`);
    }

    while (content instanceof Template) {
      if (content.description.annotation === annotation) {
        return content;
      } else {
        content = content.content;
      }
    }

    if (without === 'throw') {
      throw new Error(
        `Didn't find annotation ${inspect(annotation, {compact: true})} ` +
        `resolving ${inspect(content, {compact: true})}`);
    } else {
      return null;
    }
  }

  static resolveForContentFunction(content, dependency, without = 'throw') {
    if (!dependency || typeof dependency !== 'string') {
      throw new Error(
        `Expected dependency to be a string, ` +
        `got ${typeAppearance(dependency)}`);
    }

    const considerContentFunction = () =>
      (content instanceof Tag || content instanceof Template) &&
      Object.hasOwn(content, Symbol.for('hsmusic.contentFunction.via')) &&
      content[Symbol.for('hsmusic.contentFunction.via')].includes(dependency);

    while (content instanceof Template) {
      if (considerContentFunction()) {
        return content;
      } else if (content.description.annotation === dependency) {
        return content;
      } else {
        content = content.content;
      }
    }

    if (considerContentFunction()) {
      return content;
    }

    if (without === 'throw') {
      throw new Error(
        `Didn't find dependency ${inspect(dependency, {compact: true})} ` +
        `resolving ${inspect(content, {compact: true})}`);
    } else {
      return null;
    }
  }

  [inspect.custom]() {
    const {annotation} = this.description;

    return (
      (annotation
        ? `Template ${colors.bright(colors.blue(`"${annotation}"`))}`
        : `Template ${colors.dim(`(no annotation)`)}`));
  }
}

export function stationery(description) {
  return new Stationery(description);
}

export class Stationery {
  #templateDescription = null;

  static validated = Symbol('Stationery.validated');

  constructor(templateDescription) {
    Template.validateDescription(templateDescription);
    templateDescription[Stationery.validated] = true;
    this.#templateDescription = templateDescription;
  }

  template() {
    return new Template(this.#templateDescription);
  }

  [inspect.custom]() {
    const {annotation} = this.description;

    return (
      (annotation
        ? `Stationery ${colors.bright(colors.blue(`"${annotation}"`))}`
        : `Stationery ${colors.dim(`(no annotation)`)}`));
  }
}

export const isTag =
  validateInstanceOf(Tag);

export const isTemplate =
  validateInstanceOf(Template);

export const isArrayOfHTML =
  validateArrayItems(value => isHTML(value));

export const isHTML =
  anyOf(
    is(null, undefined, false),
    isString,
    isTag,
    isTemplate,
    isArrayOfHTML);

export const isAttributeKey =
  anyOf(isString, isSymbol);

export const isAttributeValue =
  anyOf(
    isString, isNumber, isBoolean, isArray,
    isTag, isTemplate,
    // Evil. Ooooo
    validateInstanceOf(RegExp),
    validateArrayItems(item => isAttributeValue(item)));

export const isAttributesAdditionPair = pair => {
  isArray(pair);

  if (pair.length !== 2) {
    throw new TypeError(`Expected attributes pair to have two items`);
  }

  withAggregate({message: `Error validating attributes pair`}, ({push}) => {
    try {
      isAttributeKey(pair[0]);
    } catch (caughtError) {
      push(new Error(`Error validating key`, {cause: caughtError}));
    }

    try {
      isAttributeValue(pair[1]);
    } catch (caughtError) {
      push(new Error(`Error validating value`, {cause: caughtError}));
    }
  });

  return true;
};

const isAttributesAdditionSingletHelper =
  anyOf(
    validateInstanceOf(Template),
    validateInstanceOf(Attributes),
    validateAllPropertyValues(isAttributeValue),
    looseArrayOf(value => isAttributesAdditionSinglet(value)));

export const isAttributesAdditionSinglet = (value) => {
  if (typeof value === 'object' && value !== null) {
    if (Object.hasOwn(value, blessAttributes)) {
      return true;
    }

    if (
      Array.isArray(value) &&
      value.length === 1 &&
      typeof value[0] === 'object' &&
      value[0] !== null &&
      Object.hasOwn(value[0], blessAttributes)
    ) {
      return true;
    }
  }

  return isAttributesAdditionSingletHelper(value);
};
