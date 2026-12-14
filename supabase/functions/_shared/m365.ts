// Microsoft 365 no assistente (P54): cifra dos tokens, OAuth com PKCE, renovação e chamadas ao Microsoft Graph.
// Usado pela m365-link (vínculo da conta em Minha conta) e pelo ai-gateway (agenda e e-mail no Discord).
// - Os tokens ficam em public.m365_connections cifrados com AES-256-GCM. A chave de cada uso (tokens, state) sai
//   da M365_TOKEN_KEY por HKDF, e o id do usuário entra como dado associado: um token cifrado copiado para a
//   linha de outra pessoa não abre.
// - O state do OAuth carrega, cifrados, o id de quem iniciou, o code_verifier do PKCE e a validade (10 min). A
//   m365-link só conclui o vínculo se o JWT de quem volta for do mesmo usuário (CSRF de vínculo).
// - Nada aqui loga token, code ou conteúdo: só códigos de erro.
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export const GRAPH = "https://graph.microsoft.com/v1.0";
// Delegadas, com consentimento de administrador no Entra ID (a de transcrição exige). Ver docs/DEPLOY.md, seção 8.
export const SCOPES = [
  "openid", "profile", "email", "offline_access",
  "User.Read", "User.ReadBasic.All",
  "Calendars.ReadWrite", "Mail.Read",
  "OnlineMeetings.Read", "OnlineMeetingTranscript.Read.All",
] as const;
// Fuso do Graph para America/Sao_Paulo (nome Windows, aceito no Prefer e em dateTimeTimeZone).
export const GRAPH_TZ = "E. South America Standard Time";
export const STATE_TTL_MS = 10 * 60_000;
// Renova o access token quando faltam menos de 2 minutos.
const ACCESS_MARGIN_MS = 2 * 60_000;
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class M365Error extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const MSG_NOT_LINKED =
  "Sua conta Microsoft 365 não está conectada ao Prisma. Conecte em Minha conta: https://prisma.ambienteconsulta.com.br/conta/";
export const MSG_REAUTH =
  "A conexão com a sua conta Microsoft expirou ou foi revogada. Conecte de novo em Minha conta: https://prisma.ambienteconsulta.com.br/conta/";

export interface M365Config {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  tokenKey: Uint8Array;
}

type Env = { get(name: string): string | undefined };

export function m365Config(env: Env = Deno.env): M365Config {
  const tenantId = env.get("M365_TENANT_ID")?.trim() ?? "";
  const clientId = env.get("M365_CLIENT_ID")?.trim() ?? "";
  const clientSecret = env.get("M365_CLIENT_SECRET") ?? "";
  const redirectUri = env.get("M365_REDIRECT_URI")?.trim() ?? "";
  let tokenKey: Uint8Array = new Uint8Array();
  try {
    tokenKey = fromB64(env.get("M365_TOKEN_KEY")?.trim() ?? "");
  } catch {
    tokenKey = new Uint8Array();
  }
  if (!GUID_RE.test(tenantId) || !GUID_RE.test(clientId) || !clientSecret || !/^https?:\/\//.test(redirectUri) ||
    tokenKey.length !== 32) {
    console.error("m365: configuração incompleta (M365_TENANT_ID, M365_CLIENT_ID, M365_CLIENT_SECRET, M365_REDIRECT_URI ou M365_TOKEN_KEY)");
    throw new M365Error(503, "m365_not_configured", "A integração com o Microsoft 365 ainda não foi configurada. Avise um administrador.");
  }
  return { tenantId, clientId, clientSecret, redirectUri, tokenKey };
}

