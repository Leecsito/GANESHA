# GANESHA — Auditoría de Base de Datos

**Fecha de auditoría:** 23 de noviembre de 2026  
**Alcance:** Esquema PostgreSQL, capa de persistencia y compatibilidad con el backend de chat  
**Base de datos:** `ganesha`  
**Estado del esquema:** reemplazo total **aplicado y verificado** en PostgreSQL (6 tablas)  
**Estado del backend:** **migrado y probado**; `main.py` crea ciudadanos y reportes, calcula la urgencia con `urgencia_base` + riesgo y exige que el usuario marque el punto exacto en el mapa o use GPS  
**Veredicto:** migración ejecutada. El cambio de base de datos fue total, no incremental, y el chat ya guarda reportes reales con el punto elegido por el usuario en el geoportal. Quedan mejoras de seguridad, índices y gestión de estados desde el panel administrativo.

---

## 1. Resumen Ejecutivo

La base de datos original tenía una sola tabla, `personas`, con `cedula`, `nombre` y `apellido`. Ese diseño no soporta el sistema actual de reportes ciudadanos: no tiene ciudadanos con contacto, funcionarios, categorías, subcategorías, reportes, ubicación, urgencia, estados ni historial.

La base fue **reemplazada por completo**. La tabla `personas` ya no existe. El esquema vigente contiene seis tablas:

| Tabla | Rol |
|-------|-----|
| `categorias` | Catálogo de categorías de problemas |
| `subcategorias` | Catálogo detallado, dependiente de una categoría |
| `ciudadanos` | Personas que generan reportes |
| `funcionarios` | Personal municipal con credenciales |
| `reportes` | Incidencias ciudadanas con ubicación, urgencia y estado |
| `historial_estados` | Trazabilidad de los cambios de estado |

> [!IMPORTANT]
> El reemplazo está completo y probado. La base contiene las 10 categorías, 55 subcategorías, 3 funcionarios, 8 ciudadanos y 15 reportes de prueba; el chat ciudadano crea reportes reales, calcula la urgencia con `urgencia_base` + riesgo y exige que el usuario marque el punto exacto en el mapa o use GPS. La prueba de integración con Ollama y PostgreSQL generó los reportes #18 y #20, que se verificaron y eliminaron; el reporte #19 (Juan Carlos Tapia) se conservó con coordenadas para que aparezca en el geoportal. El panel administrativo (`admin.py`) consulta el mismo esquema y su login funciona con las credenciales de prueba.

### 1.1 Qué cambió respecto al DDL propuesto inicialmente

El DDL base solicitado tenía cuatro tablas: `ciudadanos`, `funcionarios`, `reportes` e `historial_estados`, con `reportes.tipo` como texto libre. Durante la implementación se agregaron dos catálogos y se normalizó el tipo de reporte:

| Propuesta inicial | Esquema vigente | Motivo |
|-------------------|-----------------|--------|
| `reportes.tipo VARCHAR(50)` | `reportes.subcategoria_id INTEGER FK` | Evitar texto libre y permitir catálogo jerárquico |
| Sin catálogo | `categorias` + `subcategorias` | Agrupar los tipos de reporte y validar su origen |
| 4 tablas | 6 tablas | Categorías y subcategorías son entidades propias |

> [!NOTE]
> El esquema vigente se documenta en `DOCUMENTACION.md` §6. Esta auditoría resume el estado y las acciones pendientes; ante cualquier diferencia, la documentación técnica es la referencia del esquema y esta auditoría la del plan de migración.

---

## 2. Por Qué el Cambio Debía Ser Total

No era viable una migración incremental sobre `personas`:

| Aspecto | Esquema anterior | Esquema vigente |
|---------|------------------|-----------------|
| Identificación | `cedula` como PK de texto | `id` autoincremental en cada tabla |
| Persona | `nombre` + `apellido` | `ciudadanos.nombre` (nombre completo) |
| Cédula | Obligatoria | **No existe en el modelo** |
| Contacto | No existía | `telefono` y `correo` opcionales |
| Funcionarios | No existía | Entidad con `password_hash` |
| Reportes | No existía | Entidad con subcategoría, ubicación, urgencia y estado |
| Historial | No existía | Bitácora de cambios de estado |
| Catálogos | No existían | 10 categorías y 55 subcategorías de referencia |

