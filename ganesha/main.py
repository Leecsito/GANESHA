"""Chat web para registrar reportes ciudadanos en PostgreSQL."""

import asyncio
import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import tempfile
import threading
import time
import unicodedata
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
import psycopg
from fastapi import FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, ValidationError

from comun import conectar

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"

OLLAMA_URL = "http://127.0.0.1:11434/api/chat"

# --- Notas de voz (Fase 1) ---
WHISPER_MODELO = "small"
WHISPER_DEVICE = "cpu"
WHISPER_COMPUTE_TYPE = "int8"
WHISPER_DOWNLOAD_ROOT = os.getenv("WHISPER_DOWNLOAD_ROOT") or None
GANESHA_PRELOAD_AUDIO = os.getenv("GANESHA_PRELOAD_AUDIO", "1").lower() not in {
    "0", "false", "no",
}
VOCABULARIO_RIOBAMBA = (
    "Riobamba",
    "Daniel León Borja",
    "Primera Constituyente",
    "Lizarzaburu",
    "Bypass Norte",
    "Juan de Velasco",
    "bache",
    "alcantarilla",
    "desagüe",
    "luminaria",
    "basura",
    "acera",
)
AUDIO_MAX_BYTES = 10 * 1024 * 1024
AUDIO_MIN_SEGUNDOS = 1.0
AUDIO_MAX_SEGUNDOS = 60.0
AUDIO_RATE_LIMITE = 10
AUDIO_RATE_VENTANA = 60 * 60
AUDIO_TEMP_PREFIX = "ganesha-audio-"

AUDIO_INTENTOS: dict[str, list[float]] = {}
AUDIO_LOCK = threading.Lock()
AUDIO_SEMAFORO = asyncio.Semaphore(1)

# --- Foto por reporte (Fase 2) ---
ADJUNTOS_DIR = BASE_DIR / "adjuntos"
VISION_MODELO = "qwen3-vl:2b-instruct"
VISION_TIMEOUT = 90
VISION_SEMAFORO = asyncio.Semaphore(1)
IMAGEN_MAX_BYTES = 10 * 1024 * 1024
IMAGEN_MAX_PIXELES = 20_000_000
IMAGEN_MAX_LADO = 1600
IMAGEN_CALIDAD = 85
IMAGEN_RATE_LIMITE = 10
IMAGEN_RATE_VENTANA = 60 * 60
ADJUNTOS_TTL_HORAS = 24
IMAGEN_FORMATOS = {"JPEG", "PNG", "WEBP"}
IMAGEN_MIME_SALIDA = "image/jpeg"
GANESHA_CLEANUP_ADJUNTOS = os.getenv(
    "GANESHA_CLEANUP_ADJUNTOS", "1"
).lower() not in {"0", "false", "no"}

IMAGEN_INTENTOS: dict[str, list[float]] = {}
IMAGEN_LOCK = threading.Lock()

VISION_SCHEMA = {
    "type": "object",
    "properties": {
        "descripcion": {"type": "string"},
        "relacionada": {"type": "boolean"},
        "probabilidad_relacion": {"type": "number"},
        "categoria_sugerida": {"type": "string"},
        "subcategoria_sugerida": {"type": "string"},
        "motivo": {"type": "string"},
        "contiene_rostros": {"type": "boolean"},
        "contiene_placas": {"type": "boolean"},
        "contiene_documento": {"type": "boolean"},
        "contenido_inapropiado": {"type": "boolean"},
    },
    "required": [
        "descripcion",
        "relacionada",
        "probabilidad_relacion",
        "categoria_sugerida",
        "subcategoria_sugerida",
        "motivo",
        "contiene_rostros",
        "contiene_placas",
        "contiene_documento",
        "contenido_inapropiado",
    ],
}

VISION_PROMPT = (
    "Eres un analizador de fotos para reportes municipales de Riobamba, Ecuador. "
    "Recibes una foto y el contexto de un reporte ciudadano en curso. "
    "Devuelve SOLO el objeto JSON del esquema, sin markdown ni texto adicional. "
    "La foto es 'relacionada' solo si muestra evidencia visual del mismo problema "
    "urbano descrito; si no se ve el problema, 'relacionada' debe ser false aunque "
    "el texto del reporte lo mencione. No uses el contexto para inventar objetos, "
    "animales, basura, vehículos o condiciones que no aparecen en la imagen. "
    "No identifiques personas, no transcribas placas ni documentos y no describas "
    "datos personales. Si detectas un documento de identidad, una placa legible, "
    "rostros identificables o contenido inapropiado, marca el booleano correspondiente. "
    "'descripcion' debe describir únicamente lo que se ve en la imagen, sin copiar "
    "literalmente los hechos del reporte, sin nombres, sin direcciones exactas y sin "
    "datos de terceros. "
    "'probabilidad_relacion' es un número entre 0 y 1. "
    "Usa los nombres de categorías y subcategorías del catálogo municipal si puedes; "
    "si no, usa una descripción breve."
)

_WHISPER_MODELO = None
_WHISPER_ERROR = None
_WHISPER_LOCK = threading.Lock()


class AudioNoDisponible(Exception):
    """El modelo o PyAV no están disponibles."""


class AudioFormatoInvalido(Exception):
    """El contenido no es un audio permitido."""


class AudioDuracionInvalida(Exception):
    """El audio no cumple el rango de duración."""


class AudioSinVoz(Exception):
    """El audio no contiene voz reconocible."""


class ImagenNoDisponible(Exception):
    """Pillow no está disponible."""


class ImagenFormatoInvalido(Exception):
    """El contenido no es una imagen permitida."""


class ImagenDimensionesInvalidas(Exception):
    """La imagen supera el límite de píxeles."""


class VisionNoDisponible(Exception):
    """El modelo de visión no respondió o devolvió JSON inválido."""

# Alfabeto sin caracteres ambiguos (sin 0/O, 1/I/L) para el código público.
ALFABETO_CODIGO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
LARGO_CODIGO = 10

# Cuentas ciudadanas opcionales (token en memoria; no reemplaza una sesión de producción)
HASH_ITERACIONES = 200_000
CUENTA_TOKEN_TTL = 8 * 60 * 60
CUENTA_TOKENS: dict[str, dict] = {}
CUENTA_LOCK = threading.Lock()

NOMINATIM_REVERSE_URL = "https://nominatim.openstreetmap.org/reverse"
NOMINATIM_HEADERS = {
    "User-Agent": "GANESHA/1.0 (+https://github.com/Leecsito/GANESHA)"
}
# Límites aproximados de Riobamba para validar el punto elegido por el usuario
RIOBAMBA_LAT_MIN = -1.75
RIOBAMBA_LAT_MAX = -1.60
RIOBAMBA_LON_MIN = -78.75
RIOBAMBA_LON_MAX = -78.58

# Prompts legacy conservados como referencia; /chat usa EXTRACCION_PROMPT y RESPUESTA_PROMPT.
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

# Prompts nuevos (fase 1). El flujo /chat los usará en la fase 3.
EXTRACCION_PROMPT = (
    "Eres el extractor de datos de GANESHA, un sistema municipal de reportes "
    "urbanos y ambientales. No eres el chatbot: no conversas, no haces preguntas "
    "y no escribes la respuesta final al ciudadano. "
    "Tu única tarea es leer la conversación y devolver el JSON del esquema. "
    "Reglas obligatorias:\n"
    "- No inventes datos. Si el ciudadano no dijo un dato, devuélvelo en null o lista vacía.\n"
    "- La cédula y el nombre son de quien reporta; no los confundas con terceros.\n"
    "- Clasifica en UNA categoría y UNA subcategoría EXACTAS del catálogo. "
    "Nunca pidas al ciudadano que elija categoría o subcategoría: la clasificación es interna. "
    "Si el relato no alcanza, deja ambas en null.\n"
    "- No devuelvas urgencia: la calcula el backend. Tampoco devuelvas coordenadas: "
    "el punto lo elige el ciudadano en el mapa o GPS.\n"
    "- 'hechos' debe contener las afirmaciones concretas del ciudadano "
    "(qué, dónde, desde cuándo, a quién afecta, qué solicita), sin interpretar ni agregar datos.\n"
    "- 'riesgo' = 'si' solo si hay peligro inmediato para personas, vehículos o viviendas; "
    "'no' si el ciudadano lo negó; null si no se sabe.\n"
    "- 'emergencia' = true si hay asalto, heridos, violencia, incendio, gas, persona atrapada "
    "o riesgo de muerte. 'fuera_de_alcance' = true si el tema no es un problema urbano o ambiental municipal.\n"
    "- 'multiples_problemas' = true si el ciudadano describe dos o más problemas distintos.\n"
    "- 'intencion' describe el turno: reporte, aclaracion, consulta, correccion, emergencia, "
    "fuera_de_alcance u otro.\n"
    "- No existe el campo 'respuesta' en el esquema: no escribas texto para el ciudadano.\n"
)

RESPUESTA_PROMPT = (
    "Eres GANESHA, un asistente municipal amable y cercano. "
    "Recibes una sola pregunta o confirmación ya elegida por el sistema. "
    "Reformúlala en español, en una o dos frases, sin agregar preguntas nuevas. "
    "Reconoce brevemente lo que dijo el ciudadano si aporta contexto, sin repetir sus palabras "
    "ni empezar siempre con 'Entiendo'. "
    "Prohibido: pedir categoría, subcategoría, urgencia o nivel de riesgo; mencionar el catálogo; "
    "afirmar que el reporte ya fue guardado; prometer avisos o contactos que el sistema no hace; "
    "inventar datos. "
    "Si la pregunta es sobre peligro, usa palabras concretas (heridos, atrapados, cables caídos, "
    "agua entrando), nunca 'nivel de urgencia'. "
    "Máximo 350 caracteres."
)

# Esquema legacy conservado como referencia; /chat usa construir_format().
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


def construir_format(catalogo: dict) -> dict:
    """Construye el esquema de extracción con las categorías del catálogo."""
    categorias = sorted(
        {categoria["nombre"] for categoria in catalogo["categorias"].values()}
    )
    subcategorias = sorted(
        {
            subcategoria["nombre"]
            for lista in catalogo["subcategorias"].values()
            for subcategoria in lista
        }
    )

    def enum_texto(valores: list[str]) -> dict:
        return {"type": ["string", "null"], "enum": [*valores, None]}

    propiedades = {
        "cedula": {"type": ["string", "null"]},
        "nombre": {"type": ["string", "null"]},
        "telefono": {"type": ["string", "null"]},
        "correo": {"type": ["string", "null"]},
        "categoria": enum_texto(categorias),
        "subcategoria": enum_texto(subcategorias),
        "ubicacion": {"type": ["string", "null"]},
        "afectados": {"type": ["string", "null"]},
        "desde_cuando": {"type": ["string", "null"]},
        "grupos_vulnerables": {"type": ["string", "null"]},
        "bloqueo": {"type": ["string", "null"], "enum": ["si", "no", None]},
        "solicitud": {"type": ["string", "null"]},
        "hechos": {"type": "array", "items": {"type": "string"}},
        "riesgo": {"type": ["string", "null"], "enum": ["si", "no", None]},
        "intencion": enum_texto(
            [
                "reporte",
                "aclaracion",
                "consulta",
                "correccion",
                "emergencia",
                "fuera_de_alcance",
                "otro",
            ]
        ),
        "emergencia": {"type": "boolean"},
        "fuera_de_alcance": {"type": "boolean"},
        "multiples_problemas": {"type": "boolean"},
    }
    return {
        "type": "object",
        "properties": propiedades,
        "required": list(propiedades),
    }


INTENCIONES = {
    "reporte",
    "aclaracion",
    "consulta",
    "correccion",
    "emergencia",
    "fuera_de_alcance",
    "confirmacion_mapa",
    "otro",
}

ESTADOS_FLUJO = {
    "preguntando",
    "listo_para_guardar",
    "guardado",
    "derivado_emergencia",
    "fuera_de_alcance",
    "cancelado",
}

CAMPOS_PREGUNTABLES = {
    "cedula",
    "nombre",
    "telefono",
    "correo",
    "ubicacion",
    "mapa",
    "afectados",
    "desde_cuando",
    "grupos_vulnerables",
    "bloqueo",
    "riesgo",
    "solicitud",
    "descripcion",
    "contacto",
    "otros",
    "confirmacion",
    "problema_principal",
    "clasificacion",
    "correccion",
}

CAMPOS = (
    "cedula",
    "nombre",
    "telefono",
    "correo",
    "categoria",
    "subcategoria",
    "ubicacion",
    "afectados",
    "desde_cuando",
    "grupos_vulnerables",
    "bloqueo",
    "solicitud",
    "riesgo",
    "urgencia",
    "descripcion",
    "latitud",
    "longitud",
    "hechos",
    "pregunta_pendiente",
    "campos_preguntados",
    "intentos",
    "intencion",
    "emergencia",
    "fuera_de_alcance",
    "multiples_problemas",
    "otros_confirmado",
    "alerta_seguridad",
    "confirmado",
    "confianza_clasificacion",
    "requiere_aclaracion",
    "estado_flujo",
)

ORDEN_URGENCIA = {"baja": 1, "media": 2, "alta": 3}
LIMITES_INTENTOS = {"cedula": 3, "nombre": 3, "mapa": 99, "contacto": 2}
NO_SABE_FRASES = (
    "no se",
    "no recuerdo",
    "no me acuerdo",
    "ni idea",
    "no estoy seguro",
    "no estoy segura",
    "no tengo",
    "no aplica",
    "no conozco",
    "sin dato",
)
MESES = {
    "enero": 1,
    "febrero": 2,
    "marzo": 3,
    "abril": 4,
    "mayo": 5,
    "junio": 6,
    "julio": 7,
    "agosto": 8,
    "septiembre": 9,
    "setiembre": 9,
    "octubre": 10,
    "noviembre": 11,
    "diciembre": 12,
}
NUMEROS_TEXTO = {
    "un": 1,
    "uno": 1,
    "una": 1,
    "dos": 2,
    "tres": 3,
    "cuatro": 4,
    "cinco": 5,
    "seis": 6,
    "siete": 7,
    "ocho": 8,
    "nueve": 9,
    "diez": 10,
}

def _precargar_audio_en_segundo_plano() -> None:
    """Carga faster-whisper al iniciar sin bloquear el arranque ni el chat."""
    if not GANESHA_PRELOAD_AUDIO:
        return

    def cargar() -> None:
        try:
            _cargar_modelo_whisper()
        except Exception:
            # El endpoint de audio responderá 503; el chat de texto sigue vivo.
            pass

    threading.Thread(
        target=cargar,
        name="ganesha-whisper-preload",
        daemon=True,
    ).start()


def _limpiar_adjuntos_en_segundo_plano() -> None:
    """Elimina fotos temporales vencidas sin retrasar el arranque."""
    if not GANESHA_CLEANUP_ADJUNTOS:
        return

    def limpiar() -> None:
        try:
            _limpiar_adjuntos_expirados()
        except Exception:
            # La limpieza es oportunista; el chat sigue funcionando.
            pass

    threading.Thread(
        target=limpiar,
        name="ganesha-adjuntos-cleanup",
        daemon=True,
    ).start()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _precargar_audio_en_segundo_plano()
    _limpiar_adjuntos_en_segundo_plano()
    yield


app = FastAPI(title="GANESHA Ciudadano", lifespan=lifespan)


@app.get("/ganesha.svg", include_in_schema=False)
def logo_ganesha():
    """Sirve el isotipo oficial para el encabezado y el favicon."""
    return FileResponse(BASE_DIR / "ganesha.svg", media_type="image/svg+xml")


class Message(BaseModel):
    role: str
    content: str


class Datos(BaseModel):
    cedula: str | None = None
    nombre: str | None = None
    telefono: str | None = None
    correo: str | None = None
    categoria: str | None = None
    subcategoria: str | None = None
    ubicacion: str | None = None
    afectados: str | None = None
    desde_cuando: str | None = None
    grupos_vulnerables: str | None = None
    bloqueo: str | None = None
    solicitud: str | None = None
    riesgo: str | None = None
    urgencia: str | None = None
    descripcion: str | None = None
    latitud: float | None = None
    longitud: float | None = None
    hechos: list[str] | None = None
    pregunta_pendiente: str | None = None
    campos_preguntados: list[str] | None = None
    intentos: dict[str, int] | None = None
    intencion: str | None = None
    emergencia: bool | None = None
    fuera_de_alcance: bool | None = None
    multiples_problemas: bool | None = None
    otros_confirmado: bool | None = None
    alerta_seguridad: bool | None = None
    confirmado: bool | None = None
    confianza_clasificacion: str | None = None
    requiere_aclaracion: bool | None = None
    estado_flujo: str | None = None


class ChatRequest(BaseModel):
    model: str = "qwen2.5:3b"
    messages: list[Message]
    datos: Datos = Field(default_factory=Datos)
    evento: str | None = None
    adjunto: str | None = None


class VisionResultado(BaseModel):
    descripcion: str = ""
    relacionada: bool = False
    probabilidad_relacion: float = Field(default=0.0, ge=0.0, le=1.0)
    categoria_sugerida: str | None = None
    subcategoria_sugerida: str | None = None
    motivo: str | None = None
    contiene_rostros: bool = False
    contiene_placas: bool = False
    contiene_documento: bool = False
    contenido_inapropiado: bool = False


class CuentaRequest(BaseModel):
    cedula: str
    password: str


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


def cedula_valida(valor) -> str | None:
    """Valida una cédula ecuatoriana con módulo 10 y devuelve sus 10 dígitos."""
    valor = texto_limpio(valor)
    if not valor:
        return None
    digitos = re.sub(r"\D", "", valor)
    if len(digitos) != 10:
        return None
    provincia = int(digitos[:2])
    tercer_digito = int(digitos[2])
    if not (1 <= provincia <= 24) or tercer_digito >= 6:
        return None
    coeficientes = (2, 1, 2, 1, 2, 1, 2, 1, 2)
    suma = 0
    for digito, coeficiente in zip(digitos[:9], coeficientes):
        producto = int(digito) * coeficiente
        if producto > 9:
            producto -= 9
        suma += producto
    verificador = (10 - suma % 10) % 10
    return digitos if verificador == int(digitos[9]) else None