// ---------------------------------------------------------------------------------------------------------------
// base64 e base64url
// ---------------------------------------------------------------------------------------------------------------
export function toB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function b64url(bytes: Uint8Array): string {
  return toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("base64url inválido");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return fromB64(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

// ---------------------------------------------------------------------------------------------------------------
// Cifra: AES-256-GCM com chave derivada por HKDF para cada uso; formato "v1.<base64url(iv || cifrado)>"
// ---------------------------------------------------------------------------------------------------------------
export type Purpose = "token" | "state";

async function subkey(master: Uint8Array, purpose: Purpose): Promise<CryptoKey> {
  // Casts para BufferSource: o TypeScript 6 do Deno separa Uint8Array<ArrayBuffer> de ArrayBufferLike.
  const base = await crypto.subtle.importKey("raw", master as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("prisma-m365"), info: new TextEncoder().encode(purpose) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function seal(master: Uint8Array, purpose: Purpose, plaintext: string, aad: string): Promise<string> {
  const key = await subkey(master, purpose);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
    key,
    new TextEncoder().encode(plaintext),
  ));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return `v1.${b64url(out)}`;
}

export async function unseal(master: Uint8Array, purpose: Purpose, sealed: string, aad: string): Promise<string> {
  if (!sealed.startsWith("v1.")) throw new Error("formato desconhecido");
  const raw = fromB64url(sealed.slice(3));
  if (raw.length < 12 + 16) throw new Error("cifrado curto");
  const key = await subkey(master, purpose);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.subarray(0, 12) as BufferSource, additionalData: new TextEncoder().encode(aad) },
    key,
    raw.subarray(12) as BufferSource,
  );
  return new TextDecoder().decode(pt);
}

// ---------------------------------------------------------------------------------------------------------------
// PKCE e state
// ---------------------------------------------------------------------------------------------------------------
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
}

export async function newPkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export async function makeState(master: Uint8Array, userId: string, verifier: string, now = Date.now()): Promise<string> {
  const payload = { u: userId, v: verifier, e: now + STATE_TTL_MS, n: b64url(crypto.getRandomValues(new Uint8Array(8))) };
  return (await seal(master, "state", JSON.stringify(payload), "state")).slice(3);
}

export async function readState(master: Uint8Array, state: string, now = Date.now()): Promise<{ userId: string; verifier: string }> {
  let payload: { u?: unknown; v?: unknown; e?: unknown };
  try {
    if (state.length > 2000) throw new Error("longo");
    payload = JSON.parse(await unseal(master, "state", `v1.${state}`, "state"));
  } catch {
    throw new M365Error(400, "state_invalid", "O retorno da Microsoft não é válido. Comece de novo em Minha conta.");
  }
  if (typeof payload.u !== "string" || typeof payload.v !== "string" || typeof payload.e !== "number") {
    throw new M365Error(400, "state_invalid", "O retorno da Microsoft não é válido. Comece de novo em Minha conta.");
  }
  if (payload.e < now) {
    throw new M365Error(400, "state_expired", "A conexão demorou mais de 10 minutos. Comece de novo em Minha conta.");
  }
  return { userId: payload.u, verifier: payload.v };
}

export function authorizeUrl(cfg: M365Config, state: string, challenge: string, loginHint?: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: "code",
    redirect_uri: cfg.redirectUri,
    response_mode: "query",
    scope: SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  if (loginHint) q.set("login_hint", loginHint);
  return `https://login.microsoftonline.com/${cfg.tenantId}/oauth2/v2.0/authorize?${q}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------------------------------------------
export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scope: string;
  idClaims: Record<string, unknown>;
}

type FetchFn = typeof fetch;

// Claims do id_token sem conferir a assinatura: ele chega direto do endpoint de token da Microsoft, por TLS.
export function idTokenClaims(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== "string") return {};
  const parts = idToken.split(".");
  if (parts.length < 2) return {};
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    return claims && typeof claims === "object" ? claims as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

async function tokenRequest(cfg: M365Config, params: Record<string, string>, fetchFn: FetchFn, now: number): Promise<TokenSet> {
  let res: Response;
  try {
    res = await fetchFn(`https://login.microsoftonline.com/${cfg.tenantId}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: SCOPES.join(" "), ...params }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new M365Error(502, "m365_unavailable", "A Microsoft não respondeu. Tente de novo em instantes.");
  }
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  if (!res.ok || typeof body.access_token !== "string") {
    const err = typeof body.error === "string" ? body.error : `http_${res.status}`;
    console.error(`m365: falha no endpoint de token (${err})`);
    if (err === "invalid_grant" || err === "interaction_required" || err === "consent_required") {
      throw new M365Error(401, "m365_reauth", MSG_REAUTH);
    }
    if (err === "invalid_client" || err === "unauthorized_client") {
      throw new M365Error(503, "m365_client_invalid",
        "O app do Prisma no Microsoft Entra está com o segredo vencido ou errado. Avise um administrador.");
    }
    throw new M365Error(502, "m365_token_failed", "Não foi possível falar com a Microsoft. Tente de novo.");
  }
  const expiresIn = Number(body.expires_in);
  return {
    accessToken: body.access_token,
    refreshToken: typeof body.refresh_token === "string" ? body.refresh_token : null,
    expiresAt: new Date(now + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000),
    scope: typeof body.scope === "string" ? body.scope : "",
    idClaims: idTokenClaims(body.id_token),
  };
}

