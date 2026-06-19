# Recursion Visualization Backend

FastAPI service that executes a pasted Python function in a short-lived child process and returns JSON execution snapshots for visualization.

## Run

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

The frontend dev server proxies `/api/*` to `http://127.0.0.1:8000`, so keep FastAPI on port `8000` unless you also update `frontend/vite.config.ts` or set `VITE_API_BASE`.

## Health and Routes

```bash
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/api/health
```

Trace is available at both paths:

- `POST /trace`
- `POST /api/trace`

The server logs startup routes, request method/path/status/duration, trace summary, timeouts, and execution errors.

Development error responses include tracebacks by default. Disable them with:

```bash
set TRACE_DEBUG_ERRORS=0
```

## Smoke Test

```bash
python scripts/smoke_trace.py
```

Expected output for the bundled Fibonacci trace includes `"result": 5` and non-zero `snapshots` / `finalTree` counts. The script also verifies that the tracer payload can be encoded as JSON.

## Trace contract

`POST /trace` accepts:

```json
{
  "code": "def fib(n):\n    if n <= 1:\n        return n\n    return fib(n - 1) + fib(n - 2)",
  "function_name": "fib",
  "args": [5],
  "kwargs": {},
  "max_steps": 800,
  "timeout_seconds": 3
}
```

The response contains `snapshots`, each with a tree of call nodes, the active node, execution path, stack, changed locals/globals, return values, and recursion depth.
