"""Backend del geogestor administrativo GANESHA (admisha), puerto 8001."""

import asyncio
from datetime import datetime
from pathlib import Path

import psycopg
from fastapi import (
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Query,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from psycopg.rows import dict_row
from pydantic import BaseModel

from comun import conectar
from comun.insight_dashboard import generar_insight

BASE_DIR = Path(__file__).resolve().parent
WEB_DIR = BASE_DIR / "web"
ADJUNTOS_DIR = BASE_DIR.parent / "ganesha" / "adjuntos"

app = FastAPI(title="GANESHA Admin")


@app.get("/ganesha.svg", include_in_schema=False)
def logo_ganesha():
    """Sirve el isotipo oficial para el login, el geoportal y el dashboard."""
    return FileResponse(BASE_DIR / "ganesha.svg", media_type="image/svg+xml")

TRANSICIONES = {
    "pendiente": {"en atencion"},
    "en atencion": {"cerrada"},
}

REPORTE_SELECT = """
    SELECT r.id, r.codigo_seguimiento, r.ciudadano_id, c.cedula,
           c.nombre AS ciudadano, c.telefono, c.correo,
           cat.nombre AS categoria, sub.nombre AS subcategoria,
           r.ubicacion, r.latitud, r.longitud, r.urgencia, r.descripcion,
           r.estado, r.funcionario_id, f.nombre AS funcionario,
           to_char(r.creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en,
           to_char(r.creado_en, 'YYYY-MM-DD') AS fecha,
           (SELECT to_char(min(h.cambiado_en), 'YYYY-MM-DD HH24:MI')
              FROM historial_estados h
             WHERE h.reporte_id = r.id AND h.estado_nuevo = 'cerrada')
               AS cerrado_en,
           (SELECT max(h.id) FROM historial_estados h
             WHERE h.reporte_id = r.id) AS historial_max
      FROM reportes r
      JOIN ciudadanos c ON c.id = r.ciudadano_id
      JOIN subcategorias sub ON sub.id = r.subcategoria_id
      JOIN categorias cat ON cat.id = sub.categoria_id
      LEFT JOIN funcionarios f ON f.id = r.funcionario_id
"""

CIUDADANO_SELECT = """
    SELECT c.id, c.nombre, c.cedula, c.telefono, c.correo,
           to_char(c.creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en,
           (c.password_hash IS NOT NULL) AS tiene_cuenta,
           (SELECT count(*) FROM reportes r
             WHERE r.ciudadano_id = c.id) AS total_reportes
      FROM ciudadanos c
     ORDER BY c.creado_en DESC, c.id DESC
"""


class LoginRequest(BaseModel):
    correo: str
    password: str


class AsignarRequest(BaseModel):
    funcionario_id: int


class EstadoRequest(BaseModel):
    estado: str


class InsightRequest(BaseModel):
    categoria: str | None = None
    subcategoria: str | None = None
    urgencia: str | None = None
    estado: str | None = None
    desde: str | None = None
    hasta: str | None = None
    funcionario: str | None = None
    grafico: str | None = None


def _buscar_funcionario(funcionario_id: int) -> dict | None:
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "SELECT id, nombre, correo FROM funcionarios WHERE id = %s",
                (funcionario_id,),
            )
            return cur.fetchone()


def funcionario_requerido(
    x_funcionario_id: int | None = Header(
        default=None, alias="X-Funcionario-Id"
    ),
) -> dict:
    """Exige un funcionario existente; la sesión sigue siendo de demostración."""
    if not x_funcionario_id:
        raise HTTPException(
            status_code=401, detail="Falta la identificación del funcionario"
        )
    try:
        fila = _buscar_funcionario(x_funcionario_id)
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    if not fila:
        raise HTTPException(status_code=401, detail="Funcionario no válido")
    return fila


