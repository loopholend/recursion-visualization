import { useEffect, useMemo, useRef, useState } from "react";
import { X, AlertTriangle, CheckCircle2, Loader2, ChevronLeft, ChevronRight } from "lucide-react";
import {
  ApiError,
  checkBackendHealth,
  getApiBase,
  traceRecursion,
  validateSyntax,
  type SyntaxDiagnostic,
} from "./api";
import CodePanel from "./components/CodePanel";
import DPTableWidget from "./components/DPTableWidget";
import FlowCanvas from "./components/FlowCanvas";
import ReplayControls from "./components/ReplayControls";
import StackPanel from "./components/StackPanel";
import StepCanvas from "./components/StepCanvas";
import StepVariablePanel from "./components/StepVariablePanel";
import type { AnyTraceResponse, StepTraceResponse, TraceResponse } from "./types";

const SAMPLE_CODE: Record<string, string> = {
  python: `def fib(n):
    if n <= 1:
        return n
    left = fib(n - 1)
    right = fib(n - 2)
    return left + right

result = fib(6)
`,
  java: `public class Solution {
    public static int fib(int n) {
        if (n <= 1) return n;
        return fib(n - 1) + fib(n - 2);
    }
    public static void main(String[] args) {
        System.out.println(fib(6));
    }
}
`,
  cpp: `#include <iostream>
using namespace std;

int fib(int n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}

int main() {
    cout << fib(6) << endl;
    return 0;
}
`
};

type Toast = { title: string; message: string; tone: "error" | "success" | "info" };

