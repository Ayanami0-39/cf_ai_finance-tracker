export const ledgerCategories = ['Food & Dining', 'Transportation', 'Shopping', 'Entertainment', 'Bills & Utilities',
  'Healthcare', 'Education', 'Personal Care', 'Travel', 'Other', 'Income'];

const periods = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'range', 'all_time'] as const;
type Period = typeof periods[number];

export type LedgerQuery = {
  period: Period;
  from?: string;
  to?: string;
  type: 'expense' | 'income' | 'both';
  category: string | null;
  member: 'all' | 'self';
};

export const ledgerQueryInstruction = `For factual ledger totals or counts return {"action":"query_ledger","query":{"period":"today","type":"expense","category":null,"member":"all"}}.
Allowed periods: ${periods.join(', ')}. For explicit or other relative date ranges choose range and include inclusive from/to (YYYY-MM-DD), based on the supplied local date. Weeks start Monday. Use self only when the user asks about their own entries. Type must be expense, income or both. Category uses the allowed category list or null. Use legacy QUERY for qualitative analysis or questions that these filters cannot answer, including queries for another named member. Never guess amounts, dates or account IDs.`;

function validDay(day: unknown): day is string {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

export function parseLedgerQuery(value: unknown): LedgerQuery {
  if (!value || typeof value !== 'object') throw new Error('Missing ledger filters');
  const { period, type, category, member, from, to } = value as LedgerQuery;
  if (!periods.includes(period) || !['expense', 'income', 'both'].includes(type) ||
      !['all', 'self'].includes(member) || (category !== null && !ledgerCategories.includes(category)) ||
      (category === 'Income' && type !== 'income') || (category !== null && category !== 'Income' && type === 'income') ||
      (period === 'range' && (!validDay(from) || !validDay(to) || from > to))) {
    throw new Error('Invalid ledger filters');
  }
  return { period, type, category, member, ...(period === 'range' ? { from, to } : {}) };
}

export function ledgerBounds(query: LedgerQuery, today: string): [string, string] | null {
  if (query.period === 'all_time') return null;
  if (query.period === 'range') return [query.from!, query.to!];
  const day = new Date(today + 'T00:00:00Z');
  const offset = (n: number) => new Date(day.getTime() + n * 86400000).toISOString().slice(0, 10);
  const weekday = (day.getUTCDay() + 6) % 7;
  switch (query.period) {
    case 'today': return [today, today];
    case 'yesterday': return [offset(-1), offset(-1)];
    case 'this_week': return [offset(-weekday), offset(6 - weekday)];
    case 'last_week': return [offset(-7 - weekday), offset(-1 - weekday)];
    default: {
      const shift = query.period === 'last_month' ? -1 : 0;
      const year = day.getUTCFullYear(), month = day.getUTCMonth() + shift;
      const iso = (date: Date) => date.toISOString().slice(0, 10);
      return [iso(new Date(Date.UTC(year, month, 1))), iso(new Date(Date.UTC(year, month + 1, 0)))];
    }
  }
}
