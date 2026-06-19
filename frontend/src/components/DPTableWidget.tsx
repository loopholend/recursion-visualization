import { useMemo, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Database } from "lucide-react";
import type { TraceSnapshot } from "../types";

interface DPTableWidgetProps {
  snapshot: TraceSnapshot | null;
}

function displayVal(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "string") return v.length > 8 ? v.slice(0, 8) + ".." : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try { const s = JSON.stringify(v); return s.length > 12 ? s.slice(0, 12) + ".." : s; }
  catch { return String(v); }
}

interface MemoEntry {
  key: string;
  value: unknown;
  isNew: boolean;   // just appeared in this snapshot
}

/** Scan all nodes in the tree, extract any dict-like parameter,
 *  accumulate entries across all nodes to build the current memo state. */
function extractMemoState(snapshot: TraceSnapshot | null): {
  paramName: string;
  entries: MemoEntry[];
  isArray: boolean;
} | null {
  if (!snapshot) return null;

  // Find parameters that are object/dict type across all nodes
  const paramCandidates = new Map<string, Map<string, unknown>>();

  for (const node of snapshot.tree) {
    for (const [pname, pval] of Object.entries(node.parameters)) {
      if (pval && typeof pval === "object" && !Array.isArray(pval)) {
        const existing = paramCandidates.get(pname) ?? new Map<string, unknown>();
        for (const [k, v] of Object.entries(pval as Record<string, unknown>)) {
          existing.set(k, v);
        }
        paramCandidates.set(pname, existing);
      }
      // Also handle array params (dp[])
      if (Array.isArray(pval) && pval.length > 0) {
        const existing = paramCandidates.get(pname) ?? new Map<string, unknown>();
        pval.forEach((v, i) => {
          if (v !== null && v !== undefined) existing.set(String(i), v);
        });
        paramCandidates.set(pname, existing);
      }
    }
  }

  if (paramCandidates.size === 0) return null;

  // Pick the param with the most entries (most likely the memo/dp table)
  let bestParam = "";
  let bestSize = 0;
  for (const [name, map] of paramCandidates) {
    if (map.size > bestSize) { bestSize = map.size; bestParam = name; }
  }
  if (!bestParam || bestSize === 0) return null;

  const fullMap = paramCandidates.get(bestParam)!;

  // Determine which entries are "new" (appeared in this step vs prior by finding
  // nodes with fewer entries in the memo param)
  const priorMax = Math.max(
    0,
    ...snapshot.tree
      .filter(n => n.status !== "returned")
      .map(n => {
        const p = n.parameters[bestParam];
        if (p && typeof p === "object" && !Array.isArray(p)) return Object.keys(p).length;
        if (Array.isArray(p)) return p.filter(v => v !== null && v !== undefined).length;
        return 0;
      })
  );

  const entries: MemoEntry[] = [...fullMap.entries()]
    .sort((a, b) => {
      const na = Number(a[0]), nb = Number(b[0]);
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
      return a[0].localeCompare(b[0]);
    })
    .map((([k, v], i) => ({
      key: k,
      value: v,
      isNew: i >= priorMax,
    })));

  const isArray = !isNaN(Number(entries[0]?.key));
  return { paramName: bestParam, entries, isArray };
}

export default function DPTableWidget({ snapshot }: DPTableWidgetProps) {
  const memo = useMemo(() => extractMemoState(snapshot), [snapshot]);
  const prevCountRef = useRef(0);

  if (!memo || memo.entries.length === 0) return null;

  const prevCount = prevCountRef.current;
  prevCountRef.current = memo.entries.length;

  return (
    <div
      style={{
        position: "absolute",
        bottom: 72,
        right: 16,
        zIndex: 25,
        maxWidth: 320,
        minWidth: 200,
        background: "rgba(15,16,26,0.92)",
        border: "1px solid rgba(246,173,85,0.35)",
        borderRadius: 12,
        backdropFilter: "blur(20px)",
        boxShadow: "0 8px 40px rgba(0,0,0,0.6), 0 0 0 1px rgba(246,173,85,0.08)",
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div style={{
        display: "flex", alignItems: "center", gap: 8,
        padding: "10px 14px",
        borderBottom: "1px solid rgba(246,173,85,0.15)",
        background: "rgba(246,173,85,0.05)",
      }}>
        <Database size={13} color="#f6ad55" />
        <span style={{ fontSize: 12, fontWeight: 700, color: "#fcd34d", letterSpacing: "0.04em" }}>
          {memo.paramName.toUpperCase()} CACHE
        </span>
        <span style={{
          marginLeft: "auto",
          fontSize: 10, fontWeight: 600,
          color: "#f6ad55",
          background: "rgba(246,173,85,0.12)",
          border: "1px solid rgba(246,173,85,0.25)",
          borderRadius: 4,
          padding: "1px 6px",
          fontFamily: "monospace",
        }}>
          {memo.entries.length} stored
        </span>
      </div>

      {/* Grid of cells */}
      <div style={{ padding: "10px 12px", display: "flex", flexWrap: "wrap", gap: 5 }}>
        <AnimatePresence initial={false}>
          {memo.entries.map((entry, i) => {
            const isNew = i >= prevCount;
            return (
              <motion.div
                key={entry.key}
                initial={isNew ? { opacity: 0, scale: 0.5 } : false}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: "spring", stiffness: 350, damping: 22, delay: isNew ? 0.05 : 0 }}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  minWidth: 44,
                  padding: "5px 8px",
                  background: isNew
                    ? "rgba(246,173,85,0.2)"
                    : "rgba(255,255,255,0.04)",
                  border: `1px solid ${isNew ? "rgba(246,173,85,0.55)" : "rgba(255,255,255,0.1)"}`,
                  borderRadius: 7,
                  boxShadow: isNew ? "0 0 12px rgba(246,173,85,0.3)" : "none",
                  transition: "background 600ms, border-color 600ms, box-shadow 600ms",
                  position: "relative",
                }}
              >
                {/* Index label */}
                <span style={{
                  fontSize: 9, color: "rgba(255,255,255,0.35)", fontFamily: "monospace",
                  letterSpacing: "0.03em", marginBottom: 2,
                }}>
                  [{entry.key}]
                </span>
                {/* Value */}
                <span style={{
                  fontSize: 13, fontWeight: 700, fontFamily: "monospace",
                  color: isNew ? "#fbbf24" : "#9ae6b4",
                }}>
                  {displayVal(entry.value)}
                </span>
                {/* New flash animation */}
                {isNew && (
                  <motion.div
                    initial={{ opacity: 0.8 }}
                    animate={{ opacity: 0 }}
                    transition={{ duration: 1.2 }}
                    style={{
                      position: "absolute", inset: 0,
                      borderRadius: 7,
                      background: "rgba(246,173,85,0.25)",
                      pointerEvents: "none",
                    }}
                  />
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Fill bar */}
      <div style={{
        padding: "0 12px 10px",
        display: "flex", flexDirection: "column", gap: 4,
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: "rgba(255,255,255,0.25)", fontFamily: "monospace" }}>
          <span>cache entries</span>
          <span>{memo.entries.length}</span>
        </div>
        <div style={{ height: 3, background: "rgba(255,255,255,0.06)", borderRadius: 99, overflow: "hidden" }}>
          <motion.div
            style={{ height: "100%", background: "linear-gradient(90deg, #f6ad55, #fbbf24)", borderRadius: 99 }}
            animate={{ width: `${Math.min(100, memo.entries.length * 12)}%` }}
            transition={{ type: "spring", stiffness: 160, damping: 22 }}
          />
        </div>
      </div>
    </div>
  );
}
