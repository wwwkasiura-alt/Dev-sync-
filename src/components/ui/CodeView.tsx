import React, { useEffect, useMemo, useState } from 'react';
import { getHighlighter, resolveShikiLanguage, SHIKI_THEME } from '../../lib/highlighter';

interface CodeViewProps {
  code: string;
  language?: string;
  filePath?: string;
  className?: string;
}

const MAX_HIGHLIGHT_BYTES = 500_000;

const SCOPED_CSS = `
.devsync-code-view pre.shiki {
  margin: 0;
  padding: 0.5rem 0.75rem;
  line-height: 1.5rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 11px;
  tab-size: 4;
}
@media (min-width: 640px) {
  .devsync-code-view pre.shiki { font-size: 12px; }
}
.devsync-code-view pre.shiki .line {
  display: block;
  min-height: 1.5rem;
}
.devsync-code-view pre.shiki:focus { outline: none; }
.devsync-code-view pre.shiki code { display: block; font-family: inherit; }
`;

export const CodeView: React.FC<CodeViewProps> = ({ code, language, filePath, className = '' }) => {
  const [html, setHtml] = useState<string | null>(null);
  const [highlightFailed, setHighlightFailed] = useState(false);

  const shikiLang = useMemo(() => resolveShikiLanguage(language, filePath), [language, filePath]);
  const lineCount = useMemo(() => code.split('\n').length, [code]);
  const tooLarge = code.length > MAX_HIGHLIGHT_BYTES;

  useEffect(() => {
    if (!shikiLang || tooLarge) {
      setHtml(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const highlighter = await getHighlighter();
        if (cancelled) return;
        const result = highlighter.codeToHtml(code, { lang: shikiLang, theme: SHIKI_THEME });
        if (!cancelled) {
          setHtml(result);
          setHighlightFailed(false);
        }
      } catch {
        if (!cancelled) {
          setHtml(null);
          setHighlightFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code, shikiLang, tooLarge]);

  return (
    <div className={`devsync-code-view flex-1 overflow-hidden flex select-text bg-[#24292e] touch-pan-y ${className}`}>
      <style>{SCOPED_CSS}</style>

      {/* Line number gutter */}
      <div
        aria-hidden="true"
        className="w-10 sm:w-12 shrink-0 py-2 select-none bg-[#1c2128] text-right pr-2 font-mono text-[10px] leading-6 text-[#636c76] border-r border-[#32383f] overflow-hidden"
      >
        {Array.from({ length: lineCount }).map((_, i) => (
          <div key={i} className="leading-6">
            {i + 1}
          </div>
        ))}
      </div>

      {/* Code area */}
      <div className="flex-1 overflow-auto">
        {html ? (
          <div dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="m-0 p-2 px-3 font-mono text-[11px] sm:text-xs leading-6 text-[#e1e4e8] whitespace-pre min-w-max">
            <code>{code}</code>
          </pre>
        )}
      </div>
    </div>
  );
};
