-- GANESHA — Migración: urgencia base por subcategoría
-- La urgencia final se calcula en el backend:
--   riesgo inmediato = 'si'  → alta
--   riesgo inmediato = 'no'  → urgencia_base de la subcategoría
-- Ejecutar una vez sobre una base existente:
--   psql -U postgres -h 127.0.0.1 -d ganesha -f db/migracion_urgencia.sql

BEGIN;

ALTER TABLE subcategorias
    ADD COLUMN IF NOT EXISTS urgencia_base VARCHAR(10) NOT NULL DEFAULT 'media'
    CHECK (urgencia_base IN ('baja', 'media', 'alta'));

-- Valores por defecto según la categoría
UPDATE subcategorias s
SET urgencia_base = 'alta'
FROM categorias c
WHERE s.categoria_id = c.id AND c.nombre = 'Riesgos';

UPDATE subcategorias s
SET urgencia_base = 'baja'
FROM categorias c
WHERE s.categoria_id = c.id AND c.nombre IN ('Espacio público', 'Otros');

-- Subcategorías de riesgo alto dentro de categorías que no son "Riesgos"
UPDATE subcategorias
SET urgencia_base = 'alta'
WHERE nombre IN (
    'Tapa faltante',
    'Colapso de alcantarillado',
    'Desborde',
    'Poste caído',
    'Cables sueltos',
    'Semáforo dañado',
    'Descarga al río',
    'Derrame',
    'Árbol caído',
    'Árbol en riesgo',
    'Perro agresivo'
);

-- Subcategorías de molestia menor o mantenimiento no urgente
UPDATE subcategorias
SET urgencia_base = 'baja'
WHERE nombre IN (
    'Falta de barrido',
    'Maleza',
    'Poda necesaria',
    'Parque deteriorado',
    'Animal callejero',
    'Comercio informal',
    'Local con música alta',
    'Olores',
    'Ruido',
    'Vehículo abandonado',
    'Calle sin asfaltar',
    'Señalización faltante',
    'Luminaria dañada',
    'Otros'
);

COMMIT;
