import { AgentRole, Project } from '../types';
import { getE2BKey, getAiApiKey, setAiApiKey, clearAiApiKey } from './secretStorage';

export const AI_SETTINGS_KEY = 'codesquad_ai_settings_v1';

export const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';

export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

// P0 security: the API key lives in secretStorage (sessionStorage by default),
// never in the localStorage settings blob. baseUrl/model are non-secret prefs
// and stay in localStorage.
export function getAiConfig(): AiConfig {
  let baseUrl = DEFAULT_AI_BASE_URL;
  let model = DEFAULT_AI_MODEL;
  try {
    const raw = localStorage.getItem(AI_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      baseUrl = String(parsed.baseUrl || DEFAULT_AI_BASE_URL).trim() || DEFAULT_AI_BASE_URL;
      model = String(parsed.model || DEFAULT_AI_MODEL).trim() || DEFAULT_AI_MODEL;
    }
  } catch {
    // ignore malformed settings
  }
  return { baseUrl, apiKey: getAiApiKey(), model };
}

export function saveAiConfig(config: AiConfig, remember = false): void {
  localStorage.setItem(
    AI_SETTINGS_KEY,
    JSON.stringify({
      baseUrl: config.baseUrl.trim(),
      apiKey: '',
      model: config.model.trim(),
    })
  );
  setAiApiKey(config.apiKey, remember);
}

export function clearAiConfig(): void {
  localStorage.removeItem(AI_SETTINGS_KEY);
  clearAiApiKey();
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

  return requestViaProxy(config, params);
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