def _filtros(
    categoria: str | None,
    subcategoria: str | None,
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
    if subcategoria:
        condiciones.append("sub.nombre = %s")
        parametros.append(subcategoria)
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


def listar_reportes(
    categoria: str | None = None,
    subcategoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
    limite: int | None = None,
    offset: int = 0,
) -> list[dict]:
    where, parametros = _filtros(
        categoria, subcategoria, urgencia, estado, desde, hasta
    )
    sql = REPORTE_SELECT + where + " ORDER BY r.id DESC"
    if limite is not None:
        sql += " LIMIT %s OFFSET %s"
        parametros = [*parametros, limite, offset]
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(sql, parametros)
            return cur.fetchall()


def contar_reportes(
    categoria: str | None = None,
    subcategoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
) -> int:
    where, parametros = _filtros(
        categoria, subcategoria, urgencia, estado, desde, hasta
    )
    with conectar() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM reportes r "
                "JOIN subcategorias sub ON sub.id = r.subcategoria_id "
                "JOIN categorias cat ON cat.id = sub.categoria_id" + where,
                parametros,
            )
            return cur.fetchone()[0]


def detalle_reporte(reporte_id: int) -> dict | None:
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(REPORTE_SELECT + " WHERE r.id = %s", (reporte_id,))
            reporte = cur.fetchone()
            if not reporte:
                return None
            cur.execute(
                """
                SELECT h.id, h.estado_anterior, h.estado_nuevo,
                       to_char(h.cambiado_en, 'YYYY-MM-DD HH24:MI') AS cambiado_en,
                       f.nombre AS funcionario
                FROM historial_estados h
                JOIN funcionarios f ON f.id = h.funcionario_id
                WHERE h.reporte_id = %s
                ORDER BY h.id
                """,
                (reporte_id,),
            )
            reporte["historial"] = cur.fetchall()
            cur.execute(
                """
                SELECT token, mime, ancho, alto, tamano_bytes,
                       descripcion_ia,
                       probabilidad_relacion::float8 AS probabilidad_relacion,
                       categoria_sugerida, subcategoria_sugerida,
                       contiene_rostros, contiene_placas, contiene_documento,
                       to_char(creado_en, 'YYYY-MM-DD HH24:MI') AS creado_en
                  FROM reportes_adjuntos
                 WHERE reporte_id = %s AND estado = 'vinculada'
                 ORDER BY id DESC
                 LIMIT 1
                """,
                (reporte_id,),
            )
            reporte["adjunto"] = cur.fetchone()
            return reporte


def listar_ciudadanos() -> list[dict]:
    """Ciudadanos registrados con el conteo de reportes; nunca el hash."""
    with conectar() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(CIUDADANO_SELECT)
            return cur.fetchall()


def _huella(reportes: list[dict]) -> tuple:
    return tuple(
        (
            r["id"],
            r["estado"],
            r["funcionario_id"],
            r["historial_max"],
        )
        for r in reportes
    )


@app.post("/api/login")
def login(body: LoginRequest):
    """Login de demostración usando los hashes MD5 existentes."""
    try:
        with conectar() as conn:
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


