"""Portal público de transparencia GANESHA (viewesha), puerto 8002.

Backend de solo lectura. Ninguna consulta escribe en PostgreSQL y ninguna
respuesta pública incluye cédula, nombre, contactos, ids numéricos ni el
nombre del funcionario.
"""

import threading
import time
from datetime import datetime
from pathlib import Path

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel

from comun import conectar

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"

app = FastAPI(title="GANESHA Transparencia")


@app.get("/ganesha.svg", include_in_schema=False)
def logo_ganesha():
    """Sirve el isotipo oficial para el portal público y la consulta."""
    return FileResponse(BASE_DIR / "ganesha.svg", media_type="image/svg+xml")

LIMITE_INTENTOS = 8
VENTANA_SEGUNDOS = 600
_intentos: dict[str, list[float]] = {}
_lock = threading.Lock()

# Solo se seleccionan columnas públicas. No se incluye r.id, cédula,
# nombre, contactos, funcionario ni la descripción completa.
PANEL_SQL = """
    SELECT cat.nombre AS categoria,
           sub.nombre AS subcategoria,
           r.estado,
           r.urgencia,
           to_char(r.creado_en, 'YYYY-MM-DD') AS fecha,
           to_char(r.creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en,
           r.latitud,
           r.longitud,
           (SELECT to_char(min(h.cambiado_en), 'YYYY-MM-DD')
              FROM historial_estados h
             WHERE h.reporte_id = r.id AND h.estado_nuevo = 'cerrada')
               AS cerrado_dia,
           (SELECT to_char(min(h.cambiado_en), 'YYYY-MM-DD HH24:MI')
              FROM historial_estados h
             WHERE h.reporte_id = r.id AND h.estado_nuevo = 'cerrada')
               AS cerrado_en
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
    estado: str | None,
    desde: str | None,
    hasta: str | None,
) -> tuple[str, list]:
    condiciones: list[str] = []
    parametros: list = []
    if categoria:
        condiciones.append("cat.nombre = %s")
        parametros.append(categoria)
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
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
) -> list[dict]:
    where, parametros = _filtros(categoria, estado, desde, hasta)
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(PANEL_SQL + where + " ORDER BY r.creado_en", parametros)
            return cur.fetchall()


def _horas(inicio: str | None, fin: str | None) -> float | None:
    if not inicio or not fin:
        return None
    try:
        fecha_inicio = datetime.strptime(inicio, "%Y-%m-%d %H:%M")
        fecha_fin = datetime.strptime(fin, "%Y-%m-%d %H:%M")
    except ValueError:
        return None
    return max(0.0, (fecha_fin - fecha_inicio).total_seconds() / 3600)


def serializar_punto(fila: dict) -> dict:
    """Punto de mapa público: coordenadas a 3 decimales y sin datos personales."""
    latitud = fila.get("latitud")
    longitud = fila.get("longitud")
    return {
        "categoria": fila.get("categoria"),
        "subcategoria": fila.get("subcategoria"),
        "estado": fila.get("estado"),
        "urgencia": fila.get("urgencia"),
        "fecha": fila.get("fecha"),
        "lat": round(float(latitud), 3) if latitud is not None else None,
        "lon": round(float(longitud), 3) if longitud is not None else None,
    }


def construir_panel(filas: list[dict]) -> dict:
    total = len(filas)
    cerradas = sum(1 for fila in filas if fila.get("estado") == "cerrada")
    en_atencion = sum(1 for fila in filas if fila.get("estado") == "en atencion")
    pendientes = sum(1 for fila in filas if fila.get("estado") == "pendiente")

    por_categoria: dict[str, int] = {}
    por_estado: dict[str, int] = {}
    recibidos: dict[str, int] = {}
    solventados: dict[str, int] = {}
    resolucion: dict[str, list[float]] = {}
    puntos = []
    recientes = []

    for fila in filas:
        categoria = fila.get("categoria") or "Sin categoría"
        estado = fila.get("estado") or "pendiente"
        por_categoria[categoria] = por_categoria.get(categoria, 0) + 1
        por_estado[estado] = por_estado.get(estado, 0) + 1

        fecha = fila.get("fecha")
        if fecha:
            recibidos[fecha] = recibidos.get(fecha, 0) + 1
        if estado == "cerrada" and fila.get("cerrado_dia"):
            solventados[fila["cerrado_dia"]] = (
                solventados.get(fila["cerrado_dia"], 0) + 1
            )

        horas = _horas(fila.get("creado_en"), fila.get("cerrado_en"))
        if horas is not None:
            resolucion.setdefault(categoria, []).append(horas)

        if fila.get("latitud") is not None and fila.get("longitud") is not None:
            puntos.append(serializar_punto(fila))

        if estado == "cerrada":
            recientes.append(
                {
                    "categoria": categoria,
                    "subcategoria": fila.get("subcategoria"),
                    "urgencia": fila.get("urgencia"),
                    "fecha": fila.get("cerrado_en") or fecha,
                }
            )

    fechas = sorted(set(recibidos) | set(solventados))
    recientes.sort(key=lambda item: item["fecha"] or "", reverse=True)

    return {
        "kpis": {
            "total": total,
            "cerradas": cerradas,
            "en_atencion": en_atencion,
            "pendientes": pendientes,
            "porcentaje_resolucion": round((cerradas / total) * 100, 1)
            if total
            else 0,
        },
        "mapa": puntos,
        "por_categoria": [
            {"categoria": nombre, "total": cantidad}
            for nombre, cantidad in sorted(
                por_categoria.items(), key=lambda item: item[1], reverse=True
            )
        ],
        "por_estado": [
            {"estado": nombre, "total": cantidad}
            for nombre, cantidad in sorted(por_estado.items())
        ],
        "evolucion": [
            {
                "fecha": fecha,
                "recibidos": recibidos.get(fecha, 0),
                "solventados": solventados.get(fecha, 0),
            }
            for fecha in fechas
        ],
        "resolucion_categoria": [
            {
                "categoria": nombre,
                "horas": round(sum(valores) / len(valores), 1),
                "total": len(valores),
            }
            for nombre, valores in sorted(
                resolucion.items(), key=lambda item: len(item[1]), reverse=True
            )
        ],
        "recientes": recientes[:8],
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
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
):
    """Indicadores, mapa, gráficos y reportes solventados recientes."""
    try:
        filas = consultar_panel(categoria, estado, desde, hasta)
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return construir_panel(filas)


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
