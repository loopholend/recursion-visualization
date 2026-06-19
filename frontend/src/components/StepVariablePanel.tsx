import { AnimatePresence, motion } from "framer-motion";
import { Code2, Hash } from "lucide-react";
import type { SerializedValue, StepSnapshot } from "../types";

interface StepVariablePanelProps {
  snapshot: StepSnapshot | null;
  sourceLines: string[];
  currentLine: number;
}

// ── Value renderers ───────────────────────────────────────────────────────────

function renderPrimitive(val: SerializedValue): { text: string; color: string; bg: string } {
  if (val === null)              return { text: "None",        color: "#94a3b8", bg: "rgba(148,163,184,0.08)" };
  if (typeof val === "boolean")  return { text: String(val),   color: val ? "#4ade80" : "#f87171", bg: val ? "rgba(74,222,128,0.07)" : "rgba(248,113,113,0.07)" };
  if (typeof val === "number")   return { text: String(val),   color: "#60a5fa", bg: "rgba(96,165,250,0.08)" };
  if (typeof val === "string")   return { text: `"${val}"`,    color: "#fbbf24", bg: "rgba(251,191,36,0.07)" };
  return { text: String(val), color: "#e2e8f0", bg: "rgba(255,255,255,0.04)" };
}

function isPrimitive(val: SerializedValue): val is null | boolean | number | string {
  return val === null || typeof val === "boolean" || typeof val === "number" || typeof val === "string";
}

function ValueCell({ val, isNew }: { val: SerializedValue; isNew?: boolean }) {
  if (isPrimitive(val)) {
    const { text, color, bg } = renderPrimitive(val);
    return (
      <span style={{
        fontFamily: "monospace", fontSize: 12, fontWeight: 600,
        color, background: isNew ? "rgba(251,191,36,0.2)" : bg,
        border: `1px solid ${isNew ? "rgba(251,191,36,0.4)" : "rgba(255,255,255,0.08)"}`,
        borderRadius: 5, padding: "1px 7px",
        transition: "background 400ms, border-color 400ms",
        boxShadow: isNew ? "0 0 8px rgba(251,191,36,0.25)" : "none",
      }}>{text}</span>
    );
  }

  const t = val.__t;

  // List / tuple / deque — horizontal boxes
  if (t === "list" || t === "tuple" || t === "deque") {
    const items = val.v.slice(0, 20);
    const more  = val.len - items.length;
    const color = t === "deque" ? "#a78bfa" : "#60a5fa";
    const label = t === "deque" ? "deque" : t === "tuple" ? "()" : "[]";
    return (
      <div>
        <span style={{ fontSize: 9, color: "rgba(255,255,255,0.3)", marginBottom: 4, display: "block" }}>{label} · len={val.len}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
          {items.map((item, i) => {
            const cell = isPrimitive(item) ? renderPrimitive(item) : { text: "{..}", color: "#94a3b8", bg: "rgba(148,163,184,0.08)" };
            return (
              <div key={i} style={{
                display: "flex", flexDirection: "column", alignItems: "center",
                minWidth: 30, padding: "3px 6px",
                background: cell.bg,
                border: `1px solid ${color}33`,
                borderRadius: 5,
              }}>
                <span style={{ fontSize: 9, color: "rgba(255,255,255,0.25)", fontFamily: "monospace" }}>{i}</span>
                <span style={{ fontSize: 11, fontFamily: "monospace", fontWeight: 700, color: cell.color }}>{cell.text}</span>
              </div>
            );
          })}
          {more > 0 && (
            <div style={{ display: "flex", alignItems: "center", padding: "3px 8px", color: "rgba(255,255,255,0.25)", fontSize: 11 }}>
              +{more}
            </div>
          )}
        </div>
        {t === "deque" && (
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3, fontSize: 9, color: "#a78bfa" }}>
            <span>front</span><span>back</span>
          </div>
        )}
      </div>
    );
  }

  // Set — bubble cluster
  if (t === "set") {
    const items = val.v.slice(0, 16);
    const more  = val.len - items.length;
    return (
      <div>
        <span style={{ fontSize: 9, color: "rgba(255,255,255,0.3)", marginBottom: 4, display: "block" }}>set · len={val.len}</span>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {items.map((item, i) => {
            const cell = isPrimitive(item) ? renderPrimitive(item) : { text: "{..}", color: "#94a3b8", bg: "rgba(148,163,184,0.08)" };
            return (
              <span key={i} style={{
                fontFamily: "monospace", fontSize: 11, fontWeight: 600,
                color: "#34d399", background: "rgba(52,211,153,0.08)",
                border: "1px solid rgba(52,211,153,0.2)",
                borderRadius: 99, padding: "1px 8px",
              }}>{cell.text}</span>
            );
          })}
          {more > 0 && <span style={{ fontSize: 11, color: "rgba(255,255,255,0.25)" }}>+{more}</span>}
        </div>
      </div>
    );
  }

  // Dict — key→value rows
  if (t === "dict") {
    const pairs = Object.entries(val.v).slice(0, 12);
    const more  = val.len - pairs.length;
    return (
      <div>
        <span style={{ fontSize: 9, color: "rgba(255,255,255,0.3)", marginBottom: 4, display: "block" }}>dict · len={val.len}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {pairs.map(([k, v]) => {
            const cell = isPrimitive(v) ? renderPrimitive(v) : { text: "{..}", color: "#94a3b8", bg: "" };
            return (
              <div key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11, fontFamily: "monospace", color: "#f6ad55", minWidth: 20 }}>{k}</span>
                <span style={{ fontSize: 10, color: "rgba(255,255,255,0.25)" }}>→</span>
                <span style={{ fontSize: 11, fontFamily: "monospace", color: cell.color }}>{cell.text}</span>
              </div>
            );
          })}
          {more > 0 && <span style={{ fontSize: 10, color: "rgba(255,255,255,0.25)" }}>...+{more} more</span>}
        </div>
      </div>
    );
  }

  return <span style={{ fontFamily: "monospace", fontSize: 11, color: "#94a3b8" }}>{String(val)}</span>;
}