def cedula_en_texto(texto: str) -> str | None:
    """Busca una cédula válida dentro de una frase sin mezclar otros números."""
    for candidato in re.findall(r"(?<!\d)\d{10}(?!\d)", texto or ""):
        valida = cedula_valida(candidato)
        if valida:
            return valida
    return None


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


def si_no_valido(valor) -> str | None:
    """Normaliza una respuesta de sí/no para campos de contexto."""
    return riesgo_valido(valor)


def inferir_riesgo(texto: str) -> str | None:
    """Infiere peligro inmediato de frases explícitas del relato."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return None
    negaciones = (
        "no hay heridos",
        "no hay heridas",
        "sin heridos",
        "sin heridas",
        "no hay peligro",
        "no hay personas atrapadas",
        "no hay atrapados",
        "nadie herido",
        "nadie herida",
        "no hay fuego",
        "no hay gas",
        "no hay cables caidos",
    )
    if any(frase in normalizado for frase in negaciones):
        return "no"
    positivos = (
        "herido",
        "herida",
        "atrapado",
        "atrapada",
        "no puede salir",
        "cable de alta tension",
        "cable electrico caido",
        "cable de luz caido",
        "cables caidos",
        "se cayo",
        "se cae",
        "casi se cae",
        "casi cae",
        "tropez",
        "mordio",
        "accidente",
        "olor a gas",
        "fuego",
        "incendio",
        "humo",
        "fuga de gas",
        "peligro",
        "derrumbe",
        "agua entrando",
        "bloquea el paso",
    )
    if any(frase in normalizado for frase in positivos):
        return "si"
    return None


def inferir_bloqueo(texto: str) -> str | None:
    """Infiere si el problema impide el paso."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return None
    if any(
        frase in normalizado
        for frase in (
            "calle cerrada",
            "via bloqueada",
            "no se puede pasar",
            "bloquea el paso",
            "impiden el paso",
            "esta cerrada",
            "no deja pasar",
        )
    ):
        return "si"
    if any(
        frase in normalizado
        for frase in (
            "se puede pasar",
            "no esta bloqueada",
            "no esta bloqueado",
            "no hay bloqueo",
            "sin bloqueo",
            "paso libre",
            "el paso esta libre",
        )
    ):
        return "no"
    return None


def extraer_afectados_texto(texto: str) -> str | None:
    """Extrae una cantidad de afectados cuando el relato la menciona."""
    claves = (
        "persona",
        "personas",
        "vivienda",
        "viviendas",
        "casa",
        "casas",
        "familia",
        "familias",
        "carro",
        "carros",
        "vehiculo",
        "vehiculos",
        "local",
        "locales",
        "cuadra",
        "barrio",
        "negocio",
        "negocios",
    )
    for coincidencia in re.finditer(
        r"(?i)\b(?:afecta a|afectan a|somos|viven|hay)\s+([^.;\n]+)",
        texto or "",
    ):
        valor = coincidencia.group(1).strip()
        normalizado = normalizar_texto(valor)
        if re.search(r"\d", normalizado) or any(
            clave in normalizado for clave in claves
        ):
            return valor
    return None


def extraer_grupos_vulnerables_texto(texto: str) -> str | None:
    """Extrae menciones explícitas de niños, mayores o personas vulnerables."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return None
    etiquetas = {
        "ninos": "niños",
        "ninas": "niñas",
        "adultos mayores": "adultos mayores",
        "personas mayores": "personas mayores",
        "senora mayor": "adultos mayores",
        "senor mayor": "adultos mayores",
        "discapacidad": "personas con discapacidad",
        "movilidad reducida": "personas con movilidad reducida",
        "embarazadas": "embarazadas",
    }
    encontrados = [
        etiqueta
        for termino, etiqueta in etiquetas.items()
        if termino in normalizado
    ]
    if not encontrados:
        return None
    if re.search(
        r"\b(?:no hay|sin)\b[^.;]*(?:ninos|ninas|adultos mayores|"
        r"discapacidad|embarazadas)",
        normalizado,
    ):
        if not re.search(r"\b(?:pero|aunque)\b", normalizado):
            return "no"
    return ", ".join(dict.fromkeys(encontrados))


def extraer_solicitud_texto(texto: str) -> str | None:
    """Extrae una solicitud explícita del ciudadano."""
    coincidencia = re.search(
        r"(?i)\b(?:solicito|solicitar|pido|necesito que|quiero que)\s+([^.;]+)",
        texto or "",
    )
    if not coincidencia:
        return None
    return texto_limitado(coincidencia.group(1), 300)


def solicitud_explicita(texto: str) -> bool:
    """Detecta si el ciudadano expresó qué solicita al municipio."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return False
    marcadores = (
        "solicito",
        "solicitar",
        "solicita",
        "pido",
        "necesito que",
        "quiero que",
        "que reparen",
        "que arreglen",
        "que limpien",
        "que revisen",
        "que retiren",
        "que poden",
        "que controlen",
        "que intervengan",
        "que cambien",
    )
    return any(marcador in normalizado for marcador in marcadores)


def riesgo_contexto_valido(valor) -> str | None:
    """Conserva el estado conservador de riesgo no confirmado."""
    normalizado = normalizar_texto(texto_limpio(valor) or "")
    if normalizado in ("no determinado", "no_determinado"):
        return "no_determinado"
    return riesgo_valido(valor)


def bloqueo_contexto_valido(valor) -> str | None:
    """Normaliza el bloqueo y conserva 'no precisado'."""
    normalizado = normalizar_texto(texto_limpio(valor) or "")
    if normalizado == "no precisado":
        return "no precisado"
    return si_no_valido(valor)


def valor_contexto(valor, maximo: int = 200) -> str | None:
    """Normaliza un dato de contexto y conserva el sentinel de no precisado."""
    texto = texto_limitado(valor, maximo)
    if not texto:
        return None
    texto = texto.strip(" .,;")
    if not texto:
        return None
    if normalizar_texto(texto) == "no precisado":
        return "no precisado"
    return texto


def es_no_sabe(texto: str) -> bool:
    """Detecta respuestas breves de ignorancia sin confundir un 'no' de sí/no."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado or len(normalizado) > 40:
        return False
    return any(
        normalizado == frase or normalizado.startswith(frase + " ")
        for frase in NO_SABE_FRASES
    )


def limpiar_hecho(texto: str) -> str | None:
    """Quita muletillas de duda que no aportan al reporte."""
    texto = re.sub(
        r"(?i)\bno s[ée]\s+a\s+qu[ée]\s+categor[íi]a\s+pertenece\b[.,;]?",
        "",
        texto,
    )
    texto = re.sub(
        r"(?i)\bno s[ée]\s+qu[ée]\s+categor[íi]a\b[.,;]?", "", texto
    )
    texto = re.sub(r"(?i)\bno s[ée]\s+clasificar\b[.,;]?", "", texto)
    texto = re.sub(
        r"(?i)\b(?:me llamo|mi nombre es|el nombre del reportante es|"
        r"el nombre de la reportante es|la persona se llama|se llama)\s+[^.]+",
        "",
        texto,
    )
    texto = re.sub(
        r"(?i)\b(?:la c[eé]dula|el tel[eé]fono|el correo)\s+(?:es|son)\s+[^.]+",
        "",
        texto,
    )
    texto = re.sub(
        r"(?i)\b(?:empez[oó]|comenz[oó]|inici[oó])\s+(?:hace|el|desde)\s+"
        r"[^.;]*(?:d[ií]a|semana|mes|a[nñ]o)[^.;]*",
        "",
        texto,
    )
    texto = re.sub(
        r"(?i)\b(?:desde\s+)?hace\s+"
        r"(?:\d+|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+"
        r"(?:d[ií]as?|semanas?|meses?|a[nñ]os?)\b[.,;]?",
        "",
        texto,
    )
    texto = re.sub(
        r"(?i)\b(?:hoy|ayer|anteayer|esta semana|la semana pasada|"
        r"este mes|el mes pasado)\b",
        "",
        texto,
    )
    texto = " ".join(texto.split()).strip(" .,;")
    return texto or None


def hecho_contextual(hecho: str) -> bool:
    """Indica si el hecho ya está cubierto por los campos de contexto."""
    normalizado = normalizar_texto(hecho or "")
    if not normalizado:
        return True
    if normalizado in (
        "hoy",
        "ayer",
        "anteayer",
        "esta semana",
        "la semana pasada",
        "este mes",
        "el mes pasado",
    ):
        return True
    frases = (
        "no hay heridos",
        "sin heridos",
        "no hay heridas",
        "sin heridas",
        "no hay ninos",
        "sin ninos",
        "no hay ninas",
        "sin ninas",
        "no hay adultos mayores",
        "sin adultos mayores",
        "no hay personas vulnerables",
        "no esta bloqueado",
        "el paso no esta bloqueado",
        "no esta bloqueada",
    )
    if any(frase in normalizado for frase in frases):
        return True
    if normalizado.startswith(
        (
            "afecta a ",
            "solicito ",
            "solicitar ",
            "pido ",
            "necesito que ",
            "quiero que ",
        )
    ):
        return True
    return False


def normalizar_hechos(valor) -> list[str]:
    """Limpia, deduplica y limita la lista de hechos del relato."""
    if not isinstance(valor, list):
        return []
    vistos = set()
    hechos = []
    for item in valor:
        texto = texto_limitado(item, 300)
        if not texto:
            continue
        texto = limpiar_hecho(texto)
        if not texto or es_no_sabe(texto):
            continue
        clave = normalizar_texto(texto)
        if not clave or clave in vistos:
            continue
        vistos.add(clave)
        hechos.append(texto)
    return hechos[:20]


def normalizar_campos_preguntados(valor) -> list[str]:
    """Mantiene solo campos de pregunta conocidos y sin duplicados."""
    if not isinstance(valor, list):
        return []
    vistos = set()
    campos = []
    for item in valor:
        campo = texto_limpio(item)
        if campo in CAMPOS_PREGUNTABLES and campo not in vistos:
            vistos.add(campo)
            campos.append(campo)
    return campos


def normalizar_intentos(valor) -> dict[str, int]:
    """Valida el contador de intentos por campo."""
    if not isinstance(valor, dict):
        return {}
    intentos = {}
    for campo, numero in valor.items():
        if campo not in CAMPOS_PREGUNTABLES:
            continue
        try:
            numero = int(numero)
        except (TypeError, ValueError):
            continue
        if 0 <= numero <= 9:
            intentos[campo] = numero
    return intentos


def opcion_permitida(valor, permitidos: set[str]) -> str | None:
    """Devuelve una opción conocida en minúsculas o None."""
    valor = texto_limpio(valor)
    if not valor:
        return None
    valor = valor.lower()
    return valor if valor in permitidos else None


def calcular_urgencia(base: str | None, riesgo: str | None) -> str | None:
    """Calcula la urgencia final con la base de la subcategoría y el riesgo."""
    if base not in ("baja", "media", "alta"):
        return None
    if riesgo == "si":
        return "alta"
    if riesgo == "no":
        return base
    return None


def estimar_afectados(valor) -> bool:
    """Estima si el relato indica varios afectados."""
    normalizado = normalizar_texto(valor or "")
    if not normalizado or "no precisado" in normalizado:
        return False
    numeros = [int(numero) for numero in re.findall(r"\d+", normalizado)]
    if any(numero >= 2 for numero in numeros):
        return True
    frases = (
        "varios",
        "varias",
        "muchos",
        "muchas",
        "toda la cuadra",
        "todo el barrio",
        "los vecinos",
        "las familias",
        "varias familias",
        "varios carros",
        "varias casas",
        "varios locales",
    )
    return any(frase in normalizado for frase in frases)


def hay_grupos_vulnerables(valor) -> bool:
    """Indica si el contexto menciona personas que requieren atención especial."""
    normalizado = normalizar_texto(valor or "")
    if not normalizado:
        return False
    if normalizado in ("no", "ninguno", "ninguna", "no precisado", "no se"):
        return False
    if normalizado.startswith(("no hay ", "sin ")):
        return False
    return True


def evaluar_urgencia(
    base: str | None, datos: dict, forzar_alta: bool = False
) -> str | None:
    """Calcula la urgencia con la base y el contexto; nunca rebaja la base."""
    if base not in ("baja", "media", "alta"):
        if not forzar_alta:
            return None
        urgencia = "alta"
    else:
        urgencia = base

    if forzar_alta or datos.get("riesgo") == "si":
        return "alta"

    if datos.get("riesgo") == "no_determinado":
        urgencia = "media" if ORDEN_URGENCIA[urgencia] < 2 else urgencia
    if hay_grupos_vulnerables(datos.get("grupos_vulnerables")):
        urgencia = "media" if ORDEN_URGENCIA[urgencia] < 2 else urgencia
    if estimar_afectados(datos.get("afectados")):
        urgencia = "media" if ORDEN_URGENCIA[urgencia] < 2 else urgencia
    if datos.get("bloqueo") == "si":
        urgencia = "media" if ORDEN_URGENCIA[urgencia] < 2 else urgencia

    return urgencia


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
    datos = {campo: None for campo in CAMPOS}
    datos.update(
        {
            "hechos": [],
            "campos_preguntados": [],
            "intentos": {},
            "emergencia": False,
            "fuera_de_alcance": False,
            "multiples_problemas": False,
            "otros_confirmado": False,
            "alerta_seguridad": False,
            "confirmado": False,
            "requiere_aclaracion": False,
        }
    )
    return datos


def cargar_catalogo() -> dict:
    """Carga categorías y subcategorías con sus descripciones."""
    with conectar() as conn:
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
        "categorias_nombres": sorted(
            categoria["nombre"] for categoria in categorias.values()
        ),
        "subcategorias_nombres": sorted(
            subcategoria["nombre"]
            for lista in subcategorias.values()
            for subcategoria in lista
        ),
        "texto": "\n".join(lineas),
    }


SINONIMOS_SUBCATEGORIAS = {
    "Falta de agua": ("no hay agua", "sin agua", "corte de agua", "no llega agua"),
    "Agua turbia": ("agua sucia", "agua marron", "agua con sedimentos"),
    "Fuga de agua": ("fuga", "tuberia rota", "se sale el agua", "filtracion"),
    "Baja presion": ("poca presion", "agua con poca fuerza", "presion baja"),
    "Sin red de alcantarillado": ("no hay alcantarillado", "sin alcantarillado"),
    "Colapso de alcantarillado": ("alcantarilla colapsada", "tuberia hundida"),
    "Tapon": ("alcantarilla tapada", "tuberia tapada", "alcantarillado tapado"),
    "Desborde": ("se desborda", "aguas servidas", "rebose"),
    "Sumidero tapado": ("sumidero", "rejilla tapada", "sumidero obstruido"),
    "Tapa faltante": ("tapa de alcantarilla", "pozo sin tapa", "alcantarilla destapada"),
    "Bache": ("hueco", "hoyo", "bache", "calle rota", "crater", "gueco", "hueco en la calle"),
    "Hundimiento": ("hundido", "se hundio", "calzada hundida", "acera hundida"),
    "Calle sin asfaltar": ("calle de tierra", "sin pavimento", "calle sin asfalto"),
    "Acera danada": ("acera rota", "vereda rota", "banqueta rota"),
    "Via bloqueada": ("calle bloqueada", "paso cerrado", "via cerrada"),
    "Semaforo danado": ("semaforo", "luz de transito", "semaforo apagado"),
    "Senalizacion faltante": ("senal", "letrero", "pare", "senal de transito"),
    "Vehiculo abandonado": ("carro abandonado", "auto abandonado", "vehiculo botado"),
    "Luminaria danada": ("luz apagada", "lampara", "foco", "poste de luz"),
    "Sector sin luz": ("sin alumbrado", "calle oscura", "varias luminarias"),
    "Poste caido": ("poste botado", "poste inclinado", "poste de luz caido"),
    "Cables sueltos": ("cable colgando", "cables bajos", "cable suelto"),
    "Botadero clandestino": ("basural", "botadero", "basura acumulada"),
    "Basura no recolectada": (
        "no recogen basura",
        "no la recogen",
        "no pasa el carro",
        "carro recolector",
        "basura en la calle",
    ),
    "Contenedor desbordado": ("contenedor lleno", "basura alrededor del contenedor"),
    "Escombros": ("escombros", "restos de construccion"),
    "Quema de basura": ("queman basura", "humo de basura"),
    "Falta de barrido": ("no barren", "barrido", "calle sucia"),
    "Descarga al rio": ("descarga al rio", "aguas residuales al rio"),
    "Quebrada contaminada": ("quebrada", "basura en la quebrada"),
    "Contaminacion del aire": ("aire contaminado", "polvo", "humo de fabrica"),
    "Humo": ("humo", "chimenea"),
    "Derrame": ("derrame", "aceite", "combustible"),
    "Olores": ("mal olor", "olor fetido", "hedor"),
    "Ruido": ("ruido", "maquinaria", "vehiculo ruidoso"),
    "Arbol caido": ("arbol caido", "arbol botado"),
    "Arbol en riesgo": (
        "arbol inclinado",
        "se inclina",
        "arbol seco",
        "arbol a punto de caer",
        "sobre una casa",
    ),
    "Poda necesaria": ("ramas", "poda", "ramas tapando"),
    "Maleza": ("maleza", "hierba alta", "monte"),
    "Parque deteriorado": ("parque danado", "parque descuidado"),
    "Juegos infantiles danados": ("juegos rotos", "columpio roto", "resbaladera rota"),
    "Animal muerto": ("animal muerto", "perro muerto"),
    "Animal callejero": ("perro callejero", "gato callejero", "animal sin dueno"),
    "Perro agresivo": ("perro agresivo", "perro muerde", "perro ataca"),
    "Maltrato animal": ("maltrato", "animal golpeado", "animal abandonado"),
    "Plaga": ("plaga", "ratas", "cucarachas"),
    "Construccion sin permiso": ("construccion sin permiso", "obra ilegal"),
    "Ocupacion de acera o via": ("ocupan la acera", "mercaderia en la calle", "bloquean la vereda"),
    "Comercio informal": ("vendedores ambulantes", "comercio informal"),
    "Local con musica alta": ("discoteca", "musica alta", "bar ruidoso"),
    "Deslizamiento": ("deslizamiento", "derrumbe", "tierra se mueve"),
    "Inundacion": (
        "inundacion",
        "agua entra a las casas",
        "agua entrando a las casas",
        "agua esta entrando a las casas",
        "rio creciendo",
        "rio esta creciendo",
        "rio crecido",
        "agua en las casas",
        "agua esta en las casas",
    ),
    "Socavon": ("socavon", "colapso del suelo", "hueco enorme"),
    "Cable de alta tension caido": ("cable de alta tension", "cable electrico caido", "cable de luz en el suelo"),
}

PALABRAS_VACIAS = {
    "para",
    "como",
    "donde",
    "desde",
    "hace",
    "hay",
    "que",
    "con",
    "por",
    "una",
    "unos",
    "unas",
    "del",
    "las",
    "los",
    "esta",
    "este",
    "estan",
    "muy",
    "mas",
    "pero",
    "sin",
    "sobre",
    "entre",
    "cuando",
    "tiene",
    "tienen",
    "hacia",
    "hasta",
    "tambien",
    "solo",
    "todo",
    "toda",
    "todos",
    "todas",
    "otra",
    "otro",
    "ser",
    "son",
    "fue",
    "han",
    "les",
    "mis",
    "sus",
    "al",
    "se",
    "lo",
    "la",
    "el",
    "de",
    "en",
    "y",
    "o",
    "calle",
    "frente",
    "cerca",
    "grande",
    "problema",
    "lugar",
    "danado",
    "danada",
    "publico",
}


def _sinonimos_subcategoria(nombre: str) -> tuple[str, ...]:
    """Devuelve los sinónimos configurados para una subcategoría canónica."""
    nombre_norm = normalizar_texto(nombre)
    for clave, valores in SINONIMOS_SUBCATEGORIAS.items():
        if normalizar_texto(clave) == nombre_norm:
            return valores
    return ()


def _canonico_por_sinonimo(sub_norm: str) -> str:
    """Convierte un sinónimo exacto en el nombre normalizado del catálogo."""
    for clave, valores in SINONIMOS_SUBCATEGORIAS.items():
        clave_norm = normalizar_texto(clave)
        if sub_norm == clave_norm:
            return clave_norm
        for valor in valores:
            if sub_norm == normalizar_texto(valor):
                return clave_norm
    return sub_norm


def resolver_subcategoria(
    catalogo: dict,
    categoria: str | None,
    subcategoria: str | None,
    permitir_otros: bool = True,
) -> tuple[str | None, str | None, int | None]:
    """Resuelve una subcategoría del catálogo y devuelve su categoría e id."""
    sub_norm = normalizar_texto(subcategoria or "")
    if not sub_norm:
        return None, None, None
    sub_norm = _canonico_por_sinonimo(sub_norm)

    opciones = list(catalogo["subcategorias"].get(sub_norm, []))
    cat_norm = normalizar_texto(categoria or "")
    if cat_norm:
        opciones = [o for o in opciones if o["categoria_norm"] == cat_norm]

    if len(opciones) == 1:
        opcion = opciones[0]
        if opcion["nombre"] == "Otros" and not permitir_otros:
            return None, None, None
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
            if opcion["nombre"] == "Otros" and not permitir_otros:
                return None, None, None
            return opcion["categoria"], opcion["nombre"], opcion["id"]

    return None, None, None


def resolver_categoria(catalogo: dict, categoria: str | None) -> str | None:
    """Devuelve el nombre canónico de una categoría o None."""
    cat_norm = normalizar_texto(categoria or "")
    cat = catalogo["categorias"].get(cat_norm)
    return cat["nombre"] if cat else None


def _tokens_texto(texto: str) -> set[str]:
    """Extrae palabras útiles para comparar relatos con el catálogo."""
    return {
        palabra
        for palabra in normalizar_texto(texto).split()
        if len(palabra) >= 3 and palabra not in PALABRAS_VACIAS
    }


def _mencion_negada(texto_norm: str, mencion_norm: str) -> bool:
    """Detecta negaciones simples como 'no es un bache' o 'no hay fuga'."""
    if not mencion_norm:
        return False
    negaciones = (
        f"no es {mencion_norm}",
        f"no es un {mencion_norm}",
        f"no es una {mencion_norm}",
        f"no era {mencion_norm}",
        f"no era un {mencion_norm}",
        f"no hay {mencion_norm}",
        f"no habia {mencion_norm}",
        f"no existe {mencion_norm}",
    )
    return any(negacion in texto_norm for negacion in negaciones)


def puntuar_subcategoria(opcion: dict, texto_norm: str) -> float:
    """Puntúa una subcategoría contra un relato normalizado."""
    tokens = _tokens_texto(texto_norm)
    if not tokens:
        return 0.0

    nombre_norm = normalizar_texto(opcion["nombre"])
    descripcion_norm = normalizar_texto(opcion["descripcion"])
    negada = _mencion_negada(texto_norm, nombre_norm)
    puntaje = 0.0

    if nombre_norm and nombre_norm in texto_norm:
        puntaje += -4.0 if negada else 8.0
    for token in _tokens_texto(nombre_norm):
        if token in tokens:
            puntaje += -1.0 if negada else 3.0

    coincidencias = sum(
        1
        for token in _tokens_texto(descripcion_norm)
        if token in tokens
    )
    puntaje += min(coincidencias, 4) * 0.75

    for sinonimo in _sinonimos_subcategoria(opcion["nombre"]):
        sinonimo_norm = normalizar_texto(sinonimo)
        if (
            sinonimo_norm
            and sinonimo_norm in texto_norm
            and not _mencion_negada(texto_norm, sinonimo_norm)
        ):
            puntaje += 5.0

    return round(puntaje, 2)


def buscar_opcion(
    catalogo: dict, categoria: str | None, subcategoria: str | None
) -> dict | None:
    """Busca la opción canónica de una categoría/subcategoría."""
    sub_norm = _canonico_por_sinonimo(normalizar_texto(subcategoria or ""))
    if not sub_norm:
        return None
    cat_norm = normalizar_texto(categoria or "")
    for opcion in catalogo["subcategorias"].get(sub_norm, []):
        if not cat_norm or opcion["categoria_norm"] == cat_norm:
            return opcion
    return None


def clasificar_local(catalogo: dict, texto: str) -> list[dict]:
    """Devuelve las subcategorías que mejor coinciden con el relato."""
    texto_norm = normalizar_texto(texto or "")
    if not texto_norm:
        return []

    resultados = []
    for lista in catalogo["subcategorias"].values():
        for opcion in lista:
            puntaje = puntuar_subcategoria(opcion, texto_norm)
            if puntaje <= 0:
                continue
            resultados.append(
                {
                    "categoria": opcion["categoria"],
                    "subcategoria": opcion["nombre"],
                    "subcategoria_id": opcion["id"],
                    "urgencia_base": opcion["urgencia_base"],
                    "puntaje": puntaje,
                }
            )

    resultados.sort(key=lambda fila: (-fila["puntaje"], fila["subcategoria"]))
    return resultados[:5]


def detectar_duda_clasificacion(texto: str) -> bool:
    """Detecta cuando el ciudadano no sabe cómo clasificar el problema."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return False
    frases = (
        "no se a que categoria",
        "no se que categoria",
        "no se en que categoria",
        "que categoria",
        "no se clasificar",
        "no se donde va",
        "no se que tipo",
        "ayudame a clasificar",
        "no se como se llama",
    )
    return any(frase in normalizado for frase in frases)


