"""
C++ language tracer.

Strategy (same wrapper pattern as java_tracer):
  1. Find all recursive functions via regex + brace counting.
  2. Forward-declare each wrapper before the renamed original.
  3. Rename original body to __rv_orig_{name}  (internal calls → wrapper).
  4. Inject wrapper {name} that emits call/return events to stderr.
  5. Compile with g++ (or cl.exe on Windows), run binary, capture stderr.
  6. Parse events with language_tracer.parse_trace_output.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile

from .language_tracer import parse_trace_output
from .models import SyntaxDiagnostic, SyntaxValidationResponse, TraceResponse

# ── Toolchain detection ────────────────────────────────────────────────────────

def _find_tool(*names: str) -> str | None:
    for name in names:
        p = shutil.which(name)
        if p:
            return p
    return None

GPP = _find_tool("g++", "g++.exe", "c++", "clang++", "clang++.exe")


def tools_available() -> bool:
    return bool(GPP)


# ── Brace-counting body extractor (same as java_tracer) ───────────────────────

def _extract_body(source: str, open_pos: int) -> tuple[str, int]:
    depth = 0
    i = open_pos
    in_str = in_char = in_lc = in_bc = False
    while i < len(source):
        c = source[i]
        if in_lc:
            if c == "\n": in_lc = False
        elif in_bc:
            if c == "*" and i + 1 < len(source) and source[i + 1] == "/":
                in_bc = False; i += 1
        elif in_str:
            if c == "\\": i += 1
            elif c == '"': in_str = False
        elif in_char:
            if c == "\\": i += 1
            elif c == "'": in_char = False
        else:
            if c == "/" and i + 1 < len(source):
                if source[i + 1] == "/":  in_lc = True; i += 2; continue
                if source[i + 1] == "*":  in_bc = True; i += 2; continue
            if   c == '"': in_str = True
            elif c == "'": in_char = True
            elif c == "{": depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return source[open_pos: i + 1], i
        i += 1
    return source[open_pos:], len(source) - 1


# Regex: return-type, name, param-list, optional const/override, then '{'
_FUNC_RE = re.compile(
    r"^(?P<indent>[ \t]*)"
    r"(?P<ret>(?:(?:inline|static|virtual|explicit|constexpr|auto)\s+)*"
    r"[\w:*&<>\[\]]+(?:\s*[\*&]+\s*|\s+))"
    r"(?P<name>[a-zA-Z_]\w*)\s*"
    r"\((?P<params>[^)]*)\)\s*"
    r"(?:const\s*|override\s*|noexcept\s*)*"
    r"\{",
    re.MULTILINE,
)

_BLACKLISTED_CPP = {"main", "if", "for", "while", "switch", "try", "catch"}


def _parse_cpp_params(params_str: str) -> list[tuple[str, str]]:
    """Parse 'int n, int m' → [('int','n'), ('int','m')]"""
    result = []
    for p in params_str.split(","):
        p = p.strip()
        if not p:
            continue
        # Remove default values
        p = p.split("=")[0].strip()
        parts = p.split()
        if len(parts) >= 2:
            # Last token is the param name (strip & and *)
            pname = parts[-1].lstrip("*&")
            result.append((" ".join(parts[:-1]), pname))
        elif len(parts) == 1:
            result.append(("auto", parts[0].lstrip("*&")))
    return result


def find_recursive_functions(source: str) -> list[dict]:
    found = []
    for m in _FUNC_RE.finditer(source):
        name = m.group("name")
        if name in _BLACKLISTED_CPP:
            continue
        open_pos = source.index("{", m.end() - 1)
        body, end_idx = _extract_body(source, open_pos)
        if re.search(r"\b" + re.escape(name) + r"\s*\(", body):
            found.append({
                "name":       name,
                "ret":        m.group("ret").strip(),
                "params_str": m.group("params").strip(),
                "params":     _parse_cpp_params(m.group("params")),
                "indent":     m.group("indent"),
                "body":       body,
                "start":      m.start(),
                "end":        end_idx,
                "full_match": m.group(0),
            })
    return found


# ── Instrumentation ────────────────────────────────────────────────────────────

_TRACE_HEADER = """\
#include <iostream>
#include <sstream>
#include <string>
"""

def _cpp_param_log(params: list[tuple[str, str]]) -> str:
    """Build:  << "n=" << n << "|m=" << m"""
    if not params:
        return '"()"'
    parts = []
    for _typ, pname in params:
        parts.append(f'"{pname}=" << {pname}')
    return " << \"|\" << ".join(parts)


def instrument_cpp(source: str, funcs: list[dict]) -> str:
    # Collect forward declarations for wrappers (needed so __rv_orig_ can call them)
    forward_decls = []
    for f in funcs:
        forward_decls.append(f"{f['ret']} {f['name']}({f['params_str']});")

    # Insert trace header + forward decls right after last #include
    last_include = 0
    for m in re.finditer(r"^#include\s*[<\"].*?[>\"]", source, re.MULTILINE):
        last_include = m.end()

    header_inject = "\n" + _TRACE_HEADER + "\n".join(forward_decls) + "\n"

    if last_include:
        # Inject right after the last #include line
        source = source[:last_include] + header_inject + source[last_include:]
    else:
        # No #includes: find position of first function definition and inject there
        # so we don't clobber global variable declarations at the top
        first_func_pos = None
        for f in funcs:
            if first_func_pos is None or f["start"] < first_func_pos:
                first_func_pos = f["start"]
        if first_func_pos is not None:
            source = source[:first_func_pos] + header_inject + source[first_func_pos:]
        else:
            source = header_inject + source

    # Now instrument each function (work end→start to preserve offsets after header insert)
    # Re-find positions after header injection
    funcs2 = find_recursive_functions(source)
    recursive_names = {f["name"] for f in funcs}
    funcs2 = [f for f in funcs2 if f["name"] in recursive_names]

    for f in sorted(funcs2, key=lambda x: x["start"], reverse=True):
        name = f["name"]
        ret  = f["ret"]
        params_str = f["params_str"]
        params     = f["params"]
        body       = f["body"]
        is_void    = "void" in ret and "*" not in ret

        call_args = ", ".join(pname for _, pname in params)
        log_expr  = _cpp_param_log(params)
        log_safe = log_expr if log_expr else '""'

        # Renamed original (internal calls still go to wrapper)
        orig = f"{ret} __rv_orig_{name}({params_str}) {body}"

        if is_void:
            wrapper = (
                f"\n{ret} {name}({params_str}) {{\n"
                f"    std::cerr << \"__rv_call__ {name} \" << {log_safe} << std::endl;\n"
                f"    __rv_orig_{name}({call_args});\n"
                f"    std::cerr << \"__rv_ret__ {name} null\" << std::endl;\n"
                f"}}\n"
            )
        else:
            wrapper = (
                f"\n{ret} {name}({params_str}) {{\n"
                f"    std::cerr << \"__rv_call__ {name} \" << {log_safe} << std::endl;\n"
                f"    {ret} __rv_r__ = __rv_orig_{name}({call_args});\n"
                f"    std::cerr << \"__rv_ret__ {name} \" << __rv_r__ << std::endl;\n"
                f"    return __rv_r__;\n"
                f"}}\n"
            )

        replacement = orig + wrapper
        source = source[: f["start"]] + replacement + source[f["end"] + 1 :]

    return source


# ── Validate ───────────────────────────────────────────────────────────────────

def validate_cpp(source: str) -> SyntaxValidationResponse:
    if not tools_available():
        return SyntaxValidationResponse(
            valid=False,
            diagnostics=[SyntaxDiagnostic(
                message="C++ compiler (g++) not found. Install MinGW-w64 or Clang to trace C++ code."
            )],
        )

    funcs = find_recursive_functions(source)

    with tempfile.TemporaryDirectory() as tmpdir:
        src = os.path.join(tmpdir, "solution.cpp")
        with open(src, "w", encoding="utf-8") as fh:
            fh.write(source)
        result = subprocess.run(
            [GPP, "-fsyntax-only", "-std=c++17", src],
            capture_output=True, text=True, timeout=15,
        )

    if result.returncode != 0:
        diags = _parse_gpp_errors(result.stderr)
        return SyntaxValidationResponse(valid=False, diagnostics=diags)

    return SyntaxValidationResponse(
        valid=True,
        recursive_functions=[f["name"] for f in funcs],
        entrypoint_preview=_guess_cpp_entrypoint(source, funcs),
    )


def _parse_gpp_errors(stderr: str) -> list[SyntaxDiagnostic]:
    diags = []
    for line in stderr.splitlines():
        m = re.match(r"[^:]+:(\d+):(\d+):\s*error:\s*(.*)", line)
        if m:
            diags.append(SyntaxDiagnostic(
                message=m.group(3), line=int(m.group(1)), column=int(m.group(2))
            ))
        elif "error:" in line.lower():
            diags.append(SyntaxDiagnostic(message=line.strip()))
    return diags or [SyntaxDiagnostic(message=stderr.strip())]


def _guess_cpp_entrypoint(source: str, funcs: list[dict]) -> str | None:
    main_m = re.search(r"\bint\s+main\s*\(", source)
    if not main_m:
        return None
    open_p = source.index("{", main_m.end())
    main_body, _ = _extract_body(source, open_p)
    for f in funcs:
        cm = re.search(r"\b" + re.escape(f["name"]) + r"\s*\([^)]*\)", main_body)
        if cm:
            return cm.group(0)
    return None


# ── Trace ──────────────────────────────────────────────────────────────────────

def run_cpp_trace(
    source: str,
    max_snapshots: int = 800,
    timeout: float = 8.0,
) -> TraceResponse:
    if not tools_available():
        raise RuntimeError(
            "C++ compiler (g++) not found. Install MinGW-w64 or Clang to trace C++ code."
        )

    funcs = find_recursive_functions(source)
    if not funcs:
        raise RuntimeError("No recursive functions detected in the C++ code.")

    instrumented = instrument_cpp(source, funcs)

    with tempfile.TemporaryDirectory() as tmpdir:
        src  = os.path.join(tmpdir, "solution.cpp")
        exe  = os.path.join(tmpdir, "solution.exe" if os.name == "nt" else "solution")
        with open(src, "w", encoding="utf-8") as fh:
            fh.write(instrumented)

        # Compile
        compile_result = subprocess.run(
            [GPP, "-std=c++17", "-O0", src, "-o", exe],
            capture_output=True, text=True, timeout=20,
        )
        if compile_result.returncode != 0:
            diags = _parse_gpp_errors(compile_result.stderr)
            err_msg = "\n".join(d.message for d in diags)
            raise RuntimeError(f"Compilation failed:\n{err_msg}")

        # Run
        run_result = subprocess.run(
            [exe],
            capture_output=True, text=True, timeout=timeout,
        )

    stderr = run_result.stderr
    if not stderr.strip() and run_result.returncode != 0:
        raise RuntimeError(f"Runtime error:\n{run_result.stdout}\n{run_result.stderr}")

    return parse_trace_output(stderr, max_snapshots=max_snapshots)
