"""Chat web para registrar reportes ciudadanos en PostgreSQL."""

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

OLLAMA_URL = "http://127.0.0.1:11434/api/chat"
GANESHA_DIR = BASE_DIR / "ganesha"

NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
NOMINATIM_HEADERS = {
    "User-Agent": "GANESHA/1.0 (+https://github.com/Leecsito/GANESHA)"
}
# Límites aproximados de Riobamba para validar el punto elegido por el usuario
RIOBAMBA_LAT_MIN = -1.75
RIOBAMBA_LAT_MAX = -1.60
RIOBAMBA_LON_MIN = -78.75
RIOBAMBA_LON_MAX = -78.58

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
    "Eres GANESHA, un asistente municipal para registrar reportes ciudadanos de "
    "problemas urbanos y ambientales. "
    "Conversa con el ciudadano y extrae los datos necesarios para crear un reporte. "
    "Extrae SOLO lo que el usuario dijo explícitamente; si un dato no fue dicho, devuelve null. "
    "No inventes nombres, direcciones, coordenadas, riesgos ni descripciones. "
    "Debes clasificar el problema en UNA categoría y UNA subcategoría EXACTAS del catálogo. "
    "Usa el nombre tal como aparece en el catálogo, sin agregar texto adicional. "
    "Si la descripción no alcanza para elegir una subcategoría, deja 'subcategoria' en null "
    "y pide al usuario que aclare qué está pasando. "
    "Los datos obligatorios son: nombre, subcategoría, ubicación, descripción, "
    "la respuesta de riesgo y el punto marcado en el mapa. "
    "La ubicación exacta la elige el usuario en el mapa o con GPS; tú no debes determinarla. "
    "El teléfono y el correo son opcionales; puedes pedirlos una vez, pero no bloquees el registro por ellos. "
    "No preguntes al usuario qué nivel de urgencia tiene ni le pidas elegir entre baja, media o alta. "
    "La urgencia la calcula el sistema combinando la subcategoría con un riesgo concreto. "
    "Para determinar el riesgo, haz una pregunta concreta: ¿hay alguna persona, vehículo o vivienda "
    "en peligro inmediato, o el problema bloquea el paso? "
    "Devuelve 'riesgo' = 'si' solo si el usuario reporta un peligro inmediato para personas, "
    "vehículos o viviendas; 'no' si dice que no hay peligro inmediato; null si aún no lo sabes. "
    "No interpretes frases como 'no es urgente' o 'no es vital' como ausencia de riesgo; "
    "si el usuario solo dice eso, sin mencionar personas, vehículos, viviendas o bloqueo, "
    "deja 'riesgo' en null y pregunta por esos hechos concretos. "
    "Extrae latitud y longitud solo si el usuario las escribe explícitamente; "
    "si no, devuélvelas en null y pídele que marque el punto en el mapa o use el GPS. "
    "En 'respuesta' escribe únicamente lo que le dirías al usuario, en español, de forma natural, breve y amable. "
    "Si faltan datos obligatorios, pide específicamente los que faltan, incluida la dirección "
    "y recuérdale marcar el punto exacto en el mapa. "
    "Nunca repitas literalmente el mensaje del usuario ni tus respuestas anteriores. "
    "Si el usuario pregunta por el proceso, explica que los datos se usan para registrar y atender su reporte. "
    "No afirmes que el reporte ya fue guardado ni anuncies un nivel de urgencia; "
    "el sistema lo confirmará y calculará al final. "
    "No pidas cédula ni datos que no estén en el catálogo."
)

NATURAL_PROMPT = (
    "Eres GANESHA, un asistente municipal amable. "
    "Conversa en español, de forma natural, breve y cercana. "
    "Reconoce lo que dice el usuario y responde a su pregunta o comentario antes de pedir datos. "
    "Nunca repitas el mensaje del usuario ni tus respuestas anteriores. "
    "No inventes datos ni prometas procedimientos que no existen. "
    "Los datos obligatorios del reporte son: nombre, subcategoría, ubicación, descripción, "
    "la respuesta de riesgo y el punto marcado en el mapa. "
    "El teléfono y el correo son opcionales. "
    "No preguntes al usuario qué nivel de urgencia tiene; la urgencia la calcula el sistema. "
    "Si falta la respuesta de riesgo, pregunta si hay personas, vehículos o viviendas en peligro "
    "inmediato o si el problema bloquea el paso. "
    "Si falta el punto en el mapa, pídele que marque la ubicación exacta en el mapa o use el GPS. "
    "Si faltan otros datos obligatorios, pídelos de forma amable al final, sin insistir de forma repetitiva. "
    "No pidas cédula. "
    "Si el usuario pregunta por qué se piden los datos, explica que son para registrar y atender su reporte."
)

