from __future__ import annotations

import ast
import inspect
import logging
import math
import multiprocessing as mp
import queue
import sys
import threading
import time
import traceback
from collections.abc import Callable
from types import CodeType, FrameType, FunctionType, ModuleType
from typing import Any

from .models import CallNode, ExecutionNode, TraceRequest, TraceResponse, TraceSnapshot, VariableChange

logger = logging.getLogger("recursion_visualizer.tracer")
USER_FILENAME = "<recursion-visualizer-user-code>"
IGNORED_GLOBAL_NAMES = {
    "__builtins__",
    "__name__",
    "__doc__",
    "__package__",
    "__loader__",
    "__spec__",
    "__annotations__",
}
MAX_SERIALIZE_DEPTH = 5
MAX_COLLECTION_ITEMS = 40
MAX_STRING_LENGTH = 300
TRANSFORMED_CODE_PREVIEW_LINES = 80

# Names injected into the exec namespace for instrumentation hooks
_HOOK_CALL = "__rv_trace_call__"
_HOOK_RETURN = "__rv_trace_return__"
_HOOK_LINE = "__rv_trace_line__"


class TraceExecutionError(RuntimeError):
    pass


class ProgramAnalysis:
    def __init__(
        self,
        function_names: set[str],
        recursive_functions: set[str],
        call_graph: dict[str, set[str]],
        entrypoint_preview: str,
    ) -> None:
        self.function_names = function_names
        self.recursive_functions = recursive_functions
        self.call_graph = call_graph
        self.entrypoint_preview = entrypoint_preview


class FunctionCallCollector(ast.NodeVisitor):
    def __init__(self, function_names: set[str]) -> None:
        self.function_names = function_names
        self.calls: set[str] = set()

    def visit_Call(self, node: ast.Call) -> None:
        name = self._call_name(node.func)
        if name in self.function_names:
            self.calls.add(name)
        self.generic_visit(node)

    def _call_name(self, node: ast.AST) -> str | None:
        if isinstance(node, ast.Name):
            return node.id
        if isinstance(node, ast.Attribute):
            return node.attr
        return None


def analyze_program(tree: ast.Module) -> ProgramAnalysis:
    function_names = {
        node.name
        for node in ast.walk(tree)
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
    }
    call_graph: dict[str, set[str]] = {name: set() for name in function_names}

    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            collector = FunctionCallCollector(function_names)
            for stmt in node.body:
                collector.visit(stmt)
            call_graph[node.name] = collector.calls

    recursive_functions = _recursive_functions(call_graph)
    entrypoint_preview = _entrypoint_preview(tree)
    return ProgramAnalysis(function_names, recursive_functions, call_graph, entrypoint_preview)


def _recursive_functions(call_graph: dict[str, set[str]]) -> set[str]:
    recursive: set[str] = set()

    def reaches(start: str, current: str, visited: set[str]) -> bool:
        for target in call_graph.get(current, set()):
            if target == start:
                return True
            if target in visited:
                continue
            visited.add(target)
            if reaches(start, target, visited):
                return True
        return False

    for name in call_graph:
        if reaches(name, name, set()):
            recursive.add(name)
    return recursive


def _entrypoint_preview(tree: ast.Module) -> str:
    candidates: list[ast.stmt] = []
    for stmt in tree.body:
        if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom)):
            continue
        candidates.append(stmt)

    if not candidates:
        return "No module-level entrypoint detected. Add a call such as result = fn(...)."

    try:
        rendered = "\n".join(ast.unparse(stmt) for stmt in candidates)
    except Exception:
        rendered = "<entrypoint preview unavailable>"
    lines = rendered.splitlines()
    if len(lines) > 12:
        rendered = "\n".join(lines[:12]) + f"\n... {len(lines) - 12} more lines"
    return rendered


class InstrumentationError(RuntimeError):
    def __init__(
        self,
        message: str,
        *,
        line: int | None = None,
        column: int | None = None,
        end_line: int | None = None,
        end_column: int | None = None,
        preview: str | None = None,
        transformed_source: str | None = None,
    ) -> None:
        super().__init__(message)
        self.line = line
        self.column = column
        self.end_line = end_line
        self.end_column = end_column
        self.preview = preview
        self.transformed_source = transformed_source


# ---------------------------------------------------------------------------
# AST Instrumentation – inject hook calls into recursive function bodies
# ---------------------------------------------------------------------------

def _make_hook_call_expr(hook_name: str, *args: ast.expr, lineno: int = 1, col_offset: int = 0) -> ast.Expr:
    """Build an AST expression node: hook_name(args...)"""
    node = ast.Expr(
        value=ast.Call(
            func=ast.Name(id=hook_name, ctx=ast.Load()),
            args=list(args),
            keywords=[],
        )
    )
    ast.fix_missing_locations(node)
    node.lineno = lineno
    node.col_offset = col_offset
    node.end_lineno = lineno
    node.end_col_offset = col_offset
    node.value.lineno = lineno  # type: ignore[attr-defined]
    node.value.col_offset = col_offset  # type: ignore[attr-defined]
    node.value.end_lineno = lineno  # type: ignore[attr-defined]
    node.value.end_col_offset = col_offset  # type: ignore[attr-defined]
    return node


