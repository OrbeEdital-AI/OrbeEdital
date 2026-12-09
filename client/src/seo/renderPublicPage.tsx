import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import superjson from "superjson";
import { Router } from "wouter";
import { trpc } from "@/lib/trpc";
import App from "@/App";

export { PUBLIC_PAGES, SITE } from "./publicPages";

export function renderPublicPage(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = trpc.createClient({ links: [httpLink({
    url: "https://orbeedital.vercel.app/api/trpc",
    transformer: superjson,
    fetch: () => { throw new Error("O pré-render não deve buscar dados em produção."); },
  })] });
  return renderToString(
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <Router ssrPath={path}><App /></Router>
      </QueryClientProvider>
    </trpc.Provider>,
  );
}
