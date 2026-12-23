import React, { useEffect, useState } from 'react';
import { X, KeyRound, Cpu, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Trash2, ToggleRight, ToggleLeft, HelpCircle, Eye, EyeOff } from 'lucide-react';
import {
  AiConfig,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  getAiConfig,
  getE2BKey,
  saveAiConfig,
  saveE2BKey,
  testAiConnection,
  clearAiConfig,
} from '../lib/aiClient';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (config: AiConfig) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, onSaved }) => {
  const [config, setConfig] = useState<AiConfig>(getAiConfig());
  const [e2bKey, setE2bKey] = useState(getE2BKey());
  const [status, setStatus] = useState<{ type: 'idle' | 'testing' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });
  const [showKey, setShowKey] = useState(false);
  const [showE2BKey, setShowE2BKey] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setConfig(getAiConfig());
      setE2bKey(getE2BKey());
      setStatus({ type: 'idle', message: '' });
      setAiEnabled(!!getAiConfig().apiKey);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = () => {
    const finalConfig: AiConfig = aiEnabled ? config : { ...config, apiKey: '' };
    saveAiConfig(finalConfig);
    saveE2BKey(e2bKey);
    onSaved?.(finalConfig);
    setStatus({ type: 'success', message: aiEnabled ? 'Settings saved in this browser only.' : 'AI disabled. Keys cleared.' });
  };

  const handleTest = async () => {
    if (!config.apiKey.trim()) {
      setStatus({ type: 'error', message: 'API key is required to test connection' });
      return;
    }
    saveAiConfig(config);
    setStatus({ type: 'testing', message: 'Testing your provider...' });
    try {
      const message = await testAiConnection(config);
      setStatus({ type: 'success', message });
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message || 'Connection failed' });
    }
  };

  const handleClear = () => {
    const cleared: AiConfig = { baseUrl: DEFAULT_AI_BASE_URL, apiKey: '', model: DEFAULT_AI_MODEL };
    setConfig(cleared);
    setE2bKey('');
    clearAiConfig();
    saveE2BKey('');
    setAiEnabled(false);
    onSaved?.(cleared);
    setStatus({ type: 'idle', message: 'Keys cleared from this browser.' });
  };

  const handleToggleAi = (enabled: boolean) => {
    setAiEnabled(enabled);
    if (!enabled) {
      setConfig({ ...config, apiKey: '' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/85 p-3 sm:p-4 backdrop-blur-md">
      <div className="my-auto flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-purple-500/30 bg-black/95 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-purple-500/20 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-purple-400" />
            <div>
              <h2 className="text-sm font-bold text-white sm:text-base">BYOK Settings</h2>
              <p className="text-[11px] text-slate-400">Bring Your Own Keys - Only you control your AI</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-purple-500/10 hover:text-white transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          {/* AI Toggle Section */}
          <div className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-5 w-5 text-purple-400" />
                <div>
                  <div className="text-sm font-bold text-white">AI Assistant</div>
                  <div className="text-[11px] text-slate-400">Enable or disable AI code generation</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleToggleAi(!aiEnabled)}
                className={`relative inline-flex h-7 w-12 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  aiEnabled ? 'bg-purple-600' : 'bg-slate-700'
                } focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 focus:ring-offset-black`}
                role="switch"
                aria-checked={aiEnabled}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${
                    aiEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] text-slate-500 ml-8">
              {aiEnabled
                ? 'AI is active. Add your OpenAI-compatible key below to use code generation.'
                : 'AI is disabled. No API calls will be made. Enable and add a key to activate.'}
            </p>
          </div>

          {aiEnabled && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Cpu className="h-4 w-4 text-purple-400" />
                <span>AI Provider (OpenAI-compatible)</span>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Base URL</label>
                <input
                  type="url"
                  value={config.baseUrl}
                  onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white focus:border-purple-500 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-slate-500">
                  OpenAI, OpenRouter, Groq, Together, or any HTTPS OpenAI-compatible endpoint.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">API Key</label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={config.apiKey}
                    onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                    placeholder="sk-... or your provider key"
                    className="w-full rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white focus:border-purple-500 focus:outline-none pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Model</label>
                <input
                  type="text"
                  value={config.model}
                  onChange={(e) => setConfig({ ...config, model: e.target.value })}
                  placeholder="gpt-4o-mini"
                  className="w-full rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white focus:border-purple-500 focus:outline-none"
                />
                <p className="mt-1 text-[10px] text-slate-500">
                  Model name must be supported by your provider. Test connection to verify.
                </p>
              </div>

              <div className="rounded-lg border border-slate-700/50 bg-black/50 p-3">
                <div className="flex items-start gap-2 text-[11px] text-slate-400">
                  <HelpCircle className="h-4 w-4 shrink-0 mt-0.5 text-purple-400" />
                  <span>
                    <strong className="text-slate-300">Key Requirements:</strong> Your API key must work with OpenAI-compatible endpoints.
                    Click <strong className="text-purple-300">"Test Connection"</strong> to verify your key works before saving.
                    Supported: OpenAI, OpenRouter, Groq, Together, Azure, custom proxies.
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* E2B Section */}
          <div className="space-y-2 border-t border-slate-800 pt-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Cpu className="h-4 w-4 text-cyan-400" />
              <span>E2B Sandbox (optional)</span>
            </div>
            <div className="relative">
              <input
                type={showE2BKey ? 'text' : 'password'}
                autoComplete="off"
                value={e2bKey}
                onChange={(e) => setE2bKey(e.target.value)}
                placeholder="e2b_..."
                className="w-full rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white focus:border-cyan-500 focus:outline-none pr-10"
              />
              <button
                type="button"
                onClick={() => setShowE2BKey(!showE2BKey)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showE2BKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <p className="text-[10px] text-slate-500">Used only when you spawn a cloud sandbox from the Mobile Bridge tab.</p>
          </div>

          {status.message && (
            <div
              className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                status.type === 'error'
                  ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                  : status.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                  : 'border-purple-500/40 bg-purple-950/40 text-purple-200'
              }`}
            >
              {status.type === 'testing' ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
              ) : status.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              )}
              <span className="break-words">{status.message}</span>
            </div>
          )}

          {/* Data Persistence Info */}
          <div className="rounded-lg border border-slate-700/50 bg-black/50 p-3 mt-2">
            <div className="flex items-start gap-2 text-[11px] text-slate-400">
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>
                <strong className="text-slate-300">Your Data Safety:</strong> All projects, code, and keys are stored locally in your browser (IndexedDB + localStorage).
                Nothing is sent to our servers. Your code persists across sessions and will never be deleted unless you explicitly remove it.
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-purple-500/20 bg-black/50 p-3 sm:px-6">
          <button
            type="button"
            onClick={handleClear}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800/50 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700 border border-slate-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Keys
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={status.type === 'testing' || !aiEnabled || !config.apiKey.trim()}
              className="flex items-center gap-1.5 rounded-lg border border-purple-500/50 bg-purple-950/50 px-3 py-2 text-xs font-semibold text-purple-200 hover:bg-purple-900/60 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {status.type === 'testing' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cpu className="h-3.5 w-3.5" />}
              Test Connection
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-purple-500 transition-colors"
            >
              Save Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};