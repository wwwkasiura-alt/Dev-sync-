import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  FolderGit2,
  FileCode,
  Search,
  Smartphone,
  Globe,
  Clock,
  Layers,
  ExternalLink,
} from 'lucide-react';
import { Project, ProjectFile } from '../types';
import { AccessibleModal } from './ui/AccessibleModal';
import { FileTree } from './FileTree';
import { CodeView } from './ui/CodeView';

interface LibraryBrowserProps {
  isOpen: boolean;
  onClose: () => void;
  projects: Project[];
  activeProjectId?: string;
  onOpenInWorkspace?: (project: Project) => void;
}

const EXT_LABELS: Record<string, string> = {
  kt: 'Kotlin',
  kts: 'Kotlin',
  java: 'Java',
  py: 'Python',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  xml: 'XML',
  html: 'HTML',
  json: 'JSON',
  gradle: 'Gradle',
  md: 'Markdown',
  sql: 'SQL',
  go: 'Go',
  rs: 'Rust',
  c: 'C',
  cpp: 'C++',
  css: 'CSS',
  yaml: 'YAML',
  yml: 'YAML',
  sh: 'Shell',
};

function getPrimaryLanguage(files: ProjectFile[]): string {
  const counts: Record<string, number> = {};
  for (const file of files) {
    const ext = file.path.split('.').pop()?.toLowerCase();
    if (ext) counts[ext] = (counts[ext] || 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (!top) return 'Code';
  return EXT_LABELS[top[0]] || top[0].toUpperCase();
}

function timeAgo(timestamp: number): string {
  if (!timestamp) return 'unknown';
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

const TypeBadge: React.FC<{ type: Project['type'] }> = ({ type }) => {
  if (type === 'android-apk') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-950/60 border border-purple-500/40 px-2 py-0.5 text-[9px] font-semibold text-purple-300">
        <Smartphone className="w-2.5 h-2.5" />
        APK
      </span>
    );
  }
  if (type === 'web-app') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-950/60 border border-purple-500/40 px-2 py-0.5 text-[9px] font-semibold text-purple-300">
        <Globe className="w-2.5 h-2.5" />
        Web
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-800/60 border border-slate-700 px-2 py-0.5 text-[9px] font-semibold text-slate-300">
      <Layers className="w-2.5 h-2.5" />
      Code
    </span>
  );
};

