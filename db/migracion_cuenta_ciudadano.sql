-- GANESHA — Cuenta ciudadana opcional
-- Agrega el hash de contraseña a ciudadanos. La cédula ya es UNIQUE.
-- Las cuentas existentes quedan con password_hash NULL hasta que el ciudadano
-- cree su cuenta desde el chat, después de registrar un reporte.
--
-- Ejecutar con:
--   "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -d ganesha -f db/migracion_cuenta_ciudadano.sql

BEGIN;

ALTER TABLE ciudadanos
    ADD COLUMN IF NOT EXISTS password_hash TEXT;

COMMIT;
