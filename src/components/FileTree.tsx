import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Folder,
  FolderOpen,
  FileCode,
  FileJson,
  FileText,
  Code,
  Layers,
  Trash2,
} from 'lucide-react';
import { ProjectFile } from '../types';
import { buildFileTree, filterFileTree, FileTreeNode } from '../utils/fileTree';

interface FileTreeProps {
  files: ProjectFile[];
  activeFileId?: string;
  onSelectFile: (file: ProjectFile) => void;
  onDeleteFile?: (id: string) => void;
  searchQuery?: string;
  className?: string;
}

const fileIcon = (fileName: string) => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.kt') || lower.endsWith('.kts') || lower.endsWith('.java')) {
    return <FileCode className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  if (lower.endsWith('.ts') || lower.endsWith('.tsx') || lower.endsWith('.js') || lower.endsWith('.jsx')) {
    return <FileCode className="w-3.5 h-3.5 text-purple-300 shrink-0" />;
  }
  if (lower.endsWith('.py')) {
    return <FileCode className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  if (lower.endsWith('.xml') || lower.endsWith('.html') || lower.endsWith('.htm')) {
    return <Code className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  if (lower.endsWith('.gradle') || lower.endsWith('.json')) {
    return <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  if (lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt')) {
    return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  }
  if (lower.endsWith('.json')) {
    return <FileJson className="w-3.5 h-3.5 text-purple-400 shrink-0" />;
  }
  return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
};

interface TreeLevelProps {
  nodes: FileTreeNode[];
  depth: number;
  activeFileId?: string;
  onSelectFile: (file: ProjectFile) => void;
  onDeleteFile?: (id: string) => void;
  collapsed: Set<string>;
  toggleFolder: (path: string) => void;
  forceExpand: boolean;
  canDelete: boolean;
}

const TreeLevel: React.FC<TreeLevelProps> = ({
  nodes,
  depth,
  activeFileId,
  onSelectFile,
  onDeleteFile,
  collapsed,
  toggleFolder,
  forceExpand,
  canDelete,
}) => {
  return (
    <>
      {nodes.map((node) => {
        const isCollapsed = !forceExpand && collapsed.has(node.path);

        if (node.isFolder) {
          return (
            <div key={`folder-${node.path}`}>
              <button
                type="button"
                onClick={() => toggleFolder(node.path)}
                className="group flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[11px] sm:text-xs text-slate-300 hover:bg-slate-800/60 hover:text-slate-100 transition-colors"
                style={{ paddingLeft: `${depth * 12 + 6}px` }}
                title={node.path}
              >
                <ChevronRight
                  className={`w-3 h-3 shrink-0 text-slate-500 transition-transform ${isCollapsed ? '' : 'rotate-90'}`}
                />
                {isCollapsed ? (
                  <Folder className="w-3.5 h-3.5 text-purple-400/80 shrink-0" />
                ) : (
                  <FolderOpen className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                )}
                <span className="truncate font-medium">{node.name}</span>
              </button>
              {!isCollapsed && (
                <TreeLevel
                  nodes={node.children}
                  depth={depth + 1}
                  activeFileId={activeFileId}
                  onSelectFile={onSelectFile}
                  onDeleteFile={onDeleteFile}
                  collapsed={collapsed}
                  toggleFolder={toggleFolder}
                  forceExpand={forceExpand}
                  canDelete={canDelete}
                />
              )}
            </div>
          );
        }

        const file = node.file;
        if (!file) return null;
        const isSelected = activeFileId === file.id;

        return (
          <div
            key={`file-${file.id}`}
            onClick={() => onSelectFile(file)}
            className={`group flex cursor-pointer items-center justify-between rounded px-1.5 py-1 text-[11px] sm:text-xs transition-colors ${
              isSelected
                ? 'bg-purple-600/25 text-purple-300 font-medium border border-purple-500/40'
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
            }`}
            style={{ marginLeft: `${depth * 12}px` }}
            title={node.path}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {fileIcon(file.name)}
              <span className="truncate">{file.name}</span>
            </div>
            {canDelete && onDeleteFile && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Are you sure you want to delete ${file.name}?`)) {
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
    </>
  );
};

export const FileTree: React.FC<FileTreeProps> = ({
  files,
  activeFileId,
  onSelectFile,
  onDeleteFile,
  searchQuery = '',
  className = '',
}) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildFileTree(files), [files]);
  const isSearching = searchQuery.trim().length > 0;
  const visibleTree = useMemo(() => filterFileTree(tree, searchQuery), [tree, searchQuery]);

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className={`space-y-0.5 ${className}`} role="tree" aria-label="Repository files">
      <TreeLevel
        nodes={visibleTree}
        depth={0}
        activeFileId={activeFileId}
        onSelectFile={onSelectFile}
        onDeleteFile={onDeleteFile}
        collapsed={collapsed}
        toggleFolder={toggleFolder}
        forceExpand={isSearching}
        canDelete={Boolean(onDeleteFile) && files.length > 1}
      />
      {visibleTree.length === 0 && (
        <div className="px-2 py-3 text-center text-[11px] text-slate-500">
          {isSearching ? 'No files match your search.' : 'No files yet.'}
        </div>
      )}
    </div>
  );
};
