import { LandingHeader } from "@/components/landing/landing-header";
import { LandingHero } from "@/components/landing/landing-hero";
import {
  DiscordSection,
  FeaturesSection,
  LandingFooter,
  MethodSection,
  PracticesSection,
  PrismaVideosSection,
  SupportSection,
  ToolsBlock,
  WorkflowSection,
} from "@/components/landing/landing-sections";

// Página inicial pública (I7, docs/specs/pagina-inicial.md). Não redireciona quem tem sessão (P1):
// o botão principal muda para "Ir para o Meu painel". Superfícies com blur: só o topo e a lâmina.
export default function HomePage() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-3 min-[940px]:gap-5 md:p-5">
      <LandingHeader />
      <main className="glass-lamina space-y-14 p-4 min-[600px]:p-7">
        <LandingHero />
        <MethodSection />
        <FeaturesSection />
        <PrismaVideosSection />
        <DiscordSection />
        <ToolsBlock />
        <WorkflowSection />
        <PracticesSection />
        <SupportSection />
        <LandingFooter />
      </main>
    </div>
  );
}
