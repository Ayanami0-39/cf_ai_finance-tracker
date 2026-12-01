import type { Env } from '../types/env';
import { GLM_MODEL } from './extract-ai-text';

type ChatRequest = {
  messages: Array<{ role: string; content: string }>;
  max_tokens?: number;
  temperature?: number;
  financeTask?: 'analysis' | 'intent' | 'expense' | 'agent';
};
type Completion = {
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    completion_tokens_details?: { reasoning_tokens?: number };
    prompt_tokens_details?: { cached_tokens?: number };
    prompt_cache_hit_tokens?: number;
    prompt_cache_miss_tokens?: number;
  };
  error?: { message?: string; metadata?: { raw?: string } };
  choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
};

// Provider messages can contain request content. Log categories only.
function providerErrorKind(error: unknown): string {
  const message = String(error ?? '');
  if (/reasoning|thinking/i.test(message)) return 'reasoning_parameter';
  if (/json.schema|structured output|response.format/i.test(message)) return 'structured_output';
  if (/max.tokens|token limit|context length/i.test(message)) return 'token_limit';
  if (/api key|credential|authorization/i.test(message)) return 'credential';
  if (/provider|endpoint|routing/i.test(message)) return 'routing';
  return 'unclassified';
}

const schemas = {
  intent: {
    name: 'finance_intent',
    properties: {
      intent: { type: 'string', enum: ['ADD_EXPENSE', 'QUERY', 'DELETE_EXPENSE', 'MANAGE_SUBSCRIPTION', 'HELP', 'UNKNOWN'] },
      confidence: { type: 'number' },
    },
  },
  expense: {
    name: 'finance_transaction',
    properties: {
      type: { type: 'string', enum: ['expense', 'income'] },
      amount: { type: 'number' },
      merchant: { type: 'string' },
      category: { type: 'string', enum: [
        'Food & Dining', 'Transportation', 'Shopping', 'Entertainment', 'Bills & Utilities',
        'Healthcare', 'Education', 'Personal Care', 'Travel', 'Other', 'Income',
      ] },
      date: { type: ['string', 'null'], description: 'YYYY-MM-DD, or null if not mentioned' },
    },
  },
};

function validateStructuredOutput(content: string, task: 'intent' | 'expense'): string {
  const value: unknown = JSON.parse(content);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a JSON object');
  }
  const fields = value as Record<string, unknown>;
  const properties = schemas[task].properties;
  if (Object.keys(fields).length !== Object.keys(properties).length ||
      !Object.keys(properties).every(key => Object.hasOwn(fields, key))) {
    throw new Error('Unexpected or missing fields');
  }
  if (task === 'intent') {
    if (!schemas.intent.properties.intent.enum.some(intent => intent === fields.intent) ||
        typeof fields.confidence !== 'number' || !(fields.confidence >= 0 && fields.confidence <= 1)) {
      throw new Error('Invalid intent fields');
    }
  } else {
    const { type, amount, merchant, category, date } = fields;
    if ((type !== 'expense' && type !== 'income') ||
        typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 ||
        !Number.isSafeInteger(Math.round(amount * 100)) || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001 ||
        typeof merchant !== 'string' || !merchant.trim() ||
        !schemas.expense.properties.category.enum.some(item => item === category) ||
        (type === 'income') !== (category === 'Income') ||
        (date !== null && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date))) {
      throw new Error('Invalid transaction fields');
    }
  }
  return JSON.stringify(fields);
}

