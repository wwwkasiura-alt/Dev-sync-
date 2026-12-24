import type { AgentRole } from '../types';

export interface AiProjectContext {
  name?: string;
  type?: string;
  files?: Array<{ path: string; content: string; language?: string }>;
}

export interface AiPromptTurn {
  agent: AgentRole;
  name: string;
  text: string;
  suggestedPatch?: unknown;
  suggestedPatches?: unknown[];
}

export interface AgentOrderResult {
  dialogue: AiPromptTurn[];
}

const VALID_ROLES: AgentRole[] = ['architect', 'coder', 'reviewer', 'devops'];

export function stripJsonFences(value: string): string {
  return value.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

export function extractProviderText(upstreamData: any): string {
  return String(
    upstreamData?.choices?.[0]?.message?.content ||
      upstreamData?.choices?.[0]?.text ||
      ''
  ).trim();
}

export function buildAssistantPrompt(params: {
  order: string;
  targetAgent?: 'all' | AgentRole;
  projectContext?: AiProjectContext;
  conversationHistory?: any[];
}): string {
  const { order, targetAgent = 'all', projectContext, conversationHistory = [] } = params;

  const filesOverview =
    projectContext?.files
      ?.map((file) => {
        const content = String(file.content || '');
        const truncatedContent =
          content.length > 10000
            ? content.slice(0, 10000) + '\n// ... [remaining content trimmed for context]'
            : content;
        return `File: ${file.path}\nContent:\n\`\`\`${file.language || ''}\n${truncatedContent}\n\`\`\``;
      })
      .join('\n\n') || 'No files';

  const historyText = Array.isArray(conversationHistory)
    ? conversationHistory
        .slice(-8)
        .map((message: any) => {
          const speaker = message.sender === 'user' ? 'User' : 'AI Assistant';
          return `${speaker}: ${String(message.text || '').slice(0, 1500)}`;
        })
        .join('\n')
    : '';

  return `You are DevSync AI, a senior full-stack coding assistant inside a Universal Multi-Language Coding & Execution Workspace.
Project Name: ${projectContext?.name || 'Project'}
Project Type: ${projectContext?.type || 'generic-code'}

CURRENT PROJECT FILES:
${filesOverview}

RECENT CONVERSATION:
${historyText || 'No previous conversation.'}

USER'S REQUEST:
"${order}"

${targetAgent === 'all' ? 'The user is talking to you directly.' : `The user addressed the ${targetAgent} capability; handle it yourself.`}

RULES:
- Answer as a single AI Assistant. Do not invent team members or split the answer between agents.
- Understand Hindi, Hinglish and English naturally.
- Explain root causes clearly, then give complete, runnable code without placeholders or truncated sections.
- If multiple files must change, return every change in "suggestedPatches".
- Prefer edits that preserve the user's existing architecture and data.

Respond with pure JSON in exactly this shape:
{
  "dialogue": [
    {
      "agent": "coder",
      "name": "AI Assistant",
      "text": "Short explanation and summary of the fix",
      "suggestedPatches": [
        {
          "filePath": "path/to/file.ext",
          "action": "edit",
          "newContent": "complete file content",
          "summary": "what changed"
        }
      ]
    }
  ]
}

Return exactly one dialogue entry. Omit "suggestedPatches" when no code change is needed. Return pure JSON only.`;
}

function normalizePatch(patch: any) {
  if (!patch || typeof patch !== 'object') return null;
  const filePath = typeof patch.filePath === 'string' ? patch.filePath.trim() : '';
  const newContent = typeof patch.newContent === 'string' ? patch.newContent : '';
  if (!filePath || !newContent) return null;
  return {
    filePath,
    action: patch.action === 'create' ? 'create' : 'edit',
    newContent,
    summary: String(patch.summary || patch.comment || 'AI suggested update'),
  };
}

export function parseAssistantResponse(rawText: string): AgentOrderResult | null {
  let parsed: any;
  try {
    parsed = JSON.parse(stripJsonFences(rawText));
  } catch {
    return null;
  }

  const rawDialogue = Array.isArray(parsed?.dialogue)
    ? parsed.dialogue
    : parsed?.text || parsed?.suggestedPatch || parsed?.suggestedPatches
    ? [parsed]
    : [];

  const dialogue = rawDialogue
    .map((turn: any): AiPromptTurn | null => {
      if (!turn || typeof turn !== 'object') return null;
      const text = String(turn.text || '').trim();
      const rawPatches = Array.isArray(turn.suggestedPatches)
        ? turn.suggestedPatches
        : turn.suggestedPatch
        ? [turn.suggestedPatch]
        : [];
      const suggestedPatches = rawPatches.map(normalizePatch).filter(Boolean) as any[];

      if (!text && suggestedPatches.length === 0) return null;

      return {
        agent: VALID_ROLES.includes(turn.agent) ? turn.agent : 'coder',
        name: 'AI Assistant',
        text,
        suggestedPatches: suggestedPatches.length > 0 ? suggestedPatches : undefined,
        suggestedPatch: suggestedPatches.length > 0 ? suggestedPatches[0] : undefined,
      };
    })
    .filter(Boolean) as AiPromptTurn[];

  if (dialogue.length === 0) return null;
  return { dialogue };
}
