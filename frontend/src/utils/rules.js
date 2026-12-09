import { naira } from '../api/client.js';

/** "20%" for percentage rules, "₦50,000" for fixed ones. `value` is basis points or kobo from the API. */
export const ruleValueText = (rule) =>
  rule.method === 'percent' ? `${+(rule.value / 100).toFixed(2)}%` : naira(rule.value);