export function exchangeCode(cfg: M365Config, code: string, verifier: string, fetchFn: FetchFn = fetch, now = Date.now()) {
  return tokenRequest(cfg, {
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: verifier,
  }, fetchFn, now);
}

export function refreshTokens(cfg: M365Config, refreshToken: string, fetchFn: FetchFn = fetch, now = Date.now()) {
  return tokenRequest(cfg, { grant_type: "refresh_token", refresh_token: refreshToken }, fetchFn, now);
}

// ---------------------------------------------------------------------------------------------------------------
// Graph
// ---------------------------------------------------------------------------------------------------------------
export interface GraphOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  /** "json" (padrão), "text" ou "bytes". */
  as?: "json" | "text" | "bytes";
  timeoutMs?: number;
}

function graphError(status: number, code: string, message: string): M365Error {
  const text = `${code} ${message}`;
  if (status === 401) return new M365Error(401, "m365_reauth", MSG_REAUTH);
  if (status === 403 && /GraphAccessToTranscriptsDisabled/i.test(text)) {
    return new M365Error(403, "m365_transcripts_disabled",
      "O acesso às transcrições do Teams pelo Microsoft Graph está desligado no locatário. Avise um administrador.");
  }
  if (status === 403 && /SpeakerAttributionNotAllowed/i.test(text)) {
    return new M365Error(403, "m365_speaker_attribution", "O locatário não permite a transcrição com o nome de quem falou.");
  }
  if (status === 403) {
    return new M365Error(403, "m365_forbidden", "A Microsoft recusou o acesso a este item (permissão ou política do locatário).");
  }
  if (status === 404) return new M365Error(404, "m365_not_found", "Não encontrei esse item na sua conta Microsoft. Liste de novo para obter o id.");
  if (status === 429) return new M365Error(429, "rate_limited", "A Microsoft pediu para esperar um pouco. Tente de novo em um minuto.");
  if (status === 400) return new M365Error(400, "m365_bad_request", "A Microsoft recusou o pedido como inválido. Confira datas, e-mails e ids.");
  return new M365Error(502, "m365_graph_error", "A Microsoft não conseguiu atender agora. Tente de novo.");
}

