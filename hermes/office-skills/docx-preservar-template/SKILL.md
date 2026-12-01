---
name: docx-preservar-template
description: Edita documentos Word (.docx) existentes preservando template, cabeçalho, logo, estilos e numeração, com controle de revisão e marcação de alterações. Use ao revisar POPs, manuais, formulários, planos ou relatórios já formatados enviados pelo consultor.
---

# Edição de DOCX preservando o template

## Princípio
Documentos controlados têm arquitetura oficial (cabeçalhos, códigos, caixas de revisão, numeração). Entregue a saída **dentro do arquivo-fonte**, não em documento paralelo. Reconstruir do zero (docx-js, python-docx num documento novo) destrói o template: evite, salvo pedido explícito.

## Fluxo
1. Copie o arquivo enviado para uma pasta de trabalho. Nunca altere o original.
2. Descompacte (`unzip`), una runs fragmentados, faça substituições pontuais em `word/document.xml` e nos XMLs de cabeçalho e rodapé (ou use python-docx editando o próprio arquivo, sem criar outro).
3. Valide o XML, recompacte e confira que o .docx abre.
4. Se houver LibreOffice no contêiner, renderize para PDF (`soffice --headless --convert-to pdf`) e converta páginas em imagem (`pdftoppm`) para conferir o visual.
5. Compare com o original: cabeçalho, logo, marca d'água, estilos e numeração automática intactos.

Numeração: respeite os `numId` do modelo (no modelo Zetti: `4` para Informações Gerais, `15` para Descrição do Procedimento). Tabelas novas copiam a formatação das existentes.

## Controle de revisão
- Versão: `rv01`, `rv02`… A `rv02` **preserva** a linha da `rv01` em Controle de Revisões; não sobrescreve. O nome do arquivo de saída leva a revisão nova.
- Alterações propostas: em **vermelho** (ou revisão rastreada), para o consultor conferir.
- Conteúdo novo em documento controlado: **realce amarelo**, como trilha de auditoria.
- Lacuna sem informação: `[A DEFINIR COM O GESTOR]` em vermelho itálico.
- Conflito entre documentos: `⚠ CONFLITO A RESOLVER COM O GESTOR` em laranja negrito.
- Se faltar elemento do modelo (cabeçalho com código e caixa de revisão), identifique e restaure.

## O que nunca fazer
- Perder formatação, imagens ou organogramas ao salvar.
- Alterar colunas técnicas, fórmulas ou citações legais sem instrução explícita: sinalize no resumo.
- Devolver arquivo com extração incompleta ou autoria trocada.
