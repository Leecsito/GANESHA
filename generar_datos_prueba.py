"""Genera reportes ciudadanos sintéticos con Ollama y los inserta en PostgreSQL."""

import os
import random
import sys
from pathlib import Path

import httpx
import psycopg
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

OLLAMA_URL = "http://localhost:11434/api/generate"
MODELO = "qwen2.5:3b"  # alternativas: "llama3.2", "qwen2.5:1.5b"

if len(sys.argv) > 1:
    try:
        CANTIDAD = int(sys.argv[1])
    except ValueError:
        print("La cantidad debe ser un número entero. Se usarán 100.")
        CANTIDAD = 100
else:
    CANTIDAD = 100

DB_CONFIG = {
    "host": "localhost",
    "port": 5432,
    "dbname": "ganesha",
    "user": "postgres",
    "password": os.getenv("DB_PASSWORD", ""),
    "connect_timeout": 5,
}

CIUDADANO_PRUEBA = "Ciudadano de prueba (generador)"

UBICACIONES = [f"Sector de prueba {i}" for i in range(1, 31)]
URGENCIAS = ["baja", "media", "alta"]
ESTILOS = [
    "formal y educado",
    "informal y apurado",
    "molesto y quejoso",
    "breve y directo",
    "detallado",
]
EXTENSIONES = ["una frase", "dos o tres frases", "un párrafo corto"]

PROMPT = """Eres un ciudadano de Riobamba, Ecuador, que escribe un mensaje por chat al Municipio para reportar un problema.

Escribe UN solo mensaje con estas características:
- Problema: {subcategoria}
- Categoría: {categoria}
- Lugar: {ubicacion}
- Nivel de urgencia: {urgencia}
- Estilo: {estilo}
- Extensión: {extension}

Reglas:
- Escribe como lo haría una persona real por chat, con lenguaje cotidiano y expresiones locales.
- Expresa la urgencia de forma natural, sin decir literalmente "urgencia {urgencia}".
- No uses etiquetas, listas ni comillas.
- No incluyas nombres propios de personas ni teléfonos.
- Responde únicamente con el mensaje."""


def generar(prompt: str) -> str:
    """Pide el mensaje a Ollama y devuelve solo el texto generado."""
    respuesta = httpx.post(
        OLLAMA_URL,
        json={
            "model": MODELO,
            "prompt": prompt,
            "stream": False,
            "options": {"temperature": 0.9},
        },
        timeout=300,
    )
    respuesta.raise_for_status()
    return respuesta.json()["response"].strip().strip('"')


def main() -> None:
    try:
        conn = psycopg.connect(**DB_CONFIG)
    except psycopg.Error:
        print("No se pudo conectar a PostgreSQL. Revisa que esté corriendo y DB_PASSWORD en .env.")
        return

    insertados = 0
    try:
        # Cargar las subcategorías válidas del esquema nuevo
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s.id, s.nombre, c.nombre
                    FROM subcategorias s
                    JOIN categorias c ON c.id = s.categoria_id
                    ORDER BY c.nombre, s.nombre
                    """
                )
                subcategorias = cur.fetchall()

        if not subcategorias:
            print("No hay subcategorías cargadas en la base de datos.")
            return

        # Se reutiliza un ciudadano sintético para todos los reportes de prueba
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id FROM ciudadanos WHERE nombre = %s ORDER BY id LIMIT 1",
                    (CIUDADANO_PRUEBA,),
                )
                fila = cur.fetchone()
                if fila:
                    ciudadano_id = fila[0]
                else:
                    cur.execute(
                        "INSERT INTO ciudadanos (nombre) VALUES (%s) RETURNING id",
                        (CIUDADANO_PRUEBA,),
                    )
                    ciudadano_id = cur.fetchone()[0]

        print(f"Ciudadano de prueba: id={ciudadano_id}")

        for i in range(1, CANTIDAD + 1):
            subcategoria_id, subcategoria, categoria = random.choice(subcategorias)
            ubicacion = random.choice(UBICACIONES)
            urgencia = random.choice(URGENCIAS)
            estilo = random.choice(ESTILOS)
            extension = random.choice(EXTENSIONES)

            prompt = PROMPT.format(
                categoria=categoria,
                subcategoria=subcategoria,
                ubicacion=ubicacion,
                urgencia=urgencia,
                estilo=estilo,
                extension=extension,
            )

            try:
                mensaje = generar(prompt)
            except Exception as error:
                print(f"[{i}/{CANTIDAD}] error de Ollama: {error}")
                continue

            if not mensaje:
                print(f"[{i}/{CANTIDAD}] respuesta vacía, se omite")
                continue

            try:
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            INSERT INTO reportes
                                (ciudadano_id, subcategoria_id, ubicacion, urgencia, descripcion)
                            VALUES (%s, %s, %s, %s, %s)
                            """,
                            (ciudadano_id, subcategoria_id, ubicacion, urgencia, mensaje),
                        )
                insertados += 1
                print(f"[{i}/{CANTIDAD}] {categoria} | {subcategoria} | {urgencia} | {ubicacion}")
            except psycopg.Error as error:
                print(f"[{i}/{CANTIDAD}] error de PostgreSQL: {error}")
    finally:
        conn.close()

    print(f"\nListo: {insertados}/{CANTIDAD} reportes insertados.")


if __name__ == "__main__":
    main()
