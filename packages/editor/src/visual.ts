import { Editor } from "@tiptap/core";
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
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
    Placeholder.configure({ placeholder }),
    Link.configure({ openOnClick: false, autolink: false, HTMLAttributes: { class: "tome-editor-link" } }),
    Image.configure({ inline: false, allowBase64: false }),
    Table, TableRow, TableHeader, TableCell,
    Markdown.configure({ html: false, transformPastedText: true, transformCopiedText: true }),
  ];
}

export function visualRoundTrip(body: string): string {
  const editor = new Editor({ extensions: extensions(), content: body, editable: false });
  try {
    return editor.storage.markdown.getMarkdown();
  } finally {
    editor.destroy();
  }
}
