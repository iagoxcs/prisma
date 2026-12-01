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
} from "@/components/landing/landing-sections";
import { FIELD } from "@/components/landing/styles";

// Página inicial pública (I7, docs/specs/pagina-inicial.md), direção "Vidro sobre branco".
// Não redireciona quem tem sessão (P1): o botão principal muda para "Ir para o Meu painel".
// Só o topo tem blur; as lâminas da página são brancas e sem blur, sobre um campo quase branco.
export default function HomePage() {
  return (
    <div className={FIELD}>
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 p-3 min-[940px]:gap-5 md:p-5">
        <LandingHeader />
        <main className="space-y-20 px-1 pb-6 min-[600px]:px-4 min-[940px]:space-y-28 min-[940px]:px-6">
          <LandingHero />
          <MethodSection />
          <FeaturesSection />
          <PrismaVideosSection />
          <DiscordSection />
          <PracticesSection />
          <SupportSection />
          <LandingFooter />
        </main>
      </div>
    </div>
  );
}
