// Testes de _shared/m365.ts (P54b). Rodar a partir da raiz do repositório:
//   deno test supabase/functions/_shared/m365.test.ts
// Sem rede: o fetch da Microsoft e o banco são simulados.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import {
  accessTokenFor,
  authorizeUrl,
  b64url,
  exchangeCode,
  fromB64url,
  graph,
  GRAPH_TZ,
  idTokenClaims,
  M365Error,
  m365Config,
  makeState,
  needsRefresh,
  pkceChallenge,
  readState,
  refreshTokens,
  saveConnection,
  seal,
  STATE_TTL_MS,
  toB64,
  unseal,
} from "./m365.ts";

function eq(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) throw new Error(`${label}: esperava ${expected}, veio ${actual}`);
}

async function rejects(fn: () => Promise<unknown>, code: string, label: string) {
  try {
    await fn();
  } catch (e) {
    if (e instanceof M365Error) {
      eq(e.code, code, label);
      return;
    }
    if (code === "*") return;
    throw new Error(`${label}: erro inesperado ${e}`);
  }
  throw new Error(`${label}: não falhou`);
}

const KEY = new Uint8Array(32).map((_, i) => i + 1);
const OTHER_KEY = new Uint8Array(32).map((_, i) => 200 - i);
const TENANT = "11111111-2222-3333-4444-555555555555";
const CFG = {
  tenantId: TENANT,
  clientId: "99999999-8888-7777-6666-555555555555",
  clientSecret: "segredo",
  redirectUri: "https://prisma.ambienteconsulta.com.br/conta/microsoft/",
  tokenKey: KEY,
};

function env(vars: Record<string, string>) {
  return { get: (n: string) => vars[n] };
}

Deno.test("m365Config exige tudo e chave de 32 bytes", () => {
  const ok = {
    M365_TENANT_ID: TENANT,
    M365_CLIENT_ID: CFG.clientId,
    M365_CLIENT_SECRET: "s",
    M365_REDIRECT_URI: CFG.redirectUri,
    M365_TOKEN_KEY: toB64(KEY),
  };
  eq(m365Config(env(ok)).tokenKey.length, 32, "config completa");
  for (const [name, value] of [
    ["M365_TENANT_ID", "ambienteconsulta.com.br"],
    ["M365_CLIENT_ID", ""],
    ["M365_CLIENT_SECRET", ""],
    ["M365_REDIRECT_URI", "prisma/conta"],
    ["M365_TOKEN_KEY", toB64(new Uint8Array(16))],
    ["M365_TOKEN_KEY", "não é base64!"],
  ]) {
    try {
      m365Config(env({ ...ok, [name]: value }));
      throw new Error(`${name} inválido passou`);
    } catch (e) {
      if (!(e instanceof M365Error)) throw e;
      eq(e.code, "m365_not_configured", name);
    }
  }
});

Deno.test("base64url ida e volta", () => {
  const bytes = new Uint8Array([0, 250, 251, 252, 253, 254, 255, 62, 63]);
  const s = b64url(bytes);
  eq(/[+/=]/.test(s), false, "sem + / =");
  eq(Array.from(fromB64url(s)).join(","), Array.from(bytes).join(","), "ida e volta");
});

Deno.test("PKCE S256 confere com valor calculado fora (hashlib)", async () => {
  eq(await pkceChallenge("prisma-teste-pkce-0123456789abcdefghijklmno"), "bbyYhaAT0c_tmaAUZ_EuPCdG5o9-Ud6lB_oILqz5l6g", "challenge");
});

Deno.test("seal/unseal: ida e volta; dado associado, uso e chave errados falham", async () => {
  const sealed = await seal(KEY, "token", "refresh-secreto", "refresh:u1");
  eq(sealed.startsWith("v1."), true, "prefixo");
  eq(sealed.includes("refresh-secreto"), false, "não guarda em claro");
  eq(await unseal(KEY, "token", sealed, "refresh:u1"), "refresh-secreto", "abre");
  await rejects(() => unseal(KEY, "token", sealed, "refresh:u2"), "*", "outra pessoa");
  await rejects(() => unseal(KEY, "state", sealed, "refresh:u1"), "*", "outro uso");
  await rejects(() => unseal(OTHER_KEY, "token", sealed, "refresh:u1"), "*", "outra chave");
  const tampered = sealed.slice(0, -2) + (sealed.endsWith("A") ? "BB" : "AA");
  await rejects(() => unseal(KEY, "token", tampered, "refresh:u1"), "*", "adulterado");
  eq(sealed === await seal(KEY, "token", "refresh-secreto", "refresh:u1"), false, "IV novo a cada vez");
});

