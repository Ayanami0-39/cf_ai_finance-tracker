import { FinanceMemory as LiveFinanceMemory, d1GetExpenses, d1UpdateExpense, d1SoftDeleteExpense,
  executeVoiceCommand, commandReplyStatement, commandExpenseLookup, rowToExpense, d1GetExpenseById, d1ClearExpenses, d1ImportExpenses, d1AddExpense, writeDoStorageBackup, readDoStorageBackup } from '../recovered/live-backend.mjs';
import type { ParsedCommandPreview, VerifiedCommandAccess } from '../recovered/live-backend.mjs';
import { financeAI } from '../ai/provider';
import { amountFollowup, planChat, type Draft } from '../ai/chat-agent';
import type { Expense } from '../types/expense';
import type { ChatMessage } from '../types/chat';
import { d1GetChat, d1AddChat, d1ImportChat, d1ClearChat } from '../db/chat';
import { migrationComplete, migrateFinanceScope, readLegacyStorage, archiveLegacyObject, verifyLegacyArchive } from '../db/legacy-migration';

type CommandResult = { status: number; body: Record<string, unknown> };
type CommandReceipt = { input: unknown; state: 'running' | 'done'; result?: CommandResult };
type LegacyAttempt = { username?: string; legacyReceipt?: Record<string, unknown> };

/** Keep production WebSockets and recurring alarms; all active business records use D1. */
export class FinanceMemory extends LiveFinanceMemory {
  private scopeCache?: string;
  private boundD1Scope?: string;
  private commandFlights = new Map<string, { input: unknown; promise: Promise<CommandResult> }>();

  private async currentCommandResult(result: CommandResult, scope: string): Promise<CommandResult> {
    const data = result.body.data as { expense?: Expense; expenses?: Expense[] } | undefined;
    if (data?.expenses) {
      const current = await Promise.all(data.expenses.map(expense => d1GetExpenseById(this.env.DB, scope, expense.id)));
      const expenses = current.filter((expense): expense is Expense => Boolean(expense && expense.deletedAt === undefined));
      return { ...result, body: { ...result.body,
        message: result.body.needsReview ? result.body.message : `这批记录已处理，账本里仍有 ${expenses.length} 笔。未重复入账。`,
        data: { expenses }
      } };
    }
    const original = data?.expense;
    if (!original) return result;
    const expense = await d1GetExpenseById(this.env.DB, scope, original.id);
    const active = expense && expense.deletedAt === undefined ? expense : undefined;
    return { status: result.status, body: {
      ...result.body,
      message: active
        ? result.body.commandKind === 'EDIT_EXPENSE' ? '这条修改指令已处理，未重复执行。' : 'This entry is already saved. No duplicate was added.'
        : 'This entry was removed. Resending did not restore it.',
      data: active ? { expense: active } : undefined,
    } };
  }

  private async previousChatCommands(scope: string, username: string, commandId: string, limit: number) {
    const { results } = await this.env.DB.prepare(`
      SELECT json_extract(previous.record_json, '$.clientMutationId') AS command_id,
             receipt.value_json AS receipt
      FROM app_chat_messages AS current
      JOIN app_chat_messages AS previous ON previous.scope = current.scope
        AND (previous.timestamp, previous.id) < (current.timestamp, current.id)
      LEFT JOIN app_scope_metadata AS receipt ON receipt.scope = previous.scope
        AND receipt.key = 'chat-command:' || json_array(?1, json_extract(previous.record_json, '$.clientMutationId'))
      WHERE current.scope = ?2 AND current.id = ?3
        AND json_extract(previous.record_json, '$.role') = 'user'
        AND json_extract(previous.record_json, '$.byId') = ?1
        AND json_extract(previous.record_json, '$.clientMutationId') IS NOT NULL
      ORDER BY previous.timestamp DESC, previous.id DESC LIMIT ?4
    `).bind(username, scope, commandId, limit).all<{ command_id: string; receipt: string | null }>();
    return results;
  }

  private async previousResult(username: string, previous: { command_id: string; receipt: string | null }) {
    const flight = this.commandFlights.get('chat-command:' + JSON.stringify([username, previous.command_id]));
    if (flight) return flight.promise;
    return previous.receipt ? (JSON.parse(previous.receipt) as CommandReceipt).result : undefined;
  }

