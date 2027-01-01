import { useState, type ReactElement, type ReactNode } from 'react';
import { TerminalIcon } from './AeroIcons.js';

export interface CodeBlockProps {
  readonly code: string;
  readonly filename?: string;
  readonly language?: string;
}

const TOKEN_PATTERN =
  /(\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\b(?:import|from|export|default|function|async|await|return|const|let|type|interface|if|else|throw|new|true|false|null|undefined)\b|\b\d+\b)/g;

function highlightLine(line: string, lineIndex: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  TOKEN_PATTERN.lastIndex = 0;

  let match = TOKEN_PATTERN.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    let className = 'tok-kw';
    if (token.startsWith('//')) {
      className = 'tok-cmt';
    } else if (token.startsWith("'") || token.startsWith('"') || token.startsWith('`')) {
      className = 'tok-str';
    } else if (/^\d+$/.test(token)) {
      className = 'tok-num';
    }
    nodes.push(
      <span key={`${String(lineIndex)}-${String(match.index)}`} className={className}>
        {token}
      </span>,
    );
    lastIndex = match.index + token.length;
    match = TOKEN_PATTERN.exec(line);
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

export function CodeBlock({ code, filename, language = 'ts' }: CodeBlockProps): ReactElement {
  const [copied, setCopied] = useState(false);

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1800);
    });
  };

  const lines = code.split('\n');

  return (
    <div className="fk-code-card">
      <div className="fk-code-header">
        <span className="fk-code-title">
          <TerminalIcon size={14} />
          <span>{filename ?? language}</span>
        </span>
        <button
          type="button"
          className={`fk-gel-btn fk-gel-btn--sm ${copied ? 'fk-gel-btn--meadow' : 'fk-gel-btn--sky'}`}
          data-copied={copied}
          aria-live="polite"
          onClick={handleCopy}
          aria-label={`Copy ${filename ?? language} code`}
        >
          <span>{copied ? 'Copied!' : 'Copy'}</span>
        </button>
      </div>
      <pre className="fk-code-pre">
        <code>
          {lines.map((line, idx) => (
            <span key={idx}>
              {highlightLine(line, idx)}
              {idx < lines.length - 1 ? '\n' : ''}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
