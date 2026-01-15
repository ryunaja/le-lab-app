import logging
import os
from contextlib import asynccontextmanager
from dataclasses import dataclass
from random import randint
from typing import Any

from databases import Database
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Configure CORS origins from env var ALLOWED_ORIGINS (comma-separated) or VITE_API_URL (single URL).
# Fallback to the frontend origin so the frontend dev server can call the API.
# If ALLOWED_ORIGINS or VITE_API_URL is set to "*", treat that as a wildcard.
_allowed_origins_env = (
    os.getenv("ALLOWED_ORIGINS") or os.getenv("VITE_API_URL") or "http://localhost:3000"
)
if isinstance(_allowed_origins_env, str) and _allowed_origins_env.strip() == "*":
    origins = ["*"]
else:
    origins = [
        o.strip().rstrip("/") for o in _allowed_origins_env.split(",") if o.strip()
    ]

# Ensure the common frontend dev origin is allowed (unless wildcard is used).
if origins != ["*"] and "http://localhost:3000" not in origins:
    origins.insert(0, "http://localhost:3000")

allow_credentials = False if origins == ["*"] else True

# Read DATABASE_URL that the start script / docker-compose supplies.
# The start script constructs DATABASE_URL from Docker secrets if needed.
DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://postgres:postgres@postgres_db:5432/appdb"
)

# Create a databases.Database instance (async)
database = Database(DATABASE_URL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Connect to the database when the app starts
    await database.connect()
    # create table if it doesn't exist (safe to run multiple times)
    await database.execute("""
        CREATE TABLE IF NOT EXISTS messages (
          id SERIAL PRIMARY KEY,
          text TEXT NOT NULL,
          created_at TIMESTAMP DEFAULT now()
        );
        """)
    # Log configured CORS origins and whether credentials are allowed.
    # These names are resolved at runtime when the lifespan runs.
    try:
        logger.info(
            "CORS configured origins: %s; allow_credentials=%s",
            origins,
            allow_credentials,
        )
    except Exception:
        # If origins or allow_credentials are not yet defined, log that fact.
        logger.info("CORS configuration not available at startup")

    yield
    # Disconnect when the app stops
    await database.disconnect()


app = FastAPI(lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)


class PostMessage(BaseModel):
    text: str


@dataclass
class TextMessage:
    id: int | None
    text: str | None
    date: Any
    index: int


class HealthResponse(BaseModel):
    message: str
    db_value: int | None = None


@app.get("/healthCheck", response_model=HealthResponse)
async def healthCheck():
    """
    Example endpoint that demonstrates a simple DB query using the
    async `databases` package. It runs a trivial `SELECT 1 AS value`
    so the endpoint works even if no application tables exist yet.
    """
    row = await database.fetch_one(query="SELECT 1 AS value")
    value = row["value"] if row else None
    return HealthResponse(message="Hello world", db_value=value)


@app.get("/getMessage/{idx_from}/{idx_to}")
async def getMessage(idx_from: int, idx_to: int):
    rows = await database.fetch_all(query="SELECT * FROM messages;")
    values = []
    for idx, row in enumerate(rows):
        values.append(
            TextMessage(
                row["id"] if row else None,
                row["text"] if row else None,
                row["created_at"] if row else None,
                idx + idx_from,
            )
        )
    return {"messages": values[idx_from:idx_to]}


@app.post("/sendMessage")
async def sendMessage(message: PostMessage):
    await database.execute(
        "INSERT INTO messages (id, text) VALUES (:id, :text)",
        {"id": randint(0, 0xFFFFFFF), "text": message.text},  # pyright: ignore
    )
    return 0


@app.get("/maxIndex")
async def maxIndex():
    rows = await database.fetch_all(query="SELECT * FROM messages;")
    return {"maxIndex": len(rows)}
