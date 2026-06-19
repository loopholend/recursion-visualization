"""
General-purpose step tracer using sys.settrace().
Captures execution state at every line for any Python code -
loops, if/else, function calls, data structure mutations, BFS, etc.
"""
from __future__ import annotations

import ast
import json
import sys
from collections import deque
from typing import Any

_MAX_STEPS   = 2000
_MAX_ITEMS   = 60
_MAX_STR     = 150
_MAX_DEPTH   = 4
_FILENAME    = "<step_tracer>"

_SKIP_VARS = frozenset([
    "__builtins__", "__name__", "__doc__", "__package__",
    "__loader__", "__spec__", "__file__", "__cached__",
    "In", "Out", "get_ipython", "exit", "quit",
])


# ── Safe serialization ─────────────────────────────────────────────────────────

def _type_tag(val: Any) -> str:
    if val is None:                       return "none"
    if isinstance(val, bool):             return "bool"
    if isinstance(val, int):              return "int"
    if isinstance(val, float):            return "float"
    if isinstance(val, str):              return "str"
    if isinstance(val, deque):            return "deque"
    if isinstance(val, list):             return "list"
    if isinstance(val, tuple):            return "tuple"
    if isinstance(val, (set, frozenset)): return "set"
    if isinstance(val, dict):             return "dict"
    return type(val).__name__


def _ser(val: Any, d: int = 0) -> Any:
    """Recursively serialize a value to a JSON-safe structure."""
    if d > _MAX_DEPTH:
        return f"<{type(val).__name__}>"

    if val is None:         return None
    if isinstance(val, bool):  return val
    if isinstance(val, int):   return val
    if isinstance(val, float):
        if val != val:         return "NaN"
        if val == float("inf"): return "Inf"
        if val == float("-inf"): return "-Inf"
        return round(val, 8)
    if isinstance(val, str):
        return val[:_MAX_STR]

    if isinstance(val, deque):
        items = [_ser(x, d + 1) for x in list(val)[:_MAX_ITEMS]]
        return {"__t": "deque", "v": items, "len": len(val)}

    if isinstance(val, (list, tuple)):
        tag = "list" if isinstance(val, list) else "tuple"
        items = [_ser(x, d + 1) for x in val[:_MAX_ITEMS]]
        return {"__t": tag, "v": items, "len": len(val)}

    if isinstance(val, (set, frozenset)):
        try:
            items = sorted([_ser(x, d + 1) for x in list(val)[:_MAX_ITEMS]],
                           key=lambda x: str(x))
        except Exception:
            items = [_ser(x, d + 1) for x in list(val)[:_MAX_ITEMS]]
        return {"__t": "set", "v": items, "len": len(val)}

    if isinstance(val, dict):
        pairs: dict[str, Any] = {}
        for k, v in list(val.items())[:_MAX_ITEMS]:
            try:
                pairs[str(k)] = _ser(v, d + 1)
            except Exception:
                pass
        return {"__t": "dict", "v": pairs, "len": len(val)}

    try:
        return str(val)[:_MAX_STR]
    except Exception:
        return f"<{type(val).__name__}>"


def _snap(frame_locals: dict, frame_globals: dict, user_globals: set[str]) -> dict[str, Any]:
    """Snapshot all relevant variables (locals + user-defined globals)."""
    result: dict[str, Any] = {}
    for k, v in frame_locals.items():
        if k in _SKIP_VARS or (k.startswith("__") and k.endswith("__")):
            continue
        result[k] = _ser(v)
    for k, v in frame_globals.items():
        if k in _SKIP_VARS or (k.startswith("__") and k.endswith("__")):
            continue
        if k in frame_locals:
            continue
        if k in user_globals:
            result[k] = _ser(v)
    return result


def _changed(prev: dict, curr: dict) -> list[str]:
    changed: list[str] = []
    all_keys = set(list(prev.keys()) + list(curr.keys()))
    for k in all_keys:
        if k not in prev or k not in curr:
            changed.append(k)
            continue
        try:
            if json.dumps(prev[k], sort_keys=True) != json.dumps(curr[k], sort_keys=True):
                changed.append(k)
        except Exception:
            if str(prev.get(k)) != str(curr.get(k)):
                changed.append(k)
    return changed


# ── Graph auto-detection ───────────────────────────────────────────────────────

