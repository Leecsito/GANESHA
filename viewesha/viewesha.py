"""Portal público de transparencia GANESHA (viewesha), puerto 8002.

Backend de solo lectura. Ninguna consulta escribe en PostgreSQL y ninguna
respuesta pública incluye cédula, nombre, contactos, ids numéricos ni el
nombre del funcionario.
"""

import math
import re
import threading
import time
from datetime import date, datetime
from pathlib import Path

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel

from comun import conectar
from comun.insight_dashboard import generar_insight

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"

app = FastAPI(title="GANESHA Transparencia")


@app.get("/ganesha.svg", include_in_schema=False)
def logo_ganesha():
    """Sirve el isotipo oficial para el portal público y la consulta."""
    return FileResponse(BASE_DIR / "ganesha.svg", media_type="image/svg+xml")

LIMITE_INTENTOS = 8
LIMITE_INSIGHT = 30
VENTANA_SEGUNDOS = 600
GRID_ZONA = 0.0045
_intentos: dict[str, list[float]] = {}
_insight_intentos: dict[str, list[float]] = {}
_lock = threading.Lock()


class InsightRequest(BaseModel):
    categoria: str | None = None
    urgencia: str | None = None
    estado: str | None = None
    desde: str | None = None
    hasta: str | None = None
    grafico: str | None = None


def _permitir_insight(ip: str) -> bool:
    ahora = time.time()
    with _lock:
        marcas = [
            marca
            for marca in _insight_intentos.get(ip, [])
            if ahora - marca < VENTANA_SEGUNDOS
        ]
        if len(marcas) >= LIMITE_INSIGHT:
            _insight_intentos[ip] = marcas
            return False
        marcas.append(ahora)
        _insight_intentos[ip] = marcas
        return True

# Solo se seleccionan columnas públicas. No se incluye r.id en el resultado,
# cédula, nombre, contactos, funcionario, descripción ni la hora.
PANEL_SQL = """
    SELECT cat.nombre AS categoria,
           sub.nombre AS subcategoria,
           r.estado,
           r.urgencia,
           r.ubicacion,
           to_char(r.creado_en, 'YYYY-MM-DD') AS fecha,
           to_char(r.creado_en, 'YYYY-MM-DD HH24:MI:SS') AS creado_ts,
           (SELECT to_char(min(h.cambiado_en), 'YYYY-MM-DD')
              FROM historial_estados h
             WHERE h.reporte_id = r.id AND h.estado_nuevo = 'cerrada')
               AS cerrado_en,
           (SELECT to_char(min(h.cambiado_en), 'YYYY-MM-DD HH24:MI:SS')
              FROM historial_estados h
             WHERE h.reporte_id = r.id AND h.estado_nuevo = 'cerrada')
               AS cerrado_ts,
           CASE WHEN r.latitud IS NULL THEN NULL
                ELSE round(r.latitud::numeric, 3)::double precision END AS lat,
           CASE WHEN r.longitud IS NULL THEN NULL
                ELSE round(r.longitud::numeric, 3)::double precision END AS lon
      FROM reportes r
      JOIN subcategorias sub ON sub.id = r.subcategoria_id
      JOIN categorias cat ON cat.id = sub.categoria_id
"""

CONSULTA_SQL = """
    SELECT r.codigo_seguimiento,
           cat.nombre AS categoria,
           sub.nombre AS subcategoria,
           r.estado,
           r.urgencia,
           r.ubicacion,
           to_char(r.creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en,
           r.descripcion
      FROM reportes r
      JOIN ciudadanos c ON c.id = r.ciudadano_id
      JOIN subcategorias sub ON sub.id = r.subcategoria_id
      JOIN categorias cat ON cat.id = sub.categoria_id
     WHERE r.codigo_seguimiento = %s
       AND right(c.cedula, 4) = %s
"""

TIMELINE_SQL = """
    SELECT h.estado_anterior,
           h.estado_nuevo,
           to_char(h.cambiado_en, 'YYYY-MM-DD HH24:MI') AS cambiado_en
      FROM historial_estados h
      JOIN reportes r ON r.id = h.reporte_id
     WHERE r.codigo_seguimiento = %s
     ORDER BY h.id
"""


class ConsultaRequest(BaseModel):
    codigo: str
    cedula_ultimos4: str


def _filtros(
    categoria: str | None,
    urgencia: str | None,
    estado: str | None,
    desde: str | None,
    hasta: str | None,
) -> tuple[str, list]:
    condiciones: list[str] = []
    parametros: list = []
    if categoria:
        condiciones.append("cat.nombre = %s")
        parametros.append(categoria)
    if urgencia:
        condiciones.append("r.urgencia = %s")
        parametros.append(urgencia)
    if estado:
        condiciones.append("r.estado = %s")
        parametros.append(estado)
    if desde:
        condiciones.append("r.creado_en::date >= %s::date")
        parametros.append(desde)
    if hasta:
        condiciones.append("r.creado_en::date <= %s::date")
        parametros.append(hasta)
    where = (" WHERE " + " AND ".join(condiciones)) if condiciones else ""
    return where, parametros