/** Adapt the configured provider to the app's existing AI.run contract. */
export function financeAI(env: Env): Ai {
  const directKey = env['DEEPSEEK-API-KEY'];
  const useOpenRouter = Boolean(env.OPENROUTER_API_KEY && env.AI_PROVIDER === 'openrouter');
  const key = useOpenRouter ? env.OPENROUTER_API_KEY : directKey;
  if (!key && !env.AI) return env.AI;
  const provider = useOpenRouter ? 'openrouter' : 'deepseek';
  const endpoint = useOpenRouter
    ? 'https://openrouter.ai/api/v1/chat/completions'
    : 'https://api.deepseek.com/chat/completions';
  const providerModel = useOpenRouter ? 'deepseek/deepseek-v4-flash-0731' : 'deepseek-flash';
  const original = env.AI as unknown as { run(model: string, input: unknown): Promise<unknown> };
  const run = async (model: string, options: ChatRequest) => {
    const { financeTask, ...input } = options;
    const timeoutMs = financeTask === 'agent' || options.max_tokens === 50 ? 30000 : 12000;
    if (!key || model !== GLM_MODEL || (financeTask !== 'analysis' && env.AI_PROVIDER === 'cloudflare')) {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try { return await Promise.race([original.run(model, input), new Promise<never>((_resolve, reject) => { timeout=setTimeout(()=>reject(new Error('AI response timed out')),timeoutMs); })]); }
      finally { if(timeout)clearTimeout(timeout); }
    }
    const structuredTask = financeTask === 'intent' || financeTask === 'expense' ? financeTask : undefined;
    const schema = structuredTask ? schemas[structuredTask] : undefined;
    const budget = Number(financeTask && env.AI_TASK_TOKEN_BUDGETS?.split(',').find(pair => pair.startsWith(financeTask + '='))?.split('=')[1]);
    const maxTokens = Number.isInteger(budget) && budget >= 256 && budget <= 2048 ? budget : 2048;
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let status = 0;
    let errorKind: string | undefined;
    let usage: Completion['usage'];
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: providerModel,
          messages: options.messages,
          max_tokens: maxTokens,
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
          ...(useOpenRouter ? { reasoning: { enabled: true, exclude: true } } : { reasoning_effort: 'low' }),
          ...(schema && useOpenRouter ? {
            provider: { require_parameters: true },
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: schema.name, strict: true,
                schema: { type: 'object', properties: schema.properties,
                  required: Object.keys(schema.properties), additionalProperties: false },
              },
            },
          } : schema || financeTask === 'agent' ? { response_format: { type: 'json_object' } } : {}),
          stream: false,
        }),
        signal: controller.signal,
      });
      status = response.status;
      const result = await response.json().catch(() => ({})) as Completion;
      if (!response.ok || result.error) {
        errorKind = providerErrorKind([result.error?.message, result.error?.metadata?.raw].join(' '));
        throw new Error('Provider request failed');
      }
      usage = result.usage;
      const choice = result.choices?.[0];
      const content = choice?.message?.content;
      if (choice?.finish_reason === 'length') errorKind = 'output_truncated';
      if (typeof content !== 'string' || !content.trim() ||
          choice?.finish_reason === 'length' || choice?.finish_reason === 'error') {
        errorKind ??= 'incomplete_response';
        throw new Error('Provider returned an incomplete response');
      }
      if (structuredTask) {
        try {
          return { response: validateStructuredOutput(content, structuredTask) };
        } catch {
          errorKind = 'invalid_structured_response';
          throw new Error('Provider returned invalid fields');
        }
      }
      return { response: content };
    } catch {
      // Existing callers supply local parsing/report fallbacks. Never expose response
      // bodies, request content or credentials, or add a second slow provider request.
      throw new Error('AI request unavailable');
    } finally {
      clearTimeout(timer);
      const cacheHitTokens = useOpenRouter ? usage?.prompt_tokens_details?.cached_tokens : usage?.prompt_cache_hit_tokens;
      const cacheMissTokens = useOpenRouter
        ? typeof cacheHitTokens === 'number' && typeof usage?.prompt_tokens === 'number'
          ? Math.max(0, usage.prompt_tokens - cacheHitTokens)
          : undefined
        : usage?.prompt_cache_miss_tokens;
      const rate = env.AI_SUCCESS_LOG_RATE === undefined ? 1 : Number(env.AI_SUCCESS_LOG_RATE);
      if (status !== 200 || errorKind || (Number.isFinite(rate) && Math.random() < rate)) {
        console.info('[finance-ai]', JSON.stringify({
          provider, model: providerModel, task: financeTask, durationMs: Date.now() - startedAt,
          status, errorKind, maxTokens, cacheHitTokens, cacheMissTokens,
          completionTokens: usage?.completion_tokens, reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens,
        }));
      }
    }
  };
  return { run } as unknown as Ai;
}