def decidir_clasificacion(
    catalogo: dict, previos: dict, extraido: dict, texto_usuario: str
) -> dict:
    """Combina la propuesta del modelo con el clasificador local del backend."""
    permitir_otros = bool(previos.get("otros_confirmado"))
    candidatos = clasificar_local(catalogo, texto_usuario)

    if detectar_duda_clasificacion(texto_usuario):
        return {
            "categoria": previos.get("categoria"),
            "subcategoria": previos.get("subcategoria"),
            "subcategoria_id": None,
            "confianza": "baja",
            "requiere_aclaracion": True,
            "motivo": "duda_clasificacion",
            "candidatos": candidatos[:3],
        }

    cat_modelo, sub_modelo, id_modelo = resolver_subcategoria(
        catalogo,
        texto_limpio(extraido.get("categoria")),
        texto_limpio(extraido.get("subcategoria")),
        permitir_otros=permitir_otros,
    )

    if sub_modelo:
        mejor = candidatos[0] if candidatos else None
        opcion_modelo = buscar_opcion(catalogo, cat_modelo, sub_modelo)
        puntaje_modelo = (
            puntuar_subcategoria(opcion_modelo, normalizar_texto(texto_usuario))
            if opcion_modelo
            else 0.0
        )
        if (
            mejor
            and mejor["subcategoria"] != sub_modelo
            and mejor["puntaje"] >= 5
            and mejor["puntaje"] >= puntaje_modelo
        ):
            return {
                "categoria": mejor["categoria"],
                "subcategoria": mejor["subcategoria"],
                "subcategoria_id": mejor["subcategoria_id"],
                "confianza": "alta" if mejor["puntaje"] >= 6 else "media",
                "requiere_aclaracion": False,
                "motivo": "conflicto_local",
                "candidatos": candidatos[:3],
            }
        if not mejor and puntaje_modelo <= 0:
            return {
                "categoria": previos.get("categoria"),
                "subcategoria": previos.get("subcategoria"),
                "subcategoria_id": None,
                "confianza": "baja",
                "requiere_aclaracion": True,
                "motivo": "modelo_sin_respaldo",
                "candidatos": candidatos[:3],
            }
        confianza = "alta" if puntaje_modelo > 0 or mejor else "media"
        return {
            "categoria": cat_modelo,
            "subcategoria": sub_modelo,
            "subcategoria_id": id_modelo,
            "confianza": confianza,
            "requiere_aclaracion": False,
            "motivo": "modelo",
            "candidatos": candidatos[:3],
        }

    if candidatos and candidatos[0]["puntaje"] >= 3:
        mejor = candidatos[0]
        if mejor["subcategoria"] == "Otros" and not permitir_otros:
            return {
                "categoria": previos.get("categoria"),
                "subcategoria": previos.get("subcategoria"),
                "subcategoria_id": None,
                "confianza": "baja",
                "requiere_aclaracion": True,
                "motivo": "otros_sin_confirmar",
                "candidatos": candidatos[:3],
            }
        return {
            "categoria": mejor["categoria"],
            "subcategoria": mejor["subcategoria"],
            "subcategoria_id": mejor["subcategoria_id"],
            "confianza": "alta" if mejor["puntaje"] >= 6 else "media",
            "requiere_aclaracion": False,
            "motivo": "clasificador_local",
            "candidatos": candidatos[:3],
        }

    return {
        "categoria": previos.get("categoria"),
        "subcategoria": previos.get("subcategoria"),
        "subcategoria_id": None,
        "confianza": "baja",
        "requiere_aclaracion": True,
        "motivo": "sin_clasificacion",
        "candidatos": candidatos[:3],
    }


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
    permitir_otros = bool(previos.get("otros_confirmado"))

    if sub_raw:
        cat, sub, _ = resolver_subcategoria(
            catalogo,
            cat_raw or previos["categoria"],
            sub_raw,
            permitir_otros=permitir_otros,
        )
        if not sub:
            # El modelo pudo equivocarse de categoría o no enviarla; intentar
            # resolver la subcategoría por sí sola.
            cat, sub, _ = resolver_subcategoria(
                catalogo, None, sub_raw, permitir_otros=permitir_otros
            )
        if sub:
            return cat, sub

        # Subcategoría inválida: si la categoría nueva es válida, conservar la
        # subcategoría previa solo cuando pertenezca a esa categoría.
        if cat_raw:
            cat_val = resolver_categoria(catalogo, cat_raw)
            if cat_val:
                _, sub_previa, _ = resolver_subcategoria(
                    catalogo,
                    cat_val,
                    previos["subcategoria"],
                    permitir_otros=permitir_otros,
                )
                return cat_val, sub_previa
        return previos["categoria"], previos["subcategoria"]

    if cat_raw:
        cat_val = resolver_categoria(catalogo, cat_raw)
        if cat_val:
            _, sub_previa, _ = resolver_subcategoria(
                catalogo,
                cat_val,
                previos["subcategoria"],
                permitir_otros=permitir_otros,
            )
            return cat_val, sub_previa
        return previos["categoria"], previos["subcategoria"]

    return previos["categoria"], previos["subcategoria"]


def normalizar_previos(datos: Datos, catalogo: dict) -> dict:
    """Normaliza el estado que envía el frontend antes de combinarlo."""
    previos = {
        "cedula": cedula_valida(datos.cedula),
        "nombre": texto_limitado(datos.nombre, 100),
        "telefono": telefono_valido(datos.telefono),
        "correo": correo_valido(datos.correo),
        "categoria": texto_limpio(datos.categoria),
        "subcategoria": texto_limpio(datos.subcategoria),
        "ubicacion": texto_limpio(datos.ubicacion),
        "afectados": valor_contexto(datos.afectados, 160),
        "desde_cuando": valor_contexto(datos.desde_cuando, 100),
        "grupos_vulnerables": valor_contexto(datos.grupos_vulnerables, 200),
        "bloqueo": bloqueo_contexto_valido(datos.bloqueo),
        "solicitud": valor_contexto(datos.solicitud, 300),
        "riesgo": riesgo_contexto_valido(datos.riesgo),
        "urgencia": None,
        "descripcion": texto_limpio(datos.descripcion),
        "latitud": coordenada(datos.latitud, 90),
        "longitud": coordenada(datos.longitud, 180),
        "hechos": normalizar_hechos(datos.hechos),
        "pregunta_pendiente": opcion_permitida(
            datos.pregunta_pendiente, CAMPOS_PREGUNTABLES
        ),
        "campos_preguntados": normalizar_campos_preguntados(datos.campos_preguntados),
        "intentos": normalizar_intentos(datos.intentos),
        "intencion": opcion_permitida(datos.intencion, INTENCIONES),
        "emergencia": bool(datos.emergencia),
        "fuera_de_alcance": bool(datos.fuera_de_alcance),
        "multiples_problemas": bool(datos.multiples_problemas),
        "otros_confirmado": bool(datos.otros_confirmado),
        "alerta_seguridad": bool(datos.alerta_seguridad),
        "confirmado": bool(datos.confirmado),
        "confianza_clasificacion": opcion_permitida(
            datos.confianza_clasificacion, {"alta", "media", "baja"}
        ),
        "requiere_aclaracion": bool(datos.requiere_aclaracion),
        "estado_flujo": opcion_permitida(datos.estado_flujo, ESTADOS_FLUJO),
    }

    cat, sub, _ = resolver_subcategoria(
        catalogo,
        previos["categoria"],
        previos["subcategoria"],
        permitir_otros=previos["otros_confirmado"],
    )
    if not sub and previos["subcategoria"]:
        cat, sub, _ = resolver_subcategoria(
            catalogo,
            None,
            previos["subcategoria"],
            permitir_otros=previos["otros_confirmado"],
        )
    if sub:
        previos["categoria"], previos["subcategoria"] = cat, sub
    else:
        previos["subcategoria"] = None
        previos["categoria"] = resolver_categoria(catalogo, previos["categoria"])

    if not en_riobamba(previos["latitud"], previos["longitud"]):
        previos["latitud"] = None
        previos["longitud"] = None

    base = base_urgencia(catalogo, previos["categoria"], previos["subcategoria"])
    previos["urgencia"] = evaluar_urgencia(
        base, previos, forzar_alta=previos["alerta_seguridad"]
    )

    return previos


def nombre_desde_texto(valor) -> str | None:
    """Extrae un nombre completo de una respuesta o de una frase del relato."""
    texto = texto_limpio(valor)
    if not texto:
        return None
    coincidencia = re.search(
        r"(?i)\b(?:me llamo|mi nombre es|el ciudadano se llama|"
        r"la ciudadana se llama|el nombre del reportante es|"
        r"el nombre de la reportante es|la persona se llama|se llama)\s+(.+)$",
        texto,
    )
    if coincidencia:
        texto = coincidencia.group(1)
    else:
        texto = re.sub(r"^(?:soy|yo soy)\s+", "", texto, flags=re.I)
    texto = re.split(r"\s+y\s+", texto, maxsplit=1, flags=re.I)[0]
    texto = re.sub(r"[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ' .-]", "", texto).strip(" .,;")
    if len(texto) < 2 or len(texto.split()) > 6:
        return None
    if texto.lower().startswith(("de ", "del ", "el ", "la ", "los ", "las ", "un ", "una ")):
        return None
    normalizado = normalizar_texto(texto)
    if normalizado in ("no", "si", "ninguno", "ninguna", "no se", "no precisado"):
        return None
    if any(
        frase in normalizado
        for frase in (
            "no quiero",
            "prefiero no",
            "sin nombre",
            "no doy",
            "no voy a dar",
        )
    ):
        return None
    if not re.search(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]", texto):
        return None
    return texto_limitado(texto, 100)


def nombre_completo(valor) -> bool:
    """Exige al menos nombre y apellido para el reporte."""
    texto = texto_limpio(valor)
    return bool(texto and len(texto.split()) >= 2)