@app.get("/api/admin/catalogo")
def catalogo_admin(_funcionario: dict = Depends(funcionario_requerido)):
    """Categorías, subcategorías y funcionarios para los filtros y la gestión."""
    try:
        with conectar() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    SELECT cat.nombre AS categoria, sub.nombre AS subcategoria
                    FROM categorias cat
                    JOIN subcategorias sub ON sub.categoria_id = cat.id
                    ORDER BY cat.id, sub.id
                    """
                )
                filas = cur.fetchall()
                cur.execute(
                    "SELECT id, nombre, correo FROM funcionarios ORDER BY nombre"
                )
                funcionarios = cur.fetchall()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    categorias: list[dict] = []
    indice: dict[str, dict] = {}
    for fila in filas:
        nombre = fila["categoria"]
        if nombre not in indice:
            indice[nombre] = {"nombre": nombre, "subcategorias": []}
            categorias.append(indice[nombre])
        indice[nombre]["subcategorias"].append(fila["subcategoria"])
    return {"categorias": categorias, "funcionarios": funcionarios}


@app.get("/api/admin/ciudadanos")
def ciudadanos_admin(_funcionario: dict = Depends(funcionario_requerido)):
    """Lista de solo lectura de los ciudadanos registrados desde el chat."""
    try:
        ciudadanos = listar_ciudadanos()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return {"total": len(ciudadanos), "ciudadanos": ciudadanos}


@app.get("/api/admin/reportes")
def reportes_admin(
    categoria: str | None = None,
    subcategoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
    pagina: int = Query(1, ge=1),
    tamano: int = Query(20, ge=1, le=100),
    _funcionario: dict = Depends(funcionario_requerido),
):
    """Lista paginada de reportes con los filtros del geoportal."""
    try:
        total = contar_reportes(
            categoria, subcategoria, urgencia, estado, desde, hasta
        )
        reportes = listar_reportes(
            categoria,
            subcategoria,
            urgencia,
            estado,
            desde,
            hasta,
            limite=tamano,
            offset=(pagina - 1) * tamano,
        )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return {
        "total": total,
        "pagina": pagina,
        "tamano": tamano,
        "paginas": max(1, (total + tamano - 1) // tamano),
        "reportes": reportes,
    }


@app.get("/api/admin/reportes/{reporte_id}")
def reporte_admin(
    reporte_id: int,
    _funcionario: dict = Depends(funcionario_requerido),
):
    """Detalle completo con ciudadano e historial de estados."""
    try:
        reporte = detalle_reporte(reporte_id)
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    if not reporte:
        raise HTTPException(status_code=404, detail="Reporte no encontrado")
    return reporte


@app.get("/api/admin/reportes/{reporte_id}/adjunto")
def adjunto_reporte_admin(
    reporte_id: int,
    _funcionario: dict = Depends(funcionario_requerido),
):
    """Entrega la evidencia fotográfica solo a funcionarios autenticados."""
    try:
        with conectar() as conn:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    SELECT ruta, mime
                      FROM reportes_adjuntos
                     WHERE reporte_id = %s AND estado = 'vinculada'
                     ORDER BY id DESC
                     LIMIT 1
                    """,
                    (reporte_id,),
                )
                adjunto = cur.fetchone()
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    except psycopg.Error:
        raise HTTPException(status_code=500, detail="No se pudo leer la imagen")

    if not adjunto or not adjunto.get("ruta"):
        raise HTTPException(status_code=404, detail="El reporte no tiene foto")

    ruta = ADJUNTOS_DIR / Path(adjunto["ruta"]).name
    if not ruta.is_file():
        raise HTTPException(status_code=404, detail="La foto no está disponible")

    return FileResponse(
        ruta,
        media_type=adjunto.get("mime") or "image/jpeg",
        headers={"Cache-Control": "private, max-age=300"},
    )


@app.post("/api/admin/reportes/{reporte_id}/asignar")
def asignar_reporte(
    reporte_id: int,
    body: AsignarRequest,
    funcionario: dict = Depends(funcionario_requerido),
):
    """Autoasigna el reporte al funcionario autenticado."""
    if body.funcionario_id != funcionario["id"]:
        raise HTTPException(
            status_code=403,
            detail="Solo puedes tomar un reporte para ti.",
        )
    try:
        with conectar() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT estado, funcionario_id FROM reportes "
                        "WHERE id = %s FOR UPDATE",
                        (reporte_id,),
                    )
                    fila = cur.fetchone()
                    if not fila:
                        raise HTTPException(
                            status_code=404, detail="Reporte no encontrado"
                        )
                    estado, asignado = fila
                    if estado == "cerrada":
                        raise HTTPException(
                            status_code=409,
                            detail="El reporte está cerrado y no se puede tomar.",
                        )
                    if asignado is not None and asignado != funcionario["id"]:
                        raise HTTPException(
                            status_code=409,
                            detail="El reporte ya está asignado a otro funcionario.",
                        )
                    cur.execute(
                        "UPDATE reportes SET funcionario_id = %s WHERE id = %s",
                        (funcionario["id"], reporte_id),
                    )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return detalle_reporte(reporte_id)


