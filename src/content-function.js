import {withEntries} from '#sugar';
import {TupleMapForBabies} from '#wiki-data';

const relationIdentifier = Symbol(`Relation`);

class RunnerStorage {
  constructor() {
    this.sprawl = new TupleMapForBabies('strong');
    this.query = new TupleMapForBabies('strong');
    this.relations = new TupleMapForBabies('strong');
    this.data = new TupleMapForBabies('strong');
    this.generate = new TupleMapForBabies('strong');

    this.stationery = new TupleMapForBabies('strong');
  }

  get(key, name, args) {
    if (key === 'sprawl') return this.sprawl.get(name, ...args);
    else if (key === 'query') return this.query.get(name, ...args);
    else if (key === 'relations') return this.relations.get(name, ...args);
    else if (key === 'data') return this.data.get(name, ...args);
    else if (key === 'generate') return this.generate.get(name, ...args);
    else if (key === 'stationery') return this.stationery.get(name, ...args);
    else throw new Error(`Invalid storage key ${key}`);
  }

  set(key, name, args, value) {
    if (key === 'sprawl') this.sprawl.set(name, ...args, value);
    else if (key === 'query') this.query.set(name, ...args, value);
    else if (key === 'relations') this.relations.set(name, ...args, value);
    else if (key === 'data') this.data.set(name, ...args, value);
    else if (key === 'generate') this.generate.set(name, ...args, value);
    else if (key === 'stationery') this.stationery.set(name, ...args, value);
    else throw new Error(`Invalid storage key ${key}`);
  }
}

class ContentFunctionRunner {
  constructor({
    allContentDependencies,
    allExtraDependencies,
  }) {
    this.storage = new RunnerStorage;

    this.allContentDependencies = allContentDependencies;
    this.allExtraDependencies = allExtraDependencies;
  }

  spec(name, key = null) {
    if (!Object.hasOwn(this.allContentDependencies, name)) {
      throw new Error(`Content function "${name}" is not available`);
    }

    const spec = this.allContentDependencies[name];
    if (key) {
      return spec[key] ?? null;
    } else {
      return spec;
    }
  }

  runSprawl(name, args) {
    const fn = this.spec(name, 'sprawl');
    if (!fn) return null;

    const cached = this.storage.get('sprawl', name, args);
    if (cached) return cached;

    if (!this.allExtraDependencies.wikiData) {
      throw new Error(`wikiData not available in extraDependencies`);
    }

    const result = fn(this.allExtraDependencies.wikiData, ...args);

    this.storage.set('sprawl', name, args, result);
    return result;
  }

  runQuery(name, args) {
    const fn = this.spec(name, 'query');
    if (!fn) return null;

    const cached = this.storage.get('query', name, args);
    if (cached) return cached;

    const sprawl = this.runSprawl(name, args);

    const result =
      (sprawl
        ? fn(sprawl, ...args)
        : fn(...args));

    this.storage.set('query', name, args, result);
    return result;
  }

  runData(name, args) {
    const fn = this.spec(name, 'data');
    if (!fn) return null;

    const cached = this.storage.get('data', name, args);
    if (cached) return cached;

    const sprawl = this.runSprawl(name, args);
    const query = this.runQuery(name, args);

    const result =
      (sprawl && query
        ? fn(query, sprawl, ...args)
     : sprawl
        ? fn(sprawl, ...args)
     : query
        ? fn(query, ...args)
        : fn(...args));

    this.storage.set('data', name, args, result);
    return result;
  }

  runRelations(name, args) {
    const fn = this.spec(name, 'relations');
    if (!fn) return null;

    const cached = this.storage.get('relations', name, args);
    if (cached) return cached;

    const sprawl = this.runSprawl(name, args);
    const query = this.runQuery(name, args);

    const relation = (name, ...args) => ({[relationIdentifier]: {name, args}});

    const result =
      (sprawl && query
        ? fn(relation, query, sprawl, ...args)
     : sprawl
        ? fn(relation, sprawl, ...args)
     : query
        ? fn(relation, query, ...args)
        : fn(relation, ...args));

    this.storage.set('relations', name, args, result);
    return result;
  }

  surfaceRelations(name, args) {
    const recursive = value => {
      if (!value) return value;

      if (value[relationIdentifier]) {
        const {name, args} = value[relationIdentifier];
        return this.surfaceRelation(name, args);
      } else if (Array.isArray(value)) {
        return value.map(recursive);
      } else if (typeof value === 'object') {
        return (
          withEntries(value, entries => entries
            .map(([key, value]) => [key, recursive(value)])));
      } else {
        return value;
      }
    }

    return recursive(this.runRelations(name, args));
  }

  surfaceRelation(name, args) {
    const {Template} = this.allExtraDependencies.html;

    if (this.spec(name, 'slots')) {
      return this.surfaceSlottableRelation(name, args);
    } else {
      const result = this.runSimpleGenerate(name, args);
      if (result instanceof Template) {
        return result.clone();
      } else {
        return result;
      }
    }
  }

  surfaceSlottableRelation(name, args) {
    const cached = this.storage.get('stationery', name, args);
    if (cached) return cached.template();

    const slots = this.spec(name, 'slots');
    const fn = this.spec(name, 'generate');

    const data = this.runData(name, args);
    const relations = this.surfaceRelations(name, args);
    const extraDependencies = this.allExtraDependencies;

    const description = {
      annotation: name,
      slots,

      content(slots) {
        if (data && relations) {
          return fn(data, relations, slots, extraDependencies);
        } else if (data) {
          return fn(data, slots, extraDependencies);
        } else if (relations) {
          return fn(relations, slots, extraDependencies);
        } else {
          return fn(slots, extraDependencies);
        }
      },
    };

    const {html} = extraDependencies;

    const stationery = html.stationery(description);
    this.storage.set('stationery', name, args, stationery);

    return stationery.template();
  }

  runSimpleGenerate(name, args) {
    const fn = this.spec(name, 'generate');
    if (!fn) return null;

    const cached = this.storage.get('generate', name, args);
    if (cached) return cached;

    const data = this.runData(name, args);
    const relations = this.surfaceRelations(name, args);
    const extraDependencies = this.allExtraDependencies;

    const result =
      (data && relations
        ? fn(data, relations, extraDependencies)
     : data
        ? fn(data, extraDependencies)
     : relations
        ? fn(relations, extraDependencies)
        : fn(extraDependencies));

    this.storage.set('generate', name, args, result);
    return result;
  }
}

export function quickEvaluate({
  contentDependencies: allContentDependencies,
  extraDependencies: allExtraDependencies,

  name,
  args = [],
}) {
  const runner =
    new ContentFunctionRunner({
      allContentDependencies,
      allExtraDependencies,
    });

  return runner.runSimpleGenerate(name, args);
}