export const LibraryBrowser: React.FC<LibraryBrowserProps> = ({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  onOpenInWorkspace,
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [repoSearch, setRepoSearch] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  const selectedFile = useMemo(() => {
    if (!selectedProject) return null;
    return (
      selectedProject.files.find((f) => f.id === selectedFileId) ||
      selectedProject.files[0] ||
      null
    );
  }, [selectedProject, selectedFileId]);

  const filteredProjects = useMemo(() => {
    const query = repoSearch.trim().toLowerCase();
    if (!query) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        (p.description && p.description.toLowerCase().includes(query))
    );
  }, [projects, repoSearch]);

  const openProject = (project: Project) => {
    setSelectedProjectId(project.id);
    setSelectedFileId(project.files[0]?.id || null);
    setFileSearch('');
  };

  const backToList = () => {
    setSelectedProjectId(null);
    setSelectedFileId(null);
    setFileSearch('');
  };

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={() => {
        if (selectedProjectId) backToList();
        else onClose();
      }}
      titleId="library-browser-title"
      overlayClassName="bg-black/90"
      panelClassName="flex h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-purple-500/30 bg-slate-950 shadow-2xl"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-purple-500/20 bg-slate-900/80 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          {selectedProject ? (
            <button
              type="button"
              onClick={backToList}
              aria-label="Back to repository list"
              className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-800"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Library</span>
            </button>
          ) : (
            <BookOpen className="w-5 h-5 text-purple-400" />
          )}
          <div className="min-w-0">
            <h2 id="library-browser-title" className="truncate text-sm font-bold text-white sm:text-base">
              {selectedProject ? selectedProject.name : 'Repository Library'}
            </h2>
            <p className="truncate text-[11px] text-slate-400">
              {selectedProject
                ? `${selectedProject.files.length} files · ${getPrimaryLanguage(selectedProject.files)} · updated ${timeAgo(selectedProject.updatedAt)}`
                : `${projects.length} repositories · browse code like GitHub`}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {selectedProject && onOpenInWorkspace && (
            <button
              type="button"
              onClick={() => onOpenInWorkspace(selectedProject)}
              className="flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-purple-500"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open in Workspace</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Body */}
      {selectedProject ? (
        /* Repository detail view: file tree + code */
        <div className="flex min-h-0 flex-1">
          {/* File tree sidebar */}
          <div className="flex w-56 shrink-0 flex-col border-r border-slate-800 bg-slate-950/60 sm:w-72">
            <div className="border-b border-slate-800/80 p-2">
              <div className="relative">
                <Search className="absolute left-2 top-2 w-3 h-3 text-slate-500" />
                <input
                  type="text"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                  placeholder="Search files..."
                  aria-label="Search files in repository"
                  className="w-full rounded border border-slate-800 bg-slate-950/80 py-1 pl-7 pr-2 text-[11px] text-slate-200 placeholder-slate-500 focus:border-purple-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5">
              <FileTree
                files={selectedProject.files}
                activeFileId={selectedFile?.id}
                onSelectFile={(file) => setSelectedFileId(file.id)}
                searchQuery={fileSearch}
              />
            </div>
          </div>

          {/* Code viewer */}
          <div className="flex min-w-0 flex-1 flex-col bg-[#24292e]">
            {selectedFile ? (
              <>
                <div className="flex shrink-0 items-center gap-2 border-b border-[#32383f] bg-[#1c2128] px-3 py-1.5">
                  <FileCode className="w-3.5 h-3.5 text-purple-400" />
                  <span className="truncate font-mono text-[11px] text-slate-200">{selectedFile.path}</span>
                  <span className="ml-auto shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] uppercase text-slate-400">
                    {selectedFile.language}
                  </span>
                </div>
                <CodeView
                  code={selectedFile.content}
                  language={selectedFile.language}
                  filePath={selectedFile.path}
                  className="min-h-0"
                />
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-slate-500">
                Select a file to preview its code.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Repository list view */
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 border-b border-slate-800/80 p-3 sm:px-6">
            <div className="relative max-w-md">
              <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-slate-500" />
              <input
                type="text"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                placeholder="Search repositories..."
                aria-label="Search repositories"
                className="w-full rounded-lg border border-slate-800 bg-slate-950/80 py-2 pl-8 pr-3 text-xs text-slate-200 placeholder-slate-500 focus:border-purple-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
            {filteredProjects.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                <FolderGit2 className="w-10 h-10 text-slate-700" />
                <p className="text-sm font-semibold text-slate-300">
                  {projects.length === 0 ? 'No repositories yet' : 'No repositories match your search'}
                </p>
                <p className="max-w-xs text-xs text-slate-500">
                  {projects.length === 0
                    ? 'Create a new project or import one from GitHub to start building your library.'
                    : 'Try a different search term.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProjects.map((project) => (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => openProject(project)}
                    className={`group flex flex-col gap-2 rounded-xl border p-4 text-left transition-all hover:border-purple-500/50 hover:bg-slate-900 ${
                      project.id === activeProjectId
                        ? 'border-purple-500/50 bg-purple-950/20'
                        : 'border-slate-800 bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <FolderGit2 className="w-4 h-4 shrink-0 text-purple-400" />
                        <span className="truncate text-sm font-bold text-slate-100 group-hover:text-purple-300">
                          {project.name}
                        </span>
                      </div>
                      <TypeBadge type={project.type} />
                    </div>

                    <p className="line-clamp-2 min-h-[2rem] text-[11px] leading-relaxed text-slate-400">
                      {project.description || 'No description'}
                    </p>

                    <div className="mt-auto flex items-center gap-3 border-t border-slate-800/80 pt-2 text-[10px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-purple-400" />
                        {getPrimaryLanguage(project.files)}
                      </span>
                      <span className="flex items-center gap-1">
                        <FileCode className="w-3 h-3" />
                        {project.files.length} files
                      </span>
                      <span className="ml-auto flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {timeAgo(project.updatedAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AccessibleModal>
  );
};
