import React, { useState, useEffect } from 'react';
import { 
  FileCode, 
  Folder, 
  FolderOpen, 
  Plus, 
  Trash2, 
  Edit3, 
  Check, 
  Copy, 
  RotateCcw, 
  Sparkles, 
  Code,
  FileText,
  FileJson,
  Layers,
  Search,
  Zap,
  Terminal
} from 'lucide-react';
import { Project, ProjectFile } from '../types';
import { copyToClipboard } from '../utils/clipboard';
import { ExecutionConsole } from './ExecutionConsole';

interface CodeWorkspaceProps {
  project: Project;
  activeFile: ProjectFile | null;
  onSelectFile: (file: ProjectFile) => void;
  onSaveFileContent: (fileId: string, newContent: string) => void;
  onOpenNewFileModal: () => void;
  onDeleteFile: (fileId: string) => void;
  pendingPatch?: {
    filePath: string;
    action: 'edit' | 'create';
    newContent: string;
    summary: string;
    source: string;
  } | null;
  onApplyPendingPatch?: () => void;
  onDiscardPendingPatch?: () => void;
  autoCommitStatus?: {
    isAutoCommitting: boolean;
    statusText: string;
    lastAutoCommittedAt?: number;
    error?: string | null;
  };
  onOpenGitHubSyncModal?: () => void;
  onOpenMatrixModal?: () => void;
}

