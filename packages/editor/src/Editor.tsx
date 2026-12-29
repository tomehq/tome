/**
 * Tome WYSIWYG Editor — Tiptap-based block editor with markdown round-tripping.
 * Renders a Notion-like editing experience with Tome theme integration.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import { markdownOf, visualOptions } from "./visual.js";
import { EditorToolbar } from "./toolbar.js";

export interface TomeEditorProps {
  /** Initial markdown content */
  content?: string;
  /** Called when content changes */
  onChange?: (markdown: string) => void;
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
  onInvalidChange,
  eol,
  placeholder = "Start writing...",
  readOnly = false,
  className,
}: TomeEditorProps) {
  const [initial, setInitial] = useState({ content });
  const options = useMemo(() => visualOptions(initial.content, placeholder, eol), [initial, placeholder, eol]);
  const [invalid, setInvalid] = useState(false);
  const emitted = useRef(content);
  const editor = useEditor({
    ...options,
    editable: !readOnly,
    onUpdate: ({ editor }) => {
      let markdown: string;
      try {
        markdown = markdownOf(editor);
      } catch {
        setInvalid(true);
        onInvalidChange?.(true);
        return;
      }
      setInvalid(false);
      onInvalidChange?.(false);
      emitted.current = markdown;
      onChange?.(markdown);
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
