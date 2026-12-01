import { PrimaryAction } from "@/components/landing/landing-header";
import { buttonVariants } from "@/components/ui/button";
import { accessCard, hero } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

// Abertura (#inicio) e cartão de acesso (#acesso). Sem formulário: o login acontece em /login/.
export function LandingHero() {
  return (
    <section
      id={hero.anchor}
      aria-labelledby="h-inicio"
      className="grid scroll-mt-4 gap-7 min-[940px]:scroll-mt-36 min-[940px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[940px]:items-center"
    >
      <div className="space-y-5">
        <p className="text-sm font-semibold text-brand-mid">{hero.label}</p>
        <h1 id="h-inicio">{hero.title}</h1>
        <p className="max-w-prose text-[0.9375rem] leading-relaxed text-muted-foreground">{hero.text}</p>
        <div className="flex flex-wrap gap-3">
          <PrimaryAction />
          <a href={hero.secondaryAction.href} className={buttonVariants({ variant: "outline" })}>
            {hero.secondaryAction.label}
          </a>
        </div>
      </div>

      <div id={accessCard.anchor} className="surface-card scroll-mt-4 space-y-4 p-6 min-[940px]:scroll-mt-36">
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
    </section>
  );
}
