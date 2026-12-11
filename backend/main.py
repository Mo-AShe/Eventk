from fastapi import FastAPI, HTTPException
from supabase import Client

from config import get_settings
from supabase_client import get_supabase_client

app = FastAPI(title="Eventk API", version="0.1.0")


@app.get("/health")
+def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/supabase")
def supabase_health() -> dict[str, str]:
    try:
        client: Client = get_supabase_client()
        client.table("profiles").select("id").limit(1).execute()
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Supabase connection check failed: {exc}",
        ) from exc

    return {"status": "connected"}
