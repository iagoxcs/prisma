// Regras de senha compartilhadas pela redefinição (link do e-mail) e pela troca em Minha conta (P18).

export const MIN_PASSWORD = 10; // = minimum_password_length do Auth

// Validação local antes de chamar o Auth. Devolve a mensagem de erro ou null.
export function checkNewPassword(password: string, confirm: string, current?: string): string | null {
  if (current !== undefined && !current) return "Informe a senha atual.";
  if (password.length < MIN_PASSWORD) return `A senha deve ter ao menos ${MIN_PASSWORD} caracteres.`;
  if (password !== confirm) return "As senhas não conferem.";
  if (current !== undefined && password === current) return "Escolha uma senha diferente da atual.";
  return null;
}

// Erro do updateUser em mensagem para o usuário.
export function passwordErrorMessage(error: { code?: string; message?: string }): string {
  const code = error.code ?? "";
  if (code === "same_password") return "Escolha uma senha diferente da atual.";
  if (code === "weak_password") return "Senha fraca. Escolha uma senha mais longa ou mais variada.";
  if (code.includes("current_password") || code === "invalid_credentials" || /current password/i.test(error.message ?? ""))
    return "Senha atual incorreta.";
  if (code === "reauthentication_needed") return "Por segurança, saia e entre de novo antes de trocar a senha.";
  return "Não foi possível salvar a senha. Tente de novo.";
}

// k-anonimato do Have I Been Pwned: só os 5 primeiros caracteres do SHA-1 saem do navegador.
// Add-Padding acrescenta sufixos falsos com contagem 0. Falha ou timeout = não bloqueia (fail-open).
export async function isPwned(password: string): Promise<boolean> {
  try {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
    const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const suffix = hash.slice(5);
    return (await res.text()).split("\n").some((line) => {
      const [s, count] = line.trim().split(":");
      return s === suffix && Number(count) > 0;
    });
  } catch {
    return false;
  }
}
