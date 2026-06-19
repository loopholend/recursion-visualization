"""
cpp_step_tracer.py
Converts simple iterative C++ code to equivalent Python,
then runs it through the Python step tracer.

Handles:
  - int / double / bool / string / auto variable declarations
  - for (int i=0; i<n; i++) loops
  - while loops
  - if / else if / else
  - cout << ... << endl
  - Basic arithmetic and comparisons
  - return statements
  - main() entry point
"""
from __future__ import annotations
import re
import textwrap
from .step_tracer import trace_steps


# ── Type stripping ────────────────────────────────────────────────────────────

CPP_TYPES = re.compile(
    r"\b(int|long long|long|unsigned|double|float|bool|string|auto|char|void|size_t)\s+"
)

def strip_type(s: str) -> str:
    """Remove C++ type keywords from a declaration."""
    return CPP_TYPES.sub("", s)


# ── Line-by-line C++ → Python conversion ─────────────────────────────────────

def convert_line(raw: str) -> str | None:
    """
    Convert one C++ line to Python. Returns None to drop the line.
    """
    line    = raw.rstrip()
    stripped = line.lstrip()
    indent  = line[: len(line) - len(stripped)]

    # Drop preprocessor / include / using / class boilerplate
    if re.match(r"#|using\s+namespace|public\s+class|public\s+static|System\.", stripped):
        return None
    # Drop opening braces on their own line
    if stripped == "{":
        return None
    # Drop closing braces  (we use indentation in Python)
    if stripped == "}":
        return None

    # main() → just keep the body by returning None for the signature
    if re.match(r"int\s+main\s*\(", stripped):
        return None

    # return 0; → drop (it's main's return, not meaningful)
    if re.match(r"return\s+0\s*;", stripped):
        return None

    # return expr; → return expr
    m = re.match(r"return\s+(.*?)\s*;$", stripped)
    if m:
        return indent + f"return {m.group(1)}"

    # cout << a << b << endl;  →  print(a, b)
    m = re.match(r"cout\s*<<(.+?)\s*(?:<<\s*endl|<<\s*\"\\n\")?\s*;$", stripped)
    if m:
        parts = [p.strip() for p in m.group(1).split("<<")]
        args  = ", ".join(p for p in parts if p not in {"endl", '"\\n"', "'\\n'"})
        return indent + f"print({args})"

    # for (init; cond; update) {
    m = re.match(r"for\s*\(\s*(.*?)\s*;\s*(.*?)\s*;\s*(.*?)\s*\)\s*\{?$", stripped)
    if m:
        init, cond, update = m.group(1), m.group(2), m.group(3)
        # Try to convert to range()
        # Pattern: int i = start; i < end; i++ / i += step
        ri = re.match(r"(?:int\s+)?(\w+)\s*=\s*(.+)", init)
        rc = re.match(r"(\w+)\s*([<>]=?)\s*(.+)",    cond)
        ru = re.match(r"(\w+)\s*(\+\+|--|[+\-*/]=\s*\d+)", update)
        if ri and rc and ru and ri.group(1) == rc.group(1) == ru.group(1):
            var   = ri.group(1)
            start = ri.group(2).strip()
            end   = rc.group(3).strip()
            op    = rc.group(2)
            step  = "1"
            if ru.group(2) == "--":  step = "-1"
            elif "+=" in ru.group(2): step = ru.group(2).replace("+=","").strip()
            elif "-=" in ru.group(2): step = "-" + ru.group(2).replace("-=","").strip()
            # Adjust end for exclusive/inclusive
            if op == "<":  end_expr = end
            elif op == "<=": end_expr = f"{end}+1"
            elif op == ">":  end_expr = end; step = f"-{step}"; end_expr = f"{end}-1"
            else:            end_expr = end
            if step == "1":
                return indent + f"for {var} in range({start}, {end_expr}):"
            else:
                return indent + f"for {var} in range({start}, {end_expr}, {step}):"
        # Fallback: keep as while-style
        py_init = strip_type(init).rstrip(";")
        return indent + f"{py_init}\nwhile {cond}:"

    # while (cond) {
    m = re.match(r"while\s*\((.+)\)\s*\{?$", stripped)
    if m:
        cond = m.group(1)
        return indent + f"while {cond}:"

    # if (cond) {
    m = re.match(r"if\s*\((.+)\)\s*\{?$", stripped)
    if m:
        cond = m.group(1)
        return indent + f"if {cond}:"

    # else if (cond) {
    m = re.match(r"else\s+if\s*\((.+)\)\s*\{?$", stripped)
    if m:
        cond = m.group(1)
        return indent + f"elif {cond}:"

    # else {
    if re.match(r"else\s*\{?$", stripped):
        return indent + "else:"

    # Variable declaration:  int x = expr;  /  auto x = expr;
    m = re.match(r"(?:int|long long|long|unsigned|double|float|bool|string|auto|char)\s+(\w+)\s*=\s*(.*?)\s*;$", stripped)
    if m:
        var, expr = m.group(1), m.group(2)
        # bool literals
        expr = expr.replace("true", "True").replace("false", "False")
        return indent + f"{var} = {expr}"

    # Variable declaration without initializer:  int x;
    m = re.match(r"(?:int|long long|long|double|float|bool|string|auto|char)\s+(\w+)\s*;$", stripped)
    if m:
        var = m.group(1)
        return indent + f"{var} = 0"

    # Assignment / update (no type keyword):  x = expr;  x += y;  x++;
    if ";" in stripped and not stripped.startswith("//"):
        stmt = stripped.rstrip(";").strip()
        stmt = stmt.replace("true", "True").replace("false", "False")
        # i++  →  i += 1
        stmt = re.sub(r"(\w+)\+\+", r"\1 += 1", stmt)
        stmt = re.sub(r"(\w+)--",   r"\1 -= 1", stmt)
        # Remove any remaining type prefix
        stmt = strip_type(stmt).strip()
        if stmt:
            return indent + stmt
    
    return None