// ── Main Panel ────────────────────────────────────────────────────────────────

export default function StepVariablePanel({ snapshot, sourceLines, currentLine }: StepVariablePanelProps) {
  const vars    = snapshot?.vars ?? {};
  const changed = new Set(snapshot?.changed ?? []);
  const entries = Object.entries(vars);

  return (
    <aside style={{
      display: "flex", flexDirection: "column",
      width: 280, minWidth: 240, flexShrink: 0,
      borderLeft: "1px solid rgba(255,255,255,0.08)",
      background: "var(--bg-panel)",
      height: "100%", overflow: "hidden",
    }}>
      {/* Header */}
      <div style={{ padding: "18px 16px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Hash size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>Variables</span>
          <span style={{ marginLeft: "auto", fontFamily: "monospace", fontSize: 10, color: "var(--text-3)",
            background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: 4, padding: "1px 6px" }}>
            Line {currentLine}
          </span>
        </div>

        {/* Current line display */}
        {snapshot?.source_line && (
          <div style={{
            marginTop: 10, padding: "6px 10px",
            background: "rgba(96,165,250,0.07)",
            border: "1px solid rgba(96,165,250,0.2)",
            borderRadius: 7, fontFamily: "monospace",
            fontSize: 11, color: "#93c5fd",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}>
            {snapshot.source_line}
          </div>
        )}
      </div>

      {/* Scrollable variables */}
      <div style={{ flex: 1, overflowY: "auto", padding: "12px" }}>
        {entries.length === 0 ? (
          <div style={{ textAlign: "center", marginTop: 28, color: "var(--text-3)", fontSize: 12 }}>
            <Code2 size={24} style={{ margin: "0 auto 8px", display: "block", opacity: 0.4 }} />
            No variables yet
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <AnimatePresence initial={false}>
              {entries.map(([name, val]) => {
                const isNew = changed.has(name);
                return (
                  <motion.div
                    key={name}
                    layout
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    style={{
                      padding: "8px 10px",
                      background: isNew ? "rgba(251,191,36,0.05)" : "rgba(255,255,255,0.025)",
                      border: `1px solid ${isNew ? "rgba(251,191,36,0.25)" : "rgba(255,255,255,0.07)"}`,
                      borderRadius: 8,
                      transition: "background 400ms, border-color 400ms",
                    }}
                  >
                    {/* Variable name + changed indicator */}
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 600, fontFamily: "monospace", color: "var(--text-1)" }}>
                        {name}
                      </span>
                      {isNew && (
                        <motion.span
                          initial={{ scale: 0 }}
                          animate={{ scale: 1 }}
                          style={{
                            fontSize: 9, color: "#fbbf24",
                            background: "rgba(251,191,36,0.12)",
                            border: "1px solid rgba(251,191,36,0.3)",
                            borderRadius: 3, padding: "0 4px",
                          }}
                        >changed</motion.span>
                      )}
                      <span style={{ marginLeft: "auto", fontSize: 9, color: "rgba(255,255,255,0.25)", fontFamily: "monospace" }}>
                        {getTypeName(val)}
                      </span>
                    </div>
                    {/* Value */}
                    <ValueCell val={val} isNew={isNew} />
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>
    </aside>
  );
}

function getTypeName(val: SerializedValue): string {
  if (val === null)              return "None";
  if (typeof val === "boolean")  return "bool";
  if (typeof val === "number")   return Number.isInteger(val) ? "int" : "float";
  if (typeof val === "string")   return "str";
  if (typeof val === "object" && "__t" in val) return val.__t;
  return typeof val;
}
