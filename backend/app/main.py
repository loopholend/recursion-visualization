from __future__ import annotations

import logging
import os
import time
import traceback

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.requests import Request

from .models import SyntaxDiagnostic, SyntaxValidationRequest, SyntaxValidationResponse, TraceRequest, TraceResponse, StepTraceResponse
from .tracer import InstrumentationError, TraceExecutionError, analyze_program, run_trace_with_timeout, safe_compile

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("recursion_visualizer.api")
DEVELOPMENT_ERRORS = os.getenv("TRACE_DEBUG_ERRORS", "1") not in {"0", "false", "False"}

app = FastAPI(title="Recursion Visualization API", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=r"http://(localhost|127\.0\.0\.1):\d+",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["content-type"],
)


@app.on_event("startup")
async def log_routes() -> None:
    routes = sorted(
        f"{','.join(route.methods or [])} {route.path}"
        for route in app.routes
        if getattr(route, "methods", None)
    )
    logger.info("FastAPI recursion visualizer started")
    logger.info("Registered routes: %s", " | ".join(routes))


@app.middleware("http")
async def log_requests(request: Request, call_next):
    start = time.perf_counter()
    logger.info("request start method=%s path=%s", request.method, request.url.path)
    try:
        response = await call_next(request)
    except Exception:
        logger.exception("unhandled request error method=%s path=%s", request.method, request.url.path)
        raise
    duration_ms = (time.perf_counter() - start) * 1000
    logger.info(
        "request done method=%s path=%s status=%s duration_ms=%.1f",
        request.method, request.url.path, response.status_code, duration_ms,
    )
    return response


@app.get("/health")
@app.get("/api/health")
def health() -> dict[str, str]:
    # Report which language tools are available
    from .java_tracer import tools_available as java_ok, JAVAC
    from .cpp_tracer  import tools_available as cpp_ok,  GPP
    return {
        "status":   "ok",
        "service":  "recursion-visualization-api",
        "python":   "available",
        "java":     f"available ({JAVAC})" if java_ok() else "unavailable (install JDK)",
        "cpp":      f"available ({GPP})"   if cpp_ok()  else "unavailable (install g++/MinGW)",
    }


# ── Validate ───────────────────────────────────────────────────────────────────

@app.post("/validate", response_model=SyntaxValidationResponse)
@app.post("/api/validate", response_model=SyntaxValidationResponse)
def validate_code(request: SyntaxValidationRequest) -> SyntaxValidationResponse:
    lang = (request.language or "python").lower()

    # ── Java ──
    if lang == "java":
        try:
            from .java_tracer import validate_java
            return validate_java(request.code)
        except Exception as exc:
            logger.exception("java validation error")
            return SyntaxValidationResponse(
                valid=False,
                diagnostics=[SyntaxDiagnostic(message=f"Validation error: {exc}")],
            )

    # ── C++ ──
    if lang in ("cpp", "c++"):
        try:
            from .cpp_tracer import validate_cpp
            return validate_cpp(request.code)
        except Exception as exc:
            logger.exception("cpp validation error")
            return SyntaxValidationResponse(
                valid=False,
                diagnostics=[SyntaxDiagnostic(message=f"Validation error: {exc}")],
            )

    # ── Python (default) ──
    try:
        _, transformed_tree, transformed_source = safe_compile(request.code, debug=False)
        analysis = analyze_program(transformed_tree)
        return SyntaxValidationResponse(
            valid=True,
            diagnostics=[],
            transformed_code=transformed_source,
            recursive_functions=sorted(analysis.recursive_functions),
            entrypoint_preview=analysis.entrypoint_preview,
        )
    except InstrumentationError as exc:
        logger.info("syntax validation failed: %s", exc)
        return SyntaxValidationResponse(
            valid=False,
            diagnostics=[
                SyntaxDiagnostic(
                    message=str(exc),
                    line=exc.line,
                    column=exc.column,
                    end_line=exc.end_line,
                    end_column=exc.end_column,
                    preview=exc.preview,
                )
            ],
            transformed_code=exc.transformed_source,
        )
    except Exception as exc:
        tb = traceback.format_exc()
        logger.exception("syntax validation internal error")
        return SyntaxValidationResponse(
            valid=False,
            diagnostics=[
                SyntaxDiagnostic(
                    message=f"{exc.__class__.__name__}: {exc}\n{tb}" if DEVELOPMENT_ERRORS else str(exc),
                )
            ],
        )


