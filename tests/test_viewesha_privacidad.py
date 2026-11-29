# -*- coding: utf-8 -*-
"""Pruebas de privacidad del portal público viewesha (solo lectura)."""

import json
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
        ):
            self.assertNotIn(prohibido, sql)

    def test_punto_publico_redondea_y_oculta(self):
        fila = {
            "categoria": "Vías y tránsito",
            "subcategoria": "Bache",
            "estado": "pendiente",
            "urgencia": "media",
            "fecha": "2026-11-10",
            "latitud": -1.663123456,
            "longitud": -78.654987654,
            "cedula": "0100000017",
            "nombre": "Ana Prueba",
            "telefono": "0990000000",
            "correo": "ana@prueba.test",
            "descripcion": "Texto completo con datos personales",
            "funcionario": "María Guamán",
        }
        punto = viewesha.serializar_punto(fila)
        self.assertEqual(punto["lat"], -1.663)
        self.assertEqual(punto["lon"], -78.655)
        self.assertNotIn("cedula", punto)
        self.assertNotIn("nombre", punto)
        self.assertNotIn("telefono", punto)
        self.assertNotIn("correo", punto)
        self.assertNotIn("descripcion", punto)
        self.assertNotIn("funcionario", punto)

    def test_panel_endpoint_no_expone_campos_sensibles(self):
        filas = [
            {
                "categoria": "Residuos",
                "subcategoria": "Basura no recolectada",
                "estado": "cerrada",
                "urgencia": "media",
                "fecha": "2026-11-01",
                "creado_en": "2026-11-01 10:00",
                "latitud": -1.66349,
                "longitud": -78.65451,
                "cerrado_dia": "2026-11-02",
                "cerrado_en": "2026-11-02 12:00",
                "id": 3,
                "ciudadano_id": 7,
                "funcionario_id": 2,
                "cedula": "0100000017",
                "nombre": "Ana Prueba",
                "telefono": "0990000000",
                "correo": "ana@prueba.test",
                "descripcion": "Descripción completa del reporte",
                "funcionario": "María Guamán",
            }
        ]
        with patch.object(viewesha, "consultar_panel", lambda *args: filas):
            respuesta = self.cliente.get("/api/publico/panel")
        self.assertEqual(respuesta.status_code, 200)
        texto = json.dumps(respuesta.json(), ensure_ascii=False)
        for sensible in (
            "0100000017",
            "Ana Prueba",
            "0990000000",
            "ana@prueba.test",
            "Descripción completa",
            "María Guamán",
            "ciudadano_id",
            "funcionario_id",
            "descripcion",
        ):
            self.assertNotIn(sensible, texto)

        nombres_claves = claves(respuesta.json())
        for prohibida in ("id", "cedula", "nombre", "telefono", "correo", "descripcion"):
            self.assertNotIn(prohibida, nombres_claves)

    def test_consulta_construida_sin_datos_sensibles(self):
        reporte = {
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
        data = viewesha.construir_consulta(reporte, historial)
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
