# Recursion Visualizer 🌳

A live, step-by-step **code execution visualizer** for Python, Java, and C++.

Visualize:
- **Recursive call trees** — function calls shown as an interactive tree (fib, factorial, merge sort, BFS, DFS, etc.)
- **Iterative execution** — for/while loops, if/else branches, variable assignments shown as horizontal flowchart boxes
- **Graph traversal** — BFS/DFS with animated node coloring

---

## Features

| Feature | Detail |
|---|---|
| 🐍 Python | Full recursion tree + step-by-step iterative tracer |
| ☕ Java | Recursion tree visualization |
| ⚡ C++ | Recursion tree + C→Python transpiler for iterative code |
| 🌿 Recursion tree | Interactive, zoomable, with DP/memoization detection |
| 🔀 If/else | ✓ green / ✗ red condition boxes |
| 📊 Graph | BFS/DFS graph rendered alongside execution |
| ▶ Playback | Step-by-step, auto-play, adjustable speed |

---

## Getting Started

### Backend (FastAPI + Python)

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### Frontend (Vite + React + TypeScript)

```bash
cd frontend
npm install
npm run dev
```

Open **http://127.0.0.1:5173**

---

## Project Structure

```
recursion-visualization/
├── backend/
│   └── app/
│       ├── main.py           # FastAPI routes
│       ├── tracer.py         # Python recursion tracer
│       ├── step_tracer.py    # Python iterative step tracer
│       ├── cpp_tracer.py     # C++ recursion tracer (g++)
│       ├── cpp_step_tracer.py# C++ → Python transpiler
│       ├── java_tracer.py    # Java recursion tracer
│       └── models.py         # Pydantic models
└── frontend/
    └── src/
        ├── App.tsx
        ├── api.ts
        ├── types.ts
        └── components/
            ├── FlowCanvas.tsx     # Recursion tree (React Flow)
            ├── StepCanvas.tsx     # Iterative step visualizer
            ├── RecursionNode.tsx  # Call node card
            ├── CodePanel.tsx      # Code editor + language tabs
            └── ReplayControls.tsx # Step playback controls
```

---

## Tech Stack

- **Frontend**: React 18, TypeScript, Vite, React Flow (@xyflow/react)
- **Backend**: Python 3.11+, FastAPI, Uvicorn
- **Tracing**: `sys.settrace` (Python), `g++` (C++), `javac`/`java` (Java)
