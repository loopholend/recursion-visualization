"""
Shared trace-event parser for Java and C++ language tracers.

Both languages emit events on stderr in this format:
  __rv_call__ funcname param1=val1|param2=val2
  __rv_ret__  funcname returnvalue
"""
from __future__ import annotations

import json
import re
import uuid
from typing import Any

from .models import CallNode, TraceResponse, TraceSnapshot, VariableChange


def _try_parse(raw: str) -> Any:
    """Best-effort JSON parse of a value string."""
    if raw in ("null", "None"):
        return None
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, ValueError):
        return raw


def _snapshot(
    nodes: dict[str, CallNode],
    call_stack: list[str],
    execution_path: list[str],
    active_id: str | None,
    step: int,
    event: str,
    message: str,
) -> TraceSnapshot:
    return TraceSnapshot(
        step=step,
        event=event,  # type: ignore[arg-type]
        active_node_id=active_id,
        call_stack=list(call_stack),
        execution_path=list(execution_path),
        tree=list(nodes.values()),
        message=message,
    )


def parse_trace_output(
    stderr_output: str,
    max_snapshots: int = 800,
) -> TraceResponse:
    """
    Parse '__rv_call__ / __rv_ret__' events from stderr into a TraceResponse.
    """
    nodes: dict[str, CallNode] = {}
    call_stack: list[str] = []       # stack of node IDs (current call chain)
    snapshots: list[TraceSnapshot] = []
    step = 0
    final_result: Any = None
    recursive_funcs: list[str] = []
    seen_funcs: set[str] = set()

    lines = stderr_output.splitlines()

    for raw_line in lines:
        line = raw_line.strip()
        if not line.startswith("__rv_"):
            continue
        if len(snapshots) >= max_snapshots:
            break

        parts = line.split(" ", 2)
        event_type = parts[0]

        # ── CALL ────────────────────────────────────────────────
        if event_type == "__rv_call__" and len(parts) >= 2:
            func_name = parts[1]
            params: dict[str, Any] = {}
            if len(parts) == 3:
                for kv in parts[2].split("|"):
                    kv = kv.strip()
                    if "=" in kv:
                        k, v = kv.split("=", 1)
                        params[k.strip()] = _try_parse(v.strip())

            node_id = str(uuid.uuid4())[:12]
            parent_id = call_stack[-1] if call_stack else None
            depth = len(call_stack)

            node = CallNode(
                id=node_id,
                parent_id=parent_id,
                function_name=func_name,
                parameters=params,
                depth=depth,
                status="active",
                return_value=None,
                changed_locals=[],
                changed_globals=[],
            )
            nodes[node_id] = node
            call_stack.append(node_id)
            if func_name not in seen_funcs:
                seen_funcs.add(func_name)
                recursive_funcs.append(func_name)

            # execution_path = current ancestor chain (root → active node)
            # This is what FlowCanvas uses to decide which nodes stay visible/open
            execution_path = list(call_stack)

            param_str = ", ".join(f"{k}={v}" for k, v in params.items())
            msg = f"Calling {func_name}({param_str})"
            snapshots.append(_snapshot(nodes, call_stack, execution_path, node_id, step, "call", msg))
            step += 1

        # ── RETURN ──────────────────────────────────────────────
        elif event_type == "__rv_ret__" and len(parts) >= 2:
            func_name = parts[1]
            ret_raw = parts[2].strip() if len(parts) >= 3 else "None"
            ret_val = _try_parse(ret_raw)

            # Pop the matching call from the stack
            if call_stack:
                node_id = call_stack[-1]
                node = nodes.get(node_id)
                if node and node.function_name == func_name:
                    node.status = "returned"
                    node.return_value = ret_val
                    final_result = ret_val
                    call_stack.pop()
                    # After return, execution_path = remaining call chain
                    execution_path = list(call_stack)

                    msg = f"Return {func_name} -> {ret_val}"
                    snapshots.append(_snapshot(nodes, call_stack, execution_path, node_id, step, "return", msg))
                    step += 1

    # If stack is non-empty (e.g. crash), mark remaining as returned
    for nid in reversed(call_stack):
        if nid in nodes:
            nodes[nid].status = "returned"

    max_depth = max((n.depth for n in nodes.values()), default=0)
    total_calls = len(nodes)

    # Build entrypoint preview from root node
    roots = [n for n in nodes.values() if n.parent_id is None]
    entrypoint_preview: str | None = None
    if roots:
        r = roots[0]
        param_str = ", ".join(f"{k}={v}" for k, v in r.parameters.items())
        entrypoint_preview = f"{r.function_name}({param_str})"

    return TraceResponse(
        function_name=recursive_funcs[0] if recursive_funcs else "unknown",
        result=final_result,
        snapshots=snapshots,
        final_tree=list(nodes.values()),
        recursive_functions=recursive_funcs,
        entrypoint_preview=entrypoint_preview,
        recursive_call_stats={
            "total_calls": total_calls,
            "max_depth": max_depth,
        },
    )
