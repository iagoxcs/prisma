import { PrimaryAction } from "@/components/landing/landing-header";
import { ANCHOR_OFFSET, BACK_SHEET, SHEET } from "@/components/landing/styles";
import { buttonVariants } from "@/components/ui/button";
import { accessCard, hero } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

/** Linhas de conteúdo fictício da lâmina de trás (decorativas). */
function SheetLines() {
  return (
    <div aria-hidden="true" className="space-y-2.5 p-6">
      <div className="h-2.5 w-24 rounded-sm bg-brand-mid/70" />
      <div className="h-2 w-40 rounded-sm bg-brand-mist/50" />
      <div className="h-2 w-32 rounded-sm bg-brand-mist/50" />
    </div>
  );
}

// Abertura (#inicio) e cartão de acesso (#acesso). Sem formulário: o login acontece em /login/.
export function LandingHero() {
  return (
    <section
      id={hero.anchor}
      aria-labelledby="h-inicio"
      className={cn(
        "grid gap-10 pt-6 min-[940px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] min-[940px]:items-center min-[940px]:gap-14 min-[940px]:pt-14",
        ANCHOR_OFFSET,
      )}
    >
      <div className="space-y-6">
        <p className="flex items-center gap-3 text-sm font-semibold text-brand-mid">
          <span aria-hidden="true" className="h-px w-8 bg-brand-mist" />
          {hero.label}
        </p>
        <h1 id="h-inicio" className="min-[940px]:text-[2.75rem] min-[940px]:leading-[1.1]">
          {hero.title}
        </h1>
        <p className="max-w-prose text-base leading-relaxed text-muted-foreground">{hero.text}</p>
        <div className="flex flex-wrap gap-3">
          <PrimaryAction />
          <a href={hero.secondaryAction.href} className={buttonVariants({ variant: "outline" })}>
            {hero.secondaryAction.label}
          </a>
        </div>
      </div>

      {/* Duas lâminas sobrepostas: a de trás é decorativa; a da frente é o cartão de acesso. */}
      <div className="relative pt-6 pr-6">
        <div aria-hidden="true" className={cn(BACK_SHEET, "absolute top-0 right-0 bottom-6 left-6")}>
          <div className="flex justify-end">
            <SheetLines />
          </div>
        </div>
        <div id={accessCard.anchor} className={cn(SHEET, "relative space-y-4 p-6", ANCHOR_OFFSET)}>
          <div className="space-y-1.5">
            <h2>{accessCard.title}</h2>
            <p className="text-sm text-muted-foreground">{accessCard.text}</p>
          </div>
          <div className="flex flex-col gap-2.5">
            <PrimaryAction className="w-full" />
            <a href={accessCard.firstAccess.href} className={cn(buttonVariants({ variant: "outline" }), "w-full")}>
              {accessCard.firstAccess.label}
            </a>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">{accessCard.note}</p>
        </div>
      </div>
    </section>
  );
}
