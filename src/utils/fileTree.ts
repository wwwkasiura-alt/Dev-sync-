import { ProjectFile } from '../types';

export interface FileTreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: FileTreeNode[];
  file?: ProjectFile;
}

interface MutableNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: Map<string, MutableNode>;
  file?: ProjectFile;
}

function toSortedNodes(node: MutableNode): FileTreeNode[] {
  const entries = Array.from(node.children.values());
  const folders = entries.filter((e) => e.isFolder).sort((a, b) => a.name.localeCompare(b.name));
  const files = entries.filter((e) => !e.isFolder).sort((a, b) => a.name.localeCompare(b.name));

  return [...folders, ...files].map((entry) => ({
    name: entry.name,
    path: entry.path,
    isFolder: entry.isFolder,
    children: entry.isFolder ? toSortedNodes(entry) : [],
    file: entry.file,
  }));
}

/**
 * Build a nested folder/file tree from a flat list of project files.
 * Folder paths are derived by splitting each file path on "/".
 */
export function buildFileTree(files: ProjectFile[]): FileTreeNode[] {
  const root: MutableNode = { name: '', path: '', isFolder: true, children: new Map() };

  for (const file of files) {
    if (!file || typeof file.path !== 'string' || !file.path.trim()) continue;
    const parts = file.path.split('/').filter((part) => part.length > 0);
    if (parts.length === 0) continue;

    let current = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      let child = current.children.get(part);
      if (!child) {
        child = {
          name: part,
          path: parts.slice(0, i + 1).join('/'),
          isFolder: true,
          children: new Map(),
        };
        current.children.set(part, child);
      }
      current = child;
    }

    const fileName = parts[parts.length - 1];
    current.children.set(fileName, {
      name: fileName,
      path: file.path,
      isFolder: false,
      children: new Map(),
      file,
    });
  }

  return toSortedNodes(root);
}

/**
 * Filter a file tree by a search query. Folders are kept when they contain a
 * matching descendant or when the folder name itself matches.
 */
export function filterFileTree(nodes: FileTreeNode[], query: string): FileTreeNode[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return nodes;

  const filterNode = (node: FileTreeNode): FileTreeNode | null => {
    if (!node.isFolder) {
      return node.path.toLowerCase().includes(trimmed) || node.name.toLowerCase().includes(trimmed)
        ? node
        : null;
    }
    const children = node.children
      .map(filterNode)
      .filter((child): child is FileTreeNode => child !== null);
    if (children.length > 0 || node.name.toLowerCase().includes(trimmed)) {
      return { ...node, children };
    }
    return null;
  };

  return nodes.map(filterNode).filter((node): node is FileTreeNode => node !== null);
}

/** Count files (not folders) in a tree. */
export function countFiles(nodes: FileTreeNode[]): number {
  return nodes.reduce((total, node) => (node.isFolder ? total + countFiles(node.children) : total + 1), 0);
}