def es_relato(texto: str) -> bool:
    """Indica si un mensaje parece un relato y no una respuesta corta."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado or len(normalizado) < 12:
        return False
    if "?" in (texto or "") or es_no_sabe(texto):
        return False
    return normalizado not in (
        "si",
        "no",
        "ok",
        "dale",
        "gracias",
        "correcto",
        "de acuerdo",
    )


def unir_hechos(
    previos: list[str] | None,
    nuevos: list[str] | None,
    texto_extra: str | None = None,
    agregar_texto: bool = False,
) -> list[str]:
    """Fusiona hechos sin duplicados y conserva el orden."""
    hechos = normalizar_hechos(list(previos or []) + list(nuevos or []))
    if agregar_texto and texto_extra and not es_no_sabe(texto_extra):
        hechos = normalizar_hechos(hechos + [texto_extra])
    return hechos


def _numero_texto(valor: str) -> int | None:
    valor = normalizar_texto(valor or "")
    if valor.isdigit():
        return int(valor)
    return NUMEROS_TEXTO.get(valor)


def normalizar_fecha_inicio(valor) -> str:
    """Convierte fechas relativas a una fecha absoluta dd/mm/aaaa."""
    texto = texto_limpio(valor)
    if not texto or es_no_sabe(texto):
        return "no precisado"

    hoy = date.today()

    coincidencia = re.search(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b", texto)
    if coincidencia:
        dia, mes, anio = (int(parte) for parte in coincidencia.groups())
        try:
            return date(anio, mes, dia).strftime("%d/%m/%Y")
        except ValueError:
            return "no precisado"

    coincidencia = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", texto)
    if coincidencia:
        anio, mes, dia = (int(parte) for parte in coincidencia.groups())
        try:
            return date(anio, mes, dia).strftime("%d/%m/%Y")
        except ValueError:
            return "no precisado"

    normalizado = normalizar_texto(texto)
    coincidencia = re.search(
        r"\b(\d{1,2}) de ([a-z]+)(?: de (\d{4}))?\b", normalizado
    )
    if coincidencia:
        dia = int(coincidencia.group(1))
        mes = MESES.get(coincidencia.group(2))
        anio = int(coincidencia.group(3)) if coincidencia.group(3) else hoy.year
        if mes:
            try:
                fecha = date(anio, mes, dia)
                if not coincidencia.group(3) and fecha > hoy:
                    fecha = fecha.replace(year=hoy.year - 1)
                return fecha.strftime("%d/%m/%Y")
            except ValueError:
                return "no precisado"

    if "anteayer" in normalizado:
        return (hoy - timedelta(days=2)).strftime("%d/%m/%Y")
    if re.search(r"\bayer\b", normalizado):
        return (hoy - timedelta(days=1)).strftime("%d/%m/%Y")
    if re.search(r"\bhoy\b", normalizado):
        return hoy.strftime("%d/%m/%Y")

    coincidencia = re.search(
        r"hace\s+(\d+|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)"
        r"\s+(dia|dias|semana|semanas|mes|meses|ano|anos)",
        normalizado,
    )
    if coincidencia:
        cantidad = _numero_texto(coincidencia.group(1))
        unidad = coincidencia.group(2)
        if cantidad:
            if unidad.startswith("dia"):
                dias = cantidad
            elif unidad.startswith("semana"):
                dias = cantidad * 7
            elif unidad.startswith("mes"):
                dias = cantidad * 30
            else:
                dias = cantidad * 365
            return (hoy - timedelta(days=dias)).strftime("%d/%m/%Y")

    if "la semana pasada" in normalizado:
        return (hoy - timedelta(days=7)).strftime("%d/%m/%Y")
    if "esta semana" in normalizado:
        return (hoy - timedelta(days=hoy.weekday())).strftime("%d/%m/%Y")
    if "el mes pasado" in normalizado:
        primer_dia = date(hoy.year, hoy.month, 1)
        anterior = primer_dia - timedelta(days=1)
        return date(anterior.year, anterior.month, 1).strftime("%d/%m/%Y")
    if "este mes" in normalizado:
        return date(hoy.year, hoy.month, 1).strftime("%d/%m/%Y")

    return "no precisado"


def tercera_persona(texto: str) -> str:
    """Convierte referencias en primera persona a una redacción impersonal."""
    texto = re.sub(r"\bmi\b", "su", texto, flags=re.I)
    texto = re.sub(r"\bmis\b", "sus", texto, flags=re.I)
    texto = re.sub(r"\byo\b", "", texto, flags=re.I)
    return " ".join(texto.split())


def redactar_descripcion(datos: dict) -> str | None:
    """Redacta la descripción oficial con los hechos y el contexto recogidos."""
    hechos = []
    for hecho in datos.get("hechos") or []:
        limpio = limpiar_hecho(hecho)
        if (
            limpio
            and not es_no_sabe(limpio)
            and not hecho_contextual(limpio)
            and len(limpio) >= 5
        ):
            hechos.append(limpio)
    if not hechos:
        return None

    relato = tercera_persona(
        "; ".join(hecho.strip(" .") for hecho in hechos)
    ).strip(" .")
    if len(relato) < 10:
        return None
    if relato and not relato.endswith((".", "!", "?")):
        relato += "."

    ubicacion = texto_limpio(datos.get("ubicacion"))
    if not ubicacion or normalizar_texto(ubicacion) == "no precisado":
        if en_riobamba(datos.get("latitud"), datos.get("longitud")):
            ubicacion = "el punto marcado en el mapa"
        else:
            ubicacion = "una ubicación no precisada"

    fecha_inicio = normalizar_fecha_inicio(datos.get("desde_cuando"))
    if fecha_inicio == "no precisado":
        inicio = "No se precisó la fecha de inicio."
    else:
        inicio = f"El problema comenzó el {fecha_inicio}."

    afectados = texto_limpio(datos.get("afectados"))
    normal_afectados = normalizar_texto(afectados or "")
    if not afectados or normal_afectados == "no precisado":
        afecta = "No se precisó el número de afectados."
    elif normal_afectados in ("no", "ninguno", "ninguna", "no hay"):
        afecta = "No se reportaron personas o bienes afectados."
    else:
        afecta = f"Afecta a: {afectados}."

    vulnerables = texto_limpio(datos.get("grupos_vulnerables"))
    normal_vulnerables = normalizar_texto(vulnerables or "")
    if not vulnerables or normal_vulnerables == "no precisado":
        vulnerabilidad = "No se precisó si hay personas vulnerables."
    elif not hay_grupos_vulnerables(vulnerables):
        vulnerabilidad = "No se reportaron personas vulnerables."
    else:
        vulnerabilidad = f"Se reportan personas vulnerables: {vulnerables}."

    riesgo = datos.get("riesgo")
    if riesgo == "si":
        peligro = "Se reporta peligro inmediato para personas, vehículos o viviendas."
    elif riesgo == "no":
        peligro = "No se reporta peligro inmediato."
    elif riesgo == "no_determinado":
        peligro = "No se pudo confirmar si existe peligro inmediato."
    else:
        peligro = "No se precisó si existe peligro inmediato."

    bloqueo = datos.get("bloqueo")
    if bloqueo == "si":
        paso = "El problema bloquea el paso de vehículos o personas."
    elif bloqueo == "no":
        paso = "El paso no está bloqueado."
    else:
        paso = "No se precisó si el paso está bloqueado."

    solicitud = texto_limpio(datos.get("solicitud"))
    normal_solicitud = normalizar_texto(solicitud or "")
    if not solicitud or normal_solicitud == "no precisado":
        peticion = "Se solicita la revisión y atención del caso."
    elif normal_solicitud in ("no", "ninguno", "ninguna", "no hay"):
        peticion = "No se precisó una solicitud concreta."
    else:
        peticion = f"Se solicita: {solicitud}."

    partes = [
        f"Reporte recibido el {date.today().strftime('%d/%m/%Y')}.",
        f"El ciudadano informa: {relato}",
        f"Ocurre en {ubicacion}.",
        inicio,
        afecta,
        vulnerabilidad,
        peligro,
        paso,
        peticion,
    ]

    if en_riobamba(datos.get("latitud"), datos.get("longitud")):
        partes.append(
            "Punto marcado: "
            f"{datos['latitud']:.5f}, {datos['longitud']:.5f}."
        )

    return " ".join(partes)


def descripcion_util(descripcion: str | None) -> bool:
    """Comprueba que la descripción final sea útil y no una no-respuesta."""
    texto = texto_limpio(descripcion)
    if not texto or len(texto) < 80:
        return False
    if texto.endswith("?"):
        return False
    normalizado = normalizar_texto(texto)
    frases_invalidas = (
        "no se a que categoria",
        "no se que categoria",
        "ayudame a clasificar",
        "no entiendo",
    )
    return not any(frase in normalizado for frase in frases_invalidas)


def resumen_confirmacion(datos: dict) -> str:
    """Resumen breve y natural para pedir confirmación antes de guardar."""
    hechos = [
        hecho
        for hecho in datos.get("hechos") or []
        if hecho and not es_no_sabe(hecho) and not hecho_contextual(hecho)
    ]
    relato = (
        tercera_persona("; ".join(hecho.strip(" .") for hecho in hechos)).strip(" .")
        or "el problema que me contaste"
    )
    if len(relato) > 140:
        relato = relato[:137].rstrip() + "..."
    ubicacion = texto_limpio(datos.get("ubicacion")) or "el punto marcado en el mapa"
    if normalizar_texto(ubicacion) == "no precisado":
        ubicacion = "el punto marcado en el mapa"
    fecha = normalizar_fecha_inicio(datos.get("desde_cuando"))
    desde = "una fecha no precisada" if fecha == "no precisado" else f"el {fecha}"
    return (
        f"Voy a registrar: {relato}. Ocurre en {ubicacion}, desde {desde}. "
        "¿Está correcto?"
    )


def pregunta_riesgo(datos: dict, intento: int = 0) -> str:
    """Pregunta concreta de peligro, adaptada al tipo de problema."""
    categoria = normalizar_texto(datos.get("categoria") or "")
    subcategoria = normalizar_texto(datos.get("subcategoria") or "")
    if intento:
        return (
            "Para estar seguros: ¿hay alguna persona herida, atrapada o en "
            "peligro ahora mismo?"
        )
    if "vias" in categoria or subcategoria in ("bache", "hundimiento", "socavon"):
        return "¿Alguien se cayó o algún vehículo se dañó por ese hueco?"
    if "agua" in categoria or "alcantarillado" in categoria:
        return "¿El agua está entrando a las casas o hay riesgo de que alguien caiga?"
    if "areas verdes" in categoria or "arbol" in subcategoria:
        return "¿El árbol está cerca de una casa, de cables o de personas?"
    if "alumbrado" in categoria or "cable" in subcategoria:
        return "¿Hay cables caídos o alguien en peligro por la falta de luz?"
    if "riesgos" in categoria:
        return "¿Hay personas heridas, atrapadas o viviendas en peligro ahora?"
    if "animales" in categoria or "perro" in subcategoria:
        return "¿El animal está amenazando o ha mordido a alguien?"
    return "¿Hay alguna persona herida, atrapada o en peligro inmediato?"


def es_respuesta_si(texto: str) -> bool:
    normalizado = normalizar_texto(texto or "")
    afirmaciones = (
        "si",
        "claro",
        "de acuerdo",
        "ok",
        "dale",
        "correcto",
        "asi es",
        "por favor",
        "adelante",
        "registralo",
        "registra",
    )
    return any(
        normalizado == frase or normalizado.startswith(frase + " ")
        for frase in afirmaciones
    )


def es_respuesta_no(texto: str) -> bool:
    normalizado = normalizar_texto(texto or "")
    negaciones = (
        "no",
        "nop",
        "no gracias",
        "mejor no",
        "cancelar",
        "cancela",
        "no quiero",
        "no por ahora",
    )
    return any(
        normalizado == frase or normalizado.startswith(frase + " ")
        for frase in negaciones
    )


def campo_satisfecho(campo: str, datos: dict) -> bool:
    """Indica si el campo pendiente ya tiene un valor aceptable."""
    if campo == "cedula":
        return bool(datos.get("cedula"))
    if campo == "nombre":
        return nombre_completo(datos.get("nombre"))
    if campo == "ubicacion":
        return bool(datos.get("ubicacion"))
    if campo == "mapa":
        return en_riobamba(datos.get("latitud"), datos.get("longitud"))
    if campo in ("desde_cuando", "afectados", "grupos_vulnerables", "solicitud"):
        return bool(datos.get(campo))
    if campo == "riesgo":
        return datos.get("riesgo") in ("si", "no", "no_determinado")
    if campo == "bloqueo":
        return datos.get("bloqueo") in ("si", "no", "no precisado")
    if campo in ("descripcion", "problema_principal"):
        return bool(datos.get("hechos"))
    if campo == "otros":
        return bool(datos.get("otros_confirmado"))
    if campo == "confirmacion":
        return bool(datos.get("confirmado"))
    if campo in ("contacto", "correccion", "clasificacion"):
        return False
    return bool(datos.get(campo))


def combinar_estado(
    catalogo: dict,
    previos: dict,
    extraido: dict,
    texto_usuario: str,
    cable_alta_tension: bool = False,
) -> dict:
    """Mezcla la extracción con el estado previo y las respuestas pendientes."""
    datos = dict(previos)
    pendiente = previos.get("pregunta_pendiente")
    no_sabe = es_no_sabe(texto_usuario)
    extraido = extraido or {}

    cedula_nueva = cedula_valida(extraido.get("cedula"))
    if pendiente == "cedula" and not no_sabe:
        cedula_nueva = (
            cedula_valida(texto_usuario)
            or cedula_en_texto(texto_usuario)
            or cedula_nueva
        )
    if not cedula_nueva:
        coincidencia = re.search(r"\b\d{10}\b", texto_usuario or "")
        if coincidencia:
            cedula_nueva = cedula_valida(coincidencia.group())
    datos["cedula"] = cedula_nueva or previos["cedula"]

    nombre_modelo = nombre_desde_texto(extraido.get("nombre"))
    nombre_texto = nombre_desde_texto(texto_usuario)
    if nombre_texto and (
        not nombre_modelo or nombre_completo(nombre_texto) or pendiente == "nombre"
    ):
        nombre_nuevo = nombre_texto
    else:
        nombre_nuevo = nombre_modelo
    if nombre_nuevo and (
        nombre_completo(nombre_nuevo) or not nombre_completo(previos["nombre"])
    ):
        datos["nombre"] = nombre_nuevo
    else:
        datos["nombre"] = previos["nombre"]

    telefono_nuevo = telefono_valido(extraido.get("telefono"))
    correo_nuevo = correo_valido(extraido.get("correo"))
    if pendiente == "contacto" and not no_sabe:
        telefono_nuevo = telefono_nuevo or telefono_valido(texto_usuario)
        correo_nuevo = correo_nuevo or correo_valido(texto_usuario)
    datos["telefono"] = telefono_nuevo or previos["telefono"]
    datos["correo"] = correo_nuevo or previos["correo"]

    ubicacion_nueva = texto_limitado(extraido.get("ubicacion"), 300)
    if pendiente == "ubicacion" and not no_sabe:
        ubicacion_nueva = ubicacion_nueva or texto_limitado(texto_usuario, 300)
    if ubicacion_nueva:
        ubicacion_nueva = ubicacion_nueva.strip(" .,;")
    datos["ubicacion"] = ubicacion_nueva or previos["ubicacion"]

    for campo, normalizador in (
        ("afectados", valor_contexto),
        ("desde_cuando", valor_contexto),
        ("grupos_vulnerables", valor_contexto),
        ("solicitud", valor_contexto),
    ):
        valor_extraido = extraido.get(campo)
        valor = None if es_no_sabe(valor_extraido or "") else normalizador(valor_extraido)
        if pendiente == campo and not no_sabe:
            valor = normalizador(texto_usuario) or valor
        datos[campo] = valor or previos[campo]

    for campo, normalizador in (
        ("bloqueo", bloqueo_contexto_valido),
        ("riesgo", riesgo_valido),
    ):
        valor = normalizador(extraido.get(campo))
        if pendiente == campo and not no_sabe:
            valor = normalizador(texto_usuario) or valor
        if not valor and campo == "riesgo":
            valor = inferir_riesgo(texto_usuario)
        if not valor and campo == "bloqueo":
            valor = inferir_bloqueo(texto_usuario)
        datos[campo] = valor or previos[campo]

    if not datos.get("afectados"):
        datos["afectados"] = extraer_afectados_texto(texto_usuario)
    if not datos.get("grupos_vulnerables"):
        datos["grupos_vulnerables"] = extraer_grupos_vulnerables_texto(
            texto_usuario
        )
    if not datos.get("desde_cuando"):
        fecha = normalizar_fecha_inicio(texto_usuario)
        if fecha != "no precisado":
            datos["desde_cuando"] = fecha
    if not datos.get("bloqueo"):
        datos["bloqueo"] = inferir_bloqueo(texto_usuario)

    if (
        pendiente != "solicitud"
        and not solicitud_explicita(texto_usuario)
    ):
        datos["solicitud"] = previos["solicitud"]
    if not datos.get("solicitud"):
        datos["solicitud"] = extraer_solicitud_texto(texto_usuario)

    if pendiente == "otros":
        if es_respuesta_si(texto_usuario):
            datos["otros_confirmado"] = True
        elif es_respuesta_no(texto_usuario):
            datos["otros_confirmado"] = False
    if pendiente == "confirmacion":
        if es_respuesta_si(texto_usuario):
            datos["confirmado"] = True
        elif es_respuesta_no(texto_usuario):
            datos["confirmado"] = False

    if pendiente == "problema_principal":
        if texto_usuario.strip():
            datos["hechos"] = [texto_usuario.strip()]
            datos["multiples_problemas"] = False
    else:
        nuevos = extraido.get("hechos")
        if not isinstance(nuevos, list):
            nuevos = []
        agregar_texto = bool(
            (pendiente == "descripcion" and not no_sabe)
            or (
                not previos.get("hechos")
                and not nuevos
                and pendiente is None
                and es_relato(texto_usuario)
            )
        )
        datos["hechos"] = unir_hechos(
            previos.get("hechos"), nuevos, texto_usuario, agregar_texto
        )
        datos["multiples_problemas"] = bool(
            extraido.get("multiples_problemas") or previos.get("multiples_problemas")
        )

    datos["intencion"] = (
        opcion_permitida(extraido.get("intencion"), INTENCIONES)
        or previos.get("intencion")
        or "reporte"
    )
    datos["alerta_seguridad"] = bool(
        previos.get("alerta_seguridad") or cable_alta_tension
    )
    if pendiente == "correccion" or datos.get("intencion") == "correccion":
        datos["confirmado"] = False
    datos["emergencia"] = False
    datos["fuera_de_alcance"] = False
    return datos


def actualizar_pendientes(
    datos: dict, previos: dict, texto_usuario: str
) -> dict:
    """Actualiza intentos y cierra o mantiene la pregunta pendiente."""
    pendiente = previos.get("pregunta_pendiente")
    if not pendiente:
        return datos

    datos["pregunta_pendiente"] = None
    preguntados = list(datos.get("campos_preguntados") or [])
    intentos = dict(datos.get("intentos") or {})

    if pendiente == "contacto":
        if pendiente not in preguntados:
            preguntados.append(pendiente)
        datos["campos_preguntados"] = preguntados
        return datos

    if pendiente == "correccion":
        if pendiente not in preguntados:
            preguntados.append(pendiente)
        datos["campos_preguntados"] = preguntados
        return datos

    if pendiente == "otros":
        if datos.get("otros_confirmado"):
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
            return datos
        if es_respuesta_no(texto_usuario):
            datos["estado_flujo"] = "fuera_de_alcance"
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
            return datos
        intentos[pendiente] = intentos.get(pendiente, 0) + 1
        datos["intentos"] = intentos
        if intentos[pendiente] >= 2:
            datos["estado_flujo"] = "fuera_de_alcance"
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
        else:
            datos["pregunta_pendiente"] = pendiente
        return datos

    if pendiente == "confirmacion":
        if datos.get("confirmado"):
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
            return datos
        if es_respuesta_no(texto_usuario):
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
            datos["pregunta_pendiente"] = "correccion"
            return datos
        intentos[pendiente] = intentos.get(pendiente, 0) + 1
        datos["intentos"] = intentos
        if intentos[pendiente] >= 2:
            datos["pregunta_pendiente"] = "correccion"
        else:
            datos["pregunta_pendiente"] = pendiente
        return datos

    if campo_satisfecho(pendiente, datos):
        if pendiente not in preguntados:
            preguntados.append(pendiente)
        datos["campos_preguntados"] = preguntados
        return datos

    intentos[pendiente] = intentos.get(pendiente, 0) + 1
    datos["intentos"] = intentos
    limite = LIMITES_INTENTOS.get(pendiente, 2)

    if intentos[pendiente] >= limite:
        if pendiente == "riesgo":
            datos["riesgo"] = "no_determinado"
        elif pendiente == "bloqueo":
            datos["bloqueo"] = "no precisado"
        elif pendiente in ("desde_cuando", "afectados", "grupos_vulnerables", "solicitud", "ubicacion"):
            datos[pendiente] = "no precisado"
        elif pendiente in ("cedula", "nombre"):
            # El dato es obligatorio, pero un intento inválido no debe cerrar
            # el reporte: se reinicia el contador y se vuelve a preguntar.
            intentos[pendiente] = 0
            datos["pregunta_pendiente"] = pendiente
            if pendiente not in preguntados:
                preguntados.append(pendiente)
            datos["campos_preguntados"] = preguntados
            return datos
        elif pendiente == "descripcion":
            if intentos[pendiente] >= 3:
                datos["estado_flujo"] = "cancelado"
            else:
                datos["pregunta_pendiente"] = pendiente
                return datos
        elif pendiente == "mapa":
            datos["pregunta_pendiente"] = pendiente
            return datos
        elif pendiente == "problema_principal":
            datos["pregunta_pendiente"] = pendiente
            return datos
        if pendiente not in preguntados:
            preguntados.append(pendiente)
        datos["campos_preguntados"] = preguntados
        return datos

    datos["pregunta_pendiente"] = pendiente
    return datos


def siguiente_pregunta(datos: dict, catalogo: dict) -> tuple[str, str] | None:
    """Elige una sola pregunta, en orden natural y sin campos técnicos."""
    if datos.get("estado_flujo") in (
        "cancelado",
        "derivado_emergencia",
        "fuera_de_alcance",
        "guardado",
    ):
        return None

    pendiente = datos.get("pregunta_pendiente")
    if pendiente:
        intento = int((datos.get("intentos") or {}).get(pendiente, 0))
        if pendiente == "cedula":
            texto = (
                "Para registrar el reporte necesito tu cédula. ¿Me la compartes, por favor?"
                if intento == 0
                else "La cédula es necesaria para registrar el reporte. ¿Me la escribes de nuevo?"
            )
            return pendiente, texto
        if pendiente == "nombre":
            texto = (
                "¿Cuál es tu nombre completo?"
                if intento == 0
                else "¿Me confirmas tu nombre completo, por favor?"
            )
            return pendiente, texto
        if pendiente == "ubicacion":
            texto = (
                "¿Dónde ocurre? Puedes darme una calle, un sector o una referencia."
                if intento == 0
                else "Si no sabes la dirección exacta, dime una referencia: un parque, una tienda o el sector."
            )
            return pendiente, texto
        if pendiente == "mapa":
            return (
                pendiente,
                "Para ubicarlo bien, toca el punto exacto en el mapa o usa el botón de GPS.",
            )
        if pendiente == "desde_cuando":
            texto = (
                "¿Desde cuándo ocurre? Si no recuerdas, dime si fue hoy, ayer o esta semana."
                if intento == 0
                else "¿Empezó hoy, ayer, esta semana o hace más tiempo?"
            )
            return pendiente, texto
        if pendiente == "afectados":
            texto = (
                "¿A cuántas personas, viviendas o vehículos afecta?"
                if intento == 0
                else "¿Es solo tu casa o también hay vecinos afectados?"
            )
            return pendiente, texto
        if pendiente == "grupos_vulnerables":
            texto = (
                "¿Hay niños, adultos mayores, personas con discapacidad o embarazadas cerca?"
                if intento == 0
                else "¿Hay niños, adultos mayores o personas con movilidad reducida en el lugar?"
            )
            return pendiente, texto
        if pendiente == "riesgo":
            return pendiente, pregunta_riesgo(datos, intento)
        if pendiente == "bloqueo":
            texto = (
                "¿El problema impide el paso de vehículos o personas?"
                if intento == 0
                else "¿Se puede pasar por la calle o está cerrada?"
            )
            return pendiente, texto
        if pendiente == "solicitud":
            texto = (
                "¿Qué te gustaría que haga el municipio con este problema?"
                if intento == 0
                else "¿Necesitas que lo revisen, lo reparen, lo limpien o intervengan de otra forma?"
            )
            return pendiente, texto
        if pendiente == "contacto":
            return (
                pendiente,
                "Si quieres, déjame un teléfono o correo para que el municipio pueda contactarte. Si no, dime 'no'.",
            )
        if pendiente == "otros":
            return (
                pendiente,
                "No encuentro una opción exacta para esto. ¿Quieres que lo registre igual para que el municipio lo revise?",
            )
        if pendiente == "confirmacion":
            return pendiente, resumen_confirmacion(datos)
        if pendiente == "problema_principal":
            return (
                pendiente,
                "Veo que hay más de un problema. ¿Cuál quieres registrar primero?",
            )
        if pendiente == "correccion":
            return pendiente, "Entiendo. ¿Qué dato quieres corregir?"
        if pendiente == "descripcion":
            return (
                pendiente,
                "Para entenderlo mejor, ¿me cuentas un poco más de lo que está pasando?",
            )
        return pendiente, "¿Me das un poco más de detalle, por favor?"

    if datos.get("multiples_problemas"):
        return (
            "problema_principal",
            "Veo que hay más de un problema. ¿Cuál quieres registrar primero?",
        )
    if not datos.get("hechos"):
        return "descripcion", "Cuéntame qué está pasando, con tus palabras."
    if redactar_descripcion(datos) is None:
        return "descripcion", "Cuéntame un poco más del problema para poder describirlo."
    if not datos.get("ubicacion"):
        return "ubicacion", "¿Dónde ocurre? Puedes darme una calle, un sector o una referencia."
    if not en_riobamba(datos.get("latitud"), datos.get("longitud")):
        return "mapa", "Para ubicarlo bien, toca el punto exacto en el mapa o usa el botón de GPS."
    if not datos.get("desde_cuando"):
        return "desde_cuando", "¿Desde cuándo ocurre? Si no recuerdas, dime si fue hoy, ayer o esta semana."
    if not datos.get("afectados"):
        return "afectados", "¿A cuántas personas, viviendas o vehículos afecta?"
    if not datos.get("grupos_vulnerables"):
        return "grupos_vulnerables", "¿Hay niños, adultos mayores, personas con discapacidad o embarazadas cerca?"
    if datos.get("riesgo") not in ("si", "no", "no_determinado"):
        return "riesgo", pregunta_riesgo(datos)
    if datos.get("bloqueo") not in ("si", "no", "no precisado"):
        return "bloqueo", "¿El problema impide el paso de vehículos o personas?"
    if not datos.get("solicitud"):
        return "solicitud", "¿Qué te gustaría que haga el municipio con este problema?"
    if not datos.get("cedula"):
        return "cedula", "Para registrar el reporte necesito tu cédula. ¿Me la compartes, por favor?"
    if not nombre_completo(datos.get("nombre")):
        return "nombre", "¿Cuál es tu nombre completo?"

    if (
        not datos.get("telefono")
        and not datos.get("correo")
        and "contacto" not in (datos.get("campos_preguntados") or [])
    ):
        return (
            "contacto",
            "¿Me dejas un teléfono o correo de contacto? Si prefieres, dime 'no'.",
        )

    if datos.get("subcategoria") == "Otros" and not datos.get("otros_confirmado"):
        return "otros", "No encuentro una opción exacta para esto. ¿Quieres que lo registre igual para que el municipio lo revise?"

    if not datos.get("subcategoria"):
        intentos_clasificacion = int((datos.get("intentos") or {}).get("clasificacion", 0))
        if intentos_clasificacion >= 2:
            return "otros", "No logro entender del todo el problema con lo que me contaste. ¿Quieres que lo registre para revisión?"
        return "descripcion", "Para entenderlo mejor, ¿qué es lo que más te preocupa del problema?"

    if requiere_confirmacion(datos) and not datos.get("confirmado"):
        return "confirmacion", resumen_confirmacion(datos)

    return None


def requiere_confirmacion(datos: dict) -> bool:
    """Confirma solo ante baja confianza, ambigüedad u 'Otros'."""
    if datos.get("subcategoria") == "Otros":
        return not bool(datos.get("otros_confirmado"))
    if datos.get("confianza_clasificacion") == "baja":
        return True
    return bool(datos.get("requiere_aclaracion"))


def datos_obligatorios_faltantes(datos: dict) -> list[str]:
    """Datos que impiden guardar, sin pedir campos técnicos al ciudadano."""
    faltantes = []
    if not datos.get("cedula"):
        faltantes.append("cedula")
    if not nombre_completo(datos.get("nombre")):
        faltantes.append("nombre")
    if (
        not datos.get("telefono")
        and not datos.get("correo")
        and "contacto" not in (datos.get("campos_preguntados") or [])
    ):
        faltantes.append("contacto")
    if not datos.get("ubicacion"):
        faltantes.append("ubicacion")
    if not en_riobamba(datos.get("latitud"), datos.get("longitud")):
        faltantes.append("mapa")
    if not datos.get("hechos"):
        faltantes.append("descripcion")
    for campo in ("desde_cuando", "afectados", "grupos_vulnerables", "solicitud"):
        if not datos.get(campo):
            faltantes.append(campo)
    if datos.get("riesgo") not in ("si", "no", "no_determinado"):
        faltantes.append("riesgo")
    if datos.get("bloqueo") not in ("si", "no", "no precisado"):
        faltantes.append("bloqueo")
    if not datos.get("subcategoria"):
        faltantes.append("clasificacion")
    if datos.get("multiples_problemas"):
        faltantes.append("problema_principal")
    if not datos.get("urgencia"):
        faltantes.append("urgencia")
    if datos.get("subcategoria") == "Otros" and not datos.get("otros_confirmado"):
        faltantes.append("otros")
    if requiere_confirmacion(datos) and not datos.get("confirmado"):
        faltantes.append("confirmacion")
    if not descripcion_util(datos.get("descripcion")):
        faltantes.append("descripcion_util")
    return faltantes


def puede_guardar(datos: dict) -> tuple[bool, str]:
    """Compuerta final de guardado."""
    if datos.get("emergencia"):
        return False, "emergencia"
    if datos.get("fuera_de_alcance"):
        return False, "fuera_de_alcance"
    if datos.get("estado_flujo") in ("cancelado", "derivado_emergencia", "fuera_de_alcance"):
        return False, "flujo_detenido"
    faltantes = datos_obligatorios_faltantes(datos)
    if faltantes:
        return False, ",".join(faltantes)
    return True, "listo"


MENSAJE_EMERGENCIA = (
    "Esto suena a una emergencia. Llama ahora al 911 (ECU 911) y sigue las "
    "indicaciones de la operadora. Si hay personas heridas, no las muevas salvo "
    "que estén en peligro inmediato. No puedo gestionar una emergencia por este chat."
)

MENSAJE_CABLE = (
    "Un cable de alta tensión caído es peligroso: no lo toques, mantén distancia "
    "y llama al 911 (ECU 911) ahora. Mientras tanto, puedo dejar constancia del "
    "problema para el municipio."
)

MENSAJE_FUERA_ALCANCE = (
    "Este canal registra problemas urbanos y ambientales de competencia municipal "
    "(agua, vías, alumbrado, residuos, contaminación, áreas verdes, animales, "
    "espacio público y riesgos). No puedo registrar deudas, trámites, temas médicos, "
    "judiciales o denuncias personales. Si tienes un problema de esos, cuéntamelo "
    "con otras palabras."
)


def detectar_emergencia(texto: str) -> str | None:
    """Detecta emergencias reales y el caso especial de cable de alta tensión."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return None

    # Quitar negaciones explícitas para no convertir "no hay heridos" en alerta.
    normalizado = re.sub(
        r"\b(?:no hay|sin|ningun|ninguna|nadie)\s+"
        r"(?:(?:una|alguna|ninguna|ningun|nadie)\s+)?"
        r"(?:(?:personas?)\s+)?(?:herid[oa]s?|atrapad[oa]s?)\b",
        " ",
        normalizado,
    )
    normalizado = re.sub(
        r"\b(?:no hay|sin)\s+(?:fuego|llamas|gas)\b", " ", normalizado
    )
    normalizado = re.sub(
        r"\b(?:no hay|sin)\s+cables?\s+(?:caidos?|de alta tension)\b",
        " ",
        normalizado,
    )
    normalizado = re.sub(
        r"\bno (?:es|fue|hay) (?:un |una )?"
        r"(?:asalto|robo|violencia|incendio|explosion|fuga de gas|"
        r"persona herida|herido|herida)\b",
        " ",
        normalizado,
    )
    for negada in (
        "no hay heridos",
        "no hay heridas",
        "no hay personas heridas",
        "no hay una persona herida",
        "sin heridos",
        "sin heridas",
        "nadie herido",
        "nadie herida",
        "no hay personas atrapadas",
        "no hay atrapados",
        "no hay atrapadas",
        "no hay fuego",
        "no hay llamas",
        "no hay gas",
        "no hay cable de alta tension",
        "no hay cables caidos",
    ):
        normalizado = normalizado.replace(negada, " ")

    cable = any(
        frase in normalizado
        for frase in (
            "cable de alta tension",
            "cable electrico caido",
            "cable de luz caido",
            "cable del poste en el suelo",
        )
    )

    emergencia = any(
        frase in normalizado
        for frase in (
            "asalto",
            "asalto a mano armada",
            "robo a mano armada",
            "me estan asaltando",
            "violencia",
            "agresion",
            "disparo",
            "disparos",
            "cuchillo",
            "punalada",
            "herido",
            "herida",
            "sangrando",
            "sangre",
            "no respira",
            "inconsciente",
            "atrapado",
            "atrapada",
            "no puede salir",
            "incendio",
            "se esta quemando",
            "hay fuego",
            "fuego en",
            "llamas",
            "explosion",
            "fuga de gas",
            "olor a gas",
            "gas lp",
            "derrumbe con personas",
            "accidente con heridos",
            "persona herida",
            "personas heridas",
        )
    )
    if re.search(r"\b(?:arma|armas)\b", normalizado):
        emergencia = True
    if emergencia:
        return "emergencia"
    if cable:
        return "cable_alta_tension"
    return None


