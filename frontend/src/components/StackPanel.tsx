import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, Database, Layers } from "lucide-react";
import type { CallNode, TraceSnapshot } from "../types";

interface StackPanelProps {
  snapshot: TraceSnapshot | null;
  selectedNodeId: string | null;
  onSelectNode: (id: string | null) => void;
}

function displayValue(v: unknown): string {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try { return JSON.stringify(v); } catch { return String(v); }
}

function subproblemKey(node: CallNode): string {
  try { return node.function_name + JSON.stringify(node.parameters); }
  catch { return node.function_name + String(node.parameters); }
}

function paramsLabel(node: CallNode): string {
  const entries = Object.entries(node.parameters);
  if (!entries.length) return "()";
  return "(" + entries.map(([k, v]) => `${k}=${displayValue(v)}`).join(", ") + ")";
}

const depthColors = ["#63b3ed", "#9f7aea", "#68d391", "#f6ad55", "#fc8181", "#76e4f7"];

export default function StackPanel(props: StackPanelProps) {
  const allNodes = props.snapshot?.tree ?? [];
  const nodesById = new Map(allNodes.map((n) => [n.id, n]));
  const stackNodes = (props.snapshot?.call_stack ?? [])
    .map((id) => nodesById.get(id))
    .filter(Boolean) as CallNode[];
  const selected = props.selectedNodeId ? nodesById.get(props.selectedNodeId) : null;
  const focusNode = selected ?? stackNodes[stackNodes.length - 1] ?? null;
  const maxDepth = Math.max(1, ...allNodes.map((n) => n.depth));

  /* ── DP Memo Table ─────────────────────────────────────────── */
  // All nodes that have returned — build unique args→result table
  const memoEntries: Array<{ label: string; result: unknown; key: string; count: number }> = [];
  const seenKeys = new Set<string>();
  const callCountMap = new Map<string, number>();
  for (const n of allNodes) {
    const k = subproblemKey(n);
    callCountMap.set(k, (callCountMap.get(k) ?? 0) + 1);
  }
  for (const n of allNodes) {
    if (n.status !== "returned") continue;
    const k = subproblemKey(n);
    if (seenKeys.has(k)) continue;
    seenKeys.add(k);
    memoEntries.push({
      label: `${n.function_name}${paramsLabel(n)}`,
      result: n.return_value,
      key: k,
      count: callCountMap.get(k) ?? 1,
    });
  }
  // Sort by most-repeated first
  memoEntries.sort((a, b) => b.count - a.count);

  // DP stats
  const totalCalls = allNodes.length;
  const uniqueSubproblems = new Set(allNodes.map(subproblemKey)).size;
  const repeatedCalls = totalCalls - uniqueSubproblems;
  const hasDPPattern = repeatedCalls > 0;

  return (
    <aside
      style={{
        display: "flex",
        flexDirection: "column",
        width: 280,
        minWidth: 240,
        flexShrink: 0,
        borderLeft: "1px solid rgba(255,255,255,0.08)",
        background: "var(--bg-panel)",
        height: "100%",
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div style={{ padding: "18px 16px 14px", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Layers size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>Call Stack</span>
          <span style={{ marginLeft: "auto", fontSize: 11, fontFamily: "monospace", color: "var(--text-3)" }}>
            {stackNodes.length} frame{stackNodes.length !== 1 ? "s" : ""}
          </span>
        </div>

        {/* Depth bar */}
        <div style={{ marginTop: 12, height: 3, borderRadius: 999, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
          <motion.div
            style={{ height: "100%", borderRadius: 999, background: "linear-gradient(90deg, var(--accent), var(--accent-green))" }}
            initial={false}
            animate={{ width: `${((focusNode?.depth ?? 0) + 1) / (maxDepth + 1) * 100}%` }}
            transition={{ type: "spring", stiffness: 200, damping: 28 }}
          />
        </div>
        <div style={{ marginTop: 5, display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-3)", fontFamily: "monospace" }}>
          <span>depth {focusNode?.depth ?? 0}</span>
          <span>max {maxDepth}</span>
        </div>
      </div>

      {/* Scrollable body */}
      <div style={{ flex: 1, overflowY: "auto", padding: "10px 12px" }}>

        {/* Stack frames */}
        {stackNodes.length === 0 ? (
          <div style={{ marginTop: 20, textAlign: "center", fontSize: 12, color: "var(--text-3)", lineHeight: 1.7 }}>
            <Layers size={24} color="var(--text-3)" style={{ margin: "0 auto 8px" }} />
            Run a trace to see<br />the call stack
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <AnimatePresence initial={false}>
              {[...stackNodes].reverse().map((node) => {
                const isActive   = node.id === props.snapshot?.active_node_id;
                const isSelected = node.id === props.selectedNodeId;
                const accent     = depthColors[node.depth % depthColors.length];
                return (
                  <motion.button
                    key={node.id}
                    type="button"
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6, scale: 0.95 }}
                    transition={{ duration: 0.18 }}
                    onClick={() => props.onSelectNode(isSelected ? null : node.id)}
                    style={{
                      display: "flex", alignItems: "center", gap: 8,
                      padding: "8px 10px",
                      background: isActive  ? "rgba(99,179,237,0.08)"
                                : isSelected ? "rgba(246,173,85,0.07)"
                                : "rgba(255,255,255,0.025)",
                      border: `1px solid ${
                        isActive   ? "rgba(99,179,237,0.35)"
                        : isSelected ? "rgba(246,173,85,0.3)"
                        : "rgba(255,255,255,0.08)"
                      }`,
                      borderRadius: 7,
                      cursor: "pointer",
                      textAlign: "left",
                      transition: "background 150ms, border-color 150ms",
                      borderLeft: `3px solid ${accent}`,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 500, color: isActive ? "#90cdf4" : "var(--text-1)", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {node.function_name}
                      </div>
                      <div style={{ fontSize: 10, color: "var(--text-3)", fontFamily: "monospace", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {Object.entries(node.parameters).map(([k, v]) => `${k}=${displayValue(v)}`).join(", ") || "()"}
                      </div>
                    </div>
                    <span style={{ fontSize: 10, color: "var(--text-3)", fontFamily: "monospace", flexShrink: 0 }}>d{node.depth}</span>
                    {isActive && (
                      <span className="pulse-dot" style={{ width: 6, height: 6, borderRadius: "50%", background: "#63b3ed", flexShrink: 0 }} />
                    )}
                  </motion.button>
                );
              })}
            </AnimatePresence>
            {stackNodes.length > 1 && (
              <div style={{ display: "flex", justifyContent: "center", padding: "4px 0" }}>
                <ArrowDown size={12} color="var(--text-3)" />
              </div>
            )}
          </div>
        )}

        {/* Variables section */}
        {focusNode && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
            <div style={{ fontSize: 10, letterSpacing: "0.07em", textTransform: "uppercase", color: "var(--text-3)", marginBottom: 8 }}>
              Variables - {focusNode.function_name}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {[...focusNode.changed_locals, ...focusNode.changed_globals].map((change) => (
                <div
                  key={`${change.scope}-${change.name}`}
                  style={{
                    padding: "6px 9px",
                    background: change.scope === "global" ? "rgba(246,173,85,0.05)" : "rgba(99,179,237,0.05)",
                    border: `1px solid ${change.scope === "global" ? "rgba(246,173,85,0.15)" : "rgba(99,179,237,0.12)"}`,
                    borderRadius: 6,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: 12, fontFamily: "monospace", color: "var(--text-1)" }}>{change.name}</span>
                    <span style={{ fontSize: 9, color: "var(--text-3)", letterSpacing: "0.05em", textTransform: "uppercase" }}>{change.scope}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2, fontSize: 11, fontFamily: "monospace" }}>
                    {change.before !== null && (
                      <>
                        <span style={{ color: "var(--text-3)", textDecoration: "line-through" }}>{displayValue(change.before)}</span>
                        <span style={{ color: "var(--text-3)" }}>-&gt;</span>
                      </>
                    )}
                    <span style={{ color: change.scope === "global" ? "#f6ad55" : "#90cdf4" }}>{displayValue(change.after)}</span>
                  </div>
                </div>
              ))}

              {focusNode.return_value !== null && focusNode.return_value !== undefined && (
                <div style={{ padding: "6px 9px", background: "rgba(104,211,145,0.05)", border: "1px solid rgba(104,211,145,0.18)", borderRadius: 6 }}>
                  <div style={{ fontSize: 10, color: "#68d391", letterSpacing: "0.05em", textTransform: "uppercase", marginBottom: 2 }}>return</div>
                  <div style={{ fontSize: 13, fontFamily: "monospace", color: "#9ae6b4" }}>{displayValue(focusNode.return_value)}</div>
                </div>
              )}

              {focusNode.changed_locals.length === 0 && focusNode.changed_globals.length === 0 && focusNode.return_value === null && (
                <div style={{ fontSize: 11, color: "var(--text-3)", textAlign: "center", padding: "8px 0" }}>No variable changes</div>
              )}
            </div>
          </div>
        )}

        {/* DP Subproblems Section */}
        {totalCalls > 0 && (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
            {/* Header */}
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
              <Database size={12} color={hasDPPattern ? "#f6ad55" : "var(--text-3)"} />
              <span style={{ fontSize: 10, letterSpacing: "0.07em", textTransform: "uppercase", color: hasDPPattern ? "#f6ad55" : "var(--text-3)" }}>
                DP Subproblems
              </span>
            </div>

            {/* Stats pills */}
            <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
              <div style={{ flex: 1, padding: "6px 8px", background: "rgba(99,179,237,0.06)", border: "1px solid rgba(99,179,237,0.15)", borderRadius: 7, textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#63b3ed", fontFamily: "monospace" }}>{totalCalls}</div>
                <div style={{ fontSize: 9, color: "var(--text-3)", marginTop: 2, letterSpacing: "0.05em" }}>TOTAL CALLS</div>
              </div>
              <div style={{ flex: 1, padding: "6px 8px", background: "rgba(159,122,234,0.06)", border: "1px solid rgba(159,122,234,0.15)", borderRadius: 7, textAlign: "center" }}>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#9f7aea", fontFamily: "monospace" }}>{uniqueSubproblems}</div>
                <div style={{ fontSize: 9, color: "var(--text-3)", marginTop: 2, letterSpacing: "0.05em" }}>UNIQUE</div>
              </div>
              {hasDPPattern && (
                <div style={{ flex: 1, padding: "6px 8px", background: "rgba(246,173,85,0.06)", border: "1px solid rgba(246,173,85,0.15)", borderRadius: 7, textAlign: "center" }}>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#f6ad55", fontFamily: "monospace" }}>{repeatedCalls}</div>
                  <div style={{ fontSize: 9, color: "var(--text-3)", marginTop: 2, letterSpacing: "0.05em" }}>REPEATED</div>
                </div>
              )}
            </div>

            {/* DP insight message */}
            {hasDPPattern && (
              <div style={{
                padding: "8px 10px",
                background: "rgba(246,173,85,0.06)",
                border: "1px solid rgba(246,173,85,0.2)",
                borderRadius: 8,
                fontSize: 11,
                color: "#fcd34d",
                lineHeight: 1.55,
                marginBottom: 10,
              }}>
                <strong>Overlapping subproblems detected!</strong><br />
                <span style={{ color: "var(--text-2)" }}>
                  {repeatedCalls} calls are redundant. Memoization would reduce {totalCalls} calls to {uniqueSubproblems}.
                </span>
              </div>
            )}

            {/* Live Memo Table */}
            {memoEntries.length > 0 && (
              <>
                <div style={{ fontSize: 10, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-3)", marginBottom: 6 }}>
                  Solved so far
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <AnimatePresence initial={false}>
                    {memoEntries.map((entry) => (
                      <motion.div
                        key={entry.key}
                        initial={{ opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "5px 9px",
                          background: entry.count > 1
                            ? "rgba(246,173,85,0.06)"
                            : "rgba(104,211,145,0.04)",
                          border: `1px solid ${entry.count > 1 ? "rgba(246,173,85,0.15)" : "rgba(104,211,145,0.12)"}`,
                          borderRadius: 6,
                          gap: 6,
                        }}
                      >
                        <span style={{ fontSize: 11, fontFamily: "monospace", color: entry.count > 1 ? "#fcd34d" : "#9ae6b4", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {entry.label}
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 700, fontFamily: "monospace", color: entry.count > 1 ? "#f6ad55" : "#4ade80", flexShrink: 0 }}>
                          {displayValue(entry.result)}
                        </span>
                        {entry.count > 1 && (
                          <span style={{ fontSize: 9, color: "#fb923c", background: "rgba(251,146,60,0.12)", border: "1px solid rgba(251,146,60,0.25)", borderRadius: 3, padding: "1px 4px", flexShrink: 0 }}>
                            x{entry.count}
                          </span>
                        )}
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              </>
            )}

            {memoEntries.length === 0 && totalCalls > 0 && (
              <div style={{ fontSize: 11, color: "var(--text-3)", textAlign: "center", padding: "6px 0" }}>
                Waiting for first return...
              </div>
            )}
          </div>
        )}

      </div>
    </aside>
  );
}