Deno.test("state: devolve usuário e verifier; expira; adulterado é recusado", async () => {
  const now = Date.UTC(2026, 11, 14, 12);
  const state = await makeState(KEY, "u1", "verifier-1", now);
  const read = await readState(KEY, state, now + 60_000);
  eq(read.userId, "u1", "usuário");
  eq(read.verifier, "verifier-1", "verifier");
  await rejects(() => readState(KEY, state, now + STATE_TTL_MS + 1), "state_expired", "expirado");
  await rejects(() => readState(OTHER_KEY, state, now), "state_invalid", "outra chave");
  await rejects(() => readState(KEY, state.slice(0, -3) + "xyz", now), "state_invalid", "adulterado");
  await rejects(() => readState(KEY, "x".repeat(2001), now), "state_invalid", "longo demais");
  const tokenSealed = (await seal(KEY, "token", JSON.stringify({ u: "u1", v: "v", e: now + 1e6 }), "state")).slice(3);
  await rejects(() => readState(KEY, tokenSealed, now), "state_invalid", "cifrado de token não vale como state");
});

Deno.test("authorizeUrl: locatário, PKCE, escopos e redirecionamento", () => {
  const u = new URL(authorizeUrl(CFG, "st", "ch", "iago@ambiente.local"));
  eq(u.origin + u.pathname, `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`, "endpoint");
  eq(u.searchParams.get("code_challenge_method"), "S256", "S256");
  eq(u.searchParams.get("code_challenge"), "ch", "challenge");
  eq(u.searchParams.get("state"), "st", "state");
  eq(u.searchParams.get("redirect_uri"), CFG.redirectUri, "redirect");
  eq(u.searchParams.get("login_hint"), "iago@ambiente.local", "login_hint");
  const scope = u.searchParams.get("scope") ?? "";
  for (const s of ["offline_access", "Calendars.ReadWrite", "Mail.Read", "OnlineMeetingTranscript.Read.All"]) {
    eq(scope.split(" ").includes(s), true, `escopo ${s}`);
  }
  eq(scope.includes("Mail.Send"), false, "sem envio de e-mail");
});

Deno.test("idTokenClaims lê tid e nome com acento; lixo vira {}", () => {
  const payload = "eyJ0aWQiOiAiMTExMTExMTEtMjIyMi0zMzMzLTQ0NDQtNTU1NTU1NTU1NTU1IiwgIm9pZCI6ICJhYmMiLCAibmFtZSI6ICJJYWdvIMOHw6NvIn0";
  const claims = idTokenClaims(`cabecalho.${payload}.assinatura`);
  eq(claims.tid, TENANT, "tid");
  eq(claims.name, "Iago Ção", "nome");
  eq(Object.keys(idTokenClaims("sem-pontos")).length, 0, "sem partes");
  eq(Object.keys(idTokenClaims(undefined)).length, 0, "ausente");
});

function tokenFetch(status: number, body: unknown, seen: URLSearchParams[] = []): typeof fetch {
  return ((_url: string | URL | Request, init?: RequestInit) => {
    seen.push(new URLSearchParams(String(init?.body ?? "")));
    return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  }) as typeof fetch;
}

Deno.test("exchangeCode manda code, verifier e segredo; lê validade", async () => {
  const seen: URLSearchParams[] = [];
  const now = Date.UTC(2026, 11, 14, 12);
  const t = await exchangeCode(CFG, "codigo", "verif", tokenFetch(200, {
    access_token: "at", refresh_token: "rt", expires_in: 3599, scope: "Mail.Read",
  }, seen), now);
  eq(seen[0].get("grant_type"), "authorization_code", "grant");
  eq(seen[0].get("code_verifier"), "verif", "verifier");
  eq(seen[0].get("client_secret"), "segredo", "segredo");
  eq(seen[0].get("redirect_uri"), CFG.redirectUri, "redirect");
  eq(t.accessToken, "at", "access");
  eq(t.refreshToken, "rt", "refresh");
  eq(t.expiresAt.getTime(), now + 3599_000, "validade");
});