def consultar_panel(
    categoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
) -> list[dict]:
    where, parametros = _filtros(categoria, urgencia, estado, desde, hasta)
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(PANEL_SQL + where + " ORDER BY r.creado_en", parametros)
            return cur.fetchall()


def _fecha_dia(valor) -> str | None:
    if valor is None:
        return None
    if isinstance(valor, datetime):
        return valor.strftime("%Y-%m-%d")
    if isinstance(valor, date):
        return valor.strftime("%Y-%m-%d")
    texto = str(valor).strip()
    return texto[:10] if len(texto) >= 10 else None


def _redondear_coordenada(valor) -> float | None:
    if valor is None:
        return None
    try:
        return round(float(valor), 3)
    except (TypeError, ValueError):
        return None


def serializar_reporte(fila: dict) -> dict:
    """Reporte público con exactamente las ocho claves permitidas."""
    lat = fila.get("lat", fila.get("latitud"))
    lon = fila.get("lon", fila.get("longitud"))
    return {
        "categoria": fila.get("categoria"),
        "subcategoria": fila.get("subcategoria"),
        "estado": fila.get("estado"),
        "urgencia": fila.get("urgencia"),
        "fecha": _fecha_dia(fila.get("fecha")),
        "cerrado_en": _fecha_dia(fila.get("cerrado_en")),
        "lat": _redondear_coordenada(lat),
        "lon": _redondear_coordenada(lon),
    }


def _dias_resolucion(inicio: str | None, fin: str | None) -> int | None:
    if not inicio or not fin:
        return None
    try:
        fecha_inicio = date.fromisoformat(inicio)
        fecha_fin = date.fromisoformat(fin)
    except ValueError:
        return None
    return max(0, (fecha_fin - fecha_inicio).days)


def _nombre_zona(ubicacion: str | None) -> str:
    """Extrae calle o sector; elimina números de casa al final."""
    texto = str(ubicacion or "").split(",")[0].strip()
    texto = re.sub(
        r"\s+(?:#|n\.?[ºo]|no\.?)?\s*\d+[a-zA-Z]?\s*$",
        "",
        texto,
        flags=re.IGNORECASE,
    )
    texto = texto.strip(" .,-")
    return texto[:90] or "Sector sin nombre"


def _sector_zona(lat: float, lon: float) -> str:
    """Sufijo estable para desambiguar zonas con el mismo nombre."""
    if abs(lat + 1.6706) >= abs(lon + 78.6546):
        return "sector norte" if lat >= -1.6706 else "sector sur"
    return "sector este" if lon >= -78.6546 else "sector oeste"


def _zonas_concentracion(filas: list[dict]) -> list[dict]:
    """Agrupa en celdas de ~500 m; solo devuelve zonas con 3 o más reportes."""
    grupos: dict[tuple[int, int], dict] = {}
    for fila in filas:
        lat = fila.get("lat")
        lon = fila.get("lon")
        if lat is None or lon is None:
            continue
        clave = (
            math.floor(float(lat) / GRID_ZONA),
            math.floor(float(lon) / GRID_ZONA),
        )
        grupo = grupos.setdefault(
            clave,
            {
                "total": 0,
                "abiertos": 0,
                "nombres": {},
                "lat": float(lat),
                "lon": float(lon),
            },
        )
        grupo["total"] += 1
        if fila.get("estado") != "cerrada":
            grupo["abiertos"] += 1
        nombre = _nombre_zona(fila.get("ubicacion"))
        grupo["nombres"][nombre] = grupo["nombres"].get(nombre, 0) + 1

    ordenados = sorted(
        grupos.items(),
        key=lambda item: (-item[1]["total"], item[0]),
    )
    zonas = []
    usados: set[str] = set()
    for _clave, grupo in ordenados[:5]:
        if grupo["total"] < 3:
            continue
        nombre = max(
            grupo["nombres"].items(),
            key=lambda item: (item[1], item[0]),
        )[0]
        if nombre in usados:
            nombre = f"{nombre} ({_sector_zona(grupo['lat'], grupo['lon'])})"
        usados.add(nombre)
        zonas.append(
            {
                "zona": nombre,
                "total": grupo["total"],
                "abiertos": grupo["abiertos"],
            }
        )
    return zonas


def _fecha_hora(valor) -> datetime | None:
    if valor is None:
        return None
    texto = str(valor).strip()
    for formato in (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d",
    ):
        try:
            return datetime.strptime(texto[:19], formato)
        except ValueError:
            continue
    return None


def _horas_del_dia(filas: list[dict]) -> list[int]:
    horas = [0] * 24
    for fila in filas:
        fecha = _fecha_hora(
            fila.get("creado_ts") or fila.get("creado_en") or fila.get("fecha")
        )
        if fecha is not None and 0 <= fecha.hour <= 23:
            horas[fecha.hour] += 1
    return horas