### 2.1 Correspondencia de datos

| Campo anterior | Destino | Acción |
|----------------|---------|--------|
| `personas.cedula` | — | **Eliminado.** El modelo vigente no contempla cédula |
| `personas.nombre` | `ciudadanos.nombre` | Fusionar con apellido |
| `personas.apellido` | `ciudadanos.nombre` | Fusionar con nombre |
| — | `ciudadanos.telefono`, `correo` | Nuevos campos, opcionales |
| — | `funcionarios`, `reportes`, `historial_estados` | Nuevas entidades |

> [!WARNING]
> **Pérdida de la cédula:** si el negocio necesita conservarla, debe agregarse explícitamente a `ciudadanos`. No es recuperable desde el esquema actual ni desde la tabla `personas`, que ya no existe. Si existe un respaldo previo, la cédula solo se conserva allí.

---

## 3. Esquema Vigente

### 3.1 Relaciones

```text
categorias (1) ──< subcategorias (N)
subcategorias (1) ──< reportes (N)
ciudadanos (1) ──< reportes (N)
funcionarios (1) ──< reportes (N)          # funcionario_id opcional
reportes (1) ──< historial_estados (N)
funcionarios (1) ──< historial_estados (N)
```

### 3.2 DDL de referencia

```sql
CREATE TABLE categorias (
    id          SERIAL PRIMARY KEY,
    nombre      VARCHAR(50) NOT NULL UNIQUE,
    descripcion TEXT NOT NULL
);

CREATE TABLE subcategorias (
    id             SERIAL PRIMARY KEY,
    categoria_id   INTEGER NOT NULL REFERENCES categorias(id),
    nombre         VARCHAR(60) NOT NULL,
    descripcion    TEXT NOT NULL,
    urgencia_base  VARCHAR(10) NOT NULL DEFAULT 'media'
                   CHECK (urgencia_base IN ('baja', 'media', 'alta')),
    UNIQUE (categoria_id, nombre)
);

CREATE TABLE ciudadanos (
    id        SERIAL PRIMARY KEY,
    nombre    VARCHAR(100) NOT NULL,
    telefono  VARCHAR(20),
    correo    VARCHAR(100),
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
```

### 3.3 Orden de creación

1. `categorias`
2. `subcategorias`
3. `ciudadanos` y `funcionarios`
4. `reportes`
5. `historial_estados`

### 3.4 Seed obligatorio

Sin categorías ni subcategorías no se puede crear un reporte, porque `reportes.subcategoria_id` es `NOT NULL`. La migración aplicada carga, según la documentación vigente, **10 categorías y 55 subcategorías**:

| Categoría | Subcategorías |
|-----------|---------------|
| Agua y alcantarillado | 10 |
| Vías y tránsito | 8 |
| Alumbrado público | 4 |
| Residuos | 6 |
| Contaminación | 7 |
| Áreas verdes | 6 |
| Animales | 5 |
| Espacio público | 4 |
| Riesgos | 4 |
| Otros | 1 |

---

## 4. Diccionario Resumido

### 4.1 `categorias`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `nombre` | `VARCHAR(50)` | NOT NULL, UNIQUE |
| `descripcion` | `TEXT` | NOT NULL |

### 4.2 `subcategorias`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `categoria_id` | `INTEGER` | NOT NULL, FK → `categorias.id` |
| `nombre` | `VARCHAR(60)` | NOT NULL |
| `descripcion` | `TEXT` | NOT NULL |
| `urgencia_base` | `VARCHAR(10)` | NOT NULL, DEFAULT `media`, CHECK `baja`/`media`/`alta` |

La combinación `(categoria_id, nombre)` es única. El mismo nombre puede repetirse en categorías distintas. `urgencia_base` se combina con el riesgo inmediato para calcular la urgencia final.

### 4.3 `ciudadanos`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `nombre` | `VARCHAR(100)` | NOT NULL |
| `telefono` | `VARCHAR(20)` | NULL |
| `correo` | `VARCHAR(100)` | NULL |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` |

### 4.4 `funcionarios`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `nombre` | `VARCHAR(100)` | NOT NULL |
| `correo` | `VARCHAR(100)` | NOT NULL, UNIQUE |
| `password_hash` | `TEXT` | NOT NULL |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` |

