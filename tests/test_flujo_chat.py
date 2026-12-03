# -*- coding: utf-8 -*-
"""Pruebas deterministas del flujo conversacional, sin Ollama ni PostgreSQL."""

import asyncio
import json
import unittest
from unittest.mock import patch

from ganesha import main


def crear_catalogo() -> dict:
    datos = [
        (
            "Vías y tránsito",
            [
                ("Bache", "Hueco en la calzada que afecta a vehículos y peatones.", "media"),
                ("Hundimiento", "Tramo de calzada o acera que se hundió.", "media"),
                ("Semáforo dañado", "Semáforo apagado o con fallas.", "alta"),
                ("Vehículo abandonado", "Vehículo en desuso que obstruye la vía.", "baja"),
            ],
        ),
        (
            "Alumbrado público",
            [("Luminaria dañada", "Lámpara o poste de alumbrado apagado.", "baja")],
        ),
        (
            "Residuos",
            [
                ("Basura no recolectada", "El carro recolector no pasó.", "media"),
                ("Botadero clandestino", "Basura acumulada de forma ilegal.", "media"),
                ("Quema de basura", "Desechos quemados al aire libre.", "media"),
            ],
        ),
        ("Animales", [("Perro agresivo", "Perro que amenaza o ataca.", "alta")]),
        ("Áreas verdes", [("Árbol en riesgo", "Árbol inclinado o con peligro de caer.", "alta")]),
        (
            "Riesgos",
            [
                ("Inundación", "Agua que anega calles o viviendas.", "alta"),
                ("Socavón", "Hueco profundo o colapso del suelo.", "alta"),
                ("Cable de alta tensión caído", "Cable eléctrico caído; riesgo de electrocución.", "alta"),
            ],
        ),
        ("Espacio público", [("Local con música alta", "Ruido excesivo de un local.", "baja")]),
        ("Otros", [("Otros", "Solo si no encaja en otra subcategoría.", "baja")]),
    ]
    categorias = {}
    subcategorias = {}
    siguiente_id = 1
    for categoria, lista in datos:
        cat_norm = main.normalizar_texto(categoria)
        categorias[cat_norm] = {
            "nombre": categoria,
            "descripcion": categoria,
            "subcategorias": {},
        }
        for nombre, descripcion, urgencia in lista:
            sub_norm = main.normalizar_texto(nombre)
            opcion = {
                "id": siguiente_id,
                "nombre": nombre,
                "categoria": categoria,
                "categoria_norm": cat_norm,
                "descripcion": descripcion,
                "urgencia_base": urgencia,
            }
            siguiente_id += 1
            categorias[cat_norm]["subcategorias"][sub_norm] = opcion
            subcategorias.setdefault(sub_norm, []).append(opcion)
    return {
        "categorias": categorias,
        "subcategorias": subcategorias,
        "categorias_nombres": [c["nombre"] for c in categorias.values()],
        "subcategorias_nombres": sorted(
            s["nombre"] for lista in subcategorias.values() for s in lista
        ),
        "texto": categoria,
    }


CATALOGO = crear_catalogo()
CEDULA = "0100000017"


def estado_completo() -> dict:
    datos = main.datos_vacios()
    datos.update(
        {
            "cedula": CEDULA,
            "nombre": "Ana Prueba",
            "telefono": "0990000000",
            "hechos": ["Hay un bache grande en la Calle Ficticia frente al parque"],
            "ubicacion": "Calle Ficticia frente al parque",
            "latitud": -1.663,
            "longitud": -78.654,
            "desde_cuando": "hace cuatro días",
            "afectados": "dos carros",
            "grupos_vulnerables": "no",
            "riesgo": "no",
            "bloqueo": "no",
            "solicitud": "reparar la calle",
            "categoria": "Vías y tránsito",
            "subcategoria": "Bache",
            "urgencia": "media",
            "intencion": "reporte",
            "estado_flujo": "preguntando",
        }
    )
    datos["descripcion"] = main.redactar_descripcion(datos)
    return datos


class RespuestaFalsa:
    def raise_for_status(self):
        return None

    def json(self):
        contenido = ColaFalsa.contenido.pop(0) if ColaFalsa.contenido else {}
        return {"message": {"content": json.dumps(contenido, ensure_ascii=False)}}


class ColaFalsa:
    contenido = []


class ClienteFalso:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def post(self, *args, **kwargs):
        return RespuestaFalsa()


