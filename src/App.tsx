import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import AppRouter from "@/routes/AppRouter";

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner position="top-right" richColors closeButton theme="system" duration={3000} />
        <div role="status" className="fixed bottom-3 left-3 z-[100] max-w-[calc(100vw-1.5rem)] rounded-lg border border-amber-500/30 bg-background/95 px-3 py-2 text-xs text-amber-600 shadow-lg backdrop-blur">
          Локальный демо-режим · данные сохраняются только в этом браузере
        </div>
        <BrowserRouter><AppRouter /></BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
