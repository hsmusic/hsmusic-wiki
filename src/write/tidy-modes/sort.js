export const description = `Update data files in-place to satisfy custom sorting rules`;

import {logError, logInfo, logWarn} from '#cli';
import {empty} from '#sugar';
import thingConstructors from '#things';

export async function go({
  wikiData,
  dataPath,
  tidyingOnly,
}) {
  if (empty(wikiData.sortingRules)) {
    if (tidyingOnly) {
      logInfo`There aren't any sorting rules in for this wiki.`;
    }

    return 'clean';
  }

  const {SortingRule} = thingConstructors;

  if (!tidyingOnly) {
    const results =
      await Array.fromAsync(SortingRule.go({dataPath, wikiData}));

    if (results.some(result => result.changed)) {
      logInfo`Updated data files to satisfy sorting.`;
      return 'updated';
    } else {
      logInfo`All sorting rules are satisfied - nice!`;
      return 'clean';
    }
  }

  const errorResults = [];
  const rulesEffected = new Set();

  for await (const result of SortingRule.go({wikiData, dataPath})) {
    if (result.errored) {
      errorResults.push(result);
      continue;
    }

    const niceMessage = `"${result.rule.message}"`;
    if (result.changed) {
      rulesEffected.add(result.rule);
      logInfo`Updating to satisfy: ${niceMessage}:`;
      logInfo`  ${result.path}`;
    } else {
      logInfo`Already satisfied: ${niceMessage}`;
      logInfo`  ${result.path}`;
    }
  }

  if (empty(errorResults)) {
    if (rulesEffected.size > 1) {
      logInfo`Updated data files to satisfy ${rulesEffected.size} sorting rules.`;
      return 'updated';
    } else if (rulesEffected.size === 1) {
      logInfo`Updated data files to satisfy ${1} sorting rule.`
      return 'updated';
    } else {
      logInfo`All sorting rules were already satisfied. Good to go!`;
      return 'clean';
    }
  } else {
    for (const result of errorResults) {
      logError`Internal error applying changes to: ${result.path}`;
      logError`The file should be left the way it was before sorting.`;
      console.error(result.error);
    }

    logWarn`Some changes failed to apply because of internal errors.`;
    logWarn`The files should have been left as they were, but they`;
    logWarn`haven't been sorted.`;

    if (rulesEffected.size >= 1) {
      return 'updated';
    } else {
      return 'clean';
    }
  }
}
