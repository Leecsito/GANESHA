"""Backend del panel administrativo GANESHA (admisha) en el puerto 8001."""

import asyncio
import os
from pathlib import Path

import psycopg
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

DB_CONFIG = {
    "host": "localhost",
    "port": 5432,
    "dbname": "ganesha",
    "user": "postgres",
    "password": os.getenv("DB_PASSWORD", ""),
    "connect_timeout": 5,
}

ADMISHA_DIR = BASE_DIR / "admisha"

app = FastAPI(title="GANESHA Admin")


class LoginRequest(BaseModel):
    correo: str
    password: str


@app.post("/api/login")
def login(body: LoginRequest):
    """Login de demostración usando los hashes MD5 existentes."""
    try:
        with psycopg.connect(**DB_CONFIG) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, nombre, correo FROM funcionarios "
                    "WHERE correo = %s AND password_hash = md5(%s)",
                    (body.correo.strip().lower(), body.password),
                )
                fila = cur.fetchone()
    except psycopg.Error:
        raise HTTPException(
            status_code=503,
            detail="No se pudo conectar con PostgreSQL",
        )

    if not fila:
        raise HTTPException(status_code=401, detail="Correo o contraseña incorrectos")

    return {
        "ok": True,
        "funcionario": {"id": fila[0], "nombre": fila[1], "correo": fila[2]},
    }


def consultar_reportes(desde_id: int = 0) -> list[dict]:
    """Consulta los reportes con sus datos relacionados."""
    with psycopg.connect(**DB_CONFIG) as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT r.id, c.nombre AS ciudadano, cat.nombre AS categoria,
                       sub.nombre AS subcategoria, r.ubicacion, r.latitud, r.longitud,
                       r.urgencia, r.descripcion, r.estado,
                       to_char(r.creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en,
                       f.nombre AS funcionario
                FROM reportes r
                JOIN ciudadanos c ON c.id = r.ciudadano_id
                JOIN subcategorias sub ON sub.id = r.subcategoria_id
                JOIN categorias cat ON cat.id = sub.categoria_id
                LEFT JOIN funcionarios f ON f.id = r.funcionario_id
                WHERE r.id > %s
                ORDER BY r.id
                """,
                (desde_id,),
            )
            return cur.fetchall()


@app.websocket("/ws/reportes")
async def ws_reportes(websocket: WebSocket):
    """Envía el estado inicial y luego consulta reportes nuevos cada 3 segundos."""
    await websocket.accept()
    try:
        reportes = await asyncio.to_thread(consultar_reportes, 0)
        await websocket.send_json({"tipo": "inicial", "reportes": reportes})
        ultimo_id = max((r["id"] for r in reportes), default=0)

        while True:
            await asyncio.sleep(3)
            nuevos = await asyncio.to_thread(consultar_reportes, ultimo_id)
            if nuevos:
                ultimo_id = max(r["id"] for r in nuevos)
                await websocket.send_json({"tipo": "nuevos", "reportes": nuevos})
    except WebSocketDisconnect:
        return
    except Exception:
        return


# El login se sirve en / y el geoportal en /geoportal/
app.mount("/", StaticFiles(directory=ADMISHA_DIR, html=True), name="admisha")
