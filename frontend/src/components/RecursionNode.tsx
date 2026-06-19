import { memo } from "react";
import { Handle, Node, NodeProps, Position } from "@xyflow/react";
import type { CallNode } from "../types";

export interface RecursionNodeData extends Record<string, unknown> {
  call: CallNode;
  active: boolean;
  pathHighlighted: boolean;
  selected: boolean;
  expanded: boolean;
  canExpand: boolean;
  collapsedCount: number;
  heat: number;
  branchIndex: number;
  activeDepth: number;
  // DP-awareness
  isRepeat: boolean;     // same args called before
  isCached: boolean;     // already in memo at this step
  callCount: number;     // total times this subproblem appears in the tree
  onToggle: (id: string) => void;
}

export type RecursionFlowNode = Node<RecursionNodeData, "recursionNode">;

function fmt(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (typeof v === "string") return v.length > 12 ? v.slice(0, 12) + "..." : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try { const s = JSON.stringify(v); return s.length > 16 ? s.slice(0, 16) + "..." : s; }
  catch { return String(v); }
}

const DEPTH_COLORS = ["#60a5fa", "#a78bfa", "#34d399", "#fb923c", "#f472b6", "#22d3ee"];
function depthColor(d: number) { return DEPTH_COLORS[d % DEPTH_COLORS.length]; }

