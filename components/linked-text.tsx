"use client";

import { Children, Fragment, type ReactNode } from "react";
import { findLinks, splitLinks } from "@/lib/linkify";
import { cn } from "@/lib/utils";

// Mesmo estilo dos links do Markdown (markdown-view). wrap-anywhere: link longo quebra na borda
// em vez de alargar o painel.
const LINK_CLASS = "text-primary underline underline-offset-4 wrap-anywhere";

// stopPropagation: o clique no link não marca checkbox nem abre o card em volta.
function ExternalLink({ href, title, className, children }: { href: string; title?: string; className?: string; children: ReactNode }) {
  return (
    <a href={href} title={title} target="_blank" rel="noopener noreferrer" className={cn(LINK_CLASS, className)} onClick={(e) => e.stopPropagation()}>
      {children}
    </a>
  );
}

/** Texto puro com os links (http, https e www.) clicáveis, abrindo em outra aba. */
export function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <ExternalLink key={i} href={p.href}>
            {p.text}
          </ExternalLink>
        ),
      )}
    </>
  );
}

/** Para filhos já renderizados (Markdown): só os trechos de texto ganham links. */
export function linkifyChildren(children: ReactNode): ReactNode {
  return Children.map(children, (c) => (typeof c === "string" ? <LinkedText text={c} /> : c));
}

/**
 * Os links de uma caixa de texto em edição, logo abaixo dela: dentro de um <textarea> nada é clicável.
 * Some quando o texto não tem link.
 */
export function TextLinks({ text, className }: { text: string; className?: string }) {
  const links = findLinks(text);
  if (links.length === 0) return null;
  return (
    <div className={cn("space-y-1 text-[0.8125rem]", className)}>
      <p className="text-muted-foreground">{links.length === 1 ? "Link no texto" : "Links no texto"}</p>
      <ul className="space-y-0.5">
        {links.map((l) => (
          <li key={l.href} className="min-w-0">
            <ExternalLink href={l.href} title={l.href} className="block truncate">
              {l.text}
            </ExternalLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
