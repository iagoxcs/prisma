import type { ReactNode } from "react";
import {
  ArrowRight,
  Briefcase,
  ChartColumn,
  Kanban,
  LayoutDashboard,
  LogIn,
  Mail,
  MessageCircle,
  PanelsTopLeft,
  Plus,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { PrismaWordmark } from "@/components/brand/prisma-mark";
import { PrimaryAction } from "@/components/landing/landing-header";
import { LotusLines } from "@/components/landing/lotus-lines";
import {
  ANCHOR_OFFSET,
  CARD_GRADIENT,
  CARD_LIGHT,
  CONTAINER,
  EYEBROW,
  PILL_GHOST,
  PILL_LIGHT,
  SERIF_NUM,
} from "@/components/landing/styles";
import { VideoCard, VideoPlayer } from "@/components/landing/video-card";
import {
  contact,
  discordGuide,
  discordRules,
  discordVideos,
  faq,
  firstSteps,
  footer,
  method,
  navItems,
  practices,
  prismaVideos,
  sections,
  watchLabel,
  type FaqItem,
  type LandingIcon,
  type SectionHead,
} from "@/lib/landing/content";
import { cn } from "@/lib/utils";

const ICONS: Record<LandingIcon, LucideIcon> = {
  LogIn,
  LayoutDashboard,
  Briefcase,
  Kanban,
  PanelsTopLeft,
  ChartColumn,
  MessageCircle,
  Settings,
};

type Tone = "light" | "dark";

/** Fundo de cada faixa: branco, bege ou azul-marinho. */
const BAND = {
  paper: "bg-amb-paper",
  sand: "bg-amb-sand",
  navy: "bg-amb-navy text-amb-paper",
} as const;

const PAD = "py-20 min-[940px]:py-28";
/** Faixa logo depois de outra da mesma cor: sem o respiro de cima, que dobraria o espaço. */
const PAD_FLUSH = "pt-4 pb-20 min-[940px]:pt-6 min-[940px]:pb-28";

// Grades de 4 colunas caem para 2 abaixo de 940 px e para 1 abaixo de 600 px (seção 7 da especificação).
const GRID_4 = "grid gap-4 min-[600px]:grid-cols-2 min-[940px]:grid-cols-4";

/** Título leve com o trecho de destaque em negrito ou em serifa itálica, como no site da Ambiente. */
function EmphasisTitle({ head, tone }: { head: SectionHead; tone: Tone }) {
  const { text, style } = head.emphasis;
  const at = head.title.indexOf(text);
  const before = head.title.slice(0, at);
  const after = head.title.slice(at + text.length);
  const accent =
    style === "bold" ? (
      <strong className={cn("font-semibold", tone === "dark" && "text-amb-paper")}>{text}</strong>
    ) : (
      <em className={cn("font-amb-serif text-[1.15em] font-normal italic", tone === "dark" && "text-amb-aqua")}>{text}</em>
    );
  return (
    <>
      {before}
      {accent}
      {after}
    </>
  );
}

/** Cabeçalho numerado (01, 02…) em serifa itálica, rótulo espaçado e título leve. */
function SectionHeading({ head, index, titleId, tone }: { head: SectionHead; index: number; titleId: string; tone: Tone }) {
  const dark = tone === "dark";
  return (
    <div className="flex flex-col gap-6 min-[940px]:flex-row min-[940px]:items-end min-[940px]:justify-between min-[940px]:gap-16">
      <div className="max-w-2xl space-y-4">
        <p className={cn(EYEBROW, "flex items-center gap-3", dark ? "text-amb-aqua" : "text-amb-teal")}>
          <span className={cn(SERIF_NUM, "text-xl tracking-normal normal-case")}>{String(index).padStart(2, "0")}</span>
          <span aria-hidden="true" className={cn("h-px w-8", dark ? "bg-amb-aqua/50" : "bg-amb-teal/40")} />
          {head.label}
        </p>
        <h2
          id={titleId}
          className={cn(
            "text-[1.9rem] leading-[1.12] font-light tracking-[-0.01em] min-[940px]:text-[2.6rem]",
            dark ? "text-amb-paper" : "text-amb-ink",
          )}
        >
          <EmphasisTitle head={head} tone={tone} />
        </h2>
      </div>
      {head.lead && (
        <p
          className={cn(
            "max-w-md text-[0.9375rem] leading-relaxed min-[940px]:pb-1.5",
            dark ? "font-light text-amb-paper/75" : "text-amb-text",
          )}
        >
          {head.lead}
        </p>
      )}
    </div>
  );
}

/** Faixa de largura total com o conteúdo centralizado. */
function Band({
  head,
  id,
  index,
  band,
  children,
  decoration,
  flushTop = false,
}: {
  head: SectionHead;
  id: string;
  index: number;
  band: keyof typeof BAND;
  children: ReactNode;
  decoration?: ReactNode;
  flushTop?: boolean;
}) {
  const titleId = `h-${id}`;
  return (
    <section
      id={head.anchor ?? undefined}
      aria-labelledby={titleId}
      className={cn(BAND[band], "relative overflow-hidden", ANCHOR_OFFSET)}
    >
      {decoration}
      <div className={cn(CONTAINER, flushTop ? PAD_FLUSH : PAD, "relative space-y-12")}>
        <SectionHeading head={head} index={index} titleId={titleId} tone={band === "navy" ? "dark" : "light"} />
        {children}
      </div>
    </section>
  );
}

export function MethodSection() {
  return (
    <Band head={sections.method} id="metodo" index={1} band="paper">
      <ul className="grid gap-x-12 min-[600px]:grid-cols-2 min-[940px]:grid-cols-3">
        {method.map((m) => (
          <li key={m.letter} className="flex gap-5 border-t border-amb-line py-6">
            <span aria-hidden="true" className={cn(SERIF_NUM, "w-9 shrink-0 text-[2.75rem] text-amb-teal")}>
              {m.letter}
            </span>
            <span className="space-y-1.5 pt-1">
              <span className="block font-semibold text-amb-ink">{m.name}</span>
              <span className="block text-sm leading-relaxed">{m.description}</span>
            </span>
          </li>
        ))}
      </ul>
    </Band>
  );
}

export function FeaturesSection() {
  return (
    <Band head={sections.features} id="funcionalidades" index={2} band="paper" flushTop>
      {/* Cards unidos em uma faixa só, separados por uma linha fina (como "Nossas frentes de atuação"). */}
      <ul className="grid gap-px overflow-hidden rounded-3xl bg-amb-navy min-[600px]:grid-cols-2 min-[940px]:grid-cols-4">
        {prismaVideos.map((v, i) => {
          const Icon = ICONS[v.icon];
          return (
            <li key={v.id} className={cn(CARD_GRADIENT, "flex min-h-72 flex-col gap-3 p-6 text-amb-paper")}>
              <div className="flex items-start justify-between">
                <span className={cn(SERIF_NUM, "text-2xl text-amb-aqua")}>{String(i + 1).padStart(2, "0")}</span>
                <span className="flex size-10 items-center justify-center rounded-full border border-amb-paper/30">
                  <Icon strokeWidth={1.75} className="size-[1.125rem]" aria-hidden="true" />
                </span>
              </div>
              <h3 className="pt-6 text-[0.9375rem] font-semibold tracking-[0.08em] uppercase">{v.title}</h3>
              <p className="flex-1 text-sm leading-relaxed font-light text-amb-paper/80">{v.description}</p>
              <a
                href={`#${v.id}`}
                className={cn(PILL_GHOST, "min-h-10 self-start px-4 text-[0.8125rem]")}
                aria-label={`${watchLabel}: ${v.title}, ${v.duration}`}
              >
                {watchLabel} <span className="font-normal tabular-nums">{v.duration}</span>
                <ArrowRight strokeWidth={1.75} aria-hidden="true" className="size-3.5" />
              </a>
            </li>
          );
        })}
      </ul>
    </Band>
  );
}

export function PrismaVideosSection() {
  return (
    <Band
      head={sections.prismaVideos}
      id="videos"
      index={3}
      band="navy"
      decoration={
        <LotusLines className="pointer-events-none absolute -top-24 right-[-12rem] w-[44rem] text-amb-aqua/12" />
      }
    >
      <div className={GRID_4}>
        {prismaVideos.map((v, i) => (
          <VideoCard key={v.id} video={v} index={i + 1} tone="dark" />
        ))}
      </div>
    </Band>
  );
}

export function DiscordSection() {
  return (
    <Band head={sections.discord} id="discord" index={4} band="sand">
      <div
        id={discordGuide.id}
        className={cn(
          CARD_LIGHT,
          "grid gap-7 rounded-3xl p-4 shadow-xl shadow-amb-ink/5 min-[600px]:p-6 min-[940px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[940px]:items-center",
          ANCHOR_OFFSET,
        )}
      >
        <VideoPlayer video={discordGuide} className="rounded-2xl" />
        <div className="space-y-4 min-[940px]:pr-4">
          <p className={cn(EYEBROW, "flex items-center gap-3 text-amb-teal")}>
            {discordGuide.label}
            <span className="font-normal tracking-normal tabular-nums">{discordGuide.duration}</span>
          </p>
          <h3 className="text-2xl leading-tight font-light text-amb-ink">{discordGuide.title}</h3>
          <p className="text-sm leading-relaxed">{discordGuide.description}</p>
          <ul className="space-y-3 pt-1">
            {discordRules.map((r) => (
              <li key={r.title} className="border-l-2 border-amb-teal/50 pl-4 text-sm leading-relaxed">
                <span className="font-semibold text-amb-ink">{r.title}</span> {r.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className={GRID_4}>
        {/* A lista do Discord começa na Pílula 0. Em 4 colunas, as 7 pílulas fecham em 4 + 3. */}
        {discordVideos.map((v, i) => (
          <VideoCard key={v.id} video={v} index={i} tone="light" />
        ))}
      </div>
    </Band>
  );
}

export function PracticesSection() {
  return (
    <Band head={sections.practices} id="praticas" index={5} band="paper">
      <div className="grid border-t border-amb-line min-[940px]:grid-cols-3">
        {practices.map((p, i) => (
          <article
            key={p.title}
            className="space-y-4 border-b border-amb-line py-8 last:border-b-0 min-[940px]:border-b-0 min-[940px]:border-l min-[940px]:px-8 min-[940px]:first:border-l-0 min-[940px]:first:pl-0"
          >
            <span aria-hidden="true" className={cn(SERIF_NUM, "block text-5xl text-amb-teal")}>
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="text-lg font-semibold text-amb-ink">{p.title}</h3>
            <ul className="space-y-2.5 text-sm leading-relaxed">
              {p.items.map((item) => (
                <li key={item} className="flex gap-3">
                  <span aria-hidden="true" className="mt-2.5 h-px w-3 shrink-0 bg-amb-teal" />
                  {item}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Band>
  );
}

export function SupportSection() {
  return (
    <Band head={sections.support} id="suporte" index={6} band="sand">
      <div className="grid gap-5 min-[940px]:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] min-[940px]:items-start">
        <div className="grid gap-5">
          <article className={cn(CARD_LIGHT, "space-y-5 p-7")}>
            <h3 className="text-lg font-semibold text-amb-ink">{firstSteps.title}</h3>
            <ol className="space-y-4">
              {firstSteps.steps.map((s, i) => (
                <li key={s.title} className="flex gap-4 text-sm leading-relaxed">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-amb-teal/40 font-amb-serif text-base text-amb-teal italic">
                    {i + 1}
                  </span>
                  <span className="pt-1">
                    <span className="font-semibold text-amb-ink">{s.title}</span> {s.text}
                  </span>
                </li>
              ))}
            </ol>
          </article>

          <article className="relative space-y-4 overflow-hidden rounded-2xl bg-amb-navy p-7 text-amb-paper">
            <LotusLines className="pointer-events-none absolute right-[-7rem] bottom-[-3rem] w-80 text-amb-aqua/15" />
            <h3 className="relative text-lg font-semibold">{contact.title}</h3>
            <p className="relative text-sm leading-relaxed font-light text-amb-paper/80">{contact.text}</p>
            <p className="relative text-sm">
              <span className="block font-semibold">{contact.name}</span>
              <a href={`mailto:${contact.email}`} className="break-all text-amb-aqua underline-offset-4 hover:underline">
                {contact.email}
              </a>
            </p>
            <a href={contact.requestAccess.href} className={cn(PILL_LIGHT, "relative")}>
              {contact.requestAccess.label}
              <ArrowRight strokeWidth={1.75} aria-hidden="true" className="size-4" />
            </a>
          </article>
        </div>

        <article className={cn(CARD_LIGHT, "p-7")}>
          <h3 className="pb-2 text-lg font-semibold text-amb-ink">{faq.title}</h3>
          <div className="divide-y divide-amb-line">
            {faq.items.map((f: FaqItem) => (
              <details key={f.question} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-md py-3 text-[0.9375rem] font-medium text-amb-ink [&::-webkit-details-marker]:hidden">
                  {f.question}
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full border border-amb-ink/20 transition-transform duration-200 ease-out group-open:rotate-45 motion-reduce:transition-none"
                  >
                    <Plus strokeWidth={1.75} className="size-4" />
                  </span>
                </summary>
                <div className="space-y-2 pb-5 text-sm leading-relaxed">
                  <p>{f.answer}</p>
                  {f.items && (
                    <ul className="space-y-1.5">
                      {f.items.map((item) => (
                        <li key={item} className="flex gap-3">
                          <span aria-hidden="true" className="mt-2.5 h-px w-3 shrink-0 bg-amb-teal" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
            ))}
          </div>
        </article>
      </div>
    </Band>
  );
}

export function LandingFooter() {
  return (
    <footer className="marca-noturna relative overflow-hidden bg-amb-night text-amb-paper">
      <LotusLines className="pointer-events-none absolute right-[-10rem] bottom-[-6rem] w-[40rem] text-amb-aqua/10" />
      <div className={cn(CONTAINER, "relative py-16 min-[940px]:py-20")}>
        <div className="flex flex-col gap-8 border-b border-amb-paper/10 pb-12 min-[940px]:flex-row min-[940px]:items-center min-[940px]:justify-between">
          <p className="max-w-2xl text-[1.9rem] leading-[1.15] font-light min-[940px]:text-[2.4rem]">
            {footer.cta.title} <strong className="font-semibold text-amb-aqua">{footer.cta.emphasis}</strong>
          </p>
          <PrimaryAction className={cn(PILL_LIGHT, "self-start min-[940px]:self-auto")} arrow />
        </div>

        <div className="grid gap-10 py-12 min-[600px]:grid-cols-2 min-[940px]:grid-cols-[1.4fr_1fr_1fr]">
          <div className="space-y-5">
            <PrismaWordmark />
            <p className="max-w-sm text-sm leading-relaxed font-light text-amb-paper/70">{footer.about}</p>
          </div>
          <nav aria-label="Seções da página no rodapé" className="space-y-4">
            <p className={cn(EYEBROW, "text-amb-aqua")}>{footer.linksTitle}</p>
            <ul className="space-y-1">
              {navItems.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className="inline-flex min-h-9 items-center text-sm text-amb-paper/80 underline-offset-4 hover:text-amb-paper hover:underline"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="space-y-4">
            <p className={cn(EYEBROW, "text-amb-aqua")}>{footer.contactTitle}</p>
            <p className="text-sm text-amb-paper/80">{contact.name}</p>
            <a
              href={`mailto:${contact.email}`}
              className="flex items-center gap-2 text-sm break-all text-amb-paper/80 underline-offset-4 hover:text-amb-paper hover:underline"
            >
              <Mail strokeWidth={1.75} aria-hidden="true" className="size-4 shrink-0" />
              {contact.email}
            </a>
          </div>
        </div>

        <div className="flex flex-col gap-1 border-t border-amb-paper/10 pt-6 text-xs text-amb-paper/55 min-[600px]:flex-row min-[600px]:justify-between">
          <span>{footer.identification}</span>
          <span>{footer.notice}</span>
        </div>
      </div>
    </footer>
  );
}