  private async latestChatExpenses(scope: string, username: string, commandId: string): Promise<Expense[]> {
    for (const previous of await this.previousChatCommands(scope, username, commandId, 12)) {
      const result = await this.previousResult(username, previous);
      if (!result || result.body.needsReview || result.body.safeToRetry) return [];
      if (result.body.commandKind !== 'ADD_EXPENSE') continue;
      const data = result.body.data as { expense?: Expense; expenses?: Expense[] } | undefined;
      const ids = data?.expenses?.map(expense => expense.id) ?? (data?.expense ? [data.expense.id] : []);
      // Keep the previous command's full candidate set. If one was removed,
      // do not silently reinterpret an ambiguous reference as another item.
      const current = await Promise.all(ids.map(id => d1GetExpenseById(this.env.DB, scope, id)));
      if (!current.every(expense => expense && expense.deletedAt === undefined && expense.byId === username)) return [];
      return current as Expense[];
    }
    return [];
  }

  /** Durable receipts prevent a resend from repeating any financial action. */
  async runChatCommand(body: Record<string, unknown>, verifiedAccess: VerifiedCommandAccess, onParsed?: ParsedCommandPreview): Promise<CommandResult> {
    this.assertAvailable();
    const scope = verifiedAccess.scope;
    const commandId = body.commandId;
    if (body.userId !== scope || typeof commandId !== 'string' || commandId.length < 8 || commandId.length > 100 ||
        this.env.FINANCE_MEMORY.idFromName(scope).toString() !== this.ctx.id.toString()) {
      throw new Error('Invalid command scope');
    }
    await this.bindScope(scope);
    const { username } = verifiedAccess.account;
    const key = 'chat-command:' + JSON.stringify([username, commandId]);
    const flight = this.commandFlights.get(key);
    if (flight) {
      if (flight.input !== body.input) return { status: 409, body: { success: false, message: 'Message content changed; resend refused.' } };
      const result = await flight.promise;
      if (!(body.resend && (result.body.commandKind === 'QUERY' || result.body.safeToRetry === true))) {
        return this.currentCommandResult(result, scope);
      }
    }

    const run = (async (): Promise<CommandResult> => {
      const db = this.env.DB;
      const metadataRow = db.prepare('SELECT value_json FROM app_scope_metadata WHERE scope = ? AND key = ?');
      const mode = this.env.CHAT_AGENT_MODE;
      const useAgent = !body.readOnlyResend && (mode === 'agent' || (mode !== 'legacy' && scope === verifiedAccess.account.scopeId && mode?.split(',').includes(username)));
      const [[receiptRows, attemptRows, expenseRows], [previous]] = await Promise.all([
        db.batch<Record<string, unknown>>([
          metadataRow.bind(scope, key),
          metadataRow.bind(scope, 'chat-attempt:' + commandId),
          commandExpenseLookup(db, scope, commandId),
        ]),
        useAgent ? this.previousChatCommands(scope, username, commandId, 1) : [],
      ]);
      const receiptJson = receiptRows.results[0]?.value_json;
      const cached = typeof receiptJson === 'string' ? JSON.parse(receiptJson) as CommandReceipt : null;
      const existingExpense = expenseRows.results[0] ?? null;
      if (cached && cached.input !== body.input) {
        return { status: 409, body: { success: false, message: 'Message content changed; resend refused.' } };
      }
      if ((cached?.result && cached.result.status >= 500) || cached?.state === 'running') {
        if (existingExpense?.deleted_at === null && (existingExpense.by_id === username || (!existingExpense.by_id && scope === verifiedAccess.account.scopeId))) {
          const expense = rowToExpense(existingExpense);
          const result = { status: 200, body: { success: true, commandKind: 'ADD_EXPENSE',
            message: 'This entry is already saved. No duplicate was added.', parsedBy: expense.parsedBy, data: { expense } } };
          await this.setMetadata(key, { input: body.input, state: 'done', result });
          return result;
        }
        return { status: 200, body: { success: true, needsReview: true,
          message: cached.state === 'running'
            ? 'The previous request may have been interrupted. Check Activity before adding another entry.'
            : 'The previous request could not be verified. Check Activity before adding another entry.' } };
      }
      if (cached?.result && !(body.resend && (cached.result.body.commandKind === 'QUERY' || cached.result.body.safeToRetry === true))) {
        return this.currentCommandResult(cached.result, scope);
      }
      if (!cached) {
        const attemptJson = attemptRows.results[0]?.value_json;
        const attempt = typeof attemptJson === 'string' ? JSON.parse(attemptJson) as LegacyAttempt : null;
        if (attempt?.username === username && attempt.legacyReceipt) {
          const result = { status: 200, body: attempt.legacyReceipt };
          await this.setMetadata(key, { input: body.input, state: 'done', result });
          return this.currentCommandResult(result, scope);
        }
      }

      // Classification and parsing are read-only. Mutations wait for the durable
      // running receipt so a disconnected client cannot cause a duplicate write.
      const beforeMutation = this.setMetadata(key, { input: body.input, state: 'running' });
      void beforeMutation.catch(() => {});
      const resultRequest = new Request('https://internal.invalid/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...body, idempotencyKey: commandId,
          readOnlyResend: Boolean(body.readOnlyResend || (body.resend && cached?.result?.body.commandKind === 'QUERY')),
        }),
      });
      const replyUser = body.persistReplyFor as Record<string, unknown> | undefined;
      let result: CommandResult;
      let expenseReceiptCommitted = false;
      let replySaved = false;
      try {
        const AI = financeAI(this.env);
        const response = await executeVoiceCommand(resultRequest, { ...this.env, AI }, verifiedAccess, onParsed, {
          existingExpense, beforeMutation,
          prepareExpenseReceipt: (expenseId, finalResult) => {
            const receipt = db.prepare(`
            INSERT INTO app_scope_metadata(scope, key, value_json)
            SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM expenses WHERE scope = ? AND id = ? AND idempotency_key = ?)
            ON CONFLICT(scope, key) DO UPDATE SET value_json = excluded.value_json
          `).bind(scope, key, JSON.stringify({ input: body.input, state: 'done', result: finalResult }), scope, expenseId, commandId);
            const reply = replyUser && commandReplyStatement(db, verifiedAccess, replyUser, finalResult);
            return reply ? [receipt, reply] : [receipt];
          },
          expenseReceiptCommitted: persisted => { expenseReceiptCommitted = true; replySaved = persisted; },
          agent: useAgent ? {
            plan: async (input, date) => {
              const followup = amountFollowup.test(input.normalize('NFKC'));
              // Direct amount replies may depend on an in-flight clarification.
              // Independent messages use the stored receipt without waiting.
              const result = previous && (followup
                ? await this.previousResult(username, previous)
                : previous.receipt ? (JSON.parse(previous.receipt) as CommandReceipt).result : undefined);
              const pending = result?.body.draft as Draft | undefined;
              try {
                return await planChat(AI, input, date, pending);
              } catch (error) {
                if (pending) return { action: 'clarify', draft: pending, invalidAmount: true };
                throw error;
              }
            },
            resolveLatest: () => this.latestChatExpenses(scope, username, commandId),
          } : undefined,
          deferAudit: onParsed && typeof this.ctx.waitUntil === 'function'
            ? task => this.ctx.waitUntil(task)
            : undefined,
        });
        result = { status: response.status, body: await response.json() as Record<string, unknown> };
      } catch {
        result = { status: 503, body: { success: false, message: 'Unable to finish the request. Check your records before resending.' } };
      }
      await beforeMutation;
      if (!expenseReceiptCommitted) {
        const finalReceipt = { input: body.input, state: 'done', result };
        const reply = replyUser && commandReplyStatement(db, verifiedAccess, replyUser, result);
        if (reply) {
          try {
            const [, persisted] = await db.batch([this.metadataStatement(scope, key, finalReceipt), reply]);
            replySaved = Boolean(persisted.meta.changes);
          } catch {
            await this.setMetadata(key, finalReceipt);
          }
        } else {
          await this.setMetadata(key, finalReceipt);
        }
      }
      if (replySaved) result.body.replySaved = true;
      return result;
    })();
    const entry = { input: body.input, promise: run };
    this.commandFlights.set(key, entry);
    try {
      return await run;
    } finally {
      if (this.commandFlights.get(key) === entry) this.commandFlights.delete(key);
    }
  }

  private assertAvailable(): void {
    if (this.env.APP_STORAGE_MODE === 'migration') throw new Error('Storage migration in progress');
  }

  async bindScope(scope: string): Promise<void> {
    if (this.scopeCache && this.scopeCache !== scope) throw new Error('Scope identity mismatch');
    this.scopeCache = scope;
    if (this.env.APP_STORAGE_MODE === 'd1' && this.boundD1Scope !== scope) {
      await this.migrateToD1(scope);
      this.boundD1Scope = scope;
      if (await this.ctx.storage.getAlarm() === null) await this.scheduleNextAlarm();
    }
  }

  override extractScope(): string {
    return this.scopeCache || this.ctx.id.name || 'default';
  }

  private async scope(): Promise<string> {
    if (this.scopeCache) return this.scopeCache;
    const row = await this.env.DB.prepare('SELECT scope FROM app_legacy_objects WHERE object_id = ?')
      .bind(this.ctx.id.toString()).first<{ scope: string | null }>();
    const scope = row?.scope || this.ctx.id.name;
    if (!scope) throw new Error('Scope identity is unknown; refusing to read/write a default scope');
    this.scopeCache = scope;
    return scope;
  }

  async migrateToD1(scope: string): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const objectId = this.ctx.id.toString();
      const mapping = await this.env.DB.prepare('SELECT scope FROM app_legacy_objects WHERE object_id = ?')
        .bind(objectId).first<{ scope: string | null }>();
      if (mapping?.scope && mapping.scope !== scope) throw new Error('Scope identity mismatch');
      if (!await migrationComplete(this.env.DB, `finance-v1:${objectId}`)) {
        await migrateFinanceScope(this.env.DB, objectId, scope, await readLegacyStorage(this.ctx.storage));
      }
      this.scopeCache = scope;
    });
  }

  async verifyArchive(): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(() =>
      verifyLegacyArchive(this.env.DB, this.ctx.id.toString(), this.ctx.storage));
  }

  async archiveToD1(): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const objectId = this.ctx.id.toString();
      if (await migrationComplete(this.env.DB, `archive-v1:${objectId}`)) return;
      await archiveLegacyObject(this.env.DB, objectId, await readLegacyStorage(this.ctx.storage));
    });
  }

  override async scheduleNextAlarm(): Promise<void> {
    if (this.env.APP_STORAGE_MODE === 'legacy' || !this.env.APP_STORAGE_MODE) return super.scheduleNextAlarm();
    // Operational alarm state stays with Cloudflare; never update legacy business keys.
    await this.ctx.storage.setAlarm(this.getNextOccurrence().getTime());
  }

  override async alarm(): Promise<void> {
    if (this.env.APP_STORAGE_MODE === 'migration') {
      await this.ctx.storage.setAlarm(Date.now() + 60000);
      return;
    }
    if (this.env.APP_STORAGE_MODE === 'd1') await this.scope();
    await super.alarm();
  }

  async catchUpSubscriptions(reference: number): Promise<void> {
    this.assertAvailable();
    await this.scope();
    await super.alarm(new Date(reference), false);
  }

  override async addExpense(expense: Expense): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.addExpense(expense);
    await d1AddExpense(this.env.DB, await this.scope(), expense);
  }
  override async getExpenses(): Promise<Expense[]> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.getExpenses();
    return d1GetExpenses(this.env.DB, await this.scope());
  }
  override async deleteExpense(id: string): Promise<boolean> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.deleteExpense(id);
    return !!await d1SoftDeleteExpense(this.env.DB, await this.scope(), id);
  }
  override async updateExpense(id: string, patch: Partial<Expense>): Promise<Expense | null> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.updateExpense(id, patch);
    return d1UpdateExpense(this.env.DB, await this.scope(), id, patch);
  }
  override async clearExpenses(): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.clearExpenses();
    await d1ClearExpenses(this.env.DB, await this.scope());
  }
  override async importExpenses(expenses: Expense[]): Promise<number> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.importExpenses(expenses);
    return d1ImportExpenses(this.env.DB, await this.scope(), expenses);
  }
  override async getChatMessages(): Promise<ChatMessage[]> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.getChatMessages();
    return d1GetChat(this.env.DB, await this.scope());
  }
  override async addChatMessage(message: ChatMessage): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.addChatMessage(message);
    await d1AddChat(this.env.DB, await this.scope(), message);
  }
  override async importChatMessages(messages: ChatMessage[]): Promise<number> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.importChatMessages(messages);
    return d1ImportChat(this.env.DB, await this.scope(), messages);
  }
  override async clearChatMessages(): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.clearChatMessages();
    await d1ClearChat(this.env.DB, await this.scope());
  }

  private async metadata<T>(key: string, fallback: T): Promise<T> {
    const row = await this.env.DB.prepare('SELECT value_json FROM app_scope_metadata WHERE scope = ? AND key = ?')
      .bind(await this.scope(), key).first<{ value_json: string }>();
    return row ? JSON.parse(row.value_json) as T : fallback;
  }
  private metadataStatement(scope: string, key: string, value: unknown): D1PreparedStatement {
    return this.env.DB.prepare('INSERT INTO app_scope_metadata (scope, key, value_json) VALUES (?, ?, ?) ON CONFLICT (scope, key) DO UPDATE SET value_json = excluded.value_json')
      .bind(scope, key, JSON.stringify(value));
  }
  private async setMetadata(key: string, value: unknown): Promise<void> {
    await this.metadataStatement(await this.scope(), key, value).run();
  }
  override async getFamilyMembers() {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.getFamilyMembers();
    return this.metadata<Array<{ id: string; name: string; emoji: string }>>('familyMembers', []);
  }
  override async setFamilyMembers(members: Array<{ id: string; name: string; emoji: string }>): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.setFamilyMembers(members);
    await this.setMetadata('familyMembers', members);
  }
  override async getFamilyOwnerId(): Promise<string | null> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.getFamilyOwnerId();
    return this.metadata<string | null>('familyOwnerId', null);
  }
  override async setFamilyOwnerId(id: string): Promise<void> {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.setFamilyOwnerId(id);
    await this.setMetadata('familyOwnerId', id);
  }
  override async removeFamilyMember(id: string) {
    this.assertAvailable();
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.removeFamilyMember(id);
    const next = (await this.getFamilyMembers()).filter((member) => member.id !== id);
    await this.setFamilyMembers(next);
    return next;
  }
  override async dumpStorageForBackup(parts = ['expenses', 'chat', 'metadata']): Promise<Record<string, unknown>> {
    if (this.env.APP_STORAGE_MODE !== 'd1') return Object.fromEntries(await readLegacyStorage(this.ctx.storage));
    const scope = await this.scope();
    const [metadata, expenses, chatMessages] = await Promise.all([
      parts.includes('metadata') ? this.env.DB.prepare('SELECT key, value_json FROM app_scope_metadata WHERE scope = ?')
        .bind(scope).all<{ key: string; value_json: string }>() : undefined,
      parts.includes('expenses') ? d1GetExpenses(this.env.DB, scope) : undefined,
      parts.includes('chat') ? d1GetChat(this.env.DB, scope) : undefined,
    ]);
    return { ...Object.fromEntries((metadata?.results || []).map(row => [row.key, JSON.parse(row.value_json)])),
      ...(expenses ? { expenses } : {}), ...(chatMessages ? { chatMessages } : {}) };
  }
  override async backupKeysToD1(_keys: string[]): Promise<void> {
    if (this.env.APP_STORAGE_MODE !== 'd1') return super.backupKeysToD1(_keys);
    await writeDoStorageBackup(this.env.DB, 'FinanceMemory', await this.scope(), await this.dumpStorageForBackup());
  }
  override async restoreStorageFromBackup(opts?: { keys?: string[] }): Promise<{ restored: string[]; missing: string[] }> {
    if (this.env.APP_STORAGE_MODE !== 'd1') throw new Error('Restore requires D1 storage mode');
    const rows = await readDoStorageBackup(this.env.DB, 'FinanceMemory', await this.scope());
    const wanted = opts?.keys?.length ? new Set(opts.keys) : null;
    const restored: string[] = [];
    for (const row of rows) {
      if (wanted && !wanted.has(row.key)) continue;
      if (row.key === 'chatMessages') await this.importChatMessages(JSON.parse(row.value) as ChatMessage[]);
      // Financial records are already authoritative in D1; never revive old/deleted expenses.
      else if (row.key === 'expenses') continue;
      else if (await this.metadata(row.key, null) === null) await this.setMetadata(row.key, JSON.parse(row.value));
      restored.push(row.key);
    }
    this.broadcastChange({ type: 'sync-refresh', by: 'system' });
    return { restored, missing: wanted ? [...wanted].filter((key) => !restored.includes(key)) : [] };
  }
}
