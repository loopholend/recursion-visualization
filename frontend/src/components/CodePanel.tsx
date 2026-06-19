import PythonEditor from "./PythonEditor";
import type { SyntaxDiagnostic } from "../api";
import { Play, RefreshCw, GitBranch, Zap } from "lucide-react";

interface CodePanelProps {
  code: string;
  language: string;
  running: boolean;
  apiBase: string;
  backendStatus: "checking" | "online" | "offline";
  syntaxDiagnostics: SyntaxDiagnostic[];
  syntaxValidating: boolean;
  recursiveFunctions: string[];
  entrypointPreview: string | null;
  onCodeChange: (code: string) => void;
  onLanguageChange: (lang: string) => void;
  onRun: () => void;
  onHealthCheck: () => void;
  onLoadSample: () => void;
}

const statusColor = {
  online:   "#68d391",
  checking: "#f6ad55",
  offline:  "#fc8181",
};

export default function CodePanel(props: CodePanelProps) {
  return (
    <aside
      style={{
        display: "flex",
        flexDirection: "column",
        width: 340,
        minWidth: 300,
        flexShrink: 0,
        borderRight: "1px solid rgba(255,255,255,0.08)",
        background: "var(--bg-panel)",
        height: "100%",
      }}
    >
      {/* â”€â”€ Header â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <div
        style={{
          padding: "18px 16px 14px",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              background: "rgba(99,179,237,0.1)",
              border: "1px solid rgba(99,179,237,0.2)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <GitBranch size={15} color="#63b3ed" />
          </div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>
              Recursion Visualizer
            </div>
            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 1 }}>
              Live call-tree tracer
            </div>
          </div>
        </div>

        {/* Backend status pill */}
        <button
          type="button"
          onClick={props.onHealthCheck}
          style={{
            marginTop: 12,
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11,
            color: "var(--text-2)",
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.08)",
            borderRadius: 6,
            padding: "4px 9px",
            cursor: "pointer",
            transition: "background 150ms",
          }}
        >
          <span
            className={props.backendStatus === "checking" ? "pulse-dot" : ""}
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: statusColor[props.backendStatus],
              display: "inline-block",
            }}
          />
          API {props.backendStatus}
        </button>
      </div>

      {/* â”€â”€ Detected recursion â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <div
        style={{
          padding: "12px 16px",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div
          style={{
            fontSize: 10,
            letterSpacing: "0.07em",
            color: "var(--text-3)",
            textTransform: "uppercase",
            marginBottom: 8,
          }}
        >
          Detected recursive functions
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, minHeight: 26 }}>
          {props.recursiveFunctions.length ? (
            props.recursiveFunctions.map((name) => (
              <span
                key={name}
                style={{
                  fontSize: 12,
                  fontFamily: "monospace",
                  color: "#90cdf4",
                  background: "rgba(99,179,237,0.08)",
                  border: "1px solid rgba(99,179,237,0.18)",
                  borderRadius: 5,
                  padding: "2px 8px",
                }}
              >
                {name}
              </span>
            ))
          ) : (
            <span style={{ fontSize: 11, color: "var(--text-3)" }}>
              {props.syntaxValidating ? "Validating..." : "None detected yet"}
            </span>
          )}
        </div>

        {props.entrypointPreview && (
          <div
            style={{
              marginTop: 8,
              background: "rgba(0,0,0,0.2)",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: 6,
              padding: "7px 10px",
            }}
          >
            <div
              style={{
                fontSize: 10,
                color: "var(--text-3)",
                letterSpacing: "0.06em",
                textTransform: "uppercase",
                marginBottom: 4,
              }}
            >
              Entrypoint
            </div>
            <pre
              style={{
                fontSize: 11,
                fontFamily: "monospace",
                color: "var(--text-2)",
                margin: 0,
                whiteSpace: "pre-wrap",
                maxHeight: 60,
                overflowY: "auto",
              }}
            >
              {props.entrypointPreview}
            </pre>
          </div>
        )}
      </div>

      {/* â”€â”€ Editor â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          padding: "12px 16px",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", gap: 16 }}>
          {["python", "java", "cpp"].map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => props.onLanguageChange(lang)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                fontSize: 10,
                letterSpacing: "0.07em",
                textTransform: "uppercase",
                fontWeight: props.language === lang ? 700 : 400,
                color: props.language === lang ? "var(--text-1)" : "var(--text-3)",
                cursor: "pointer",
                borderBottom: props.language === lang ? "1px solid var(--text-1)" : "1px solid transparent",
                paddingBottom: 2,
              }}
            >
              {lang === "cpp" ? "C++" : lang}
            </button>
          ))}
        </div>
        {/* Relative+absolute wrapper ensures Monaco always measures a real pixel height */}
        <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
          <div
            style={{
              position: "absolute",
              inset: 0,
              borderRadius: 8,
              overflow: "hidden",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <PythonEditor
              value={props.code}
              language={props.language}
              diagnostics={props.syntaxDiagnostics}
              validating={props.syntaxValidating}
              onChange={props.onCodeChange}
            />
          </div>
        </div>

        {/* Actions */}
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={props.onRun}
            disabled={props.running || props.syntaxDiagnostics.length > 0}
            style={{
              flex: 1,
              height: 38,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 7,
              fontSize: 13,
              fontWeight: 600,
              color: props.running ? "rgba(15,17,23,0.6)" : "#0f1117",
              background: props.running ? "rgba(99,179,237,0.6)" : "#63b3ed",
              border: "none",
              borderRadius: 8,
              cursor: props.running || props.syntaxDiagnostics.length > 0 ? "not-allowed" : "pointer",
              transition: "background 150ms",
              boxShadow: "0 2px 12px rgba(99,179,237,0.25)",
            }}
          >
            {props.running ? (
              <RefreshCw size={13} style={{ animation: "spin 1s linear infinite" }} />
            ) : (
              <Zap size={13} />
            )}
            {props.running ? "Tracing..." : "Trace"}
          </button>

          <button
            type="button"
            title="Load sample code"
            onClick={props.onLoadSample}
            className="nb-icon-btn"
            style={{ width: 38, height: 38, flexShrink: 0 }}
          >
            <RefreshCw size={13} />
          </button>
        </div>

        {/* Syntax errors */}
        {props.syntaxDiagnostics.length > 0 && (
          <div
            style={{
              fontSize: 11,
              color: "#fc8181",
              background: "rgba(252,129,129,0.06)",
              border: "1px solid rgba(252,129,129,0.18)",
              borderRadius: 6,
              padding: "8px 10px",
              lineHeight: 1.5,
            }}
          >
            {props.syntaxDiagnostics[0].message}
          </div>
        )}
      </div>

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </aside>
  );
}