def _detect_graph(vars_snap: dict) -> tuple[bool, dict | None]:
    """
    Detect graph-like variables: dict whose values are lists of ints/strs.
    Returns (detected, {name, adj}) where adj is {node: [neighbor, ...]}.
    """
    for name, val in vars_snap.items():
        if not isinstance(val, dict) or val.get("__t") != "dict":
            continue
        pairs = val.get("v", {})
        if len(pairs) < 2:
            continue
        if all(
            isinstance(v, dict) and v.get("__t") in ("list", "tuple", "set")
            for v in pairs.values()
        ):
            adj: dict[str, list[str]] = {}
            for k, v in pairs.items():
                adj[k] = [str(x) for x in v.get("v", [])
                          if isinstance(x, (int, float, str))]
            return True, {"name": name, "adj": adj}
    return False, None


# ── Source analysis ────────────────────────────────────────────────────────────

def _user_globals(source: str) -> set[str]:
    """Extract names defined at module level (functions, classes, assignments)."""
    names: set[str] = set()
    try:
        tree = ast.parse(source)
        for node in ast.iter_child_nodes(tree):   # only top-level
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                names.add(node.name)
            elif isinstance(node, ast.Assign):
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        names.add(t.id)
            elif isinstance(node, (ast.AugAssign, ast.AnnAssign)):
                target = node.target
                if isinstance(target, ast.Name):
                    names.add(target.id)
            elif isinstance(node, (ast.Import, ast.ImportFrom)):
                for alias in node.names:
                    names.add(alias.asname or alias.name.split(".")[0])
            elif isinstance(node, ast.For) and isinstance(node.target, ast.Name):
                names.add(node.target.id)
    except Exception:
        pass
    return names


# ── Main tracer ────────────────────────────────────────────────────────────────

def trace_steps(source: str, max_steps: int = _MAX_STEPS) -> dict:
    """
    Trace any Python source code step-by-step.

    Returns a dict with:
      mode          : "step"
      snapshots     : list of per-line execution snapshots
      source_lines  : original source split by lines
      final_vars    : variable state at the last step
      total_steps   : number of steps captured
      truncated     : True if max_steps was hit
      error         : exception message if any, else None
      graph_detected: True if a graph-like variable was found
      graph_data    : {name, adj} if graph detected, else None
    """
    src_lines     = source.splitlines()
    user_glob_set = _user_globals(source)

    steps: list[dict] = []
    state = {"prev": {}, "n": 0, "done": False}

    def tracer(frame, event, _arg):
        if state["done"]:
            return None
        if frame.f_code.co_filename != _FILENAME:
            # Still trace into called functions defined in user code
            return tracer
        if event not in ("line", "call", "return"):
            return tracer
        if state["n"] >= max_steps:
            state["done"] = True
            return None

        lineno = frame.f_lineno
        cur    = _snap(frame.f_locals, frame.f_globals, user_glob_set)
        changed = _changed(state["prev"], cur)

        idx = lineno - 1
        src_line = src_lines[idx].strip() if 0 <= idx < len(src_lines) else ""

        steps.append({
            "step":        state["n"],
            "line":        lineno,
            "event":       event,
            "vars":        cur,
            "changed":     changed,
            "source_line": src_line,
        })
        state["prev"] = dict(cur)
        state["n"]   += 1
        return tracer

    ns: dict[str, Any] = {
        "__name__":     "__main__",
        "__builtins__": __builtins__,
    }
    code_obj  = compile(source, _FILENAME, "exec")
    error_msg: str | None = None

    sys.settrace(tracer)
    try:
        exec(code_obj, ns)   # noqa: S102
    except SystemExit:
        pass
    except Exception as exc:
        error_msg = f"{type(exc).__name__}: {exc}"
    finally:
        sys.settrace(None)

    truncated  = state["n"] >= max_steps
    final_vars = steps[-1]["vars"] if steps else {}
    graph_det, graph_data = _detect_graph(final_vars)

    return {
        "mode":           "step",
        "snapshots":      steps,
        "source_lines":   src_lines,
        "final_vars":     final_vars,
        "total_steps":    len(steps),
        "truncated":      truncated,
        "error":          error_msg,
        "graph_detected": graph_det,
        "graph_data":     graph_data,
    }
