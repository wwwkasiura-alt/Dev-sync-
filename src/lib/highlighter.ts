import type { HighlighterCore } from 'shiki/core';

// Curated language set covering the workspace's common file types.
const LANGUAGES = [
  'kotlin',
  'python',
  'typescript',
  'javascript',
  'java',
  'sql',
  'bash',
  'c',
  'cpp',
  'rust',
  'go',
  'html',
  'xml',
  'json',
  'groovy',
  'yaml',
  'css',
  'markdown',
] as const;

type ShikiLanguage = (typeof LANGUAGES)[number];

let highlighterPromise: Promise<HighlighterCore> | null = null;

export function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      // Load the Shiki core + JS regex engine on demand so they stay out of the
      // initial bundle; language grammars are code-split into their own chunks.
      const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
        import('shiki/core'),
        import('shiki/engine/javascript'),
      ]);
      return createHighlighterCore({
        themes: [import('shiki/themes/github-dark.mjs')],
        langs: [
          import('shiki/langs/kotlin.mjs'),
          import('shiki/langs/python.mjs'),
          import('shiki/langs/typescript.mjs'),
          import('shiki/langs/javascript.mjs'),
          import('shiki/langs/java.mjs'),
          import('shiki/langs/sql.mjs'),
          import('shiki/langs/bash.mjs'),
          import('shiki/langs/c.mjs'),
          import('shiki/langs/cpp.mjs'),
          import('shiki/langs/rust.mjs'),
          import('shiki/langs/go.mjs'),
          import('shiki/langs/html.mjs'),
          import('shiki/langs/xml.mjs'),
          import('shiki/langs/json.mjs'),
          import('shiki/langs/groovy.mjs'),
          import('shiki/langs/yaml.mjs'),
          import('shiki/langs/css.mjs'),
          import('shiki/langs/markdown.mjs'),
        ],
        engine: createJavaScriptRegexEngine(),
      });
    })().catch((err) => {
      // Allow a later retry if initialization fails (e.g. transient chunk load error).
      highlighterPromise = null;
      throw err;
    });
  }
  return highlighterPromise;
}

const EXTENSION_MAP: Record<string, ShikiLanguage> = {
  kt: 'kotlin',
  kts: 'kotlin',
  py: 'python',
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  java: 'java',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cxx: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  rs: 'rust',
  go: 'go',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  json: 'json',
  gradle: 'groovy',
  yml: 'yaml',
  yaml: 'yaml',
  css: 'css',
  md: 'markdown',
  markdown: 'markdown',
};

const LANGUAGE_ALIASES: Record<string, ShikiLanguage> = {
  kotlin: 'kotlin',
  python: 'python',
  python3: 'python',
  py: 'python',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'typescript',
  javascript: 'javascript',
  js: 'javascript',
  node: 'javascript',
  nodejs: 'javascript',
  java: 'java',
  sql: 'sql',
  sqlite: 'sql',
  bash: 'bash',
  shell: 'bash',
  sh: 'bash',
  zsh: 'bash',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cxx: 'cpp',
  rust: 'rust',
  rs: 'rust',
  go: 'go',
  golang: 'go',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  json: 'json',
  gradle: 'groovy',
  groovy: 'groovy',
  yaml: 'yaml',
  yml: 'yaml',
  css: 'css',
  markdown: 'markdown',
  md: 'markdown',
};

const SUPPORTED = new Set<string>(LANGUAGES);

/**
 * Resolve a file's language label or path to a Shiki language id.
 * Returns null when nothing suitable is found so callers can fall back to plain text.
 */
export function resolveShikiLanguage(language?: string, filePath?: string): ShikiLanguage | null {
  const candidates: string[] = [];
  if (filePath) {
    const ext = filePath.split('.').pop()?.toLowerCase();
    if (ext) candidates.push(ext);
  }
  if (language) candidates.push(language.toLowerCase().trim());

  for (const candidate of candidates) {
    const mapped = EXTENSION_MAP[candidate] || LANGUAGE_ALIASES[candidate];
    if (mapped && SUPPORTED.has(mapped)) return mapped;
  }
  return null;
}

export const SHIKI_THEME = 'github-dark';
