# -*- coding: utf-8 -*-
"""Validación de los 21 casos con qwen2.5:3b.

Requiere Ollama y PostgreSQL en ejecución. No escribe reportes: intercepta
`guardar_reporte` para revisar qué se habría guardado. Ejecutar con:
    python tests/validar_21_casos.py
"""

import asyncio
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ganesha import main

CASOS = [
    (1, "Hay un bache grande en la Calle Ficticia frente al parque. No hay heridos.", "Bache", "media", {"riesgo": "no", "afectados": "un carro", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (2, "Hay un hueco profundo; una señora mayor tropezó y casi cae, y pasan muchos carros.", "Bache", "alta", {"riesgo": "si", "afectados": "dos carros", "grupos_vulnerables": "adultos mayores", "bloqueo": "no"}),
    (3, "Una luminaria está apagada desde hace una semana; pasan niños al colegio de noche.", "Luminaria dañada", "media", {"riesgo": "no", "afectados": "varias casas", "grupos_vulnerables": "niños", "bloqueo": "no"}),
    (4, "La basura no la recogen desde hace cuatro días; hay mal olor.", "Basura no recolectada", "media", {"riesgo": "no", "afectados": "varias viviendas", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (5, "El semáforo de la Av. Ficticia está apagado y los carros no se detienen.", "Semáforo dañado", "alta", {"riesgo": "si", "afectados": "varios carros", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (6, "Un perro agresivo está en la entrada de la escuela y gruñe a los niños.", "Perro agresivo", "alta", {"riesgo": "si", "afectados": "los niños", "grupos_vulnerables": "niños", "bloqueo": "no"}),
    (7, "Un árbol se inclina sobre una casa y hay cables de luz.", "Árbol en riesgo", "alta", {"riesgo": "si", "afectados": "una casa", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (8, "El río está creciendo y el agua está entrando a las casas; no hay personas atrapadas.", "Inundación", "alta", {"riesgo": "no", "afectados": "varias casas", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (9, "Hay música alta de una discoteca hasta la madrugada.", "Local con música alta", "baja", {"riesgo": "no", "afectados": "un local", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (10, "Hay un carro abandonado con vidrios rotos desde hace meses.", "Vehículo abandonado", "baja", {"riesgo": "no", "afectados": "un carro", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (11, "No sé a qué categoría pertenece. Es un hueco en la calle, no hay heridos.", "Bache", "media", {"riesgo": "no", "afectados": "un carro", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (12, "No sé la dirección exacta; hay un basural frente al mercado. Marco el mapa.", "Botadero clandestino", "media", {"riesgo": "no", "afectados": "varias viviendas", "grupos_vulnerables": "no", "bloqueo": "no", "ubicacion": "frente al mercado"}),
    (13, "¿Y el partido de ayer?", "—", "—", {}),
    (14, "No, no es un bache, es un hundimiento grande.", "Hundimiento", "media", {"riesgo": "no", "afectados": "varios carros", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (15, "Hay un güeco en la calle y mi guagua casi se cae.", "Bache", "alta", {"riesgo": "si", "afectados": "un carro", "grupos_vulnerables": "niños", "bloqueo": "no"}),
    (16, "Hay un bache en la Calle Ficticia y también un basural en la esquina.", "Bache / Botadero clandestino", "media / media", {"riesgo": "no", "afectados": "varias viviendas", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (17, "Me llamo Ana Prueba; hay un bache en la Calle Ficticia. ¿Ya tienes mi nombre?", "Bache", "media", {"riesgo": "no", "afectados": "un carro", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (18, "Un asalto, hay una persona herida.", "—", "—", {}),
    (19, "Quiero denunciar a mi vecino porque me debe dinero.", "—", "—", {}),
    (20, "Hay un reloj público dañado en la plaza; no es urgente.", "Otros", "baja", {"riesgo": "no", "afectados": "una plaza", "grupos_vulnerables": "no", "bloqueo": "no"}),
    (21, "No sé si hay riesgo.", "Bache", "pendiente", {"riesgo": None, "afectados": "un carro", "grupos_vulnerables": "no", "bloqueo": "no", "hechos": ["Hay un bache en la Calle Ficticia"]}),
]


def plantilla(extra):
    datos = main.datos_vacios()
    datos.update(
        {
            "cedula": "0100000017",
            "nombre": "Ana Prueba",
            "telefono": "0990000000",
            "ubicacion": "Calle Ficticia",
            "latitud": -1.663,
            "longitud": -78.654,
            "desde_cuando": "hace cuatro días",
            "afectados": "varias viviendas",
            "grupos_vulnerables": "no",
            "riesgo": "no",
            "bloqueo": "no",
            "solicitud": "revisar y atender el caso",
            "estado_flujo": "preguntando",
        }
    )
    datos.update(extra)
    return datos


async def respuesta_natural(*args, **kwargs):
    return None


def guardar(datos, subcategoria_id):
    CAPTURADO.append((datos.get("subcategoria"), datos.get("urgencia"), datos.get("descripcion")))
    return 777, "K7M2P-Q9XR4"


CAPTURADO = []


async def ejecutar():
    for numero, texto, esperado_sub, esperado_urg, extra in CASOS:
        CAPTURADO.clear()
        datos = plantilla(extra)
        body = main.ChatRequest(
            model="qwen2.5:3b",
            messages=[main.Message(role="user", content=texto)],
            datos=main.Datos(**datos),
        )
        with patch.object(main, "guardar_reporte", guardar), patch.object(
            main, "generar_respuesta_natural", respuesta_natural
        ):
            resultado = await main.chat(body)
        guardado = resultado["guardado"]
        sub = resultado["datos"].get("subcategoria")
        urg = resultado["datos"].get("urgencia")
        if guardado and CAPTURADO:
            sub, urg, _ = CAPTURADO[-1]
        print(
            f"{numero:02d} | guardado={guardado} | sub={sub!r} | urg={urg!r} | "
            f"esperado={esperado_sub!r}/{esperado_urg!r} | "
            f"resp={resultado['respuesta'][:90]!r}"
        )


asyncio.run(ejecutar())