### 4.5 `reportes`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `ciudadano_id` | `INTEGER` | NOT NULL, FK → `ciudadanos.id` |
| `funcionario_id` | `INTEGER` | NULL, FK → `funcionarios.id` |
| `subcategoria_id` | `INTEGER` | NOT NULL, FK → `subcategorias.id` |
| `ubicacion` | `TEXT` | NOT NULL |
| `latitud` | `DOUBLE PRECISION` | NULL |
| `longitud` | `DOUBLE PRECISION` | NULL |
| `urgencia` | `VARCHAR(10)` | NOT NULL, CHECK (`baja`, `media`, `alta`) |
| `descripcion` | `TEXT` | NOT NULL |
| `estado` | `VARCHAR(15)` | NOT NULL, DEFAULT `pendiente`, CHECK (`pendiente`, `en atencion`, `cerrada`) |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` |

### 4.6 `historial_estados`

| Campo | Tipo | Restricción |
|-------|------|-------------|
| `id` | `SERIAL` | PK |
| `reporte_id` | `INTEGER` | NOT NULL, FK → `reportes.id` |
| `funcionario_id` | `INTEGER` | NOT NULL, FK → `funcionarios.id` |
| `estado_anterior` | `VARCHAR(15)` | NULL |
| `estado_nuevo` | `VARCHAR(15)` | NOT NULL, sin `CHECK` |
| `cambiado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` |

---

## 5. Impacto en el Código

### 5.1 Backend del chat (`main.py`) — **migrado**

| Componente | Estado | Resultado |
|------------|--------|-----------|
| `guardar_persona()` | **Reemplazado** | `guardar_reporte()` busca/crea el ciudadano e inserta en `reportes` dentro de una transacción |
| `Datos` (Pydantic) | **Migrado** | 11 campos: nombre, contacto, categoría/subcategoría, ubicación, riesgo, urgencia, descripción y coordenadas |
| `FORMAT` | **Migrado** | JSON Schema con 10 campos extraídos (incluido `riesgo`) y `respuesta` |
| `SYSTEM_PROMPT` / `NATURAL_PROMPT` | **Migrados** | Registran un ciudadano y su reporte, sin pedir al usuario un nivel de urgencia |
| `cedula_valida()` | **Eliminada** | Reemplazada por validaciones de teléfono, correo, riesgo, coordenadas y catálogo |
| `pedir_dato()` | **Migrado** | Pide nombre, subcategoría, ubicación, riesgo y descripción |
| `urgencia` | **Calculada** | `calcular_urgencia()` combina `subcategorias.urgencia_base` con `riesgo = si/no` |
| `en_riobamba()` / `reverse_geocodificar()` | **Agregadas** | Validan el punto elegido por el usuario y obtienen una etiqueta opcional desde GPS |
| `POST /chat` | **Migrado** | Carga el catálogo, clasifica, calcula urgencia, valida el punto del mapa y guarda; devuelve `reporte_id` |
| Captura de `UniqueViolation` | **Retirada** | El chat ya no maneja cédulas; `funcionarios.correo` se gestiona en el admin |
| `DB_CONFIG` | **Correcto** | Apunta a `ganesha`, la base vigente, con el password de `.env` |

> [!NOTE]
> `cargar_catalogo()` y `guardar_reporte()` se ejecutan con `asyncio.to_thread` para no bloquear el event loop. Los errores de PostgreSQL se traducen a `503` (conexión) o `500` (lectura/escritura) sin filtrar detalles internos.

### 5.2 Panel administrativo (`admin.py`) — **compatible**

`admin.py` ya consulta `reportes`, `ciudadanos`, `subcategorias`, `categorias` y `funcionarios`; el login y el WebSocket funcionan contra el esquema nuevo. No requiere cambios por la migración, salvo las mejoras de seguridad pendientes (MD5, WebSocket sin autenticación).

### 5.3 Frontend ciudadano (`ganesha/`)

| Elemento | Estado | Resultado |
|----------|--------|-----------|
| `SALUDO` | **Actualizado** | Invita a describir el problema, el lugar y el contacto |
| Objeto `datos` | **Migrado** | 11 campos con `datosVacios()`; se reinicia tras guardar |
| Panel `datos` | **Actualizado** | Muestra nombre/contacto, categoría/subcategoría, urgencia calculada/ubicación, descripción y GPS si existe |
| Tarjeta de ubicación | **Agregada** | Se inserta debajo del mensaje solo cuando `requiere_ubicacion = true`; no está fija al final del chat |
| Buscador de direcciones | **Agregado** | Consulta Nominatim limitada a Riobamba y muestra hasta 5 resultados |
| Mapa Leaflet | **Agregado** | El usuario toca el punto exacto y se coloca un marcador; no lo determina el programa |
| Botón 📍 / Confirmar | **Agregados** | GPS para la ubicación actual y confirmación del punto seleccionado |
| Aviso `✓ Datos guardados` | **Actualizado** | Ahora muestra `✓ Reporte #N registrado` |
| Selector de modelos | **Correcto** | Se mantiene |