def detectar_fuera_de_alcance(texto: str) -> bool:
    """Detecta temas que no corresponden al alcance municipal del chat."""
    normalizado = normalizar_texto(texto or "")
    if not normalizado:
        return False
    frases = (
        "me debe dinero",
        "deuda",
        "prestamo",
        "demanda judicial",
        "me puso una demanda",
        "juicio",
        "abogado",
        "pension alimenticia",
        "cita medica",
        "turno medico",
        "medicina",
        "receta",
        "tramite",
        "pasaporte",
        "licencia de conducir",
        "registro civil",
        "impuesto",
        "predial",
        "denuncia policial",
        "problema familiar",
        "estafa",
    )
    return any(frase in normalizado for frase in frases)


def mensaje_cierre(
    reporte_id: int, datos: dict, codigo_seguimiento: str
) -> str:
    """Cierre veraz con el código público de seguimiento."""
    mensaje = (
        f"Reporte registrado con el número #{reporte_id}. "
        f"Tu código de seguimiento es {codigo_seguimiento}. "
        "Guárdalo: lo necesitarás para consultar el avance de tu reporte "
        "en el portal público de transparencia. "
        "El equipo municipal lo revisará."
    )
    if datos.get("telefono") or datos.get("correo"):
        mensaje += (
            " Si necesita más información, podrá contactarte por el teléfono o "
            "correo que dejaste."
        )
    else:
        mensaje += " Guarda el código para dar seguimiento."
    if datos.get("alerta_seguridad"):
        mensaje = MENSAJE_CABLE + "\n\n" + mensaje
    return mensaje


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
            and "Reporte registrado" in messages[i].content
        ):
            return messages[i + 1 :]
    return messages


