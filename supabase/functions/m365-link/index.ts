// m365-link (P54b): liga a conta Microsoft 365 da pessoa ao assistente do Prisma (Outlook e Teams no Discord).
// Chamada pelo site, em Minha conta, com o JWT do usuário (verify_jwt padrão). Exige assistant.use, a mesma
// capacidade do bot. Duas ações:
// - start: devolve a URL de autorização da Microsoft (PKCE S256). O state leva, cifrados, o id do usuário, o
//   code_verifier e a validade de 10 minutos; nada fica gravado até o retorno.
// - finish: recebe code e state do retorno em /conta/microsoft/. O state precisa ser do mesmo usuário do JWT (fecha
//   o CSRF de vínculo: alguém iniciar o fluxo e a vítima completá-lo). Troca o code, lê /me, recusa convidado
//   (Guest) e outro locatário e grava a conexão com os tokens cifrados (public.m365_connections).
// Desconectar não passa por aqui: o site apaga a própria linha (policy m365_connections_delete_own).
// Nunca loga code, state, token ou e-mail: só códigos de erro.
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  authorizeUrl,
  exchangeCode,
  graph,
  M365Error,
  m365Config,
  makeState,
  newPkce,
  readState,
  saveConnection,
} from "../_shared/m365.ts";

// Chaves de API (migração, passo 3): só a chave nova "default", sem retorno às legadas.
const keyLogged = new Set<string>();
function apiKey(kind: "secret" | "publishable"): string {
  const raw = Deno.env.get(kind === "secret" ? "SUPABASE_SECRET_KEYS" : "SUPABASE_PUBLISHABLE_KEYS");
  let key: unknown;
  let why = "variável ausente";
  try {
    const keys = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    key = keys?.default;
    if (keys) why = `sem "default"; nomes: ${Object.keys(keys).join(", ") || "nenhum"}`;
  } catch {
    key = undefined;
    why = "JSON inválido";
  }
  if (typeof key === "string" && key !== "") return key;
  if (!keyLogged.has(kind)) {
    keyLogged.add(kind);
    console.error(`chave de API ${kind}: ausente (${why})`);
  }
  throw new Error(`chave de API ${kind} ausente`);
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const fail = (status: number, code: string, error: string) => json({ ok: false, code, error }, status);

interface Me {
  id?: string;
  displayName?: string;
  mail?: string | null;
  userPrincipalName?: string;
  userType?: string | null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Método não permitido.");

  const url = Deno.env.get("SUPABASE_URL")!;
  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");

  // Identidade do chamador pelo JWT; role_can() respeita perfil ativo e a matriz de capacidades.
  const caller = createClient(url, apiKey("publishable"), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  });
  const [{ data: me }, { data: canUse, error: permErr }] = await Promise.all([
    caller.auth.getUser(jwt),
    caller.rpc("role_can", { perm: "assistant.use" }),
  ]);
  const userId = me?.user?.id;
  if (!userId) return fail(401, "unauthorized", "Sessão expirada. Entre de novo no Prisma.");
  if (permErr || canUse !== true) {
    return fail(403, "forbidden", "Seu perfil não usa o assistente do Prisma, então não há conta Microsoft para conectar.");
  }

  let body: { action?: unknown; code?: unknown; state?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(400, "invalid_json", "JSON inválido.");
  }

  try {
    const cfg = m365Config();

    if (body.action === "start") {
      const { verifier, challenge } = await newPkce();
      const state = await makeState(cfg.tokenKey, userId, verifier);
      return json({ ok: true, url: authorizeUrl(cfg, state, challenge, me.user?.email ?? undefined) });
    }

    if (body.action === "finish") {
      const code = typeof body.code === "string" ? body.code : "";
      const stateArg = typeof body.state === "string" ? body.state : "";
      if (!code || code.length > 4000 || !stateArg) {
        return fail(400, "invalid_request", "Retorno da Microsoft incompleto. Comece de novo em Minha conta.");
      }
      const state = await readState(cfg.tokenKey, stateArg);
      if (state.userId !== userId) {
        console.warn("m365-link: state de outro usuário recusado");
        return fail(403, "state_mismatch",
          "Esta conexão foi iniciada por outra pessoa. Comece de novo em Minha conta, com o seu usuário do Prisma.");
      }

      const tokens = await exchangeCode(cfg, code, state.verifier);
      const tid = String(tokens.idClaims.tid ?? "");
      if (tid.toLowerCase() !== cfg.tenantId.toLowerCase()) {
        return fail(403, "m365_other_tenant", "Só contas Microsoft 365 da Ambiente Consultoria podem ser conectadas.");
      }
      const profile = await graph<Me>(tokens.accessToken, "/me?$select=id,displayName,mail,userPrincipalName,userType");
      if (!profile.id) throw new M365Error(502, "m365_graph_error", "A Microsoft não devolveu os dados da conta. Tente de novo.");
      if ((profile.userType ?? "").toLowerCase() === "guest") {
        return fail(403, "m365_guest", "Contas de convidado não podem ser conectadas. Use a sua conta @ambienteconsulta.com.br.");
      }
      const email = profile.mail || profile.userPrincipalName || "";
      const service = createClient(url, apiKey("secret"), { auth: { persistSession: false, autoRefreshToken: false } });
      await saveConnection(service, cfg, userId, {
        msUserId: profile.id,
        tenantId: tid,
        email,
        displayName: profile.displayName ?? "",
      }, tokens);
      return json({ ok: true, email, display_name: profile.displayName ?? "" });
    }

    return fail(400, "invalid_action", "Ação inválida.");
  } catch (e) {
    if (e instanceof M365Error) return fail(e.status, e.code, e.message);
    console.error(`m365-link: falha (${e instanceof Error ? e.name : "erro"})`);
    return fail(500, "internal", "Erro interno.");
  }
});