> [!WARNING]
> El string exacto `"Reporte registrado"` es un marcador de protocolo entre el frontend y `mensajes_persona_actual()`. Si se cambia en un solo lado, el backend mezclará conversaciones de reportes distintos.

### 5.4 Motor de IA (Ollama)

- **No se requiere un modelo nuevo por el cambio de base de datos.** `qwen2.5:3b` sigue siendo suficiente para extraer campos estructurados.
- El nuevo reporte tiene más campos; si la extracción baja de calidad, se puede evaluar `qwen2.5:7b` como mejora opcional.
- El contrato `FORMAT` ya fue actualizado y probado: `qwen2.5:3b` clasificó correctamente un bache como `Vías y tránsito / Bache` y el backend guardó el reporte.

---

## 6. Plan de Migración del Backend (Ejecutado)

La base y el backend ya están migrados. Esta sección se conserva como registro del plan que se siguió y de los pasos de verificación.

### Fase 1 — Verificar el esquema

```sql
\dt
\d+ categorias
\d+ subcategorias
\d+ ciudadanos
\d+ funcionarios
\d+ reportes
\d+ historial_estados

SELECT COUNT(*) FROM categorias;
SELECT COUNT(*) FROM subcategorias;
```

Resultado esperado: seis tablas, sin `personas`, con 10 categorías y 55 subcategorías.

### Fase 2 — Definir el mapeo funcional

Antes de escribir código hay que decidir:

1. **Ciudadano:** ¿se busca por teléfono/correo o se crea uno nuevo en cada reporte?
2. **Cédula:** ¿se descarta definitivamente o se agrega a `ciudadanos`?
3. **Subcategoría:** ¿la elige el ciudadano de una lista o la infiere la IA?
4. **Ubicación:** ¿texto libre, coordenadas o ambas?
5. **Urgencia:** ¿la declara el ciudadano o la clasifica la IA?
6. **Funcionario:** ¿el reporte nace sin asignar (`funcionario_id = NULL`)?
7. **Historial:** ¿se registra el alta como primer cambio de estado?

### Fase 3 — Actualizar `main.py`

1. Redefinir `Datos` con los campos del ciudadano y del reporte.
2. Actualizar `FORMAT` y los prompts.
3. Eliminar `cedula_valida()` y agregar validaciones de correo, urgencia, coordenadas y subcategoría.
4. Reemplazar `guardar_persona()` por una función transaccional que:
   - cree o recupere el ciudadano;
   - inserte el reporte con `subcategoria_id`, `ubicacion`, `urgencia`, `descripcion` y `estado = 'pendiente'`;
   - registre el alta en `historial_estados` si se decide que el historial empieza en el alta.
5. Actualizar `POST /chat` y sus mensajes de error.
6. Actualizar el frontend ciudadano.

### Fase 4 — Pruebas

