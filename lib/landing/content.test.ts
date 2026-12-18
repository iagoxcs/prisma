import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as lucide from "lucide-react";
import { describe, expect, it } from "vitest";
import * as content from "@/lib/landing/content";
import {
  discordGuide,
  discordVideos,
  faq,
  posterSrc,
  navItems,
  prismaVideos,
  sections,
  videoSrc,
  type FaqItem,
} from "@/lib/landing/content";

const PUBLIC_DIR = join(process.cwd(), "public");
const VIDEOS_DIR = join(PUBLIC_DIR, "onboarding", "videos");
const MB = 1024 * 1024;

const allVideos = [...prismaVideos, discordGuide, ...discordVideos];

/** Todas as strings do módulo, percorrendo objetos e listas. */
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
  return out;
}

describe("vídeos", () => {
  it("tem 8 vídeos do Prisma, 1 guia e 7 pílulas do Discord (0 a 6)", () => {
    expect(prismaVideos).toHaveLength(8);
    expect(discordGuide.file).toBe("discord_video_completo");
    expect(discordVideos).toHaveLength(7);
  });

  it("ids e arquivos são únicos", () => {
    const ids = allVideos.map((v) => v.id);
    const files = allVideos.map((v) => v.file);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(files).size).toBe(files.length);
  });

  it("cada vídeo tem o .mp4 e o pôster .jpg em public/onboarding", () => {
    for (const v of allVideos) {
      expect(existsSync(join(PUBLIC_DIR, videoSrc(v.file))), videoSrc(v.file)).toBe(true);
      expect(existsSync(join(PUBLIC_DIR, posterSrc(v.file))), posterSrc(v.file)).toBe(true);
    }
  });

  it("deriva os caminhos públicos do nome do arquivo", () => {
    expect(videoSrc("x")).toBe("/onboarding/videos/x.mp4");
    expect(posterSrc("x")).toBe("/onboarding/posters/x.jpg");
  });

  it("duração no formato mm:ss", () => {
    for (const v of allVideos) expect(v.duration, v.id).toMatch(/^\d{2}:[0-5]\d$/);
  });

  it("ícones dos vídeos do Prisma existem no lucide-react", () => {
    for (const v of prismaVideos) expect(lucide[v.icon as keyof typeof lucide], v.icon).toBeDefined();
  });

  it("nenhum vídeo acima de 6 MB e a pasta abaixo de 45 MB", () => {
    let total = 0;
    for (const name of readdirSync(VIDEOS_DIR)) {
      const size = statSync(join(VIDEOS_DIR, name)).size;
      expect(size, name).toBeLessThanOrEqual(6 * MB);
      total += size;
    }
    expect(total).toBeLessThan(45 * MB);
  });
});

describe("navegação", () => {
  it("cada item do topo aponta para a âncora de uma seção", () => {
    const anchors = new Set<string | null>(Object.values(sections).map((h) => h.anchor));
    for (const item of navItems) expect(anchors.has(item.href.slice(1)), item.href).toBe(true);
  });

  it("sem as seções retiradas em 01/12/2026 (ferramentas e fluxo de trabalho)", () => {
    expect(navItems.map((i) => i.href)).not.toContain("#ferramentas");
    expect(navItems.map((i) => i.href)).not.toContain("#fluxo");
    expect(Object.keys(sections)).not.toContain("tools");
    expect(Object.keys(sections)).not.toContain("workflow");
  });
});

describe("títulos na identidade do site da Ambiente", () => {
  it("o destaque de cada seção aparece uma única vez no título (o componente divide o título nele)", () => {
    for (const [key, head] of Object.entries(sections)) {
      expect(head.emphasis.text.trim(), key).not.toBe("");
      expect(head.title.split(head.emphasis.text).length, key).toBe(2);
    }
  });

  it("o título da abertura, lido em sequência, mantém a frase do protótipo validado", () => {
    const { light, strong, accent } = content.hero.title;
    expect(`${light} ${strong} ${accent}`).toBe("Projetos, prazos e conhecimento da consultoria em um só lugar.");
  });
});

describe("conteúdo", () => {
  const text = collectStrings(content).join("\n").toLowerCase();

  it('sem credenciais nem itens removidos ("senha:", "password", "redmine", "organograma")', () => {
    for (const term of ["senha:", "password", "redmine", "organograma"]) expect(text).not.toContain(term);
  });
});

describe("dúvidas frequentes", () => {
  const items: readonly FaqItem[] = faq.items;

  it("perguntas únicas e listas sem item vazio ou repetido (são as chaves do React)", () => {
    const questions = items.map((f) => f.question);
    expect(new Set(questions).size).toBe(questions.length);
    for (const f of items) {
      if (!f.items) continue;
      expect(f.items.length, f.question).toBeGreaterThan(0);
      expect(new Set(f.items).size, f.question).toBe(f.items.length);
      for (const item of f.items) expect(item.trim(), f.question).not.toBe("");
    }
  });

  it("cobre o Microsoft 365 e os exemplos de pedido ao assistente (P55)", () => {
    const questions = items.map((f) => f.question).join("\n");
    expect(questions).toContain("Microsoft 365");
    expect(questions).toContain("Como conecto minha conta Microsoft?");
    expect(questions).toContain("O que posso pedir ao assistente sobre os projetos?");
  });

  it("sem emoji (identidade visual)", () => {
    for (const s of collectStrings(faq)) expect(s).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
