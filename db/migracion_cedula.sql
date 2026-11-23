-- GANESHA — Migración de cédula de ciudadanos (fase 1 de 2)
-- Objetivo final: ciudadanos.cedula VARCHAR(10) NOT NULL UNIQUE
--
-- Esta primera fase NO puede aplicar NOT NULL sobre la tabla actual porque
-- las filas de prueba existentes no tienen cédula y el pedido es no modificar
-- esos datos. Por eso se agrega la columna como NULL + UNIQUE y el backend
-- exigirá cédula para todo reporte nuevo.
--
-- La segunda fase (SET NOT NULL) se ejecuta cuando todas las filas tengan
-- cédula. El bloque está comentado al final del archivo.
--
-- Ejecutar con:
--   "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -d ganesha -f db/migracion_cedula.sql

BEGIN;

ALTER TABLE ciudadanos
    ADD COLUMN IF NOT EXISTS cedula VARCHAR(10);

-- UNIQUE permite varios NULL en PostgreSQL mientras existan filas de prueba
-- sin cédula; los valores no nulos deben ser únicos.
CREATE UNIQUE INDEX IF NOT EXISTS ciudadanos_cedula_uidx
    ON ciudadanos (cedula);

ALTER TABLE ciudadanos
    DROP CONSTRAINT IF EXISTS ciudadanos_cedula_formato;

ALTER TABLE ciudadanos
    ADD CONSTRAINT ciudadanos_cedula_formato
    CHECK (cedula IS NULL OR cedula ~ '^[0-9]{10}$');

COMMIT;

-- Verificación previa a la segunda fase:
--   SELECT count(*) AS ciudadanos_sin_cedula FROM ciudadanos WHERE cedula IS NULL;
--
-- Segunda fase, solo cuando el resultado anterior sea 0:
--
-- BEGIN;
-- ALTER TABLE ciudadanos ALTER COLUMN cedula SET NOT NULL;
-- COMMIT;
