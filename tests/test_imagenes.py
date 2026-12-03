# -*- coding: utf-8 -*-
"""Pruebas de la foto por reporte y del análisis de visión (sin Ollama/PostgreSQL)."""

import io
import os
import unittest
from unittest.mock import patch

os.environ["GANESHA_PRELOAD_AUDIO"] = "0"
os.environ["GANESHA_CLEANUP_ADJUNTOS"] = "0"

from PIL import Image
from fastapi.testclient import TestClient

from ganesha import main


def imagen_bytes(
    formato="JPEG",
    tamano=(320, 240),
    color=(120, 80, 160),
    modo="RGB",
) -> bytes:
    salida = io.BytesIO()
    imagen = Image.new(modo, tamano, color)
    if modo == "RGBA":
        imagen.putalpha(128)
    imagen.save(salida, format=formato)
    return salida.getvalue()


class CursorFalso:
    def __init__(self, rowcount=1):
        self.consultas = []
        self.rowcount = rowcount

    def execute(self, sql, params=None):
        self.consultas.append((sql, params))

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ConexionFalsa:
    def __init__(self, rowcount=1):
        self.cursor_obj = CursorFalso(rowcount)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def cursor(self, *args, **kwargs):
        return self.cursor_obj


class ImagenPreparacionTest(unittest.TestCase):
    def test_limpieza_desactivada_en_pruebas(self):
        self.assertFalse(main.GANESHA_CLEANUP_ADJUNTOS)

    def test_jpeg_se_redimensiona_y_normaliza(self):
        resultado = main._preparar_imagen(
            imagen_bytes("JPEG", tamano=(2400, 1200))
        )
        self.assertEqual(resultado["mime"], "image/jpeg")
        self.assertLessEqual(max(resultado["ancho"], resultado["alto"]), 1600)
        self.assertEqual(resultado["tamano_bytes"], len(resultado["data"]))
        self.assertEqual(len(resultado["hash_sha256"]), 64)
        self.assertTrue(resultado["data"].startswith(b"\xff\xd8"))

    def test_png_con_transparencia_se_convierte_a_jpeg(self):
        resultado = main._preparar_imagen(
            imagen_bytes("PNG", tamano=(200, 120), modo="RGBA")
        )
        self.assertEqual(resultado["mime"], "image/jpeg")
        self.assertEqual(resultado["data"][:2], b"\xff\xd8")

    def test_formato_no_admitido(self):
        with self.assertRaises(main.ImagenFormatoInvalido):
            main._preparar_imagen(imagen_bytes("GIF", tamano=(20, 20)))

    def test_contenido_invalido(self):
        with self.assertRaises(main.ImagenFormatoInvalido):
            main._preparar_imagen(b"no-es-una-imagen")
        with self.assertRaises(main.ImagenFormatoInvalido):
            main._preparar_imagen(b"")

    def test_limite_de_pixeles(self):
        with patch.object(main, "IMAGEN_MAX_PIXELES", 100):
            with self.assertRaises(main.ImagenDimensionesInvalidas):
                main._preparar_imagen(imagen_bytes("JPEG", tamano=(20, 20)))

    def test_ruta_adjunto_no_permite_escapar(self):
        with patch.object(main, "ADJUNTOS_DIR", main.Path(tempfile_dir())):
            self.assertIsNotNone(main._ruta_adjunto("foto.jpg"))
            self.assertEqual(
                main._ruta_adjunto("../../secreto.txt").name,
                "secreto.txt",
            )
            self.assertEqual(
                main._ruta_adjunto("../../secreto.txt").parent,
                main.ADJUNTOS_DIR.resolve(),
            )


def tempfile_dir() -> str:
    import tempfile

    return tempfile.mkdtemp(prefix="ganesha-adjuntos-test-")