export async function graph<T = Record<string, unknown>>(
  token: string,
  path: string,
  opts: GraphOptions = {},
  fetchFn: FetchFn = fetch,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Prefer: `outlook.timezone="${GRAPH_TZ}"`,
    ...opts.headers,
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetchFn(path.startsWith("https://") ? path : `${GRAPH}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
    });
  } catch {
    throw new M365Error(502, "m365_unavailable", "A Microsoft não respondeu. Tente de novo em instantes.");
  }
  if (!res.ok) {
    let code = "";
    let message = "";
    try {
      const body = await res.json();
      code = String(body?.error?.code ?? "");
      message = String(body?.error?.message ?? "");
    } catch {
      // corpo sem JSON
    }
    console.error(`m365: Graph ${opts.method ?? "GET"} ${path.split("?")[0].replace(/\/[A-Za-z0-9=_-]{20,}/g, "/…")} → ${res.status} ${code}`);
    throw graphError(res.status, code, message);
  }
  if (res.status === 202 || res.status === 204) return {} as T;
  if (opts.as === "text") return await res.text() as T;
  if (opts.as === "bytes") return new Uint8Array(await res.arrayBuffer()) as T;
  return await res.json() as T;
}

// ---------------------------------------------------------------------------------------------------------------
// Conexão de cada pessoa (public.m365_connections, só pelo service_role)
// ---------------------------------------------------------------------------------------------------------------
export interface ConnectionInfo {
  msUserId: string;
  tenantId: string;
  email: string;
  displayName: string;
}

export async function saveConnection(
  db: SupabaseClient,
  cfg: M365Config,
  userId: string,
  info: ConnectionInfo,
  tokens: TokenSet,
): Promise<void> {
  if (!tokens.refreshToken) {
    throw new M365Error(502, "m365_no_refresh", "A Microsoft não devolveu o acesso contínuo (offline_access). Avise um administrador.");
  }
  const { error } = await db.from("m365_connections").upsert({
    user_id: userId,
    ms_user_id: info.msUserId,
    tenant_id: info.tenantId,
    email: info.email.slice(0, 320),
    display_name: info.displayName.slice(0, 200),
    scopes: tokens.scope.slice(0, 2000),
    refresh_token_enc: await seal(cfg.tokenKey, "token", tokens.refreshToken, `refresh:${userId}`),
    access_token_enc: await seal(cfg.tokenKey, "token", tokens.accessToken, `access:${userId}`),
    access_expires_at: tokens.expiresAt.toISOString(),
    linked_at: new Date().toISOString(),
    last_used_at: null,
  }, { onConflict: "user_id" });
  if (error) {
    if (error.code === "23505") {
      throw new M365Error(409, "m365_already_linked", "Esta conta Microsoft já está conectada a outro usuário do Prisma.");
    }
    console.error(`m365: falha ao gravar a conexão (${error.code ?? "sem código"})`);
    throw new M365Error(500, "internal", "Erro interno.");
  }
}

export function needsRefresh(expiresAt: string | null, now = Date.now()): boolean {
  if (!expiresAt) return true;
  const t = Date.parse(expiresAt);
  return !Number.isFinite(t) || t - now < ACCESS_MARGIN_MS;
}

// Access token válido da pessoa: o guardado, se ainda vale; senão renova e grava o par novo. Sem conexão:
// m365_not_linked. Refresh recusado pela Microsoft: m365_reauth (a linha fica; reconectar a substitui).
export async function accessTokenFor(
  db: SupabaseClient,
  cfg: M365Config,
  userId: string,
  fetchFn: FetchFn = fetch,
  now = Date.now(),
): Promise<{ token: string; email: string }> {
  const { data: row, error } = await db
    .from("m365_connections")
    .select("email, refresh_token_enc, access_token_enc, access_expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error(`m365: falha ao ler a conexão (${error.code ?? "sem código"})`);
    throw new M365Error(500, "internal", "Erro interno.");
  }
  if (!row) throw new M365Error(403, "m365_not_linked", MSG_NOT_LINKED);
  const stamp = new Date(now).toISOString();
  if (row.access_token_enc && !needsRefresh(row.access_expires_at, now)) {
    try {
      const token = await unseal(cfg.tokenKey, "token", row.access_token_enc, `access:${userId}`);
      await db.from("m365_connections").update({ last_used_at: stamp }).eq("user_id", userId);
      return { token, email: row.email };
    } catch {
      // chave trocada ou cifrado corrompido: tenta renovar pelo refresh token
    }
  }
  let refresh: string;
  try {
    refresh = await unseal(cfg.tokenKey, "token", row.refresh_token_enc, `refresh:${userId}`);
  } catch {
    console.error("m365: refresh token não abre (M365_TOKEN_KEY trocada?)");
    throw new M365Error(401, "m365_reauth", MSG_REAUTH);
  }
  const tokens = await refreshTokens(cfg, refresh, fetchFn, now);
  const update: Record<string, unknown> = {
    access_token_enc: await seal(cfg.tokenKey, "token", tokens.accessToken, `access:${userId}`),
    access_expires_at: tokens.expiresAt.toISOString(),
    last_used_at: stamp,
  };
  if (tokens.refreshToken) {
    update.refresh_token_enc = await seal(cfg.tokenKey, "token", tokens.refreshToken, `refresh:${userId}`);
  }
  if (tokens.scope) update.scopes = tokens.scope.slice(0, 2000);
  const { error: upErr } = await db.from("m365_connections").update(update).eq("user_id", userId);
  if (upErr) console.error(`m365: falha ao gravar o token renovado (${upErr.code ?? "sem código"})`);
  return { token: tokens.accessToken, email: row.email };
}
