# -*- coding: utf-8 -*-
"""Pruebas del endpoint de notas de voz, sin modelo real ni PostgreSQL."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["GANESHA_PRELOAD_AUDIO"] = "0"
os.environ["GANESHA_CLEANUP_ADJUNTOS"] = "0"

from fastapi.testclient import TestClient

from ganesha import main


class SegmentoFalso:
    def __init__(self, texto):
        self.text = texto


class ModeloFalso:
    def transcribe(self, audio, **kwargs):
        return iter([SegmentoFalso("Hola "), SegmentoFalso("mundo")]), None


class AudioTest(unittest.TestCase):
    def setUp(self):
        main.AUDIO_INTENTOS.clear()
        self.cliente = TestClient(main.app)

    def _archivo(self, contenido=b"audio-falso", nombre="audio.ogg"):
        return {"file": (nombre, contenido, "audio/ogg")}

    def test_precarga_desactivada_en_pruebas(self):
        self.assertFalse(main.GANESHA_PRELOAD_AUDIO)

    def test_formato_por_contenido(self):
        self.assertTrue(main._formato_audio_valido("matroska,webm", "opus"))
        self.assertTrue(main._formato_audio_valido("ogg", "opus"))
        self.assertTrue(
            main._formato_audio_valido("mov,mp4,m4a,3gp,3g2,mj2", "aac")
        )
        self.assertFalse(main._formato_audio_valido("mp3", "mp3"))
        self.assertFalse(main._formato_audio_valido("wav", "pcm_s16le"))

    def test_duracion(self):
        main._validar_duracion(1.0)
        main._validar_duracion(60.0)
        with self.assertRaises(main.AudioDuracionInvalida):
            main._validar_duracion(0.9)
        with self.assertRaises(main.AudioDuracionInvalida):
            main._validar_duracion(60.1)

    def _temporales(self):
        return set(
            Path(tempfile.gettempdir()).glob(
                f"{main.AUDIO_TEMP_PREFIX}*"
            )
        )

    def test_temporal_se_elimina_si_falla_decodificacion(self):
        antes = self._temporales()
        with patch.object(
            main,
            "_decodificar_audio",
            side_effect=main.AudioFormatoInvalido,
        ):
            with self.assertRaises(main.AudioFormatoInvalido):
                main._transcribir_audio(b"no-es-audio")
        self.assertEqual(antes, self._temporales())

    def test_temporal_se_elimina_si_falla_modelo(self):
        antes = self._temporales()
        with patch.object(
            main, "_decodificar_audio", return_value=(object(), 5.0)
        ), patch.object(
            main,
            "_cargar_modelo_whisper",
            side_effect=main.AudioNoDisponible,
        ):
            with self.assertRaises(main.AudioNoDisponible):
                main._transcribir_audio(b"audio-cualquiera")
        self.assertEqual(antes, self._temporales())

    def test_transcripcion_exitosa_simulada(self):
        antes = self._temporales()
        with patch.object(
            main, "_decodificar_audio", return_value=(object(), 12.34)
        ), patch.object(
            main, "_cargar_modelo_whisper", return_value=ModeloFalso()
        ):
            resultado = main._transcribir_audio(b"audio-cualquiera")
        self.assertEqual(resultado["transcripcion"], "Hola mundo")
        self.assertEqual(resultado["duracion"], 12.34)
        self.assertEqual(antes, self._temporales())

    def test_endpoint_exitoso_no_expone_rutas(self):
        with patch.object(
            main,
            "_transcribir_audio",
            return_value={"transcripcion": "Hola mundo", "duracion": 2.5},
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 200)
        self.assertEqual(
            set(respuesta.json()), {"transcripcion", "duracion", "seconds"}
        )
        self.assertNotIn("ruta", respuesta.text.lower())
        self.assertNotIn("audio.ogg", respuesta.text.lower())
        self.assertNotIn(tempfile.gettempdir().lower(), respuesta.text.lower())

    def test_rechazo_por_tamano(self):
        with patch.object(main, "AUDIO_MAX_BYTES", 10):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio",
                files=self._archivo(contenido=b"x" * 11),
            )
        self.assertEqual(respuesta.status_code, 413)

    def test_rechazo_por_duracion(self):
        with patch.object(
            main,
            "_transcribir_audio",
            side_effect=main.AudioDuracionInvalida,
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 422)

    def test_rechazo_por_formato(self):
        with patch.object(
            main,
            "_transcribir_audio",
            side_effect=main.AudioFormatoInvalido,
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 415)

    def test_rechazo_por_falta_de_voz(self):
        with patch.object(
            main, "_transcribir_audio", side_effect=main.AudioSinVoz
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 422)
        self.assertEqual(
            respuesta.json()["detail"],
            "No se detectó voz en el audio. Intenta de nuevo.",
        )

    def test_servicio_no_disponible(self):
        with patch.object(
            main,
            "_transcribir_audio",
            side_effect=main.AudioNoDisponible,
        ):
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 503)
        self.assertEqual(
            respuesta.json()["detail"],
            "La transcripción no está disponible",
        )

    def test_rate_limit(self):
        with patch.object(
            main,
            "_transcribir_audio",
            return_value={"transcripcion": "Hola", "duracion": 2.0},
        ):
            for _ in range(main.AUDIO_RATE_LIMITE):
                respuesta = self.cliente.post(
                    "/api/adjuntos/audio", files=self._archivo()
                )
                self.assertEqual(respuesta.status_code, 200)
            respuesta = self.cliente.post(
                "/api/adjuntos/audio", files=self._archivo()
            )
        self.assertEqual(respuesta.status_code, 429)


if __name__ == "__main__":
    unittest.main()