def ultimo_mensaje_usuario(messages: list[Message]) -> str:
    """Devuelve el último texto del ciudadano o cadena vacía."""
    return next(
        (m.content for m in reversed(messages) if m.role == "user"), ""
    )


def mensaje_cancelado(datos: dict) -> str:
    """Explica por qué no se puede continuar sin identificación."""
    if not datos.get("cedula"):
        return (
            "Sin una cédula válida no puedo registrar el reporte. Escribe una "
            "cédula válida o usa Nuevo reporte para reiniciar."
        )
    if not nombre_completo(datos.get("nombre")):
        return (
            "Sin tu nombre completo no puedo registrar el reporte. Escribe tu "
            "nombre completo o usa Nuevo reporte para reiniciar."
        )
    return (
        "No puedo continuar con este reporte. Si quieres empezar de nuevo, "
        "usa Nuevo reporte."
    )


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


CLAVES_RESPUESTA = {
    "mapa": ("mapa", "gps", "punto", "marcar", "ubica"),
    "ubicacion": ("donde", "calle", "sector", "referencia", "lugar", "ubica"),
    "desde_cuando": ("desde", "cuando", "empezo", "inicio", "hoy", "ayer", "semana"),
    "afectados": (
        "cuantas",
        "cuantos",
        "afecta",
        "personas",
        "viviendas",
        "vehiculos",
        "vecinos",
        "familias",
    ),
    "grupos_vulnerables": (
        "ninos",
        "adultos",
        "mayores",
        "discapacidad",
        "embarazadas",
        "vulnerables",
    ),
    "riesgo": (
        "herido",
        "herida",
        "atrapado",
        "peligro",
        "cables",
        "agua",
        "fuego",
        "cayo",
        "vehiculo",
        "persona",
    ),
    "bloqueo": ("paso", "bloquea", "cerrada", "pasar", "vehiculos", "personas"),
    "solicitud": (
        "solicita",
        "revisen",
        "reparen",
        "limpien",
        "necesitas",
        "municipio",
        "gustaria",
    ),
    "cedula": ("cedula", "documento", "identificacion"),
    "nombre": ("nombre", "llamas", "apellido"),
    "otros": ("registre", "revision", "opcion", "municipio", "revisar"),
    "confirmacion": ("registrar", "correcto", "esta bien", "confirmas", "resumen"),
    "problema_principal": ("problema", "cual", "primero"),
    "correccion": ("corregir", "dato", "cambiar"),
    "descripcion": ("pasa", "ocurre", "cuentame", "detalle", "problema", "preocupa"),
}


def _similitud_ultimo_usuario(texto: str, messages: list[Message]) -> float:
    ultimo_usuario = next(
        (m.content for m in reversed(messages) if m.role == "user"), ""
    )
    tokens_usuario = _tokens_texto(ultimo_usuario)
    if len(tokens_usuario) < 4:
        return 0.0
    tokens_respuesta = _tokens_texto(texto)
    return len(tokens_respuesta & tokens_usuario) / len(tokens_usuario)


def validar_respuesta(
    respuesta: str,
    pregunta: str,
    messages: list[Message],
    campo: str | None = None,
) -> bool:
    """Impide respuestas técnicas, largas, repetidas o con promesas falsas."""
    texto = texto_limpio(respuesta)
    if not texto:
        return False
    if len(texto) > 350:
        return False
    if "?" not in texto:
        return False
    if texto.count("?") > 2:
        return False
    normalizado = normalizar_texto(texto)
    if normalizado.startswith("entiendo"):
        return False
    if _similitud_ultimo_usuario(texto, messages) > 0.65:
        return False
    prohibidas = (
        "categoria",
        "subcategoria",
        "catalogo",
        "urgencia",
        "riesgo",
        "nivel de urgencia",
        "nivel de riesgo",
        "baja media o alta",
        "reporte registrado",
        "ya quedo registrado",
        "ya esta en mi sistema",
        "ya esta registrado",
        "ya lo guarde",
        "ya lo registre",
        "lo he registrado",
        "te avisaremos",
        "te contactaremos",
    )
    if any(frase in normalizado for frase in prohibidas):
        return False
    if campo and campo in CLAVES_RESPUESTA:
        if not any(clave in normalizado for clave in CLAVES_RESPUESTA[campo]):
            return False
    if es_repeticion(texto, messages):
        return False
    return bool(pregunta)


async def generar_respuesta_natural(
    model: str,
    messages: list[Message],
    datos: dict,
    pregunta: str,
    campo: str | None = None,
) -> str | None:
    """Reformula una sola pregunta ya elegida por el backend."""
    system = (
        RESPUESTA_PROMPT
        + "\nPregunta seleccionada por el sistema: "
        + pregunta
        + "\nContexto ya recogido: "
        + json.dumps(
            {
                "hechos": datos.get("hechos"),
                "ubicacion": datos.get("ubicacion"),
                "desde_cuando": datos.get("desde_cuando"),
                "afectados": datos.get("afectados"),
                "pregunta_pendiente": datos.get("pregunta_pendiente"),
            },
            ensure_ascii=False,
        )
        + "."
    )
    payload = {
        "model": model,
        "messages": [{"role": "system", "content": system}]
        + [m.model_dump() for m in messages[-12:]],
        "stream": False,
        "options": {"temperature": 0.35, "num_predict": 120},
    }
    try:
        async with httpx.AsyncClient(timeout=120) as client:
            response = await client.post(OLLAMA_URL, json=payload)
            response.raise_for_status()
            natural = texto_limpio(response.json()["message"]["content"])
    except (httpx.HTTPError, KeyError, TypeError, ValueError):
        return None
    if natural and validar_respuesta(natural, pregunta, messages, campo):
        return natural
    return None


def generar_codigo_seguimiento() -> str:
    """Genera un código público de 10 caracteres con formato XXXXX-XXXXX."""
    caracteres = "".join(
        secrets.choice(ALFABETO_CODIGO) for _ in range(LARGO_CODIGO)
    )
    return f"{caracteres[:5]}-{caracteres[5:]}"


def guardar_reporte(
    datos: dict,
    subcategoria_id: int,
    adjunto_token: str | None = None,
) -> tuple[int, str]:
    """Reutiliza o crea el ciudadano y crea el reporte con código público."""
    if not datos.get("cedula"):
        raise ValueError("La cédula es obligatoria para guardar el reporte")

    for _ in range(5):
        codigo = generar_codigo_seguimiento()
        try:
            with conectar() as conn:
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(
                            "SELECT id FROM ciudadanos WHERE cedula = %s LIMIT 1",
                            (datos["cedula"],),
                        )
                        fila = cur.fetchone()

                        if fila:
                            ciudadano_id = fila[0]
                            cur.execute(
                                """
                                UPDATE ciudadanos
                                SET nombre = %s,
                                    telefono = COALESCE(telefono, %s),
                                    correo = COALESCE(correo, %s)
                                WHERE id = %s
                                """,
                                (
                                    datos["nombre"],
                                    datos.get("telefono"),
                                    datos.get("correo"),
                                    ciudadano_id,
                                ),
                            )
                        else:
                            cur.execute(
                                """
                                INSERT INTO ciudadanos
                                    (cedula, nombre, telefono, correo)
                                VALUES (%s, %s, %s, %s)
                                RETURNING id
                                """,
                                (
                                    datos["cedula"],
                                    datos["nombre"],
                                    datos.get("telefono"),
                                    datos.get("correo"),
                                ),
                            )
                            ciudadano_id = cur.fetchone()[0]

                        cur.execute(
                            """
                            INSERT INTO reportes
                                (ciudadano_id, subcategoria_id,
                                 codigo_seguimiento, ubicacion, latitud,
                                 longitud, urgencia, descripcion)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                            RETURNING id
                            """,
                            (
                                ciudadano_id,
                                subcategoria_id,
                                codigo,
                                datos["ubicacion"],
                                datos["latitud"],
                                datos["longitud"],
                                datos["urgencia"],
                                datos["descripcion"],
                            ),
                        )
                        reporte_id = cur.fetchone()[0]
                        if adjunto_token:
                            cur.execute(
                                """
                                UPDATE reportes_adjuntos
                                   SET reporte_id = %s,
                                       estado = 'vinculada',
                                       expira_en = NULL
                                 WHERE token = %s
                                   AND reporte_id IS NULL
                                   AND estado = 'aceptada'
                                """,
                                (reporte_id, adjunto_token),
                            )
                        return reporte_id, codigo
        except psycopg.errors.UniqueViolation as error:
            restriccion = getattr(error.diag, "constraint_name", "") or ""
            if "codigo_seguimiento" not in restriccion:
                raise

    raise psycopg.Error(
        "No se pudo generar un código de seguimiento único"
    )


def hash_password(password: str) -> str:
    """Hash PBKDF2-SHA256 con sal aleatoria; nunca se guarda la contraseña."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        HASH_ITERACIONES,
    )
    return f"pbkdf2_sha256${HASH_ITERACIONES}${salt}${digest.hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        algoritmo, iteraciones, salt, esperado = stored.split("$")
        if algoritmo != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt),
            int(iteraciones),
        )
    except (AttributeError, TypeError, ValueError):
        return False
    return hmac.compare_digest(digest.hex(), esperado)


def _limpiar_tokens_cuenta() -> None:
    ahora = time.monotonic()
    for token in list(CUENTA_TOKENS):
        if CUENTA_TOKENS[token]["expira"] <= ahora:
            CUENTA_TOKENS.pop(token, None)


def crear_token_cuenta(ciudadano: dict) -> str:
    token = secrets.token_urlsafe(32)
    with CUENTA_LOCK:
        _limpiar_tokens_cuenta()
        CUENTA_TOKENS[token] = {
            **ciudadano,
            "expira": time.monotonic() + CUENTA_TOKEN_TTL,
        }
    return token


def cuenta_actual(token: str | None) -> dict | None:
    if not token:
        return None
    with CUENTA_LOCK:
        cuenta = CUENTA_TOKENS.get(token)
        if not cuenta or cuenta["expira"] <= time.monotonic():
            CUENTA_TOKENS.pop(token, None)
            return None
        cuenta["expira"] = time.monotonic() + CUENTA_TOKEN_TTL
        return dict(cuenta)


@app.post("/api/cuenta/crear")
def crear_cuenta(body: CuentaRequest):
    """Crea la cuenta opcional de un ciudadano ya registrado por cédula."""
    cedula = cedula_valida(body.cedula)
    if not cedula:
        raise HTTPException(status_code=400, detail="Cédula inválida")
    if len(body.password or "") < 8:
        raise HTTPException(
            status_code=400,
            detail="La contraseña debe tener al menos 8 caracteres",
        )

    try:
        with conectar() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT id, nombre, cedula, telefono, correo, password_hash "
                        "FROM ciudadanos WHERE cedula = %s LIMIT 1",
                        (cedula,),
                    )
                    fila = cur.fetchone()
                    if not fila:
                        raise HTTPException(
                            status_code=404,
                            detail=(
                                "No encontramos un ciudadano con esa cédula. "
                                "Primero registra un reporte."
                            ),
                        )
                    if fila[5]:
                        raise HTTPException(
                            status_code=409,
                            detail="Ya existe una cuenta con esa cédula. Inicia sesión.",
                        )
                    cur.execute(
                        "UPDATE ciudadanos SET password_hash = %s WHERE id = %s",
                        (hash_password(body.password), fila[0]),
                    )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    except psycopg.Error:
        raise HTTPException(
            status_code=500, detail="No se pudo crear la cuenta ciudadana"
        )

    ciudadano = {
        "id": fila[0],
        "nombre": fila[1],
        "cedula": fila[2],
        "telefono": fila[3],
        "correo": fila[4],
    }
    return {
        "ok": True,
        "token": crear_token_cuenta(ciudadano),
        "ciudadano": ciudadano,
    }


@app.post("/api/cuenta/login")
def login_cuenta(body: CuentaRequest):
    """Login de cuenta ciudadana por cédula y contraseña."""
    cedula = cedula_valida(body.cedula)
    if not cedula:
        raise HTTPException(status_code=401, detail="Cédula o contraseña incorrectos")
    try:
        with conectar() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT id, nombre, cedula, telefono, correo, password_hash "
                    "FROM ciudadanos WHERE cedula = %s LIMIT 1",
                    (cedula,),
                )
                fila = cur.fetchone()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    if not fila or not verify_password(body.password, fila[5]):
        raise HTTPException(status_code=401, detail="Cédula o contraseña incorrectos")

    ciudadano = {
        "id": fila[0],
        "nombre": fila[1],
        "cedula": fila[2],
        "telefono": fila[3],
        "correo": fila[4],
    }
    return {
        "ok": True,
        "token": crear_token_cuenta(ciudadano),
        "ciudadano": ciudadano,
    }


@app.post("/api/cuenta/logout")
def logout_cuenta(
    x_cuenta_token: str | None = Header(default=None, alias="X-Cuenta-Token"),
):
    with CUENTA_LOCK:
        CUENTA_TOKENS.pop(x_cuenta_token or "", None)
    return {"ok": True}


@app.get("/api/cuenta/reportes")
def reportes_cuenta(
    x_cuenta_token: str | None = Header(default=None, alias="X-Cuenta-Token"),
):
    """Reportes del ciudadano autenticado; solo lectura y datos propios."""
    cuenta = cuenta_actual(x_cuenta_token)
    if not cuenta:
        raise HTTPException(status_code=401, detail="Sesión no válida o expirada")

    try:
        with conectar() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT r.codigo_seguimiento, cat.nombre, sub.nombre,
                           r.ubicacion, r.urgencia, r.descripcion, r.estado,
                           to_char(r.creado_en, 'YYYY-MM-DD HH24:MI')
                    FROM reportes r
                    JOIN subcategorias sub ON sub.id = r.subcategoria_id
                    JOIN categorias cat ON cat.id = sub.categoria_id
                    WHERE r.ciudadano_id = %s
                    ORDER BY r.creado_en DESC
                    """,
                    (cuenta["id"],),
                )
                filas = cur.fetchall()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    reportes = [
        {
            "codigo_seguimiento": fila[0],
            "categoria": fila[1],
            "subcategoria": fila[2],
            "ubicacion": fila[3],
            "urgencia": fila[4],
            "descripcion": fila[5],
            "estado": fila[6],
            "creado_en": fila[7],
            "fecha": fila[7],
        }
        for fila in filas
    ]
    return {
        "ciudadano": {
            "id": cuenta["id"],
            "nombre": cuenta["nombre"],
            "cedula": cuenta["cedula"],
            "telefono": cuenta.get("telefono"),
            "correo": cuenta.get("correo"),
        },
        "reportes": reportes,
    }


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


def _formato_audio_valido(contenedor: str, codec: str) -> bool:
    """Acepta WebM/OGG con Opus y MP4/M4A con AAC, por contenido."""
    formatos = set((contenedor or "").lower().replace(" ", "").split(","))
    codec = (codec or "").lower()
    if codec == "opus":
        return bool(formatos & {"webm", "matroska", "ogg"})
    if codec in {"aac", "mp4a"}:
        return bool(formatos & {"mp4", "mov", "m4a"})
    return False


def _validar_duracion(duracion: float) -> None:
    if not (AUDIO_MIN_SEGUNDOS <= duracion <= AUDIO_MAX_SEGUNDOS):
        raise AudioDuracionInvalida


def _guardar_temporal(data: bytes) -> Path:
    """Escribe el audio en un temporal que el llamador debe eliminar."""
    with tempfile.NamedTemporaryFile(
        prefix=AUDIO_TEMP_PREFIX, suffix=".audio", delete=False
    ) as temporal:
        temporal.write(data)
        return Path(temporal.name)


def _decodificar_audio(ruta: Path):
    """Decodifica el contenido con PyAV a un array float32 de 16 kHz mono."""
    try:
        import av
        import numpy as np
    except Exception as error:
        raise AudioNoDisponible from error

    try:
        with av.open(str(ruta)) as contenedor:
            if not contenedor.streams.audio:
                raise AudioFormatoInvalido
            flujo = contenedor.streams.audio[0]
            if not _formato_audio_valido(
                contenedor.format.name, flujo.codec_context.name
            ):
                raise AudioFormatoInvalido

            duracion_contenedor = (
                contenedor.duration / av.time_base
                if contenedor.duration is not None
                else None
            )
            if duracion_contenedor and duracion_contenedor > AUDIO_MAX_SEGUNDOS + 1:
                raise AudioDuracionInvalida

            remuestreador = av.AudioResampler(
                format="s16", layout="mono", rate=16000
            )
            partes = []
            total = 0
            max_muestras = int((AUDIO_MAX_SEGUNDOS + 1) * 16000)
            for frame in contenedor.decode(flujo):
                for salida in remuestreador.resample(frame):
                    parte = salida.to_ndarray().reshape(-1)
                    partes.append(parte)
                    total += len(parte)
                    if total > max_muestras:
                        raise AudioDuracionInvalida
            for salida in remuestreador.resample(None) or []:
                parte = salida.to_ndarray().reshape(-1)
                partes.append(parte)
                total += len(parte)
            if not partes or total == 0:
                raise AudioFormatoInvalido
            audio = np.concatenate(partes).astype(np.float32) / 32768.0
    except (AudioNoDisponible, AudioFormatoInvalido, AudioDuracionInvalida):
        raise
    except Exception as error:
        raise AudioFormatoInvalido from error

    duracion = len(audio) / 16000.0
    _validar_duracion(duracion)
    return audio, duracion