class FlujoChatTest(unittest.IsolatedAsyncioTestCase):
    async def ejecutar_turno(self, mensajes, datos, texto, evento=None):
        mensajes.append({"role": "user", "content": texto})
        body = main.ChatRequest(
            model="fake",
            messages=[main.Message(**m) for m in mensajes],
            datos=main.Datos(**datos),
            evento=evento,
        )
        with patch.object(main, "cargar_catalogo", lambda: CATALOGO), patch.object(
            main.httpx, "AsyncClient", ClienteFalso
        ), patch.object(
            main, "generar_respuesta_natural", self.respuesta_natural
        ), patch.object(
            main, "reverse_geocodificar", self.geocodificar
        ), patch.object(
            main, "guardar_reporte", self.guardar
        ):
            resultado = await main.chat(body)
        mensajes.append(
            {"role": "assistant", "content": resultado["respuesta"]}
        )
        return resultado

    async def respuesta_natural(self, *args, **kwargs):
        return None

    async def geocodificar(self, *args, **kwargs):
        return "Calle Ficticia (geocodificada)"

    def guardar(self, datos, subcategoria_id):
        self.guardado = dict(datos)
        self.subcategoria_id = subcategoria_id
        return 999, "K7M2P-Q9XR4"

    async def test_cedula_modulo_10(self):
        self.assertEqual(main.cedula_valida(CEDULA), CEDULA)
        self.assertIsNone(main.cedula_valida("2500000000"))
        self.assertIsNone(main.cedula_valida("0160000000"))
        self.assertIsNone(main.cedula_valida("0100000018"))

    async def test_urgencia_solo_backend(self):
        self.assertEqual(
            main.evaluar_urgencia(
                "baja", {"riesgo": "si", "grupos_vulnerables": "no", "afectados": "no"}
            ),
            "alta",
        )
        self.assertEqual(
            main.evaluar_urgencia(
                "baja",
                {"riesgo": "no", "grupos_vulnerables": "niños", "afectados": "no"},
            ),
            "media",
        )
        self.assertEqual(
            main.evaluar_urgencia(
                "alta",
                {"riesgo": "no", "grupos_vulnerables": "no", "afectados": "no"},
            ),
            "alta",
        )
        self.assertEqual(
            main.evaluar_urgencia(
                "media",
                {"riesgo": "no_determinado", "grupos_vulnerables": "no", "afectados": "no"},
            ),
            "media",
        )

    async def test_preguntas_sin_tecnicismos(self):
        datos = main.datos_vacios()
        datos["hechos"] = ["Hay un bache en la calle"]
        datos["categoria"] = "Vías y tránsito"
        datos["subcategoria"] = "Bache"
        datos["confianza_clasificacion"] = "alta"
        vistos = set()
        for _ in range(12):
            pregunta = main.siguiente_pregunta(datos, CATALOGO)
            if pregunta is None:
                break
            campo, texto = pregunta
            self.assertNotIn("categoría", texto.lower())
            self.assertNotIn("subcategoría", texto.lower())
            self.assertNotIn("urgencia", texto.lower())
            self.assertNotIn("nivel de riesgo", texto.lower())
            self.assertLessEqual(texto.count("?"), 1)
            vistos.add(campo)
            if campo == "ubicacion":
                datos["ubicacion"] = "Calle Ficticia"
            elif campo == "mapa":
                datos["latitud"] = -1.663
                datos["longitud"] = -78.654
            elif campo == "riesgo":
                datos["riesgo"] = "no"
            elif campo == "bloqueo":
                datos["bloqueo"] = "no"
            elif campo == "cedula":
                datos["cedula"] = CEDULA
            elif campo == "nombre":
                datos["nombre"] = "Ana Prueba"
            elif campo == "contacto":
                datos["telefono"] = "0990000000"
            elif campo == "otros":
                datos["otros_confirmado"] = True
            elif campo == "confirmacion":
                datos["confirmado"] = True
            elif campo in (
                "desde_cuando",
                "afectados",
                "grupos_vulnerables",
                "solicitud",
            ):
                datos[campo] = "dato de prueba"
            else:
                break
        self.assertIn("cedula", vistos)
        self.assertIn("nombre", vistos)

    async def test_conflicto_modelo_local(self):
        previos = {"otros_confirmado": False}
        extraido = {"categoria": "Residuos", "subcategoria": "Quema de basura"}
        decision = main.decidir_clasificacion(
            CATALOGO,
            previos,
            extraido,
            "La basura no la recogen desde hace cuatro días; hay mal olor.",
        )
        self.assertEqual(decision["subcategoria"], "Basura no recolectada")

        extraido = {"categoria": "Riesgos", "subcategoria": "Socavón"}
        decision = main.decidir_clasificacion(
            CATALOGO,
            previos,
            extraido,
            "Hay un hueco profundo; una señora mayor tropezó y casi cae.",
        )
        self.assertEqual(decision["subcategoria"], "Bache")

        extraido = {"categoria": "Alumbrado público", "subcategoria": "Luminaria dañada"}
        decision = main.decidir_clasificacion(
            CATALOGO,
            previos,
            extraido,
            "Hay un reloj público dañado en la plaza; no es urgente.",
        )
        self.assertTrue(decision["requiere_aclaracion"])
        self.assertIsNone(decision["subcategoria_id"])

    async def test_dos_no_se_contexto(self):
        datos = estado_completo()
        datos["riesgo"] = None
        datos["pregunta_pendiente"] = "riesgo"
        datos["intentos"] = {}
        primero = main.actualizar_pendientes(dict(datos), dict(datos), "no sé")
        self.assertEqual(primero["pregunta_pendiente"], "riesgo")
        self.assertIsNone(primero["riesgo"])
        segundo = main.actualizar_pendientes(
            dict(primero), dict(primero), "no sé"
        )
        self.assertEqual(segundo["riesgo"], "no_determinado")
        self.assertIsNone(segundo["pregunta_pendiente"])

    async def test_puede_guardar_y_otros(self):
        datos = estado_completo()
        listo, _ = main.puede_guardar(datos)
        self.assertTrue(listo)

        datos["subcategoria"] = "Otros"
        datos["categoria"] = "Otros"
        datos["otros_confirmado"] = False
        listo, motivo = main.puede_guardar(datos)
        self.assertFalse(listo)
        self.assertIn("otros", motivo)

        datos["otros_confirmado"] = True
        listo, _ = main.puede_guardar(datos)
        self.assertTrue(listo)

    async def test_contacto_se_pregunta_una_vez(self):
        datos = estado_completo()
        datos["telefono"] = None
        datos["correo"] = None
        datos["campos_preguntados"] = []
        datos["pregunta_pendiente"] = None
        pregunta = main.siguiente_pregunta(datos, CATALOGO)
        self.assertIsNotNone(pregunta)
        self.assertEqual(pregunta[0], "contacto")
        datos["campos_preguntados"].append("contacto")
        self.assertIsNone(main.siguiente_pregunta(datos, CATALOGO))

    async def test_chat_guarda_y_redacta(self):
        ColaFalsa.contenido = [{}]
        self.guardado = None
        datos = estado_completo()
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes, datos, "Ese es el problema, ya marqué el mapa."
        )
        self.assertTrue(resultado["guardado"])
        self.assertEqual(resultado["reporte_id"], 999)
        self.assertEqual(resultado["codigo_seguimiento"], "K7M2P-Q9XR4")
        self.assertIn("Reporte registrado", resultado["respuesta"])
        self.assertIn("K7M2P-Q9XR4", resultado["respuesta"])
        self.assertNotIn("te avisaremos", resultado["respuesta"].lower())
        self.assertIn(
            main.normalizar_fecha_inicio("hace cuatro días"),
            self.guardado["descripcion"],
        )
        self.assertNotIn("hace cuatro días", self.guardado["descripcion"])
        self.assertEqual(self.guardado["cedula"], CEDULA)
        self.assertEqual(resultado["reporte_guardado"]["cedula"], CEDULA)
        self.assertEqual(resultado["reporte_guardado"]["subcategoria"], "Bache")
        self.assertIn("descripcion", resultado["reporte_guardado"])

    async def test_cedula_invalida_no_cancela_el_flujo(self):
        datos = main.datos_vacios()
        datos["pregunta_pendiente"] = "cedula"
        datos["intentos"] = {"cedula": 2}
        for _ in range(4):
            datos = main.actualizar_pendientes(
                dict(datos), dict(datos), "0654321987"
            )
        self.assertNotEqual(datos.get("estado_flujo"), "cancelado")
        self.assertEqual(datos.get("pregunta_pendiente"), "cedula")
        self.assertEqual((datos.get("intentos") or {}).get("cedula"), 0)

    async def test_cedula_valida_recupera_flujo_cancelado(self):
        ColaFalsa.contenido = [{}]
        self.guardado = None
        datos = estado_completo()
        datos["cedula"] = None
        datos["estado_flujo"] = "cancelado"
        datos["pregunta_pendiente"] = "cedula"
        datos["intentos"] = {"cedula": 3}
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes, datos, "esta es mi cedula 0606013761"
        )
        self.assertTrue(resultado["guardado"])
        self.assertEqual(self.guardado["cedula"], "0606013761")

    async def test_chat_duda_no_guarda(self):
        ColaFalsa.contenido = [{}]
        datos = estado_completo()
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes,
            datos,
            "No sé a qué categoría pertenece. Es un hueco en la calle.",
        )
        self.assertFalse(resultado["guardado"])
        self.assertNotIn("categoría", resultado["respuesta"].lower())
        self.assertEqual(resultado["datos"]["pregunta_pendiente"], "descripcion")

    async def test_foto_evento_no_cambia_nombre(self):
        datos = main.datos_vacios()
        datos["pregunta_pendiente"] = "nombre"
        datos["hechos"] = ["Hay un bache en la calle"]
        datos["categoria"] = "Vías y tránsito"
        datos["subcategoria"] = "Bache"
        adjunto = {
            "id": 1,
            "token": "foto-test",
            "reporte_id": None,
            "estado": "temporal",
            "ruta": "foto-test.jpg",
            "mime": "image/jpeg",
            "descripcion_ia": None,
            "motivo_rechazo": None,
        }
        body = main.ChatRequest(
            model="fake",
            messages=[
                main.Message(role="assistant", content="¿Cuál es tu nombre?"),
                main.Message(
                    role="user", content="Adjunté una foto del problema."
                ),
            ],
            datos=main.Datos(**datos),
            evento="foto_adjunta",
            adjunto="foto-test",
        )
        with patch.object(main, "cargar_catalogo", lambda: CATALOGO), patch.object(
            main, "_cargar_adjunto", return_value=adjunto
        ), patch.object(
            main, "_vision_contexto_suficiente", return_value=False
        ):
            resultado = await main.chat(body)

        self.assertIsNone(resultado["datos"]["nombre"])
        self.assertEqual(resultado["datos"]["pregunta_pendiente"], "nombre")
        self.assertIsNone(resultado["datos"]["urgencia"])
        self.assertEqual(
            resultado["datos"], main.Datos(**datos).model_dump()
        )
        self.assertFalse(resultado["guardado"])
        self.assertEqual(resultado["adjunto"]["token"], "foto-test")

    async def test_chat_emergencia_no_guarda(self):
        datos = main.datos_vacios()
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes, datos, "Un asalto, hay una persona herida."
        )
        self.assertFalse(resultado["guardado"])
        self.assertIn("911", resultado["respuesta"])
        self.assertEqual(
            resultado["datos"]["estado_flujo"], "derivado_emergencia"
        )

    async def test_chat_fuera_alcance_no_guarda(self):
        datos = main.datos_vacios()
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes, datos, "Quiero denunciar a mi vecino porque me debe dinero."
        )
        self.assertFalse(resultado["guardado"])
        self.assertEqual(resultado["datos"]["estado_flujo"], "fuera_de_alcance")

    async def test_cable_alta_tension(self):
        ColaFalsa.contenido = [
            {
                "hechos": ["Hay un cable de alta tensión caído en la calle"],
                "categoria": "Riesgos",
                "subcategoria": "Cable de alta tensión caído",
                "riesgo": "si",
                "ubicacion": "Calle Ficticia",
            }
        ]
        datos = main.datos_vacios()
        mensajes = [{"role": "assistant", "content": "Hola."}]
        resultado = await self.ejecutar_turno(
            mensajes, datos, "Hay un cable de alta tensión caído."
        )
        self.assertFalse(resultado["guardado"])
        self.assertIn("911", resultado["respuesta"])
        self.assertTrue(resultado["datos"]["alerta_seguridad"])
        self.assertEqual(resultado["datos"]["urgencia"], "alta")


