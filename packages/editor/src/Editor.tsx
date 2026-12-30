/**
 * Tome WYSIWYG Editor — Tiptap-based block editor with markdown round-tripping.
 * Renders a Notion-like editing experience with Tome theme integration.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { checkInlineEdit, markdownOf, visualOptions } from "./visual.js";
import type { PreparedBody } from "./blocks.js";
import { EditorToolbar } from "./toolbar.js";

export interface TomeEditorProps {
  /** Initial markdown content */
  content?: string;
  /** Called when content changes */
  onChange?: (markdown: string) => void;
  /** Opt into deferred serialization. Read the latest document before using it. */
  onPendingChange?: (read: () => string | undefined) => void;
  prepared?: PreparedBody;
  onInvalidChange?: (invalid: boolean) => void;
  eol?: string;
  /** Placeholder text when editor is empty */
  placeholder?: string;
  /** Whether the editor is read-only */
  readOnly?: boolean;
  /** CSS class for the editor container */
  className?: string;
}

export function TomeEditor({
  content = "",
  onChange,
  onPendingChange,
  prepared,
  onInvalidChange,
  eol,
  placeholder = "Start writing...",
  readOnly = false,
  className,
}: TomeEditorProps) {
  const [initial, setInitial] = useState({ content });
  const options = useMemo(() => visualOptions(initial.content, placeholder, eol, prepared), [initial, placeholder, eol, prepared]);
  const [invalid, setInvalid] = useState(false);
  const emitted = useRef(content);
  function validate(value: boolean) {
    setInvalid(value);
    onInvalidChange?.(value);
  }

  const editor = useEditor({
    ...options,
    editorProps: { attributes: { "aria-label": "Page content", "aria-multiline": "true" } },
    immediatelyRender: false,
    editable: !readOnly,
    onUpdate: ({ editor, transaction }) => {
      function read() {
        try {
          emitted.current = markdownOf(editor);
        } catch {
          validate(true);
          return undefined;
        }
        validate(false);
        return emitted.current;
      }
      if (onPendingChange) {
        try {
          checkInlineEdit(editor, transaction.before);
          validate(false);
        } catch {
          validate(true);
        }
        onPendingChange(read);
        return;
      }
      const markdown = read();
      if (markdown !== undefined) onChange?.(markdown);
    },
  }, [initial]);

  // Parent echoes must not replace the live document or clear undo history.
  useEffect(() => {
    if (content !== emitted.current) {
      emitted.current = content;
      setInvalid(false);
      setInitial({ content });
    }
  }, [content]);

  // Update editable state
  useEffect(() => {
    if (editor) {
      editor.setEditable(!readOnly, false);
    }
  }, [editor, readOnly]);

  if (!editor) return null;

  return (
    <div className={`tome-editor ${className || ""}`} style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      {invalid && <div role="alert">This edit can’t be saved as Markdown. Your text is still here. Copy it or undo the edit to continue.</div>}
      {!readOnly && <EditorToolbar editor={editor} />}
      <div className="tome-editor-content" style={{ flex: 1, overflow: "auto" }}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

/**
 * Get the current markdown content from the editor instance.
 * Throws if saving the current visual edit would lose content.
 */
export function getEditorMarkdown(editor: ReturnType<typeof useEditor>): string {
  if (!editor) return "";
  return markdownOf(editor);
}

export default TomeEditor;
