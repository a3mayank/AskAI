import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateCost, readRates } from '../src/services/usage.ts';

test('cached tokens are charged once and incomplete pricing stays unknown', () => {
  const usage = { inputTokens: 100, cachedInputTokens: 20, outputTokens: 5 };
  const config = {
    PRICE_INPUT_USD_PER_MILLION: '2',
    PRICE_CACHED_INPUT_USD_PER_MILLION: '0.5',
    PRICE_OUTPUT_USD_PER_MILLION: '4',
  };
  const rates = readRates(config);
  assert.equal(estimateCost(usage, rates), 0.00019);
  assert.equal(estimateCost({ ...usage, cachedInputTokens: 101 }, rates), undefined);
  for (const price of ['', '-1', 'NaN', 'Infinity']) {
    assert.equal(estimateCost(usage, readRates({ ...config, PRICE_OUTPUT_USD_PER_MILLION: price })), undefined);
  }
});