```sql
-- Reporte con datos relacionados
SELECT r.id, c.nombre AS ciudadano, cat.nombre AS categoria,
       sub.nombre AS subcategoria, r.urgencia, r.estado, r.creado_en
FROM reportes r
JOIN ciudadanos c ON c.id = r.ciudadano_id
JOIN subcategorias sub ON sub.id = r.subcategoria_id
JOIN categorias cat ON cat.id = sub.categoria_id
ORDER BY r.id DESC;

-- Historial
SELECT h.id, h.reporte_id, h.estado_anterior, h.estado_nuevo,
       f.nombre AS funcionario, h.cambiado_en
FROM historial_estados h
JOIN funcionarios f ON f.id = h.funcionario_id
ORDER BY h.id DESC;
```

Casos mínimos:

- [ ] Ciudadano nuevo + reporte válido → una fila en `ciudadanos` y una en `reportes`.
- [ ] Subcategoría inexistente → rechazo por FK.
- [ ] Urgencia inválida → rechazo por `CHECK`.
- [ ] Estado inválido → rechazo por `CHECK`.
- [ ] Reporte sin funcionario → permitido (`funcionario_id NULL`).
- [ ] Cambio de estado → fila en `historial_estados`.
- [ ] Sin referencias a `personas` en el código.

### Fase 5 — Documentación

- Actualizar `DOCUMENTACION.md` con el flujo definitivo.
- Actualizar esta auditoría con el estado final.
- Eliminar de la documentación cualquier referencia a `personas` como modelo vigente.

---

## 7. Hallazgos y Riesgos del Esquema Vigente

| # | Severidad | Hallazgo | Recomendación |
|---|-----------|----------|---------------|
| 1 | **Resuelto** | El backend ya inserta en `ciudadanos` y `reportes`; el chat guarda reportes reales | Mantener la prueba de integración y agregar tests automatizados |
| 2 | **Alta** | `historial_estados.estado_nuevo` no tiene `CHECK` y puede divergir de `reportes.estado` | Agregar `CHECK` con los mismos valores o validar en una transacción |
| 3 | **Alta** | No existe trigger que garantice que cada cambio de estado genere historial | Insertar reporte + historial en una transacción o crear un trigger |
| 4 | **Alta** | `funcionarios.password_hash` se compara con `md5()` en el login demo | Migrar a bcrypt/Argon2 y sesiones HttpOnly antes de producción |
| 5 | **Alta** | `/ws/reportes` no valida autenticación | Proteger el WebSocket con sesión/token |
| 6 | **Media** | Las claves foráneas no definen `ON DELETE` | Definir `RESTRICT` (recomendado) o `CASCADE` según retención |
| 7 | **Media** | `ciudadanos.telefono` y `correo` no son únicos | Definir deduplicación o índices únicos parciales |
| 8 | **Media** | No hay índices en claves foráneas, estado ni fecha | Crear índices (sección 7.1) |
| 9 | **Media** | `TIMESTAMP` sin zona horaria | Evaluar `TIMESTAMPTZ` |
| 10 | **Media** | `latitud` y `longitud` no validan rangos en la base | El backend valida con `coordenada()` y `en_riobamba()`; opcionalmente agregar `CHECK` (`-90..90`, `-180..180`) |
| 11 | **Resuelto** | El chat infiere y valida la subcategoría contra el catálogo antes de guardar | Mantener el catálogo actualizado y probar nuevas subcategorías |
| 12 | **Media** | No hay endpoint para crear/editar reportes desde el admin | Implementar cuando se cierre el flujo ciudadano |
| 13 | **Baja** | `estado` usa `'en atencion'` sin tilde | Mantener el string exacto o normalizar a `en_atencion` |
| 14 | **Baja** | `SERIAL` está en desuso frente a `IDENTITY` | Evaluar `GENERATED ALWAYS AS IDENTITY` |
| 15 | **Baja** | No hay borrado lógico ni `actualizado_en` | Evaluar `activo`/`updated_at` |
| 16 | **Baja** | `reportes.ciudadano_id` es obligatorio | Confirmar si se permiten reportes anónimos |

### 7.1 Índices recomendados

```sql
CREATE INDEX idx_subcategorias_categoria ON subcategorias (categoria_id);
CREATE INDEX idx_reportes_ciudadano      ON reportes (ciudadano_id);
CREATE INDEX idx_reportes_funcionario    ON reportes (funcionario_id);
CREATE INDEX idx_reportes_subcategoria   ON reportes (subcategoria_id);
CREATE INDEX idx_reportes_estado         ON reportes (estado);
CREATE INDEX idx_reportes_creado_en      ON reportes (creado_en DESC);
CREATE INDEX idx_historial_reporte       ON historial_estados (reporte_id);
CREATE INDEX idx_historial_funcionario   ON historial_estados (funcionario_id);
```

