import { useEffect, useRef } from "react";
import { confirmationNoteToEditorHtml } from "./sanitizeEventHtml";

const insertPlainClipboardText = (event) => {
  if (!event.clipboardData) return;
  event.preventDefault();
  const text = event.clipboardData.getData("text/plain") ?? "";
  const inserted = document.execCommand("insertText", false, text);
  if (inserted) return;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
};

export default function ConfirmationNoteEditor({ value, eventId, onChange }) {
  const editorRef = useRef(null);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const next = confirmationNoteToEditorHtml(value);
    if (el.innerHTML !== next) {
      el.innerHTML = next;
    }
    el.classList.toggle("is-empty", !String(el.textContent || "").trim());
  }, [value, eventId]);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    el.classList.toggle("is-empty", !String(el.textContent || "").trim());
    onChange(el.innerHTML);
  };

  const applyCommand = (command) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    try {
      document.execCommand("styleWithCSS", false, false);
    } catch {
      /* ignoreras – stöds inte i alla webbläsare */
    }
    document.execCommand(command, false);
    emitChange();
  };

  const formatButtonProps = (command) => ({
    type: "button",
    className: "icon-button",
    onMouseDown: (event) => {
      event.preventDefault();
      applyCommand(command);
    }
  });

  return (
    <div className="field">
      <span className="field-label">Tillvalstext</span>
      <div className="editor-toolbar editor-toolbar--compact" role="toolbar" aria-label="Formatera tillvalstext">
        <button {...formatButtonProps("bold")}>Fet</button>
        <button {...formatButtonProps("italic")}>Kursiv</button>
        <button {...formatButtonProps("underline")}>Understryk</button>
        <button {...formatButtonProps("insertUnorderedList")}>Punktlista</button>
        <button {...formatButtonProps("insertOrderedList")}>Numrering</button>
      </div>
      <div
        className="editor confirmation-note-editor is-empty"
        contentEditable
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label="Tillvalstext"
        data-placeholder="Till exempel praktisk information, kontaktuppgifter eller annan viktig info som ska finnas i bekräftelsemailet."
        onInput={emitChange}
        onPaste={(event) => {
          insertPlainClipboardText(event);
          emitChange();
        }}
        suppressContentEditableWarning
      />
    </div>
  );
}
