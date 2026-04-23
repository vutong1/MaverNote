'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Compact markdown renderer tuned for AI chat bubbles.
 * Keeps prose tight (smaller headings, less vertical rhythm) so long replies
 * still feel like a chat message instead of a blog post.
 */
export default function ChatMarkdown({ children }: { children: string }) {
  return (
    <div className="chat-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h3 className="text-[15px] font-bold mt-3 mb-1.5 first:mt-0">{children}</h3>,
          h2: ({ children }) => <h4 className="text-[14px] font-bold mt-3 mb-1.5 first:mt-0">{children}</h4>,
          h3: ({ children }) => <h5 className="text-[13px] font-bold mt-2.5 mb-1 first:mt-0">{children}</h5>,
          h4: ({ children }) => <h6 className="text-[13px] font-semibold mt-2 mb-1 first:mt-0">{children}</h6>,
          p:  ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0 leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="my-1.5 pl-5 list-disc space-y-0.5">{children}</ul>,
          ol: ({ children }) => <ol className="my-1.5 pl-5 list-decimal space-y-0.5">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-2 hover:opacity-80"
            >
              {children}
            </a>
          ),
          code: ({ className, children, ...props }) => {
            // @ts-expect-error react-markdown passes `inline` at runtime but it's not in its DT bundle
            const isInline = props.inline;
            if (isInline) {
              return (
                <code className="px-1 py-0.5 rounded bg-black/10 dark:bg-white/10 font-mono text-[0.88em]">
                  {children}
                </code>
              );
            }
            return (
              <pre className="my-2 overflow-x-auto rounded-lg bg-black/80 dark:bg-black/60 text-white p-3 text-[12px] leading-relaxed font-mono">
                <code className={className}>{children}</code>
              </pre>
            );
          },
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-current/40 pl-3 my-2 opacity-90 italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-current/20" />,
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table className="border-collapse text-[12px]">{children}</table>
            </div>
          ),
          th: ({ children }) => <th className="border border-current/30 px-2 py-1 font-semibold text-left">{children}</th>,
          td: ({ children }) => <td className="border border-current/20 px-2 py-1 align-top">{children}</td>,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