class CursorFalso:
    def __init__(self):
        self.consultas = []

    def execute(self, sql, params=None):
        self.consultas.append((sql, params))

    def fetchone(self):
        sql = self.consultas[-1][0]
        if "INSERT INTO ciudadanos" in sql:
            return (5,)
        if "INSERT INTO reportes" in sql:
            return (77,)
        return None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TransaccionFalsa:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ConexionFalsa:
    def __init__(self):
        self.cursor_obj = CursorFalso()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def transaction(self):
        return TransaccionFalsa()

    def cursor(self):
        return self.cursor_obj


class CodigoSeguimientoTest(unittest.TestCase):
    def test_formato_alfabeto_y_unicidad(self):
        codigos = {main.generar_codigo_seguimiento() for _ in range(200)}
        self.assertEqual(len(codigos), 200)
        for codigo in codigos:
            self.assertRegex(codigo, r"^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$")

    def test_guardar_reporte_persiste_codigo(self):
        conexion = ConexionFalsa()
        with patch.object(main, "conectar", lambda: conexion):
            reporte_id, codigo = main.guardar_reporte(estado_completo(), 7)
        self.assertEqual(reporte_id, 77)
        self.assertRegex(codigo, r"^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$")
        insert = [
            params
            for sql, params in conexion.cursor_obj.consultas
            if "INSERT INTO reportes" in sql
        ][0]
        self.assertEqual(insert[2], codigo)


if __name__ == "__main__":
    unittest.main()