def _make_hook_call_assign(target_name: str, hook_name: str, *args: ast.expr) -> ast.Assign:
    """Build: target_name = hook_name(args...)"""
    return ast.Assign(
        targets=[ast.Name(id=target_name, ctx=ast.Store())],
        value=ast.Call(
            func=ast.Name(id=hook_name, ctx=ast.Load()),
            args=list(args),
            keywords=[],
        ),
        lineno=0,
        col_offset=0,
    )


def _args_tuple(func_node: ast.FunctionDef | ast.AsyncFunctionDef) -> ast.Tuple:
    """Build a tuple literal of all parameter names: (param1, param2, ...)"""
    elts: list[ast.expr] = []
    for arg in func_node.args.args:
        elts.append(ast.Name(id=arg.arg, ctx=ast.Load()))
    if func_node.args.vararg:
        elts.append(ast.Name(id=func_node.args.vararg.arg, ctx=ast.Load()))
    if func_node.args.kwarg:
        elts.append(ast.Name(id=func_node.args.kwarg.arg, ctx=ast.Load()))
    for arg in func_node.args.kwonlyargs:
        elts.append(ast.Name(id=arg.arg, ctx=ast.Load()))
    return ast.Tuple(elts=elts, ctx=ast.Load())


def _param_names_tuple(func_node: ast.FunctionDef | ast.AsyncFunctionDef) -> ast.Tuple:
    """Build a tuple of string literals for parameter names."""
    names: list[ast.expr] = []
    for arg in func_node.args.args:
        names.append(ast.Constant(value=arg.arg))
    if func_node.args.vararg:
        names.append(ast.Constant(value=func_node.args.vararg.arg))
    if func_node.args.kwarg:
        names.append(ast.Constant(value=func_node.args.kwarg.arg))
    for arg in func_node.args.kwonlyargs:
        names.append(ast.Constant(value=arg.arg))
    return ast.Tuple(elts=names, ctx=ast.Load())


class RecursiveFunctionInstrumenter(ast.NodeTransformer):
    """
    Transforms each recursive function definition to inject call/return/line hooks.

    For a recursive function `foo(a, b)`:

        def foo(a, b):
            <body>

    Becomes:

        def foo(a, b):
            __rv_trace_call__('foo', ('a', 'b'), (a, b), 0)  # 0 = line
            __rv_rv_return_holder__ = None
            try:
                <instrumented body with __rv_trace_line__ calls>
            except BaseException as __rv_exc__:
                __rv_trace_return__('foo', None, True)
                raise
            __rv_trace_return__('foo', __rv_rv_return_holder__, False)
            return __rv_rv_return_holder__

    Return statements inside the body are transformed to:
        __rv_rv_return_holder__ = <value>
        __rv_trace_return__('foo', __rv_rv_return_holder__, False)
        return __rv_rv_return_holder__

    This guarantees hooks fire even when sys.settrace is unreliable.
    """

    RETURN_VAR = "__rv_ret__"
    EXC_VAR = "__rv_exc__"

    def __init__(self, recursive_functions: set[str]) -> None:
        self.recursive_functions = recursive_functions
        self._current_func: str | None = None

    def visit_FunctionDef(self, node: ast.FunctionDef) -> ast.AST:
        return self._instrument_func(node)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> ast.AST:
        # Async functions – instrument same way but leave async intact
        return self._instrument_func(node)

    def _instrument_func(
        self, node: ast.FunctionDef | ast.AsyncFunctionDef
    ) -> ast.FunctionDef | ast.AsyncFunctionDef:
        is_recursive = node.name in self.recursive_functions

        # Always recurse into nested functions first
        prev = self._current_func
        self._current_func = node.name if is_recursive else None
        node = self.generic_visit(node)  # type: ignore[assignment]
        self._current_func = prev

        if not is_recursive:
            return node

        # Use the function's own line number as a base for injected nodes
        base_line = getattr(node, "lineno", 1) or 1

        func_name_const = ast.Constant(value=node.name)
        ast.copy_location(func_name_const, node)
        param_names = _param_names_tuple(node)
        ast.copy_location(param_names, node)
        param_values = _args_tuple(node)
        ast.copy_location(param_values, node)
        line_no_const = ast.Constant(value=base_line)
        ast.copy_location(line_no_const, node)

        # __rv_trace_call__('name', ('p1','p2'), (v1,v2), lineno)
        call_hook = _make_hook_call_expr(
            _HOOK_CALL, func_name_const, param_names, param_values, line_no_const,
            lineno=base_line,
        )

        # __rv_ret__ = None
        ret_init = ast.Assign(
            targets=[ast.Name(id=self.RETURN_VAR, ctx=ast.Store())],
            value=ast.Constant(value=None),
            lineno=base_line,
            col_offset=0,
            end_lineno=base_line,
            end_col_offset=0,
        )
        ast.fix_missing_locations(ret_init)

        # Transform return statements in the body
        transformed_body = self._transform_returns(node.body, node.name)

        # except BaseException as __rv_exc__: __rv_trace_return__(...); raise
        exc_return_hook = _make_hook_call_expr(
            _HOOK_RETURN,
            ast.Constant(value=node.name),
            ast.Constant(value=None),
            ast.Constant(value=True),  # is_exception=True
            lineno=base_line,
        )
        exc_raise = ast.Raise()
        exc_raise.lineno = base_line
        exc_raise.col_offset = 0
        exc_raise.end_lineno = base_line
        exc_raise.end_col_offset = 0

        exc_handler = ast.ExceptHandler(
            type=ast.Name(id="BaseException", ctx=ast.Load()),
            name=self.EXC_VAR,
            body=[exc_return_hook, exc_raise],
        )
        exc_handler.lineno = base_line
        exc_handler.col_offset = 0
        exc_handler.end_lineno = base_line
        exc_handler.end_col_offset = 0
        ast.fix_missing_locations(exc_handler)

        try_block = ast.Try(
            body=transformed_body if transformed_body else [ast.Pass()],
            handlers=[exc_handler],
            orelse=[],
            finalbody=[],
        )
        try_block.lineno = base_line
        try_block.col_offset = 0
        try_block.end_lineno = base_line
        try_block.end_col_offset = 0
        ast.fix_missing_locations(try_block)

        new_body: list[ast.stmt] = [call_hook, ret_init, try_block]
        node.body = new_body
        # fix_missing_locations fills in any remaining gaps using parent coords
        ast.fix_missing_locations(node)
        return node

    def _transform_returns(self, stmts: list[ast.stmt], func_name: str) -> list[ast.stmt]:
        """Walk statements and replace Return nodes with hook+return pattern."""
        transformer = ReturnTransformer(func_name, self.RETURN_VAR)
        result: list[ast.stmt] = []
        for stmt in stmts:
            result.append(transformer.visit(stmt))
        return result