@app.post("/api/admin/reportes/{reporte_id}/estado")
def cambiar_estado(
    reporte_id: int,
    body: EstadoRequest,
    funcionario: dict = Depends(funcionario_requerido),
):
    """Cambia el estado solo con transiciones válidas y registra el historial."""
    nuevo = (body.estado or "").strip()
    try:
        with conectar() as conn:
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(
                        "SELECT estado, funcionario_id FROM reportes "
                        "WHERE id = %s FOR UPDATE",
                        (reporte_id,),
                    )
                    fila = cur.fetchone()
                    if not fila:
                        raise HTTPException(
                            status_code=404, detail="Reporte no encontrado"
                        )
                    anterior, asignado = fila
                    if asignado != funcionario["id"]:
                        raise HTTPException(
                            status_code=409,
                            detail=(
                                "Toma el reporte antes de cambiar su estado."
                                if asignado is None
                                else "El reporte está asignado a otro funcionario."
                            ),
                        )
                    if nuevo not in TRANSICIONES.get(anterior, set()):
                        raise HTTPException(
                            status_code=409,
                            detail=(
                                f"No se puede pasar de '{anterior}' a '{nuevo}'. "
                                "El flujo válido es pendiente → en atencion → cerrada."
                            ),
                        )
                    cur.execute(
                        "UPDATE reportes SET estado = %s WHERE id = %s",
                        (nuevo, reporte_id),
                    )
                    cur.execute(
                        """
                        INSERT INTO historial_estados
                            (reporte_id, funcionario_id, estado_anterior,
                             estado_nuevo)
                        VALUES (%s, %s, %s, %s)
                        """,
                        (reporte_id, funcionario["id"], anterior, nuevo),
                    )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )
    return detalle_reporte(reporte_id)


@app.get("/api/admin/dashboard")
def dashboard_admin(
    categoria: str | None = None,
    subcategoria: str | None = None,
    urgencia: str | None = None,
    estado: str | None = None,
    desde: str | None = None,
    hasta: str | None = None,
    _funcionario: dict = Depends(funcionario_requerido),
):
    """Datos agregados para el dashboard administrativo."""
    try:
        reportes = listar_reportes(
            categoria, subcategoria, urgencia, estado, desde, hasta
        )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    total = len(reportes)
    pendientes = sum(1 for r in reportes if r["estado"] == "pendiente")
    en_atencion = sum(1 for r in reportes if r["estado"] == "en atencion")
    cerradas = sum(1 for r in reportes if r["estado"] == "cerrada")
    altas_abiertas = sum(
        1
        for r in reportes
        if r["urgencia"] == "alta" and r["estado"] != "cerrada"
    )

    resoluciones = [
        _horas_entre(r["creado_en"], r["cerrado_en"])
        for r in reportes
        if r.get("cerrado_en")
    ]
    resoluciones = [horas for horas in resoluciones if horas is not None]
    promedio = round(sum(resoluciones) / len(resoluciones), 1) if resoluciones else 0

    por_categoria: dict[str, int] = {}
    por_estado: dict[str, int] = {}
    por_urgencia: dict[str, int] = {}
    por_fecha: dict[str, int] = {}
    por_funcionario: dict[str, dict] = {}
    mapa = []

    for reporte in reportes:
        por_categoria[reporte["categoria"]] = (
            por_categoria.get(reporte["categoria"], 0) + 1
        )
        por_estado[reporte["estado"]] = por_estado.get(reporte["estado"], 0) + 1
        por_urgencia[reporte["urgencia"]] = (
            por_urgencia.get(reporte["urgencia"], 0) + 1
        )
        por_fecha[reporte["fecha"]] = por_fecha.get(reporte["fecha"], 0) + 1

        nombre_funcionario = reporte["funcionario"] or "Sin asignar"
        carga = por_funcionario.setdefault(
            nombre_funcionario, {"total": 0, "abiertos": 0, "cerrados": 0}
        )
        carga["total"] += 1
        if reporte["estado"] == "cerrada":
            carga["cerrados"] += 1
        else:
            carga["abiertos"] += 1

        if reporte["latitud"] is not None and reporte["longitud"] is not None:
            mapa.append(
                {
                    "lat": reporte["latitud"],
                    "lon": reporte["longitud"],
                    "urgencia": reporte["urgencia"],
                }
            )

    return {
        "kpis": {
            "total": total,
            "pendientes": pendientes,
            "en_atencion": en_atencion,
            "cerradas": cerradas,
            "alta_urgencia_abiertas": altas_abiertas,
            "tiempo_promedio_resolucion_horas": promedio,
            "porcentaje_resolucion": round(
                (cerradas / total) * 100, 1
            ) if total else 0,
        },
        "reportes": [
            {
                "id": reporte["id"],
                "codigo_seguimiento": reporte["codigo_seguimiento"],
                "ciudadano_id": reporte["ciudadano_id"],
                "ciudadano": reporte["ciudadano"],
                "categoria": reporte["categoria"],
                "subcategoria": reporte["subcategoria"],
                "ubicacion": reporte["ubicacion"],
                "lat": reporte["latitud"],
                "lon": reporte["longitud"],
                "urgencia": reporte["urgencia"],
                "estado": reporte["estado"],
                "creado_en": reporte["creado_en"],
                "cerrado_en": reporte["cerrado_en"],
                "funcionario_id": reporte["funcionario_id"],
                "funcionario": reporte["funcionario"],
                "fecha": reporte["fecha"],
                "hora": _hora_creado(reporte["creado_en"]),
            }
            for reporte in reportes
        ],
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
        "por_urgencia": [
            {"urgencia": nombre, "total": cantidad}
            for nombre, cantidad in sorted(por_urgencia.items())
        ],
        "evolucion": [
            {"fecha": fecha, "total": cantidad}
            for fecha, cantidad in sorted(por_fecha.items())
        ],
        "carga_funcionario": [
            {"funcionario": nombre, **carga}
            for nombre, carga in sorted(
                por_funcionario.items(), key=lambda item: item[1]["total"],
                reverse=True,
            )
        ],
        "mapa": mapa,
    }


