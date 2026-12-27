import React, { useEffect, useState } from 'react';
import { X, KeyRound, Cpu, CheckCircle2, AlertCircle, Loader2, ShieldCheck, Trash2, HelpCircle, Eye, EyeOff, Share2, Copy, Link, ExternalLink } from 'lucide-react';
import {
  AiConfig,
  DEFAULT_AI_BASE_URL,
  DEFAULT_AI_MODEL,
  getAiConfig,
  saveAiConfig,
  testAiConnection,
  clearAiConfig,
} from '../lib/aiClient';
import { getE2BKey, setE2BKey, isAiApiKeyRemembered, isE2BKeyRemembered } from '../lib/secretStorage';
import { Project } from '../types';
import { copyToClipboard } from '../utils/clipboard';
import { AccessibleModal } from './ui/AccessibleModal';
import { readJsonResponse, jsonFallbackError } from '../utils/apiResponse';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (config: AiConfig) => void;
  activeProject?: Project | null;
  onImportProject?: (project: Project, mode?: 'auto' | 'copy') => 'imported' | 'existing';
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, onSaved, activeProject, onImportProject }) => {
  const [config, setConfig] = useState<AiConfig>(getAiConfig());
  const [rememberAiKey, setRememberAiKey] = useState(() => isAiApiKeyRemembered());
  const [e2bKey, setE2bKey] = useState(getE2BKey());
  const [rememberE2B, setRememberE2B] = useState(() => isE2BKeyRemembered());
  const [status, setStatus] = useState<{ type: 'idle' | 'testing' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });
  const [showKey, setShowKey] = useState(false);
  const [showE2BKey, setShowE2BKey] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);
  
  // Share repo state
  const [shareCode, setShareCode] = useState<string>('');
  const [shareUrl, setShareUrl] = useState<string>('');
  const [shareExpiresAt, setShareExpiresAt] = useState<number | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [importShareCode, setImportShareCode] = useState('');
  const [importLoading, setImportLoading] = useState(false);
  const [pendingShareProject, setPendingShareProject] = useState<Project | null>(null);
  const [importStatus, setImportStatus] = useState<{ type: 'idle' | 'loading' | 'success' | 'error'; message: string }>({
    type: 'idle',
    message: '',
  });

  useEffect(() => {
    if (isOpen) {
      setConfig(getAiConfig());
      setE2bKey(getE2BKey());
      setRememberE2B(isE2BKeyRemembered());
      setStatus({ type: 'idle', message: '' });
      setAiEnabled(!!getAiConfig().apiKey);
      // Clear share state when modal opens
      setShareCode('');
      setShareUrl('');
      setShareExpiresAt(null);
      setImportShareCode('');
      setPendingShareProject(null);
      setImportStatus({ type: 'idle', message: '' });
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSave = () => {
    const finalConfig: AiConfig = aiEnabled ? config : { ...config, apiKey: '' };
    saveAiConfig(finalConfig, rememberAiKey);
    setE2BKey(e2bKey, rememberE2B);
    onSaved?.(finalConfig);
    setStatus({ type: 'success', message: aiEnabled ? 'Settings saved in this browser only.' : 'AI disabled. Keys cleared.' });
  };

  const handleTest = async () => {
    if (!config.apiKey.trim()) {
      setStatus({ type: 'error', message: 'API key is required to test connection' });
      return;
    }
    saveAiConfig(config, rememberAiKey);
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
    setE2BKey('');
    setRememberE2B(false);
    setRememberAiKey(false);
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

  const handleGenerateShare = async () => {
    if (!activeProject) {
      setStatus({ type: 'error', message: 'No active project to share' });
      return;
    }
    setShareLoading(true);
    setStatus({ type: 'idle', message: '' });
    try {
      const res = await fetch('/api/projects/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: activeProject.id, project: activeProject, expiresInHours: 168 }), // 7 days
      });
      const data = await readJsonResponse(res);
      if (!data) throw new Error(jsonFallbackError(res.status));
      if (!res.ok) throw new Error(data.error || 'Failed to generate share code');
      setShareCode(data.shareCode);
      setShareUrl(`${window.location.origin}/import/${data.shareCode}`);
      setShareExpiresAt(data.expiresAt);
      setStatus({ type: 'success', message: 'Share code generated! Valid for 7 days.' });
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message });
    } finally {
      setShareLoading(false);
    }
  };

  const handleRevokeShare = async () => {
    if (!shareCode) return;
    setShareLoading(true);
    setStatus({ type: 'idle', message: '' });
    try {
      const res = await fetch(`/api/projects/share/${shareCode}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to revoke share code');
      setShareCode('');
      setShareUrl('');
      setShareExpiresAt(null);
      setStatus({ type: 'success', message: 'Share code revoked. The link no longer works.' });
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message });
    } finally {
      setShareLoading(false);
    }
  };

  const handleCopyShareCode = async () => {
    if (!shareCode) return;
    const copied = await copyToClipboard(shareCode);
    setStatus({
      type: copied ? 'success' : 'error',
      message: copied ? 'Share code copied to clipboard!' : 'Failed to copy share code',
    });
  };

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    const copied = await copyToClipboard(shareUrl);
    setStatus({
      type: copied ? 'success' : 'error',
      message: copied ? 'Share URL copied to clipboard!' : 'Failed to copy share URL',
    });
  };

  const handleImportShare = async () => {
    const code = importShareCode.trim().toUpperCase();
    if (!code) {
      setImportStatus({ type: 'error', message: 'Enter a share code' });
      return;
    }
    if (code.length !== 12) {
      setImportStatus({ type: 'error', message: 'Share code must be 12 characters long' });
      return;
    }
    setImportLoading(true);
    setImportStatus({ type: 'loading', message: 'Fetching project...' });
    try {
      const res = await fetch('/api/projects/import-share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareCode: code }),
      });
      const data = await readJsonResponse(res);
      if (!data) throw new Error(jsonFallbackError(res.status));
      if (!res.ok) throw new Error(data.error || 'Import failed');

      if (onImportProject) {
        const result = onImportProject(data.project, 'auto');
        if (result === 'existing') {
          setPendingShareProject(data.project);
          setImportStatus({ type: 'idle', message: '' });
        } else {
          setImportStatus({ type: 'success', message: 'Repository imported successfully! Opening it now.' });
          setImportShareCode('');
        }
      } else {
        window.dispatchEvent(new CustomEvent('import-shared-project', { detail: data.project }));
        setImportStatus({ type: 'success', message: 'Repository imported successfully! Opening it now.' });
        setImportShareCode('');
      }
    } catch (err: any) {
      setImportStatus({ type: 'error', message: err.message });
    } finally {
      setImportLoading(false);
    }
  };

  const handleOpenExistingShare = () => {
    if (pendingShareProject && onImportProject) onImportProject(pendingShareProject, 'auto');
    setImportStatus({ type: 'success', message: 'Opened the existing repository in your workspace.' });
    setPendingShareProject(null);
    setImportShareCode('');
  };

  const handleImportAsCopy = () => {
    if (pendingShareProject && onImportProject) onImportProject(pendingShareProject, 'copy');
    setImportStatus({ type: 'success', message: 'Imported a separate copy into your workspace.' });
    setPendingShareProject(null);
    setImportShareCode('');
  };

  const formatTime = (ts: number) => {
    return new Date(ts).toLocaleString();
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      titleId="settings-modal-title"
      panelClassName="my-auto flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-purple-500/30 bg-black/95 shadow-2xl backdrop-blur-xl"
    >
      <div className="my-auto flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-purple-500/30 bg-black/95 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-purple-500/20 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-purple-400" />
            <div>
              <h2 id="settings-modal-title" className="text-sm font-bold text-white sm:text-base">BYOK Settings</h2>
              <p className="text-[11px] text-slate-400">Bring Your Own Keys - Only you control your AI</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close settings" className="rounded p-1 text-slate-400 hover:bg-purple-500/10 hover:text-white transition-colors">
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
                aria-label="Enable or disable AI code generation"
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
                <label htmlFor="settings-ai-base-url" className="mb-1 block text-xs font-medium text-slate-300">Base URL</label>
                <input
                  id="settings-ai-base-url"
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
                <label htmlFor="settings-ai-api-key" className="mb-1 block text-xs font-medium text-slate-300">API Key</label>
                <div className="relative">
                  <input
                    id="settings-ai-api-key"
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
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    aria-pressed={showKey}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <label className="mt-2 flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberAiKey}
                    onChange={(e) => setRememberAiKey(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-black/70"
                  />
                  <span>Remember this key on this device (stored persistently)</span>
                </label>
              </div>

              <div>
                <label htmlFor="settings-ai-model" className="mb-1 block text-xs font-medium text-slate-300">Model</label>
                <input
                  id="settings-ai-model"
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
              <Cpu className="h-4 w-4 text-purple-400" />
              <span>E2B Sandbox (optional)</span>
            </div>
            <div className="relative">
              <label htmlFor="settings-e2b-api-key" className="sr-only">E2B API key</label>
              <input
                id="settings-e2b-api-key"
                type={showE2BKey ? 'text' : 'password'}
                autoComplete="off"
                value={e2bKey}
                onChange={(e) => setE2bKey(e.target.value)}
                placeholder="e2b_..."
                className="w-full rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white focus:border-purple-500 focus:outline-none pr-10"
              />
              <button
                type="button"
                onClick={() => setShowE2BKey(!showE2BKey)}
                aria-label={showE2BKey ? 'Hide E2B key' : 'Show E2B key'}
                aria-pressed={showE2BKey}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showE2BKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberE2B}
                onChange={(e) => setRememberE2B(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-black/70"
              />
              <span>Remember E2B key on this device (stored persistently)</span>
            </label>
            <p className="text-[10px] text-slate-500">Used only when you spawn a cloud sandbox from the Mobile Bridge tab.</p>
          </div>

          {/* Repository Sharing Section */}
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Share2 className="h-4 w-4 text-purple-400" />
              <span>Share Repository</span>
            </div>
            <p className="text-[11px] text-slate-400">
              Generate a unique share code to let others import this repository. Only users with the code can access it.
            </p>

            {activeProject ? (
              <>
                {!shareCode ? (
                  <button
                    type="button"
                    onClick={handleGenerateShare}
                    disabled={shareLoading}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-purple-600/80 hover:bg-purple-600 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    {shareLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Generating Share Code...</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="h-4 w-4" />
                        <span>Generate Share Code (Valid 7 Days)</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="space-y-3 p-4 rounded-lg border border-purple-500/30 bg-purple-950/20">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="p-2 rounded bg-purple-600/20 border border-purple-500/30">
                          <Share2 className="h-4 w-4 text-purple-400" />
                        </div>
                        <div>
                          <div className="text-xs font-bold text-purple-300">Share Code Ready</div>
                          <div className="text-[10px] text-slate-400">
                            Expires: {shareExpiresAt ? formatTime(shareExpiresAt) : 'Unknown'}
                          </div>
                        </div>
                      </div>
                    </div>
                    
                    <div className="space-y-2">
                      <div>
                        <span className="mb-1 block text-[10px] font-medium text-slate-400">Share Code</span>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 bg-black/50 border border-slate-700 rounded px-3 py-2 font-mono text-xs text-purple-300 break-all">
                            {shareCode}
                          </code>
                          <button
                            type="button"
                            onClick={handleCopyShareCode}
                            className="flex items-center gap-1.5 px-3 py-2 rounded bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition-colors"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Copy
                          </button>
                        </div>
                      </div>
                      
                      <div>
                        <label htmlFor="settings-share-url" className="mb-1 block text-[10px] font-medium text-slate-400">Share URL</label>
                        <div className="flex items-center gap-2">
                          <input
                            id="settings-share-url"
                            type="text"
                            readOnly
                            value={shareUrl}
                            className="flex-1 bg-black/50 border border-slate-700 rounded px-3 py-2 font-mono text-xs text-slate-300"
                          />
                          <button
                            type="button"
                            onClick={handleCopyShareUrl}
                            className="flex items-center gap-1.5 px-3 py-2 rounded bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition-colors"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Copy URL
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-purple-500/20">
                      <button
                        type="button"
                        onClick={handleGenerateShare}
                        disabled={shareLoading}
                        className="flex items-center gap-1.5 px-3 py-2 rounded bg-slate-800/50 text-xs text-slate-200 hover:bg-purple-600 border border-purple-500/40 disabled:opacity-50 transition-colors"
                      >
                        {shareLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
                        Generate New Code
                      </button>
                      <button
                        type="button"
                        onClick={handleRevokeShare}
                        disabled={shareLoading}
                        className="flex items-center gap-1.5 px-3 py-2 rounded bg-slate-800/50 text-xs text-slate-200 hover:bg-purple-600 border border-purple-500/40 disabled:opacity-50 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                      <span className="text-[10px] text-slate-500 ml-auto">
                        Old code will be invalidated
                      </span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="p-4 rounded-lg border border-slate-700/50 bg-black/50 text-center">
                <p className="text-[11px] text-slate-400">Select a project first to enable sharing</p>
              </div>
            )}

            {/* Import Shared Repository */}
            <div className="space-y-3 border-t border-slate-800 pt-4 mt-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Link className="h-4 w-4 text-purple-400" />
                <span>Import Shared Repository</span>
              </div>
              <p className="text-[11px] text-slate-400">
                Enter a share code received from another user to import their repository.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Share code to import"
                  value={importShareCode}
                  onChange={(e) => setImportShareCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="Enter 12-char share code (e.g. A1B2C3D4E5F6)"
                  className="flex-1 rounded-lg border border-slate-700 bg-black/70 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 focus:border-purple-500 focus:outline-none"
                  maxLength={12}
                />
                <button
                  type="button"
                  onClick={handleImportShare}
                  disabled={importLoading || !importShareCode.trim()}
                  className="px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                >
                  {importLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Import'}
                </button>
              </div>
              {importStatus.message && (
                <div
                  className={`flex items-center gap-2 rounded-lg border p-2 text-xs ${
                    importStatus.type === 'error'
                      ? 'border-purple-500/40 bg-purple-950/40 text-purple-200'
                      : importStatus.type === 'success'
                      ? 'border-purple-500/40 bg-purple-950/40 text-purple-200'
                      : 'border-purple-500/40 bg-purple-950/40 text-purple-200'
                  }`}
                >
                  {importStatus.type === 'loading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : importStatus.type === 'error' ? <AlertCircle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  <span>{importStatus.message}</span>
                </div>
              )}
              {pendingShareProject && (
                <div className="space-y-2 rounded-lg border border-purple-500/40 bg-purple-950/30 p-3">
                  <p className="text-[11px] text-purple-200">
                    This repository is already in your workspace. Keep your local copy, or import the shared version as a separate copy?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleOpenExistingShare}
                      className="px-3 py-1.5 rounded bg-slate-800/60 border border-slate-700 text-xs text-slate-200 hover:bg-slate-700 transition-colors"
                    >
                      Open existing
                    </button>
                    <button
                      type="button"
                      onClick={handleImportAsCopy}
                      className="px-3 py-1.5 rounded bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition-colors"
                    >
                      Import as copy
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {status.message && (
            <div
              className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                status.type === 'error'
                  ? 'border-purple-500/40 bg-purple-950/40 text-purple-200'
                  : status.type === 'success'
                  ? 'border-purple-500/40 bg-purple-950/40 text-purple-200'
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
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-purple-400" />
              <span>
                <strong className="text-slate-300">Your Data Safety:</strong> All projects, code, and keys are stored locally in your browser (IndexedDB + localStorage).
                A repository is only sent to our server when you generate a share code, and share codes stay valid for 7 days (saved on the server, even after restarts).
                Your code persists across sessions and will never be deleted unless you explicitly remove it.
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
    </AccessibleModal>
  );
};