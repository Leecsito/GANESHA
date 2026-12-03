# -*- coding: utf-8 -*-
"""Pruebas de privacidad del portal público viewesha (solo lectura)."""

import json
import re
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import viewesha.viewesha as viewesha


def claves(valor, acumulado=None):
    """Recolecta todas las claves de un JSON anidado."""
    if acumulado is None:
        acumulado = set()
    if isinstance(valor, dict):
        for clave, contenido in valor.items():
            acumulado.add(clave)
            claves(contenido, acumulado)
    elif isinstance(valor, list):
        for item in valor:
            claves(item, acumulado)
    return acumulado


def reporte(
    categoria="Vías y tránsito",
    subcategoria="Bache",
    estado="pendiente",
    urgencia="media",
    fecha="2026-11-10",
    cerrado_en=None,
    lat=-1.6631,
    lon=-78.6541,
    ubicacion="Av. Daniel León Borja 123",
):
    return {
        "categoria": categoria,
        "subcategoria": subcategoria,
        "estado": estado,
        "urgencia": urgencia,
        "fecha": fecha,
        "cerrado_en": cerrado_en,
        "lat": lat,
        "lon": lon,
        "ubicacion": ubicacion,
    }


class PrivacidadVieweshaTest(unittest.TestCase):
    def setUp(self):
        viewesha._intentos.clear()
        self.cliente = TestClient(viewesha.app)

    def test_panel_sql_no_selecciona_datos_personales(self):
        sql = viewesha.PANEL_SQL.lower()
        for prohibido in (
            "c.cedula",
            "c.nombre",
            "c.telefono",
            "c.correo",
            "r.descripcion",
            "funcionarios",
            "ciudadano_id",
            "funcionario_id",
            "descripcion_ia",
            "reportes_adjuntos",
        ):
            self.assertNotIn(prohibido, sql)
        # La ubicación se usa solo para nombrar zonas agregadas; nunca se
        # devuelve por reporte.
        self.assertIn("r.ubicacion", sql)
        self.assertIn("round(r.latitud::numeric, 3)", sql)
        self.assertIn("round(r.longitud::numeric, 3)", sql)
        self.assertIn("to_char(r.creado_en, 'yyyy-mm-dd') as fecha", sql)
        self.assertIn("as cerrado_en", sql)

    def test_reporte_publico_tiene_solo_ocho_claves(self):
        fila = {
            "categoria": "Residuos",
            "subcategoria": "Basura no recolectada",
            "estado": "cerrada",
            "urgencia": "media",
            "fecha": "2026-11-01",
            "cerrado_en": "2026-11-02",
            "lat": -1.66349,
            "lon": -78.65451,
            "creado_en": "2026-11-01 10:42",
            "id": 3,
            "codigo_seguimiento": "K7M2P-Q9XR4",
            "ciudadano_id": 7,
            "funcionario_id": 2,
            "cedula": "0100000017",
            "nombre": "Ana Prueba",
            "telefono": "0990000000",
            "correo": "ana@prueba.test",
            "descripcion": "Texto completo con datos personales",
            "funcionario": "María Guamán",
            "ubicacion": "Calle Secreta",
        }
        publico = viewesha.serializar_reporte(fila)
        self.assertEqual(
            set(publico),
            {
                "categoria",
                "subcategoria",
                "estado",
                "urgencia",
                "fecha",
                "cerrado_en",
                "lat",
                "lon",
            },
        )
        self.assertEqual(publico["lat"], -1.663)
        self.assertEqual(publico["lon"], -78.655)
        self.assertRegex(publico["fecha"], r"^\d{4}-\d{2}-\d{2}$")
        self.assertRegex(publico["cerrado_en"], r"^\d{4}-\d{2}-\d{2}$")
        texto = json.dumps(publico, ensure_ascii=False)
        for sensible in (
            "0100000017",
            "Ana Prueba",
            "0990000000",
            "ana@prueba.test",
            "Descripción completa",
            "María Guamán",
            "Calle Secreta",
            "K7M2P",
        ):
            self.assertNotIn(sensible, texto)

    def test_panel_endpoint_no_expone_campos_sensibles(self):
        filas = [
            {
                **reporte(estado="cerrada", cerrado_en="2026-11-02"),
                "creado_en": "2026-11-01 10:00",
                "creado_ts": "2026-11-01 10:00:00",
                "cerrado_ts": "2026-11-04 10:00:00",
                "id": 3,
                "ciudadano_id": 7,
                "funcionario_id": 2,
                "cedula": "0100000017",
                "nombre": "Ana Prueba",
                "telefono": "0990000000",
                "correo": "ana@prueba.test",
                "descripcion": "Descripción completa del reporte",
                "funcionario": "María Guamán",
                "ubicacion": "Calle Secreta",
                "latitud": -1.66349,
                "longitud": -78.65451,
            }
        ]
        with patch.object(
            viewesha, "consultar_panel", lambda *args, **kwargs: filas
        ):
            respuesta = self.cliente.get("/api/publico/panel")
        self.assertEqual(respuesta.status_code, 200)
        data = respuesta.json()
        self.assertEqual(set(data), {"kpis", "reportes", "horas", "zonas"})
        self.assertEqual(len(data["horas"]), 24)
        self.assertEqual(len(data["reportes"]), 1)
        self.assertEqual(
            set(data["reportes"][0]),
            {
                "categoria",
                "subcategoria",
                "estado",
                "urgencia",
                "fecha",
                "cerrado_en",
                "lat",
                "lon",
            },
        )
        self.assertEqual(
            set(data["kpis"]),
            {
                "total",
                "pendientes",
                "en_atencion",
                "cerradas",
                "tasa_cierre",
                "tiempo_promedio_resolucion",
            },
        )
        self.assertEqual(data["kpis"]["tiempo_promedio_resolucion"], 3.0)
        for lat, lon in (
            (data["reportes"][0]["lat"], data["reportes"][0]["lon"]),
        ):
            self.assertEqual(len(str(lat).split(".")[-1]), 3)
            self.assertEqual(len(str(lon).split(".")[-1]), 3)

        texto = json.dumps(data, ensure_ascii=False)
        for sensible in (
            "0100000017",
            "Ana Prueba",
            "0990000000",
            "ana@prueba.test",
            "Descripción completa",
            "María Guamán",
            "Calle Secreta",
            "ciudadano_id",
            "funcionario_id",
            "descripcion",
            "creado_en",
            "creado_ts",
            "cerrado_ts",
            "codigo_seguimiento",
        ):
            self.assertNotIn(sensible, texto)

        nombres_claves = claves(data)
        for prohibida in (
            "id",
            "cedula",
            "nombre",
            "telefono",
            "correo",
            "descripcion",
            "ubicacion",
            "funcionario",
            "codigo_seguimiento",
        ):
            self.assertNotIn(prohibida, nombres_claves)

    def test_zonas_solo_agrupan_tres_o_mas_reportes(self):
        filas = [
            reporte(lat=-1.6631, lon=-78.6541, ubicacion="Av. Daniel León Borja 123"),
            reporte(lat=-1.6632, lon=-78.6542, ubicacion="Av. Daniel León Borja 456"),
            reporte(lat=-1.6633, lon=-78.6543, ubicacion="Av. Daniel León Borja"),
            reporte(lat=-1.6700, lon=-78.6600, ubicacion="Calle Espejo 10"),
            reporte(lat=-1.6701, lon=-78.6601, ubicacion="Calle Espejo 20"),
        ]
        data = viewesha.construir_panel(filas)
        self.assertEqual(len(data["zonas"]), 1)
        self.assertEqual(data["zonas"][0]["zona"], "Av. Daniel León Borja")
        self.assertEqual(data["zonas"][0]["total"], 3)
        self.assertNotIn("lat", data["zonas"][0])
        self.assertNotIn("lon", data["zonas"][0])
        self.assertNotIn("-1.663", json.dumps(data["zonas"]))
        self.assertNotIn("123", data["zonas"][0]["zona"])

    def test_kpis_y_tiempo_promedio_en_dias(self):
        filas = [
            reporte(estado="cerrada", fecha="2026-11-01", cerrado_en="2026-11-03"),
            reporte(estado="cerrada", fecha="2026-11-01", cerrado_en="2026-11-05"),
            reporte(estado="en atencion"),
            reporte(estado="pendiente"),
        ]
        data = viewesha.construir_panel(filas)
        self.assertEqual(data["kpis"]["total"], 4)
        self.assertEqual(data["kpis"]["cerradas"], 2)
        self.assertEqual(data["kpis"]["en_atencion"], 1)
        self.assertEqual(data["kpis"]["pendientes"], 1)
        self.assertEqual(data["kpis"]["tasa_cierre"], 50.0)
        self.assertEqual(data["kpis"]["tiempo_promedio_resolucion"], 3.0)

    def test_horas_agregadas_sin_timestamps_por_reporte(self):
        filas = [
            {**reporte(), "creado_en": "2026-11-01 08:15"},
            {**reporte(), "creado_en": "2026-11-01 08:45"},
            {**reporte(), "creado_en": "2026-11-01 17:05"},
        ]
        data = viewesha.construir_panel(filas)
        self.assertEqual(len(data["horas"]), 24)
        self.assertEqual(data["horas"][8], 2)
        self.assertEqual(data["horas"][17], 1)
        texto = json.dumps(data["horas"])
        self.assertNotIn("08:15", texto)
        self.assertNotIn("creado_en", texto)

    def test_tiempo_promedio_sin_cerradas_es_nulo(self):
        data = viewesha.construir_panel([reporte()])
        self.assertIsNone(data["kpis"]["tiempo_promedio_resolucion"])

    def test_panel_pasa_urgencia_al_backend(self):
        capturado = {}

        def falso(categoria=None, urgencia=None, estado=None, desde=None, hasta=None):
            capturado.update(
                {
                    "categoria": categoria,
                    "urgencia": urgencia,
                    "estado": estado,
                    "desde": desde,
                    "hasta": hasta,
                }
            )
            return []

        with patch.object(viewesha, "consultar_panel", falso):
            respuesta = self.cliente.get(
                "/api/publico/panel?urgencia=alta&categoria=Residuos"
            )
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(capturado["urgencia"], "alta")
        self.assertEqual(capturado["categoria"], "Residuos")

    def test_consulta_construida_sin_datos_sensibles(self):
        reporte_data = {
            "codigo_seguimiento": "K7M2P-Q9XR4",
            "categoria": "Vías y tránsito",
            "subcategoria": "Bache",
            "estado": "en atencion",
            "urgencia": "media",
            "ubicacion": "Calle Ficticia",
            "creado_en": "2026-11-10 10:00",
            "descripcion": "Descripción del problema",
            "cedula": "0100000017",
            "nombre": "Ana Prueba",
            "telefono": "0990000000",
            "correo": "ana@prueba.test",
            "funcionario": "María Guamán",
            "ciudadano_id": 7,
            "funcionario_id": 2,
        }
        historial = [
            {
                "estado_anterior": "pendiente",
                "estado_nuevo": "en atencion",
                "cambiado_en": "2026-11-11 09:00",
                "funcionario": "María Guamán",
                "funcionario_id": 2,
            }
        ]
        data = viewesha.construir_consulta(reporte_data, historial)
        texto = json.dumps(data, ensure_ascii=False)
        for sensible in (
            "0100000017",
            "Ana Prueba",
            "0990000000",
            "ana@prueba.test",
            "María Guamán",
            "ciudadano_id",
            "funcionario_id",
        ):
            self.assertNotIn(sensible, texto)
        self.assertNotIn("id", claves(data))
        self.assertEqual(len(data["historial"]), 1)
        self.assertNotIn("funcionario", data["historial"][0])

    def test_consulta_incorrecta_es_generica(self):
        class CursorFalso:
            def execute(self, *args, **kwargs):
                return None

            def fetchone(self):
                return None

            def fetchall(self):
                return []

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        class ConexionFalsa:
            def cursor(self, *args, **kwargs):
                return CursorFalso()

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with patch.object(viewesha, "conectar", lambda: ConexionFalsa()):
            respuesta = self.cliente.post(
                "/api/publico/consulta",
                json={
                    "codigo": "K7M2P-Q9XR4",
                    "cedula_ultimos4": "0000",
                },
            )
        self.assertEqual(respuesta.status_code, 404)
        self.assertEqual(
            respuesta.json()["detail"],
            "No se encontró un reporte con esos datos",
        )

    def test_limite_de_intentos_por_ip(self):
        for _ in range(viewesha.LIMITE_INTENTOS):
            self.assertTrue(viewesha.permitir_intento("10.0.0.1"))
        self.assertFalse(viewesha.permitir_intento("10.0.0.1"))
        self.assertTrue(viewesha.permitir_intento("10.0.0.2"))


if __name__ == "__main__":
    unittest.main()