@app.post("/api/admin/dashboard/insight")
async def dashboard_insight(
    body: InsightRequest,
    _funcionario: dict = Depends(funcionario_requerido),
):
    """Análisis local con hechos agregados del dashboard interno."""
    try:
        reportes = listar_reportes(
            body.categoria,
            body.subcategoria,
            body.urgencia,
            body.estado,
            body.desde,
            body.hasta,
        )
    except psycopg.OperationalError:
        raise HTTPException(
            status_code=503, detail="No se pudo conectar con PostgreSQL"
        )

    if body.funcionario:
        if body.funcionario == "sin":
            reportes = [
                r for r in reportes if r.get("funcionario_id") is None
            ]
        else:
            reportes = [
                r
                for r in reportes
                if str(r.get("funcionario_id")) == str(body.funcionario)
            ]

    return await generar_insight(
        reportes,
        body.model_dump(exclude_none=True),
        modo="admin",
        grafico=body.grafico,
    )


def _hora_creado(creado_en: str | None) -> int:
    """Hora local (0-23) tal como la guarda PostgreSQL, sin desfase del navegador."""
    if creado_en and len(creado_en) >= 13:
        try:
            return min(23, max(0, int(creado_en[11:13])))
        except ValueError:
            pass
    return 0


def _horas_entre(inicio: str | None, fin: str | None) -> float | None:
    if not inicio or not fin:
        return None
    try:
        fecha_inicio = datetime.strptime(inicio, "%Y-%m-%d %H:%M")
        fecha_fin = datetime.strptime(fin, "%Y-%m-%d %H:%M")
    except ValueError:
        return None
    return max(0.0, (fecha_fin - fecha_inicio).total_seconds() / 3600)


@app.websocket("/ws/reportes")
async def ws_reportes(websocket: WebSocket):
    """Envía el estado inicial y luego cualquier cambio de reporte o estado."""
    await websocket.accept()
    try:
        reportes = await asyncio.to_thread(listar_reportes)
        await websocket.send_json({"tipo": "inicial", "reportes": reportes})
        huella = _huella(reportes)

        while True:
            await asyncio.sleep(3)
            actuales = await asyncio.to_thread(listar_reportes)
            nueva_huella = _huella(actuales)
            if nueva_huella != huella:
                huella = nueva_huella
                await websocket.send_json(
                    {"tipo": "actualizacion", "reportes": actuales}
                )
    except WebSocketDisconnect:
        return
    except Exception:
        return


# El login se sirve en /, el geoportal en /geoportal/ y el dashboard en /dashboard/
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="admisha")
