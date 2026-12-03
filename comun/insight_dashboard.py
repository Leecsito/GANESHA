"""Análisis local de dashboards: hechos deterministas + redacción con Ollama."""

import hashlib
import json
import re
import threading
import time
from collections import Counter
from datetime import date, datetime, timedelta

import httpx

MODELO = "qwen2.5:3b"
OLLAMA_URL = "http://127.0.0.1:11434/api/chat"
CACHE_TTL = 300
CACHE_MAX = 120
_CACHE: dict[str, tuple[float, dict]] = {}
_LOCK = threading.Lock()


def _fecha(valor) -> date | None:
    texto = str(valor or "").strip()[:10]
    try:
        return date.fromisoformat(texto)
    except ValueError:
        return None


def _nombre_zona(ubicacion) -> str:
    texto = str(ubicacion or "").split(",")[0].strip()
    texto = re.sub(
        r"\s+(?:#|n\.?[ºo]|no\.?)?\s*\d+[a-zA-Z]?\s*$",
        "",
        texto,
        flags=re.IGNORECASE,
    )
    return texto.strip(" .,-")[:90] or "Sector sin nombre"


def _porcentaje(parte: int, total: int) -> float:
    return round(parte * 100 / total, 1) if total else 0.0


def construir_hechos(
    reportes: list[dict],
    filtros: dict,
    horas: list[int] | None = None,
    zonas: list[dict] | None = None,
) -> dict:
    total = len(reportes)
    categorias = Counter(r.get("categoria") or "Sin categoría" for r in reportes)
    subcategorias = Counter(r.get("subcategoria") or "Sin dato" for r in reportes)
    estados = Counter(r.get("estado") or "sin estado" for r in reportes)
    urgencias = Counter(r.get("urgencia") or "sin urgencia" for r in reportes)
    cat, cat_n = categorias.most_common(1)[0] if categorias else ("Sin categoría", 0)
    sub, sub_n = subcategorias.most_common(1)[0] if subcategorias else ("Sin dato", 0)
    cerradas = estados.get("cerrada", 0)
    alta_abierta = sum(
        1
        for r in reportes
        if r.get("urgencia") == "alta" and r.get("estado") != "cerrada"
    )

    if horas is None:
        horas = [0] * 24
        for r in reportes:
            try:
                hora = int(str(r.get("hora", ""))[:2])
            except ValueError:
                hora = None
            if hora is None:
                texto = str(r.get("creado_en") or "")
                hora = int(texto[11:13]) if len(texto) >= 13 and texto[11:13].isdigit() else None
            if hora is not None and 0 <= hora <= 23:
                horas[hora] += 1
    pico = max(range(24), key=lambda h: horas[h]) if any(horas) else 0
    pico_n = horas[pico] if any(horas) else 0

    fechas = [f for r in reportes if (f := _fecha(r.get("fecha") or r.get("creado_en")))]
    fin = _fecha(filtros.get("hasta")) or (max(fechas) if fechas else date.today())
    inicio = _fecha(filtros.get("desde")) or (fin - timedelta(days=29))
    dias = max(1, (fin - inicio).days + 1)
    anterior_inicio = inicio - timedelta(days=dias)
    anterior_fin = inicio - timedelta(days=1)
    actual_n = sum(1 for f in fechas if inicio <= f <= fin)
    anterior_n = sum(1 for f in fechas if anterior_inicio <= f <= anterior_fin)
    variacion = round((actual_n - anterior_n) * 100 / anterior_n, 1) if anterior_n else None

    if zonas:
        zona_lider = max(zonas, key=lambda z: z.get("total", 0))
        zona_nombre = zona_lider.get("zona") or "Sin zona"
        zona_total = int(zona_lider.get("total", 0))
        zona_abiertos = int(zona_lider.get("abiertos", 0))
    else:
        nombres = Counter(_nombre_zona(r.get("ubicacion")) for r in reportes)
        zona_nombre, zona_total = nombres.most_common(1)[0] if nombres else ("Sin zona", 0)
        zona_abiertos = sum(
            1
            for r in reportes
            if _nombre_zona(r.get("ubicacion")) == zona_nombre
            and r.get("estado") != "cerrada"
        )

    datos = {
        "total": total,
        "categoria_lider": cat,
        "categoria_total": cat_n,
        "categoria_pct": _porcentaje(cat_n, total),
        "subcategoria_lider": sub,
        "subcategoria_total": sub_n,
        "subcategoria_pct": _porcentaje(sub_n, total),
        "hora_pico": f"{pico:02d}:00",
        "hora_pico_total": pico_n,
        "tendencia_actual": actual_n,
        "tendencia_anterior": anterior_n,
        "tendencia_variacion_pct": variacion,
        "tasa_cierre_pct": _porcentaje(cerradas, total),
        "urgencia_alta_abierta": alta_abierta,
        "zona_lider": zona_nombre,
        "zona_total": zona_total,
        "zona_abiertos": zona_abiertos,
    }
    numeros = {
        str(total),
        str(cat_n),
        str(sub_n),
        str(pico),
        str(pico_n),
        str(actual_n),
        str(anterior_n),
        str(alta_abierta),
        str(zona_total),
        str(zona_abiertos),
        f"{datos['categoria_pct']:.1f}",
        f"{datos['subcategoria_pct']:.1f}",
        f"{datos['tasa_cierre_pct']:.1f}",
        f"{pico:02d}",
    }
    if variacion is not None:
        numeros.add(f"{abs(variacion):.1f}")
    entidades = {cat, sub, zona_nombre, "Alta", "Media", "Baja", "Pendiente", "En atención", "Cerrada"}
    return {"datos": datos, "numeros": numeros, "entidades": entidades}