export const CodeWorkspace: React.FC<CodeWorkspaceProps> = ({
  project,
  activeFile,
  onSelectFile,
  onSaveFileContent,
  onOpenNewFileModal,
  onDeleteFile,
  pendingPatch,
  onApplyPendingPatch,
  onDiscardPendingPatch,
  autoCommitStatus,
  onOpenGitHubSyncModal,
  onOpenMatrixModal,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [editedCode, setEditedCode] = useState(activeFile?.content || '');
  const [copied, setCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isConsoleOpen, setIsConsoleOpen] = useState(true);
  const [showMobileFiles, setShowMobileFiles] = useState(false);

  // Update editor buffer when the file or its persisted content changes
  React.useEffect(() => {
    if (activeFile && !isEditing) {
      setEditedCode(activeFile.content);
    }
  }, [activeFile?.id, activeFile?.content, isEditing]);

  const handleCopyCode = () => {
    if (activeFile) {
      copyToClipboard(isEditing ? editedCode : activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSave = () => {
    if (activeFile) {
      onSaveFileContent(activeFile.id, editedCode);
      setIsEditing(false);
    }
  };

  const handleDiscard = () => {
    if (activeFile) {
      setEditedCode(activeFile.content);
      setIsEditing(false);
    }
  };

  const filteredFiles = project.files.filter((f) =>
    f.path.toLowerCase().includes(searchQuery.toLowerCase()) ||
    f.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const getFileIcon = (fileName: string) => {
    if (fileName.endsWith('.kt') || fileName.endsWith('.java')) {
      return <FileCode className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
    }
    if (fileName.endsWith('.xml')) {
      return <Code className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
    }
    if (fileName.endsWith('.gradle') || fileName.endsWith('.kts')) {
      return <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
    }
    if (fileName.endsWith('.json')) {
      return <FileJson className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
    }
    return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  };

  const lineCount = (activeFile ? (isEditing ? editedCode : activeFile.content) : '').split('\n').length;
  const isPendingOnThisFile = pendingPatch && activeFile && pendingPatch.filePath === activeFile.path;

  return (
    <div className="relative flex h-full min-h-0 w-full max-w-full flex-col overflow-hidden bg-transparent text-slate-200 sm:flex-row">
      
      {/* Left File Tree Sidebar - drawer on mobile, static sidebar on desktop */}
      <aside className={`absolute inset-y-0 left-0 z-30 flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-950/95 shadow-2xl transition-transform duration-200 sm:relative sm:w-64 sm:shadow-none lg:w-80 ${
        showMobileFiles ? 'translate-x-0' : '-translate-x-full sm:translate-x-0'
      }`}>
        
        {/* Repo Title & File Actions */}
        <div className="p-2.5 sm:p-3 border-b border-slate-800 flex items-center justify-between bg-slate-900">
          <div className="flex items-center gap-2 truncate">
            <FolderOpen className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span className="font-semibold text-[11px] sm:text-xs tracking-wide uppercase text-slate-300 truncate">
              {project.name}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              id="workspace-add-file-btn"
              onClick={onOpenNewFileModal}
              title="Create New File"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-purple-400 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setShowMobileFiles(false)}
              className="sm:hidden p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 text-xs"
              title="Close file list"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Search files input */}
        <div className="p-1.5 border-b border-slate-800/80 bg-slate-900/50">
          <div className="relative">
            <Search className="w-3 h-3 absolute left-2 top-2 text-slate-500" />
            <input
              type="text"
              placeholder="Search files..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-slate-950/80 border border-slate-800 rounded px-2 pl-7 py-1 text-[11px] text-slate-200 placeholder-slate-500 focus:outline-none focus:border-purple-500"
            />
          </div>
        </div>

        {/* File List */}
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 bg-slate-950/40">
          {filteredFiles.map((file) => {
            const isSelected = activeFile?.id === file.id;
            return (
              <div
                key={file.id}
                onClick={() => {
                  onSelectFile(file);
                  setShowMobileFiles(false);
                }}
                className={`group flex items-center justify-between px-2 py-1.5 rounded cursor-pointer text-[11px] sm:text-xs transition-colors ${
                  isSelected
                    ? 'bg-purple-600/25 text-purple-300 font-medium border border-purple-500/40'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0 truncate">
                  {getFileIcon(file.name)}
                  <span className="truncate">{file.path}</span>
                </div>
                {project.files.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Are you sure you want to delete ${file.name}?`)) {
                        onDeleteFile(file.id);
                      }
                    }}
                    title="Delete file"
                    className="p-0.5 text-slate-500 opacity-100 transition-opacity hover:text-purple-400 sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Sidebar Footer Details */}
        <div className="p-2 sm:p-3 border-t border-slate-800 bg-slate-900 text-[10px] sm:text-[11px] text-slate-400 flex items-center justify-between">
          <span>{project.files.length} files</span>
          <span className="font-mono text-slate-500">v{project.version}</span>
        </div>
      </aside>

      {/* Backdrop for mobile drawer */}
      {showMobileFiles && (
        <div
          onClick={() => setShowMobileFiles(false)}
          className="fixed inset-0 bg-black/60 z-20 sm:hidden backdrop-blur-xs"
        />
      )}

      {/* Main Code View Area */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
        {activeFile ? (
          <>
            {/* Code Header Bar - Ultra Compact Mobile */}
            <div className="min-h-[2.25rem] px-2 sm:px-3 py-1 border-b border-slate-800 bg-slate-900/60 flex items-center justify-between gap-1 shrink-0">
              <div className="flex items-center gap-1 min-w-0 max-w-[60%] sm:max-w-none">
                <button
                  type="button"
                  onClick={() => setShowMobileFiles(true)}
                  className="sm:hidden p-1 rounded bg-slate-800/90 text-purple-300 hover:bg-slate-700 flex items-center gap-1 text-[10px] font-medium shrink-0 touch-manipulation"
                  title="Open file list"
                >
                  <FolderOpen className="w-3 h-3" />
                  <span>Files</span>
                </button>
                {getFileIcon(activeFile.name)}
                <span className="font-mono text-[10px] sm:text-xs text-slate-200 truncate font-medium">
                  {activeFile.name}
                </span>
                <span className="text-[8px] sm:text-[9px] px-1 py-0.5 rounded bg-slate-800 text-slate-400 uppercase font-mono hidden md:inline-block">
                  {activeFile.language}
                </span>
                {isEditing && (
                  <span className="text-[8px] sm:text-[9px] px-1 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 font-medium shrink-0">
                    Unsaved
                  </span>
                )}
              </div>

              {/* Action Buttons - Compact Small Buttons */}
              <div className="flex items-center gap-1 shrink-0">
                {project.githubSync?.autoCommit && (
                  <button
                    type="button"
                    onClick={onOpenGitHubSyncModal}
                    title={`Auto-commit enabled`}
                    className={`hidden md:flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono border transition-all ${
                      autoCommitStatus?.isAutoCommitting
                        ? 'bg-purple-950/80 border-purple-500/70 text-purple-300 animate-pulse'
                        : autoCommitStatus?.error
                        ? 'bg-purple-950/80 border-purple-500/60 text-purple-300'
                        : 'bg-purple-950/60 border-purple-500/50 text-purple-300'
                    }`}
                  >
                    {autoCommitStatus?.isAutoCommitting ? (
                      <RotateCcw className="w-2.5 h-2.5 animate-spin text-purple-400" />
                    ) : (
                      <Zap className="w-2.5 h-2.5 text-purple-400" />
                    )}
                    <span className="text-slate-200 truncate max-w-[70px]">
                      {project.githubSync.autoCommitBranch || project.githubSync.branch}
                    </span>
                  </button>
                )}

                {isEditing ? (
                  <>
                    <button
                      id="save-code-btn"
                      onClick={handleSave}
                      className="flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded bg-purple-600 hover:bg-purple-500 active:bg-purple-700 text-white text-[10px] sm:text-[11px] font-medium transition-colors touch-manipulation"
                    >
                      <Check className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                    <button
                      id="discard-code-btn"
                      onClick={handleDiscard}
                      className="flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded bg-slate-800 hover:bg-slate-700 active:bg-slate-900 text-slate-300 text-[10px] sm:text-[11px] font-medium transition-colors touch-manipulation"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span className="hidden xs:inline">Discard</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      id="edit-code-btn"
                      onClick={() => setIsEditing(true)}
                      className="flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded bg-purple-600/90 hover:bg-purple-600 text-white text-[10px] sm:text-[11px] font-medium transition-colors touch-manipulation"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      id="copy-code-btn"
                      onClick={handleCopyCode}
                      className="flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] sm:text-[11px] font-medium transition-colors touch-manipulation"
                    >
                      {copied ? <Check className="w-3 h-3 text-purple-400" /> : <Copy className="w-3 h-3" />}
                      <span className="hidden xs:inline">{copied ? 'Copied' : 'Copy'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Pending Patch Banner if available */}
            {isPendingOnThisFile && pendingPatch && (
              <div className="bg-purple-950/90 border-b border-purple-500/40 px-2.5 py-1.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1.5 text-[11px] text-purple-200 shrink-0">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                  <span className="text-[10px] sm:text-xs">
                    <strong>{pendingPatch.source}</strong>: {pendingPatch.summary}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    onClick={onApplyPendingPatch}
                    className="px-2 py-0.5 rounded bg-purple-600 hover:bg-purple-500 text-white font-medium text-[10px] transition-colors"
                  >
                    Apply Change
                  </button>
                  <button
                    onClick={onDiscardPendingPatch}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 text-[10px] transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Code Body - Ultra Compact Font for Mobile Display */}
            <div className="flex-1 overflow-hidden flex flex-col relative font-mono text-xs bg-slate-950">
              {isEditing ? (
                <textarea
                  id="code-editor-textarea"
                  value={editedCode}
                  onChange={(e) => setEditedCode(e.target.value)}
                  className="w-full h-full p-2 sm:p-3 bg-slate-950 text-slate-100 resize-none font-mono text-[10px] sm:text-xs leading-relaxed focus:outline-none focus:ring-0 border-none select-text touch-pan-y"
                  spellCheck={false}
                />
              ) : (
                <div className="flex-1 overflow-y-auto overflow-x-hidden flex select-text bg-slate-950 touch-pan-y">
                  {/* Ultra Compact Line Numbers Gutter */}
                  <div className="w-7 sm:w-10 py-2 sm:py-3 select-none bg-slate-900/50 text-slate-500 text-right pr-1 sm:pr-2 font-mono border-r border-slate-800/80 shrink-0">
                    {Array.from({ length: lineCount }).map((_, i) => (
                      <div key={i} className="leading-5 sm:leading-6 text-[9px] sm:text-[10px]">
                        {i + 1}
                      </div>
                    ))}
                  </div>

                  {/* Horizontally Scrollable Code Text Container */}
                  <div className="flex-1 overflow-x-auto">
                    <pre className="p-2 sm:p-3 text-slate-200 font-mono text-[10px] sm:text-xs leading-5 sm:leading-6 whitespace-pre min-w-max">
                      <code>{activeFile.content}</code>
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {/* Universal Multi-Language Execution Console */}
            <ExecutionConsole
              currentCode={isEditing ? editedCode : activeFile.content}
              currentLanguage={activeFile.language}
              currentFilePath={activeFile.path}
              isOpen={isConsoleOpen}
              onToggleOpen={() => setIsConsoleOpen(!isConsoleOpen)}
              onOpenMatrixModal={onOpenMatrixModal}
            />

            {/* Status Footer - Compact Phone Bar */}
            <div className="min-h-[1.5rem] px-2 sm:px-3 py-0.5 bg-slate-900 border-t border-slate-800/80 flex flex-wrap items-center justify-between text-[9px] sm:text-[10px] text-slate-400 select-none gap-1.5 shrink-0">
              <div className="flex items-center gap-2.5">
                <span>Lines: {lineCount}</span>
                <span className="hidden xs:inline">Length: {activeFile.content.length} chars</span>
                <button
                  type="button"
                  onClick={() => setIsConsoleOpen(!isConsoleOpen)}
                  className="hover:text-purple-300 flex items-center gap-1 font-mono transition-colors text-purple-400"
                >
                  <Terminal className="w-2.5 h-2.5 text-purple-400" />
                  <span>{isConsoleOpen ? 'Hide Terminal' : 'Terminal'}</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                {onOpenMatrixModal && (
                  <button
                    type="button"
                    onClick={onOpenMatrixModal}
                    className="hover:text-purple-300 flex items-center gap-0.5 transition-colors text-purple-400"
                  >
                    <Zap className="w-2.5 h-2.5 text-purple-400" />
                    <span>Matrix</span>
                  </button>
                )}
                <span className="hidden xs:flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />
                  Universal Runtime
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-500 p-8">
            <FileCode className="w-10 h-10 mb-2 text-slate-600 stroke-[1.5]" />
            <p className="text-xs">Select a file from the repository tree to inspect or edit</p>
          </div>
        )}
      </main>

    </div>
  );
};
