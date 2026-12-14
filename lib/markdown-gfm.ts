import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemFromMarkdown } from "mdast-util-gfm-task-list-item";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTaskListItem } from "micromark-extension-gfm-task-list-item";

type MarkdownData = { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] };

/**
 * Plugin do remark com só duas partes do GFM: tabelas e listas de tarefas ("- [ ]").
 * O remark-gfm completo traria também os links automáticos, que transformam e-mail em mailto: e
 * www. em http://. Pela P46, endereço solto segue lib/linkify: só http(s) e www. (como https) viram link.
 * `this` é o Processor do unified, cujo tipo não vem com o react-markdown: daí o tipo estrutural.
 */
export function remarkTablesAndTasks(this: { data(): object }) {
  const data = this.data() as MarkdownData;
  (data.micromarkExtensions ??= []).push(gfmTable(), gfmTaskListItem());
  (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown(), gfmTaskListItemFromMarkdown());
}
