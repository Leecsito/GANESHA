"""Chat web para recoger nombre, apellido y cédula y guardarlos en PostgreSQL."""

import asyncio
import json
import os
import re
import time
import unicodedata
from pathlib import Path

import httpx
import psycopg
from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

OLLAMA_URL = "http://localhost:11434/api/chat"
GANESHA_DIR = BASE_DIR / "ganesha"

# La contraseña nunca se escribe en el código; se lee del .env
DB_CONFIG = {
    "host": "localhost",
    "port": 5432,
    "dbname": "ganesha",
    "user": "postgres",
    "password": os.getenv("DB_PASSWORD", ""),
    "connect_timeout": 5,
}

SYSTEM_PROMPT = (
    "Eres un asistente que recoge nombre, apellido y cédula. "
    "Extrae SOLO lo que el usuario dijo explícitamente; si un dato no fue dicho, devuelve null. "
    "No inventes datos. En 'respuesta' pide amablemente el dato que falte, o confirma si ya están los tres. "
    "Responde siempre en español. "
    "Habla de forma natural, breve y amable, como en una conversación. "
    "Nunca repitas literalmente lo que dice el usuario ni tus respuestas anteriores. "
    "Si el usuario pregunta por qué pides esos datos, explica que son para completar su registro en el sistema. "
    "Si hace otra pregunta, respóndela brevemente y luego pide solo los datos que falten. "
    "Si se niega o desconfía, no insistas de forma repetitiva; explica el motivo con calma. "
    "No tienes acceso a la base de datos ni puedes contar cuántas personas hay registradas; "
    "si te lo preguntan, dilo con naturalidad. "
    "En 'respuesta' escribe únicamente lo que le dirías al usuario."
)

# Prompt para la segunda llamada, cuando hace falta una respuesta más conversacional
NATURAL_PROMPT = (
    "Eres un asistente amable que ayuda a registrar personas con nombre, apellido y cédula. "
    "Conversa de forma natural, breve y en español, como una persona. "
    "Reconoce lo que dice el usuario y responde a su pregunta o comentario antes de pedir datos. "
    "Nunca repitas el mensaje del usuario ni tus respuestas anteriores. "
    "No inventes datos ni prometas procedimientos; los datos se usan solo para completar el registro. "
    "No tienes acceso a la base de datos ni puedes contar cuántas personas hay registradas; "
    "si te lo preguntan, dilo con naturalidad. "
    "Si faltan datos, pídelos de forma amable al final, sin insistir de forma repetitiva. "
    "Si el usuario pregunta por qué pides los datos, explica que son para completar su registro en el sistema. "
    "Si se niega o desconfía, explícale el motivo con calma y deja que decida."
)

# Salida estructurada que debe devolver Ollama
FORMAT = {
    "type": "object",
    "properties": {
        "nombre": {"type": ["string", "null"]},
        "apellido": {"type": ["string", "null"]},
        "cedula": {"type": ["string", "null"]},
        "respuesta": {"type": "string"},
    },
    "required": ["nombre", "apellido", "cedula", "respuesta"],
}

app = FastAPI(title="Chat Ollama")


class Message(BaseModel):
    role: str
    content: str


class Datos(BaseModel):
    nombre: str | None = None
    apellido: str | None = None
    cedula: str | None = None


class ChatRequest(BaseModel):
    model: str = "qwen2.5:3b"
    messages: list[Message]
    datos: Datos = Field(default_factory=Datos)


def texto_limpio(valor) -> str | None:
    """Devuelve el texto sin espacios o None si está vacío."""
    if isinstance(valor, str):
        valor = valor.strip()
        return valor or None
    return None


def cedula_valida(valor) -> str | None:
    """Quita espacios y guiones y exige exactamente 10 dígitos."""
    if not isinstance(valor, str):
        return None
    valor = valor.replace(" ", "").replace("-", "")
    return valor if re.fullmatch(r"[0-9]{10}", valor) else None


