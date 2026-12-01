import type { ReactNode } from "react";
import {
  Briefcase,
  ChartColumn,
  ChevronDown,
  Kanban,
  LayoutDashboard,
  LogIn,
  MessageCircle,
  PanelsTopLeft,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { ToolsSection } from "@/components/landing/tools-section";
import { VideoCard, VideoPlayer } from "@/components/landing/video-card";
import { buttonVariants } from "@/components/ui/button";
import {
  contact,
  discordGuide,
  discordRules,
  discordVideos,
  faq,
  firstSteps,
  footer,
  method,
  practices,
  prismaVideos,
  sections,
  watchLabel,
  workflow,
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

// Grades de 4 colunas caem para 2 abaixo de 940 px e para 1 abaixo de 600 px (seção 7).
const GRID_4 = "grid gap-4 min-[600px]:grid-cols-2 min-[940px]:grid-cols-4";
const GRID_3 = "grid gap-4 min-[940px]:grid-cols-3";

/** Seção com cabeçalho padrão; a âncora compensa o topo fixo a partir de 940 px. */
function Section({ head, id, children }: { head: SectionHead; id: string; children: ReactNode }) {
  const titleId = `h-${id}`;
  return (
    <section id={head.anchor ?? undefined} aria-labelledby={titleId} className="scroll-mt-4 space-y-6 min-[940px]:scroll-mt-36">
      <div className="max-w-3xl space-y-2">
        <p className="text-sm font-semibold text-brand-mid">{head.label}</p>
        <h2 id={titleId}>{head.title}</h2>
        {head.lead && <p className="text-[0.9375rem] text-muted-foreground">{head.lead}</p>}
      </div>
      {children}
    </section>
  );
}

export function MethodSection() {
  return (
    <Section head={sections.method} id="metodo">
      <ul className="grid grid-cols-2 gap-4 min-[600px]:grid-cols-3 min-[940px]:grid-cols-6">
        {method.map((m) => (
          <li key={m.letter} className="surface-card flex flex-col gap-1 p-4">
            <span aria-hidden="true" className="text-2xl font-bold text-brand-mid">
              {m.letter}
            </span>
            <span className="font-semibold">{m.name}</span>
            <span className="text-[0.8125rem] text-muted-foreground">{m.description}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function FeaturesSection() {
  return (
    <Section head={sections.features} id="funcionalidades">
      <ul className={GRID_4}>
        {prismaVideos.map((v) => {
          const Icon = ICONS[v.icon];
          return (
            <li key={v.id} className="surface-card flex flex-col gap-2 p-4">
              <span className="flex size-10 items-center justify-center rounded-md bg-brand-shallow text-brand-mid">
                <Icon strokeWidth={1.75} className="size-5" aria-hidden="true" />
              </span>
              <h3>{v.title}</h3>
              <p className="flex-1 text-sm text-muted-foreground">{v.description}</p>
              <a
                href={`#${v.id}`}
                className="-mx-2 flex min-h-11 items-center gap-2 self-start rounded-md px-2 text-sm font-semibold text-brand-mid transition-colors duration-150 ease-out hover:bg-accent motion-reduce:transition-none"
                aria-label={`${watchLabel}: ${v.title}, ${v.duration}`}
              >
                {watchLabel} <span className="num font-medium">{v.duration}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function PrismaVideosSection() {
  return (
    <Section head={sections.prismaVideos} id="videos">
      <div className={GRID_4}>
        {prismaVideos.map((v, i) => (
          <VideoCard key={v.id} video={v} index={i + 1} />
        ))}
      </div>
    </Section>
  );
}

export function DiscordSection() {
  return (
    <Section head={sections.discord} id="discord">
      <div
        id={discordGuide.id}
        className="glass-coluna grid scroll-mt-4 gap-5 p-4 min-[940px]:scroll-mt-36 min-[940px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] min-[940px]:p-5"
      >
        <VideoPlayer video={discordGuide} className="rounded-lg" />
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-brand-mid">
            {discordGuide.label}
            <span className="num font-medium text-muted-foreground">{discordGuide.duration}</span>
          </p>
          <h3>{discordGuide.title}</h3>
          <p className="text-sm text-muted-foreground">{discordGuide.description}</p>
          <ul className="space-y-2.5 pt-1">
            {discordRules.map((r) => (
              <li key={r.title} className="border-l-2 border-brand-mid pl-3 text-sm text-muted-foreground">
                <span className="font-semibold text-foreground">{r.title}</span> {r.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="grid gap-4 min-[600px]:grid-cols-2 min-[940px]:grid-cols-3">
        {discordVideos.map((v, i) => (
          <VideoCard key={v.id} video={v} index={i + 1} />
        ))}
      </div>
    </Section>
  );
}

export function ToolsBlock() {
  return (
    <Section head={sections.tools} id="ferramentas">
      <ToolsSection />
    </Section>
  );
}

export function WorkflowSection() {
  return (
    <Section head={sections.workflow} id="fluxo">
      <ol className={GRID_4}>
        {workflow.map((s) => (
          <li key={s.step} className="surface-card flex flex-col gap-2 p-4">
            <span className="num flex size-8 items-center justify-center rounded-md bg-brand-shallow text-sm font-medium text-brand-mid">
              {s.step}
            </span>
            <h3>{s.title}</h3>
            <p className="text-sm text-muted-foreground">{s.text}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export function PracticesSection() {
  return (
    <Section head={sections.practices} id="praticas">
      <div className={GRID_3}>
        {practices.map((p) => (
          <article key={p.title} className="surface-card space-y-3 p-5">
            <h3>{p.title}</h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground marker:text-brand-mid">
              {p.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </Section>
  );
}

export function SupportSection() {
  return (
    <Section head={sections.support} id="suporte">
      <div className={GRID_3}>
        <article className="surface-card space-y-3 p-5">
          <h3>{firstSteps.title}</h3>
          <ol className="space-y-2.5">
            {firstSteps.steps.map((s, i) => (
              <li key={s.title} className="flex gap-3 text-sm text-muted-foreground">
                <span className="num flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-shallow text-xs text-brand-mid">
                  {i + 1}
                </span>
                <span>
                  <span className="font-semibold text-foreground">{s.title}</span> {s.text}
                </span>
              </li>
            ))}
          </ol>
        </article>

        <article className="surface-card space-y-2 p-5">
          <h3>{faq.title}</h3>
          <div className="divide-y">
            {faq.items.map((f) => (
              <details key={f.question} className="group py-1">
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-md text-sm font-medium [&::-webkit-details-marker]:hidden">
                  {f.question}
                  <ChevronDown
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none"
                  />
                </summary>
                <p className="pb-2 text-sm text-muted-foreground">{f.answer}</p>
              </details>
            ))}
          </div>
        </article>

        <article className="surface-card flex flex-col gap-3 p-5">
          <h3>{contact.title}</h3>
          <p className="text-sm text-muted-foreground">{contact.text}</p>
          <p className="text-sm">
            <span className="block font-semibold">{contact.name}</span>
            <a href={`mailto:${contact.email}`} className="break-all text-brand-mid underline-offset-4 hover:underline">
              {contact.email}
            </a>
          </p>
          <a href={contact.requestAccess.href} className={cn(buttonVariants({ variant: "outline" }), "mt-auto self-start")}>
            {contact.requestAccess.label}
          </a>
        </article>
      </div>
    </Section>
  );
}

export function LandingFooter() {
  return (
    <footer className="surface-card flex flex-col gap-1 p-4 text-[0.8125rem] text-muted-foreground min-[600px]:flex-row min-[600px]:justify-between">
      <span>{footer.identification}</span>
      <span>{footer.notice}</span>
    </footer>
  );
}
