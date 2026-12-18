import { instrumentSerif, outfit } from "@/components/landing/fonts";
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
import { PAGE } from "@/components/landing/styles";
import { cn } from "@/lib/utils";

// Página inicial pública (I7, docs/specs/pagina-inicial.md), na identidade do site da Ambiente
// (docs/IDENTIDADE-VISUAL.md §10.1). Não redireciona quem tem sessão (P1): o botão principal muda
// para "Ir para o Meu painel". Faixas de largura total; o topo fica por cima da abertura azul.
export default function HomePage() {
  return (
    <div className={cn(outfit.variable, instrumentSerif.variable, PAGE, "relative")}>
      <LandingHeader />
      <main>
        <LandingHero />
        <MethodSection />
        <FeaturesSection />
        <PrismaVideosSection />
        <DiscordSection />
        <PracticesSection />
        <SupportSection />
      </main>
      <LandingFooter />
    </div>
  );
}