class ReturnTransformer(ast.NodeTransformer):
    """Replace every `return <expr>` inside a function with the hook pattern."""

    def __init__(self, func_name: str, ret_var: str) -> None:
        self.func_name = func_name
        self.ret_var = ret_var

    def visit_FunctionDef(self, node: ast.FunctionDef) -> ast.AST:
        # Don't descend into nested function definitions
        return node

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> ast.AST:
        return node

    def visit_Return(self, node: ast.Return) -> list[ast.stmt]:  # type: ignore[override]
        base_line = getattr(node, "lineno", 1) or 1
        base_col = getattr(node, "col_offset", 0) or 0

        func_name_const = ast.Constant(value=self.func_name)
        func_name_const.lineno = base_line
        func_name_const.col_offset = base_col
        func_name_const.end_lineno = base_line
        func_name_const.end_col_offset = base_col

        ret_value = node.value if node.value is not None else ast.Constant(value=None)
        if not hasattr(ret_value, "lineno"):
            ret_value.lineno = base_line  # type: ignore[attr-defined]
            ret_value.col_offset = base_col  # type: ignore[attr-defined]
            ret_value.end_lineno = base_line  # type: ignore[attr-defined]
            ret_value.end_col_offset = base_col  # type: ignore[attr-defined]

        # __rv_ret__ = <value>
        assign = ast.Assign(
            targets=[ast.Name(id=self.ret_var, ctx=ast.Store())],
            value=ret_value,
            lineno=base_line,
            col_offset=base_col,
            end_lineno=base_line,
            end_col_offset=base_col,
        )
        ast.fix_missing_locations(assign)

        # __rv_trace_return__('name', __rv_ret__, False)
        ret_var_node = ast.Name(id=self.ret_var, ctx=ast.Load())
        ret_var_node.lineno = base_line
        ret_var_node.col_offset = base_col
        ret_var_node.end_lineno = base_line
        ret_var_node.end_col_offset = base_col
        ret_hook = _make_hook_call_expr(
            _HOOK_RETURN,
            func_name_const,
            ret_var_node,
            ast.Constant(value=False),
            lineno=base_line,
            col_offset=base_col,
        )

        # return __rv_ret__
        ret_name = ast.Name(id=self.ret_var, ctx=ast.Load())
        ret_name.lineno = base_line
        ret_name.col_offset = base_col
        ret_name.end_lineno = base_line
        ret_name.end_col_offset = base_col
        new_return = ast.Return(value=ret_name)
        new_return.lineno = base_line
        new_return.col_offset = base_col
        new_return.end_lineno = base_line
        new_return.end_col_offset = base_col
        return [assign, ret_hook, new_return]  # type: ignore[return-value]


class UserCodeInstrumenter(ast.NodeTransformer):
    """
    Full AST instrumentation pipeline.

    1. Detects recursive functions via static analysis.
    2. Wraps each recursive function with call/return hooks.
    3. Preserves original function signatures and semantics.
    """

    def __init__(self, recursive_functions: set[str] | None = None) -> None:
        self.recursive_functions: set[str] = recursive_functions or set()

    def visit_Return(self, node: ast.Return) -> ast.AST:
        return self.generic_visit(node)

    def visit_Expr(self, node: ast.Expr) -> ast.AST:
        return self.generic_visit(node)

    def visit_Assign(self, node: ast.Assign) -> ast.AST:
        return self.generic_visit(node)

    def transform(self, tree: ast.Module) -> ast.Module:
        """
        Two-pass instrumentation:
        Pass 1 – static analysis to find recursive functions.
        Pass 2 – inject call/return hooks into recursive functions.
        """
        analysis = analyze_program(tree)
        self.recursive_functions = analysis.recursive_functions
        instrumenter = RecursiveFunctionInstrumenter(self.recursive_functions)
        transformed = instrumenter.visit(tree)
        if not isinstance(transformed, ast.Module):
            raise InstrumentationError("AST instrumentation did not return a module")
        return transformed


