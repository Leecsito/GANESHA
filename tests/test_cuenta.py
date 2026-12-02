# -*- coding: utf-8 -*-
"""Pruebas de la cuenta ciudadana sin PostgreSQL ni servicios externos."""

import unittest

from ganesha import main


class CuentaCiudadanaTest(unittest.TestCase):
    def setUp(self):
        main.CUENTA_TOKENS.clear()

    def test_hash_no_guarda_texto_plano(self):
        almacenado = main.hash_password("clave-segura-123")
        self.assertNotIn("clave-segura-123", almacenado)
        self.assertTrue(almacenado.startswith("pbkdf2_sha256$"))
        self.assertTrue(main.verify_password("clave-segura-123", almacenado))
        self.assertFalse(main.verify_password("otra-clave", almacenado))

    def test_token_vive_y_expira(self):
        token = main.crear_token_cuenta(
            {"id": 1, "nombre": "Ana Prueba", "cedula": "0100000017"}
        )
        self.assertTrue(token)
        self.assertEqual(main.cuenta_actual(token)["cedula"], "0100000017")
        main.CUENTA_TOKENS[token]["expira"] = 0
        self.assertIsNone(main.cuenta_actual(token))


if __name__ == "__main__":
    unittest.main()
