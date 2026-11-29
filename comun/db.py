"""Conexión compartida a PostgreSQL para las tres aplicaciones.

La contraseña se lee del `.env` en la raíz del proyecto; nunca se escribe
en el código ni se versiona. Las apps importan `DB_CONFIG` y `conectar()`.
"""

import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

DB_CONFIG = {
    "host": "localhost",
    "port": 5432,
    "dbname": "ganesha",
    "user": "postgres",
    "password": os.getenv("DB_PASSWORD", ""),
    "connect_timeout": 5,
}


def conectar(**overrides) -> psycopg.Connection:
    """Devuelve una conexión nueva usando la configuración común."""
    config = {**DB_CONFIG, **overrides}
    return psycopg.connect(**config)
