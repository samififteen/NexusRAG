"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";

import { cn } from "@/lib/utils";

const CITATION_PATTERN = /\[Source\s+(\d+)(?:\s*[,;:][^\]]*)?\]/gi;
const CITATION_LINK_PATTERN = /\[Source\s+(\d+)\](\(citation:\/\/\d+\))/gi;

/** Convert [Source N] markers into internal markdown links before rendering. */
function prepareMarkdown(content: string): string {
  return content.replace(CITATION_PATTERN, (match, number) => `[Source ${number}](citation://${number})`);
}

export function MarkdownContent({
  content,
  onCitationClick,
  className,
}: {
  content: string;
  onCitationClick?: (index: number) => void;
  className?: string;
}) {
  const components: Components = {
    a({ href, children, ...props }) {
      if (href?.startsWith("citation://")) {
        const index = Number(href.replace("citation://", ""));
        const label = String(children);
        if (onCitationClick) {
          return (
            <button
              type="button"
              onClick={() => onCitationClick(index)}
              className="citation-link"
              title={`Open source ${index}`}
              aria-label={`Open source ${index}`}
            >
              {label}
            </button>
          );
        }
        return <span className="citation-link">{label}</span>;
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
          {children}
        </a>
      );
    },
  };

  return (
    <div className={cn("markdown-body", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={components}
      >
        {prepareMarkdown(content)}
      </ReactMarkdown>
    </div>
  );
}

export function hasCitationMarkers(content: string): boolean {
  CITATION_LINK_PATTERN.lastIndex = 0;
  return CITATION_PATTERN.test(content);
}