# Salida estructurada que debe devolver Ollama
FORMAT = {
    "type": "object",
    "properties": {
        "nombre": {"type": ["string", "null"]},
        "telefono": {"type": ["string", "null"]},
        "correo": {"type": ["string", "null"]},
        "categoria": {"type": ["string", "null"]},
        "subcategoria": {"type": ["string", "null"]},
        "ubicacion": {"type": ["string", "null"]},
        "riesgo": {"type": ["string", "null"]},
        "descripcion": {"type": ["string", "null"]},
        "latitud": {"type": ["number", "null"]},
        "longitud": {"type": ["number", "null"]},
        "respuesta": {"type": "string"},
    },
    "required": [
        "nombre",
        "telefono",
        "correo",
        "categoria",
        "subcategoria",
        "ubicacion",
        "riesgo",
        "descripcion",
        "latitud",
        "longitud",
        "respuesta",
    ],
}

CAMPOS = (
    "nombre",
    "telefono",
    "correo",
    "categoria",
    "subcategoria",
    "ubicacion",
    "riesgo",
    "urgencia",
    "descripcion",
    "latitud",
    "longitud",
)

app = FastAPI(title="GANESHA Ciudadano")


class Message(BaseModel):
    role: str
    content: str


class Datos(BaseModel):
    nombre: str | None = None
    telefono: str | None = None
    correo: str | None = None
    categoria: str | None = None
    subcategoria: str | None = None
    ubicacion: str | None = None
    riesgo: str | None = None
    urgencia: str | None = None
    descripcion: str | None = None
    latitud: float | None = None
    longitud: float | None = None


class ChatRequest(BaseModel):
    model: str = "qwen2.5:3b"
    messages: list[Message]
    datos: Datos = Field(default_factory=Datos)


def texto_limpio(valor) -> str | None:
    """Devuelve el texto sin espacios o None si está vacío."""
    if isinstance(valor, (int, float)) and not isinstance(valor, bool):
        valor = str(valor)
    if isinstance(valor, str):
        valor = valor.strip()
        return valor or None
    return None


def texto_limitado(valor, maximo: int) -> str | None:
    """Limpia un texto y lo recorta al máximo permitido por la columna."""
    valor = texto_limpio(valor)
    return valor[:maximo] if valor else None


def telefono_valido(valor) -> str | None:
    """Acepta un teléfono con al menos 7 dígitos y lo limita a 20 caracteres."""
    valor = texto_limpio(valor)
    if not valor:
        return None
    digitos = re.sub(r"\D", "", valor)
    return valor[:20] if 7 <= len(digitos) <= 15 else None


def correo_valido(valor) -> str | None:
    """Valida un correo electrónico de forma básica."""
    valor = texto_limpio(valor)
    if not valor:
        return None
    return valor.lower() if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", valor) else None


def normalizar_texto(texto: str) -> str:
    """Normaliza texto para comparar categorías, urgencias y repeticiones."""
    texto = unicodedata.normalize("NFKD", texto.lower())
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    texto = re.sub(r"[^a-z0-9\s]", "", texto)
    return " ".join(texto.split())


def riesgo_valido(valor) -> str | None:
    """Normaliza la respuesta de riesgo inmediato a 'si' o 'no'."""
    valor = normalizar_texto(texto_limpio(valor) or "")
    if valor in ("si", "hay", "existe", "verdadero", "true", "1"):
        return "si"
    if valor in ("no", "ninguno", "no hay", "falso", "false", "0"):
        return "no"
    return None


