---
name: geracao-arquivos-office
description: Boas práticas da Ambiente para gerar, ler e validar Word, Excel, PowerPoint e PDF no contêiner (python-docx, openpyxl, python-pptx, pypdf, pdfplumber). Use junto com as skills docx, xlsx, pptx e pdf sempre que a tarefa produzir ou extrair conteúdo desses formatos.
---

# Geração e leitura de arquivos Office (padrão Ambiente)

O contêiner não tem internet: use só as bibliotecas instaladas. Para a técnica de cada formato, siga as skills `docx`, `xlsx`, `pptx` e `pdf`; esta skill traz as lições que a Ambiente já aprendeu.

## Regras gerais
- Trabalhe sempre em **cópia** do arquivo original.
- Valide antes de entregar: abra o arquivo gerado e confira; se houver LibreOffice, converta para PDF e imagem e olhe as páginas.
- Edição de DOCX com modelo: `docx-preservar-template`. Marca e modelos: `ambiente-identidade-visual`.

## PowerPoint
- **`python-pptx`** (OOXML válido). Evite `pptxgenjs`: já corrompeu arquivos.
- Com modelo da marca, use os layouts do próprio arquivo-modelo, para manter mestre, rodapés e esquema de cores.
- Gantt: formas posicionadas à mão, sem gráfico nativo, quando precisar de cor por fase.

## Excel
- `openpyxl`. **Desfaça mesclagens** antes de escrever em intervalos.
- Nome de aba deve casar **exatamente** (há abas com espaço no final).
- Fórmulas: `openpyxl` não calcula. Escreva a fórmula; quando a cor depender do resultado, aplique também o preenchimento estático; recalcule com LibreOffice, se houver, para conferir valores.
- Linhas novas copiam o formato das existentes (`copy.copy` do estilo).
- `.xls` antigo: converta (LibreOffice, se houver) antes de editar; sem conversor, leia com pandas e avise.
- Mantenha a estrutura de abas, cabeçalhos e códigos do arquivo oficial.

## Word (do zero)
- Só quando não houver modelo. Documento formal para cliente usa o timbrado FOR-AMBT-06 (`ambiente-identidade-visual`). Tabelas com cabeçalho cinza claro e bordas cinza simples.

## PDF e leitura
- Texto: `pdfplumber` ou `pypdf`; se perder cor ou figura, converta páginas em imagem e olhe.
- Elementos codificados por cor em PDF: confira visualmente.
- `.msg` embutido em Word, `.bpm`/`.diag`: extraia com `zipfile`.
- Bizagi (XPDL): raia de cada elemento pela coordenada Y contra os limites da raia.

## Entrega
- Nome claro, com cliente, tipo e revisão (ex.: `Relatorio_Auditoria_Cliente_rv01.docx`).
- Copie para `$OUTPUT_DIR` e diga no resumo, em uma linha, o que o arquivo contém e o que ficou pendente.
