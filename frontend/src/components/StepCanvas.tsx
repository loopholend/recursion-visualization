import { useEffect, useRef } from "react";
import type { SerializedValue, StepSnapshot, StepTraceResponse } from "../types";

interface StepCanvasProps {
  stepTrace:   StepTraceResponse;
  snapshot:    StepSnapshot | null;
  currentStep: number;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getIndent(line: string) {
  return (line.match(/^(\s*)/)?.[1] ?? "").length;
}

function isCondition(text: string) {
  return /^\s*(if|elif|else\s+if|while)\b/.test(text);
}

function conditionResult(
  deduped: StepSnapshot[],
  idx: number,
  sourceLines: string[],
): boolean | null {
  if (idx + 1 >= deduped.length) return null;
  const curLine  = sourceLines[deduped[idx].line     - 1] ?? "";
  const nextLine = sourceLines[deduped[idx + 1].line - 1] ?? "";
  if (!isCondition(curLine)) return null;
  return getIndent(nextLine) > getIndent(curLine);
}

/** Remove consecutive duplicate lines (keep last for final var state) */
function dedupeSteps(steps: StepSnapshot[]): StepSnapshot[] {
  const out: StepSnapshot[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.event === "return") { out.push(s); continue; }
    if (i === steps.length - 1 || steps[i + 1].line !== s.line) out.push(s);
  }
  return out;
}

function shortVal(val: SerializedValue): string {
  if (val === null)            return "None";
  if (typeof val !== "object") return String(val);
  if (!("__t" in val))         return JSON.stringify(val);
  if (val.__t === "set")       return `{${val.v.map(shortVal).join(", ")}}`;
  if (val.__t === "list" || val.__t === "tuple")
    return `[${val.v.slice(0, 4).map(shortVal).join(", ")}${val.len > 4 ? "…" : ""}]`;
  if (val.__t === "deque")
    return `deque([${val.v.slice(0, 3).map(shortVal).join(", ")}${val.len > 3 ? "…" : ""}])`;
  if (val.__t === "dict")
    return `{${Object.entries(val.v).slice(0, 3).map(([k, v]) => `${k}:${shortVal(v)}`).join(", ")}${val.len > 3 ? "…" : ""}}`;
  return String(val);
}

// ── Color palette (matches RecursionNode depth colors) ────────────────────────

const DEPTH_COLORS = ["#60a5fa","#a78bfa","#34d399","#fb923c","#f472b6","#22d3ee"];

function lineKind(text: string): { label: string; color: string } {
  const t = text.trim();
  if (/^(if|elif|else\s+if|while)\b/.test(t)) return { label: "COND",   color: DEPTH_COLORS[1] };
  if (/^for\b/.test(t))                        return { label: "LOOP",   color: DEPTH_COLORS[0] };
  if (/^return\b/.test(t))                     return { label: "RETURN", color: DEPTH_COLORS[3] };
  if (/^else\b/.test(t))                       return { label: "ELSE",   color: DEPTH_COLORS[4] };
  if (/\w+\s*(\[.*?\])?\s*=(?!=)/.test(t))    return { label: "ASSIGN", color: DEPTH_COLORS[2] };
  return { label: "LINE", color: "rgba(255,255,255,0.25)" };
}

// ── Single step box ───────────────────────────────────────────────────────────

interface BoxProps {
  snap:       StepSnapshot;
  cond:       boolean | null;
  isActive:   boolean;
  isPast:     boolean;
}