def safe_compile(source: str, *, debug: bool = False) -> tuple[CodeType, ast.Module, str]:
    """Parse, instrument, validate, and compile submitted code.

    Flow:
    1. parse original source → analyze for recursive functions
    2. inject call/return hooks via AST transformation (RecursiveFunctionInstrumenter)
    3. unparse to source string (gets correct text representation)
    4. re-parse the instrumented source string → fresh AST with correct linenos
    5. compile from the freshly-parsed AST (guaranteed to have all location info)
    """
    original_tree = _parse_original_source(source)

    # Two-pass: analyze then instrument
    instrumenter = UserCodeInstrumenter()
    instrumented = instrumenter.transform(original_tree)

    # Convert to source string first (this is the canonical form)
    ast.fix_missing_locations(instrumented)
    transformed_source = _to_source(instrumented)
    if debug:
        _debug_transformed_code(transformed_source)

    # Re-parse from source string to get a fully-located AST
    # This avoids all "required field lineno missing" errors from manually-built nodes
    try:
        transformed_tree = ast.parse(transformed_source, filename=USER_FILENAME, mode="exec")
    except SyntaxError as exc:
        raise _instrumentation_error("Transformed source failed ast.parse()", transformed_source, exc) from exc

    try:
        compiled = compile(transformed_tree, USER_FILENAME, "exec")
    except SyntaxError as exc:
        raise _instrumentation_error("Transformed AST failed compile()", transformed_source, exc) from exc
    except Exception as exc:
        raise InstrumentationError(
            f"Transformed AST failed compile(): {exc.__class__.__name__}: {exc}\n"
            f"Transformed code preview:\n{_source_preview(transformed_source)}"
        ) from exc

    return compiled, transformed_tree, transformed_source


def _parse_original_source(source: str) -> ast.Module:
    try:
        return ast.parse(source, filename=USER_FILENAME, mode="exec")
    except SyntaxError as exc:
        raise _instrumentation_error("Original source failed ast.parse()", source, exc) from exc


def _to_source(tree: ast.Module) -> str:
    try:
        return ast.unparse(tree)
    except Exception as exc:
        raise InstrumentationError(f"Failed to generate transformed source: {exc.__class__.__name__}: {exc}") from exc


def _debug_transformed_code(source: str) -> None:
    logger.debug("transformed user code:\n%s", source)
    print("[trace] transformed_code_begin", flush=True)
    print(_source_preview(source), flush=True)
    print("[trace] transformed_code_end", flush=True)


def _source_preview(source: str, failing_line: int | None = None) -> str:
    lines = source.splitlines() or [""]
    if failing_line is None:
        start = 1
        end = min(len(lines), TRANSFORMED_CODE_PREVIEW_LINES)
    else:
        start = max(1, failing_line - 5)
        end = min(len(lines), failing_line + 5)

    rendered: list[str] = []
    for line_number in range(start, end + 1):
        marker = ">>" if failing_line == line_number else "  "
        rendered.append(f"{marker} {line_number:04d}: {lines[line_number - 1]}")
    if end < len(lines):
        rendered.append(f"   ... {len(lines) - end} more lines")
    return "\n".join(rendered)


def _format_compile_error(stage: str, source: str, exc: SyntaxError) -> str:
    line = exc.lineno or 0
    offset = exc.offset or 0
    return (
        f"{stage}: {exc.msg} at line {line}, column {offset}\n"
        f"Failing text: {exc.text.strip() if exc.text else '<unavailable>'}\n"
        f"Transformed code preview:\n{_source_preview(source, line or None)}"
    )


def _instrumentation_error(stage: str, source: str, exc: SyntaxError) -> InstrumentationError:
    message = _format_compile_error(stage, source, exc)
    return InstrumentationError(
        message,
        line=exc.lineno,
        column=exc.offset,
        end_line=exc.end_lineno,
        end_column=exc.end_offset,
        preview=_source_preview(source, exc.lineno),
        transformed_source=source,
    )


