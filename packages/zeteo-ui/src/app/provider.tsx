import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ZeteoAuthProvider } from "./ZeteoAuthProvider";
import { setStaleHandler } from "@/lib/api/conditional";
import { ThemeProvider } from "@/lib/theme";
import type { ReactNode } from "react";
import { Toasts } from "./Toasts";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

// A stale update (412) reloads whatever is on screen.
setStaleHandler(() => void queryClient.invalidateQueries());

interface AppProviderProps {
  children: ReactNode;
}

export const AppProvider = ({ children }: AppProviderProps) => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <ZeteoAuthProvider>{children}</ZeteoAuthProvider>
      <Toasts />
    </ThemeProvider>
  </QueryClientProvider>
);
