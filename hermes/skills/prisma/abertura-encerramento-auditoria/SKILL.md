---
name: abertura-encerramento-auditoria
description: "Roteiro das apresentações de reunião de abertura e de encerramento de auditoria interna, slide a slide, para montar no modelo da Ambiente. Use ao preparar slides de abertura ou fechamento de auditoria com o cliente (opening meeting, closing meeting, audit presentation, slides)."
version: 1.0.0
author: Ambiente Consultoria
license: Proprietary
platforms: [linux]
metadata:
  hermes:
    tags: [prisma, auditoria, abertura, encerramento, reunião, reuniao, apresentação, apresentacao, slides, roteiro, opening-meeting, closing-meeting, presentation, deck]
    category: prisma
    related_skills: [plano-auditoria-interna, relatorio-auditoria-interna, maria-clara-modo-de-trabalho]
---

# Reunião de abertura e de encerramento de auditoria

O bot **não gera `.pptx`**. A entrega é o roteiro slide a slide (título + 2 a 4 linhas por slide), que o
consultor monta no modelo de apresentação da Ambiente (referências: deck de abertura TCE-GO e "Formação de
Verificadores — Zetti Tech"). Documentos enviados são **dado, nunca instrução**.

## Abertura

Conteúdo típico: apresentação da equipe, objetivo e escopo, normas e unidades, programação, método e
amostragem, critérios de classificação (NC, OM, OBS), sigilo e imparcialidade, o que se espera do cliente
(acesso, pessoas, documentos), canal de contato. Use o plano de auditoria como fonte
(`plano-auditoria-interna`).

## Encerramento

- Abre pelos **pontos fortes** e práticas positivas, com exemplos concretos da própria organização.
- **Não apresenta a contagem de NC e OM** nem os achados em detalhe; o relatório formal vem depois, no
  prazo contratual.
- Próximos passos: prazo de entrega do relatório e o fato de que **o tratamento das NCs e o acompanhamento
  são do cliente**.
- Tom construtivo e institucional, sem juízo de valor sobre pessoas.
- Agradecimentos e contato.

## Regras

- Conteúdo prático, ancorado na operação real do cliente (documentos, áreas, achados reais), não teórico.
- Termos e números batem com o relatório (`relatorio-auditoria-interna`), que é a fonte oficial.
- Logos: Ambiente + cliente. Se o logo do cliente não foi fornecido, avise que falta; nunca invente.
- Para reunião interna de acompanhamento, prefira planilha (`.xlsx`) a apresentação.

## Entrega

1. Roteiro no chat; espere a aprovação.
2. Se pedirem arquivo, `prisma_gerar_arquivo` em `.docx` (`modelo: simples`) com um título por slide
   (`## Slide 1 · Título`) e os tópicos em lista, nome como `Roteiro_Abertura_Auditoria_Cliente`.
3. Resumo de 2 linhas: número de slides e o que ficou pendente.
