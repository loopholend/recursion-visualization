import { useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import type { SyntaxDiagnostic } from "../api";

interface PythonEditorProps {
  value: string;
  language: string;
  diagnostics: SyntaxDiagnostic[];
  validating: boolean;
  onChange: (value: string) => void;
}

type MonacoApi = Parameters<OnMount>[1];

export default function PythonEditor(props: PythonEditorProps) {
  const monacoRef  = useRef<MonacoApi | null>(null);
  const modelRef   = useRef<editor.ITextModel | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!monacoRef.current || !modelRef.current) return;
    applyPythonMarkers(monacoRef.current, modelRef.current, props.diagnostics);
  }, [props.diagnostics]);

  const handleMount: OnMount = (editorInstance, monaco) => {
    monacoRef.current = monaco;
    modelRef.current  = editorInstance.getModel();

    monaco.editor.defineTheme("rv-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "",          foreground: "d4d4d4", background: "0f1017" },
        { token: "keyword",   foreground: "60a5fa" },
        { token: "number",    foreground: "a3e635" },
        { token: "string",    foreground: "fb923c" },
        { token: "comment",   foreground: "6b7280", fontStyle: "italic" },
        { token: "delimiter", foreground: "94a3b8" },
      ],
      colors: {
        "editor.background":                    "#0f1017",
        "editor.foreground":                    "#e2e8f0",
        "editorLineNumber.foreground":          "#374151",
        "editorLineNumber.activeForeground":    "#60a5fa",
        "editorCursor.foreground":              "#60a5fa",
        "editor.selectionBackground":           "#1e3a5f",
        "editor.lineHighlightBackground":       "#1c1f2e",
        "editor.lineHighlightBorder":           "#00000000",
        "editorIndentGuide.background1":        "#1e2030",
        "editorIndentGuide.activeBackground1":  "#60a5fa44",
        "editorWidget.background":              "#1c1f2e",
        "editorSuggestWidget.background":       "#1c1f2e",
        "editorSuggestWidget.border":           "#ffffff14",
        "scrollbar.shadow":                     "#00000000",
        "scrollbarSlider.background":           "#94a3b820",
        "scrollbarSlider.hoverBackground":      "#94a3b840",
      },
    });

    monaco.editor.setTheme("rv-dark");
    editorInstance.updateOptions({ wordWrap: "off" });
    setReady(true);
  };

  const statusBar = (
    <div
      style={{
        padding: "6px 12px",
        borderTop: "1px solid rgba(255,255,255,0.06)",
        background: "#0b0d14",
        display: "flex",
        alignItems: "center",
        gap: 6,
        fontSize: 11,
        flexShrink: 0,
        height: 32,
      }}
    >
      {props.validating ? (
        <>
          <Loader2 size={11} color="#60a5fa" style={{ animation: "spin 1s linear infinite" }} />
          <span style={{ color: "#475569" }}>Validating…</span>
        </>
      ) : props.diagnostics[0] ? (
        <>
          <AlertTriangle size={11} color="#f87171" />
          <span style={{ color: "#fca5a5" }}>
            Line {props.diagnostics[0].line ?? "?"}: {props.diagnostics[0].message}
          </span>
        </>
      ) : (
        <>
          <CheckCircle2 size={11} color="#4ade80" />
          <span style={{ color: "#4ade80", textTransform: "capitalize" }}>{props.language} syntax valid</span>
        </>
      )}
    </div>
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: "100%",
        height: "100%",
        background: "#0f1017",
        overflow: "hidden",
      }}
    >
      {/* Loading shimmer before Monaco mounts */}
      {!ready && (
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#374151",
            fontSize: 12,
          }}
        >
          <Loader2 size={16} style={{ animation: "spin 1s linear infinite", marginRight: 8 }} />
          Loading editor…
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, display: ready ? "block" : "none" }}>
        <Editor
          height="100%"
          language={props.language}
          theme="rv-dark"
          value={props.value}
          onChange={(v) => props.onChange(v ?? "")}
          onMount={handleMount}
          options={{
            automaticLayout: true,
            copyWithSyntaxHighlighting: false,
            cursorBlinking: "smooth",
            cursorStyle: "line",
            detectIndentation: false,
            fixedOverflowWidgets: true,
            fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
            fontLigatures: false,
            fontSize: 13,
            lineHeight: 22,
            formatOnPaste: false,
            formatOnType: false,
            insertSpaces: true,
            lineDecorationsWidth: 8,
            lineNumbersMinChars: 3,
            minimap: { enabled: false },
            padding: { top: 14, bottom: 14 },
            renderLineHighlight: "line",
            scrollBeyondLastLine: false,
            scrollbar: {
              alwaysConsumeMouseWheel: false,
              vertical: "auto",
              horizontal: "auto",
              verticalScrollbarSize: 6,
              horizontalScrollbarSize: 6,
            },
            smoothScrolling: true,
            stickyScroll: { enabled: false },
            tabSize: 4,
            wordBasedSuggestions: "off",
            wordWrap: "off",
          }}
        />
      </div>

      {statusBar}

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

function applyPythonMarkers(
  monacoEditor: MonacoApi,
  model: editor.ITextModel,
  diagnostics: SyntaxDiagnostic[],
) {
  const markers = diagnostics.map((d) => ({
    severity: monacoEditor.MarkerSeverity.Error,
    message: d.message,
    startLineNumber: d.line ?? 1,
    startColumn: d.column ?? 1,
    endLineNumber: d.end_line ?? d.line ?? 1,
    endColumn: d.end_column ?? Math.max((d.column ?? 1) + 1, 2),
  }));
  monacoEditor.editor.setModelMarkers(model, "python-syntax", markers);
}
