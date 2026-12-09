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
const trpcClient = trpc.createClient({
  links: [
    // A batched response waits for its slowest query. Keep the dashboard and quick preview independent.
    splitLink({
      condition: op => ["opportunities.noticePreview", "dashboard.indicators", "dashboard.recommendations"].includes(op.path),
      true: httpLink(linkOptions),
      false: httpBatchLink(linkOptions),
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
