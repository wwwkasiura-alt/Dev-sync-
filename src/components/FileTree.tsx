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

interface FlatNode {
  path: string;
  isFolder: boolean;
  depth: number;
  parentPath: string | null;
  file?: ProjectFile;
}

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
  rovingPath: string | null;
  onFocusItem: (path: string) => void;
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
  rovingPath,
  onFocusItem,
}) => {
  return (
    <>
      {nodes.map((node) => {
        const isCollapsed = !forceExpand && collapsed.has(node.path);
        const isRoving = rovingPath === node.path;

        if (node.isFolder) {
          return (
            <div key={`folder-${node.path}`} role="group">
              <button
                type="button"
                role="treeitem"
                aria-expanded={!isCollapsed}
                aria-level={depth + 1}
                aria-selected={false}
                tabIndex={isRoving ? 0 : -1}
                data-tree-path={node.path}
                onClick={() => toggleFolder(node.path)}
                onFocus={() => onFocusItem(node.path)}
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
                  rovingPath={rovingPath}
                  onFocusItem={onFocusItem}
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
            role="treeitem"
            aria-selected={isSelected}
            aria-level={depth + 1}
            tabIndex={isRoving ? 0 : -1}
            data-tree-path={node.path}
            onClick={() => onSelectFile(file)}
            onFocus={() => onFocusItem(node.path)}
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
                data-delete-button="true"
                aria-label={`Delete ${file.name}`}
                tabIndex={isRoving ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Are you sure you want to delete ${file.name}?`)) {
                    onDeleteFile(file.id);
                  }
                }}
                title="Delete file"
                className="p-0.5 text-slate-500 opacity-100 transition-opacity hover:text-purple-400 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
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
  const [focusedPath, setFocusedPath] = useState<string | null>(null);

  const tree = useMemo(() => buildFileTree(files), [files]);
  const isSearching = searchQuery.trim().length > 0;
  const visibleTree = useMemo(() => filterFileTree(tree, searchQuery), [tree, searchQuery]);

  // Depth-first flattening that mirrors the rendered tree exactly, so keyboard
  // navigation indices line up with DOM order.
  const flatNodes = useMemo(() => {
    const out: FlatNode[] = [];
    const walk = (nodes: FileTreeNode[], depth: number, parentPath: string | null) => {
      for (const node of nodes) {
        out.push({
          path: node.path,
          isFolder: node.isFolder,
          depth,
          parentPath,
          file: node.file,
        });
        if (node.isFolder && !isSearching && !collapsed.has(node.path)) {
          walk(node.children, depth + 1, node.path);
        }
      }
    };
    walk(visibleTree, 0, null);
    return out;
  }, [visibleTree, collapsed, isSearching]);

  const rovingPath = useMemo(() => {
    if (focusedPath && flatNodes.some((node) => node.path === focusedPath)) return focusedPath;
    const activePath = flatNodes.find(
      (node) => !node.isFolder && node.file && node.file.id === activeFileId,
    )?.path;
    return activePath ?? flatNodes[0]?.path ?? null;
  }, [flatNodes, activeFileId, focusedPath]);

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleTreeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const container = event.currentTarget;
    const active = document.activeElement as HTMLElement | null;
    const activeRow = active?.closest<HTMLElement>('[data-tree-path]');
    const activePath = activeRow?.dataset.treePath;
    if (!activePath) return;

    const index = flatNodes.findIndex((node) => node.path === activePath);
    if (index === -1) return;

    const node = flatNodes[index];
    const isCollapsed = !isSearching && collapsed.has(node.path);

    const focusPath = (path: string) => {
      setFocusedPath(path);
      const target = Array.from(container.querySelectorAll<HTMLElement>('[data-tree-path]')).find(
        (element) => element.dataset.treePath === path,
      );
      target?.focus();
    };

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (index < flatNodes.length - 1) focusPath(flatNodes[index + 1].path);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (index > 0) focusPath(flatNodes[index - 1].path);
        break;
      case 'Home':
        event.preventDefault();
        focusPath(flatNodes[0].path);
        break;
      case 'End':
        event.preventDefault();
        focusPath(flatNodes[flatNodes.length - 1].path);
        break;
      case 'ArrowRight':
        event.preventDefault();
        if (node.isFolder) {
          if (isCollapsed) toggleFolder(node.path);
          else if (index < flatNodes.length - 1) focusPath(flatNodes[index + 1].path);
        }
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (node.isFolder && !isCollapsed) toggleFolder(node.path);
        else if (node.parentPath) focusPath(node.parentPath);
        break;
      case 'Enter':
      case ' ':
        // Native <button> activation already covers folders and the delete
        // action; only the div-based file rows need explicit handling.
        if (active instanceof HTMLButtonElement) return;
        event.preventDefault();
        if (node.isFolder) toggleFolder(node.path);
        else if (node.file) onSelectFile(node.file);
        break;
      default:
        break;
    }
  };

  return (
    <div
      className={`space-y-0.5 ${className}`}
      role="tree"
      aria-label="Repository files"
      onKeyDown={handleTreeKeyDown}
    >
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
        rovingPath={rovingPath}
        onFocusItem={setFocusedPath}
      />
      {visibleTree.length === 0 && (
        <div className="px-2 py-3 text-center text-[11px] text-slate-500">
          {isSearching ? 'No files match your search.' : 'No files yet.'}
        </div>
      )}
    </div>
  );
};