function RecursionNodeComponent({ data }: NodeProps<RecursionFlowNode>) {
  const call      = data.call;
  const accent    = data.isCached ? "#f6ad55"        // golden for cached
                  : data.isRepeat ? "#fb923c"        // amber for repeats
                  : depthColor(call.depth);          // normal depth color

  const isActive   = data.active;
  const isReturned = call.status === "returned";
  const isSelected = data.selected;
  const isCached   = data.isCached;
  const isRepeat   = data.isRepeat && !isCached;

  // Build parameter string
  const paramStr = Object.entries(call.parameters)
    .map(([k, v]) => `${k}=${fmt(v)}`)
    .join(", ");

  // Status label
  const statusLabel = isCached  ? "cached"
                    : isActive  ? "executing"
                    : isReturned ? "returned"
                    : "pending";

  const statusColor = isCached  ? "#f6ad55"
                    : isActive  ? "#60a5fa"
                    : isReturned ? "#34d399"
                    : "#4b5563";

  // Card background
  const cardBg = isActive   ? "#0f2040"
               : isCached   ? "#1a1400"
               : isRepeat   ? "#1a0f00"
               : isReturned ? "#0a2018"
               : "#1c1f2e";

  // Border color
  const borderColor = isActive   ? "rgba(96,165,250,0.65)"
                    : isSelected ? "rgba(251,191,36,0.6)"
                    : isCached   ? "rgba(246,173,85,0.55)"
                    : isRepeat   ? "rgba(251,146,60,0.45)"
                    : isReturned ? "rgba(52,211,153,0.3)"
                    : "rgba(255,255,255,0.09)";

  // Box shadow
  const shadow = isActive   ? `0 0 0 1px rgba(96,165,250,0.15), 0 8px 32px rgba(96,165,250,0.22)`
               : isCached   ? `0 0 0 1px rgba(246,173,85,0.1), 0 6px 24px rgba(246,173,85,0.18)`
               : isRepeat   ? `0 0 0 1px rgba(251,146,60,0.08), 0 4px 16px rgba(251,146,60,0.12)`
               : isReturned ? "0 4px 16px rgba(52,211,153,0.1)"
               : "0 2px 12px rgba(0,0,0,0.35)";

  return (
    <>
      <Handle type="target" position={Position.Left}
        style={{ opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: "none", background: "none" }} />

      {/* ── Main card ─────────────────────────────────── */}
      <div
        style={{
          width: 220,
          background: cardBg,
          border: `1.5px solid ${borderColor}`,
          borderLeft: `4px solid ${accent}`,
          borderRadius: 10,
          overflow: "hidden",
          boxShadow: shadow,
          transition: "border-color 200ms ease, box-shadow 200ms ease, background 200ms ease",
          cursor: "default",
          fontFamily: "'Inter', system-ui, sans-serif",
          position: "relative",
        }}
      >
        {/* ── Top row: fn name + status ─── */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "10px 12px 6px 12px", gap: 6,
        }}>
          <div style={{
            fontSize: 13, fontWeight: 700,
            color: isActive ? "#93c5fd" : isCached ? "#fcd34d" : isRepeat ? "#fdba74" : "#e2e8f0",
            letterSpacing: "0.01em",
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            flex: 1,
          }}>
            {call.function_name}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            {/* Call-count badge — show when subproblem appears multiple times */}
            {data.callCount > 1 && (
              <div style={{
                fontSize: 9, fontWeight: 700,
                color: "#fb923c",
                background: "rgba(251,146,60,0.12)",
                border: "1px solid rgba(251,146,60,0.3)",
                borderRadius: 4,
                padding: "1px 5px",
                letterSpacing: "0.03em",
              }}>
                x{data.callCount}
              </div>
            )}

            {/* Status pill */}
            <div style={{
              fontSize: 9, fontWeight: 600,
              color: statusColor,
              background: isActive   ? "rgba(96,165,250,0.12)"
                        : isCached   ? "rgba(246,173,85,0.12)"
                        : isReturned ? "rgba(52,211,153,0.1)"
                        : "rgba(255,255,255,0.04)",
              border: `1px solid ${statusColor}30`,
              borderRadius: 4,
              padding: "2px 5px",
              whiteSpace: "nowrap",
              letterSpacing: "0.03em",
              textTransform: "uppercase",
            }}>
              {statusLabel}
            </div>
          </div>
        </div>

        {/* ── CACHED banner ─── */}
        {isCached && (
          <div style={{
            margin: "0 12px 6px",
            padding: "3px 8px",
            background: "rgba(246,173,85,0.1)",
            border: "1px solid rgba(246,173,85,0.25)",
            borderRadius: 5,
            fontSize: 10,
            fontWeight: 600,
            color: "#fcd34d",
            letterSpacing: "0.06em",
            textAlign: "center",
          }}>
            OVERLAPPING SUBPROBLEM — Already solved!
          </div>
        )}

        {/* ── REPEAT banner (not yet cached/returned) ─── */}
        {isRepeat && !isCached && (
          <div style={{
            margin: "0 12px 6px",
            padding: "3px 8px",
            background: "rgba(251,146,60,0.08)",
            border: "1px solid rgba(251,146,60,0.2)",
            borderRadius: 5,
            fontSize: 10,
            fontWeight: 600,
            color: "#fdba74",
            letterSpacing: "0.06em",
            textAlign: "center",
          }}>
            REPEATED SUBPROBLEM
          </div>
        )}

        {/* ── Parameters row ─── */}
        <div style={{
          padding: "0 12px 8px 12px",
          fontSize: 12,
          fontFamily: "'JetBrains Mono','Fira Code',Consolas,monospace",
          color: isActive ? "#bfdbfe" : isCached ? "#fde68a" : "#64748b",
          whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
        }}>
          ({paramStr || "-"})
        </div>

        {/* ── Divider ─── */}
        <div style={{ height: 1, background: "rgba(255,255,255,0.05)", margin: "0 12px" }} />

        {/* ── Bottom row: depth + return value ─── */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "7px 12px",
          gap: 8,
        }}>
          {/* depth badge */}
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <div style={{
              width: 6, height: 6, borderRadius: "50%",
              background: accent, flexShrink: 0,
              boxShadow: isActive ? `0 0 6px ${accent}` : "none",
            }} />
            <span style={{ fontSize: 11, color: "#374151" }}>
              depth <span style={{ color: accent, fontWeight: 600 }}>{call.depth}</span>
            </span>
          </div>

          {/* return value */}
          {isReturned && call.return_value !== null && call.return_value !== undefined ? (
            <div style={{
              fontSize: 11, fontFamily: "monospace", fontWeight: 700,
              color: isCached ? "#fbbf24" : "#4ade80",
              background: isCached ? "rgba(251,191,36,0.1)" : "rgba(74,222,128,0.1)",
              border: `1px solid ${isCached ? "rgba(251,191,36,0.22)" : "rgba(74,222,128,0.22)"}`,
              borderRadius: 5, padding: "2px 7px",
              maxWidth: 90, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
            }}>
              = {fmt(call.return_value)}
            </div>
          ) : (
            <div style={{ fontSize: 11, color: "#1f2937" }}>
              {isActive ? "..." : ""}
            </div>
          )}
        </div>

        {/* ── Expand / collapse row ─── */}
        {data.canExpand && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); data.onToggle(call.id); }}
            style={{
              width: "100%",
              padding: "5px 12px",
              borderTop: "1px solid rgba(255,255,255,0.05)",
              background: "rgba(255,255,255,0.02)",
              border: "none",
              borderRadius: "0 0 8px 8px",
              cursor: "pointer",
              fontSize: 11,
              color: data.expanded ? "#64748b" : "#60a5fa",
              display: "flex", alignItems: "center", justifyContent: "center", gap: 5,
              transition: "background 150ms, color 150ms",
            }}
            onMouseEnter={e => (e.currentTarget.style.background = "rgba(255,255,255,0.05)")}
            onMouseLeave={e => (e.currentTarget.style.background = "rgba(255,255,255,0.02)")}
          >
            {data.expanded ? (
              <span>▲ collapse subtree</span>
            ) : (
              <span>▼ expand{data.collapsedCount > 0 ? ` (${data.collapsedCount} hidden)` : ""}</span>
            )}
          </button>
        )}

        {/* active pulse top-line */}
        {isActive && (
          <div style={{
            position: "absolute", top: 0, left: 0, right: 0, height: 2,
            background: `linear-gradient(90deg, transparent, ${accent}, transparent)`,
            borderRadius: "10px 10px 0 0",
            animation: "rv-pulse-line 1.8s ease-in-out infinite",
          }} />
        )}

        {/* cached shimmer line */}
        {isCached && (
          <div style={{
            position: "absolute", top: 0, left: 0, right: 0, height: 2,
            background: "linear-gradient(90deg, transparent, #f6ad55, transparent)",
            borderRadius: "10px 10px 0 0",
            animation: "rv-pulse-line 2s ease-in-out infinite",
          }} />
        )}
      </div>

      <Handle type="source" position={Position.Right}
        style={{ opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: "none", background: "none" }} />

      <style>{`
        @keyframes rv-pulse-line {
          0%, 100% { opacity: 0.5; }
          50%       { opacity: 1; }
        }
      `}</style>
    </>
  );
}

export default memo(RecursionNodeComponent);