export default function App() {
  const [language, setLanguage]               = useState<string>("python");
  const [code, setCode]                       = useState(SAMPLE_CODE.python);
  const [trace, setTrace]                     = useState<TraceResponse | null>(null);
  const [stepTrace, setStepTrace]             = useState<StepTraceResponse | null>(null);
  const [currentStep, setCurrentStep]         = useState(0);
  const [playing, setPlaying]                 = useState(false);
  const [speedMs, setSpeedMs]                 = useState(480);
  const [running, setRunning]                 = useState(false);
  const [error, setError]                     = useState<string | null>(null);
  const [toast, setToast]                     = useState<Toast | null>(null);
  const [backendStatus, setBackendStatus]     = useState<"checking"|"online"|"offline">("checking");
  const [syntaxDiagnostics, setSyntaxDiagnostics] = useState<SyntaxDiagnostic[]>([]);
  const [syntaxValidating, setSyntaxValidating]   = useState(false);
  const [recursiveFunctions, setRecursiveFunctions] = useState<string[]>([]);
  const [entrypointPreview, setEntrypointPreview]   = useState<string | null>(null);
  const [expandedIds, setExpandedIds]         = useState<Set<string>>(new Set());
  const [selectedNodeId, setSelectedNodeId]   = useState<string | null>(null);
  const [leftOpen, setLeftOpen]               = useState(true);
  const [rightOpen, setRightOpen]             = useState(true);
  const validationReqId                       = useRef(0);

  const snapshot     = trace?.snapshots[currentStep] ?? null;
  const stepSnapshot = stepTrace?.snapshots[currentStep] ?? null;
  const isStepMode   = stepTrace !== null;

  /* â”€â”€ Stats â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  /* â”€â”€ Stats â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  const stats = useMemo(() => {
    const nodes = snapshot?.tree ?? [];
    return {
      calls:    trace?.recursive_call_stats?.total_calls ?? nodes.length,
      depth:    trace?.recursive_call_stats?.max_depth   ?? nodes.reduce((m, n) => Math.max(m, n.depth), 0),
      returned: nodes.filter((n) => n.status === "returned").length,
      result:   trace?.result == null ? "-" : String(trace.result),
    };
  }, [snapshot, trace]);

  /* â”€â”€ Heat map â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  const heatByNodeId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of trace?.snapshots.slice(0, currentStep + 1) ?? []) {
      if (!s.active_node_id) continue;
      counts.set(s.active_node_id, (counts.get(s.active_node_id) ?? 0) + 1);
    }
    const max = Math.max(1, ...counts.values());
    return new Map([...counts.entries()].map(([id, c]) => [id, c / max]));
  }, [currentStep, trace]);

  /* â”€â”€ Auto-play â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  useEffect(() => {
    const totalSteps = isStepMode
      ? (stepTrace?.snapshots.length ?? 0)
      : (trace?.snapshots.length ?? 0);
    if (!playing || !totalSteps) return;
    const id = window.setInterval(() => {
      setCurrentStep((step) => {
        const next = step + 1;
        if (next >= totalSteps) { setPlaying(false); return step; }
        return next;
      });
    }, speedMs);
    return () => window.clearInterval(id);
  }, [playing, speedMs, trace, stepTrace, isStepMode]);

  /* â”€â”€ Auto-expand active path â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  useEffect(() => {
    if (!snapshot?.execution_path.length) return;
    setExpandedIds((prev) => {
      const next = new Set(prev);
      snapshot.execution_path.forEach((id) => next.add(id));
      return next;
    });
  }, [snapshot]);

  /* â”€â”€ Boot â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  useEffect(() => { void refreshHealth(); }, []);

  /* â”€â”€ Toast timer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), toast.tone === "error" ? 8000 : 3800);
    return () => window.clearTimeout(id);
  }, [toast]);

  /* â”€â”€ Live syntax validation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  useEffect(() => {
    const reqId = ++validationReqId.current;
    setSyntaxValidating(true);
    const id = window.setTimeout(async () => {
      try {
        const res = await validateSyntax(code, language);
        if (validationReqId.current !== reqId) return;
        setSyntaxDiagnostics(res.valid ? [] : res.diagnostics);
        setRecursiveFunctions(res.recursive_functions ?? []);
        setEntrypointPreview(res.entrypoint_preview ?? null);
        setBackendStatus("online");
      } catch (err) {
        if (validationReqId.current !== reqId) return;
        if (err instanceof ApiError && !err.status) setBackendStatus("offline");
      } finally {
        if (validationReqId.current === reqId) setSyntaxValidating(false);
      }
    }, 350);
    return () => window.clearTimeout(id);
  }, [code, language]);

  /* â”€â”€ Handlers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  async function refreshHealth() {
    setBackendStatus("checking");
    try {
      const h = await checkBackendHealth();
      setBackendStatus("online");
      setToast({ title: "Backend online", message: `${h.service ?? "FastAPI"} is ready`, tone: "success" });
    } catch (err) {
      setBackendStatus("offline");
      setToast({ title: "Backend offline", message: formatError(err), tone: "error" });
    }
  }

  function formatError(err: unknown) {
    if (err instanceof ApiError) return `${err.status ? `HTTP ${err.status}: ` : ""}${err.message}`;
    return err instanceof Error ? err.message : "Unknown error";
  }

  async function runTrace() {
    setRunning(true);
    setPlaying(false);
    setError(null);
    setSelectedNodeId(null);
    try {
      const validation = await validateSyntax(code, language);
      if (!validation.valid) {
        setSyntaxDiagnostics(validation.diagnostics);
        throw new Error(validation.diagnostics[0]?.message ?? "Syntax validation failed");
      }

      setRunning(true);
      const response = await traceRecursion({
        code,
        language,
        max_steps: 800,
        max_snapshots: 800,
        max_recursion_depth: 80,
        timeout_seconds: 4,
      });

      setBackendStatus("online");
      const anyResponse = response as AnyTraceResponse;

      if (anyResponse.mode === "step") {
        // Step mode — general code (loops, BFS, etc.)
        const sr = anyResponse as StepTraceResponse;
        setStepTrace(sr);
        setTrace(null);
        setCurrentStep(0);
        setToast({
          title: "Step trace complete",
          message: `${sr.total_steps} steps${sr.graph_detected ? " - graph detected" : ""}${sr.truncated ? " (truncated)" : ""}`,
          tone: "success",
        });
      } else {
        // Recursion mode — existing tree view
        const rr = anyResponse as TraceResponse;
        setTrace(rr);
        setStepTrace(null);
        setRecursiveFunctions(rr.recursive_functions ?? []);
        setEntrypointPreview(rr.entrypoint_preview ?? null);
        setCurrentStep(0);
        setExpandedIds(new Set(
          rr.snapshots[0]?.tree.filter((n) => !n.parent_id).map((n) => n.id) ?? []
        ));
        setToast({
          title: "Trace complete",
          message: `${rr.snapshots.length} steps - ${rr.recursive_functions.join(", ")}`,
          tone: "success",
        });
      }
    } catch (err) {
      const msg = formatError(err);
      if (err instanceof ApiError && !err.status) setBackendStatus("offline");
      setError(msg);
      setToast({ title: "Trace failed", message: msg, tone: "error" });
    } finally {
      setRunning(false);
    }
  }

  function toggleNode(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  /* â”€â”€ Render â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  return (
    <div style={{ display: "flex", height: "100vh", overflow: "hidden", background: "var(--bg-base)" }}>

      {/* ── Left panel + toggle strip ── */}
      <div style={{ display: "flex", flexShrink: 0, position: "relative" }}>
        {/* panel */}
        <div style={{
          width: leftOpen ? 340 : 0,
          overflow: "hidden",
          transition: "width 260ms cubic-bezier(.4,0,.2,1)",
          flexShrink: 0,
        }}>
          <div style={{ width: 340, height: "100%" }}>
            <CodePanel
              code={code}
              language={language}
              running={running}
              apiBase={getApiBase()}
              backendStatus={backendStatus}
              syntaxDiagnostics={syntaxDiagnostics}
              syntaxValidating={syntaxValidating}
              recursiveFunctions={recursiveFunctions}
              entrypointPreview={entrypointPreview}
              onCodeChange={setCode}
              onLanguageChange={(lang) => {
                setLanguage(lang);
                setCode(SAMPLE_CODE[lang]);
                setTrace(null);
                setExpandedIds(new Set());
                setSelectedNodeId(null);
              }}
              onRun={runTrace}
              onHealthCheck={refreshHealth}
              onLoadSample={() => setCode(SAMPLE_CODE[language])}
            />
          </div>
        </div>
        {/* toggle strip */}
        <button
          type="button"
          onClick={() => setLeftOpen((v) => !v)}
          title={leftOpen ? "Collapse code panel" : "Expand code panel"}
          style={{
            position: "relative",
            zIndex: 20,
            width: 18,
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg-panel)",
            border: "none",
            borderRight: "1px solid rgba(255,255,255,0.07)",
            cursor: "pointer",
            color: "rgba(255,255,255,0.25)",
            transition: "color 150ms, background 150ms",
            flexShrink: 0,
          }}
          onMouseEnter={e => { e.currentTarget.style.color = "rgba(255,255,255,0.7)"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
          onMouseLeave={e => { e.currentTarget.style.color = "rgba(255,255,255,0.25)"; e.currentTarget.style.background = "var(--bg-panel)"; }}
        >
          {leftOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
        </button>
      </div>

      {/* Center: canvas */}
      <main style={{ position: "relative", flex: 1, minWidth: 0, overflow: "hidden" }}>

        {/* Floating playback bar */}
        <ReplayControls
          snapshot={snapshot}
          currentStep={currentStep}
          totalSteps={isStepMode ? (stepTrace?.snapshots.length ?? 0) : (trace?.snapshots.length ?? 0)}
          playing={playing}
          speedMs={speedMs}
          onPlayToggle={() => setPlaying((v) => !v)}
          onReset={() => { setCurrentStep(0); setPlaying(false); }}
          onStepChange={(s) => { setCurrentStep(s); setPlaying(false); }}
          onSpeedChange={setSpeedMs}
        />

        {/* Canvas fills remaining space */}
        <div style={{ position: "absolute", inset: 0 }}>
          {isStepMode && stepTrace ? (
            <StepCanvas
              stepTrace={stepTrace}
              snapshot={stepSnapshot}
              currentStep={currentStep}
            />
          ) : (
            <FlowCanvas
              snapshot={snapshot}
              expandedIds={expandedIds}
              selectedNodeId={selectedNodeId}
              heatByNodeId={heatByNodeId}
              onToggleNode={toggleNode}
              onSelectNode={setSelectedNodeId}
            />
          )}
        </div>

        {/* DP Memo Cache overlay — only in recursion mode */}
        {!isStepMode && <DPTableWidget snapshot={snapshot} />}

        {/* â”€â”€ Stat pills â€“ bottom left â”€â”€ */}
        <div
          style={{
            position: "absolute",
            bottom: 16,
            left: 16,
            zIndex: 10,
            display: "flex",
            gap: 6,
          }}
        >
          {([
            ["calls",   stats.calls,    "#63b3ed"],
            ["depth",   stats.depth,    "#9f7aea"],
            ["returns", stats.returned, "#68d391"],
            ["result",  stats.result,   "#f6ad55"],
          ] as [string, string | number, string][]).map(([label, value, color]) => (
            <div
              key={label}
              style={{
                padding: "7px 12px",
                background: "rgba(26,27,42,0.88)",
                border: "1px solid rgba(255,255,255,0.07)",
                borderRadius: 8,
                backdropFilter: "blur(16px)",
                minWidth: 72,
              }}
            >
              <div style={{ fontSize: 9, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--text-3)" }}>
                {label}
              </div>
              <div style={{ fontSize: 15, fontWeight: 600, color, fontFamily: "monospace", marginTop: 2 }}>
                {value}
              </div>
            </div>
          ))}
        </div>

        {/* â”€â”€ Loading overlay â”€â”€ */}
        {running && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 30,
              background: "rgba(20,21,31,0.5)",
              backdropFilter: "blur(4px)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "12px 20px",
                background: "var(--bg-panel)",
                border: "1px solid var(--border-node)",
                borderRadius: 10,
                fontSize: 13,
                color: "var(--text-2)",
                boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
              }}
            >
              <Loader2 size={16} color="#63b3ed" style={{ animation: "spin 1s linear infinite" }} />
              Executing trace...
            </div>
          </div>
        )}

        {/* â”€â”€ Error banner â”€â”€ */}
        {error && !running && (
          <div
            style={{
              position: "absolute",
              top: 80,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 25,
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "10px 14px",
              background: "rgba(26,10,10,0.95)",
              border: "1px solid rgba(252,129,129,0.25)",
              borderRadius: 10,
              maxWidth: 500,
              fontSize: 12,
              color: "#fca5a5",
              boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
              backdropFilter: "blur(12px)",
            }}
          >
            <AlertTriangle size={14} style={{ marginTop: 1, flexShrink: 0, color: "#f87171" }} />
            <div style={{ lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{error}</div>
            <button
              type="button"
              onClick={() => setError(null)}
              style={{
                marginLeft: 8,
                background: "none",
                border: "none",
                color: "#f87171",
                cursor: "pointer",
                padding: 0,
              }}
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* â”€â”€ Toast â”€â”€ */}
        {toast && (
          <div
            style={{
              position: "absolute",
              top: 80,
              right: 16,
              zIndex: 30,
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "10px 14px",
              background: toast.tone === "error"
                ? "rgba(26,10,10,0.95)"
                : toast.tone === "success"
                ? "rgba(10,26,15,0.95)"
                : "rgba(10,15,26,0.95)",
              border: `1px solid ${
                toast.tone === "error"   ? "rgba(252,129,129,0.2)"
                : toast.tone === "success" ? "rgba(104,211,145,0.2)"
                : "rgba(99,179,237,0.2)"
              }`,
              borderRadius: 10,
              maxWidth: 340,
              fontSize: 12,
              color: toast.tone === "error" ? "#fca5a5" : toast.tone === "success" ? "#9ae6b4" : "#90cdf4",
              boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
              backdropFilter: "blur(12px)",
            }}
          >
            {toast.tone === "success" ? (
              <CheckCircle2 size={14} style={{ marginTop: 1, flexShrink: 0 }} />
            ) : toast.tone === "error" ? (
              <AlertTriangle size={14} style={{ marginTop: 1, flexShrink: 0 }} />
            ) : (
              <Loader2 size={14} style={{ marginTop: 1, flexShrink: 0, animation: "spin 1s linear infinite" }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600, marginBottom: 2 }}>{toast.title}</div>
              <div style={{ opacity: 0.85, lineHeight: 1.5 }}>{toast.message}</div>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              style={{ marginLeft: 8, background: "none", border: "none", color: "inherit", cursor: "pointer", opacity: 0.7, padding: 0 }}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <style>{`@keyframes spin { from { transform:rotate(0deg); } to { transform:rotate(360deg); } }`}</style>
      </main>

      {/* ── Right panel + toggle strip ── */}
      <div style={{ display: "flex", flexShrink: 0 }}>
        {/* toggle strip */}
        <button
          type="button"
          onClick={() => setRightOpen((v) => !v)}
          title={rightOpen ? "Collapse stack panel" : "Expand stack panel"}
          style={{
            width: 18,
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "var(--bg-panel)",
            border: "none",
            borderLeft: "1px solid rgba(255,255,255,0.07)",
            cursor: "pointer",
            color: "rgba(255,255,255,0.25)",
            transition: "color 150ms, background 150ms",
            flexShrink: 0,
            zIndex: 20,
          }}
          onMouseEnter={e => { e.currentTarget.style.color = "rgba(255,255,255,0.7)"; e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
          onMouseLeave={e => { e.currentTarget.style.color = "rgba(255,255,255,0.25)"; e.currentTarget.style.background = "var(--bg-panel)"; }}
        >
          {rightOpen ? <ChevronRight size={12} /> : <ChevronLeft size={12} />}
        </button>
        {/* panel */}
        <div style={{
          width: rightOpen ? 280 : 0,
          overflow: "hidden",
          transition: "width 260ms cubic-bezier(.4,0,.2,1)",
          flexShrink: 0,
        }}>
          <div style={{ width: 280, height: "100%" }}>
            {isStepMode && stepTrace ? (
              <StepVariablePanel
                snapshot={stepSnapshot}
                sourceLines={stepTrace.source_lines}
                currentLine={stepSnapshot?.line ?? 0}
              />
            ) : (
              <StackPanel
                snapshot={snapshot}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

async function hashSource(source: string) {
  const data = new TextEncoder().encode(source);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