def _tiempo_promedio_resolucion(filas: list[dict]) -> float | None:
    """Promedio en días con timestamps completos, igual que admisha."""
    valores = []
    for fila in filas:
        if fila.get("estado") != "cerrada":
            continue
        inicio = _fecha_hora(
            fila.get("creado_ts") or fila.get("creado_en") or fila.get("fecha")
        )
        fin = _fecha_hora(fila.get("cerrado_ts") or fila.get("cerrado_en"))
        if inicio is None or fin is None or fin < inicio:
            continue
        valores.append((fin - inicio).total_seconds() / 86400)
    return round(sum(valores) / len(valores), 1) if valores else None


def construir_panel(filas: list[dict]) -> dict:
    total = len(filas)
    cerradas = sum(1 for fila in filas if fila.get("estado") == "cerrada")
    en_atencion = sum(1 for fila in filas if fila.get("estado") == "en atencion")
    pendientes = sum(1 for fila in filas if fila.get("estado") == "pendiente")
    reportes = [serializar_reporte(fila) for fila in filas]

    return {
        "kpis": {
            "total": total,
            "pendientes": pendientes,
            "en_atencion": en_atencion,
            "cerradas": cerradas,
            "tasa_cierre": round((cerradas / total) * 100, 1) if total else 0,
            "tiempo_promedio_resolucion": _tiempo_promedio_resolucion(filas),
        },
        "reportes": reportes,
        "horas": _horas_del_dia(filas),
        "zonas": _zonas_concentracion(filas),
    }


def construir_consulta(reporte: dict, historial: list[dict]) -> dict:
    """Detalle para el dueño del reporte, sin nombres ni datos internos."""
    return {
        "codigo_seguimiento": reporte.get("codigo_seguimiento"),
        "categoria": reporte.get("categoria"),
        "subcategoria": reporte.get("subcategoria"),
        "estado": reporte.get("estado"),
        "urgencia": reporte.get("urgencia"),
        "ubicacion": reporte.get("ubicacion"),
        "creado_en": reporte.get("creado_en"),
        "descripcion": reporte.get("descripcion"),
        "historial": [
            {
                "estado_anterior": cambio.get("estado_anterior"),
                "estado_nuevo": cambio.get("estado_nuevo"),
                "cambiado_en": cambio.get("cambiado_en"),
            }
            for cambio in historial
        ],
    }


def permitir_intento(ip: str) -> bool:
    ahora = time.monotonic()
    with _lock:
        recientes = [
            marca
            for marca in _intentos.get(ip, [])
            if ahora - marca < VENTANA_SEGUNDOS
        ]
        if len(recientes) >= LIMITE_INTENTOS:
            _intentos[ip] = recientes
            return False
        recientes.append(ahora)
        _intentos[ip] = recientes
        return True


@app.get("/api/publico/panel")
def panel_publico(
    categoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
):
    """KPIs, reportes públicos mínimos y zonas de concentración."""
    try:
        filas = consultar_panel(categoria, urgencia, estado, desde, hasta)
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return construir_panel(filas)


@app.post("/api/publico/insight")
async def insight_publico(body: InsightRequest, request: Request):
    """Análisis local con agregados públicos; nunca datos personales."""
    ip = request.client.host if request.client else "desconocida"
    if not _permitir_insight(ip):
        raise HTTPException(
            status_code=429,
            detail="Límite de análisis alcanzado. Intenta de nuevo más tarde.",
        )
    try:
        filas = consultar_panel(
            body.categoria, body.urgencia, body.estado, body.desde, body.hasta
        )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    panel = construir_panel(filas)
    return await generar_insight(
        panel["reportes"],
        body.model_dump(exclude_none=True),
        horas=panel["horas"],
        zonas=panel["zonas"],
        modo="publico",
        grafico=body.grafico,
    )


@app.post("/api/publico/consulta")
def consulta_publica(body: ConsultaRequest, request: Request):
    """Consulta 'Mi reporte' con código de seguimiento y últimos 4 de cédula."""
    ip = request.client.host if request.client else "desconocida"
    if not permitir_intento(ip):
        raise HTTPException(
            status_code=429,
            detail="Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
        )

    codigo = (body.codigo or "").strip().upper()
    ultimos4 = (body.cedula_ultimos4 or "").strip()
    generico = "No se encontró un reporte con esos datos"

    if len(ultimos4) != 4 or not ultimos4.isdigit():
        raise HTTPException(status_code=404, detail=generico)

    try:
        with conectar() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(CONSULTA_SQL, (codigo, ultimos4))
                reporte = cur.fetchone()
                if not reporte:
                    raise HTTPException(status_code=404, detail=generico)
                cur.execute(TIMELINE_SQL, (codigo,))
                historial = cur.fetchall()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    return construir_consulta(reporte, historial)


@app.get("/api/publico/catalogo")
def catalogo_publico():
    """Categorías para el filtro público; sin datos de reportes."""
    try:
        with conectar() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT nombre FROM categorias ORDER BY nombre"
                )
                return {"categorias": [fila[0] for fila in cur.fetchall()]}
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )


# Portal público en / y consulta en /consulta/
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="viewesha")
