import { trpc } from "@/lib/trpc";
import { createCsrfFetch } from "@/lib/csrfFetch";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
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

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      fetch: csrf.fetch,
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
