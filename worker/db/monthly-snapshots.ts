const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
export const validMonth = (month: unknown): month is string => typeof month === 'string' && monthPattern.test(month);

export function previousMonth(month: string) {
  const [year, number] = month.split('-').map(Number);
  return number === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${month.slice(0, 5)}${String(number - 1).padStart(2, '0')}`;
}

export async function monthlySnapshot<T>(
  db: D1Database, scope: string, month: string, member: string, kind: 'stats-v1' | 'report-v1',
  compute: (cacheable: () => void) => Promise<T>,
): Promise<T> {
  // Keep current month reads live; its data changes frequently.
  if (month >= new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7)) return compute(() => {});
  const previous = kind === 'report-v1' ? previousMonth(month) : '';
  const revision = `COALESCE((SELECT revision FROM ledger_month_revisions WHERE scope=?1 AND month=?2),0)
    || ':' || COALESCE((SELECT revision FROM ledger_month_revisions WHERE scope=?1 AND month=?5),0)`;
  const key = [scope, month, member, kind, previous] as const;
  const hit = await db.prepare(`SELECT ${revision} AS revision, snapshot.payload
    FROM (SELECT 1) LEFT JOIN ledger_month_snapshots AS snapshot
      ON snapshot.scope=?1 AND snapshot.month=?2 AND snapshot.member=?3 AND snapshot.kind=?4
        AND snapshot.revision_token=(${revision})`).bind(...key).first<{ revision: string; payload: string | null }>();
  if (hit?.payload) return JSON.parse(hit.payload) as T;

  let cacheable = false;
  const result = await compute(() => { cacheable = true; });
  if (cacheable && hit) {
    await db.prepare(`INSERT INTO ledger_month_snapshots(scope,month,member,kind,revision_token,payload)
      SELECT ?1,?2,?3,?4,?6,?7 WHERE (${revision})=?6
      ON CONFLICT(scope,month,member,kind) DO UPDATE SET revision_token=excluded.revision_token,payload=excluded.payload`)
      .bind(...key, hit.revision, JSON.stringify(result)).run();
  }
  return result;
}
