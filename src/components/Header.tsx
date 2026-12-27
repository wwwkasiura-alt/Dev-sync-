import React, { useState } from 'react';
import {
  FolderGit2,
  Bot,
  Smartphone,
  Download,
  Share2,
  UploadCloud,
  Plus,
  Terminal,
  ChevronDown,
  Github,
  Trash2,
  Zap,
  Settings2,
  Brain,
  BookOpen,
} from 'lucide-react';
import { Project, GitHubUser } from '../types';

interface HeaderProps {
  projects: Project[];
  activeProject?: Project | null;
  onSelectProject: (p: Project) => void;
  onDeleteProject?: (id: string) => void;
  activeTab: 'code' | 'agents' | 'bridge' | 'apk';
  onChangeTab: (tab: 'code' | 'agents' | 'bridge' | 'apk') => void;
  onOpenNewProjectModal: () => void;
  onDownloadZip: () => void;
  onOpenGitHubModal: () => void;
  onOpenMatrixModal?: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onPublish?: () => void;
  publishState?: 'idle' | 'publishing' | 'success' | 'error';
  aiConfigured: boolean;
  pendingSubmissionsCount: number;
  githubUser?: GitHubUser | null;
}

export const Header: React.FC<HeaderProps> = ({
  projects,
  activeProject,
  onSelectProject,
  onDeleteProject,
  activeTab,
  onChangeTab,
  onOpenNewProjectModal,
  onDownloadZip,
  onOpenGitHubModal,
  onOpenMatrixModal,
  onOpenLibrary,
  onOpenSettings,
  onPublish,
  publishState = 'idle',
  aiConfigured,
  pendingSubmissionsCount,
  githubUser,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const tabClass = (active: boolean, accent = 'bg-purple-600') =>
    `flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-all sm:text-xs ${
      active ? `${accent} text-white shadow-sm` : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
    }`;

  return (
    <header className="z-40 shrink-0 border-b border-purple-500/20 bg-black/70 backdrop-blur-xl safe-top">
      <div className="mx-auto max-w-[1600px] px-2 sm:px-5">
        <div className="flex h-12 items-center justify-between gap-2 sm:h-16 sm:gap-4">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-purple-500/40 bg-purple-600/20 text-purple-300 shadow-sm sm:h-9 sm:w-9">
                <FolderGit2 className="h-4 w-4 sm:h-5 sm:w-5" />
              </div>
              <div className="hidden md:block">
                <span className="block text-sm font-bold leading-tight tracking-tight text-white">
                  Dev<span className="text-purple-400">Sync</span>
                </span>
                <span className="block text-[10px] leading-tight text-slate-500">BYOK AI &amp; APK Studio</span>
              </div>
            </div>

            <div className="hidden h-5 w-px bg-purple-500/20 sm:block" />

            <div className="relative min-w-0">
              <button
                id="project-selector-btn"
                onClick={() => setDropdownOpen((open) => !open)}
                className="flex max-w-[54vw] items-center gap-1.5 rounded-md border border-purple-500/20 bg-black/50 px-2 py-1.5 text-xs font-medium text-white transition-colors hover:bg-purple-500/10 sm:max-w-none sm:px-3"
              >
                {activeProject ? (
                  <>
                    <span className="truncate sm:max-w-[190px]">{activeProject.name}</span>
                    <span
                      className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[9px] sm:text-[10px] ${
                        activeProject.type === 'android-apk'
                          ? 'border-purple-800/50 bg-purple-950 text-purple-400'
                          : 'border-purple-800/50 bg-purple-950 text-purple-400'
                      }`}
                    >
                      {activeProject.type === 'android-apk' ? 'APK' : 'WEB'}
                    </span>
                  </>
                ) : (
                  <span className="flex items-center gap-1 font-semibold text-purple-400">
                    <Plus className="h-3 w-3" />
                    <span>Select Repo</span>
                  </span>
                )}
                <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
              </button>

              {dropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setDropdownOpen(false)} />
                  <div className="absolute left-0 z-50 mt-1.5 w-[min(18rem,calc(100vw-1rem))] rounded-lg border border-purple-500/20 bg-black/95 py-1.5 shadow-2xl backdrop-blur-xl">
                    <div className="flex items-center justify-between px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Your Repositories</span>
                      <span className="font-mono text-slate-500">({projects.length})</span>
                    </div>
                    {projects.length === 0 ? (
                      <div className="px-3 py-3 text-center text-xs text-slate-500">
                        No repositories yet. Create or import one below.
                      </div>
                    ) : (
                      <div className="max-h-64 overflow-y-auto">
                        {projects.map((project) => (
                          <div
                            key={project.id}
                            className={`group flex w-full items-center justify-between px-3 py-1.5 text-xs transition-colors hover:bg-purple-500/10 ${
                              activeProject?.id === project.id
                                ? 'bg-purple-600/15 font-medium text-purple-300'
                                : 'text-slate-300'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectProject(project);
                                setDropdownOpen(false);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <span className="truncate">{project.name}</span>
                              <span className="shrink-0 font-mono text-[9px] uppercase text-slate-400">
                                {project.type === 'android-apk' ? 'APK' : 'Web'}
                              </span>
                            </button>
                            {onDeleteProject && (
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (window.confirm(`Remove repository "${project.name}"?`)) {
                                    onDeleteProject(project.id);
                                  }
                                }}
                                title="Delete repository"
                                className="ml-2 shrink-0 rounded p-1 text-slate-500 opacity-100 transition hover:bg-purple-950 hover:text-purple-400 sm:opacity-0 sm:group-hover:opacity-100"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="my-1 border-t border-purple-500/20" />
                    <button
                      onClick={() => {
                        setDropdownOpen(false);
                        onOpenNewProjectModal();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-purple-400 hover:bg-purple-500/10"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create New Project / Repo
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {onOpenMatrixModal && (
              <button
                id="language-matrix-btn"
                onClick={onOpenMatrixModal}
                title="Language execution matrix"
                className="hidden items-center gap-1 rounded-md border border-purple-700/50 bg-purple-950/60 px-2 py-1.5 text-[11px] font-semibold text-purple-200 transition hover:bg-purple-900/80 sm:flex"
              >
                <Zap className="h-3 w-3 text-purple-400" />
                <span className="hidden lg:inline">Matrix</span>
              </button>
            )}

            <button
              id="library-browser-btn"
              onClick={onOpenLibrary}
              aria-label="Open repository library"
              title="Browse repositories like GitHub"
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-100 transition hover:bg-slate-800"
            >
              <BookOpen className="h-3.5 w-3.5 text-purple-400" />
              <span className="hidden lg:inline">Library</span>
            </button>

              <button
                onClick={onOpenSettings}
                aria-label="Open settings"
                title="BYOK settings"
              className={`relative flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-semibold transition ${
                aiConfigured
                  ? 'border-purple-700/60 bg-purple-950/50 text-purple-200 hover:bg-purple-900/60'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Settings</span>
              <span
                className={`absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full ${
                  aiConfigured ? 'bg-purple-400' : 'bg-slate-500'
                }`}
              />
            </button>

            {githubUser ? (
              <button
                id="github-sync-center-btn"
                onClick={onOpenGitHubModal}
                title={`Connected as @${githubUser.login}`}
                className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-100 transition hover:bg-slate-800"
              >
                <img src={githubUser.avatar_url} alt={githubUser.login} className="h-3.5 w-3.5 rounded-full border border-slate-600" />
                <span className="hidden font-mono text-[10px] xl:inline">@{githubUser.login}</span>
                <span className="h-1.5 w-1.5 rounded-full bg-purple-400" />
              </button>
            ) : (
              <button
                id="github-sync-center-btn"
                onClick={onOpenGitHubModal}
                title="Connect GitHub"
                className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-100 transition hover:bg-slate-800"
              >
                <Github className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">GitHub</span>
              </button>
            )}

            {onPublish && (
              <button
                id="publish-project-btn"
                onClick={onPublish}
                disabled={!activeProject || publishState === 'publishing'}
                title={activeProject ? 'Publish latest content to the public bridge & library' : 'Select repository'}
                className={`flex items-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                  publishState === 'success'
                    ? 'border-emerald-600 bg-emerald-950/60 text-emerald-300'
                    : publishState === 'error'
                      ? 'border-red-600 bg-red-950/60 text-red-300'
                      : 'border-purple-700/60 bg-purple-950/50 text-purple-200 hover:bg-purple-900/60'
                }`}
              >
                <UploadCloud className="h-3.5 w-3.5" />
                <span className="hidden md:inline">
                  {publishState === 'publishing' ? 'Publishing…' : publishState === 'success' ? 'Published' : publishState === 'error' ? 'Retry' : 'Publish'}
                </span>
              </button>
            )}

            <button
              id="share-bridge-url-btn"
              onClick={onOpenSettings}
              disabled={!activeProject}
              title={activeProject ? 'Share repository via code' : 'Select repository'}
              className="flex items-center gap-1 rounded-md bg-purple-600 px-2 py-1.5 text-[11px] font-semibold text-white transition hover:bg-purple-500 disabled:opacity-40"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Share</span>
            </button>

            <button
              id="download-zip-btn"
              onClick={onDownloadZip}
              disabled={!activeProject}
              title={activeProject ? 'Download project ZIP' : 'Select repository'}
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">ZIP</span>
            </button>
          </div>
        </div>

        {activeProject && (
          <nav className="flex items-center gap-1 overflow-x-auto border-t border-purple-500/20 py-1.5">
            <button id="tab-code-btn" onClick={() => onChangeTab('code')} className={tabClass(activeTab === 'code')}>
              <FolderGit2 className="h-3.5 w-3.5" />
              <span>Code</span>
            </button>

            <button
              id="tab-agents-btn"
              onClick={() => onChangeTab('agents')}
              className={tabClass(activeTab === 'agents', 'bg-purple-600')}
            >
              <Brain className="h-3.5 w-3.5" />
              <span className="hidden xs:inline">AI Assistant</span>
              <span className="xs:hidden">AI</span>
              <span className={`h-1.5 w-1.5 rounded-full ${aiConfigured ? 'bg-purple-400' : 'bg-slate-500'}`} />
            </button>

            <button
              id="tab-bridge-btn"
              onClick={() => onChangeTab('bridge')}
              className={tabClass(activeTab === 'bridge', 'bg-purple-600')}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden xs:inline">Mobile Bridge</span>
              <span className="xs:hidden">Bridge</span>
              {pendingSubmissionsCount > 0 && (
                <span className="rounded-full bg-purple-400 px-1 py-0.5 text-[9px] font-bold leading-none text-slate-900">
                  {pendingSubmissionsCount}
                </span>
              )}
            </button>

            {activeProject.type === 'android-apk' && (
              <button id="tab-apk-btn" onClick={() => onChangeTab('apk')} className={tabClass(activeTab === 'apk')}>
                <Terminal className="h-3.5 w-3.5" />
                <span>APK</span>
              </button>
            )}
          </nav>
        )}
      </div>
    </header>
  );
};