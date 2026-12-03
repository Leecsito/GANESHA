# -*- coding: utf-8 -*-
"""Pruebas del análisis IA de dashboards con Ollama simulado."""

import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

import viewesha.viewesha as viewesha
from comun import insight_dashboard as insight


def reporte(indice=0):
    return {
        "categoria": "Vías y tránsito",
        "subcategoria": "Bache",
        "estado": "pendiente" if indice % 2 else "cerrada",
        "urgencia": "alta" if indice == 0 else "media",
        "fecha": f"2026-11-{10 + indice:02d}",
        "creado_en": f"2026-11-{10 + indice:02d} 20:15",
        "hora": 20,
        "ubicacion": "Av. Daniel León Borja 123",
        "ciudadano": "Ana Prueba",
        "cedula": "0100000017",
        "codigo_seguimiento": "AAAAA-BBBBB",
    }


class InsightTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        insight._CACHE.clear()

    async def test_datos_insuficientes(self):
        resultado = await insight.generar_insight([reporte(i) for i in range(4)], {})
        self.assertEqual(resultado["fuente"], "insuficiente")
        self.assertIn("Datos insuficientes", resultado["hallazgos"][0])

    async def test_anti_invencion_usa_plantilla(self):
        reportes = [reporte(i) for i in range(6)]

        async def falso(_hechos, _grafico=None):
            return ["Hay 999 reportes.", "La zona Marte lidera.", "Categoría Inventada."]

        with patch.object(insight, "_ollama", falso):
            resultado = await insight.generar_insight(reportes, {})
        self.assertEqual(resultado["fuente"], "plantilla")
        self.assertNotIn("999", " ".join(resultado["hallazgos"]))

    async def test_cache_evita_segunda_llamada(self):
        reportes = [reporte(i) for i in range(6)]
        llamadas = 0

        async def falso(hechos, _grafico=None):
            nonlocal llamadas
            llamadas += 1
            return insight.plantilla(hechos)

        with patch.object(insight, "_ollama", falso):
            primero = await insight.generar_insight(reportes, {"categoria": "x"})
            segundo = await insight.generar_insight(reportes, {"categoria": "x"})
        self.assertEqual(llamadas, 1)
        self.assertEqual(primero["hallazgos"], segundo["hallazgos"])
        self.assertTrue(segundo.get("cache"))


class InsightPublicoTest(unittest.TestCase):
    def setUp(self):
        self.cliente = TestClient(viewesha.app)
        viewesha._insight_intentos.clear()

    def test_endpoint_publico_no_expone_datos_personales(self):
        filas = [
            {
                **reporte(i),
                "lat": -1.663,
                "lon": -78.654,
                "latitud": -1.663,
                "longitud": -78.654,
            }
            for i in range(6)
        ]
        salida = {"hallazgos": ["Hallazgo de prueba."], "fuente": "ia", "total": 6}
        with patch.object(
            viewesha, "consultar_panel", lambda *a, **k: filas
        ), patch.object(
            viewesha, "generar_insight", AsyncMock(return_value=salida)
        ):
            respuesta = self.cliente.post("/api/publico/insight", json={})
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(set(respuesta.json()), {"hallazgos", "fuente", "total"})
        texto = respuesta.text
        for sensible in (
            "Ana Prueba",
            "0100000017",
            "ciudadano",
            "cedula",
            "codigo_seguimiento",
            "ubicacion",
        ):
            self.assertNotIn(sensible, texto)


if __name__ == "__main__":
    unittest.main()