class ImagenEndpointTest(unittest.TestCase):
    def setUp(self):
        main.IMAGEN_INTENTOS.clear()
        self.cliente = TestClient(main.app)
        self.preparada = {
            "data": b"\xff\xd8foto",
            "mime": "image/jpeg",
            "ancho": 320,
            "alto": 240,
            "tamano_bytes": 7,
            "hash_sha256": "a" * 64,
        }

    def _archivo(self, contenido=b"foto", nombre="foto.jpg"):
        return {"file": (nombre, contenido, "image/jpeg")}

    def test_subida_exitosa_no_expone_ruta_ni_hash(self):
        with patch.object(
            main, "_preparar_imagen", return_value=self.preparada
        ), patch.object(
            main,
            "_guardar_archivo_adjunto",
            return_value="token.jpg",
        ), patch.object(main, "_insertar_adjunto", return_value=1):
            respuesta = self.cliente.post(
                "/api/adjuntos/imagen", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(
            set(respuesta.json()),
            {"token", "mime", "ancho", "alto", "tamano_bytes", "seconds"},
        )
        texto = respuesta.text.lower()
        for prohibido in ("ruta", "token.jpg", "hash", "adjuntos"):
            self.assertNotIn(prohibido, texto)

    def test_rechazo_por_tamano(self):
        with patch.object(main, "IMAGEN_MAX_BYTES", 3):
            respuesta = self.cliente.post(
                "/api/adjuntos/imagen",
                files=self._archivo(contenido=b"1234"),
            )
        self.assertEqual(respuesta.status_code, 413)

    def test_rechazo_por_formato(self):
        with patch.object(
            main,
            "_preparar_imagen",
            side_effect=main.ImagenFormatoInvalido,
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/imagen", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 415)

    def test_rate_limit(self):
        with patch.object(
            main, "_preparar_imagen", return_value=self.preparada
        ), patch.object(
            main, "_guardar_archivo_adjunto", return_value="token.jpg"
        ), patch.object(main, "_insertar_adjunto", return_value=1):
            for _ in range(main.IMAGEN_RATE_LIMITE):
                respuesta = self.cliente.post(
                    "/api/adjuntos/imagen", files=self._archivo()
                )
                self.assertEqual(respuesta.status_code, 200)
            respuesta = self.cliente.post(
                "/api/adjuntos/imagen", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 429)

    def test_borrar_temporal(self):
        with patch.object(
            main, "_eliminar_adjunto_temporal", return_value="eliminado"
        ):
            respuesta = self.cliente.delete("/api/adjuntos/imagen/abc")
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(respuesta.json(), {"ok": True})

    def test_no_borrar_vinculada(self):
        with patch.object(
            main, "_eliminar_adjunto_temporal", return_value="vinculado"
        ):
            respuesta = self.cliente.delete("/api/adjuntos/imagen/abc")
        self.assertEqual(respuesta.status_code, 409)

    def test_borrar_inexistente(self):
        with patch.object(
            main, "_eliminar_adjunto_temporal", return_value="no_encontrado"
        ):
            respuesta = self.cliente.delete("/api/adjuntos/imagen/abc")
        self.assertEqual(respuesta.status_code, 404)


class AdjuntoPrivacidadTest(unittest.TestCase):
    def test_estado_publico_no_incluye_descripcion_ia(self):
        fila = {
            "token": "abc",
            "estado": "aceptada",
            "descripcion_ia": "La imagen muestra un bache grande.",
            "probabilidad_relacion": 0.95,
            "categoria_sugerida": "Vías y tránsito",
            "subcategoria_sugerida": "Bache",
            "motivo_rechazo": None,
        }
        publico = main._adjunto_publico(fila)
        self.assertEqual(
            set(publico), {"token", "estado", "analizada", "motivo"}
        )
        texto = str(publico).lower()
        self.assertNotIn("descripcion_ia", texto)
        self.assertNotIn("bache grande", texto)
        self.assertNotIn("0.95", texto)

    def test_datos_del_chat_no_tienen_evidencia(self):
        self.assertNotIn("evidencia", main.Datos.model_fields)
        self.assertNotIn("evidencia", main.datos_vacios())

    def test_analisis_solo_actualiza_reportes_adjuntos(self):
        conexion = ConexionFalsa()
        adjunto = {
            "id": 4,
            "token": "abc",
            "ruta": "abc.jpg",
            "estado": "temporal",
            "reporte_id": None,
        }
        resultado = main.VisionResultado(
            descripcion="Descripción de la IA",
            relacionada=True,
            probabilidad_relacion=0.9,
            categoria_sugerida="Vías y tránsito",
            subcategoria_sugerida="Bache",
            contiene_rostros=False,
            contiene_placas=False,
            contiene_documento=False,
            contenido_inapropiado=False,
        )
        with patch.object(main, "conectar", return_value=conexion), patch.object(
            main, "_borrar_archivo_adjunto"
        ) as borrar:
            self.assertTrue(main._actualizar_analisis_adjunto(adjunto, resultado))
        consultas = " ".join(sql for sql, _ in conexion.cursor_obj.consultas)
        self.assertIn("UPDATE reportes_adjuntos", consultas)
        self.assertNotIn("UPDATE reportes ", consultas)
        borrar.assert_not_called()

    def test_documento_de_identidad_se_rechaza_siempre(self):
        resultado = main.VisionResultado(
            descripcion="Documento",
            relacionada=True,
            probabilidad_relacion=0.99,
            contiene_documento=True,
        )
        aceptada, motivo = main._evaluar_resultado_vision(resultado)
        self.assertFalse(aceptada)
        self.assertIn("documento de identidad", motivo.lower())

    def test_imagen_no_relacionada_se_rechaza(self):
        resultado = main.VisionResultado(
            descripcion="Un paisaje",
            relacionada=False,
            probabilidad_relacion=0.1,
        )
        aceptada, motivo = main._evaluar_resultado_vision(resultado)
        self.assertFalse(aceptada)
        self.assertIn("no está relacionada", motivo.lower())

    def test_imagen_relacionada_se_acepta(self):
        resultado = main.VisionResultado(
            descripcion="Bache",
            relacionada=True,
            probabilidad_relacion=0.5,
        )
        aceptada, motivo = main._evaluar_resultado_vision(resultado)
        self.assertTrue(aceptada)
        self.assertIsNone(motivo)


class VisionUnaSolaVezTest(unittest.IsolatedAsyncioTestCase):
    async def test_no_reanaliza_si_ya_tiene_resultado(self):
        adjunto = {
            "id": 1,
            "token": "abc",
            "ruta": "abc.jpg",
            "estado": "aceptada",
            "reporte_id": None,
            "descripcion_ia": "Ya analizada",
        }
        with patch.object(
            main, "_analizar_imagen_vision", side_effect=AssertionError
        ):
            resultado = await main._procesar_vision_adjunto(
                adjunto,
                {"subcategoria": "Bache", "hechos": ["Hay un bache"]},
                "Hay un bache",
            )
        self.assertIs(resultado, adjunto)

    async def test_no_analiza_sin_contexto_suficiente(self):
        adjunto = {
            "id": 1,
            "token": "abc",
            "ruta": "abc.jpg",
            "estado": "temporal",
            "reporte_id": None,
            "descripcion_ia": None,
        }
        with patch.object(
            main, "_analizar_imagen_vision", side_effect=AssertionError
        ):
            resultado = await main._procesar_vision_adjunto(
                adjunto, {"hechos": ["Hola"]}, "Hola"
            )
        self.assertIs(resultado, adjunto)


if __name__ == "__main__":
    unittest.main()