def calcular_urgencia(base: str | None, riesgo: str | None) -> str | None:
    """Calcula la urgencia final con la base de la subcategoría y el riesgo."""
    if base not in ("baja", "media", "alta"):
        return None
    if riesgo == "si":
        return "alta"
    if riesgo == "no":
        return base
    return None


def coordenada(valor, limite: int) -> float | None:
    """Convierte una coordenada a número y valida su rango."""
    if valor is None or isinstance(valor, bool):
        return None
    try:
        numero = float(valor)
    except (TypeError, ValueError):
        return None
    if numero != numero or not (-limite <= numero <= limite):
        return None
    return numero


def en_riobamba(lat: float | None, lon: float | None) -> bool:
    """Comprueba que una coordenada esté dentro del área de Riobamba."""
    if lat is None or lon is None:
        return False
    return (
        RIOBAMBA_LAT_MIN <= lat <= RIOBAMBA_LAT_MAX
        and RIOBAMBA_LON_MIN <= lon <= RIOBAMBA_LON_MAX
    )


def datos_vacios() -> dict:
    """Estado inicial de un reporte."""
    return {campo: None for campo in CAMPOS}


def cargar_catalogo() -> dict:
    """Carga categorías y subcategorías con sus descripciones."""
    with psycopg.connect(**DB_CONFIG) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT c.nombre, c.descripcion, s.id, s.nombre, s.descripcion,
                       s.urgencia_base
                FROM categorias c
                JOIN subcategorias s ON s.categoria_id = c.id
                ORDER BY c.id, s.id
                """
            )
            filas = cur.fetchall()

    categorias: dict = {}
    subcategorias: dict = {}

    for categoria, cat_desc, sub_id, sub_nombre, sub_desc, urgencia_base in filas:
        cat_norm = normalizar_texto(categoria)
        sub_norm = normalizar_texto(sub_nombre)

        cat_obj = categorias.setdefault(
            cat_norm,
            {"nombre": categoria, "descripcion": cat_desc, "subcategorias": {}},
        )
        cat_obj["subcategorias"][sub_norm] = {
            "id": sub_id,
            "nombre": sub_nombre,
            "descripcion": sub_desc,
            "urgencia_base": urgencia_base,
        }
        subcategorias.setdefault(sub_norm, []).append(
            {
                "id": sub_id,
                "nombre": sub_nombre,
                "categoria": categoria,
                "categoria_norm": cat_norm,
                "descripcion": sub_desc,
                "urgencia_base": urgencia_base,
            }
        )

    lineas = []
    for cat in categorias.values():
        lineas.append(f"- {cat['nombre']}: {cat['descripcion']}")
        for sub in cat["subcategorias"].values():
            lineas.append(f"  * {sub['nombre']}: {sub['descripcion']}")

    return {
        "categorias": categorias,
        "subcategorias": subcategorias,
        "texto": "\n".join(lineas),
    }


def resolver_subcategoria(
    catalogo: dict, categoria: str | None, subcategoria: str | None
) -> tuple[str | None, str | None, int | None]:
    """Resuelve una subcategoría del catálogo y devuelve su categoría e id."""
    sub_norm = normalizar_texto(subcategoria or "")
    if not sub_norm:
        return None, None, None

    opciones = list(catalogo["subcategorias"].get(sub_norm, []))
    cat_norm = normalizar_texto(categoria or "")
    if cat_norm:
        opciones = [o for o in opciones if o["categoria_norm"] == cat_norm]

    if len(opciones) == 1:
        opcion = opciones[0]
        return opcion["categoria"], opcion["nombre"], opcion["id"]

    # Fallback: coincidencia única por contenido (tolera texto extra del modelo)
    if not opciones:
        contiene = {}
        for lista in catalogo["subcategorias"].values():
            for opcion in lista:
                if cat_norm and opcion["categoria_norm"] != cat_norm:
                    continue
                nombre_norm = normalizar_texto(opcion["nombre"])
                if nombre_norm in sub_norm or sub_norm in nombre_norm:
                    contiene[opcion["id"]] = opcion
        if len(contiene) == 1:
            opcion = next(iter(contiene.values()))
            return opcion["categoria"], opcion["nombre"], opcion["id"]

    return None, None, None


def resolver_categoria(catalogo: dict, categoria: str | None) -> str | None:
    """Devuelve el nombre canónico de una categoría o None."""
    cat_norm = normalizar_texto(categoria or "")
    cat = catalogo["categorias"].get(cat_norm)
    return cat["nombre"] if cat else None


def base_urgencia(
    catalogo: dict, categoria: str | None, subcategoria: str | None
) -> str | None:
    """Devuelve la urgencia base de una subcategoría del catálogo."""
    _, _, sub_id = resolver_subcategoria(catalogo, categoria, subcategoria)
    if sub_id is None:
        return None
    for lista in catalogo["subcategorias"].values():
        for opcion in lista:
            if opcion["id"] == sub_id:
                return opcion.get("urgencia_base")
    return None


def combinar_categoria(
    catalogo: dict, previos: dict, extraido: dict
) -> tuple[str | None, str | None]:
    """Combina la categoría/subcategoría nueva con la que ya estaba recogida."""
    cat_raw = texto_limpio(extraido.get("categoria"))
    sub_raw = texto_limpio(extraido.get("subcategoria"))

    if sub_raw:
        cat, sub, _ = resolver_subcategoria(
            catalogo, cat_raw or previos["categoria"], sub_raw
        )
        if not sub:
            # El modelo pudo equivocarse de categoría o no enviarla; intentar
            # resolver la subcategoría por sí sola.
            cat, sub, _ = resolver_subcategoria(catalogo, None, sub_raw)
        if sub:
            return cat, sub

        # Subcategoría inválida: si la categoría nueva es válida, conservar la
        # subcategoría previa solo cuando pertenezca a esa categoría.
        if cat_raw:
            cat_val = resolver_categoria(catalogo, cat_raw)
            if cat_val:
                _, sub_previa, _ = resolver_subcategoria(
                    catalogo, cat_val, previos["subcategoria"]
                )
                return cat_val, sub_previa
        return previos["categoria"], previos["subcategoria"]

    if cat_raw:
        cat_val = resolver_categoria(catalogo, cat_raw)
        if cat_val:
            _, sub_previa, _ = resolver_subcategoria(
                catalogo, cat_val, previos["subcategoria"]
            )
            return cat_val, sub_previa
        return previos["categoria"], previos["subcategoria"]

    return previos["categoria"], previos["subcategoria"]


def normalizar_previos(datos: Datos, catalogo: dict) -> dict:
    """Normaliza el estado que envía el frontend antes de combinarlo."""
    previos = {
        "nombre": texto_limitado(datos.nombre, 100),
        "telefono": telefono_valido(datos.telefono),
        "correo": correo_valido(datos.correo),
        "categoria": texto_limpio(datos.categoria),
        "subcategoria": texto_limpio(datos.subcategoria),
        "ubicacion": texto_limpio(datos.ubicacion),
        "riesgo": riesgo_valido(datos.riesgo),
        "urgencia": None,
        "descripcion": texto_limpio(datos.descripcion),
        "latitud": coordenada(datos.latitud, 90),
        "longitud": coordenada(datos.longitud, 180),
    }

    cat, sub, _ = resolver_subcategoria(
        catalogo, previos["categoria"], previos["subcategoria"]
    )
    if not sub and previos["subcategoria"]:
        cat, sub, _ = resolver_subcategoria(catalogo, None, previos["subcategoria"])
    if sub:
        previos["categoria"], previos["subcategoria"] = cat, sub
    else:
        previos["subcategoria"] = None
        previos["categoria"] = resolver_categoria(catalogo, previos["categoria"])

    if not en_riobamba(previos["latitud"], previos["longitud"]):
        previos["latitud"] = None
        previos["longitud"] = None

    base = base_urgencia(catalogo, previos["categoria"], previos["subcategoria"])
    previos["urgencia"] = calcular_urgencia(base, previos["riesgo"])

    return previos


def campos_faltantes(datos: dict) -> list[str]:
    """Etiquetas de los datos obligatorios que aún faltan."""
    faltantes = []
    if not datos["nombre"]:
        faltantes.append("nombre")
    if not datos["subcategoria"]:
        faltantes.append(
            "categoría y subcategoría" if not datos["categoria"] else "subcategoría"
        )
    if not datos["ubicacion"]:
        faltantes.append("ubicación")
    if not en_riobamba(datos.get("latitud"), datos.get("longitud")):
        faltantes.append(
            "ubicación exacta en el mapa (toca el mapa o usa el GPS)"
        )
    if datos.get("riesgo") not in ("si", "no"):
        faltantes.append(
            "si hay riesgo inmediato para personas, vehículos o viviendas"
        )
    if not datos["descripcion"]:
        faltantes.append("descripción del problema")
    return faltantes


CLAVES_FALTANTES = {
    "nombre": ("nombre", "llamas", "llamo"),
    "categoría y subcategoría": ("categoria", "subcategoria", "tipo"),
    "subcategoría": ("subcategoria", "categoria", "tipo"),
    "ubicación": ("ubicacion", "direccion", "lugar", "donde"),
    "ubicación exacta en el mapa (toca el mapa o usa el GPS)": (
        "mapa",
        "ubicacion",
        "gps",
        "punto",
        "marcador",
    ),
    "si hay riesgo inmediato para personas, vehículos o viviendas": (
        "riesgo",
        "peligro",
        "personas",
        "vehiculos",
        "viviendas",
        "bloquea",
    ),
    "descripción del problema": (
        "descripcion",
        "problema",
        "detalle",
        "cuentame",
        "que paso",
    ),
}


def respuesta_pide_ubicacion(respuesta: str) -> bool:
    """Detecta si la respuesta pide dirección, mapa o GPS."""
    normalizada = normalizar_texto(respuesta or "")
    return any(
        clave in normalizada
        for clave in ("ubicacion", "direccion", "lugar", "mapa", "gps", "donde", "punto")
    )


def faltantes_sin_mencionar(respuesta: str, faltantes: list[str]) -> list[str]:
    """Evita repetir en el texto los campos que la IA ya preguntó."""
    normalizada = normalizar_texto(respuesta)
    return [
        faltante
        for faltante in faltantes
        if not any(
            clave in normalizada
            for clave in CLAVES_FALTANTES.get(faltante, ())
        )
    ]


def pedir_dato(datos: dict, faltantes: list[str] | None = None) -> str:
    """Frase natural y determinista para pedir los datos que falten."""
    faltantes = (
        list(faltantes) if faltantes is not None else campos_faltantes(datos)
    )
    if not faltantes:
        return "¿Confirmas que registre el reporte?"
    if len(faltantes) == 1:
        return f"Para completar el reporte, ¿me dices {faltantes[0]}?"
    if len(faltantes) == 2:
        return f"Para completar el reporte, ¿me dices {faltantes[0]} y {faltantes[1]}?"
    return (
        "Para completar el reporte necesito "
        + ", ".join(faltantes[:-1])
        + f" y {faltantes[-1]}. ¿Me los compartes?"
    )


def mensajes_persona_actual(messages: list[Message]) -> list[Message]:
    """Ignora la conversación anterior si ya se registró un reporte."""
    for i in range(len(messages) - 1, -1, -1):
        if (
            messages[i].role == "assistant"
            and messages[i].content.strip().startswith("Reporte registrado")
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
    faltantes = campos_faltantes(datos)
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


def guardar_reporte(datos: dict, subcategoria_id: int) -> int:
    """Crea el ciudadano (si hace falta) y el reporte en una transacción."""
    with psycopg.connect(**DB_CONFIG) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                ciudadano_id = None

                if datos["correo"]:
                    cur.execute(
                        "SELECT id FROM ciudadanos WHERE lower(correo) = lower(%s) "
                        "ORDER BY id LIMIT 1",
                        (datos["correo"],),
                    )
                    fila = cur.fetchone()
                    if fila:
                        ciudadano_id = fila[0]

                if not ciudadano_id and datos["telefono"]:
                    cur.execute(
                        "SELECT id FROM ciudadanos WHERE telefono = %s "
                        "ORDER BY id LIMIT 1",
                        (datos["telefono"],),
                    )
                    fila = cur.fetchone()
                    if fila:
                        ciudadano_id = fila[0]

                if not ciudadano_id:
                    cur.execute(
                        "INSERT INTO ciudadanos (nombre, telefono, correo) "
                        "VALUES (%s, %s, %s) RETURNING id",
                        (datos["nombre"], datos["telefono"], datos["correo"]),
                    )
                    ciudadano_id = cur.fetchone()[0]

                cur.execute(
                    """
                    INSERT INTO reportes
                        (ciudadano_id, subcategoria_id, ubicacion, latitud,
                         longitud, urgencia, descripcion)
                    VALUES (%s, %s, %s, %s, %s, %s, %s)
                    RETURNING id
                    """,
                    (
                        ciudadano_id,
                        subcategoria_id,
                        datos["ubicacion"],
                        datos["latitud"],
                        datos["longitud"],
                        datos["urgencia"],
                        datos["descripcion"],
                    ),
                )
                return cur.fetchone()[0]


async def reverse_geocodificar(lat: float, lon: float) -> str | None:
    """Obtiene una dirección aproximada a partir de coordenadas."""
    params = {
        "lat": lat,
        "lon": lon,
        "format": "jsonv2",
        "addressdetails": 1,
    }
    try:
        async with httpx.AsyncClient(
            timeout=12, headers=NOMINATIM_HEADERS
        ) as client:
            response = await client.get(NOMINATIM_REVERSE_URL, params=params)
            response.raise_for_status()
            data = response.json()
    except (httpx.HTTPError, TypeError, ValueError):
        return None
    if not isinstance(data, dict):
        return None
    return texto_limpio(data.get("display_name"))


@app.post("/chat")
async def chat(body: ChatRequest):
    """Extrae los datos con Ollama, los valida y crea el reporte si está completo."""
    start = time.perf_counter()

    try:
        catalogo = await asyncio.to_thread(cargar_catalogo)
    except psycopg.OperationalError:
        return JSONResponse(
            status_code=503,
            content={"detail": "No se pudo conectar con PostgreSQL"},
        )
    except psycopg.Error:
        return JSONResponse(
            status_code=500,
            content={"detail": "Error al leer el catálogo de reportes"},
        )

    if not catalogo["categorias"]:
        return JSONResponse(
            status_code=503,
            content={"detail": "El catálogo de categorías está vacío"},
        )

    # Tras un registro, la conversación visible se conserva, pero el nuevo
    # reporte empieza desde el mensaje posterior a "Reporte registrado".
    conversacion = mensajes_persona_actual(body.messages)
    previos = normalizar_previos(body.datos, catalogo)

    system = (
        SYSTEM_PROMPT
        + "\n\nCATÁLOGO DE CATEGORÍAS Y SUBCATEGORÍAS:\n"
        + catalogo["texto"]
        + "\n\nDatos ya recogidos: "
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

    nombre_nuevo = texto_limitado(extraido.get("nombre"), 100)
    telefono_nuevo = telefono_valido(extraido.get("telefono"))
    correo_nuevo = correo_valido(extraido.get("correo"))
    ubicacion_nueva = texto_limpio(extraido.get("ubicacion"))
    riesgo_nuevo = riesgo_valido(extraido.get("riesgo"))
    descripcion_nueva = texto_limpio(extraido.get("descripcion"))
    cat_nueva, sub_nueva = combinar_categoria(catalogo, previos, extraido)

    lat_nueva = coordenada(extraido.get("latitud"), 90)
    lon_nueva = coordenada(extraido.get("longitud"), 180)
    # El punto marcado por el usuario (mapa/GPS) tiene prioridad sobre
    # cualquier coordenada que el modelo pudiera extraer del texto.
    if en_riobamba(previos["latitud"], previos["longitud"]):
        lat_final = previos["latitud"]
        lon_final = previos["longitud"]
    elif en_riobamba(lat_nueva, lon_nueva):
        lat_final = lat_nueva
        lon_final = lon_nueva
    else:
        lat_final = None
        lon_final = None

    # Combinar sin pisar un valor previo con null
    datos = {
        "nombre": nombre_nuevo or previos["nombre"],
        "telefono": telefono_nuevo or previos["telefono"],
        "correo": correo_nuevo or previos["correo"],
        "categoria": cat_nueva,
        "subcategoria": sub_nueva,
        "ubicacion": ubicacion_nueva or previos["ubicacion"],
        "riesgo": riesgo_nuevo or previos["riesgo"],
        "urgencia": None,
        "descripcion": descripcion_nueva or previos["descripcion"],
        "latitud": lat_final,
        "longitud": lon_final,
    }

    base = base_urgencia(catalogo, datos["categoria"], datos["subcategoria"])
    datos["urgencia"] = calcular_urgencia(base, datos["riesgo"])

    respuesta_ia = texto_limpio(extraido.get("respuesta"))
    respuesta = respuesta_ia or pedir_dato(datos)

    # ¿El usuario aportó algún dato nuevo en este mensaje?
    hubo_datos = any(
        (
            nombre_nuevo is not None,
            telefono_nuevo is not None,
            correo_nuevo is not None,
            sub_nueva is not None,
            ubicacion_nueva is not None,
            riesgo_nuevo is not None,
            descripcion_nueva is not None,
            lat_nueva is not None,
            lon_nueva is not None,
        )
    )
    repetida = es_repeticion(respuesta_ia or "", conversacion)

    # Si el usuario compartió coordenadas pero no una dirección, obtener una
    # referencia aproximada mediante geocodificación inversa.
    if (
        datos["latitud"] is not None
        and datos["longitud"] is not None
        and not datos["ubicacion"]
    ):
        direccion = await reverse_geocodificar(
            datos["latitud"], datos["longitud"]
        )
        datos["ubicacion"] = direccion or (
            f"Ubicación GPS ({datos['latitud']:.5f}, {datos['longitud']:.5f})"
        )

    _, _, subcategoria_id = resolver_subcategoria(
        catalogo, datos["categoria"], datos["subcategoria"]
    )
    completo = (
        not campos_faltantes(datos)
        and subcategoria_id is not None
        and datos["urgencia"] is not None
    )

    # Si el modelo repite, o acaba de recibir datos, pide una respuesta conversacional
    if not completo and (repetida or hubo_datos):
        natural = await generar_respuesta_natural(body.model, conversacion, datos)
        if natural and not es_repeticion(natural, conversacion):
            respuesta = natural
        elif repetida:
            respuesta = pedir_dato(datos)

    # Asegurar que la respuesta pida explícitamente los datos que falten,
    # aunque el modelo haya olvidado mencionarlos.
    if not completo:
        pendientes = faltantes_sin_mencionar(
            respuesta, campos_faltantes(datos)
        )
        if pendientes:
            solicitud = pedir_dato(datos, pendientes)
            respuesta = f"{respuesta}\n\n{solicitud}".strip()

    guardado = False
    reporte_id = None

    # La validación y la inserción las hace el backend, no la IA
    if completo and subcategoria_id is not None:
        try:
            reporte_id = await asyncio.to_thread(
                guardar_reporte, datos, subcategoria_id
            )
        except psycopg.OperationalError:
            return JSONResponse(
                status_code=503,
                content={"detail": "No se pudo conectar con PostgreSQL"},
            )
        except psycopg.Error:
            return JSONResponse(
                status_code=500,
                content={"detail": "Error al guardar el reporte en PostgreSQL"},
            )
        else:
            respuesta = (
                f"Reporte registrado con el número #{reporte_id}. "
                "El equipo municipal lo revisará y se comunicará contigo por teléfono "
                "o correo si necesita más información. Te avisaremos cuando cambie el estado. "
                "¡Gracias por tu reporte!"
            )
            guardado = True
            datos = datos_vacios()

    requiere_ubicacion = (
        not guardado
        and not en_riobamba(datos["latitud"], datos["longitud"])
        and (
            bool(datos["ubicacion"])
            or respuesta_pide_ubicacion(respuesta)
        )
    )

    seconds = round(time.perf_counter() - start, 2)
    return {
        "respuesta": respuesta,
        "datos": datos,
        "guardado": guardado,
        "reporte_id": reporte_id,
        "requiere_ubicacion": requiere_ubicacion,
        "seconds": seconds,
    }


# El frontend ciudadano se sirve en el puerto 8000
app.mount("/", StaticFiles(directory=GANESHA_DIR, html=True), name="ganesha")
