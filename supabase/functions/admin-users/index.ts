// Administração de usuários (login por e-mail/senha, sem cadastro aberto).
// Único lugar que usa service_role. Só quem tem a capacidade users.manage (perfil ativo) pode chamar.
import { createClient } from "jsr:@supabase/supabase-js@2";

// Chaves de API (migração, passo 3): só a chave nova "default", sem retorno às legadas.
// Se faltar, loga o motivo uma vez (nunca a chave) e falha, para o erro aparecer logo.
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

const ROLES = ["admin", "diretoria", "gestor", "consultor", "externo"];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const PWNED_MSG = "Esta senha aparece em vazamentos conhecidos. Escolha outra.";

// Have I Been Pwned por k-anonimato: só os 5 primeiros hex do SHA-1 saem daqui.
// Falha ou timeout → false (fail-open); senha e hash nunca vão para log.
async function isPwned(password: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const suffix = hash.slice(5);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) {
      console.warn(`HIBP indisponível (HTTP ${res.status}); seguindo sem a checagem`);
      return false;
    }
    for (const line of (await res.text()).split("\n")) {
      const [s, count] = line.trim().split(":");
      if (s === suffix) return Number(count) > 0;
    }
    return false;
  } catch (e) {
    console.warn(`HIBP falhou (${e instanceof Error ? e.name : "erro"}); seguindo sem a checagem`);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "método não permitido" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const authHeader = req.headers.get("Authorization") ?? "";

  // Identidade do chamador: client com o JWT dele; role_can() respeita perfil ativo e a matriz de permissões.
  const caller = createClient(url, apiKey("publishable"), {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: canManage, error: authErr } = await caller.rpc("role_can", { perm: "users.manage" });
  if (authErr || canManage !== true) return json({ error: "sem permissão para gerir usuários" }, 403);

  const admin = createClient(url, apiKey("secret"));

  let body: Record<string, string>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "JSON inválido" }, 400);
  }

  // Lista e-mail e último acesso (dados que o client não enxerga: ficam em auth.users).
  if (body.action === "list") {
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) return json({ error: error.message }, 500);
    return json({
      users: data.users.map((u) => ({ id: u.id, email: u.email, last_sign_in_at: u.last_sign_in_at })),
    });
  }

  // Exclusão definitiva: apaga o login (auth.users), em cascata o perfil, e a foto de perfil. Tarefas, comentários e
  // anexos do usuário ficam sem autor/responsável (FKs "on delete set null"). Nunca o próprio chamador
  // nem o último admin ativo, para o sistema não ficar sem administrador.
  if (body.action === "delete") {
    const target = body.user_id ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(target)) return json({ error: "user_id obrigatório" }, 400);
    const { data: me } = await caller.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
    if (me.user?.id === target) return json({ error: "você não pode excluir a própria conta" }, 400);

    const { data: prof, error: profErr } = await admin.from("profiles").select("role, active").eq("id", target).maybeSingle();
    if (profErr) return json({ error: profErr.message }, 500);
    if (prof?.role === "admin" && prof.active) {
      const { count, error: cErr } = await admin
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("role", "admin")
        .eq("active", true)
        .neq("id", target);
      if (cErr) return json({ error: cErr.message }, 500);
      if (!count) return json({ error: "não é possível excluir o último administrador ativo" }, 400);
    }

    const { error } = await admin.auth.admin.deleteUser(target);
    if (error) return json({ error: error.message }, error.status === 404 ? 404 : 400);

    // P18: a foto de perfil sai junto (pasta avatars/{id}). Falha aqui não desfaz a exclusão: só fica registrada.
    const { data: photos, error: listErr } = await admin.storage.from("avatars").list(target, { limit: 100 });
    const paths = (photos ?? []).map((f) => `${target}/${f.name}`);
    const { error: rmErr } = paths.length ? await admin.storage.from("avatars").remove(paths) : { error: null };
    if (listErr || rmErr) console.error(`admin-users: foto de perfil não removida (${(listErr ?? rmErr)!.message})`);
    return json({ ok: true });
  }

  const password = body.password ?? "";
  if (password.length < 10) {
    return json({ error: "a senha deve ter ao menos 10 caracteres" }, 400);
  }

  if (body.action === "create") {
    const email = (body.email ?? "").trim().toLowerCase();
    const role = body.role ?? "consultor";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "e-mail inválido" }, 400);
    if (!ROLES.includes(role)) return json({ error: "perfil inválido" }, 400);
    if (await isPwned(password)) return json({ error: PWNED_MSG }, 400);

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: body.name ?? email.split("@")[0] },
    });
    if (error || !data.user) return json({ error: error?.message ?? "falha ao criar usuário" }, 400);

    const { error: pErr } = await admin
      .from("profiles")
      .update({ role, active: true, name: body.name ?? email.split("@")[0], job_title: body.job_title ?? null })
      .eq("id", data.user.id);
    if (pErr) return json({ error: pErr.message }, 500);
    return json({ id: data.user.id });
  }

  if (body.action === "reset_password") {
    if (!body.user_id) return json({ error: "user_id obrigatório" }, 400);
    if (await isPwned(password)) return json({ error: PWNED_MSG }, 400);
    const { error } = await admin.auth.admin.updateUserById(body.user_id, { password });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  }

  return json({ error: "ação desconhecida" }, 400);
});
