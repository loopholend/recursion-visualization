from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class TraceRequest(BaseModel):
    code: str
    language: str = "python"          # "python" | "java" | "cpp"
    function_name: str | None = None
    args: list[Any] = Field(default_factory=list)
    kwargs: dict[str, Any] = Field(default_factory=dict)
    max_steps: int = 800
    max_snapshots: int = 800
    max_recursion_depth: int = 80
    timeout_seconds: float = 3.0


class SyntaxDiagnostic(BaseModel):
    message: str
    line: int | None = None
    column: int | None = None
    end_line: int | None = None
    end_column: int | None = None
    preview: str | None = None


class SyntaxValidationRequest(BaseModel):
    code: str
    language: str = "python"          # "python" | "java" | "cpp"


class SyntaxValidationResponse(BaseModel):
    valid: bool
    diagnostics: list[SyntaxDiagnostic] = Field(default_factory=list)
    transformed_code: str | None = None
    recursive_functions: list[str] = Field(default_factory=list)
    entrypoint_preview: str | None = None


class VariableChange(BaseModel):
    name: str
    before: Any = None
    after: Any
    scope: Literal["local", "global"]


class ExecutionNode(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    parent_id: str | None = Field(default=None, alias="parentId")
    function_name: str = Field(alias="function")
    locals: dict[str, Any] = Field(default_factory=dict)
    globals: dict[str, Any] = Field(default_factory=dict)
    depth: int
    return_value: Any = Field(default=None, alias="returnValue")
    line: int
    children: list["ExecutionNode"] = Field(default_factory=list)


class CallNode(BaseModel):
    id: str
    parent_id: str | None = None
    function_name: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    depth: int
    status: Literal["active", "returned", "pending"] = "active"
    return_value: Any = None
    changed_locals: list[VariableChange] = Field(default_factory=list)
    changed_globals: list[VariableChange] = Field(default_factory=list)
    locals: dict[str, Any] = Field(default_factory=dict)
    globals: dict[str, Any] = Field(default_factory=dict)
    line: int = 0
    children: list["CallNode"] = Field(default_factory=list)


class TraceSnapshot(BaseModel):
    step: int
    event: Literal["call", "line", "return", "exception"]
    active_node_id: str | None = None
    call_stack: list[str] = Field(default_factory=list)
    execution_path: list[str] = Field(default_factory=list)
    tree: list[CallNode] = Field(default_factory=list)
    execution_tree: list[ExecutionNode] = Field(default_factory=list)
    message: str | None = None


class TraceResponse(BaseModel):
    mode: str = "recursion"          # "recursion" | "step"
    function_name: str
    result: Any = None
    snapshots: list[TraceSnapshot]
    final_tree: list[CallNode]
    recursive_functions: list[str] = Field(default_factory=list)
    entrypoint_preview: str | None = None
    recursive_call_stats: dict[str, Any] = Field(default_factory=dict)


# ── Step-mode models ────────────────────────────────────────────────────────────

class StepSnapshot(BaseModel):
    step: int
    line: int
    event: str                              # "line" | "call" | "return"
    vars: dict[str, Any] = Field(default_factory=dict)
    changed: list[str] = Field(default_factory=list)
    source_line: str = ""


class StepTraceResponse(BaseModel):
    mode: str = "step"
    snapshots: list[StepSnapshot]
    source_lines: list[str]
    final_vars: dict[str, Any] = Field(default_factory=dict)
    total_steps: int
    truncated: bool = False
    error: str | None = None
    graph_detected: bool = False
    graph_data: dict[str, Any] | None = None