def cpp_to_python(cpp_code: str) -> str:
    """Best-effort C++ -> Python conversion for simple iterative code."""
    lines  = cpp_code.splitlines()

    # ── Extract body of main() only ─────────────────────────────────
    in_main = False
    depth   = 0
    body    = []
    for line in lines:
        stripped = line.strip()
        if re.match(r"int\s+main\s*\(", stripped):
            in_main = True
            depth   = stripped.count("{") - stripped.count("}")
            continue
        if in_main:
            depth += stripped.count("{") - stripped.count("}")
            if depth <= 0:
                break
            body.append(line)

    # Fallback: use all lines if main() wasn't found
    if not body:
        body = lines

    output = []
    brace_depth  = 0
    indent_level = 0  # current Python indentation level (in units of 4 spaces)

    for raw_line in body:
        stripped = raw_line.strip()
        if not stripped:
            continue

        open_b  = stripped.count("{")
        close_b = stripped.count("}")

        # Close brace(s) first → decrease indent before converting
        if close_b > open_b:
            for _ in range(close_b - open_b):
                indent_level = max(0, indent_level - 1)
            # A line like "} else {" should be converted at the new lower indent
            fake_line = " " * (indent_level * 4) + stripped
            converted = convert_line(fake_line)
            if converted is not None:
                output.append(converted)
            # If there's an opening brace too (e.g. "} else {") increase again
            if open_b > 0:
                indent_level += open_b

        # Open brace(s) only → convert first, then increase indent
        elif open_b > close_b:
            fake_line = " " * (indent_level * 4) + stripped
            converted = convert_line(fake_line)
            if converted is not None:
                output.append(converted)
            indent_level += (open_b - close_b)

        # No braces → convert at current indent
        else:
            fake_line = " " * (indent_level * 4) + stripped
            converted = convert_line(fake_line)
            if converted is not None:
                output.append(converted)

    result = "\n".join(output)
    return textwrap.dedent(result)


# ── Java → Python (simpler — same idea) ──────────────────────────────────────

JAVA_TYPES = re.compile(
    r"\b(int|long|double|float|boolean|String|char|void|public|private|protected|static|class|void)\s+"
)

def java_to_python(java_code: str) -> str:
    """Best-effort Java → Python conversion for simple iterative code."""
    # Strip class / method boilerplate
    # Keep only what's inside main()
    lines = java_code.splitlines()
    in_main = False
    depth   = 0
    body    = []

    for line in lines:
        stripped = line.strip()
        if re.search(r"void\s+main|public\s+static.*main", stripped):
            in_main = True
            depth   = stripped.count("{") - stripped.count("}")
            continue
        if in_main:
            depth += stripped.count("{") - stripped.count("}")
            if depth <= 0:
                break
            body.append(line)

    if not body:
        # Fallback: just use all lines
        body = lines

    # Build fake C++-like code and reuse cpp converter
    fake_cpp = "\n".join(body)
    # Fix Java specifics
    fake_cpp = fake_cpp.replace("System.out.println", "cout << ").replace("System.out.print", "cout << ")
    fake_cpp = fake_cpp.replace("true", "True").replace("false", "False")
    fake_cpp = re.sub(r"\bboolean\b", "bool", fake_cpp)
    fake_cpp = re.sub(r"\bString\b",  "str",  fake_cpp)

    # Now convert using the same cpp_to_python (it handles the common patterns)
    converted_lines = []
    for raw in fake_cpp.splitlines():
        result = convert_line(raw)
        if result is not None:
            converted_lines.append(result)
    return "\n".join(converted_lines)


# ── Public entry point ────────────────────────────────────────────────────────

def trace_cpp_steps(cpp_code: str, max_steps: int = 2000) -> dict:
    """Convert C++ to Python then run step tracer. Returns same dict as trace_steps()."""
    python_code = cpp_to_python(cpp_code)
    if not python_code.strip():
        return {
            "mode": "step",
            "snapshots": [],
            "source_lines": cpp_code.splitlines(),
            "final_vars": {},
            "total_steps": 0,
            "truncated": False,
            "error": "Could not convert C++ to runnable Python",
            "graph_detected": False,
            "graph_data": None,
        }

    result = trace_steps(python_code, max_steps=max_steps)
    # Replace source_lines with original C++ lines so the viewer shows C++ code
    result["source_lines"] = ["# C++ (visualized):"] + cpp_code.splitlines()
    return result


def trace_java_steps(java_code: str, max_steps: int = 2000) -> dict:
    """Convert Java to Python then run step tracer. Returns same dict as trace_steps()."""
    python_code = java_to_python(java_code)
    if not python_code.strip():
        return {
            "mode": "step",
            "snapshots": [],
            "source_lines": java_code.splitlines(),
            "final_vars": {},
            "total_steps": 0,
            "truncated": False,
            "error": "Could not convert Java to runnable Python",
            "graph_detected": False,
            "graph_data": None,
        }

    result = trace_steps(python_code, max_steps=max_steps)
    result["source_lines"] = ["# Java (visualized):"] + java_code.splitlines()
    return result