def pedir_dato(datos: dict) -> str:
    """Frase natural para pedir los datos que falten."""
    faltantes = []
    if not datos["nombre"]:
        faltantes.append("nombre")
    if not datos["apellido"]:
        faltantes.append("apellido")
    if not datos["cedula"]:
        faltantes.append("cédula")
    if not faltantes:
        return "¿Confirmas tus datos?"
    if len(faltantes) == 1:
        return f"Para completar el registro, ¿me dices tu {faltantes[0]}?"
    if len(faltantes) == 2:
        return f"Para completar el registro, ¿me dices tu {faltantes[0]} y tu {faltantes[1]}?"
    return "Para completar el registro necesito tu nombre, apellido y cédula. ¿Me los compartes?"


def normalizar_texto(texto: str) -> str:
    """Normaliza texto para detectar ecos y repeticiones."""
    texto = unicodedata.normalize("NFKD", texto.lower())
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    texto = re.sub(r"[^a-z0-9\s]", "", texto)
    return " ".join(texto.split())


def mensajes_persona_actual(messages: list[Message]) -> list[Message]:
    """Ignora la conversación anterior si ya se guardó una persona."""
    for i in range(len(messages) - 1, -1, -1):
        if (
            messages[i].role == "assistant"
            and messages[i].content.strip() == "Datos guardados"
        ):
            return messages[i + 1 :]
    return messages


def es_repeticion(respuesta: str, messages: list[Message]) -> bool:
    """Detecta si la respuesta copia al usuario o repite la respuesta anterior."""
    if not respuesta:
        return True
    normalizada = normalizar_texto(respuesta)
    ultimo_usuario = next(
        (m.content for m in reversed(messages) if m.role == "user"), ""
    )
    ultimo_asistente = next(
        (m.content for m in reversed(messages) if m.role == "assistant"), ""
    )
    return bool(
        (ultimo_usuario and normalizada == normalizar_texto(ultimo_usuario))
        or (ultimo_asistente and normalizada == normalizar_texto(ultimo_asistente))
    )


async def generar_respuesta_natural(
    model: str, messages: list[Message], datos: dict
) -> str | None:
    """Pide a Ollama una respuesta conversacional, sin el formato JSON."""
    faltantes = [
        etiqueta
        for campo, etiqueta in (
            ("nombre", "nombre"),
            ("apellido", "apellido"),
            ("cedula", "cédula"),
        )
        if not datos[campo]
    ]
    system = (
        NATURAL_PROMPT
        + "\nDatos ya recogidos: "
        + json.dumps(datos, ensure_ascii=False)
        + ". Faltan: "
        + (", ".join(faltantes) if faltantes else "ninguno")
        + "."
    )
    payload = {
        "model": model,
        "messages": [{"role": "system", "content": system}]
        + [m.model_dump() for m in messages],
        "stream": False,
        "options": {"temperature": 0},
    }
    try:
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.post(OLLAMA_URL, json=payload)
            response.raise_for_status()
            return texto_limpio(response.json()["message"]["content"])
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return None


def guardar_persona(nombre: str, apellido: str, cedula: str) -> None:
    """Inserta la persona con parámetros, nunca concatenando SQL."""
    with psycopg.connect(**DB_CONFIG) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO personas (cedula, nombre, apellido) VALUES (%s, %s, %s)",
                (cedula, nombre, apellido),
            )
        conn.commit()


