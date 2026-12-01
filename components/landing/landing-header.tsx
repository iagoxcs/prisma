"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useAuth } from "@/components/auth-provider";
import { PrismaWordmark } from "@/components/brand/prisma-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { hero, navItems, primaryAction } from "@/lib/landing/content";
import { LOGIN_ROUTE, PANEL_ROUTE } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Botão principal da página inicial (P1): "Entrar" enquanto a sessão carrega ou sem sessão;
 * "Ir para o Meu painel" com sessão. A página nunca redireciona.
 */
export function PrimaryAction({ className, size = "default" }: { className?: string; size?: "default" | "sm" }) {
  const { loading, session } = useAuth();
  const signedIn = !loading && !!session;
  return (
    <Link href={signedIn ? PANEL_ROUTE : LOGIN_ROUTE} className={cn(buttonVariants({ size }), className)}>
      {signedIn ? primaryAction.signedIn : primaryAction.signedOut}
    </Link>
  );
}

// Rolagem suave nas âncoras só nesta página e só sem preferência por movimento reduzido.
function useSmoothAnchors() {
  useEffect(() => {
    const root = document.documentElement;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      root.style.scrollBehavior = query.matches ? "" : "smooth";
    };
    apply();
    query.addEventListener("change", apply);
    return () => {
      query.removeEventListener("change", apply);
      root.style.scrollBehavior = "";
    };
  }, []);
}

const NAV_LINK =
  "flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 ease-out hover:bg-accent hover:text-foreground motion-reduce:transition-none";

// O topo fica fixo sobre o conteúdo (no app, o painel fica ao lado). Pôsteres escuros passando por baixo
// escureciam o vidro e apagavam o menu: o fundo do painel aqui é quase opaco, derivado do --popover, e a
// borda segue a das lâminas da página (azul-névoa), já que a borda branca do vidro some sobre o branco.
const OPAQUE_PAINEL =
  "[--glass-painel:color-mix(in_oklab,var(--popover)_88%,transparent)] [--glass-edge:color-mix(in_oklab,var(--brand-mist)_35%,transparent)]";

export function LandingHeader() {
  useSmoothAnchors();
  return (
    // Duas linhas em qualquer largura (marca e ações em cima, seções embaixo): a ordem de tabulação
    // segue a ordem visual. Abaixo de 940 px o topo deixa de ser fixo (seção 7).
    <header className={`glass-painel ${OPAQUE_PAINEL} z-20 flex flex-col gap-1 px-3 py-2 min-[940px]:sticky min-[940px]:top-5 min-[940px]:px-4`}>
      <div className="flex items-center justify-between gap-3">
        <a href={`#${hero.anchor}`} className="flex min-h-11 shrink-0 items-center rounded-md px-1" aria-label="Prisma, início da página">
          <PrismaWordmark />
        </a>
        <div className="flex shrink-0 items-center gap-1">
          <ThemeToggle />
          <PrimaryAction size="sm" className="h-11 px-4" />
        </div>
      </div>
      <nav aria-label="Seções da página" className="-mx-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <ul className="flex gap-0.5 px-1">
          {navItems.map((item) => (
            <li key={item.href}>
              <a href={item.href} className={NAV_LINK}>
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
