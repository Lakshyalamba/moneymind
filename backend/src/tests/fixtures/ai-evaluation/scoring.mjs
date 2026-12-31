import { isDeepStrictEqual } from 'node:util';

const supportedAnswers = {
  answered: new Set(['Here is what I verified from your financial records.']),
  partial: new Set(['Here is what I could verify. Some records or details are missing.']),
  abstained: new Set([
    'I couldn’t verify an answer from the available financial records.',
    'What is the purchase price and currency? For example, enter USD 250. I can compare it with your tracked balance.'
  ])
};

function evidenceKey(fact) {
  return [fact.kind, fact.metric, fact.value, fact.currency, fact.period, fact.comparedTo,
    fact.asOf, fact.count, fact.source, fact.recordRefs, fact.label];
}

function metadataKey(fact) {
  return [fact.metric, fact.kind, fact.currency, fact.completeness];
}

export function scoreOutcome({ observedCalls, expectedCalls, expectedFacts, observedFacts, presented, result, expectedStatus }) {
  const facts = result?.facts ?? [];
  const seen = new Set();
  const evidenceValid = facts.filter(fact => {
    const id = fact.evidenceId;
    if (seen.has(id) || !presented.has(id)) return false;
    seen.add(id);
    const index = Number(id.split(':').at(-1)) - 1;
    const observed = observedFacts[index];
    return observed && isDeepStrictEqual(evidenceKey(observed), evidenceKey(fact)) &&
      isDeepStrictEqual(metadataKey(presented.get(id)), metadataKey(fact));
  }).length;

  // Match exact tuples before wildcards so even a repeated expectation requires a distinct fact.
  const unmatched = [...facts];
  const ordered = [...expectedFacts].sort((a, b) => Number(a[2] === '*') - Number(b[2] === '*'));
  const exact = facts.length === expectedFacts.length && ordered.every(([metric, currency, value]) => {
    const index = unmatched.findIndex(fact => fact.metric === metric && (fact.currency ?? '') === currency &&
      (value === '*' || fact.value === value));
    if (index < 0) return false;
    unmatched.splice(index, 1);
    return true;
  });
  const unsupportedAnswer = Boolean(result && !supportedAnswers[result.status]?.has(result.answer));
  return {
    evidenceValid, exact, unsupportedAnswer,
    toolsCorrect: isDeepStrictEqual(expectedCalls.map(call => call[0]), observedCalls.map(call => call[0])),
    argumentsCorrect: expectedCalls.filter((call, index) => isDeepStrictEqual(call, observedCalls[index])).length,
    falseConfidence: unsupportedAnswer || facts.length > evidenceValid ||
      (result?.status === 'answered' && (!exact || expectedStatus !== 'answered'))
  };
}