function StepBox({ snap, cond, isActive, isPast }: BoxProps) {
  const text    = snap.source_line.trim();
  const { label, color } = lineKind(text);

  // Override color for conditions based on result
  const borderColor =
    cond === true  ? "rgba(74,222,128,0.7)"  :
    cond === false ? "rgba(248,113,113,0.7)" :
    isActive       ? `${color}bb`            :
                     `${color}44`;

  const bg =
    isActive && cond === true  ? "rgba(74,222,128,0.08)"  :
    isActive && cond === false ? "rgba(248,113,113,0.08)" :
    isActive                   ? "rgba(30,40,70,0.95)"    :
                                 "rgba(22,24,40,0.85)";

  const glow =
    isActive && cond === true  ? "0 0 18px rgba(74,222,128,0.3)"  :
    isActive && cond === false ? "0 0 18px rgba(248,113,113,0.3)" :
    isActive                   ? `0 0 18px ${color}44`            :
                                 "none";

  const opacity = isActive ? 1 : isPast ? 0.6 : 0.3;

  return (
    <div style={{
      width: 200, flexShrink: 0,
      opacity,
      transform: isActive ? "scale(1.05)" : "scale(1)",
      transition: "opacity 220ms, transform 220ms, box-shadow 220ms",
    }}>
      <div style={{
        padding: "10px 12px",
        background: bg,
        border: `1.5px solid ${borderColor}`,
        borderRadius: 10,
        boxShadow: glow,
        transition: "all 220ms",
        height: "100%",
        boxSizing: "border-box",
      }}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
          <span style={{
            fontSize: 8, fontWeight: 700, letterSpacing: "0.08em",
            color, background: `${color}18`,
            border: `1px solid ${color}44`,
            borderRadius: 3, padding: "1px 5px",
          }}>{label}</span>

          <span style={{ marginLeft: "auto", fontFamily: "monospace", fontSize: 9, color: "rgba(255,255,255,0.25)" }}>
            L{snap.line}
          </span>

          {/* Condition result */}
          {cond === true  && <span style={{ fontSize: 15, color: "#4ade80", filter: "drop-shadow(0 0 5px #4ade80)" }}>✓</span>}
          {cond === false && <span style={{ fontSize: 15, color: "#f87171", filter: "drop-shadow(0 0 5px #f87171)" }}>✗</span>}
        </div>

        {/* Source line */}
        <div style={{
          fontFamily: "monospace", fontSize: 11, fontWeight: 600,
          color: isActive ? "#e2e8f0" : "rgba(255,255,255,0.55)",
          background: "rgba(0,0,0,0.25)",
          borderLeft: `3px solid ${borderColor}`,
          borderRadius: "0 5px 5px 0",
          padding: "4px 7px",
          marginBottom: snap.changed.length ? 7 : 0,
          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          maxWidth: "100%",
        }} title={text}>
          {text}
        </div>

        {/* Changed vars */}
        {snap.changed.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
            {snap.changed.slice(0, 4).map(name => {
              const val = snap.vars[name];
              return (
                <div key={name} style={{
                  display: "flex", alignItems: "center", gap: 3,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  borderRadius: 4, padding: "2px 6px",
                  maxWidth: "100%",
                }}>
                  <span style={{ fontSize: 9, fontFamily: "monospace", color }}>{name}</span>
                  <span style={{ fontSize: 9, color: "rgba(255,255,255,0.3)" }}>=</span>
                  <span style={{
                    fontSize: 9, fontFamily: "monospace", color: "#e2e8f0",
                    maxWidth: 70, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                    display: "inline-block",
                  }}>
                    {val !== undefined ? shortVal(val) : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Arrow between boxes ───────────────────────────────────────────────────────

function Arrow({ cond }: { cond: boolean | null }) {
  const color =
    cond === true  ? "#4ade80" :
    cond === false ? "#f87171" :
                     "rgba(255,255,255,0.18)";
  return (
    <div style={{ display: "flex", alignItems: "center", flexShrink: 0, width: 40 }}>
      <div style={{ flex: 1, height: 2, background: color }} />
      <svg width={8} height={12}>
        <polygon points="0,0 8,6 0,12" fill={color} />
      </svg>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function StepCanvas({ stepTrace, snapshot, currentStep }: StepCanvasProps) {
  const steps   = dedupeSteps(stepTrace.snapshots);
  const activeS = snapshot?.step ?? -1;

  // Map raw step → deduped index
  let activeIdx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].step <= activeS) activeIdx = i;
    else break;
  }

  const activeRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activeIdx]);

  return (
    <div style={{ width: "100%", height: "100%", display: "flex", overflow: "hidden", background: "var(--bg-canvas)" }}>

      {/* ── Full canvas: horizontal step boxes ──────────────────── */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", width: "100%", height: "100%" }}>

        {/* Scrollable horizontal lane — full canvas, padded to clear the floating ReplayControls overlay */}
        <div
          ref={scrollRef}
          style={{
            flex: 1,
            overflowX: "auto", overflowY: "hidden",
            display: "flex", alignItems: "center", justifyContent: "flex-start",
            paddingTop: 72,     /* clears the floating ReplayControls bar */
            paddingBottom: 48,
            paddingLeft: 64,
            paddingRight: 64,
            gap: 0,
          }}
        >
          {steps.map((snap, i) => {
            const isActive = i === activeIdx;
            const isPast   = i < activeIdx;
            const cond     = conditionResult(steps, i, stepTrace.source_lines);
            const prevCond = i > 0 ? conditionResult(steps, i - 1, stepTrace.source_lines) : null;

            return (
              <div
                key={snap.step}
                ref={isActive ? activeRef : undefined}
                style={{ display: "flex", alignItems: "center", flexShrink: 0 }}
              >
                {i > 0 && <Arrow cond={prevCond} />}
                <StepBox snap={snap} cond={cond} isActive={isActive} isPast={isPast} />
              </div>
            );
          })}
          <div style={{ width: 48, flexShrink: 0 }} />
        </div>
      </div>
    </div>
  );
}