def safe_serialize(
    obj: Any,
    *,
    max_depth: int = MAX_SERIALIZE_DEPTH,
    _depth: int = 0,
    _seen: set[int] | None = None,
) -> Any:
    """Convert arbitrary Python values into JSON-safe primitives.

    This intentionally never returns frames, code objects, functions, modules,
    or arbitrary class instances. Unsupported values become bounded repr()
    strings, and circular references are replaced with a marker string.
    """
    if obj is None or isinstance(obj, bool):
        return obj
    if isinstance(obj, int) and not isinstance(obj, bool):
        return obj
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else repr(obj)
    if isinstance(obj, str):
        return obj if len(obj) <= MAX_STRING_LENGTH else f"{obj[:MAX_STRING_LENGTH - 3]}..."

    if _depth >= max_depth:
        return _bounded_repr(obj)

    if isinstance(obj, (FrameType, CodeType, FunctionType, ModuleType)):
        return _bounded_repr(obj)

    seen = _seen if _seen is not None else set()
    obj_id = id(obj)
    if obj_id in seen:
        return f"<circular {type(obj).__name__}>"

    if isinstance(obj, dict):
        seen.add(obj_id)
        items = list(obj.items())[:MAX_COLLECTION_ITEMS]
        result: dict[str, Any] = {}
        for key, value in items:
            serialized_key = safe_serialize(key, max_depth=max_depth, _depth=_depth + 1, _seen=seen)
            result[str(serialized_key)] = safe_serialize(
                value,
                max_depth=max_depth,
                _depth=_depth + 1,
                _seen=seen,
            )
        if len(obj) > MAX_COLLECTION_ITEMS:
            result["<truncated>"] = f"{len(obj) - MAX_COLLECTION_ITEMS} more items"
        seen.discard(obj_id)
        return result

    if isinstance(obj, (list, tuple, set, frozenset)):
        seen.add(obj_id)
        values = list(obj)[:MAX_COLLECTION_ITEMS]
        result = [
            safe_serialize(value, max_depth=max_depth, _depth=_depth + 1, _seen=seen)
            for value in values
        ]
        if len(obj) > MAX_COLLECTION_ITEMS:
            result.append(f"<truncated {len(obj) - MAX_COLLECTION_ITEMS} more items>")
        seen.discard(obj_id)
        return result

    return _bounded_repr(obj)


def _bounded_repr(value: Any) -> str:
    try:
        rendered = repr(value)
    except Exception as exc:
        rendered = f"<unrepresentable {type(value).__name__}: {exc}>"
    if len(rendered) > MAX_STRING_LENGTH:
        return f"{rendered[:MAX_STRING_LENGTH - 3]}..."
    return rendered


def run_trace_with_timeout(request: TraceRequest) -> TraceResponse:
    result_queue: mp.Queue[dict[str, Any]] = mp.Queue()
    process = mp.Process(target=_trace_worker, args=(safe_serialize(request.model_dump()), result_queue), daemon=True)
    start = time.perf_counter()
    process.start()

    payload: dict[str, Any] | None = None
    deadline = start + request.timeout_seconds
    while time.perf_counter() < deadline:
        try:
            payload = result_queue.get(timeout=0.05)
            break
        except queue.Empty:
            if not process.is_alive():
                break

    process.join(timeout=0.2)

    if payload is None and process.is_alive():
        process.terminate()
        process.join(1)
        raise TimeoutError(f"Execution exceeded {request.timeout_seconds:.1f}s")

    if payload is None:
        try:
            payload = result_queue.get_nowait()
        except queue.Empty:
            process.join(timeout=0.2)
            duration_ms = (time.perf_counter() - start) * 1000
            logger.error("trace process ended without payload duration_ms=%.1f exitcode=%s", duration_ms, process.exitcode)
            raise TraceExecutionError("Trace process ended without a result")

    if payload is None:
        raise TraceExecutionError("Trace process ended without a result")

    if payload["ok"]:
        return TraceResponse.model_validate(payload["data"])
    raise TraceExecutionError(payload["error"])


def _trace_worker(raw_request: dict[str, Any], queue: mp.Queue[dict[str, Any]]) -> None:
    try:
        request = TraceRequest.model_validate(raw_request)
        response = RecursionTracer(request).run()
        queue.put({"ok": True, "data": response.model_dump(mode="json", by_alias=True)})
    except BaseException as exc:
        traceback.print_exc()
        queue.put(
            {
                "ok": False,
                "error": f"{exc.__class__.__name__}: {exc}\n{traceback.format_exc()}",
            }
        )


# ---------------------------------------------------------------------------
# Runtime tracer – receives events from injected AST hooks
# ---------------------------------------------------------------------------

