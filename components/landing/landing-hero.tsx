import { ArrowRight, CirclePlay } from "lucide-react";
import { PrismaMark } from "@/components/brand/prisma-mark";
import { PrimaryAction } from "@/components/landing/landing-header";
import { LotusLines } from "@/components/landing/lotus-lines";
import {
  ANCHOR_OFFSET,
  CONTAINER,
  EYEBROW,
  HERO_GRADIENT,
  PILL_GHOST,
  PILL_GRADIENT,
  PILL_LIGHT,
  PILL_OUTLINE,
} from "@/components/landing/styles";
import { accessCard, firstAccessBand, hero } from "@/lib/landing/content";
import { cn } from "@/lib/utils";

/** Cartão de acesso dentro de um arco, como a foto da equipe no protótipo. Sem formulário: o login fica em /login/. */
function AccessCard() {
  return (
    <div className="relative mx-auto w-full max-w-md pt-32 min-[940px]:mx-0 min-[940px]:justify-self-end">
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 bottom-20 rounded-t-full border border-amb-paper/25 bg-linear-to-b from-amb-paper/16 to-amb-paper/4"
      />
      <div aria-hidden="true" className="absolute inset-x-0 top-14 flex justify-center">
        <PrismaMark size={84} title="" />
      </div>
      <div
        id={accessCard.anchor}
        className={cn(
          "relative mx-3 space-y-5 rounded-[1.75rem] bg-amb-paper p-7 text-amb-text shadow-2xl shadow-amb-night/35",
          ANCHOR_OFFSET,
        )}
      >
        <div className="space-y-2">
          <h2 className={cn(EYEBROW, "text-amb-teal")}>{accessCard.title}</h2>
          <p className="text-[1.0625rem] leading-snug text-amb-ink">{accessCard.text}</p>
        </div>
        <div className="flex flex-col gap-2.5">
          <PrimaryAction className={cn(PILL_GRADIENT, "w-full")} arrow />
          <a href={accessCard.firstAccess.href} className={cn(PILL_OUTLINE, "w-full")}>
            {accessCard.firstAccess.label}
          </a>
        </div>
        <p className="border-t border-amb-line pt-4 text-[0.8125rem] leading-relaxed">{accessCard.note}</p>
      </div>
    </div>
  );
}

// Abertura (#inicio) em degradê azul, com o topo fixo por cima (o espaço do topo está no pt-*).
export function LandingHero() {
  return (
    <>
      <section
        id={hero.anchor}
        aria-labelledby="h-inicio"
        className={cn(HERO_GRADIENT, "marca-noturna relative overflow-hidden text-amb-paper", ANCHOR_OFFSET)}
      >
        <LotusLines className="pointer-events-none absolute top-40 right-[-10rem] w-[52rem] text-amb-aqua/30 max-[940px]:top-auto max-[940px]:right-[-18rem] max-[940px]:bottom-[-4rem] max-[940px]:w-[40rem] max-[940px]:opacity-60" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-[-30rem] left-[-20rem] size-[56rem] rounded-full border border-amb-paper/8"
        />

        <div
          className={cn(
            CONTAINER,
            "relative grid gap-14 pt-36 pb-20 min-[600px]:pt-48 min-[940px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] min-[940px]:items-center min-[940px]:gap-16 min-[940px]:pt-48 min-[940px]:pb-28",
          )}
        >
          <div className="space-y-7">
            <p className={cn(EYEBROW, "flex items-center gap-3 text-amb-aqua")}>
              <span aria-hidden="true" className="h-px w-8 bg-amb-aqua/60" />
              {hero.label}
            </p>
            <h1
              id="h-inicio"
              className="text-[2.15rem] leading-[1.06] font-light tracking-[-0.01em] min-[600px]:text-5xl min-[940px]:text-[3.35rem]"
            >
              <span className="uppercase">{hero.title.light} </span>
              <strong className="font-semibold uppercase">{hero.title.strong} </strong>
              <span className="mt-2 block bg-linear-to-r from-amb-paper via-amb-aqua to-amb-aqua bg-clip-text pr-3 pb-1 font-amb-serif text-[1.2em] font-normal tracking-normal text-transparent italic">
                {hero.title.accent}
              </span>
            </h1>
            <p className="max-w-xl text-base leading-relaxed font-light text-amb-paper/85 min-[940px]:text-[1.0625rem]">
              {hero.text}
            </p>
            <div className="flex flex-wrap gap-3">
              <PrimaryAction className={PILL_LIGHT} arrow />
              <a href={hero.secondaryAction.href} className={PILL_GHOST}>
                <CirclePlay strokeWidth={1.75} aria-hidden="true" className="size-4" />
                {hero.secondaryAction.label}
              </a>
            </div>
          </div>

          <AccessCard />
        </div>
      </section>

      {/* Faixa clara com o atalho para a primeira pílula (como "peça o seu Check-up preliminar"). */}
      <div className="bg-amb-mist">
        <a
          href={firstAccessBand.href}
          className={cn(
            CONTAINER,
            "group flex min-h-20 items-center justify-between gap-6 py-4 text-[0.9375rem] text-amb-ink",
          )}
        >
          <span>
            {firstAccessBand.text}{" "}
            <strong className="font-semibold underline-offset-4 group-hover:underline">{firstAccessBand.strong}</strong>
          </span>
          <span
            aria-hidden="true"
            className="flex size-11 shrink-0 items-center justify-center rounded-full border border-amb-ink/30 transition-colors duration-150 ease-out group-hover:bg-amb-paper motion-reduce:transition-none"
          >
            <ArrowRight strokeWidth={1.75} className="size-4" />
          </span>
        </a>
      </div>
    </>
  );
}
