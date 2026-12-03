import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { vscDarkPlus } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Copy, Check } from "lucide-react";

const CodeBlock = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="my-2.5 rounded-lg overflow-hidden border border-zinc-800 bg-[#121214]">
      <div className="flex items-center justify-between px-3 py-1.5 bg-zinc-900/90 border-b border-zinc-800/80 text-[11px]">
        <span className="font-mono text-zinc-400 lowercase">
          {language || "code"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 text-zinc-400 hover:text-zinc-100 transition-colors"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check size={12} className="text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <SyntaxHighlighter
        language={language || "javascript"}
        style={vscDarkPlus}
        customStyle={{
          margin: 0,
          padding: "12px",
          fontSize: "12px",
          lineHeight: "1.5",
          backgroundColor: "#121214",
        }}
        wrapLongLines
      >
        {code}
      </SyntaxHighlighter>
    </div>
  );
};

export const AIResponseCard = ({ content, defaultLanguage = "javascript" }) => {
  if (!content) return null;

  return (
    <div className="text-[13px] text-zinc-300 leading-relaxed space-y-2 break-words">
      <ReactMarkdown
        components={{
          h1: ({ children }) => (
            <h3 className="text-sm font-semibold text-zinc-100 mt-3 mb-1">
              {children}
            </h3>
          ),
          h2: ({ children }) => (
            <h4 className="text-[13px] font-semibold text-zinc-100 mt-3 mb-1">
              {children}
            </h4>
          ),
          h3: ({ children }) => (
            <h5 className="text-xs font-semibold text-indigo-300 uppercase tracking-wide mt-3 mb-1">
              {children}
            </h5>
          ),
          p: ({ children }) => <p className="text-zinc-300 leading-relaxed">{children}</p>,
          ul: ({ children }) => (
            <ul className="list-disc pl-4 space-y-1 text-zinc-300">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-4 space-y-1 text-zinc-300">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold text-zinc-100">{children}</strong>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-400 hover:text-indigo-300 underline underline-offset-2"
            >
              {children}
            </a>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-indigo-500/50 pl-3 py-0.5 text-zinc-400 italic">
              {children}
            </blockquote>
          ),
          code: ({ className, children, ...props }) => {
            const match = /language-(\w+)/.exec(className || "");
            const raw = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || raw.includes("\n");

            if (isBlock) {
              return (
                <CodeBlock
                  language={match?.[1] || defaultLanguage}
                  code={raw}
                />
              );
            }

            return (
              <code
                className="px-1.5 py-0.5 rounded bg-zinc-800/90 text-indigo-300 font-mono text-[11.5px]"
                {...props}
              >
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
