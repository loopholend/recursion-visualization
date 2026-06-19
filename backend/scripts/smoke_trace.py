from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.models import TraceRequest
from app.tracer import run_trace_with_timeout


CODE = """calls = 0

def fib(n):
    global calls
    calls = calls + 1
    if n <= 1:
        return n
    left = fib(n - 1)
    right = fib(n - 2)
    total = left + right
    return total

result = fib(5)
"""


def main() -> None:
    response = run_trace_with_timeout(
        TraceRequest(
            code=CODE,
            max_steps=900,
            max_snapshots=900,
            timeout_seconds=4,
        )
    )
    payload = response.model_dump(by_alias=True)
    json.dumps(payload)
    print(
        json.dumps(
            {
                "function": response.function_name,
                "result": response.result,
                "snapshots": len(response.snapshots),
                "finalTree": len(response.final_tree),
                "recursiveFunctions": response.recursive_functions,
                "entrypoint": response.entrypoint_preview,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
