# Eventk

Eventk is a university event-management project built with HTML, CSS, vanilla
JavaScript, FastAPI, and Supabase. The current setup is Phase 1 only: backend
startup, Supabase configuration, and the database schema and row-level
security policies.

## Requirements

- Python 3.10 or later
- A Supabase project
- Visual Studio Code with the Python extension

## Setup in VS Code (Windows)

1. Open the `eventk` folder in VS Code.
2. Open **Terminal → New Terminal** and create a virtual environment:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell blocks activation, use the interpreter directly:
   `.\.venv\Scripts\python.exe`.
3. Install the backend requirements:

   ```powershell
   python -m pip install -r backend\requirements.txt
   ```
4. In VS Code, choose **Python: Select Interpreter** and select
   `.venv\Scripts\python.exe`.
5. In the Supabase dashboard, open **SQL Editor**, run `database\schema.sql`,
   then run `database\policies.sql`.
6. Copy `.env.example` to `.env`. Set `SUPABASE_URL` and `SUPABASE_KEY` using
   your Supabase project's API URL and publishable (or legacy anon) key.
   Do not use a service-role key.
7. From the `eventk` folder, start the API:

   ```powershell
   python -m uvicorn main:app --app-dir backend --reload
   ```
8. Open <http://127.0.0.1:8000/docs>. `GET /health` checks the API process;
   `GET /health/supabase` checks that the configured key can query the
   `profiles` table.

The Supabase health check requires a reachable Supabase project and the schema
to have been applied. Without credentials, the API still starts and `/health`
remains available; the Supabase health endpoint reports a configuration or
connection error.
