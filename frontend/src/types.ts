export type TraceEvent = "call" | "line" | "return" | "exception";
export type NodeStatus = "active" | "returned" | "pending";
export type VariableScope = "local" | "global";

export interface VariableChange {
  name: string;
  before: unknown;
  after: unknown;
  scope: VariableScope;
}

export interface CallNode {
  id: string;
  parent_id: string | null;
  function_name: string;
  parameters: Record<string, unknown>;
  depth: number;
  status: NodeStatus;
  return_value: unknown;
  changed_locals: VariableChange[];
  changed_globals: VariableChange[];
}

export interface TraceSnapshot {
  step: number;
  event: TraceEvent;
  active_node_id: string | null;
  call_stack: string[];
  execution_path: string[];
  tree: CallNode[];
  message: string | null;
}

export interface TraceResponse {
  mode: "recursion";
  function_name: string;
  result: unknown;
  snapshots: TraceSnapshot[];
  final_tree: CallNode[];
  recursive_functions: string[];
  entrypoint_preview: string | null;
  recursive_call_stats: {
    call_counts?: Record<string, number>;
    total_calls?: number;
    max_depth?: number;
    duration_ms?: number;
    stdout?: string[];
    call_graph?: Record<string, string[]>;
  };
}

export interface TraceRequest {
  code: string;
  language?: string;
  function_name?: string;
  args?: unknown[];
  kwargs?: Record<string, unknown>;
  max_steps: number;
  max_snapshots?: number;
  max_recursion_depth?: number;
  timeout_seconds: number;
}

// ── Step-mode types ──────────────────────────────────────────────────────────

/** A serialized Python value from the step tracer */
export type SerializedValue =
  | null | boolean | number | string
  | { __t: "list" | "tuple"; v: SerializedValue[]; len: number }
  | { __t: "dict";  v: Record<string, SerializedValue>; len: number }
  | { __t: "set";   v: SerializedValue[]; len: number }
  | { __t: "deque"; v: SerializedValue[]; len: number };

export interface StepSnapshot {
  step: number;
  line: number;
  event: "line" | "call" | "return";
  vars: Record<string, SerializedValue>;
  changed: string[];
  source_line: string;
}

export interface GraphData {
  name: string;
  adj: Record<string, string[]>;
}

export interface StepTraceResponse {
  mode: "step";
  snapshots: StepSnapshot[];
  source_lines: string[];
  final_vars: Record<string, SerializedValue>;
  total_steps: number;
  truncated: boolean;
  error: string | null;
  graph_detected: boolean;
  graph_data: GraphData | null;
}

export type AnyTraceResponse = TraceResponse | StepTraceResponse;
