"use client";

import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  allToolsFilter,
  credentialsNotice,
  toolAccessLabel,
  toolCategories,
  tools,
  type ToolCategory,
} from "@/lib/landing/content";
import { cn } from "@/lib/utils";

const CATEGORY_LABEL = new Map(toolCategories.map((c) => [c.id, c.label]));
const FILTERS: readonly ToolCategory[] = [allToolsFilter, ...toolCategories];

const CHIP =
  "min-h-11 rounded-md border border-input bg-surface-card px-3.5 text-sm font-medium text-muted-foreground transition-colors duration-150 ease-out hover:bg-accent hover:text-foreground motion-reduce:transition-none aria-pressed:border-ring aria-pressed:bg-brand-shallow aria-pressed:font-semibold aria-pressed:text-foreground";

// Grade de ferramentas com filtro por categoria (estado só em memória).
export function ToolsSection() {
  const [filter, setFilter] = useState(allToolsFilter.id);
  const visible = filter === allToolsFilter.id ? tools : tools.filter((t) => t.category === filter);

  return (
    <div className="space-y-5">
      <div role="group" aria-label="Filtrar ferramentas por categoria" className="flex flex-wrap gap-2">
        {FILTERS.map((c) => (
          <button key={c.id} type="button" aria-pressed={filter === c.id} onClick={() => setFilter(c.id)} className={CHIP}>
            {c.label}
          </button>
        ))}
      </div>

      <ul className="grid gap-4 min-[600px]:grid-cols-2 min-[940px]:grid-cols-4">
        {visible.map((tool) => (
          <li key={tool.id} className="surface-card flex flex-col gap-2 p-4">
            <span className="text-[0.8125rem] font-semibold text-brand-mid">{CATEGORY_LABEL.get(tool.category)}</span>
            <h3>{tool.name}</h3>
            <p className="flex-1 text-sm text-muted-foreground">{tool.description}</p>
            {tool.href && (
              <a
                href={tool.href}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-11 self-start")}
              >
                {tool.linkLabel}
                <ExternalLink strokeWidth={1.75} aria-hidden="true" />
                <span className="sr-only">(abre em nova aba)</span>
              </a>
            )}
            <p className="text-[0.8125rem] text-muted-foreground">
              <span className="font-semibold text-foreground">{toolAccessLabel}</span> {tool.access}
            </p>
          </li>
        ))}
      </ul>

      <p className="glass-coluna p-4 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{credentialsNotice.title}</span> {credentialsNotice.text}
      </p>
    </div>
  );
}