Deno.test("endpoint de token: invalid_grant pede reconectar; invalid_client avisa o admin", async () => {
  await rejects(() => refreshTokens(CFG, "rt", tokenFetch(400, { error: "invalid_grant" })), "m365_reauth", "invalid_grant");
  await rejects(() => refreshTokens(CFG, "rt", tokenFetch(400, { error: "interaction_required" })), "m365_reauth", "interaction");
  await rejects(() => refreshTokens(CFG, "rt", tokenFetch(401, { error: "invalid_client" })), "m365_client_invalid", "segredo");
  await rejects(() => refreshTokens(CFG, "rt", tokenFetch(500, {})), "m365_token_failed", "500");
  await rejects(() => refreshTokens(CFG, "rt", (() => Promise.reject(new TypeError("rede"))) as typeof fetch),
    "m365_unavailable", "rede");
});

function graphFetch(status: number, body: unknown, seen: Request[] = []): typeof fetch {
  return ((url: string | URL | Request, init?: RequestInit) => {
    seen.push(new Request(url, init));
    return Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
  }) as typeof fetch;
}

Deno.test("graph: cabeçalhos de token e fuso; erros viram códigos do Prisma", async () => {
  const seen: Request[] = [];
  const out = await graph<{ value: number[] }>("tok", "/me/events", {}, graphFetch(200, { value: [1, 2] }, seen));
  eq(out.value.length, 2, "json");
  eq(seen[0].url, "https://graph.microsoft.com/v1.0/me/events", "url");
  eq(seen[0].headers.get("Authorization"), "Bearer tok", "token");
  eq(seen[0].headers.get("Prefer"), `outlook.timezone="${GRAPH_TZ}"`, "fuso");
  eq(await graph("tok", "/x", { as: "text" }, graphFetch(200, "WEBVTT")), "WEBVTT", "texto");
  const cases: [number, unknown, string][] = [
    [401, { error: { code: "InvalidAuthenticationToken" } }, "m365_reauth"],
    [403, { error: { code: "Forbidden", message: "GraphAccessToTranscriptsDisabled" } }, "m365_transcripts_disabled"],
    [403, { error: { code: "SpeakerAttributionNotAllowed" } }, "m365_speaker_attribution"],
    [403, { error: { code: "ErrorAccessDenied" } }, "m365_forbidden"],
    [404, { error: { code: "ErrorItemNotFound" } }, "m365_not_found"],
    [429, {}, "rate_limited"],
    [400, { error: { code: "ErrorInvalidRequest" } }, "m365_bad_request"],
    [503, "sem json", "m365_graph_error"],
  ];
  for (const [status, body, code] of cases) {
    await rejects(() => graph("tok", "/x", {}, graphFetch(status, body)), code, `HTTP ${status}`);
  }
});

Deno.test("needsRefresh com margem de 2 minutos", () => {
  const now = Date.UTC(2026, 11, 14, 12);
  eq(needsRefresh(null, now), true, "sem validade");
  eq(needsRefresh(new Date(now + 60_000).toISOString(), now), true, "1 min");
  eq(needsRefresh(new Date(now + 10 * 60_000).toISOString(), now), false, "10 min");
  eq(needsRefresh("lixo", now), true, "data inválida");
});

// Banco falso: uma tabela m365_connections em memória, com o pedaço do supabase-js que o módulo usa.
function fakeDb(rows: Record<string, Record<string, unknown>>, failUpsert?: { code: string }) {
  const db = {
    from() {
      return {
        select() {
          return {
            eq(_col: string, value: string) {
              return { maybeSingle: () => Promise.resolve({ data: rows[value] ?? null, error: null }) };
            },
          };
        },
        update(values: Record<string, unknown>) {
          return {
            eq(_col: string, value: string) {
              if (rows[value]) Object.assign(rows[value], values);
              return Promise.resolve({ error: null });
            },
          };
        },
        upsert(values: Record<string, unknown>) {
          if (failUpsert) return Promise.resolve({ error: failUpsert });
          rows[values.user_id as string] = { ...values };
          return Promise.resolve({ error: null });
        },
      };
    },
  };
  return db as unknown as SupabaseClient;
}

