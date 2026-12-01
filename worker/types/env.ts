import type { FinanceMemory } from '../durable-objects/FinanceMemory';
import type { UserRegistry } from '../durable-objects/UserRegistry';

export interface Env {
  AI: Ai;
  CHAT_AGENT_MODE?: string;
  CHAT_AGENT_QUERIES?: string;
  AI_TASK_TOKEN_BUDGETS?: string;
  AI_SUCCESS_LOG_RATE?: string;
  AI_PROVIDER?: 'cloudflare' | 'deepseek' | 'openrouter';
  OPENROUTER_API_KEY?: string;
  "DEEPSEEK-API-KEY"?: string;
  FINANCE_MEMORY: DurableObjectNamespace<FinanceMemory>;
  USER_REGISTRY: DurableObjectNamespace<UserRegistry>;
  DB: D1Database;
  AUTH_PASSWORD?: string;
  STORAGE_MIGRATION_TOKEN?: string;
  APP_STORAGE_MODE?: 'legacy' | 'migration' | 'd1';
  ASSETS: Fetcher;
}
