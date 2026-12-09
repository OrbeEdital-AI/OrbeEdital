import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { SITE } from "@/seo/publicPages";

const opportunityPath = /^\/app\/opportunities\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/?$/i;

function chatUrl(value: string) {
  try {
    const currentOrigin = typeof window === "undefined" ? SITE : window.location.origin;
    if (!(value.startsWith("/") && !value.startsWith("//")) && !/^https?:\/\//i.test(value)) return null;
    const url = new URL(value, currentOrigin);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const local = url.origin === SITE || url.origin === currentOrigin;
    const opportunityDetail = local && url.pathname.startsWith("/app/opportunities/");
    if (opportunityDetail && !opportunityPath.test(url.pathname)) return null;
    return { href: url.href, opportunity: opportunityDetail };
  } catch {
    return null;
  }
}

const elements = [
  "p", "strong", "em", "del", "a", "ul", "ol", "li", "br", "hr", "code", "pre", "blockquote",
  "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td",
];

const components: Components = {
  a: ({ href, children }) => {
    const url = href ? chatUrl(href) : null;
    if (!url) return <span>{children}</span>;
    return <a
      href={url.href}
      target="_blank"
      rel="noopener noreferrer"
      className={url.opportunity
        ? "my-1 inline-flex max-w-full rounded-lg border border-cyan-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#087eaa] hover:bg-cyan-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        : "font-medium text-cyan-800 underline underline-offset-2 [overflow-wrap:anywhere]"}
    >
      {url.opportunity ? "Ver no OrbeEdital" : children}
    </a>;
  },
  table: ({ children }) => <div className="overflow-x-auto"><table className="border-collapse">{children}</table></div>,
};

export function ChatMessageContent({ content, role }: { content: string; role: "user" | "assistant" }) {
  if (role === "user") return <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{content}</p>;
  return <div className="space-y-3 [overflow-wrap:anywhere] [&_strong]:font-bold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:my-1 [&_li>p]:my-1 [&_hr]:border-slate-200 [&_blockquote]:border-l-2 [&_blockquote]:border-cyan-300 [&_blockquote]:pl-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-slate-200 [&_pre]:p-2 [&_code]:text-xs [&_h1]:text-base [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-bold [&_h3]:font-bold [&_th]:border [&_td]:border [&_th]:px-2 [&_td]:px-2">
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={components}
      allowedElements={elements}
      unwrapDisallowed
      skipHtml
      urlTransform={value => chatUrl(value)?.href ?? ""}
    >
      {content}
    </Markdown>
  </div>;
}
