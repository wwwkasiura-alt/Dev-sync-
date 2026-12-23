import React, { useEffect, useState } from 'react';
import { X, KeyRound, Cpu, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import {
  AiConfig,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  getAiConfig,
  getE2BKey,
  saveAiConfig,
  saveE2BKey,
  testAiConnection,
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

  useEffect(() => {
    if (isOpen) {
      setConfig(getAiConfig());
      setE2bKey(getE2BKey());
      setStatus({ type: 'idle', message: '' });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = () => {
    saveAiConfig(config);
    saveE2BKey(e2bKey);
    onSaved?.(config);
    setStatus({ type: 'success', message: 'Settings saved in this browser only.' });
  };

  const handleTest = async () => {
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
    saveAiConfig(cleared);
    saveE2BKey('');
    onSaved?.(cleared);
    setStatus({ type: 'idle', message: 'Keys cleared from this browser.' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/80 p-3 sm:p-4 backdrop-blur-md">
      <div className="my-auto flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-950 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100 sm:text-base">BYOK Settings</h2>
              <p className="text-[11px] text-slate-400">Bring your own AI and sandbox keys</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3 text-[11px] leading-relaxed text-indigo-200">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-indigo-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>No server-owned AI keys</span>
            </div>
            Keys stay in this browser and are sent only per request to the provider you choose. They are never stored in project files.
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Cpu className="h-4 w-4 text-indigo-400" />
              <span>AI Provider (OpenAI-compatible)</span>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Base URL</label>
              <input
                type="url"
                value={config.baseUrl}
                onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
                placeholder="https://api.openai.com/v1"
                className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <p className="mt-1 text-[10px] text-slate-500">
                Examples: OpenAI, OpenRouter, Groq, Together, or any HTTPS OpenAI-compatible endpoint.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">API Key</label>
              <input
                type="password"
                autoComplete="off"
                value={config.apiKey}
                onChange={(e) => setConfig({ ...config, apiKey: e.target.value })}
                placeholder="sk-..."
                className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Model</label>
              <input
                type="text"
                value={config.model}
                onChange={(e) => setConfig({ ...config, model: e.target.value })}
                placeholder="gpt-4o-mini"
                className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-800 pt-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Cpu className="h-4 w-4 text-cyan-400" />
              <span>E2B Sandbox (optional)</span>
            </div>
            <input
              type="password"
              autoComplete="off"
              value={e2bKey}
              onChange={(e) => setE2bKey(e.target.value)}
              placeholder="e2b_..."
              className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
            <p className="text-[10px] text-slate-500">Used only when you spawn a cloud sandbox from the Mobile Bridge tab.</p>
          </div>

          {status.message && (
            <div
              className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                status.type === 'error'
                  ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                  : status.type === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300'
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
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/60 p-3 sm:px-6">
          <button
            type="button"
            onClick={handleClear}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Keys
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={status.type === 'testing'}
              className="flex items-center gap-1.5 rounded-lg border border-indigo-500/50 bg-indigo-950/50 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-900/60 disabled:opacity-50"
            >
              {status.type === 'testing' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cpu className="h-3.5 w-3.5" />}
              Test Connection
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow hover:bg-indigo-500"
            >
              Save Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
