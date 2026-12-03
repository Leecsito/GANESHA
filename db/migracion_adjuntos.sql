-- GANESHA - Fase 2: una foto por reporte
-- Crea la tabla de adjuntos de imagen. Ejecutar una sola vez.
-- La foto vive en ganesha/adjuntos/ (ignorada por Git); la base solo guarda
-- metadatos y el nombre relativo del archivo.

BEGIN;

CREATE TABLE reportes_adjuntos (
    id                    BIGSERIAL PRIMARY KEY,
    token                 VARCHAR(64) NOT NULL UNIQUE,
    reporte_id            INTEGER REFERENCES reportes(id) ON DELETE CASCADE,
    estado                VARCHAR(15) NOT NULL DEFAULT 'temporal'
                          CHECK (estado IN ('temporal','aceptada','rechazada',
                                            'vinculada','eliminada')),
    ruta                  TEXT,
    mime                  VARCHAR(40) NOT NULL,
    tamano_bytes          BIGINT NOT NULL,
    ancho                 INTEGER NOT NULL,
    alto                  INTEGER NOT NULL,
    hash_sha256           CHAR(64) NOT NULL,
    descripcion_ia        TEXT,
    probabilidad_relacion NUMERIC(3,2)
                          CHECK (probabilidad_relacion IS NULL
                                 OR (probabilidad_relacion >= 0
                                     AND probabilidad_relacion <= 1)),
    categoria_sugerida    VARCHAR(50),
    subcategoria_sugerida VARCHAR(60),
    contiene_rostros      BOOLEAN NOT NULL DEFAULT FALSE,
    contiene_placas       BOOLEAN NOT NULL DEFAULT FALSE,
    contiene_documento    BOOLEAN NOT NULL DEFAULT FALSE,
    motivo_rechazo        TEXT,
    creado_en             TIMESTAMP NOT NULL DEFAULT NOW(),
    expira_en             TIMESTAMP
);

CREATE UNIQUE INDEX idx_adjuntos_reporte_unico
    ON reportes_adjuntos(reporte_id)
    WHERE reporte_id IS NOT NULL;

CREATE INDEX idx_adjuntos_pendientes
    ON reportes_adjuntos(expira_en)
    WHERE reporte_id IS NULL;

COMMENT ON COLUMN reportes_adjuntos.probabilidad_relacion IS
    'Probabilidad estimada de que la imagen se relacione con el reporte';

COMMIT;