const INFO = { msUserId: "ms-1", tenantId: TENANT, email: "iago@ambiente.local", displayName: "Iago" };

Deno.test("saveConnection grava os tokens cifrados e exige refresh token", async () => {
  const rows: Record<string, Record<string, unknown>> = {};
  const exp = new Date(Date.UTC(2026, 11, 14, 13));
  await saveConnection(fakeDb(rows), CFG, "u1", INFO, { accessToken: "at", refreshToken: "rt", expiresAt: exp, scope: "Mail.Read", idClaims: {} });
  const row = rows.u1;
  eq(row.email, "iago@ambiente.local", "email");
  eq(String(row.refresh_token_enc).includes("rt"), false, "refresh cifrado");
  eq(await unseal(KEY, "token", String(row.refresh_token_enc), "refresh:u1"), "rt", "refresh abre");
  eq(await unseal(KEY, "token", String(row.access_token_enc), "access:u1"), "at", "access abre");
  await rejects(() => saveConnection(fakeDb({}), CFG, "u1", INFO, { accessToken: "at", refreshToken: null, expiresAt: exp, scope: "", idClaims: {} }),
    "m365_no_refresh", "sem refresh");
  await rejects(() => saveConnection(fakeDb({}, { code: "23505" }), CFG, "u2", INFO, { accessToken: "at", refreshToken: "rt", expiresAt: exp, scope: "", idClaims: {} }),
    "m365_already_linked", "conta já ligada a outro perfil");
});

Deno.test("accessTokenFor: usa o guardado, renova quando vence, pede reconectar", async () => {
  const now = Date.UTC(2026, 11, 14, 12);
  const rows: Record<string, Record<string, unknown>> = {};
  const db = fakeDb(rows);
  await saveConnection(db, CFG, "u1", INFO, {
    accessToken: "at-1", refreshToken: "rt-1", expiresAt: new Date(now + 30 * 60_000), scope: "Mail.Read", idClaims: {},
  });

  const noCall = (() => Promise.reject(new Error("não devia renovar"))) as typeof fetch;
  eq((await accessTokenFor(db, CFG, "u1", noCall, now)).token, "at-1", "guardado ainda vale");
  eq(rows.u1.last_used_at, new Date(now).toISOString(), "último uso");

  const later = now + 29 * 60_000;
  const seen: URLSearchParams[] = [];
  const renewed = await accessTokenFor(db, CFG, "u1", tokenFetch(200, {
    access_token: "at-2", refresh_token: "rt-2", expires_in: 3600, scope: "Mail.Read Calendars.ReadWrite",
  }, seen), later);
  eq(renewed.token, "at-2", "renovado");
  eq(seen[0].get("refresh_token"), "rt-1", "usou o refresh guardado");
  eq(await unseal(KEY, "token", String(rows.u1.refresh_token_enc), "refresh:u1"), "rt-2", "refresh rotacionado gravado");
  eq(rows.u1.scopes, "Mail.Read Calendars.ReadWrite", "escopos atualizados");

  // Sem refresh novo na resposta, o anterior continua.
  await accessTokenFor(db, CFG, "u1", tokenFetch(200, { access_token: "at-3", expires_in: 3600 }), later + 3600_000);
  eq(await unseal(KEY, "token", String(rows.u1.refresh_token_enc), "refresh:u1"), "rt-2", "refresh mantido");

  await rejects(() => accessTokenFor(db, CFG, "u1", tokenFetch(400, { error: "invalid_grant" }), later + 9 * 3600_000),
    "m365_reauth", "refresh recusado");
  await rejects(() => accessTokenFor(db, CFG, "ninguem", noCall, now), "m365_not_linked", "sem conexão");
  await rejects(() => accessTokenFor(db, { ...CFG, tokenKey: OTHER_KEY }, "u1", noCall, later + 9 * 3600_000),
    "m365_reauth", "chave trocada");
});
