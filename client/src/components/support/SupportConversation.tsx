import { useEffect, useRef, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";

type Message = {
  id: string;
  senderUserId: string | null;
  senderName?: string | null;
  isInternal: boolean;
  body: string;
  createdAt: Date | string;
};

type ConversationProps = {
  audience: "customer" | "admin";
  customerId: string;
  customerName?: string;
  messages?: readonly Message[];
  children?: ReactNode;
};

const messageDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function SupportConversation({ audience, customerId, customerName, messages = [], children }: ConversationProps) {
  const visible = audience === "admin" ? messages : messages.filter(message => !message.isInternal);
  const lastMessageId = visible.at(-1)?.id;
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lastMessageId]);

  return (
    <div
      ref={log}
      role="log"
      aria-label="Conversa do atendimento"
      tabIndex={0}
      onScroll={event => {
        const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
        follow.current = scrollHeight - scrollTop - clientHeight < 64;
      }}
      className="min-h-48 max-h-[min(65vh,40rem)] flex-1 overflow-y-auto bg-[#F1F6F4] px-3 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600 sm:px-5"
    >
      {children}
      <ol className="space-y-3">
        {visible.map(message => {
          const fromCustomer = message.senderUserId === customerId;
          const outgoing = audience === "customer" ? fromCustomer : !fromCustomer;
          const side = message.isInternal ? "internal" : outgoing ? "outgoing" : "incoming";
          const author = audience === "customer"
            ? fromCustomer ? "Você" : "Suporte OrbeEdital"
            : message.senderName || (fromCustomer ? customerName || "Cliente" : "Equipe OrbeEdital");
          const date = new Date(message.createdAt);
          const bubble = side === "internal"
            ? "rounded-xl border-amber-200 bg-amber-50"
            : side === "outgoing"
              ? "rounded-xl rounded-tr-sm border-emerald-200 bg-[#DCF5E5]"
              : "rounded-xl rounded-tl-sm border-slate-200 bg-white";
          return (
            <li key={message.id} data-message-side={side} className={`flex min-w-0 ${side === "internal" ? "justify-center" : outgoing ? "justify-end" : "justify-start"}`}>
              <div className={`min-w-0 max-w-[90%] border px-3 py-2 text-sm text-slate-800 shadow-sm sm:max-w-[78%] ${bubble}`}>
                <p className="mb-1 text-xs font-semibold text-slate-700 [overflow-wrap:anywhere]">
                  {side === "internal" && <span className="inline-flex items-center gap-1 font-bold text-amber-900"><LockKeyhole size={12} aria-hidden="true" /> Nota interna ·&nbsp;</span>}
                  {author}
                </p>
                <p className="whitespace-pre-wrap leading-relaxed [overflow-wrap:anywhere]">{message.body}</p>
                <time dateTime={date.toISOString()} className="mt-1 block text-right text-[11px] tabular-nums text-slate-600">{messageDate.format(date)}</time>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
