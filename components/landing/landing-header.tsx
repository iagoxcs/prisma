"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Building2, Lock, MapPin } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { PrismaWordmark } from "@/components/brand/prisma-mark";
import { CONTAINER, PILL_GHOST } from "@/components/landing/styles";
import { accessCard, footer, hero, navItems, primaryAction, topBar } from "@/lib/landing/content";
import { LOGIN_ROUTE, PANEL_ROUTE } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Botão principal da página inicial (P1): "Entrar" enquanto a sessão carrega ou sem sessão;
 * "Ir para o Meu painel" com sessão. A página nunca redireciona. O estilo (pílula) vem de quem usa.
 */
export function PrimaryAction({ className, arrow = false }: { className: string; arrow?: boolean }) {
  const { loading, session } = useAuth();
  const signedIn = !loading && !!session;
  return (
    <Link href={signedIn ? PANEL_ROUTE : LOGIN_ROUTE} className={className}>
      {signedIn ? primaryAction.signedIn : primaryAction.signedOut}
      {arrow && <ArrowRight strokeWidth={1.75} aria-hidden="true" className="size-4" />}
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

/** Verdadeiro depois que a página rola um pouco: o topo ganha fundo azul-marinho. */
function useScrolled(threshold = 24) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > threshold);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [threshold]);
  return scrolled;
}

const NAV_LINK =
  "flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm whitespace-nowrap text-amb-paper/85 transition-colors duration-150 ease-out hover:bg-amb-paper/10 hover:text-amb-paper motion-reduce:transition-none";

/** Pílula contornada em água-marinha, como "Faça seu Check-up" no protótipo. */
const PILL_AQUA =
  "inline-flex min-h-11 items-center rounded-full border border-amb-aqua/60 px-5 text-sm font-medium whitespace-nowrap text-amb-aqua transition-colors duration-150 ease-out hover:bg-amb-aqua/10 motion-reduce:transition-none";

// O topo fica sobre a abertura azul. A partir de 940 px ele é fixo: transparente no alto da página e
// azul-marinho com desfoque depois de rolar (a página tem outras faixas claras passando por baixo).
// Abaixo de 940 px ele não é fixo e fica em duas linhas (marca e ação em cima, seções embaixo).
export function LandingHeader() {
  useSmoothAnchors();
  const scrolled = useScrolled();
  return (
    <header
      data-scrolled={scrolled}
      className={cn(
        "marca-noturna absolute inset-x-0 top-0 z-30 text-amb-paper min-[940px]:fixed",
        "transition-[background-color,box-shadow] duration-200 ease-out motion-reduce:transition-none",
        "min-[940px]:data-[scrolled=true]:bg-amb-navy/92 min-[940px]:data-[scrolled=true]:shadow-lg min-[940px]:data-[scrolled=true]:shadow-amb-night/25 min-[940px]:data-[scrolled=true]:backdrop-blur-md",
      )}
    >
      {/* Linha fina: some ao rolar e abaixo de 600 px. */}
      <div
        className={cn(
          "hidden border-b border-amb-paper/12 min-[600px]:block",
          scrolled && "min-[940px]:hidden",
        )}
      >
        <div className={cn(CONTAINER, "flex h-9 items-center justify-between gap-4 text-xs text-amb-paper/70")}>
          <div className="flex items-center gap-5">
            <span className="flex items-center gap-1.5">
              <Building2 strokeWidth={1.75} aria-hidden="true" className="size-3.5" />
              {topBar.company}
            </span>
            <span className="flex items-center gap-1.5">
              <MapPin strokeWidth={1.75} aria-hidden="true" className="size-3.5" />
              {topBar.city}
            </span>
          </div>
          <span className="flex items-center gap-1.5">
            <Lock strokeWidth={1.75} aria-hidden="true" className="size-3.5" />
            {footer.notice}
          </span>
        </div>
      </div>

      <div className={cn(CONTAINER, "flex flex-col gap-1 py-3 min-[940px]:flex-row min-[940px]:items-center min-[940px]:gap-6 min-[940px]:py-4")}>
        <div className="flex items-center justify-between gap-3 min-[940px]:contents">
          <a href={`#${hero.anchor}`} className="flex min-h-11 shrink-0 items-center rounded-md px-1" aria-label="Prisma, início da página">
            <PrismaWordmark />
          </a>
          <PrimaryAction className={cn(PILL_GHOST, "min-[940px]:hidden")} />
        </div>

        <nav
          aria-label="Seções da página"
          className="-mx-1 overflow-x-auto [scrollbar-width:none] min-[940px]:mx-0 min-[940px]:flex-1 min-[940px]:overflow-visible [&::-webkit-scrollbar]:hidden"
        >
          <ul className="flex gap-0.5 px-1 min-[940px]:justify-center">
            {navItems.map((item) => (
              <li key={item.href}>
                <a href={item.href} className={NAV_LINK}>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="hidden shrink-0 items-center gap-3 min-[940px]:flex">
          <a href={accessCard.firstAccess.href} className={cn(PILL_AQUA, "hidden min-[1100px]:inline-flex")}>
            {accessCard.firstAccess.label}
          </a>
          <PrimaryAction className={PILL_GHOST} arrow />
        </div>
      </div>
    </header>
  );
}