def _cargar_modelo_whisper():
    """Carga el modelo una sola vez; si falla, el chat de texto sigue vivo."""
    global _WHISPER_MODELO, _WHISPER_ERROR
    if _WHISPER_MODELO is not None:
        return _WHISPER_MODELO
    with _WHISPER_LOCK:
        if _WHISPER_MODELO is not None:
            return _WHISPER_MODELO
        if _WHISPER_ERROR is not None:
            raise AudioNoDisponible
        try:
            from faster_whisper import WhisperModel

            opciones = {
                "device": WHISPER_DEVICE,
                "compute_type": WHISPER_COMPUTE_TYPE,
                "cpu_threads": 4,
            }
            if WHISPER_DOWNLOAD_ROOT:
                opciones["download_root"] = WHISPER_DOWNLOAD_ROOT
            _WHISPER_MODELO = WhisperModel(WHISPER_MODELO, **opciones)
        except Exception as error:
            _WHISPER_ERROR = type(error).__name__
            raise AudioNoDisponible from error
    return _WHISPER_MODELO


def _transcribir_audio(data: bytes) -> dict:
    """Guarda un temporal, decodifica y transcribe; siempre borra el temporal."""
    ruta = _guardar_temporal(data)
    try:
        audio, duracion = _decodificar_audio(ruta)
        modelo = _cargar_modelo_whisper()
        segmentos, _info = modelo.transcribe(
            audio,
            language="es",
            vad_filter=True,
            beam_size=5,
            initial_prompt=(
                "Vocabulario local: "
                + ", ".join(VOCABULARIO_RIOBAMBA)
                + "."
            ),
            condition_on_previous_text=False,
            task="transcribe",
        )
        textos = [
            (getattr(segmento, "text", "") or "").strip()
            for segmento in segmentos
        ]
        texto = " ".join(texto for texto in textos if texto).strip()
        if not texto:
            raise AudioSinVoz
        return {"transcripcion": texto, "duracion": round(duracion, 2)}
    finally:
        try:
            ruta.unlink(missing_ok=True)
        except OSError:
            pass


def _permitir_audio(ip: str) -> bool:
    """10 audios por IP cada hora; el estado se pierde al reiniciar."""
    ahora = time.monotonic()
    with AUDIO_LOCK:
        recientes = [
            marca
            for marca in AUDIO_INTENTOS.get(ip, [])
            if ahora - marca < AUDIO_RATE_VENTANA
        ]
        if len(recientes) >= AUDIO_RATE_LIMITE:
            AUDIO_INTENTOS[ip] = recientes
            return False
        recientes.append(ahora)
        AUDIO_INTENTOS[ip] = recientes
        return True


# --- Adjuntos de imagen (Fase 2) ---


def _permitir_imagen(ip: str) -> bool:
    """10 fotos por IP cada hora; el estado se pierde al reiniciar."""
    ahora = time.monotonic()
    with IMAGEN_LOCK:
        recientes = [
            marca
            for marca in IMAGEN_INTENTOS.get(ip, [])
            if ahora - marca < IMAGEN_RATE_VENTANA
        ]
        if len(recientes) >= IMAGEN_RATE_LIMITE:
            IMAGEN_INTENTOS[ip] = recientes
            return False
        recientes.append(ahora)
        IMAGEN_INTENTOS[ip] = recientes
        return True


def _preparar_imagen(data: bytes) -> dict:
    """Valida, orienta, reduce y normaliza la foto a JPEG sin metadatos."""
    try:
        from PIL import Image, ImageOps, UnidentifiedImageError
    except Exception as error:
        raise ImagenNoDisponible from error

    if not data:
        raise ImagenFormatoInvalido

    try:
        with Image.open(io.BytesIO(data)) as original:
            formato = (original.format or "").upper()
            if formato not in IMAGEN_FORMATOS:
                raise ImagenFormatoInvalido
            if getattr(original, "is_animated", False):
                raise ImagenFormatoInvalido
            ancho, alto = original.size
            if ancho <= 0 or alto <= 0:
                raise ImagenFormatoInvalido
            if ancho * alto > IMAGEN_MAX_PIXELES:
                raise ImagenDimensionesInvalidas
            original.load()
            imagen = ImageOps.exif_transpose(original)
    except (
        ImagenNoDisponible,
        ImagenFormatoInvalido,
        ImagenDimensionesInvalidas,
    ):
        raise
    except UnidentifiedImageError as error:
        raise ImagenFormatoInvalido from error
    except Exception as error:
        raise ImagenFormatoInvalido from error

    if max(imagen.size) > IMAGEN_MAX_LADO:
        imagen.thumbnail(
            (IMAGEN_MAX_LADO, IMAGEN_MAX_LADO),
            Image.Resampling.LANCZOS,
        )

    if imagen.mode in ("RGBA", "LA") or (
        imagen.mode == "P" and "transparency" in imagen.info
    ):
        fondo = Image.new("RGB", imagen.size, (255, 255, 255))
        rgba = imagen.convert("RGBA")
        fondo.paste(rgba, mask=rgba.getchannel("A"))
        imagen = fondo
    elif imagen.mode != "RGB":
        imagen = imagen.convert("RGB")

    salida = io.BytesIO()
    imagen.save(
        salida,
        format="JPEG",
        quality=IMAGEN_CALIDAD,
        optimize=True,
    )
    contenido = salida.getvalue()
    if not contenido:
        raise ImagenFormatoInvalido

    return {
        "data": contenido,
        "mime": IMAGEN_MIME_SALIDA,
        "ancho": imagen.width,
        "alto": imagen.height,
        "tamano_bytes": len(contenido),
        "hash_sha256": hashlib.sha256(contenido).hexdigest(),
    }


def _ruta_adjunto(nombre: str | None) -> Path | None:
    """Resuelve un nombre de archivo dentro de la carpeta de adjuntos."""
    if not nombre:
        return None
    base = ADJUNTOS_DIR.resolve()
    ruta = (base / Path(nombre).name).resolve()
    if ruta.parent != base:
        return None
    return ruta


def _guardar_archivo_adjunto(token: str, contenido: bytes) -> str:
    """Escribe la foto normalizada y devuelve solo el nombre relativo."""
    ADJUNTOS_DIR.mkdir(parents=True, exist_ok=True)
    nombre = f"{token}.jpg"
    (ADJUNTOS_DIR / nombre).write_bytes(contenido)
    return nombre


def _borrar_archivo_adjunto(nombre: str | None) -> None:
    ruta = _ruta_adjunto(nombre)
    if not ruta:
        return
    try:
        ruta.unlink(missing_ok=True)
    except OSError:
        pass


def _insertar_adjunto(token: str, nombre: str, datos: dict) -> int:
    """Registra la foto temporal; la visión se ejecuta después, en /chat."""
    expira = datetime.now() + timedelta(hours=ADJUNTOS_TTL_HORAS)
    with conectar() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO reportes_adjuntos
                    (token, estado, ruta, mime, tamano_bytes, ancho, alto,
                     hash_sha256, expira_en)
                VALUES (%s, 'temporal', %s, %s, %s, %s, %s, %s, %s)
                RETURNING id
                """,
                (
                    token,
                    nombre,
                    datos["mime"],
                    datos["tamano_bytes"],
                    datos["ancho"],
                    datos["alto"],
                    datos["hash_sha256"],
                    expira,
                ),
            )
            return cur.fetchone()[0]


def _cargar_adjunto(token: str | None) -> dict | None:
    """Carga una foto por su token público; nunca devuelve la ruta al cliente."""
    if not token:
        return None
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT id, token, reporte_id, estado, ruta, mime,
                       tamano_bytes, ancho, alto, hash_sha256,
                       descripcion_ia,
                       probabilidad_relacion::float8 AS probabilidad_relacion,
                       categoria_sugerida, subcategoria_sugerida,
                       contiene_rostros, contiene_placas, contiene_documento,
                       motivo_rechazo, creado_en, expira_en
                  FROM reportes_adjuntos
                 WHERE token = %s
                """,
                (token,),
            )
            return cur.fetchone()


def _evaluar_resultado_vision(resultado: VisionResultado) -> tuple[bool, str | None]:
    """Reglas deterministas de aceptación; la probabilidad no decide sola."""
    if resultado.contiene_documento:
        return False, "La imagen parece contener un documento de identidad."
    if resultado.contenido_inapropiado:
        return False, "La imagen contiene contenido inapropiado."
    if not resultado.relacionada:
        return False, "La imagen no está relacionada con el reporte."
    return True, None


def _actualizar_analisis_adjunto(
    adjunto: dict, resultado: VisionResultado
) -> bool:
    """Guarda el análisis una sola vez y elimina la foto si fue rechazada."""
    aceptada, motivo = _evaluar_resultado_vision(resultado)
    ruta_borrar = None if aceptada else adjunto.get("ruta")
    descripcion = texto_limitado(resultado.descripcion, 4000)
    if aceptada and not descripcion:
        descripcion = "Sin descripción generada."
    categoria = texto_limitado(resultado.categoria_sugerida, 50)
    subcategoria = texto_limitado(resultado.subcategoria_sugerida, 60)
    probabilidad = round(min(1.0, max(0.0, resultado.probabilidad_relacion)), 2)

    with conectar() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE reportes_adjuntos
                   SET estado = %s,
                       ruta = %s,
                       descripcion_ia = %s,
                       probabilidad_relacion = %s,
                       categoria_sugerida = %s,
                       subcategoria_sugerida = %s,
                       contiene_rostros = %s,
                       contiene_placas = %s,
                       contiene_documento = %s,
                       motivo_rechazo = %s
                 WHERE id = %s
                   AND reporte_id IS NULL
                """,
                (
                    "aceptada" if aceptada else "rechazada",
                    adjunto.get("ruta") if aceptada else None,
                    descripcion,
                    probabilidad,
                    categoria,
                    subcategoria,
                    resultado.contiene_rostros,
                    resultado.contiene_placas,
                    resultado.contiene_documento,
                    motivo,
                    adjunto["id"],
                ),
            )

    if ruta_borrar:
        _borrar_archivo_adjunto(ruta_borrar)
    return aceptada


def _eliminar_adjunto_temporal(token: str) -> str:
    """Elimina solo fotos temporales; las vinculadas a un reporte no se tocan."""
    adjunto = _cargar_adjunto(token)
    if not adjunto:
        return "no_encontrado"
    if adjunto.get("reporte_id") is not None or adjunto.get("estado") == "vinculada":
        return "vinculado"
    if adjunto.get("estado") == "eliminada":
        return "eliminado"
    if adjunto.get("estado") not in ("temporal", "aceptada", "rechazada"):
        return "no_permitido"

    with conectar() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE reportes_adjuntos
                   SET estado = 'eliminada', ruta = NULL
                 WHERE id = %s AND reporte_id IS NULL
                """,
                (adjunto["id"],),
            )
            if cur.rowcount == 0:
                return "vinculado"

    _borrar_archivo_adjunto(adjunto.get("ruta"))
    return "eliminado"