# ── Trace ──────────────────────────────────────────────────────────────────────

@app.post("/trace")
@app.post("/api/trace")
def trace(request: TraceRequest):
    lang = (request.language or "python").lower()
    logger.info("trace requested language=%s max_steps=%s timeout=%s", lang, request.max_steps, request.timeout_seconds)

    try:
        # ── Java ──
        if lang == "java":
            # Try recursion tracer first; fall back to step tracer if no recursion
            try:
                from .java_tracer import run_java_trace
                response = run_java_trace(
                    request.code,
                    max_snapshots=request.max_snapshots,
                    timeout=request.timeout_seconds,
                )
            except RuntimeError as exc:
                if "recursive" in str(exc).lower() or "no recursive" in str(exc).lower():
                    logger.info("java: no recursion detected, falling back to step tracer")
                    from .cpp_step_tracer import trace_java_steps
                    raw = trace_java_steps(request.code, max_steps=min(request.max_steps, 2000))
                    step_resp = StepTraceResponse(**raw)
                    logger.info("step trace completed snapshots=%s truncated=%s", step_resp.total_steps, step_resp.truncated)
                    return step_resp
                raise

        # ── C++ ──
        elif lang in ("cpp", "c++"):
            # Try recursion tracer first; fall back to step tracer if no recursion
            try:
                from .cpp_tracer import run_cpp_trace
                response = run_cpp_trace(
                    request.code,
                    max_snapshots=request.max_snapshots,
                    timeout=request.timeout_seconds,
                )
            except RuntimeError as exc:
                if "recursive" in str(exc).lower() or "no recursive" in str(exc).lower():
                    logger.info("cpp: no recursion detected, falling back to step tracer")
                    from .cpp_step_tracer import trace_cpp_steps
                    raw = trace_cpp_steps(request.code, max_steps=min(request.max_steps, 2000))
                    step_resp = StepTraceResponse(**raw)
                    logger.info("step trace completed snapshots=%s truncated=%s", step_resp.total_steps, step_resp.truncated)
                    return step_resp
                raise

        # ── Python (default) ──
        else:
            # Auto-detect: if no recursive functions found, use step tracer
            try:
                _, transformed_tree, _ = safe_compile(request.code, debug=False)
                analysis = analyze_program(transformed_tree)
                has_recursion = bool(analysis.recursive_functions)
            except Exception:
                has_recursion = False

            if not has_recursion:
                from .step_tracer import trace_steps
                raw = trace_steps(request.code, max_steps=min(request.max_steps, 2000))
                step_resp = StepTraceResponse(**raw)
                logger.info(
                    "step trace completed snapshots=%s truncated=%s graph=%s",
                    step_resp.total_steps, step_resp.truncated, step_resp.graph_detected,
                )
                return step_resp  # type: ignore[return-value]

            response = run_trace_with_timeout(request)

        logger.info(
            "trace completed language=%s snapshots=%s nodes=%s result=%s",
            lang, len(response.snapshots), len(response.final_tree), response.result,
        )
        return response


    except TimeoutError as exc:
        tb = traceback.format_exc()
        logger.warning("trace timeout: %s\n%s", exc, tb)
        raise HTTPException(
            status_code=408,
            detail={"error": str(exc), "traceback": tb} if DEVELOPMENT_ERRORS else str(exc),
        ) from exc
    except TraceExecutionError as exc:
        logger.error("trace execution error:\n%s", exc)
        raise HTTPException(
            status_code=400,
            detail={"error": "Trace execution failed", "traceback": str(exc)} if DEVELOPMENT_ERRORS else "Trace execution failed",
        ) from exc
    except Exception as exc:
        tb = traceback.format_exc()
        logger.exception("trace internal error")
        raise HTTPException(
            status_code=500,
            detail={"error": str(exc), "traceback": tb} if DEVELOPMENT_ERRORS else str(exc),
        ) from exc
