import { Editor } from "@tiptap/core";
import Code from "@tiptap/extension-code";
import { Locked, openBlocks } from "./blocks.js";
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

export function visualOptions(body: string, placeholder = "", eol?: string) {
  return {
    extensions: extensions(placeholder),
    content: "",
    onBeforeCreate({ editor }: { editor: Editor }) {
      const page = openBlocks(editor, body, eol);
      documents.set(editor, page);
      editor.options.content = page.doc.toJSON();
    },
  };
}

export function markdownOf(editor: Editor): string {
  const page = documents.get(editor);
  return page ? page.save(editor.state.doc) : editor.storage.markdown?.getMarkdown() ?? "";
}

export function inspectBody(body: string) {
  const editor = new Editor({ ...visualOptions(body), editable: false });
  try {
    const page = documents.get(editor)!;
    return { markdown: markdownOf(editor), editable: page.editable, total: page.blocks.length };
  } finally {
    editor.destroy();
  }
}

export function visualRoundTrip(body: string): string {
  return inspectBody(body).markdown;
}
