"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

// Conjunto de ids guardado no navegador (grupos recolhidos no GED e em Projetos), em JSON.
// localStorage pode lançar (janela privada, dados bloqueados): nesse caso a escolha vale só até recarregar a página.
const eventName = (key: string) => `${key}-change`;
// Cópia em memória: mantém a escolha na sessão mesmo quando o localStorage falha.
const memory = new Map<string, string>();

function readRaw(key: string) {
  const m = memory.get(key);
  if (m !== undefined) return m;
  try {
    return localStorage.getItem(key) ?? "[]";
  } catch {
    return "[]";
  }
}

// No export estático, o HTML e a hidratação saem com o conjunto vazio; o estado salvo entra após a montagem.
export function useStoredSet(key: string): [Set<string>, (ids: Set<string>) => void] {
  const subscribe = useCallback(
    (onChange: () => void) => {
      window.addEventListener("storage", onChange);
      window.addEventListener(eventName(key), onChange);
      return () => {
        window.removeEventListener("storage", onChange);
        window.removeEventListener(eventName(key), onChange);
      };
    },
    [key],
  );
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => "[]");
  const ids = useMemo(() => {
    try {
      const v: unknown = JSON.parse(raw);
      return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    } catch {
      return new Set<string>();
    }
  }, [raw]);
  const set = useCallback(
    (next: Set<string>) => {
      const raw = JSON.stringify([...next]);
      memory.set(key, raw);
      try {
        localStorage.setItem(key, raw);
      } catch {
        /* navegação privada: o estado não persiste */
      }
      window.dispatchEvent(new Event(eventName(key)));
    },
    [key],
  );
  return [ids, set];
}
