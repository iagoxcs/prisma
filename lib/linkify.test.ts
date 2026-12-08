import { describe, expect, it } from "vitest";
import { findLinks, splitLinks } from "./linkify";

const FORMS = "https://forms.cloud.microsoft/Pages/ShareFormPage.aspx?id=DQSIkWdsW0yxEjajBLZtrQAAAAAAAAAAAAN__0mLNaDLjCUaN37PTEJB8hgPRHIKSBXFHtvwyWMgTe4lUNFVaQlNGVTU2Qk5MWTE1Qz";

describe("splitLinks", () => {
  it("texto sem link fica num trecho só", () => {
    expect(splitLinks("Revisar a política com o cliente")).toEqual([{ kind: "text", text: "Revisar a política com o cliente" }]);
  });

  it("texto vazio não gera trecho", () => {
    expect(splitLinks("")).toEqual([]);
  });

  it("link colado sozinho, longo e com query string", () => {
    expect(splitLinks(FORMS)).toEqual([{ kind: "link", text: FORMS, href: FORMS }]);
  });

  it("link no meio da frase preserva o texto em volta", () => {
    expect(splitLinks("Formulário: https://exemplo.com/a?b=1 até sexta")).toEqual([
      { kind: "text", text: "Formulário: " },
      { kind: "link", text: "https://exemplo.com/a?b=1", href: "https://exemplo.com/a?b=1" },
      { kind: "text", text: " até sexta" },
    ]);
  });

  it("pontuação no fim fica fora do link", () => {
    const parts = splitLinks("Veja https://exemplo.com/doc. Depois, http://exemplo.com.br/x, ok?");
    expect(parts.filter((p) => p.kind === "link").map((p) => p.text)).toEqual(["https://exemplo.com/doc", "http://exemplo.com.br/x"]);
    expect(parts.map((p) => p.text).join("")).toBe("Veja https://exemplo.com/doc. Depois, http://exemplo.com.br/x, ok?");
  });

  it("parêntese em volta fica fora; parêntese do próprio link fica dentro", () => {
    expect(findLinks("(https://exemplo.com/a)").map((l) => l.text)).toEqual(["https://exemplo.com/a"]);
    expect(findLinks("https://pt.wikipedia.org/wiki/ISO_(norma)").map((l) => l.text)).toEqual(["https://pt.wikipedia.org/wiki/ISO_(norma)"]);
  });

  it("www. vira https://", () => {
    expect(findLinks("site www.ambienteconsulta.com.br/contato")).toEqual([
      { text: "www.ambienteconsulta.com.br/contato", href: "https://www.ambienteconsulta.com.br/contato" },
    ]);
  });

  it("várias linhas e vários links", () => {
    const parts = splitLinks("Ata: https://a.com/1\nPlanilha: https://b.com/2");
    expect(parts.filter((p) => p.kind === "link").map((p) => p.text)).toEqual(["https://a.com/1", "https://b.com/2"]);
  });

  it("e-mail, palavra colada e protocolo que não é web continuam texto", () => {
    for (const t of ["fulano@www.exemplo.com", "abchttps://exemplo.com", "javascript:alert(1)", "mailto:a@b.com", "ftp://exemplo.com", "file:///C:/x"]) {
      expect(splitLinks(t)).toEqual([{ kind: "text", text: t }]);
    }
  });

  it("endereço sem domínio continua texto", () => {
    expect(splitLinks("http://intranet e www. sozinho")).toEqual([{ kind: "text", text: "http://intranet e www. sozinho" }]);
  });

  it("aspas e sinais de menor/maior encerram o link", () => {
    expect(findLinks('"https://exemplo.com/x" <https://exemplo.com/y>').map((l) => l.text)).toEqual(["https://exemplo.com/x", "https://exemplo.com/y"]);
  });
});

describe("findLinks", () => {
  it("não repete o mesmo destino", () => {
    expect(findLinks("https://a.com e de novo https://a.com e https://b.com")).toHaveLength(2);
  });
});