def plantilla(hechos: dict) -> list[str]:
    d = hechos["datos"]
    hallazgos = [
        f"{d['categoria_lider']} es la categoría líder: {d['categoria_total']} de {d['total']} reportes ({d['categoria_pct']:.1f} %).",
        f"{d['subcategoria_lider']} es el problema más reportado ({d['subcategoria_total']} reportes, {d['subcategoria_pct']:.1f} %); conviene priorizar su atención.",
        f"La hora pico es {d['hora_pico']} con {d['hora_pico_total']} reportes.",
        f"La tasa de cierre es {d['tasa_cierre_pct']:.1f} % y hay {d['urgencia_alta_abierta']} reportes de urgencia alta abiertos.",
        f"{d['zona_lider']} lidera las zonas con {d['zona_total']} reportes; conviene revisar sus {d['zona_abiertos']} casos abiertos.",
    ]
    if d["tendencia_variacion_pct"] is not None:
        signo = "subieron" if d["tendencia_variacion_pct"] >= 0 else "bajaron"
        hallazgos.insert(
            3,
            f"Los reportes {signo} un {abs(d['tendencia_variacion_pct']):.1f} % frente al período anterior ({d['tendencia_actual']} vs. {d['tendencia_anterior']}).",
        )
    return hallazgos[:5]


def _numeros_texto(texto: str) -> set[str]:
    return {
        token.replace(",", ".")
        for token in re.findall(r"\d+(?:[.,]\d+)?", texto or "")
    }


def _nombres_texto(texto: str) -> set[str]:
    patron = re.compile(
        r"\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+(?:de|del|la|las|el|los)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+|\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)+"
    )
    return set(patron.findall(texto or ""))


def validar_hallazgos(hallazgos: list[str], hechos: dict) -> bool:
    if not isinstance(hallazgos, list) or not 3 <= len(hallazgos) <= 5:
        return False
    texto = " ".join(str(h) for h in hallazgos)
    numeros = _numeros_texto(texto)
    if not numeros.issubset(hechos["numeros"]):
        return False
    for nombre in _nombres_texto(texto):
        if nombre not in hechos["entidades"]:
            return False
    return True


async def _ollama(hechos: dict, grafico: str | None = None) -> list[str] | None:
    prompt = (
        f"Analiza el gráfico '{grafico or 'general'}' del dashboard municipal. "
        "Redacta entre 3 y 5 hallazgos breves en español claro. "
        "Cada hallazgo debe incluir una recomendación. Usa SOLO los hechos entregados; "
        "no inventes números, porcentajes, categorías, zonas ni nombres. No calcules "
        "porcentajes nuevos: usa solo los que aparecen en los hechos. Devuelve exactamente "
        'un objeto JSON con la clave "hallazgos" y una lista de cadenas; no devuelvas '
        "objetos dentro de la lista. Hechos: "
        + json.dumps(hechos["datos"], ensure_ascii=False)
    )
    payload = {
        "model": MODELO,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
        "format": {
            "type": "object",
            "properties": {
                "hallazgos": {"type": "array", "items": {"type": "string"}}
            },
            "required": ["hallazgos"],
        },
        "options": {"temperature": 0},
    }
    try:
        async with httpx.AsyncClient(timeout=90) as client:
            respuesta = await client.post(OLLAMA_URL, json=payload)
            respuesta.raise_for_status()
            contenido = respuesta.json()["message"]["content"]
        datos = json.loads(contenido)
        if isinstance(datos, dict):
            crudos = datos.get("hallazgos")
        elif isinstance(datos, list):
            crudos = datos
        else:
            crudos = None
        if not isinstance(crudos, list):
            return None
        hallazgos = []
        for item in crudos:
            if isinstance(item, str):
                hallazgos.append(item)
            elif isinstance(item, dict):
                hecho = item.get("hallazgo") or item.get("que_muestra") or ""
                recomendacion = item.get("recomendacion") or item.get("recomendación") or ""
                texto = f"{hecho} {recomendacion}".strip()
                if texto:
                    hallazgos.append(texto)
        return hallazgos[:5]
    except (httpx.HTTPError, KeyError, TypeError, ValueError, json.JSONDecodeError):
        return None


async def generar_insight(
    reportes: list[dict],
    filtros: dict,
    horas: list[int] | None = None,
    zonas: list[dict] | None = None,
    modo: str = "publico",
    grafico: str | None = None,
) -> dict:
    hechos = construir_hechos(reportes, filtros, horas, zonas)
    if hechos["datos"]["total"] < 5:
        return {
            "hallazgos": ["Datos insuficientes para un análisis confiable."],
            "fuente": "insuficiente",
            "total": hechos["datos"]["total"],
        }
    clave = hashlib.sha256(
        json.dumps(
            {"modo": modo, "grafico": grafico, "filtros": filtros, "hechos": hechos["datos"]},
            sort_keys=True,
            ensure_ascii=False,
        ).encode()
    ).hexdigest()
    with _LOCK:
        guardado = _CACHE.get(clave)
        if guardado and time.time() - guardado[0] < CACHE_TTL:
            return {**guardado[1], "cache": True}
    hallazgos = await _ollama(hechos, grafico)
    if not hallazgos or not validar_hallazgos(hallazgos, hechos):
        hallazgos = plantilla(hechos)
        fuente = "plantilla"
    else:
        fuente = "ia"
    resultado = {"hallazgos": hallazgos, "fuente": fuente, "total": hechos["datos"]["total"]}
    with _LOCK:
        if len(_CACHE) >= CACHE_MAX:
            _CACHE.pop(next(iter(_CACHE)))
        _CACHE[clave] = (time.time(), resultado)
    return resultado