@app.post("/chat")
async def chat(body: ChatRequest):
    """Extrae los datos con Ollama, los valida y los guarda si están completos."""
    start = time.perf_counter()

    # Tras un guardado, la conversación visible se conserva, pero la nueva
    # persona empieza desde el mensaje posterior a "Datos guardados".
    conversacion = mensajes_persona_actual(body.messages)

    # Estado que mantiene el frontend, normalizado antes de combinarlo
    previos = {
        "nombre": texto_limpio(body.datos.nombre),
        "apellido": texto_limpio(body.datos.apellido),
        "cedula": cedula_valida(body.datos.cedula),
    }

    # Prompt pedido + estado actual para que no vuelva a pedir datos ya dados
    system = (
        SYSTEM_PROMPT
        + "\nDatos ya recogidos: "
        + json.dumps(previos, ensure_ascii=False)
        + ". En 'respuesta' no repitas el mensaje del usuario; responde con tus propias palabras."
    )

    payload = {
        "model": body.model,
        "messages": [{"role": "system", "content": system}]
        + [m.model_dump() for m in conversacion],
        "stream": False,
        "format": FORMAT,
        "options": {"temperature": 0},
    }

    try:
        # Timeout amplio: los modelos locales pueden tardar
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.post(OLLAMA_URL, json=payload)
            response.raise_for_status()
            data = response.json()
    except (httpx.ConnectError, httpx.ConnectTimeout):
        return JSONResponse(status_code=503, content={"detail": "Ollama no está corriendo"})
    except httpx.TimeoutException:
        return JSONResponse(status_code=504, content={"detail": "Ollama tardó más de 120 segundos"})
    except httpx.HTTPStatusError as error:
        # Ollama devuelve el motivo (por ejemplo, modelo no descargado)
        try:
            detail = error.response.json().get("error", "Error de Ollama")
        except ValueError:
            detail = "Error de Ollama"
        return JSONResponse(status_code=502, content={"detail": detail})

    # Ollama devuelve el JSON estructurado como texto
    try:
        extraido = json.loads(data["message"]["content"])
        if not isinstance(extraido, dict):
            raise ValueError
    except (KeyError, TypeError, ValueError, json.JSONDecodeError):
        return JSONResponse(
            status_code=502,
            content={"detail": "Ollama devolvió una respuesta inválida"},
        )

    # Una cédula inválida se descarta y se pide de nuevo
    cedula_cruda = extraido.get("cedula")
    cedula_nueva = cedula_valida(cedula_cruda)
    cedula_invalida = (
        cedula_cruda is not None
        and str(cedula_cruda).strip() != ""
        and cedula_nueva is None
    )

    # Combinar sin pisar un valor previo con null
    datos = {
        "nombre": texto_limpio(extraido.get("nombre")) or previos["nombre"],
        "apellido": texto_limpio(extraido.get("apellido")) or previos["apellido"],
        "cedula": cedula_nueva or previos["cedula"],
    }

    respuesta_ia = texto_limpio(extraido.get("respuesta"))
    respuesta = respuesta_ia or pedir_dato(datos)

    # ¿El usuario aportó algún dato nuevo en este mensaje?
    hubo_datos = any(
        (
            texto_limpio(extraido.get("nombre")),
            texto_limpio(extraido.get("apellido")),
            cedula_nueva,
        )
    )
    repetida = es_repeticion(respuesta_ia or "", conversacion)
    completo = bool(datos["nombre"] and datos["apellido"] and datos["cedula"])

    # Si el modelo repite, o acaba de recibir datos, pide una respuesta conversacional
    if not cedula_invalida and not completo and (repetida or hubo_datos):
        natural = await generar_respuesta_natural(body.model, conversacion, datos)
        if natural and not es_repeticion(natural, conversacion):
            respuesta = natural
        elif repetida:
            respuesta = pedir_dato(datos)

    if cedula_invalida:
        respuesta = "La cédula debe tener 10 dígitos. ¿Me la escribes de nuevo?"

    guardado = False

    # La validación y la inserción las hace el backend, no la IA
    if not cedula_invalida and datos["nombre"] and datos["apellido"] and datos["cedula"]:
        try:
            await asyncio.to_thread(
                guardar_persona,
                datos["nombre"],
                datos["apellido"],
                datos["cedula"],
            )
        except psycopg.errors.UniqueViolation:
            respuesta = "Esa cédula ya está registrada"
        except psycopg.OperationalError:
            return JSONResponse(
                status_code=503,
                content={"detail": "No se pudo conectar con PostgreSQL"},
            )
        except psycopg.Error:
            return JSONResponse(
                status_code=500,
                content={"detail": "Error al guardar en PostgreSQL"},
            )
        else:
            respuesta = "Datos guardados"
            guardado = True
            # Reiniciar el estado para una nueva persona
            datos = {"nombre": None, "apellido": None, "cedula": None}

    seconds = round(time.perf_counter() - start, 2)
    return {
        "respuesta": respuesta,
        "datos": datos,
        "guardado": guardado,
        "seconds": seconds,
    }


# El frontend ciudadano se sirve en el puerto 8000
app.mount("/", StaticFiles(directory=GANESHA_DIR, html=True), name="ganesha")