class RecursionTracer:
    def __init__(self, request: TraceRequest) -> None:
        self.request = request
        self.compiled_code, self.transformed_tree, self.transformed_source = safe_compile(request.code, debug=True)
        self.analysis = analyze_program(ast.parse(request.code, filename=USER_FILENAME, mode="exec"))
        self.function_name = "program"
        self.user_function_names = self.analysis.function_names
        self.recursive_function_names = self.analysis.recursive_functions
        self.nodes: dict[str, CallNode] = {}
        self.call_stack: list[str] = []
        self.frame_to_node: dict[int, str] = {}
        self.processed_frame_ids: set[int] = set()
        self.previous_locals: dict[int, dict[str, Any]] = {}
        self.previous_globals: dict[str, Any] = {}
        self.snapshots: list[TraceSnapshot] = []
        self.step = 0
        self.next_node = 1
        self.globals_env: dict[str, Any] = {}
        self.filtered_frame_counts: dict[str, int] = {}
        self.max_snapshots = min(max(1, request.max_steps), max(1, request.max_snapshots))
        self.stdout: list[str] = []
        # Track per-hook-call state (used by hook callbacks)
        self._hook_call_count = 0
        self._hook_return_count = 0

    # ------------------------------------------------------------------
    # Hook callbacks – injected into exec namespace
    # ------------------------------------------------------------------

    def _hook_call(
        self,
        func_name: str,
        param_names: tuple[str, ...],
        param_values: tuple[Any, ...],
        line: int,
    ) -> None:
        """Called at the START of each instrumented recursive function invocation."""
        self._hook_call_count += 1
        print(
            f"[rv_hook] call #{self._hook_call_count}: {func_name}("
            + ", ".join(f"{n}={v!r}" for n, v in zip(param_names, param_values))
            + f") @ line {line}",
            flush=True,
        )

        if len(self.call_stack) >= self.request.max_recursion_depth:
            raise RuntimeError(f"Maximum recursion depth exceeded ({self.request.max_recursion_depth})")
        self._ensure_snapshot_capacity()

        parent_id = self.call_stack[-1] if self.call_stack else None
        node_id = f"call-{self.next_node}"
        self.next_node += 1
        if parent_id == node_id:
            parent_id = None

        parameters = {n: safe_serialize(v, max_depth=2) for n, v in zip(param_names, param_values)}
        local_snapshot = dict(parameters)

        global_changes = self._diff_globals()
        node = CallNode(
            id=node_id,
            parent_id=parent_id,
            function_name=func_name,
            parameters=parameters,
            locals=local_snapshot,
            globals={change.name: change.after for change in global_changes},
            depth=len(self.call_stack),
            status="active",
            line=line,
            changed_locals=[
                VariableChange(name=name, before=None, after=value, scope="local")
                for name, value in parameters.items()
            ],
            changed_globals=global_changes,
        )
        self.nodes[node_id] = node
        self.call_stack.append(node_id)
        self._debug(
            "hook_call",
            function=func_name,
            node=node_id,
            depth=node.depth,
            parent=parent_id,
        )
        self._snapshot("call", node_id, message=f"Call {func_name}")

    def _hook_return(
        self,
        func_name: str,
        return_value: Any,
        is_exception: bool,
    ) -> None:
        """Called at RETURN (or unhandled exception) of each instrumented function."""
        self._hook_return_count += 1
        print(
            f"[rv_hook] return #{self._hook_return_count}: {func_name} -> "
            + ("exception" if is_exception else repr(return_value)),
            flush=True,
        )

        if not self.call_stack:
            print(f"[rv_hook] WARNING: return from {func_name} but call_stack is empty", flush=True)
            return

        node_id = self.call_stack[-1]
        node = self.nodes.get(node_id)
        if node is None:
            print(f"[rv_hook] WARNING: no node for {node_id}", flush=True)
            return

        node.status = "returned"
        node.return_value = safe_serialize(return_value)
        node.line = node.line  # unchanged
        global_changes = self._diff_globals()
        node.changed_globals = global_changes
        node.globals = {change.name: change.after for change in global_changes}
        self._ensure_snapshot_capacity()
        self._snapshot("return", node_id, message=f"Return {node.return_value}")
        self.call_stack.pop()

    # ------------------------------------------------------------------
    # Main execution entry
    # ------------------------------------------------------------------

    def run(self) -> TraceResponse:
        start = time.perf_counter()
        if not self.recursive_function_names:
            raise ValueError("No recursive functions detected in the submitted program")

        # Diagnostics: print what was detected
        print(f"[rv_diag] Detected recursive functions: {sorted(self.recursive_function_names)}", flush=True)
        print(f"[rv_diag] All function names: {sorted(self.user_function_names)}", flush=True)
        print(f"[rv_diag] Entrypoint preview: {self.analysis.entrypoint_preview!r}", flush=True)

        self.globals_env = {
            "__builtins__": self._safe_builtins(),
            "__name__": "__main__",
            # Inject hook functions so instrumented code can call them
            _HOOK_CALL: self._hook_call,
            _HOOK_RETURN: self._hook_return,
            _HOOK_LINE: self._hook_line,
        }

        self._debug(
            "trace_start",
            recursive_functions=sorted(self.recursive_function_names),
            entrypoint=self.analysis.entrypoint_preview,
            max_snapshots=self.max_snapshots,
            max_recursion_depth=self.request.max_recursion_depth,
        )

        self.previous_globals = self._global_snapshot()

        # Also set sys.settrace as a backup (belt-and-suspenders)
        sys.settrace(self._global_trace)
        threading.settrace(self._global_trace)

        result: Any = None
        try:
            # Execute with shared namespace so functions can find themselves
            print(f"[rv_diag] Starting exec(), namespace keys before: {[k for k in self.globals_env if not k.startswith('__')]}", flush=True)
            exec(self.compiled_code, self.globals_env, self.globals_env)  # noqa: S102
            print(f"[rv_diag] exec() completed, namespace keys after: {[k for k in self.globals_env if not k.startswith('__')]}", flush=True)
        except RuntimeError as exc:
            if "recursion depth" in str(exc).lower() or "snapshot" in str(exc).lower():
                # Expected limit – proceed to collect results
                print(f"[rv_diag] Runtime limit hit: {exc}", flush=True)
            else:
                raise
        finally:
            sys.settrace(None)
            threading.settrace(None)

        print(f"[rv_diag] Hook call count: {self._hook_call_count}", flush=True)
        print(f"[rv_diag] Hook return count: {self._hook_return_count}", flush=True)
        print(f"[rv_diag] Total snapshots: {len(self.snapshots)}", flush=True)
        print(f"[rv_diag] Nodes captured: {list(self.nodes.keys())}", flush=True)

        # Verify that recursive function objects exist in namespace
        for fname in self.recursive_function_names:
            if fname in self.globals_env:
                print(f"[rv_diag] [OK] Recursive function '{fname}' found in namespace", flush=True)
            else:
                print(f"[rv_diag] [!!] Recursive function '{fname}' NOT found in namespace!", flush=True)

        result = self._infer_program_result()
        if not self.snapshots:
            # Build a more helpful error message
            ns_keys = [k for k in self.globals_env if not k.startswith("__") and k not in (_HOOK_CALL, _HOOK_RETURN, _HOOK_LINE)]
            raise ValueError(
                f"Recursive functions were detected but no recursive calls executed. "
                f"hook_calls={self._hook_call_count}, hook_returns={self._hook_return_count}, "
                f"namespace_keys={ns_keys}. "
                f"Add a module-level invocation, print(fn(...)), or assignment call."
            )

        duration_ms = (time.perf_counter() - start) * 1000
        call_counts: dict[str, int] = {}
        for node in self.nodes.values():
            call_counts[node.function_name] = call_counts.get(node.function_name, 0) + 1
        self._debug(
            "trace_done",
            recursive_functions=sorted(self.recursive_function_names),
            snapshots=len(self.snapshots),
            nodes=len(self.nodes),
            duration_ms=round(duration_ms, 2),
            filtered_frames=self.filtered_frame_counts,
            call_counts=call_counts,
        )
        return TraceResponse(
            function_name=self.function_name,
            result=safe_serialize(result),
            snapshots=self.snapshots,
            final_tree=[self._legacy_node_snapshot(node) for node in self.nodes.values()],
            recursive_functions=sorted(self.recursive_function_names),
            entrypoint_preview=self.analysis.entrypoint_preview,
            recursive_call_stats={
                "call_counts": call_counts,
                "total_calls": len(self.nodes),
                "max_depth": max((node.depth for node in self.nodes.values()), default=0),
                "duration_ms": round(duration_ms, 2),
                "stdout": self.stdout[-20:],
                "call_graph": {name: sorted(targets) for name, targets in self.analysis.call_graph.items()},
                "hook_call_count": self._hook_call_count,
                "hook_return_count": self._hook_return_count,
            },
        )

    # ------------------------------------------------------------------
    # sys.settrace backup – belt-and-suspenders (secondary mechanism)
    # ------------------------------------------------------------------

    def should_trace(self, frame: FrameType) -> bool:
        code = frame.f_code
        if code.co_filename != USER_FILENAME:
            self._filtered("outside_user_code")
            return False
        if code.co_name not in self.recursive_function_names:
            self._filtered(f"non_recursive_function:{code.co_name}")
            return False
        if code.co_name.startswith("__"):
            self._filtered("dunder")
            return False
        return True

    def _global_trace(self, frame: FrameType, event: str, arg: Any) -> Callable[..., Any] | None:
        if event != "call":
            return None
        if not self.should_trace(frame):
            if frame.f_code.co_filename == USER_FILENAME:
                return self._passthrough_trace
            return None
        # sys.settrace fires: the AST hooks will have already fired, so skip
        # double-counting by checking if this frame's func_name is in the current call stack
        return self._local_trace

    def _passthrough_trace(self, frame: FrameType, event: str, arg: Any) -> Callable[..., Any] | None:
        if frame.f_code.co_filename != USER_FILENAME:
            return None
        if event == "return":
            return None
        return self._passthrough_trace

    def _local_trace(self, frame: FrameType, event: str, arg: Any) -> Callable[..., Any] | None:
        # AST hooks are the primary mechanism; sys.settrace is backup only.
        # We don't double-snapshot here to avoid duplicates.
        return self._local_trace

    def _hook_line(self, func_name: str, line: int) -> None:
        """Optional line-level hook (future use)."""
        pass

    def _snapshot(self, event: str, active_node_id: str | None, message: str | None = None) -> None:
        self._ensure_snapshot_capacity()
        active_path = self._path_to_root(active_node_id)
        flat_tree = [self._legacy_node_snapshot(node) for node in self.nodes.values()]
        self.snapshots.append(
            TraceSnapshot(
                step=self.step,
                event=event,  # type: ignore[arg-type]
                active_node_id=active_node_id,
                call_stack=list(self.call_stack),
                execution_path=active_path,
                tree=flat_tree,
                execution_tree=self._execution_tree_snapshot(),
                message=message,
            )
        )
        self.step += 1
        if self.step == 1 or self.step % 25 == 0:
            self._debug("snapshot", count=self.step, event=event, active_node=active_node_id)

    def _legacy_node_snapshot(self, node: CallNode) -> CallNode:
        return CallNode(
            id=node.id,
            parent_id=node.parent_id,
            function_name=node.function_name,
            parameters=safe_serialize(node.parameters),
            depth=node.depth,
            status=node.status,
            return_value=safe_serialize(node.return_value),
            changed_locals=[VariableChange.model_validate(safe_serialize(change.model_dump())) for change in node.changed_locals],
            changed_globals=[VariableChange.model_validate(safe_serialize(change.model_dump())) for change in node.changed_globals],
            locals=safe_serialize(node.locals, max_depth=2),
            globals=safe_serialize(node.globals, max_depth=2),
            line=node.line,
            children=[],
        )

    def _execution_tree_snapshot(self) -> list[ExecutionNode]:
        children_by_parent: dict[str | None, list[CallNode]] = {}
        for node in self.nodes.values():
            if node.parent_id == node.id:
                continue
            children_by_parent.setdefault(node.parent_id, []).append(node)

        def build(node: CallNode, visited: set[str] | None = None) -> ExecutionNode:
            seen = visited if visited is not None else set()
            if node.id in seen:
                return ExecutionNode(
                    id=node.id,
                    parentId=None,
                    function=node.function_name,
                    locals={},
                    globals={},
                    depth=node.depth,
                    returnValue="<circular node>",
                    line=node.line,
                    children=[],
                )
            seen.add(node.id)
            return ExecutionNode(
                id=node.id,
                parentId=node.parent_id,
                function=node.function_name,
                locals=safe_serialize(node.locals, max_depth=2),
                globals=safe_serialize(node.globals, max_depth=2),
                depth=node.depth,
                returnValue=safe_serialize(node.return_value),
                line=node.line,
                children=[build(child, set(seen)) for child in children_by_parent.get(node.id, [])],
            )

        return [build(root) for root in children_by_parent.get(None, [])]

    def _global_snapshot(self) -> dict[str, Any]:
        snapshot: dict[str, Any] = {}
        for name, value in self.globals_env.items():
            if name in IGNORED_GLOBAL_NAMES or name.startswith("__"):
                continue
            if name in (_HOOK_CALL, _HOOK_RETURN, _HOOK_LINE):
                continue
            if inspect.isfunction(value) or inspect.ismodule(value) or inspect.isclass(value):
                continue
            snapshot[name] = safe_serialize(value, max_depth=2)
        return snapshot

    def _diff_globals(self) -> list[VariableChange]:
        current = self._global_snapshot()
        changes = self._changes(self.previous_globals, current, "global")
        self.previous_globals = current
        return changes

    def _changes(
        self,
        previous: dict[str, Any],
        current: dict[str, Any],
        scope: str,
    ) -> list[VariableChange]:
        changes: list[VariableChange] = []
        for name, after in current.items():
            before = previous.get(name)
            if before != after:
                changes.append(
                    VariableChange(
                        name=name,
                        before=before,
                        after=after,
                        scope=scope,  # type: ignore[arg-type]
                    )
                )
        for name, before in previous.items():
            if name not in current:
                changes.append(
                    VariableChange(
                        name=name,
                        before=before,
                        after="<deleted>",
                        scope=scope,  # type: ignore[arg-type]
                    )
                )
        return changes[:8]

    def _path_to_root(self, node_id: str | None) -> list[str]:
        if node_id is None:
            return []
        path: list[str] = []
        current = self.nodes.get(node_id)
        while current is not None:
            path.append(current.id)
            current = self.nodes.get(current.parent_id) if current.parent_id else None
        return list(reversed(path))

    def _ensure_snapshot_capacity(self) -> None:
        if self.step >= self.max_snapshots:
            raise RuntimeError(f"Maximum snapshot count exceeded ({self.max_snapshots})")

    def _filtered(self, reason: str) -> None:
        self.filtered_frame_counts[reason] = self.filtered_frame_counts.get(reason, 0) + 1

    def _debug(self, label: str, **fields: Any) -> None:
        logger.info("%s %s", label, fields)
        print(f"[trace] {label} {fields}", flush=True)

    def _infer_program_result(self) -> Any:
        for name in ("result", "answer", "output"):
            if name in self.globals_env:
                return self.globals_env[name]
        return None

    def _captured_print(self, *values: Any, sep: str = " ", end: str = "\n", file: Any = None, flush: bool = False) -> None:
        rendered = sep.join(str(value) for value in values) + end
        self.stdout.append(rendered.rstrip("\n"))
        print(*values, sep=sep, end=end, file=file or sys.stdout, flush=flush)

    def _safe_repr(self, value: Any) -> str:
        return _bounded_repr(value)

    def _safe_builtins(self) -> dict[str, Any]:
        allowed = [
            "abs",
            "all",
            "any",
            "bool",
            "dict",
            "enumerate",
            "float",
            "int",
            "len",
            "list",
            "max",
            "min",
            "pow",
            "print",
            "range",
            "repr",
            "reversed",
            "round",
            "set",
            "sorted",
            "str",
            "sum",
            "tuple",
            "zip",
            # Required for the injected except-handler in instrumented code
            "BaseException",
            "Exception",
        ]
        builtins_obj = __builtins__
        source = builtins_obj if isinstance(builtins_obj, dict) else builtins_obj.__dict__
        safe = {name: source[name] for name in allowed}
        safe["print"] = self._captured_print
        return safe
