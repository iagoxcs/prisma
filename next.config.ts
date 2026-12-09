import type { NextConfig } from "next";

// Publicação na KingHost (Apache) como site 100% estático (sem servidor Node).
// Toda a lógica de dados/segurança vive no Supabase (RLS + Edge Functions).
// Consequência: rotas dinâmicas usam query string (ex.: /projeto/?id=...), não [id].
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Sem lembretes de upgrade no dev/build: eles param o build de agentes e
  // gravam no AGENTS.md um bloco que manda segui-los. Falhas conhecidas:
  // `npm audit --omit=dev`; upgrade só por PR pedida.
  experimental: { agentUpgrade: false },
};

export default nextConfig;
