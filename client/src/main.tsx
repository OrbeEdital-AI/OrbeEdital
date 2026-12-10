import { trpc } from "@/lib/trpc";
import { createCsrfFetch } from "@/lib/csrfFetch";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient();

function readCsrfCookie(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const prefix = "orbeedital_csrf=";
  const pair = document.cookie.split(";").map(part => part.trim()).find(part => part.startsWith(prefix));
  return pair?.slice(prefix.length);
}

const csrf = createCsrfFetch((input, init) => globalThis.fetch(input, init), readCsrfCookie);

const linkOptions = { url: "/api/trpc", transformer: superjson, fetch: csrf.fetch };
// Do not leave the saved-search screen waiting on an interrupted transport.
const savedSearchLink = httpLink({
  ...linkOptions,
  fetch: (input, init) => {
    if (typeof AbortSignal.timeout !== "function" || typeof AbortSignal.any !== "function") return csrf.fetch(input, init);
    const timeout = AbortSignal.timeout(25_000);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return csrf.fetch(input, { ...init, signal });
  },
});
const trpcClient = trpc.createClient({
  links: [
    // A batched response waits for its slowest query. Keep the dashboard and quick preview independent.
    splitLink({
      condition: op => op.path === "opportunities.searchSaved",
      true: savedSearchLink,
      false: splitLink({
        condition: op => ["opportunities.noticePreview", "dashboard.indicators", "dashboard.recommendations"].includes(op.path),
        true: httpLink(linkOptions),
        false: httpBatchLink(linkOptions),
      }),
    }),
  ],
});

async function bootstrap() {
  await csrf.refresh();
  createRoot(document.getElementById("root")!).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>,
  );
}

void bootstrap();
