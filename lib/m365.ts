// Conta Microsoft 365 do assistente (P54): leitura do retorno do OAuth em /conta/microsoft/ e mensagens de erro
// da função m365-link, para Minha conta. A troca do code e os tokens ficam na Edge Function; aqui só texto.

export const M365_FUNCTION = "m365-link";
export const M365_RETURN_ROUTE = "/conta/microsoft/";
/** Parâmetro com que /conta/microsoft/ volta para Minha conta depois de conectar. */
export const M365_LINKED_PARAM = "microsoft";

export type M365Return =
  | { kind: "code"; code: string; state: string }
  | { kind: "error"; message: string }
  | { kind: "none" };

const MSG_GENERIC = "Não foi possível conectar a conta Microsoft. Tente de novo.";

/** Mensagem da Microsoft no retorno (?error=&error_description=), traduzida para o usuário. */
export function microsoftReturnError(error: string, description: string | null): string {
  const d = (description ?? "").toLowerCase();
  if (error === "access_denied" && !/aadsts(65001|90094|90099)/.test(d)) return "Conexão cancelada na Microsoft.";
  if (/aadsts(65001|90094|90099)|admin(istrator)? (approval|consent)|consent_required/.test(d) || error === "consent_required") {
    return "O administrador do Microsoft 365 ainda não aprovou o app do Prisma. Avise um administrador.";
  }
  if (/aadsts(50020|500200|50177)/.test(d)) {
    return "Só contas Microsoft 365 da Ambiente Consultoria podem ser conectadas.";
  }
  return MSG_GENERIC;
}

/** Lê o retorno da Microsoft na query de /conta/microsoft/. */
export function parseM365Return(params: URLSearchParams): M365Return {
  const error = params.get("error");
  if (error) return { kind: "error", message: microsoftReturnError(error, params.get("error_description")) };
  const code = params.get("code");
  const state = params.get("state");
  if (code && state) return { kind: "code", code, state };
  return { kind: "none" };
}

const CODE_MESSAGES: Record<string, string> = {
  m365_not_configured: "A integração com o Microsoft 365 ainda não foi configurada. Avise um administrador.",
  m365_client_invalid: "O app do Prisma no Microsoft Entra está com o segredo vencido ou errado. Avise um administrador.",
  m365_other_tenant: "Só contas Microsoft 365 da Ambiente Consultoria podem ser conectadas.",
  m365_guest: "Contas de convidado não podem ser conectadas. Use a sua conta @ambienteconsulta.com.br.",
  m365_already_linked: "Esta conta Microsoft já está conectada a outro usuário do Prisma.",
  m365_reauth: "A Microsoft recusou a conexão. Comece de novo.",
  state_expired: "A conexão demorou mais de 10 minutos. Comece de novo.",
  state_invalid: "O retorno da Microsoft não é válido. Comece de novo.",
  state_mismatch: "Esta conexão foi iniciada com outro usuário do Prisma. Comece de novo com o seu.",
  forbidden: "Seu perfil não usa o assistente do Prisma, então não há conta Microsoft para conectar.",
  unauthorized: "Sua sessão expirou. Entre de novo no Prisma.",
};

/** Mensagem para um erro da m365-link ({ code, error }): o texto conhecido do código, senão o da função. */
export function m365ErrorMessage(detail: { code?: unknown; error?: unknown } | null | undefined): string {
  const code = typeof detail?.code === "string" ? detail.code : "";
  if (CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  return typeof detail?.error === "string" && detail.error ? detail.error : MSG_GENERIC;
}
