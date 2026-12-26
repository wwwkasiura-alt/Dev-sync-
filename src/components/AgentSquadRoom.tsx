import React, { useState, useRef, useEffect } from 'react';
import {
  Brain,
  Check,
  RotateCcw,
  Terminal,
  Users,
  CornerDownLeft,
  ChevronRight,
  Zap,
  Files,
  FilePlus,
  FileEdit,
  Play
} from 'lucide-react';
import { AgentChatMessage, AgentRole, CodePatch, Project, ExecutionResult, AgentInfo } from '../types';
import { readJsonResponse, jsonFallbackError } from '../utils/apiResponse';
import { getE2BKey } from '../lib/secretStorage';

interface AgentSquadRoomProps {
  project: Project;
  agents: AgentInfo[];
  messages: AgentChatMessage[];
  onSendOrder: (orderText: string, targetAgent: 'all' | AgentRole) => Promise<void>;
  isLoading: boolean;
  onApplyPatch: (patch: CodePatch) => void;
  onApplyMultiplePatches?: (patches: CodePatch[]) => void;
  onOpenMatrixModal?: () => void;
  aiConfigured?: boolean;
  onOpenSettings?: () => void;
}

export const AgentSquadRoom: React.FC<AgentSquadRoomProps> = ({
  project,
  messages,
  onSendOrder,
  isLoading,
  onApplyPatch,
  onApplyMultiplePatches,
  onOpenMatrixModal,
  aiConfigured = false,
  onOpenSettings,
}) => {
  const [inputText, setInputText] = useState('');
  const [testingPatchKey, setTestingPatchKey] = useState<string | null>(null);
  const [patchExecutionResults, setPatchExecutionResults] = useState<Record<string, ExecutionResult>>({});
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleTestPatchCode = async (patch: CodePatch, uniqueKey: string) => {
    if (testingPatchKey) return;
    setTestingPatchKey(uniqueKey);

    const ext = patch.filePath.split('.').pop() || 'py';
    try {
      const res = await fetch('/api/code/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-E2B-Api-Key': getE2BKey() },
        body: JSON.stringify({
          code: patch.newContent,
          language: ext,
          filePath: patch.filePath,
        }),
      });

      const data = await readJsonResponse(res);
      if (!data) throw new Error(jsonFallbackError(res.status));
      setPatchExecutionResults((prev) => ({
        ...prev,
        [uniqueKey]: {
          stdout: data.stdout || '',
          stderr: data.stderr || '',
          exitCode: data.exitCode ?? 0,
          executionTimeMs: data.executionTimeMs ?? 0,
          language: data.language || ext,
          status: data.status || (data.exitCode === 0 ? 'success' : 'error'),
          isWebPreview: data.isWebPreview,
          timestamp: Date.now(),
        },
      }));
    } catch (err: any) {
      setPatchExecutionResults((prev) => ({
        ...prev,
        [uniqueKey]: {
          stdout: '',
          stderr: err.message || 'Execution failed',
          exitCode: 1,
          executionTimeMs: 0,
          language: ext,
          status: 'error',
          timestamp: Date.now(),
        },
      }));
    } finally {
      setTestingPatchKey(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || isLoading) return;
    const text = inputText;
    setInputText('');
    onSendOrder(text, 'all');
  };

  const isAndroid = project.type === 'android-apk';
  const quickOrders = [
    {
      label: '🐍 Python Data & Algo',
      text: 'Python mein ek efficient data processing algorithm banao with prime numbers & benchmarking stats in `script.py`.',
    },
    {
      label: '🔷 TypeScript State & Logic',
      text: 'TypeScript mein modular state manager aur server metrics logic implement karo in `src/metrics.ts`.',
    },
    {
      label: '🗄️ SQL Database Schema',
      text: 'SQLite schema banao with users, transactions tables aur analytical aggregation queries in `schema.sql`.',
    },
    {
      label: '🐚 Shell Pipeline Script',
      text: 'Bash automation script likho jo environment probe, disk check aur build artifact validation kare in `deploy.sh`.',
    },
    {
      label: isAndroid ? '🚀 Compose FAB & Counter' : '🚀 React Interactive Component',
      text: isAndroid 
        ? 'Project UI screen mein ek modern Floating Action Button aur reactive state counter add karo with clean Compose animation.'
        : 'App UI mein modern interactive buttons aur reactive state handlers add karo with clean styling.',
    },
    {
      label: '🛡️ Full Code & Security Audit',
      text: 'Is project ke code ko review karo, check for memory leaks, type safety, null pointers, and potential crashes.',
    }
  ];

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent text-white lg:flex-row">
      
      {/* Left Column: Quick commands only */}
      <aside className="flex max-h-[42dvh] w-full shrink-0 flex-col overflow-y-auto border-b border-purple-500/20 bg-black/50 p-3 sm:p-4 lg:max-h-none lg:w-72 lg:border-b-0 lg:border-r">
        
        <div className="flex items-center gap-2 mb-4">
          <Brain className="w-4 h-4 text-purple-400" />
          <h2 className="font-semibold text-xs tracking-wider uppercase text-slate-300">
            AI Assistant
          </h2>
        </div>

        <div className="mb-6 p-3 rounded-lg border border-purple-500/20 bg-purple-950/20">
          <div className="flex items-center gap-2 mb-2">
            <div className="p-1.5 rounded-md bg-purple-600/20 border border-purple-500/30">
              <Brain className="w-4 h-4 text-purple-400" />
            </div>
            <div>
              <div className="text-xs font-bold text-white">AI Assistant</div>
              <div className="text-[10px] text-slate-400">Code generation, review & debugging</div>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Ask me to write, review, or fix code. I use your BYOK API key from Settings.
          </p>
        </div>

        {/* Quick order shortcuts */}
        <div className="mt-auto pt-4 border-t border-purple-500/20">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 mb-2.5">
            <Zap className="w-3.5 h-3.5 text-purple-400" />
            <span>Quick Templates</span>
          </div>
          <div className="space-y-1.5">
            {quickOrders.map((q, idx) => (
              <button
                key={idx}
                onClick={() => setInputText(q.text)}
                className="w-full text-left p-2 rounded-md bg-black/50 hover:bg-purple-500/10 border border-purple-500/20 text-[11px] text-slate-300 transition-colors flex items-center justify-between group"
              >
                <span className="truncate">{q.label}</span>
                <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-purple-300 shrink-0" />
              </button>
            ))}
          </div>
        </div>

      </aside>

      {/* Main Conversation & Order Terminal */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
        
        {/* Top room header */}
        <div className="h-12 px-6 border-b border-purple-500/20 bg-black/50 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-6 w-6 rounded-full border border-purple-500/30 bg-purple-600/20 flex items-center justify-center">
              <Brain className="w-4 h-4 text-purple-400" />
            </div>
            <div>
              <span className="text-xs font-bold text-white">AI Assistant</span>
              <span className="text-[11px] text-slate-400 ml-2 hidden sm:inline">
                Ready to help with code
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenSettings}
            className={`flex items-center gap-2 rounded-md border px-2 py-1 text-[11px] transition ${
              aiConfigured
                ? 'border-purple-700/50 bg-purple-950/40 text-purple-200'
                : 'border-purple-700/50 bg-purple-950/30 text-purple-200 hover:bg-purple-900/40'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${aiConfigured ? 'bg-purple-400 animate-pulse' : 'bg-slate-500'}`} />
            <span>{aiConfigured ? 'BYOK AI Connected' : 'Add API Key'}</span>
          </button>
        </div>

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 select-text">
          {messages.map((msg) => {
            const isUser = msg.sender === 'user';

            return (
              <div
                key={msg.id}
                className={`flex gap-3 max-w-3xl ${isUser ? 'ml-auto flex-row-reverse' : ''}`}
              >
                {/* Avatar */}
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                    isUser
                      ? 'bg-slate-700 text-slate-200 border-slate-600'
                      : 'bg-purple-600/20 text-purple-400 border-purple-500/30'
                  }`}
                >
                  {isUser ? <Users className="w-4 h-4" /> : <Brain className="w-4 h-4" />}
                </div>

                {/* Content Box */}
                <div
                  className={`rounded-xl p-4 text-xs leading-relaxed space-y-2 border ${
                    isUser
                      ? 'bg-purple-600 text-white border-purple-500/40 rounded-tr-none'
                      : 'bg-slate-900 text-slate-200 border-slate-800/90 rounded-tl-none'
                  }`}
                >
                  {/* Sender Header */}
                  <div className="flex items-center justify-between gap-4 pb-1 border-b border-slate-700/40">
                    <span className="font-semibold text-white flex items-center gap-1.5">
                      {isUser ? 'You' : 'AI Assistant'}
                    </span>
                    <span className="text-[10px] text-slate-400 opacity-80">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>

                  {/* Body text */}
                  <div className="whitespace-pre-wrap">{msg.text}</div>

                  {/* Proposed Patch Cards if present */}
                  {(() => {
                    const patches = msg.suggestedPatches && msg.suggestedPatches.length > 0
                      ? msg.suggestedPatches
                      : msg.suggestedPatch
                      ? [msg.suggestedPatch]
                      : [];

                    if (patches.length === 0) return null;

                    const isMultiple = patches.length > 1;

                    return (
                      <div className="mt-3 p-3.5 rounded-lg bg-black/50 border border-purple-500/20 text-slate-300 font-mono text-[11px] space-y-3">
                        <div className="flex items-center justify-between text-slate-400 border-b border-purple-500/20 pb-2">
                          <span className="flex items-center gap-1.5 text-purple-300 font-sans font-semibold text-xs">
                            <Files className="w-4 h-4 text-purple-400" />
                            <span>
                              {isMultiple
                                ? `Proposed Multi-File Patch (${patches.length} files)`
                                : `Target: ${patches[0].filePath}`}
                            </span>
                          </span>

                          {isMultiple && (
                            <span className="text-[10px] uppercase px-2 py-0.5 rounded bg-purple-900/60 text-purple-200 border border-purple-700/50">
                              Atomic Multi-Patch
                            </span>
                          )}
                        </div>

                        {/* List of files being patched */}
                        <div className="space-y-2">
                          {patches.map((patch, pIdx) => (
                            <div key={pIdx} className="p-2.5 rounded bg-black/50 border border-purple-500/10 space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="flex items-center gap-1.5 text-slate-200 text-xs font-semibold">
                                  {patch.action === 'create' ? (
                                    <FilePlus className="w-3.5 h-3.5 text-purple-400" />
                                  ) : (
                                    <FileEdit className="w-3.5 h-3.5 text-purple-400" />
                                  )}
                                  <span>{patch.filePath}</span>
                                </span>
                                <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                                  {patch.action}
                                </span>
                              </div>

                              <p className="text-slate-400 text-[11px] font-sans">
                                {patch.summary}
                              </p>

                              <pre className="p-2 rounded bg-black/70 overflow-x-auto text-[10px] text-purple-300 max-h-36 whitespace-pre border border-slate-800/60">
                                <code>{patch.newContent.slice(0, 300)}{patch.newContent.length > 300 ? '\n// ... [remaining code]' : ''}</code>
                              </pre>

                              {/* Patch Execution Output if tested */}
                              {(() => {
                                const pKey = `${msg.id}-${pIdx}`;
                                const execRes = patchExecutionResults[pKey];
                                const isTesting = testingPatchKey === pKey;

                                return (
                                  <div className="space-y-1 pt-1">
                                    <div className="flex items-center justify-between">
                                      <button
                                        type="button"
                                        onClick={() => handleTestPatchCode(patch, pKey)}
                                        disabled={isTesting}
                                        className="px-2.5 py-1 rounded bg-purple-900/60 hover:bg-purple-800/80 text-purple-200 text-[10px] font-semibold flex items-center gap-1.5 border border-purple-700/50 transition-colors"
                                      >
                                        {isTesting ? (
                                          <>
                                            <RotateCcw className="w-3 h-3 animate-spin text-purple-300" />
                                            <span>Running in sandbox...</span>
                                          </>
                                        ) : (
                                          <>
                                            <Play className="w-3 h-3 fill-current text-purple-400" />
                                            <span>Run & Test Code</span>
                                          </>
                                        )}
                                      </button>

                                      {isMultiple && msg.appliedStatus !== 'applied' && (
                                        <button
                                          type="button"
                                          onClick={() => onApplyPatch(patch)}
                                          className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-semibold flex items-center gap-1 border border-slate-700"
                                        >
                                          <Check className="w-3 h-3 text-purple-400" /> Apply this file only
                                        </button>
                                      )}
                                    </div>

                                    {execRes && (
                                      <div className="mt-2 p-2 rounded-lg bg-black/90 border border-slate-800 text-[10px] space-y-1">
                                        <div className="flex items-center justify-between text-slate-400 border-b border-slate-900 pb-1">
                                          <span className="flex items-center gap-1 text-purple-400 font-semibold">
                                            <Terminal className="w-3 h-3" />
                                            <span>Execution Result ({execRes.executionTimeMs}ms)</span>
                                          </span>
                                          <span className={execRes.exitCode === 0 ? 'text-purple-400' : 'text-slate-300'}>
                                            Exit: {execRes.exitCode}
                                          </span>
                                        </div>
                                        {execRes.stdout && (
                                          <pre className="text-purple-300 whitespace-pre-wrap max-h-24 overflow-y-auto">
                                            <code>{execRes.stdout}</code>
                                          </pre>
                                        )}
                                        {execRes.stderr && (
                                          <pre className="text-purple-300 whitespace-pre-wrap max-h-24 overflow-y-auto">
                                            <code>{execRes.stderr}</code>
                                          </pre>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          ))}
                        </div>

                        {/* Action Toolbar */}
                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-purple-500/20">
                          <span className="text-[10px] text-slate-500 font-sans">
                            {msg.appliedStatus === 'applied' ? 'All changes applied to workspace files' : 'Review code before applying'}
                          </span>

                          <div>
                            {msg.appliedStatus === 'applied' ? (
                              <span className="text-xs text-purple-400 font-semibold flex items-center gap-1">
                                <Check className="w-4 h-4" /> Applied to Project
                              </span>
                            ) : isMultiple && onApplyMultiplePatches ? (
                              <button
                                type="button"
                                onClick={() => onApplyMultiplePatches(patches)}
                                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs shadow-lg transition-colors"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Apply All {patches.length} Files to Project
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onApplyPatch(patches[0])}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-semibold text-xs shadow transition-colors"
                              >
                                <Check className="w-3.5 h-3.5" />
                                Apply Code to Project
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="flex gap-3 max-w-xl">
              <div className="w-8 h-8 rounded-lg bg-purple-600/20 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0 animate-pulse">
                <Brain className="w-4 h-4" />
              </div>
              <div className="rounded-xl p-3.5 text-xs bg-slate-900 border border-slate-800 text-slate-400 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-purple-400 animate-ping" />
                <span>AI Assistant is analyzing your request and generating code...</span>
              </div>
            </div>
          )}

          <div ref={chatEndRef} />
        </div>

        {/* Input Bar for Direct Orders */}
        <div className="p-4 border-t border-purple-500/20 bg-black/50">
          <form onSubmit={handleSubmit} className="relative">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[11px] text-slate-400">Talking to:</span>
              <div className="flex items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  className="px-2.5 py-0.5 rounded text-[11px] font-medium transition-colors bg-purple-600 text-white"
                >
                  @AI Assistant
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                id="agent-order-input"
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask AI to write, review, or fix code (e.g. 'Add Dark Mode to MainActivity', 'Review bugs', 'Optimize gradle')..."
                className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
                disabled={isLoading}
              />
              <button
                id="send-order-btn"
                type="submit"
                disabled={!inputText.trim() || isLoading}
                className="px-4 py-2.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white font-medium text-xs flex items-center gap-1.5 shadow transition-colors shrink-0"
              >
                <span>Send</span>
                <CornerDownLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        </div>

      </main>

    </div>
  );
};