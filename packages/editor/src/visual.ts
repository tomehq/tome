import { Editor } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import { Locked, openBlocks, type PreparedBody } from "./blocks.js";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import { Markdown } from "tiptap-markdown";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";

export function extensions(placeholder = "") {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4] }, code: false }),
    Code.extend({ excludes: "", priority: 90 }),
    Locked,
    Placeholder.configure({ placeholder }),
    Link.configure({ openOnClick: false, autolink: false, HTMLAttributes: { class: "tome-editor-link" } }),
    Image.extend({
      addAttributes() {
        return { ...this.parent?.(), alt: { default: "" } };
      },
    }).configure({ inline: false, allowBase64: false }),
    Table, TableRow, TableHeader, TableCell,
    Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true }),
  ];
}

const documents = new WeakMap<Editor, ReturnType<typeof openBlocks>>();

export function visualOptions(body: string, placeholder = "", eol?: string, prepared?: PreparedBody) {
  return {
    extensions: extensions(placeholder),
    content: "",
    onBeforeCreate({ editor }: { editor: Editor }) {
      const page = openBlocks(editor, body, eol, prepared);
      documents.set(editor, page);
      editor.options.content = prepared?.body === body ? prepared.content : page.doc.toJSON();
    },
  };
}

export function markdownOf(editor: Editor): string {
  const page = documents.get(editor);
  return page ? page.save(editor.state.doc) : editor.storage.markdown?.getMarkdown() ?? "";
}

export function checkInlineEdit(editor: Editor, before: Editor["state"]["doc"]) {
  documents.get(editor)?.checkInlineEdit(before, editor.state.doc);
}

export function inspectBody(body: string) {
  // Check the same JSON round trip as the live editor without mounting a
  // second view of the entire document.
  const editor = new Editor({ extensions: extensions(), editable: false });
  try {
    const page = openBlocks(editor, body);
    const prepared: PreparedBody = { body, tree: page.tree, content: page.doc.toJSON() };
    const markdown = page.save(editor.schema.nodeFromJSON(prepared.content));
    return { markdown, editable: page.editable, total: page.blocks.length, prepared };
  } finally {
    editor.destroy();
  }
}

export function visualRoundTrip(body: string): string {
  return inspectBody(body).markdown;
}
