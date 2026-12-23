import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { getSafeExternalUrl } from "../lib/urlSafety";

const BR_TAG_SPLIT_REGEX = /(<br\s*\/?>)/gi;
const BR_TAG_EXACT_REGEX = /^<br\s*\/?>$/i;

/**
 * Safely transforms literal <br> / <br/> tags in plain Markdown text nodes into
 * real HTML <br> AST elements WITHOUT enabling unrestricted raw HTML (no rehype-raw).
 * Skips <pre>, <code>, and KaTeX subtrees.
 */
function rehypeSafeLineBreaks() {
  return (tree: any) => {
    const visit = (node: any, parentTag?: string) => {
      if (!node || typeof node !== "object") return;
      const currentTag = node.type === "element" ? String(node.tagName || "").toLowerCase() : parentTag;

      if (currentTag === "code" || currentTag === "pre" || currentTag === "math" || currentTag === "annotation") {
        return;
      }

      if (Array.isArray(node.children)) {
        const nextChildren: any[] = [];
        for (const child of node.children) {
          if (child?.type === "raw" && typeof child.value === "string" && BR_TAG_EXACT_REGEX.test(child.value.trim())) {
            nextChildren.push({
              type: "element",
              tagName: "br",
              properties: {},
              children: [],
            });
          } else if (child?.type === "text" && typeof child.value === "string" && BR_TAG_SPLIT_REGEX.test(child.value)) {
            BR_TAG_SPLIT_REGEX.lastIndex = 0;
            const parts = child.value.split(BR_TAG_SPLIT_REGEX);
            for (const part of parts) {
              if (!part) continue;
              if (BR_TAG_EXACT_REGEX.test(part)) {
                nextChildren.push({
                  type: "element",
                  tagName: "br",
                  properties: {},
                  children: [],
                });
              } else {
                nextChildren.push({ type: "text", value: part });
              }
            }
          } else {
            visit(child, currentTag);
            nextChildren.push(child);
          }
        }
        node.children = nextChildren;
      }
    };

    visit(tree);
  };
}

/**
 * Normalizes LaTeX \( ... \) and \[ ... \] delimiters to $ ... $ and $$ ... $$
 * outside fenced and inline code blocks so remark-math renders them reliably.
 */
function normalizeMathDelimiters(markdown: string): string {
  if (!markdown) return "";
  // Preserve fenced code blocks and inline code spans untouched
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, index) => {
      // Odd indices are captured code segments
      if (index % 2 === 1) return segment;
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr) => `$$${expr}$$`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expr) => `$${expr}$`);
    })
    .join("");
}

export interface MarkdownRendererProps {
  content: string;
  renderCodeBlock?: (language: string, value: string) => ReactNode;
}

export default function MarkdownRenderer({ content, renderCodeBlock }: MarkdownRendererProps) {
  const normalized = normalizeMathDelimiters(content);

  const components: Components = {
    table({ children }) {
      return (
        <div className="my-3 w-full overflow-x-auto rounded-xl border border-white/10 bg-black/25">
          <table className="min-w-full border-collapse text-left text-xs sm:text-sm my-0">{children}</table>
        </div>
      );
    },
    thead({ children }) {
      return <thead className="bg-white/[0.06] text-gray-100">{children}</thead>;
    },
    th({ children }) {
      return <th className="border-b border-white/10 px-3 py-2 font-semibold whitespace-nowrap">{children}</th>;
    },
    td({ children }) {
      return <td className="border-b border-white/[0.06] px-3 py-2 align-top text-gray-200">{children}</td>;
    },
    a({ href, children }) {
      const safeHref = getSafeExternalUrl(href);
      if (!safeHref) {
        return <span className="text-gray-300 underline decoration-dotted">{children}</span>;
      }
      return (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="text-violet-400 hover:text-violet-300 underline underline-offset-2 transition-colors"
        >
          {children}
        </a>
      );
    },
    code({ className, children }) {
      const raw = String(children).replace(/\n$/, "");
      const match = /language-([\w-]+)/.exec(className || "");
      const isBlock = Boolean(match || raw.includes("\n"));
      if (isBlock) {
        if (renderCodeBlock) {
          return <>{renderCodeBlock(match?.[1] || "text", raw)}</>;
        }
        return (
          <pre className="my-3 overflow-x-auto rounded-xl border border-white/10 bg-black/50 p-3.5 text-xs font-mono text-gray-200">
            <code className={className}>{raw}</code>
          </pre>
        );
      }
      return (
        <code className="bg-black/40 px-1.5 py-0.5 rounded text-violet-300 text-xs font-mono break-all">
          {children}
        </code>
      );
    },
  };

  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeSafeLineBreaks, [rehypeKatex, { throwOnError: false, strict: false }]]}
      components={components}
    >
      {normalized}
    </ReactMarkdown>
  );
}
