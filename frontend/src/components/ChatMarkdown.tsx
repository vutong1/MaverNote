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
    <div className="ai-chat-md">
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
              className="ai-chat-md-a"
            >
              {children}
            </a>
          ),
          code: ({ className, children, ...props }) => {
            // @ts-expect-error react-markdown passes `inline` at runtime but it's not in its DT bundle
            const isInline = props.inline;
            if (isInline) {
              return (
                <code className="ai-chat-md-code-inline font-mono">
                  {children}
                </code>
              );
            }
            return (
              <pre className="ai-chat-md-pre font-mono">
                <code className={className}>{children}</code>
              </pre>
            );
          },
          blockquote: ({ children }) => (
            <blockquote>
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-3 border-current/20" />,
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
          th: ({ children }) => <th>{children}</th>,
          td: ({ children }) => <td>{children}</td>,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
