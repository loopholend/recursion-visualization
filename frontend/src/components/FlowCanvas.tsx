import { useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Edge,
  MarkerType,
  Node,
  NodeTypes,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from "@xyflow/react";
import type { CallNode, TraceSnapshot } from "../types";
import RecursionNode, { RecursionFlowNode, RecursionNodeData } from "./RecursionNode";

const nodeTypes: NodeTypes = { recursionNode: RecursionNode };

// Card dimensions — must account for tallest possible node (with DP banners)
const NODE_W   = 220;  // matches card width in RecursionNode.tsx
const NODE_H   = 110;  // base card height (no banner)
const NODE_H_BANNER = 170;  // height when CACHED/REPEAT banner is shown
const COL_GAP  = 130;  // horizontal gap between depth columns
const ROW_GAP  = 36;   // vertical gap between sibling nodes

interface FlowCanvasProps {
  snapshot:       TraceSnapshot | null;
  expandedIds:    Set<string>;
  selectedNodeId: string | null;
  heatByNodeId:   Map<string, number>;
  onToggleNode:   (id: string) => void;
  onSelectNode:   (id: string | null) => void;
}

/** Unique key for a subproblem: same function + same args = same subproblem */
function subproblemKey(node: CallNode): string {
  try {
    return node.function_name + JSON.stringify(node.parameters);
  } catch {
    return node.function_name + String(node.parameters);
  }
}

/* ── Helpers ──────────────────────────────────────────────────── */
function buildChildren(nodes: CallNode[]) {
  const map = new Map<string, CallNode[]>();
  for (const n of nodes) {
    if (!n.parent_id) continue;
    const bucket = map.get(n.parent_id) ?? [];
    bucket.push(n);
    map.set(n.parent_id, bucket);
  }
  return map;
}

function selectedAncestors(nodes: CallNode[], sel: string | null): Set<string> {
  if (!sel) return new Set();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path = new Set<string>();
  let cur = byId.get(sel);
  while (cur) { path.add(cur.id); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined; }
  return path;
}

function countDescendants(id: string, children: Map<string, CallNode[]>): number {
  let n = 0;
  const visit = (nid: string) => { for (const c of children.get(nid) ?? []) { n++; visit(c.id); } };
  visit(id);
  return n;
}

function visibleNodes(snapshot: TraceSnapshot, expandedIds: Set<string>): CallNode[] {
  const children    = buildChildren(snapshot.tree);
  const byId        = new Map(snapshot.tree.map((n) => [n.id, n]));
  const roots       = snapshot.tree.filter((n) => !n.parent_id);
  const alwaysOpen  = new Set(snapshot.execution_path);
  const visible: CallNode[] = [];

  const visit = (node: CallNode) => {
    visible.push(node);
    if (expandedIds.has(node.id) || alwaysOpen.has(node.id)) {
      for (const child of children.get(node.id) ?? []) visit(child);
    }
  };
  roots.forEach(visit);

  // guarantee execution path nodes are always present
  for (const id of snapshot.execution_path) {
    const node = byId.get(id);
    if (node && !visible.some((v) => v.id === id)) visible.push(node);
  }
  return visible;
}

/* ── Tree layout (left-to-right, depth → x, lane → y) ───────── */
function layout(
  nodes: CallNode[],
  heightOf: (id: string) => number,
): Map<string, { x: number; y: number }> {
  const children  = buildChildren(nodes);
  const positions = new Map<string, { x: number; y: number }>();
  const roots     = nodes.filter((n) => !n.parent_id);
  let   nextY     = 0;  // running cursor for leaf placement

  const visit = (node: CallNode): { top: number; bot: number } => {
    const kids = children.get(node.id) ?? [];
    const h    = heightOf(node.id);

    if (!kids.length) {
      // Leaf — place at nextY and advance cursor
      const y = nextY;
      nextY  += h + ROW_GAP;
      positions.set(node.id, { x: node.depth * (NODE_W + COL_GAP), y });
      return { top: y, bot: y + h };
    }

    // Internal — place children first, then center self between them
    const childBounds = kids.map(visit);
    const topOfFirst  = childBounds[0].top;
    const botOfLast   = childBounds[childBounds.length - 1].bot;
    const y           = (topOfFirst + botOfLast - h) / 2;
    positions.set(node.id, { x: node.depth * (NODE_W + COL_GAP), y });
    return { top: Math.min(y, topOfFirst), bot: Math.max(y + h, botOfLast) };
  };

  roots.forEach(visit);

  // Normalise so min-y starts at top padding
  const yVals = [...positions.values()].map((p) => p.y);
  const minY  = yVals.length ? Math.min(...yVals) : 0;
  return new Map(
    [...positions.entries()].map(([id, p]) => [id, { x: p.x + 48, y: p.y - minY + 48 }])
  );
}

/* ── Canvas inner (needs ReactFlow context) ──────────────────── */
function CanvasInner(props: FlowCanvasProps) {
  const { fitView } = useReactFlow();

  const graph = useMemo(() => {
    if (!props.snapshot) return { nodes: [] as RecursionFlowNode[], edges: [] as Edge[] };

    const visible    = visibleNodes(props.snapshot, props.expandedIds);
    const visibleIds = new Set(visible.map((n) => n.id));
    const children   = buildChildren(props.snapshot.tree);
    const maxDepth   = props.snapshot.tree.reduce((m, n) => Math.max(m, n.depth), 0);
    const activePath = new Set([
      ...props.snapshot.execution_path,
      ...selectedAncestors(props.snapshot.tree, props.selectedNodeId),
    ]);
    /* ── DP metadata (needed before layout so heights are correct) ── */
    const firstOccurrenceId = new Map<string, string>();
    const callCountByKey    = new Map<string, number>();
    for (const node of props.snapshot.tree) {
      const k = subproblemKey(node);
      callCountByKey.set(k, (callCountByKey.get(k) ?? 0) + 1);
      if (!firstOccurrenceId.has(k)) firstOccurrenceId.set(k, node.id);
    }
    const returnedKeys = new Set(
      props.snapshot.tree.filter(n => n.status === "returned").map(subproblemKey)
    );

    // Per-node height: nodes with DP banners are taller
    const heightOf = (id: string): number => {
      const node  = props.snapshot!.tree.find(n => n.id === id);
      if (!node) return NODE_H;
      const k       = subproblemKey(node);
      const count   = callCountByKey.get(k) ?? 1;
      const firstId = firstOccurrenceId.get(k);
      const isRepeat = count > 1 && firstId !== id;
      return isRepeat ? NODE_H_BANNER : NODE_H;
    };

    const positions = layout(visible, heightOf);

    /* nodes */
    const flowNodes: RecursionFlowNode[] = visible.map((call) => {
      const k          = subproblemKey(call);
      const count      = callCountByKey.get(k) ?? 1;
      const firstId    = firstOccurrenceId.get(k);
      const isRepeat   = count > 1 && firstId !== call.id;
      const isCached   = isRepeat && returnedKeys.has(k);
      return {
        id:       call.id,
        type:     "recursionNode",
        position: positions.get(call.id) ?? { x: 0, y: 0 },
        data: {
          call,
          active:          call.id === props.snapshot?.active_node_id,
          pathHighlighted: activePath.has(call.id),
          selected:        call.id === props.selectedNodeId,
          expanded:        props.expandedIds.has(call.id) || (props.snapshot?.execution_path.includes(call.id) ?? false),
          canExpand:       Boolean(children.get(call.id)?.length),
          collapsedCount:
            props.expandedIds.has(call.id) || (props.snapshot?.execution_path.includes(call.id) ?? false)
              ? 0
              : countDescendants(call.id, children),
          heat:        props.heatByNodeId.get(call.id) ?? 0,
          branchIndex: visible.findIndex((n) => n.id === call.id),
          activeDepth: maxDepth,
          isRepeat,
          isCached,
          callCount:   count,
          onToggle:    props.onToggleNode,
        } satisfies RecursionNodeData,
      };
    });

    /* edges */
    const flowEdges: Edge[] = visible
      .filter((n) => n.parent_id && visibleIds.has(n.parent_id))
      .map((n) => {
        const hot    = activePath.has(n.id) && activePath.has(n.parent_id ?? "");
        const isLive = n.id === props.snapshot?.active_node_id;
        const color  = hot ? "rgba(96,165,250,0.75)" : "rgba(255,255,255,0.08)";
        return {
          id:       `${n.parent_id}-${n.id}`,
          source:   n.parent_id!,
          target:   n.id,
          type:     "bezier",
          animated: isLive,
          style: {
            stroke:      color,
            strokeWidth: hot ? 2 : 1.2,
            transition:  "stroke 220ms ease, stroke-width 220ms ease",
          },
          markerEnd: {
            type:   MarkerType.ArrowClosed,
            color,
            width:  12,
            height: 12,
          },
        };
      });

    /* "Same subproblem" dashed edges: connect repeat nodes back to their first occurrence */
    const dpEdges: Edge[] = [];
    for (const call of visible) {
      const k       = subproblemKey(call);
      const firstId = firstOccurrenceId.get(k);
      // Only draw if this IS a repeat AND the first occurrence is visible (not the same node)
      if (firstId && firstId !== call.id && visibleIds.has(firstId)) {
        dpEdges.push({
          id:       `dp-${firstId}-${call.id}`,
          source:   firstId,
          target:   call.id,
          type:     "bezier",
          animated: false,
          style: {
            stroke:          "rgba(246,173,85,0.55)",
            strokeWidth:     1.8,
            strokeDasharray: "5 4",
          },
          markerEnd: {
            type:   MarkerType.Arrow,
            color:  "rgba(246,173,85,0.55)",
            width:  12,
            height: 12,
          },
        });
      }
    }

    queueMicrotask(() => fitView({ padding: 0.14, duration: 420 }));
    return { nodes: flowNodes, edges: [...flowEdges, ...dpEdges] };
  }, [fitView, props]);

  return (
    <ReactFlow
      nodes={graph.nodes}
      edges={graph.edges}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.06}
      maxZoom={2}
      nodesDraggable={false}
      onNodeClick={(_, node) => props.onSelectNode(node.id)}
      onPaneClick={() => props.onSelectNode(null)}
      proOptions={{ hideAttribution: true }}
      className="rv-canvas"
      nodeOrigin={[0, 0.5]}
    >
      {/* Very subtle dot grid */}
      <Background
        color="rgba(255,255,255,0.03)"
        gap={40}
        size={1.5}
        variant={BackgroundVariant.Dots}
      />
      {/* Controls — bottom-right, styled via CSS */}
      <Controls position="bottom-right" showInteractive={false} />
    </ReactFlow>
  );
}

export default function FlowCanvas(props: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
