import type { Env } from '../types/env';
import { GLM_MODEL } from './extract-ai-text';

import { ledgerCategories as categories, ledgerQueryInstruction, parseLedgerQuery, type LedgerQuery } from './ledger-query';

export type Draft = { type: 'income' | 'expense'; merchant: string; category: string; date: string | null };
export type AgentPlan =
  | { action: 'record'; entries: (Draft & { amount: number })[] }
  | { action: 'clarify'; draft: Draft; invalidAmount?: boolean }
  | { action: 'cancel_draft' }
  | { action: 'query_ledger'; query: LedgerQuery }
  | { action: 'edit_latest'; amount: number; merchant: string | null }
  | { action: 'legacy'; intent: 'QUERY' | 'HELP' | 'DELETE_EXPENSE' | 'MANAGE_SUBSCRIPTION' };

const prompt = `You are a bookkeeping planner. Output a JSON object only.
Use {"action":"record","entries":[{"type":"expense","merchant":"晚饭","category":"Food & Dining","date":null,"amount":68}]} for explicit complete transactions. Include distinct transactions in input order (max 8). Never invent an amount or imply a write when the user asks a question.
Use {"action":"clarify","draft":{"type":"expense","merchant":"晚饭","category":"Food & Dining","date":null}} only for an explicit transaction missing its amount.
Use {"action":"edit_latest","amount":86,"merchant":null} only for an explicit amount correction to the previous transaction. Include merchant if the user specifies which item from the previous message. Never turn corrections into new transactions.
${ledgerQueryInstruction}
Use {"action":"legacy","intent":"HELP"} for help, MANAGE_SUBSCRIPTION for subscriptions, DELETE_EXPENSE for deletes. If uncertain return {"action":"unknown"}.
If pending is present, decide whether the current message explicitly supplies its exact amount. Return {"action":"complete_draft","amount":52} only when it does. Accept a positive decimal with at most two decimal places. Use {"action":"cancel_draft"} for an explicit cancellation. In every other case, including invalid amounts, unrelated messages or a different transaction, use {"action":"keep_draft"}. Never treat pending as a completed transaction on its own.
Allowed categories: ${categories.join(', ')}. Income uses Income. date is YYYY-MM-DD or null if unspecified. Use the supplied local date for relative dates.`;

function draft(value: unknown): Draft {
  if (!value || typeof value !== 'object') throw new Error('Missing draft');
  const { type, merchant, category, date } = value as Draft;
  if ((type !== 'expense' && type !== 'income') || typeof merchant !== 'string' ||
      !merchant.trim() || merchant.length > 100 || !categories.includes(category) ||
      (type === 'income') !== (category === 'Income') ||
      (date !== null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))) {
    throw new Error('Invalid transaction draft');
  }
  return { type, merchant: merchant.trim(), category, date };
}

function amount(value: unknown): number {
  if (typeof value !== 'number' || value <= 0 || !Number.isSafeInteger(Math.round(value * 100)) ||
      Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) throw new Error('Invalid amount');
  return value;
}

export async function planChat(ai: Env['AI'], input: string, date: string, pending?: Draft): Promise<AgentPlan> {
  const run = ai.run as (model: string, options: unknown) => Promise<{ response?: unknown }>;
  const result = await run(GLM_MODEL, {
    financeTask: 'agent',
    max_tokens: 2048,
    messages: [
      { role: 'system', content: prompt },
      { role: 'user', content: JSON.stringify({ date, ...(pending ? { pending } : {}), input }) },
    ],
  });
  const output = typeof result.response === 'string' ? JSON.parse(result.response) : result.response;
  if (output?.action === 'query_ledger') return { action: 'query_ledger', query: parseLedgerQuery(output.query) };
  if (pending) {
    if (output?.action === 'cancel_draft') return { action: 'cancel_draft' };
    const supplied = amountFollowup.exec(input.normalize('NFKC'));
    if (output?.action === 'complete_draft' && supplied && Number(supplied[1]) === output.amount &&
        Number(supplied[1]) > 0 && Number.isSafeInteger(Math.round(Number(supplied[1]) * 100))) {
      return { action: 'record', entries: [{ ...pending, amount: amount(output.amount) }] };
    }
    return { action: 'clarify', draft: pending, invalidAmount: true };
  }
  if (amountFollowup.test(input.normalize('NFKC'))) throw new Error('No pending transaction draft');
  switch (output?.action) {
    case 'record':
      if (/(?:刚才|上一笔|那笔).{0,24}(?:改成|改为|改到|修改|更正)/i.test(input)) throw new Error('An edit requires a transaction reference');
      if (!Array.isArray(output.entries) || !output.entries.length || output.entries.length > 8) throw new Error('Invalid entry count');
      return { action: 'record', entries: output.entries.map((entry: Draft & { amount: number }) => ({ ...draft(entry), amount: amount(entry.amount) })) };
    case 'clarify': return { action: 'clarify', draft: draft(output.draft) };
    case 'edit_latest':
      if (output.merchant !== null && (typeof output.merchant !== 'string' || !output.merchant.trim() || output.merchant.length > 100)) throw new Error('Invalid reference');
      return { action: 'edit_latest', amount: amount(output.amount), merchant: output.merchant?.trim() ?? null };
    case 'legacy':
      if (!['QUERY', 'HELP', 'DELETE_EXPENSE', 'MANAGE_SUBSCRIPTION'].includes(output.intent)) throw new Error('Invalid intent');
      return { action: 'legacy', intent: output.intent };
    default: throw new Error('Unknown bookkeeping action');
  }
}

export const amountFollowup = /^\s*(?:(?:是|花了|金额(?:是|为)?|it was)\s*)?[¥￥$]?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块|人民币|美元)?[。！!]?\s*$/i;

