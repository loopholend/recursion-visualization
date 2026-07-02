# System Documentation: Recursion Visualizer

This is the single source of truth for the **Recursion Visualizer** project. 

---

## 1. Project Overview

* **Project Name**: Recursion Visualizer
* **Description**: A live, step-by-step code execution visualizer for Python, Java, and C++.
* **Purpose**: To help developers and students visualize recursive call trees and iterative execution flows (loops, branches) directly from source code.
* **Tech Stack**:
  * **Backend**: Python, FastAPI, Uvicorn
  * **Frontend**: React 18, TypeScript, Vite, React Flow (@xyflow/react)
* **Architecture**: Client-server model. The React frontend sends source code to the FastAPI backend, which executes it using language-specific tracers (`sys.settrace` for Python, compiled tracing for C++/Java, transpilation for step tracing) and returns execution snapshots to the frontend for visualization.

---

## 2. Project Structure

```
recursion-visualization/
├── backend/           # Python FastAPI backend
│   ├── app/           # Core backend application logic (routers, tracers)
│   ├── scripts/       # Utility scripts for testing
│   └── requirements.txt # Python dependencies
├── frontend/          # React Vite frontend
│   ├── src/           # Frontend source code (components, API, styling)
│   ├── public/        # Static assets
│   ├── package.json   # Node dependencies
│   └── vite.config.ts # Vite configuration
└── System.md          # This documentation file
```

---

## 3. Prerequisites

* **Python**: 3.11 or higher
* **Node.js**: v18 or higher (with `npm`)
* **C++ Compiler (Optional)**: `g++` (MinGW-w64 on Windows or Clang) required to trace C++ code.
* **Java SDK (Optional)**: `javac` and `java` required to trace Java code.

---

## 4. Installation

1. **Clone repository**
   ```bash
   git clone https://github.com/loopholend/recursion-visualization.git
   cd recursion-visualization
   ```

2. **Install Backend**
   ```bash
   cd backend
   pip install -r requirements.txt
   ```

3. **Install Frontend**
   ```bash
   cd ../frontend
   npm install
   ```

---

## 5. Running the Project

**Start the Backend (from `backend/` directory):**
```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

**Start the Frontend (from `frontend/` directory):**
```bash
npm run dev
```

---

## 6. Local URLs

| Service  | URL                              | Port |
| -------- | -------------------------------- | ---- |
| Frontend | http://127.0.0.1:5173            | 5173 |
| Backend  | http://127.0.0.1:8000            | 8000 |
| Swagger  | http://127.0.0.1:8000/docs       | 8000 |

---

## 7. Environment Variables

### Frontend (`frontend/.env`)
```
VITE_API_BASE=/api
```
* `VITE_API_BASE`: (Optional) Base URL for API requests. Defaults to `/api` which relies on the Vite proxy defined in `vite.config.ts` to route to the backend on port 8000.

### Backend
No environment variables are strictly required for local development.

---

## 8. Default Login Credentials

*N/A - This project currently does not implement authentication or user accounts.*

---

## 9. Seed Data

*N/A - This project visualizes code execution dynamically and does not rely on a persistent database with seed data.*

---

## 10. API Documentation

### Validate Syntax
* **Method**: POST
* **URL**: `/api/validate`
* **Request Body**: `{"code": "string", "language": "string"}` (language can be python, java, cpp)
* **Response**: `{"valid": boolean, "diagnostics": [...], "transformed_code": "string", ...}`
* **Description**: Validates the syntax of the provided code and attempts to detect recursive functions.

### Trace Execution
* **Method**: POST
* **URL**: `/api/trace`
* **Request Body**: `{"code": "string", "language": "string", "max_snapshots": int, "max_steps": int, "timeout_seconds": int}`
* **Response**: A JSON object containing either `snapshots` and `final_tree` (for recursion mode) or `snapshots` and `total_steps` (for step mode).
* **Description**: Executes the code and records state changes, call stacks, and return values.

### Health Check
* **Method**: GET
* **URL**: `/api/health`
* **Response**: `{"status": "ok", "service": "FastAPI Tracer"}`
* **Description**: Simple endpoint to verify the backend is running.

---

## 11. Database

*N/A - This project does not use a database.*

---

## 12. Roles and Permissions

*N/A - No roles or permissions are currently implemented.*

---

## 13. Features

```
✅ Python recursion tree visualization
✅ Python iterative step tracing (loops, conditionals, assignments)
✅ C++ recursion visualization (via g++)
✅ C++ iterative step tracing (via Python transpilation)
✅ Java recursion visualization
✅ BFS/DFS graph animation
✅ Dynamic overlapping subproblem (DP/memoization) detection
✅ Syntax validation
⬜ Support for Java iterative step tracing
⬜ User accounts / saved code snippets
```

---

## 14. External Services

*N/A - The application is entirely self-contained and does not rely on external 3rd-party services.*

---

## 15. Common Commands

```bash
# Start backend
cd backend
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

# Start frontend
cd frontend
npm run dev

# Run TypeScript type checking on frontend
cd frontend
npx tsc --noEmit
```

---

## 16. Troubleshooting

* **C++ Tracing Fails**: Ensure `g++` is installed and available in your system `PATH`. On Windows, install MinGW-w64.
* **Port 8000 Already in Use**: If the backend fails to start, another process might be using port 8000. Kill it or start the backend on a different port (update `vite.config.ts` proxy if you change the backend port).
* **API Network Errors in Frontend**: Ensure the backend is running and the Vite proxy is correctly forwarding `/api` requests to `http://127.0.0.1:8000`.

---

## 17. Development Notes

* **Python Tracing Engine**: The core python tracer uses `sys.settrace` to monitor line executions, local variables, and call/return events.
* **Step Mode Layout**: Iterative execution (loops/if-else) uses a custom horizontal flat layout (`StepCanvas.tsx`) rather than the tree layout to avoid deep nesting and incorrect "overlapping subproblem" warnings.
* **C++ Iterative Fallback**: Because `sys.settrace` isn't available for C++, iterative C++ code is transpiled to equivalent Python code using custom logic in `cpp_step_tracer.py` before tracing.

---

## 18. Changelog

```
v1.0.0
- Initial implementation
- Python recursion tree and iterative step-tracer
- C++ recursion and iterative tracing
- Java recursion tracing
- Dark-mode React Flow UI
```
