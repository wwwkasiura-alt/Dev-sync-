import { AgentRole, Project } from '../types';
import { buildAssistantPrompt, extractProviderText, parseAssistantResponse } from './aiPrompt';

export const AI_SETTINGS_KEY = 'codesquad_ai_settings_v1';
export const E2B_KEY_STORAGE = 'codesquad_e2b_key_v1';

export const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function getAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        baseUrl: String(parsed.baseUrl || DEFAULT_AI_BASE_URL).trim() || DEFAULT_AI_BASE_URL,
        apiKey: String(parsed.apiKey || '').trim(),
        model: String(parsed.model || DEFAULT_AI_MODEL).trim() || DEFAULT_AI_MODEL,
      };
    }
  } catch {
    // ignore malformed settings
  }
  return { baseUrl: DEFAULT_AI_BASE_URL, apiKey: '', model: DEFAULT_AI_MODEL };
}

export function saveAiConfig(config: AiConfig): void {
  localStorage.setItem(
    AI_SETTINGS_KEY,
    JSON.stringify({
      baseUrl: config.baseUrl.trim(),
      apiKey: config.apiKey.trim(),
      model: config.model.trim(),
    })
  );
}

export function clearAiConfig(): void {
  localStorage.removeItem(AI_SETTINGS_KEY);
}

export function getE2BKey(): string {
  try {
    return (localStorage.getItem(E2B_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveE2BKey(key: string): void {
  const trimmed = key.trim();
  if (trimmed) {
    localStorage.setItem(E2B_KEY_STORAGE, trimmed);
  } else {
    localStorage.removeItem(E2B_KEY_STORAGE);
  }
}

function buildHeaders(config: AiConfig): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'X-AI-Base-Url': config.baseUrl,
    'X-AI-Api-Key': config.apiKey,
    'X-AI-Model': config.model,
  };
}

export interface AgentOrderResult {
  dialogue: Array<{
    agent: AgentRole;
    name: string;
    text: string;
    suggestedPatch?: any;
    suggestedPatches?: any[];
  }>;
}

const DIRECT_TIMEOUT_MS = 45000;

class DirectUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectUnavailableError';
  }
}

async function requestDirect(
  config: AiConfig,
  prompt: string,
  order: string
): Promise<AgentOrderResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DIRECT_TIMEOUT_MS);

  let upstream: Response;
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.7,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: `Execute this direct order now: ${order}` },
        ],
      }),
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('AI provider timeout after 45 seconds');
    }
    throw new DirectUnavailableError(
      'Direct browser call to the AI provider was blocked (likely CORS). Using the secure proxy instead.'
    );
  } finally {
    clearTimeout(timeout);
  }

  const upstreamText = await upstream.text();
  let upstreamData: any = null;
  try {
    upstreamData = JSON.parse(upstreamText);
  } catch {
    upstreamData = null;
  }

  if (!upstream.ok) {
    const providerMessage =
      upstreamData?.error?.message ||
      upstreamData?.message ||
      upstreamText.slice(0, 400) ||
      'AI provider request failed';
    throw new Error(`AI provider error (${upstream.status}): ${providerMessage}`);
  }

  const responseText = extractProviderText(upstreamData);
  if (!responseText) {
    throw new Error('AI provider returned an empty response');
  }

  const parsed = parseAssistantResponse(responseText);
  if (!parsed) {
    throw new Error('AI provider did not return valid JSON. Try another model.');
  }
  return parsed;
}

async function requestViaProxy(
  config: AiConfig,
  params: {
    order: string;
    targetAgent: 'all' | AgentRole;
    project: Project;
    conversationHistory: any[];
  }
): Promise<AgentOrderResult> {
  const response = await fetch('/api/agents/order', {
    method: 'POST',
    headers: buildHeaders(config),
    body: JSON.stringify({
      order: params.order,
      targetAgent: params.targetAgent,
      projectContext: {
        name: params.project.name,
        type: params.project.type,
        files: params.project.files.map((file) => ({
          path: file.path,
          content: file.content,
          language: file.language,
        })),
      },
      conversationHistory: params.conversationHistory.slice(-8),
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `AI request failed (${response.status})`);
  }
  return data as AgentOrderResult;
}

export async function requestAgentOrder(params: {
  order: string;
  targetAgent: 'all' | AgentRole;
  project: Project;
  conversationHistory: any[];
}): Promise<AgentOrderResult> {
  const config = getAiConfig();
  if (!config.apiKey) {
    throw new Error('AI API key missing. Open Settings and add your own key.');
  }

  const prompt = buildAssistantPrompt({
    order: params.order,
    targetAgent: params.targetAgent,
    projectContext: {
      name: params.project.name,
      type: params.project.type,
      files: params.project.files.map((file) => ({
        path: file.path,
        content: file.content,
        language: file.language,
      })),
    },
    conversationHistory: params.conversationHistory.slice(-8),
  });

  try {
    return await requestDirect(config, prompt, params.order);
  } catch (err: any) {
    if (err instanceof DirectUnavailableError) {
      return requestViaProxy(config, params);
    }
    throw err;
  }
}

export async function testAiConnection(config: AiConfig): Promise<string> {
  if (!config.apiKey.trim()) {
    throw new Error('API key is required');
  }
  const response = await fetch('/api/agents/test', {
    method: 'POST',
    headers: buildHeaders(config),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `Connection failed (${response.status})`);
  }
  return data?.message || 'Connected successfully';
}

export async function requestE2BStatus(): Promise<boolean> {
  const key = getE2BKey();
  if (!key) return false;
  const response = await fetch('/api/e2b/status', {
    headers: { 'X-E2B-Api-Key': key },
  });
  if (!response.ok) return false;
  const data = await response.json().catch(() => ({}));
  return Boolean(data?.hasApiKey);
}
