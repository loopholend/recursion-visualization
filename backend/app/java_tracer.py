"""
Java language tracer.

Strategy:
  1. Find all recursive static methods via regex + brace counting.
  2. Rename each original to __rv_orig_{name}.
  3. Inject a wrapper {name} that emits call/return events on stderr.
  4. Compile with javac, run with java, capture stderr.
  5. Parse events with language_tracer.parse_trace_output.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from typing import Any

from .language_tracer import parse_trace_output
from .models import SyntaxDiagnostic, SyntaxValidationResponse, TraceResponse

# ── Toolchain detection ────────────────────────────────────────────────────────

def _find_tool(*names: str) -> str | None:
    for name in names:
        path = shutil.which(name)
        if path:
            return path
    return None


JAVAC = _find_tool("javac")
JAVA  = _find_tool("java")


def tools_available() -> bool:
    return bool(JAVAC and JAVA)


# ── Source analysis ────────────────────────────────────────────────────────────

def _extract_body(source: str, open_pos: int) -> tuple[str, int]:
    """Return (body_with_braces, end_index) starting at open_pos which holds '{'."""
    depth = 0
    i = open_pos
    in_str  = False
    in_char = False
    in_lc   = False  # line comment
    in_bc   = False  # block comment

    while i < len(source):
        c = source[i]
        if in_lc:
            if c == "\n":
                in_lc = False
        elif in_bc:
            if c == "*" and i + 1 < len(source) and source[i + 1] == "/":
                in_bc = False
                i += 1
        elif in_str:
            if c == "\\" :
                i += 1
            elif c == '"':
                in_str = False
        elif in_char:
            if c == "\\":
                i += 1
            elif c == "'":
                in_char = False
        else:
            if c == "/" and i + 1 < len(source):
                if source[i + 1] == "/":
                    in_lc = True; i += 2; continue
                elif source[i + 1] == "*":
                    in_bc = True; i += 2; continue
            if c == '"':
                in_str = True
            elif c == "'":
                in_char = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return source[open_pos : i + 1], i
        i += 1
    return source[open_pos:], len(source) - 1


# Regex: captures modifiers, return type, method name, parameter list, then '{'
_METHOD_RE = re.compile(
    r"(?P<indent>[ \t]*)"
    r"(?P<mods>(?:(?:public|private|protected|static|final|synchronized|abstract|native)\s+)*)"
    r"(?P<ret>[\w<>\[\].,?\s]+?)\s+"
    r"(?P<name>[a-zA-Z_]\w*)\s*"
    r"\((?P<params>[^)]*)\)\s*"
    r"(?:throws\s+[\w,\s.]+\s*)?"
    r"\{"
)

_BLACKLISTED = {"main", "if", "for", "while", "switch", "try", "catch", "else"}


def _parse_params(params_str: str) -> list[tuple[str, str]]:
    """Parse 'int n, String s' → [('int','n'), ('String','s')]"""
    result = []
    for p in params_str.split(","):
        p = p.strip()
        if not p:
            continue
        parts = p.split()
        if len(parts) >= 2:
            result.append((parts[-2], parts[-1].lstrip("[]")))
        elif len(parts) == 1:
            result.append(("?", parts[0]))
    return result


def find_recursive_methods(source: str) -> list[dict]:
    """Find all recursive static methods in the Java source."""
    found = []
    for m in _METHOD_RE.finditer(source):
        name = m.group("name")
        if name in _BLACKLISTED:
            continue
        open_pos = source.index("{", m.end() - 1)
        body, end_idx = _extract_body(source, open_pos)
        # Recursive if the name appears as a function call inside the body
        if re.search(r"\b" + re.escape(name) + r"\s*\(", body):
            found.append(
                {
                    "name":        name,
                    "ret":         m.group("ret").strip(),
                    "mods":        m.group("mods").strip(),
                    "params_str":  m.group("params").strip(),
                    "params":      _parse_params(m.group("params")),
                    "indent":      m.group("indent"),
                    "full_sig":    m.group(0).rstrip("{").rstrip(),
                    "body":        body,
                    "start":       m.start(),
                    "end":         end_idx,
                }
            )
    return found


def detect_class_name(source: str) -> str | None:
    m = re.search(r"public\s+class\s+(\w+)", source)
    return m.group(1) if m else None


# ── Instrumentation ────────────────────────────────────────────────────────────

def _build_param_log(params: list[tuple[str, str]]) -> str:
    """Build: "n=" + n + "|m=" + m  etc."""
    if not params:
        return '""'
    parts = []
    for _typ, pname in params:
        parts.append(f'"{pname}=" + {pname}')
    return ' + "|" + '.join(parts)


def instrument_java(source: str, recursive_methods: list[dict]) -> str:
    """
    For each recursive method M:
      - Rename declaration to __rv_orig_M  (body unchanged - internal M() calls resolve to wrapper)
      - Insert wrapper M() that logs call/return events to stderr
    """
    # Modifiers that are illegal inside a method body
    _ACCESS_MODS = {"public", "private", "protected", "static", "final",
                    "synchronized", "abstract", "native", "default"}

    def _strip_modifiers(type_str: str) -> str:
        """Remove access/class modifiers from a type string (for local var declarations)."""
        result = type_str
        for mod in _ACCESS_MODS:
            result = re.sub(r'\b' + mod + r'\b\s*', '', result)
        return result.strip()

    def _extract_modifiers(type_str: str) -> str:
        """Pull out the modifiers embedded in the type string."""
        parts = []
        for mod in _ACCESS_MODS:
            if re.search(r'\b' + mod + r'\b', type_str):
                parts.append(mod)
        return " ".join(parts)

    # Work from end to start to preserve offsets
    segments = sorted(recursive_methods, key=lambda x: x["start"], reverse=True)
    for m in segments:
        name       = m["name"]
        raw_ret    = m["ret"]       # e.g. "public static int" (mods may be inside)
        raw_mods   = m["mods"]      # e.g. "" or "public static "
        params     = m["params"]
        params_str = m["params_str"]
        body       = m["body"]
        indent     = m["indent"]

        # Combine: some modifiers land in mods, some in ret depending on regex match
        combined_mods = (raw_mods + " " + _extract_modifiers(raw_ret)).strip()
        # Pure return type with no modifiers (safe for local variable use)
        pure_ret   = _strip_modifiers(raw_ret)
        is_void    = pure_ret == "void"

        # Method signature parts for the new declarations
        if combined_mods:
            sig_prefix = f"{indent}{combined_mods} "
        else:
            sig_prefix = f"{indent}"

        # 1. Renamed original - keep exact original modifiers + return type
        orig_decl  = f"{sig_prefix}{pure_ret} __rv_orig_{name}({params_str})"
        orig_block = f"{orig_decl} {body}"

        # 2. Build wrapper
        param_log  = _build_param_log(params)
        call_args  = ", ".join(pname for _, pname in params)
        param_safe = param_log if param_log else '""'

        if is_void:
            wrapper = (
                f"\n{sig_prefix}{pure_ret} {name}({params_str}) {{\n"
                f"{indent}    System.err.println(\"__rv_call__ {name} \" + {param_safe});\n"
                f"{indent}    __rv_orig_{name}({call_args});\n"
                f"{indent}    System.err.println(\"__rv_ret__ {name} null\");\n"
                f"{indent}}}\n"
            )
        else:
            wrapper = (
                f"\n{sig_prefix}{pure_ret} {name}({params_str}) {{\n"
                f"{indent}    System.err.println(\"__rv_call__ {name} \" + {param_safe});\n"
                f"{indent}    {pure_ret} __rv_r__ = __rv_orig_{name}({call_args});\n"
                f"{indent}    System.err.println(\"__rv_ret__ {name} \" + __rv_r__);\n"
                f"{indent}    return __rv_r__;\n"
                f"{indent}}}\n"
            )

        replacement = orig_block + wrapper
        source = source[: m["start"]] + replacement + source[m["end"] + 1 :]

    return source



# ── Validate ───────────────────────────────────────────────────────────────────

def validate_java(source: str) -> SyntaxValidationResponse:
    if not tools_available():
        return SyntaxValidationResponse(
            valid=False,
            diagnostics=[SyntaxDiagnostic(message="Java JDK (javac) not found. Install JDK to trace Java code.")],
        )

    class_name = detect_class_name(source) or "Solution"
    methods = find_recursive_methods(source)

    with tempfile.TemporaryDirectory() as tmpdir:
        src_path = os.path.join(tmpdir, f"{class_name}.java")
        with open(src_path, "w", encoding="utf-8") as f:
            f.write(source)

        result = subprocess.run(
            [JAVAC, src_path],
            capture_output=True, text=True, timeout=15, cwd=tmpdir,
        )

    if result.returncode != 0:
        # Parse javac errors into diagnostics
        diags = _parse_javac_errors(result.stderr)
        return SyntaxValidationResponse(valid=False, diagnostics=diags)

    return SyntaxValidationResponse(
        valid=True,
        recursive_functions=[m["name"] for m in methods],
        entrypoint_preview=_guess_entrypoint(source, methods),
    )


def _parse_javac_errors(stderr: str) -> list[SyntaxDiagnostic]:
    diags = []
    for line in stderr.splitlines():
        m = re.match(r".*:(\d+):\s*error:\s*(.*)", line)
        if m:
            diags.append(SyntaxDiagnostic(message=m.group(2), line=int(m.group(1))))
        elif "error:" in line.lower():
            diags.append(SyntaxDiagnostic(message=line.strip()))
    return diags or [SyntaxDiagnostic(message=stderr.strip())]


def _guess_entrypoint(source: str, methods: list[dict]) -> str | None:
    # Look for the first recursive function call in main
    main_m = re.search(r"public\s+static\s+void\s+main\s*\([^)]*\)\s*\{", source)
    if not main_m:
        return None
    main_body_start = source.index("{", main_m.end() - 1)
    main_body, _ = _extract_body(source, main_body_start)
    for m in methods:
        call_m = re.search(r"\b" + re.escape(m["name"]) + r"\s*\([^)]*\)", main_body)
        if call_m:
            return call_m.group(0)
    return None


# ── Trace ──────────────────────────────────────────────────────────────────────

def run_java_trace(
    source: str,
    max_snapshots: int = 800,
    timeout: float = 8.0,
) -> TraceResponse:
    if not tools_available():
        raise RuntimeError("Java JDK (javac/java) not found. Install JDK to trace Java code.")

    class_name = detect_class_name(source)
    if not class_name:
        raise RuntimeError("No 'public class ...' found. Java source must have a public class.")

    methods = find_recursive_methods(source)
    if not methods:
        raise RuntimeError("No recursive methods detected in the Java code.")

    instrumented = instrument_java(source, methods)

    with tempfile.TemporaryDirectory() as tmpdir:
        src_path = os.path.join(tmpdir, f"{class_name}.java")
        with open(src_path, "w", encoding="utf-8") as f:
            f.write(instrumented)

        # Compile
        compile_result = subprocess.run(
            [JAVAC, src_path],
            capture_output=True, text=True, timeout=20, cwd=tmpdir,
        )
        if compile_result.returncode != 0:
            diags = _parse_javac_errors(compile_result.stderr)
            err_msg = "\n".join(d.message for d in diags)
            raise RuntimeError(f"Compilation failed:\n{err_msg}")

        # Run
        run_result = subprocess.run(
            [JAVA, "-cp", tmpdir, class_name],
            capture_output=True, text=True,
            timeout=timeout, cwd=tmpdir,
        )

    stderr = run_result.stderr
    if not stderr.strip() and run_result.returncode != 0:
        raise RuntimeError(f"Runtime error:\n{run_result.stdout}\n{run_result.stderr}")

    return parse_trace_output(stderr, max_snapshots=max_snapshots)
