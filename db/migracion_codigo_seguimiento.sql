-- GANESHA — Código público de seguimiento de reportes (fase 1 de 2)
-- Objetivo final: reportes.codigo_seguimiento VARCHAR(16) NOT NULL UNIQUE
--
-- Se usa un alfabeto sin caracteres ambiguos (sin 0/O, 1/I/L) y formato
-- XXXXX-XXXXX. El backend genera el código con `secrets`; esta migración
-- rellena las filas existentes y luego aplica SET NOT NULL.
--
-- Ejecutar con:
--   "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -d ganesha -f db/migracion_codigo_seguimiento.sql

BEGIN;

ALTER TABLE reportes
    ADD COLUMN IF NOT EXISTS codigo_seguimiento VARCHAR(16);

-- UNIQUE permite varios NULL mientras se rellenan las filas existentes.
CREATE UNIQUE INDEX IF NOT EXISTS reportes_codigo_seguimiento_uidx
    ON reportes (codigo_seguimiento);

-- Rellena las filas existentes con códigos aleatorios legibles y únicos.
DO $$
DECLARE
    alfabeto CONSTANT TEXT := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    fila RECORD;
    candidato TEXT;
    i INTEGER;
    choque BOOLEAN;
BEGIN
    FOR fila IN SELECT id FROM reportes WHERE codigo_seguimiento IS NULL LOOP
        LOOP
            candidato := '';
            FOR i IN 1..10 LOOP
                candidato := candidato || substr(
                    alfabeto,
                    1 + floor(random() * length(alfabeto))::INT,
                    1
                );
                IF i = 5 THEN
                    candidato := candidato || '-';
                END IF;
            END LOOP;
            SELECT EXISTS(
                SELECT 1 FROM reportes WHERE codigo_seguimiento = candidato
            ) INTO choque;
            EXIT WHEN NOT choque;
        END LOOP;
        UPDATE reportes SET codigo_seguimiento = candidato WHERE id = fila.id;
    END LOOP;
END $$;

ALTER TABLE reportes
    ALTER COLUMN codigo_seguimiento SET NOT NULL;

ALTER TABLE reportes
    DROP CONSTRAINT IF EXISTS reportes_codigo_seguimiento_formato;

ALTER TABLE reportes
    ADD CONSTRAINT reportes_codigo_seguimiento_formato
    CHECK (codigo_seguimiento ~ '^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$');

COMMIT;

-- Verificación:
--   SELECT count(*) AS reportes_sin_codigo
--   FROM reportes WHERE codigo_seguimiento IS NULL;
