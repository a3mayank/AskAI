export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}
export interface Rates { input: number; cached: number; output: number }

export function readRates(env: NodeJS.ProcessEnv): Rates | undefined {
  const fields = [env.PRICE_INPUT_USD_PER_MILLION, env.PRICE_CACHED_INPUT_USD_PER_MILLION, env.PRICE_OUTPUT_USD_PER_MILLION];
  if (!fields.every(rate => rate?.trim() && Number.isFinite(Number(rate)) && Number(rate) >= 0)) return;
  return { input: Number(fields[0]), cached: Number(fields[1]), output: Number(fields[2]) };
}

export function estimateCost(usage: Usage, rates?: Rates) {
  if (!rates) return;
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  if (![inputTokens, cachedInputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0) || cachedInputTokens > inputTokens) return;
  const total = (inputTokens - cachedInputTokens) * rates.input + cachedInputTokens * rates.cached + outputTokens * rates.output;
  return Number.isFinite(total) ? total / 1_000_000 : undefined;
}

