// Links em texto livre (comentários, checklist, contexto, observações).
// Só vira link o que começa com http://, https:// ou www., e o destino é sempre http(s):
// javascript:, mailto:, file: e afins continuam texto.

export type TextPart = { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

// O 1º grupo (início ou um caractere que não seja de palavra) evita casar no meio de uma palavra
// ou de um e-mail (fulano@www.exemplo.com). Grupo em vez de lookbehind, que Safari antigo não tem.
const URL_RE = /(^|[^\w@./-])((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi;

const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const count = (s: string, c: string) => s.split(c).length - 1;

// Pontuação no fim pertence à frase, não ao link ("veja https://x.com." ou "(https://x.com)").
// Parêntese de fechamento só sai quando não tem par dentro do link (Wikipedia usa "_(algo)").
function trimTrailing(url: string): string {
  let end = url.length;
  while (end > 0) {
    const c = url[end - 1];
    if (/[.,;:!?…*]/.test(c)) {
      end--;
      continue;
    }
    const open = CLOSERS[c];
    if (open) {
      const s = url.slice(0, end);
      if (count(s, open) < count(s, c)) {
        end--;
        continue;
      }
    }
    break;
  }
  return url.slice(0, end);
}

function toHref(raw: string): string | null {
  const candidate = /^www\./i.test(raw) ? `https://${raw}` : raw;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null; // "http://foo" ou "www." sozinho
    return u.href;
  } catch {
    return null;
  }
}

/** Divide o texto em trechos de texto e de link, na ordem em que aparecem. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const raw = trimTrailing(m[2]);
    const href = toHref(raw);
    if (!href) continue;
    const start = (m.index ?? 0) + m[1].length;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: "link", text: raw, href });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** Os links do texto, sem repetir o mesmo destino. */
export function findLinks(text: string): { text: string; href: string }[] {
  const seen = new Set<string>();
  const links: { text: string; href: string }[] = [];
  for (const p of splitLinks(text)) {
    if (p.kind !== "link" || seen.has(p.href)) continue;
    seen.add(p.href);
    links.push({ text: p.text, href: p.href });
  }
  return links;
}
