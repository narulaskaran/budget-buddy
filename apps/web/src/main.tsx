import { CSPProvider } from "@base-ui/react/csp-provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/toast";
import { router } from "@/router";
import "./index.css";

const client = new QueryClient({
  defaultOptions: {
    queries: {
      // Going back to a month or a screen shows what was read a moment ago. A
      // change made here asks for everything again whatever its age.
      staleTime: 60_000,
      gcTime: 600_000,
      // A sync or an agent may have changed the data while the page was away.
      refetchOnWindowFocus: "always",
    },
  },
});

createRoot(document.getElementById("root")!).render(
  // The page allows no inline styles, and nothing here needs those Base UI adds.
  <CSPProvider disableStyleElements>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </CSPProvider>,
);
