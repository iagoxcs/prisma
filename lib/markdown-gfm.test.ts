import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownView } from "@/components/markdown-view";

const render = (md: string) => renderToStaticMarkup(createElement(MarkdownView, null, md));

describe("MarkdownView com tabelas e listas de tarefas", () => {
  it("renderiza tabela de pipes com cabeçalho e células", () => {
    const html = render("| Data | Decisão |\n|---|---|\n| data não registrada | Gerar um documento por processo |");
    expect(html).toContain("<table");
    expect(html).toMatch(/<th[^>]*>Data<\/th>/);
    expect(html).toMatch(/<td[^>]*>Gerar um documento por processo<\/td>/);
    expect(html).not.toContain("|---|");
  });

  it("leva o alinhamento da coluna para a célula", () => {
    const html = render("| A | B |\n|:---:|---:|\n| 1 | 2 |");
    expect(html).toMatch(/<td style="text-align:center"[^>]*>1<\/td>/);
    expect(html).toMatch(/<td style="text-align:right"[^>]*>2<\/td>/);
  });

  it("deixa link solto clicável dentro da célula", () => {
    const html = render("| Fonte |\n|---|\n| https://exemplo.com |");
    expect(html).toContain('href="https://exemplo.com/"');
  });

  it("mostra lista de tarefas como caixas desabilitadas, sem os colchetes", () => {
    const html = render("- [ ] Auditoria feita\n- [x] Arquivo validado");
    const boxes = html.match(/<input type="checkbox" disabled=""[^>]*\/>/g) ?? [];
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).not.toContain("checked");
    expect(boxes[1]).toContain('checked=""');
    expect(html).not.toContain("[ ]");
    expect(html).not.toContain("list-disc");
  });

  it("mantém a lista comum com marcador", () => {
    expect(render("- item")).toContain("list-disc");
  });

  it("segue a P46 nos endereços soltos: e-mail fica texto e www. vira https", () => {
    const html = render("Fale com equipe@exemplo.com ou veja www.exemplo.com.");
    expect(html).not.toContain("mailto:");
    expect(html).toContain('href="https://www.exemplo.com/"');
  });

  it("continua ignorando HTML cru", () => {
    const html = render('<input type="text" value="x">\n\n<b>negrito</b>');
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<b>");
  });
});