def _limpiar_adjuntos_expirados() -> None:
    """Marca y borra temporales vencidos; no toca fotos vinculadas."""
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                SELECT id, ruta
                  FROM reportes_adjuntos
                 WHERE reporte_id IS NULL
                   AND estado IN ('temporal', 'aceptada')
                   AND expira_en IS NOT NULL
                   AND expira_en < NOW()
                """
            )
            filas = cur.fetchall()
            if filas:
                cur.execute(
                    """
                    UPDATE reportes_adjuntos
                       SET estado = 'eliminada', ruta = NULL
                     WHERE id = ANY(%s)
                    """,
                    ([fila["id"] for fila in filas],),
                )

    for fila in filas:
        _borrar_archivo_adjunto(fila.get("ruta"))


def _contexto_vision(datos: dict, texto_usuario: str = "") -> dict:
    hechos = " ".join(datos.get("hechos") or []).strip()
    if not hechos:
        hechos = (datos.get("descripcion") or texto_usuario or "").strip()
    return {
        "categoria": datos.get("categoria") or "Sin clasificar",
        "subcategoria": datos.get("subcategoria") or "Sin clasificar",
        "hechos": hechos[:1200],
    }


def _vision_contexto_suficiente(datos: dict) -> bool:
    return bool(
        datos.get("subcategoria")
        and (datos.get("hechos") or datos.get("descripcion"))
    )


def _prompt_vision(contexto: dict) -> str:
    return (
        VISION_PROMPT
        + "\n\nReporte en curso:"
        + f"\n- Categoría: {contexto['categoria']}"
        + f"\n- Subcategoría: {contexto['subcategoria']}"
        + f"\n- Hechos: {contexto['hechos']}"
    )


def _parsear_json_vision(texto: str) -> dict | None:
    limpio = (texto or "").strip()
    limpio = re.sub(r"^```(?:json)?\s*", "", limpio, flags=re.I)
    limpio = re.sub(r"\s*```$", "", limpio)
    try:
        valor = json.loads(limpio)
        return valor if isinstance(valor, dict) else None
    except (TypeError, ValueError):
        pass
    inicio = limpio.find("{")
    fin = limpio.rfind("}")
    if inicio >= 0 and fin > inicio:
        try:
            valor = json.loads(limpio[inicio : fin + 1])
            return valor if isinstance(valor, dict) else None
        except (TypeError, ValueError):
            return None
    return None


async def _analizar_imagen_vision(ruta: Path, contexto: dict) -> VisionResultado:
    """Analiza una foto con el modelo de visión local; no persiste nada."""
    try:
        contenido = ruta.read_bytes()
    except OSError as error:
        raise VisionNoDisponible from error
    if not contenido:
        raise VisionNoDisponible

    payload = {
        "model": VISION_MODELO,
        "messages": [
            {
                "role": "user",
                "content": _prompt_vision(contexto),
                "images": [base64.b64encode(contenido).decode("ascii")],
            }
        ],
        "stream": False,
        "format": VISION_SCHEMA,
        "options": {
            "temperature": 0,
            "num_predict": 300,
            "num_ctx": 8192,
        },
        "keep_alive": "5m",
    }

    try:
        async with httpx.AsyncClient(timeout=VISION_TIMEOUT) as client:
            response = await client.post(OLLAMA_URL, json=payload)
            response.raise_for_status()
            data = response.json()
    except (httpx.HTTPError, TypeError, ValueError) as error:
        raise VisionNoDisponible from error

    try:
        content = data["message"]["content"]
    except (KeyError, TypeError) as error:
        raise VisionNoDisponible from error

    parsed = _parsear_json_vision(content)
    if not parsed:
        raise VisionNoDisponible

    if "probabilidad_relacion" not in parsed and "confianza" in parsed:
        parsed["probabilidad_relacion"] = parsed["confianza"]
    try:
        probabilidad = float(parsed.get("probabilidad_relacion", 0))
    except (TypeError, ValueError):
        probabilidad = 0.0
    parsed["probabilidad_relacion"] = min(1.0, max(0.0, probabilidad))

    for clave in (
        "descripcion",
        "categoria_sugerida",
        "subcategoria_sugerida",
        "motivo",
    ):
        if parsed.get(clave) is not None:
            parsed[clave] = str(parsed[clave])
    for clave in (
        "relacionada",
        "contiene_rostros",
        "contiene_placas",
        "contiene_documento",
        "contenido_inapropiado",
    ):
        parsed[clave] = bool(parsed.get(clave, False))

    try:
        return VisionResultado(**parsed)
    except (ValidationError, TypeError, ValueError) as error:
        raise VisionNoDisponible from error


async def _procesar_vision_adjunto(
    adjunto: dict | None, datos: dict, texto_usuario: str = ""
) -> dict | None:
    """Analiza la foto una sola vez; los turnos siguientes reutilizan el resultado."""
    if not adjunto or adjunto.get("descripcion_ia"):
        return adjunto
    if adjunto.get("reporte_id") is not None:
        return adjunto
    if adjunto.get("estado") not in ("temporal", "aceptada"):
        return adjunto
    if not _vision_contexto_suficiente(datos):
        return adjunto

    ruta = _ruta_adjunto(adjunto.get("ruta"))
    if not ruta or not ruta.is_file():
        raise VisionNoDisponible

    contexto = _contexto_vision(datos, texto_usuario)
    async with VISION_SEMAFORO:
        resultado = await _analizar_imagen_vision(ruta, contexto)
    await asyncio.to_thread(_actualizar_analisis_adjunto, adjunto, resultado)
    return await asyncio.to_thread(_cargar_adjunto, adjunto["token"])


def _adjunto_publico(adjunto: dict | None) -> dict | None:
    """Estado mínimo para el chat; la descripción de la IA solo vive en admisha."""
    if not adjunto:
        return None
    estado = adjunto.get("estado") or "temporal"
    return {
        "token": adjunto.get("token"),
        "estado": estado,
        "analizada": bool(adjunto.get("descripcion_ia")),
        "motivo": adjunto.get("motivo_rechazo") if estado == "rechazada" else None,
    }


@app.post("/api/adjuntos/audio")
async def transcribir_audio(
    request: Request, file: UploadFile = File(...)
):
    """Transcribe una nota de voz; el audio nunca se persiste."""
    inicio = time.perf_counter()
    ip = request.client.host if request.client else "desconocida"
    if not _permitir_audio(ip):
        raise HTTPException(
            status_code=429,
            detail="Límite de audios alcanzado. Intenta de nuevo más tarde.",
        )

    try:
        data = await file.read(AUDIO_MAX_BYTES + 1)
    finally:
        await file.close()

    if not data:
        raise HTTPException(status_code=422, detail="El audio está vacío.")
    if len(data) > AUDIO_MAX_BYTES:
        raise HTTPException(
            status_code=413, detail="El audio supera el límite de 10 MB."
        )

    try:
        async with AUDIO_SEMAFORO:
            loop = asyncio.get_running_loop()
            resultado = await loop.run_in_executor(
                None, _transcribir_audio, data
            )
    except AudioNoDisponible:
        raise HTTPException(
            status_code=503, detail="La transcripción no está disponible"
        )
    except AudioFormatoInvalido:
        raise HTTPException(
            status_code=415,
            detail=(
                "Formato de audio no admitido. Usa WebM/Opus, "
                "OGG/Opus o MP4/M4A."
            ),
        )
    except AudioDuracionInvalida:
        raise HTTPException(
            status_code=422,
            detail="El audio debe durar entre 1 y 60 segundos.",
        )
    except AudioSinVoz:
        raise HTTPException(
            status_code=422,
            detail="No se detectó voz en el audio. Intenta de nuevo.",
        )

    return {
        "transcripcion": resultado["transcripcion"],
        "duracion": resultado["duracion"],
        "seconds": round(time.perf_counter() - inicio, 2),
    }


@app.post("/api/adjuntos/imagen")
async def subir_imagen(
    request: Request, file: UploadFile = File(...)
):
    """Guarda una foto temporal normalizada; el análisis ocurre en /chat."""
    inicio = time.perf_counter()
    ip = request.client.host if request.client else "desconocida"
    if not _permitir_imagen(ip):
        raise HTTPException(
            status_code=429,
            detail="Límite de fotos alcanzado. Intenta de nuevo más tarde.",
        )

    try:
        data = await file.read(IMAGEN_MAX_BYTES + 1)
    finally:
        await file.close()

    if not data:
        raise HTTPException(status_code=422, detail="La imagen está vacía.")
    if len(data) > IMAGEN_MAX_BYTES:
        raise HTTPException(
            status_code=413, detail="La imagen supera el límite de 10 MB."
        )

    try:
        preparada = await asyncio.to_thread(_preparar_imagen, data)
    except ImagenNoDisponible:
        raise HTTPException(
            status_code=503, detail="El procesamiento de imágenes no está disponible"
        )
    except ImagenDimensionesInvalidas:
        raise HTTPException(
            status_code=422,
            detail="La imagen supera el límite de 20 megapíxeles.",
        )
    except ImagenFormatoInvalido:
        raise HTTPException(
            status_code=415,
            detail="Formato de imagen no admitido. Usa JPEG, PNG o WebP.",
        )

    if GANESHA_CLEANUP_ADJUNTOS:
        try:
            await asyncio.to_thread(_limpiar_adjuntos_expirados)
        except psycopg.Error:
            pass

    token = secrets.token_urlsafe(24)
    nombre = None
    try:
        nombre = await asyncio.to_thread(
            _guardar_archivo_adjunto, token, preparada["data"]
        )
        await asyncio.to_thread(
            _insertar_adjunto, token, nombre, preparada
        )
    except psycopg.OperationalError:
        if nombre:
            await asyncio.to_thread(_borrar_archivo_adjunto, nombre)
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    except psycopg.Error:
        if nombre:
            await asyncio.to_thread(_borrar_archivo_adjunto, nombre)
        raise HTTPException(
            status_code=500, detail="No se pudo guardar la imagen"
        )

    return {
        "token": token,
        "mime": preparada["mime"],
        "ancho": preparada["ancho"],
        "alto": preparada["alto"],
        "tamano_bytes": preparada["tamano_bytes"],
        "seconds": round(time.perf_counter() - inicio, 2),
    }


@app.delete("/api/adjuntos/imagen/{token}")
def eliminar_imagen(token: str):
    """Elimina una foto temporal no vinculada; nunca una evidencia del reporte."""
    try:
        resultado = _eliminar_adjunto_temporal(token)
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    except psycopg.Error:
        raise HTTPException(
            status_code=500, detail="No se pudo eliminar la imagen"
        )

    if resultado == "no_encontrado":
        raise HTTPException(status_code=404, detail="La imagen no existe")
    if resultado == "vinculado":
        raise HTTPException(
            status_code=409,
            detail="La imagen ya está vinculada a un reporte y no se puede eliminar",
        )
    if resultado == "no_permitido":
        raise HTTPException(
            status_code=409, detail="La imagen no se puede eliminar"
        )
    return {"ok": True}


@app.post("/chat")
async def chat(body: ChatRequest):
    """Extrae hechos, clasifica, pregunta lo justo y guarda si corresponde."""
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

    conversacion = mensajes_persona_actual(body.messages)[-12:]
    datos_originales = body.datos.model_dump()
    previos = normalizar_previos(body.datos, catalogo)
    texto_usuario = ultimo_mensaje_usuario(conversacion)
    es_evento_mapa = body.evento == "ubicacion_confirmada"
    es_evento_foto = body.evento == "foto_adjunta"
    texto_merge = "" if (es_evento_mapa or es_evento_foto) else texto_usuario
    if es_evento_mapa:
        previos["intencion"] = "confirmacion_mapa"

    adjunto = None
    adjunto_aviso = None
    if body.adjunto:
        try:
            adjunto = await asyncio.to_thread(_cargar_adjunto, body.adjunto)
        except psycopg.OperationalError:
            return JSONResponse(
                status_code=503,
                content={"detail": "No se pudo conectar con PostgreSQL"},
            )
        except psycopg.Error:
            adjunto = None
        if adjunto and (
            adjunto.get("reporte_id") is not None
            or adjunto.get("estado") == "eliminada"
        ):
            adjunto = None

    def responder(
        respuesta: str,
        datos: dict,
        guardado: bool = False,
        reporte_id: int | None = None,
        requiere_ubicacion: bool = False,
        codigo_seguimiento: str | None = None,
        reporte_guardado: dict | None = None,
    ) -> dict:
        return {
            "respuesta": respuesta,
            "datos": datos,
            "guardado": guardado,
            "reporte_id": reporte_id,
            "codigo_seguimiento": codigo_seguimiento,
            "reporte_guardado": reporte_guardado,
            "requiere_ubicacion": requiere_ubicacion,
            "adjunto": _adjunto_publico(adjunto),
            "adjunto_aviso": adjunto_aviso,
            "seconds": round(time.perf_counter() - start, 2),
        }

    # Adjuntar una foto es un evento, no una respuesta a la pregunta pendiente.
    # Solo actualiza el adjunto; no toca nombre, ubicación ni ningún otro campo.
    if es_evento_foto:
        if not adjunto:
            return responder(
                "No recibí una foto válida. Intenta adjuntarla de nuevo.",
                datos_originales,
            )
        if _vision_contexto_suficiente(previos):
            try:
                adjunto = await _procesar_vision_adjunto(adjunto, previos, "")
            except VisionNoDisponible:
                adjunto_aviso = (
                    "No se pudo analizar la foto. Puedes continuar sin ella o "
                    "intentarlo de nuevo más tarde."
                )
            except psycopg.Error:
                adjunto_aviso = (
                    "No se pudo guardar el análisis de la foto. Puedes continuar "
                    "sin ella."
                )
        mensaje = (
            "Foto recibida. Se guardará como evidencia cuando completes el reporte."
        )
        if previos.get("pregunta_pendiente"):
            mensaje += " La pregunta pendiente sigue activa."
        return responder(mensaje, datos_originales)

    # Un reporte ya derivado no se reabre con un mensaje nuevo.
    if previos["emergencia"] or previos["estado_flujo"] == "derivado_emergencia":
        previos["emergencia"] = True
        previos["estado_flujo"] = "derivado_emergencia"
        return responder(MENSAJE_EMERGENCIA, previos)
    if previos["fuera_de_alcance"] or previos["estado_flujo"] == "fuera_de_alcance":
        previos["fuera_de_alcance"] = True
        previos["estado_flujo"] = "fuera_de_alcance"
        return responder(MENSAJE_FUERA_ALCANCE, previos)
    if previos["estado_flujo"] == "cancelado":
        # Recuperación explícita: una cédula válida reabre el flujo aunque
        # versiones anteriores lo hubieran marcado como cancelado.
        cedula_rescate = cedula_en_texto(texto_usuario)
        if not cedula_rescate:
            return responder(mensaje_cancelado(previos), previos)
        previos["cedula"] = cedula_rescate
        previos["estado_flujo"] = "preguntando"
        previos["pregunta_pendiente"] = None
        intentos_previos = dict(previos.get("intentos") or {})
        intentos_previos["cedula"] = 0
        previos["intentos"] = intentos_previos

    tipo_emergencia = (
        None
        if (es_evento_mapa or es_evento_foto)
        else detectar_emergencia(texto_usuario)
    )
    if tipo_emergencia == "emergencia":
        previos["emergencia"] = True
        previos["estado_flujo"] = "derivado_emergencia"
        previos["pregunta_pendiente"] = None
        return responder(MENSAJE_EMERGENCIA, previos)

    cable = tipo_emergencia == "cable_alta_tension"
    if cable:
        previos["alerta_seguridad"] = True
        previos["urgencia"] = "alta"
    elif (
        not es_evento_mapa
        and not es_evento_foto
        and detectar_fuera_de_alcance(texto_usuario)
    ):
        previos["fuera_de_alcance"] = True
        previos["estado_flujo"] = "fuera_de_alcance"
        previos["pregunta_pendiente"] = None
        return responder(MENSAJE_FUERA_ALCANCE, previos)

    if es_evento_mapa or es_evento_foto:
        extraido: dict = {}
    else:
        system = (
            EXTRACCION_PROMPT
            + "\n\nCATÁLOGO DE CATEGORÍAS Y SUBCATEGORÍAS:\n"
            + catalogo["texto"]
            + "\n\nEstado ya recogido: "
            + json.dumps(previos, ensure_ascii=False)
            + "\nPregunta pendiente: "
            + str(previos.get("pregunta_pendiente"))
            + "\nExtrae solo lo que el ciudadano dijo. No hagas preguntas."
        )
        payload = {
            "model": body.model,
            "messages": [{"role": "system", "content": system}]
            + [m.model_dump() for m in conversacion],
            "stream": False,
            "format": construir_format(catalogo),
            "options": {"temperature": 0, "num_predict": 400},
        }

        try:
            async with httpx.AsyncClient(timeout=120) as client:
                response = await client.post(OLLAMA_URL, json=payload)
                response.raise_for_status()
                data = response.json()
        except (httpx.ConnectError, httpx.ConnectTimeout):
            return JSONResponse(
                status_code=503, content={"detail": "Ollama no está corriendo"}
            )
        except httpx.TimeoutException:
            return JSONResponse(
                status_code=504,
                content={"detail": "Ollama tardó más de 120 segundos"},
            )
        except httpx.HTTPStatusError as error:
            try:
                detail = error.response.json().get("error", "Error de Ollama")
            except ValueError:
                detail = "Error de Ollama"
            return JSONResponse(status_code=502, content={"detail": detail})

        try:
            extraido = json.loads(data["message"]["content"])
            if not isinstance(extraido, dict):
                raise ValueError
        except (KeyError, TypeError, ValueError, json.JSONDecodeError):
            return JSONResponse(
                status_code=502,
                content={"detail": "Ollama devolvió una respuesta inválida"},
            )

    if extraido.get("emergencia") and not cable:
        previos["emergencia"] = True
        previos["estado_flujo"] = "derivado_emergencia"
        previos["pregunta_pendiente"] = None
        return responder(MENSAJE_EMERGENCIA, previos)
    if (
        extraido.get("fuera_de_alcance")
        and not cable
        and not previos.get("otros_confirmado")
        and previos.get("pregunta_pendiente") != "otros"
    ):
        previos["fuera_de_alcance"] = True
        previos["estado_flujo"] = "fuera_de_alcance"
        previos["pregunta_pendiente"] = None
        return responder(MENSAJE_FUERA_ALCANCE, previos)

    datos = combinar_estado(catalogo, previos, extraido, texto_merge, cable)

    # Si el ciudadano marcó el mapa y no escribió una dirección, se obtiene
    # una referencia textual antes de cerrar la pregunta de ubicación.
    ubicacion_actual = texto_limpio(datos.get("ubicacion"))
    if en_riobamba(datos.get("latitud"), datos.get("longitud")) and (
        not ubicacion_actual
        or normalizar_texto(ubicacion_actual) == "no precisado"
    ):
        direccion = await reverse_geocodificar(
            datos["latitud"], datos["longitud"]
        )
        datos["ubicacion"] = direccion or (
            f"Ubicación GPS ({datos['latitud']:.5f}, {datos['longitud']:.5f})"
        )

    datos = actualizar_pendientes(datos, previos, texto_merge)

    if datos.get("estado_flujo") == "cancelado":
        return responder(mensaje_cancelado(datos), datos)
    if datos.get("estado_flujo") == "fuera_de_alcance":
        return responder(MENSAJE_FUERA_ALCANCE, datos)
    if datos.get("estado_flujo") == "derivado_emergencia":
        return responder(MENSAJE_EMERGENCIA, datos)

    texto_clasificacion = " ".join(datos.get("hechos") or [])
    clasificacion = decidir_clasificacion(
        catalogo,
        datos,
        extraido,
        f"{texto_usuario} {texto_clasificacion}".strip(),
    )

    if (
        clasificacion["subcategoria_id"] is not None
        and not clasificacion["requiere_aclaracion"]
    ):
        datos["categoria"] = clasificacion["categoria"]
        datos["subcategoria"] = clasificacion["subcategoria"]
        datos["confianza_clasificacion"] = clasificacion["confianza"]
        datos["requiere_aclaracion"] = False
    else:
        if clasificacion["motivo"] == "duda_clasificacion":
            datos["categoria"] = clasificacion["categoria"] or previos["categoria"]
        if clasificacion["motivo"] in (
            "duda_clasificacion",
            "sin_clasificacion",
            "otros_sin_confirmar",
        ):
            datos["subcategoria"] = None
        datos["confianza_clasificacion"] = "baja"
        datos["requiere_aclaracion"] = True

    if datos.get("otros_confirmado") and not datos.get("subcategoria"):
        cat_otros, sub_otros, _ = resolver_subcategoria(
            catalogo, "Otros", "Otros", permitir_otros=True
        )
        if sub_otros:
            datos["categoria"] = cat_otros
            datos["subcategoria"] = sub_otros
            datos["confianza_clasificacion"] = "media"
            datos["requiere_aclaracion"] = False

    if datos.get("subcategoria") == "Otros" and not datos.get("otros_confirmado"):
        datos["requiere_aclaracion"] = True

    if not datos.get("subcategoria"):
        intentos = dict(datos.get("intentos") or {})
        intentos["clasificacion"] = intentos.get("clasificacion", 0) + 1
        datos["intentos"] = intentos

    if adjunto and _vision_contexto_suficiente(datos):
        try:
            adjunto = await _procesar_vision_adjunto(
                adjunto, datos, texto_usuario
            )
        except VisionNoDisponible:
            adjunto_aviso = (
                "No se pudo analizar la foto. Puedes continuar sin ella o "
                "intentarlo de nuevo más tarde."
            )
        except psycopg.Error:
            adjunto_aviso = (
                "No se pudo guardar el análisis de la foto. Puedes continuar "
                "sin ella."
            )

    base = base_urgencia(catalogo, datos["categoria"], datos["subcategoria"])
    datos["urgencia"] = evaluar_urgencia(
        base,
        datos,
        forzar_alta=bool(cable or datos.get("alerta_seguridad")),
    )
    datos["descripcion"] = redactar_descripcion(datos)

    listo, _motivo = puede_guardar(datos)
    if listo:
        _, _, subcategoria_id = resolver_subcategoria(
            catalogo,
            datos["categoria"],
            datos["subcategoria"],
            permitir_otros=True,
        )
        if subcategoria_id is not None:
            token_adjunto = (
                adjunto["token"]
                if adjunto and adjunto.get("estado") == "aceptada"
                else None
            )
            try:
                if token_adjunto:
                    reporte_id, codigo_seguimiento = await asyncio.to_thread(
                        guardar_reporte,
                        datos,
                        subcategoria_id,
                        token_adjunto,
                    )
                else:
                    reporte_id, codigo_seguimiento = await asyncio.to_thread(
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
                if token_adjunto:
                    try:
                        adjunto = await asyncio.to_thread(
                            _cargar_adjunto, token_adjunto
                        )
                    except psycopg.Error:
                        pass
                respuesta = mensaje_cierre(
                    reporte_id, datos, codigo_seguimiento
                )
                return responder(
                    respuesta,
                    datos_vacios(),
                    True,
                    reporte_id,
                    codigo_seguimiento=codigo_seguimiento,
                    reporte_guardado=datos,
                )

    datos["estado_flujo"] = "preguntando"
    pregunta = siguiente_pregunta(datos, catalogo)
    if pregunta is None:
        faltantes = datos_obligatorios_faltantes(datos)
        campo = faltantes[0] if faltantes else "descripcion"
        texto_pregunta = (
            "Necesito un dato más para completar el reporte. ¿Me ayudas?"
        )
        pregunta = (campo, texto_pregunta)

    campo, texto_pregunta = pregunta
    datos["pregunta_pendiente"] = campo
    preguntados = list(datos.get("campos_preguntados") or [])
    if campo not in preguntados:
        preguntados.append(campo)
    datos["campos_preguntados"] = preguntados

    natural = await generar_respuesta_natural(
        body.model, conversacion, datos, texto_pregunta, campo
    )
    respuesta = natural or texto_pregunta
    if cable:
        respuesta = MENSAJE_CABLE + "\n\n" + respuesta

    requiere_ubicacion = (
        not en_riobamba(datos.get("latitud"), datos.get("longitud"))
        and (
            campo in ("ubicacion", "mapa")
            or bool(datos.get("ubicacion"))
        )
    )
    return responder(respuesta, datos, requiere_ubicacion=requiere_ubicacion)


# El frontend ciudadano se sirve en el puerto 8000
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="ganesha")
