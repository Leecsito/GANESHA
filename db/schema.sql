-- GANESHA — Esquema PostgreSQL y datos iniciales
-- Base de datos: ganesha
-- Ejecutar sobre una base vacía:
--   "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -h localhost -d ganesha -f db/schema.sql

CREATE TABLE categorias (
    id          SERIAL PRIMARY KEY,
    nombre      VARCHAR(50) NOT NULL UNIQUE,
    descripcion TEXT NOT NULL
);

CREATE TABLE subcategorias (
    id           SERIAL PRIMARY KEY,
    categoria_id INTEGER NOT NULL REFERENCES categorias(id),
    nombre       VARCHAR(60) NOT NULL,
    descripcion  TEXT NOT NULL,
    urgencia_base VARCHAR(10) NOT NULL DEFAULT 'media'
                  CHECK (urgencia_base IN ('baja', 'media', 'alta')),
    UNIQUE (categoria_id, nombre)
);

CREATE TABLE ciudadanos (
    id        SERIAL PRIMARY KEY,
    cedula    VARCHAR(10) NOT NULL UNIQUE,
    nombre    VARCHAR(100) NOT NULL,
    telefono  VARCHAR(20),
    correo    VARCHAR(100),
    password_hash TEXT,
    creado_en TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE funcionarios (
    id            SERIAL PRIMARY KEY,
    nombre        VARCHAR(100) NOT NULL,
    correo        VARCHAR(100) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    creado_en     TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE reportes (
    id              SERIAL PRIMARY KEY,
    ciudadano_id    INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id  INTEGER REFERENCES funcionarios(id),
    subcategoria_id INTEGER NOT NULL REFERENCES subcategorias(id),
    codigo_seguimiento VARCHAR(16) NOT NULL UNIQUE
                    CHECK (codigo_seguimiento ~ '^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$'),
    ubicacion       TEXT NOT NULL,
    latitud         DOUBLE PRECISION,
    longitud        DOUBLE PRECISION,
    urgencia        VARCHAR(10) NOT NULL CHECK (urgencia IN ('baja', 'media', 'alta')),
    descripcion     TEXT NOT NULL,
    estado          VARCHAR(15) NOT NULL DEFAULT 'pendiente'
                    CHECK (estado IN ('pendiente', 'en atencion', 'cerrada')),
    creado_en       TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE historial_estados (
    id              SERIAL PRIMARY KEY,
    reporte_id      INTEGER NOT NULL REFERENCES reportes(id),
    funcionario_id  INTEGER NOT NULL REFERENCES funcionarios(id),
    estado_anterior VARCHAR(15),
    estado_nuevo    VARCHAR(15) NOT NULL,
    cambiado_en     TIMESTAMP NOT NULL DEFAULT NOW()
);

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

-- Categorías
INSERT INTO categorias (nombre, descripcion) VALUES
('Agua y alcantarillado', 'Problemas con el suministro de agua potable o con la red de alcantarillado y aguas lluvias.'),
('Vías y tránsito', 'Daños o impedimentos en calzadas, aceras, señalización y circulación vehicular o peatonal.'),
('Alumbrado público', 'Fallas en luminarias, postes o cableado del alumbrado de calles y espacios públicos.'),
('Residuos', 'Acumulación, mal manejo o falta de recolección de basura, escombros y desechos en la vía pública.'),
('Contaminación', 'Afectación al ambiente por vertidos, humo, derrames, olores o ruido que perjudican a la comunidad.'),
('Áreas verdes', 'Estado y mantenimiento de árboles, parques, jardines y zonas de recreación.'),
('Animales', 'Animales muertos, callejeros, agresivos, maltratados o plagas que afectan la salud o seguridad.'),
('Espacio público', 'Uso indebido del espacio público o infracciones de control urbano cometidas por terceros.'),
('Riesgos', 'Situaciones de peligro inminente para personas o bienes que requieren atención prioritaria.'),
('Otros', 'Reportes urbanos o ambientales que no encajan en ninguna otra categoría; uso excepcional.');

-- Subcategorías
INSERT INTO subcategorias (categoria_id, nombre, descripcion)
SELECT c.id, s.nombre, s.descripcion
FROM (VALUES
-- Agua y alcantarillado
('Agua y alcantarillado', 'Falta de agua', 'No llega agua potable a viviendas o al sector, de forma total o por varios días.'),
('Agua y alcantarillado', 'Agua turbia', 'El agua llega con color, sedimentos o mal aspecto, lo que hace dudar de su calidad.'),
('Agua y alcantarillado', 'Fuga de agua', 'Agua potable que se escapa por una tubería o conexión rota en la calle o acera.'),
('Agua y alcantarillado', 'Baja presión', 'El agua llega, pero con presión insuficiente para uso normal.'),
('Agua y alcantarillado', 'Sin red de alcantarillado', 'El sector o las viviendas no cuentan con conexión a la red de alcantarillado.'),
('Agua y alcantarillado', 'Colapso de alcantarillado', 'Tubería o colector de aguas servidas roto o hundido que deja de funcionar.'),
('Agua y alcantarillado', 'Tapón', 'Obstrucción de la tubería de alcantarillado que impide el paso de aguas servidas.'),
('Agua y alcantarillado', 'Desborde', 'Aguas servidas o lluvias que salen a la superficie por pozos o sumideros.'),
('Agua y alcantarillado', 'Sumidero tapado', 'Rejilla o sumidero de aguas lluvias obstruido que provoca empozamiento.'),
('Agua y alcantarillado', 'Tapa faltante', 'Tapa de pozo o alcantarilla ausente o rota, con riesgo de caídas.'),
-- Vías y tránsito
('Vías y tránsito', 'Bache', 'Hueco en la calzada que afecta o pone en riesgo a vehículos y peatones.'),
('Vías y tránsito', 'Hundimiento', 'Tramo de calzada o acera que se hundió o cedió por debajo de su nivel.'),
('Vías y tránsito', 'Calle sin asfaltar', 'Vía de tierra o lastre sin pavimento que requiere mejoramiento.'),
('Vías y tránsito', 'Acera dañada', 'Acera rota, desnivelada o inexistente que dificulta el paso peatonal.'),
('Vías y tránsito', 'Vía bloqueada', 'Calle o tramo intransitable por obstáculos, derrumbes o trabajos sin señalizar.'),
('Vías y tránsito', 'Semáforo dañado', 'Semáforo apagado, intermitente o con fallas de funcionamiento.'),
('Vías y tránsito', 'Señalización faltante', 'Letreros, señales o marcas viales ausentes, caídas o ilegibles.'),
('Vías y tránsito', 'Vehículo abandonado', 'Vehículo en desuso estacionado por largo tiempo que obstruye o afea la vía.'),
-- Alumbrado público
('Alumbrado público', 'Luminaria dañada', 'Una lámpara o poste de alumbrado público individual apagado o con falla.'),
('Alumbrado público', 'Sector sin luz', 'Varias luminarias apagadas o ausencia de alumbrado en una calle o zona completa.'),
('Alumbrado público', 'Poste caído', 'Poste de alumbrado o de energía caído o inclinado.'),
('Alumbrado público', 'Cables sueltos', 'Cables de alumbrado o instalaciones colgando a baja altura, sin ser de alta tensión.'),
-- Residuos
('Residuos', 'Botadero clandestino', 'Sitio donde se acumula basura de forma ilegal y repetida.'),
('Residuos', 'Basura no recolectada', 'El carro recolector no pasó o dejó los desechos en el sector.'),
('Residuos', 'Contenedor desbordado', 'Contenedor público lleno, roto o con basura regada alrededor.'),
('Residuos', 'Escombros', 'Restos de construcción o demolición abandonados en la vía o terrenos.'),
('Residuos', 'Quema de basura', 'Desechos quemados al aire libre que generan humo y molestias.'),
('Residuos', 'Falta de barrido', 'Calles o plazas sin limpieza ni barrido periódico.'),
-- Contaminación
('Contaminación', 'Descarga al río', 'Vertido de aguas residuales, químicos o desechos directamente al río.'),
('Contaminación', 'Quebrada contaminada', 'Quebrada con basura, aguas servidas u otro contaminante visible.'),
('Contaminación', 'Contaminación del aire', 'Emisiones o polvo persistente de industrias, talleres o vehículos que afectan el aire.'),
('Contaminación', 'Humo', 'Humo denso de una fuente puntual (chimenea, taller, quema) que molesta a vecinos.'),
('Contaminación', 'Derrame', 'Aceite, combustible o químicos derramados en la calle, suelo o cauce.'),
('Contaminación', 'Olores', 'Malos olores persistentes de origen no identificado o de actividad cercana.'),
('Contaminación', 'Ruido', 'Ruido excesivo de industrias, maquinaria, vehículos u otras fuentes que no sea un local comercial.'),
-- Áreas verdes
('Áreas verdes', 'Árbol caído', 'Árbol ya caído que bloquea la vía, acera o daña propiedades.'),
('Áreas verdes', 'Árbol en riesgo', 'Árbol seco, inclinado o debilitado con peligro de caer.'),
('Áreas verdes', 'Poda necesaria', 'Ramas o follaje que tapan luminarias, cables, señales o el paso.'),
('Áreas verdes', 'Maleza', 'Hierba alta o descuidada en parques, veredas o terrenos públicos.'),
('Áreas verdes', 'Parque deteriorado', 'Parque o jardín con daños en mobiliario, césped o instalaciones.'),
('Áreas verdes', 'Juegos infantiles dañados', 'Juegos de parques rotos o inseguros para los niños.'),
-- Animales
('Animales', 'Animal muerto', 'Cadáver de animal en la vía o espacio público que requiere retiro.'),
('Animales', 'Animal callejero', 'Animales sin dueño que deambulan por el sector, sin comportamiento agresivo.'),
('Animales', 'Perro agresivo', 'Perro que ha atacado o amenaza a personas; implica riesgo para la seguridad.'),
('Animales', 'Maltrato animal', 'Animal sometido a golpes, abandono, encierro o descuido por parte de un dueño.'),
('Animales', 'Plaga', 'Presencia masiva de roedores, insectos u otras plagas que afectan la salubridad.'),
-- Espacio público
('Espacio público', 'Construcción sin permiso', 'Obra levantada sin autorización municipal o que invade terreno público.'),
('Espacio público', 'Ocupación de acera o vía', 'Objetos, mercadería o vehículos que bloquean acera o calzada.'),
('Espacio público', 'Comercio informal', 'Venta ambulante o puestos no autorizados en espacio público.'),
('Espacio público', 'Local con música alta', 'Establecimiento comercial que genera ruido excesivo, sobre todo en la noche.'),
-- Riesgos
('Riesgos', 'Deslizamiento', 'Movimiento de tierra o talud que amenaza viviendas o vías.'),
('Riesgos', 'Inundación', 'Acumulación o desborde de agua que anega calles o viviendas.'),
('Riesgos', 'Socavón', 'Hueco profundo o colapso del suelo que representa peligro inmediato.'),
('Riesgos', 'Cable de alta tensión caído', 'Cable de energía eléctrica de alto voltaje caído o expuesto; riesgo de electrocución.'),
-- Otros
('Otros', 'Otros', 'Solo si el reporte no encaja en ninguna subcategoría anterior.')
) AS s(categoria, nombre, descripcion)
JOIN categorias c ON c.nombre = s.categoria;

-- Urgencia base por subcategoría (la urgencia final la calcula el backend
-- combinando este valor con la respuesta de riesgo inmediato del ciudadano)
UPDATE subcategorias s
SET urgencia_base = 'alta'
FROM categorias c
WHERE s.categoria_id = c.id AND c.nombre = 'Riesgos';

UPDATE subcategorias s
SET urgencia_base = 'baja'
FROM categorias c
WHERE s.categoria_id = c.id AND c.nombre IN ('Espacio público', 'Otros');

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