> [!NOTE]
> Estos índices no forman parte del DDL aplicado. Son una mejora recomendada, no un requisito para que el esquema funcione.

---

## 8. Checklist

### Base de datos (completado)

- [x] Reemplazar `personas` por el modelo de ciudadanos, funcionarios, reportes e historial.
- [x] Agregar `categorias` y `subcategorias`.
- [x] Reemplazar `reportes.tipo` por `reportes.subcategoria_id`.
- [x] Cargar 10 categorías y 55 subcategorías de referencia.
- [x] Verificar el estado real con `\dt` y `SELECT COUNT(*)` (10/55/8/3/15/14).
- [x] Cargar los datos de prueba del geoportal (`db/seed_test.sql`).
- [x] Agregar `subcategorias.urgencia_base` y cargar 15 altas / 24 medias / 16 bajas (`db/migracion_urgencia.sql`).
- [x] Asignar coordenadas iniciales al reporte #19 para que aparezca en el geoportal.
- [ ] Crear índices recomendados.
- [ ] Definir política `ON DELETE`.

### Backend (completado)

- [x] Eliminar `guardar_persona()` y el `INSERT INTO personas`.
- [x] Crear `cargar_catalogo()` y `guardar_reporte()` para ciudadanos/reportes.
- [x] Actualizar `Datos`, `ChatRequest`, `FORMAT` y prompts.
- [x] Reemplazar `cedula_valida()` por validaciones de contacto, riesgo, coordenadas y catálogo.
- [x] Actualizar `pedir_dato()` y `campos_faltantes()` para insistir en la dirección y el riesgo.
- [x] Calcular la urgencia con `urgencia_base` + `riesgo` (sin preguntarle al usuario el nivel).
- [x] Agregar mapa Leaflet en el chat y botón GPS; el punto lo elige el usuario.
- [x] Mostrar la tarjeta de ubicación solo cuando `requiere_ubicacion = true`, debajo del mensaje del asistente.
- [x] Agregar buscador de direcciones Nominatim limitado a Riobamba.
- [x] Validar el punto con `en_riobamba()` y usar `reverse_geocodificar()` solo para la etiqueta textual.
- [x] Actualizar `POST /chat` y sus errores.
- [x] Probar la conversación completa con Ollama y PostgreSQL (reportes #19 y #20 verificados; #20 eliminado).
- [ ] Registrar los cambios de estado en `historial_estados` desde el panel administrativo.
- [ ] Implementar autenticación real de funcionarios (bcrypt/Argon2).
- [ ] Proteger `/ws/reportes`.

### Frontend (completado)

- [x] Cambiar el saludo y el panel de datos.
- [x] Mostrar categoría/subcategoría, ubicación y urgencia calculada.
- [x] Agregar el botón 📍 de ubicación GPS y la línea de coordenadas en el panel.
- [x] Actualizar el aviso de éxito y el marcador `"Reporte registrado"` en ambos lados.
- [x] Probar el flujo completo de creación de reportes.
- [ ] Mostrar el estado del reporte y el número de reporte en el panel ciudadano.

### Documentación

- [x] Actualizar `DOCUMENTACION.md` con el flujo final.
- [x] Actualizar esta auditoría con el estado final.

---

## 9. Criterios de Aceptación

La migración se considera completada cuando:

1. `\dt` muestra las seis tablas y no existe `personas`.
2. `main.py` no contiene referencias a `personas` ni a `cedula`.
3. El chat registra un ciudadano y un reporte con `subcategoria_id`, `ubicacion`, `riesgo`, `urgencia` calculada, `descripcion` y coordenadas elegidas por el usuario en el mapa o GPS.
4. Una subcategoría inexistente es rechazada por la FK.
5. Una urgencia o estado inválido es rechazado por los `CHECK`.
6. Un reporte puede quedar sin funcionario asignado.
7. Cada cambio de estado genera una fila en `historial_estados`.
8. El panel administrativo muestra el reporte nuevo por WebSocket.
9. `DOCUMENTACION.md` refleja el modelo vigente.
10. El respaldo previo se conserva hasta validar el flujo completo.

> [!NOTE]
> Cumplidos en la migración actual: 1-6 y 8-9. Pendientes: 7 (el panel administrativo aún no cambia estados ni escribe en `historial_estados`) y 10 (no se generó un respaldo formal de la base; el esquema y el seed están versionados en `db/schema.sql` y `db/seed_test.sql`).

---

## 10. Conclusión

El reemplazo total de la base de datos fue la decisión correcta:

- `personas` no soportaba ciudadanos, funcionarios, reportes ni historial.
- La cédula dejó de ser la clave de identificación.
- El tipo de reporte se normalizó en `categorias` y `subcategorias`.
- La base vigente tiene seis tablas relacionadas y un seed de catálogos.

**Estado actual:** esquema aplicado y backend migrado. El chat ciudadano carga el catálogo, clasifica el problema, calcula la urgencia con `urgencia_base` + `riesgo`, y exige que el usuario marque el punto exacto con el buscador, el mapa o el GPS; la tarjeta de ubicación aparece solo cuando falta el punto. Luego crea o reutiliza el ciudadano y registra el reporte con `estado = 'pendiente'`. La conversación de prueba con `qwen2.5:3b` y PostgreSQL finalizó correctamente: pidió nombre, dirección y riesgo; sin el punto del mapa no guardó; con el punto confirmado guardó el reporte #20 con urgencia media, y se eliminó después. El reporte #19 se conservó con coordenadas para que aparezca en el geoportal. Las siguientes acciones son de seguridad y gestión: autenticación real, protección del WebSocket, índices y endpoints para que el panel administrativo cambie estados y escriba en `historial_estados`.

---

## Anexo A — DDL Inicialmente Propuesto (Superado)

Este fue el DDL base que motivó la auditoría. Se conserva como referencia histórica. La implementación final lo extendió con `categorias` y `subcategorias`, y reemplazó `reportes.tipo` por `reportes.subcategoria_id`.

```sql
CREATE TABLE ciudadanos (
    id        SERIAL PRIMARY KEY,
    nombre    VARCHAR(100) NOT NULL,
    telefono  VARCHAR(20),
    correo    VARCHAR(100),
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
    id             SERIAL PRIMARY KEY,
    ciudadano_id   INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id INTEGER REFERENCES funcionarios(id),
    tipo           VARCHAR(50) NOT NULL,
    ubicacion      TEXT NOT NULL,
    latitud        DOUBLE PRECISION,
    longitud       DOUBLE PRECISION,
    urgencia       VARCHAR(10) NOT NULL CHECK (urgencia IN ('baja', 'media', 'alta')),
    descripcion    TEXT NOT NULL,
    estado         VARCHAR(15) NOT NULL DEFAULT 'pendiente'
                   CHECK (estado IN ('pendiente', 'en atencion', 'cerrada')),
    creado_en      TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE historial_estados (
    id              SERIAL PRIMARY KEY,
    reporte_id      INTEGER NOT NULL REFERENCES reportes(id),
    funcionario_id  INTEGER NOT NULL REFERENCES funcionarios(id),
    estado_anterior VARCHAR(15),
    estado_nuevo    VARCHAR(15) NOT NULL,
    cambiado_en     TIMESTAMP NOT NULL DEFAULT NOW()
);
```

> [!NOTE]
> El esquema vigente ya **no usa `tipo`**. Cualquier código, consulta o documentación que todavía haga referencia a `reportes.tipo` está desactualizado y debe usar `subcategoria_id` con el JOIN a `subcategorias` y `categorias`.

---

## ⚠️ DIRECTIVA DE MANTENIMIENTO

> [!IMPORTANT]
> Esta auditoría debe actualizarse cuando se complete la migración del backend. Al finalizar, cambiar el veredicto por `ejecutada`, registrar la fecha de cutover y cualquier desviación respecto al esquema documentado. La documentación técnica principal (`DOCUMENTACION.md`) debe actualizarse en el mismo cambio.
