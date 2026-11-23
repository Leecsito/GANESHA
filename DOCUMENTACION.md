# GANESHA — Documentación Técnica

**Tipo:** Aplicación web con frontend ciudadano, panel administrativo con geoportal en tiempo real y esquema PostgreSQL para categorías, subcategorías, ciudadanos, funcionarios, reportes e historial de estados  
**Backend:** FastAPI (Python)  
**Frontend:** HTML, CSS y JavaScript estático organizado por componentes (sin frameworks; Leaflet para el mapa)  
**Motor de IA:** Ollama con modelos locales y salida estructurada JSON  
**Base de datos:** PostgreSQL (`ganesha`): `categorias`, `subcategorias`, `ciudadanos`, `funcionarios`, `reportes` e `historial_estados`  
**Entorno de ejecución:** Python 3.10+ (Windows / Linux)  
**Control de versiones:** Git / GitHub (`Leecsito/GANESHA`)

> [!IMPORTANT]
> **Estado del esquema:** la base `ganesha` fue actualizada y ya no contiene la tabla `personas`. El backend de chat (`main.py`) todavía ejecuta `INSERT INTO personas`, por lo que el guardado quedará pendiente hasta migrar el código al nuevo esquema. Las secciones 3, 4, 5, 7 y 8 describen el frontend ciudadano; la sección 6 documenta el esquema vigente y la sección 12 el panel administrativo (`admisha`) con su geoportal en vivo. El plan de migración y los riesgos están en [AUDITORIA.md](AUDITORIA.md).
>
> **Dos frontends:** `ganesha/` se ejecuta en el puerto 8000 con `main.py`; `admisha/` se ejecuta en el puerto 8001 con `admin.py`. El panel administrativo usa un WebSocket que consulta PostgreSQL cada 3 segundos para mostrar reportes nuevos sin recargar la página.

---

## 1. Stack Tecnológico

| Capa | Tecnología | Propósito |
|------|------------|-----------|
| **Lenguaje base** | Python 3.10+ | Backend, validaciones y acceso a datos |
| **Framework web** | `fastapi` | Definición de endpoints, validación de payloads con Pydantic y servidor ASGI |
| **Servidor ASGI** | `uvicorn` | Ejecución del backend en desarrollo y producción |
| **Cliente HTTP** | `httpx` (`AsyncClient`) | Comunicación asíncrona con la API de Ollama |
| **Base de datos** | `psycopg[binary]` (psycopg 3) | Conexión e inserción parametrizada en PostgreSQL |
| **Configuración** | `python-dotenv` | Carga de variables de entorno desde `.env` |
| **Motor de IA** | Ollama (`/api/chat`) | Extracción de datos y generación de respuestas conversacionales |
| **Modelo obligatorio** | `qwen2.5:3b` | Único modelo necesario para el funcionamiento mínimo; el selector admite otros opcionales |
| **Frontend** | HTML5 + CSS3 + JavaScript vanilla + Leaflet | Chat ciudadano, login administrativo y geoportal con mapa de reportes |
| **Base de datos relacional** | PostgreSQL | Persistencia de categorías, subcategorías, ciudadanos, funcionarios, reportes e historial de estados |
| **Control de versiones** | Git / GitHub | Repositorio `Leecsito/GANESHA` |

> [!NOTE]
> No se utilizan frameworks de frontend (React, Vue, etc.) ni ORM. Cada frontend está separado en componentes con `index.html`, `style.css` y `script.js`; Leaflet se carga por CDN únicamente para el mapa. El acceso a PostgreSQL se realiza con SQL parametrizado directo.

---

## 2. Estructura de Directorios

```
GANESHA/
│
├── main.py                  # Backend ciudadano/chat (puerto 8000)
├── admin.py                 # Backend administrativo, login y WebSocket (puerto 8001)
├── DOCUMENTACION.md         # Documentación técnica central del proyecto
├── requirements.txt         # Dependencias del proyecto Python (sin versiones fijadas)
├── .gitignore               # Excluye .env, __pycache__, entornos virtuales y archivos de editores
├── .env                     # Contraseña de PostgreSQL (IGNORADO en Git)
│
├── ganesha/                 # Frontend ciudadano
│   ├── index.html
│   ├── style.css
│   └── script.js
│
└── admisha/                 # Frontend administrativo
    ├── index.html           # Login
    ├── style.css
    ├── script.js
    └── geoportal/           # Componente del geoportal
        ├── index.html
        ├── style.css
        └── script.js
```

### Convención de archivos

| Archivo | Rol | Se versiona |
|---------|-----|-------------|
| `main.py` | Backend del chat y servidor del frontend ciudadano | Sí |
| `admin.py` | Backend del login administrativo, API y WebSocket | Sí |
| `ganesha/index.html`, `style.css`, `script.js` | Componente del frontend ciudadano | Sí |
| `admisha/index.html`, `style.css`, `script.js` | Componente de login administrativo | Sí |
| `admisha/geoportal/` | Componente del geoportal (mapa y reportes en vivo) | Sí |
| `requirements.txt` | Dependencias de Python | Sí |
| `.env` | Secreto `DB_PASSWORD` | **No** (ignorado por `.gitignore`) |
| `__pycache__/` | Caché de bytecode de Python | **No** (ignorado) |

---

## 3. Arquitectura del Sistema

### A. Diagrama Global de Flujo

```
┌────────────────────────────────────────────────────────────────────┐
│                        Navegador (index.html)                      │
│  - Historial de conversación en memoria (`history`)                │
│  - Datos acumulados de la persona (`datos`)                        │
│  - Selector de modelo / Limpiar chat                               │
└───────────────────────────────┬────────────────────────────────────┘
                                │ POST /chat
                                │ { model, messages, datos }
                                ▼
┌────────────────────────────────────────────────────────────────────┐
│                         FastAPI (main.py)                          │
│                                                                    │
│  1. Recorta la conversación a la persona actual                    │
│     (`mensajes_persona_actual`)                                    │
│  2. Normaliza el estado recibido (`texto_limpio`, `cedula_valida`) │
│  3. Construye el prompt con los datos ya recogidos                 │
│  4. Llama a Ollama con salida estructurada (`format`)              │
│  5. Parsea, valida y combina sin pisar datos previos               │
│  6. Detecta repeticiones y decide si pide una segunda respuesta    │
│  7. Si los 3 datos son válidos → INSERT en PostgreSQL              │
└───────────────┬────────────────────────────────┬───────────────────┘
                │ POST /api/chat                 │ INSERT INTO personas
                ▼                                ▼
┌──────────────────────────────┐     ┌──────────────────────────────┐
│      Ollama (local)          │     │        PostgreSQL            │
│  http://localhost:11434      │     │  DB: ganesha                 │
│  Modelo: qwen2.5:3b (def.)   │     │  Tabla: personas             │
└──────────────────────────────┘     └──────────────────────────────┘
```

> [!NOTE]
> El diagrama refleja el código actual de `main.py`, que todavía apunta a la tabla heredada `personas`. El esquema vigente de PostgreSQL es el de la sección 6 y no incluye esa tabla; la migración del backend está pendiente.

### B. Flujo de una Petición (`POST /chat`)

1. **Entrada:** el frontend envía el historial completo de mensajes y el estado acumulado `datos` (`nombre`, `apellido`, `cedula`).
2. **Aislamiento de persona:** `mensajes_persona_actual()` busca el último mensaje del asistente cuyo contenido sea exactamente `"Datos guardados"` y descarta todo lo anterior. Así, tras un registro, la nueva persona empieza con el contexto limpio aunque el chat visible conserve el historial.
3. **Normalización del estado previo:** `texto_limpio()` recorta y convierte cadenas vacías en `None`; `cedula_valida()` elimina espacios y guiones y exige exactamente 10 dígitos.
4. **Primera llamada a Ollama:** se envía el `SYSTEM_PROMPT` junto con el JSON de datos ya recogidos, `format=FORMAT`, `stream=false` y `temperature=0`.
5. **Validación de la extracción:** si Ollama devuelve un JSON inválido o no es un objeto, se responde `502`. Si devuelve una cédula no vacía pero inválida, se descarta y se pide de nuevo.
6. **Combinación de datos:** los valores nuevos solo sustituyen a los previos si son válidos; un `null` del modelo nunca borra un dato ya recogido.
7. **Respuesta conversacional opcional:** si el modelo repite el mensaje del usuario o su propia respuesta anterior, o si el usuario acaba de aportar datos y aún faltan campos, se realiza una segunda llamada a Ollama con `NATURAL_PROMPT` (sin `format`). Si esa respuesta también es repetitiva, se usa la frase determinista de `pedir_dato()`.
8. **Guardado (código actual):** si `nombre`, `apellido` y `cedula` están completos y la cédula es válida, se ejecuta el `INSERT` en la tabla heredada `personas` dentro de `asyncio.to_thread` para no bloquear el event loop. Este paso está pendiente de migración al esquema vigente (sección 6).
9. **Respuesta:** se devuelve `respuesta`, el estado actualizado `datos`, la bandera `guardado` y el tiempo total `seconds`.

### C. Máquina de Estados Lógica

```
                    ┌──────────────────────────────┐
                    │ Faltan datos (nombre,        │
                    │ apellido o cédula)           │
                    └──────────────┬───────────────┘
                                   │ usuario aporta datos
                                   ▼
                    ┌──────────────────────────────┐
                    │ Datos incompletos            │
                    │ → se piden los faltantes     │
                    └──────────────┬───────────────┘
                                   │ los 3 campos válidos
                                   ▼
                    ┌──────────────────────────────┐
                    │ INSERT INTO personas         │
                    └──────────────┬───────────────┘
                          ┌────────┴────────┐
                          │                 │
                    éxito │                 │ cédula duplicada
                          ▼                 ▼
              ┌───────────────────┐  ┌──────────────────────────┐
              │ "Datos guardados" │  │ "Esa cédula ya está      │
              │ guardado = true   │  │ registrada"              │
              │ datos → null      │  │ guardado = false         │
              └───────────────────┘  └──────────────────────────┘
```

---

## 4. Módulos y Componentes en Detalle

### [Backend] `main.py`

#### Configuración y constantes

| Constante | Valor | Descripción |
|-----------|-------|-------------|
| `BASE_DIR` | Directorio de `main.py` | Base para resolver `.env`, `ganesha/` y `admisha/` |
| `OLLAMA_URL` | `http://localhost:11434/api/chat` | Endpoint de chat de Ollama |
| `GANESHA_DIR` | `BASE_DIR / "ganesha"` | Carpeta del frontend ciudadano |
| `DB_CONFIG` | host `localhost`, puerto `5432`, db `ganesha`, user `postgres`, password desde `.env`, `connect_timeout` 5 s | Configuración de PostgreSQL |
| `SYSTEM_PROMPT` | Prompt de extracción | Instruye a extraer solo datos explícitos, no inventar, responder en español y no repetir |
| `NATURAL_PROMPT` | Prompt conversacional | Instruye una respuesta natural, breve y amable para la segunda llamada |
| `FORMAT` | JSON Schema | Contrato de salida estructurada de Ollama |

#### Modelos Pydantic

| Modelo | Campos | Uso |
|--------|--------|-----|
| `Message` | `role: str`, `content: str` | Mensajes del historial enviados por el frontend |
| `Datos` | `nombre`, `apellido`, `cedula` (`str \| None`) | Estado acumulado de la persona |
| `ChatRequest` | `model` (default `qwen2.5:3b`), `messages: list[Message]`, `datos: Datos` | Cuerpo de `POST /chat` |

#### Funciones auxiliares

| Función | Propósito |
|---------|-----------|
| `texto_limpio(valor)` | Devuelve el texto sin espacios o `None` si está vacío o no es cadena |
| `cedula_valida(valor)` | Quita espacios y guiones; devuelve la cédula solo si cumple `^[0-9]{10}$` |
| `pedir_dato(datos)` | Genera una frase natural y determinista pidiendo los campos faltantes |
| `normalizar_texto(texto)` | Pasa a minúsculas, elimina tildes, signos y espacios redundantes para comparar textos |
| `mensajes_persona_actual(messages)` | Descarta la conversación anterior al último `"Datos guardados"` |
| `es_repeticion(respuesta, messages)` | Detecta si la respuesta copia al último usuario o repite la última respuesta del asistente |
| `generar_respuesta_natural(model, messages, datos)` | Segunda llamada a Ollama sin salida estructurada; devuelve `None` si falla |
| `guardar_persona(nombre, apellido, cedula)` | `INSERT` parametrizado en la tabla heredada `personas` con commit explícito; pendiente de migrar al nuevo esquema |

#### Endpoints

| Método | Ruta | Descripción | Respuesta |
|--------|------|-------------|-----------|
| `GET` | `/` | Sirve `ganesha/index.html` | HTML |
| `GET` | `/style.css`, `/script.js` | Archivos del frontend ciudadano | CSS / JS |
| `POST` | `/chat` | Extrae, valida y guarda los datos de la persona | JSON |
| `GET` | `/docs` | Swagger UI automática de FastAPI | HTML |
| `GET` | `/redoc` | ReDoc automática de FastAPI | HTML |

> [!NOTE]
> El frontend ciudadano se sirve con `StaticFiles` desde `ganesha/`. El chat sigue esperando la tabla heredada `personas`; el panel administrativo es independiente y ya usa el esquema nuevo.

---

## 5. API `POST /chat`

### A. Cuerpo de la petición

```json
{
  "model": "qwen2.5:3b",
  "messages": [
    { "role": "assistant", "content": "Hola. Para registrarte, dime tu nombre, apellido y cédula." },
    { "role": "user", "content": "Me llamo Ana Pérez, mi cédula es 1234567890" }
  ],
  "datos": {
    "nombre": null,
    "apellido": null,
    "cedula": null
  }
}
```

| Campo | Tipo | Obligatorio | Descripción |
|-------|------|-------------|-------------|
| `model` | TEXT | No | Modelo de Ollama; por defecto `qwen2.5:3b` |
| `messages` | ARRAY | Sí | Historial completo de la conversación (`role` + `content`) |
| `datos` | OBJECT | No | Estado acumulado; por defecto los tres campos en `null` |

### B. Cuerpo de la respuesta exitosa

```json
{
  "respuesta": "Datos guardados",
  "datos": {
    "nombre": null,
    "apellido": null,
    "cedula": null
  },
  "guardado": true,
  "seconds": 4.87
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `respuesta` | TEXT | Mensaje que se muestra en la burbuja del asistente |
| `datos` | OBJECT | Estado actualizado de la persona; tras guardar vuelve a `null` |
| `guardado` | BOOLEAN | `true` solo si se insertó una fila en PostgreSQL |
| `seconds` | REAL | Tiempo total del endpoint en segundos (incluye IA y base de datos) |

### C. Errores

| Código | Condición | `detail` |
|--------|-----------|----------|
| `503` | Ollama no está corriendo (`ConnectError` / `ConnectTimeout`) | `Ollama no está corriendo` |
| `504` | Ollama supera los 120 segundos | `Ollama tardó más de 120 segundos` |
| `502` | Ollama responde con error HTTP (p. ej., modelo no descargado) | Mensaje devuelto por Ollama |
| `502` | Ollama devuelve contenido que no es un objeto JSON válido | `Ollama devolvió una respuesta inválida` |
| `503` | No se puede conectar con PostgreSQL | `No se pudo conectar con PostgreSQL` |
| `500` | Error genérico de PostgreSQL al guardar | `Error al guardar en PostgreSQL` |

> [!IMPORTANT]
> La cédula duplicada **no** es un error HTTP: se captura `psycopg.errors.UniqueViolation` y se responde `200` con `respuesta = "Esa cédula ya está registrada"` y `guardado = false`.
>
> Una cédula con formato inválido tampoco es un error HTTP: se descarta, se mantiene el estado previo y se responde `200` con `"La cédula debe tener 10 dígitos. ¿Me la escribes de nuevo?"`.

> [!WARNING]
> El flujo de guardado descrito corresponde al código previo a la actualización del esquema. La base `ganesha` ya no contiene `personas`; por tanto, `guardar_persona()` debe migrarse a las tablas de la sección 6 antes de que el chat vuelva a guardar registros.

---

## 6. Esquema de Datos

> [!WARNING]
> **Esquema vigente en PostgreSQL** (base `ganesha`). La tabla `personas` fue reemplazada por el modelo de categorías, subcategorías, ciudadanos, funcionarios, reportes e historial de estados. El backend del chat todavía referencia `personas`, así que su guardado no funcionará hasta completar la migración; el panel administrativo ya consulta este esquema.

### 6.1 Relaciones

```text
categorias (1) ──< subcategorias (N)
subcategorias (1) ──< reportes (N)
ciudadanos (1) ──< reportes (N)
funcionarios (1) ──< reportes (N)          # funcionario_id opcional
reportes (1) ──< historial_estados (N)
funcionarios (1) ──< historial_estados (N)
```

| Relación | Cardinalidad | Detalle |
|----------|--------------|---------|
| `categorias` → `subcategorias` | 1:N | `subcategorias.categoria_id` es obligatorio |
| `subcategorias` → `reportes` | 1:N | `reportes.subcategoria_id` es obligatorio |
| `ciudadanos` → `reportes` | 1:N | `reportes.ciudadano_id` es obligatorio |
| `funcionarios` → `reportes` | 1:N | `reportes.funcionario_id` puede ser `NULL` (reporte sin asignar) |
| `reportes` → `historial_estados` | 1:N | Cada cambio de estado pertenece a un reporte |
| `funcionarios` → `historial_estados` | 1:N | El funcionario que realizó el cambio es obligatorio |

### 6.2 Tablas

#### `categorias`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `nombre` | `VARCHAR(50)` | NOT NULL, UNIQUE | Nombre de la categoría |
| `descripcion` | `TEXT` | NOT NULL | Descripción de la categoría |

#### `subcategorias`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `categoria_id` | `INTEGER` | NOT NULL, FK → `categorias(id)` | Categoría a la que pertenece |
| `nombre` | `VARCHAR(60)` | NOT NULL | Nombre de la subcategoría |
| `descripcion` | `TEXT` | NOT NULL | Descripción de la subcategoría |

> La combinación `(categoria_id, nombre)` es única.

#### `ciudadanos`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `nombre` | `VARCHAR(100)` | NOT NULL | Nombre del ciudadano |
| `telefono` | `VARCHAR(20)` | NULL | Teléfono de contacto |
| `correo` | `VARCHAR(100)` | NULL | Correo electrónico |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` | Fecha de alta |

#### `funcionarios`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `nombre` | `VARCHAR(100)` | NOT NULL | Nombre del funcionario |
| `correo` | `VARCHAR(100)` | NOT NULL, UNIQUE | Correo de acceso |
| `password_hash` | `TEXT` | NOT NULL | Hash de contraseña; nunca texto plano |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` | Fecha de alta |

#### `reportes`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `ciudadano_id` | `INTEGER` | NOT NULL, FK → `ciudadanos(id)` | Ciudadano que crea el reporte |
| `funcionario_id` | `INTEGER` | NULL, FK → `funcionarios(id)` | Funcionario asignado, si existe |
| `subcategoria_id` | `INTEGER` | NOT NULL, FK → `subcategorias(id)` | Subcategoría del problema |
| `ubicacion` | `TEXT` | NOT NULL | Dirección o descripción del lugar |
| `latitud` | `DOUBLE PRECISION` | NULL | Coordenada geográfica |
| `longitud` | `DOUBLE PRECISION` | NULL | Coordenada geográfica |
| `urgencia` | `VARCHAR(10)` | NOT NULL, CHECK `baja`, `media`, `alta` | Nivel de urgencia |
| `descripcion` | `TEXT` | NOT NULL | Detalle del reporte |
| `estado` | `VARCHAR(15)` | NOT NULL, DEFAULT `'pendiente'`, CHECK `pendiente`, `en atencion`, `cerrada` | Estado actual |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` | Fecha de creación |

#### `historial_estados`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `reporte_id` | `INTEGER` | NOT NULL, FK → `reportes(id)` | Reporte afectado |
| `funcionario_id` | `INTEGER` | NOT NULL, FK → `funcionarios(id)` | Funcionario que cambió el estado |
| `estado_anterior` | `VARCHAR(15)` | NULL | Estado previo; `NULL` en el alta |
| `estado_nuevo` | `VARCHAR(15)` | NOT NULL | Estado nuevo (sin CHECK en el esquema actual) |
| `cambiado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` | Fecha del cambio |

### 6.3 DDL de referencia

```sql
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
    id             SERIAL PRIMARY KEY,
    ciudadano_id   INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id INTEGER REFERENCES funcionarios(id),
    subcategoria_id INTEGER NOT NULL REFERENCES subcategorias(id),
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

La migración aplicada carga las categorías y subcategorías de referencia (10 y 55 filas respectivamente):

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

### 6.4 Notas de integridad

- Las claves foráneas no declaran `ON DELETE`; por defecto PostgreSQL aplica `NO ACTION` y no permite borrar filas referenciadas.
- `categorias.nombre` es único; `subcategorias` tiene la restricción única `(categoria_id, nombre)`.
- `reportes.subcategoria_id` es obligatorio; la antigua columna `reportes.tipo` ya no existe.
- `funcionarios.correo` es único. `reportes.funcionario_id` es opcional; en `historial_estados` el funcionario es obligatorio.
- `reportes.urgencia` y `reportes.estado` tienen `CHECK`; `historial_estados.estado_nuevo` no lo tiene actualmente.
- `password_hash` debe almacenar un hash, nunca una contraseña en texto plano.
- Las claves foráneas no tienen índices explícitos; conviene añadirlos para consultas por ciudadano, reporte o funcionario.
- El nuevo modelo no incluye `apellido` ni `cedula`, campos que captura el chat actual, y `reportes` exige `subcategoria_id`, `ubicacion`, `urgencia` y `descripcion`. La migración del backend debe definir el mapeo funcional.
- `personas` ya no existe en la base actual; el chat no puede guardar hasta que `guardar_persona()` se migre al nuevo esquema.

---

## 7. Frontend ciudadano (`ganesha/`)

El chat actual se separó en `ganesha/index.html`, `ganesha/style.css` y `ganesha/script.js`. Se sirve en el puerto 8000 mediante `main.py`.

### A. Estado en memoria

| Variable | Tipo | Descripción |
|----------|------|-------------|
| `history` | ARRAY | Historial de mensajes enviado completo en cada petición; inicia con el saludo del asistente |
| `datos` | OBJECT | Datos acumulados de la persona en curso |
| `busy` | BOOLEAN | Bloquea envío, limpieza y cambio de modelo mientras hay una petición en vuelo |
| `avisoTimer` | TIMER | Controla la desaparición del aviso de éxito a los 3 segundos |

### B. Comportamiento

1. **Saludo inicial:** `SALUDO = "Hola. Para registrarte, dime tu nombre, apellido y cédula."` se pinta como primera burbuja y primer mensaje del historial.
2. **Envío:** al enviar, se añade el mensaje del usuario a `history`, se pinta su burbuja y aparece una burbuja temporal `"Pensando..."`.
3. **Petición:** `fetch("/chat")` envía `{ model, messages, datos }`.
4. **Éxito:** actualiza `datos` con la respuesta, reemplaza la burbuja temporal por la respuesta real y muestra debajo `modelo · N s`. Si `guardado` es `true`, aparece el aviso `✓ Datos guardados` durante 3 segundos.
5. **Error:** elimina la burbuja temporal y la del usuario, revierte `history`, devuelve el texto al input y pinta una burbuja roja con el mensaje de error. Un `TypeError` se traduce como `"No se pudo conectar con el servidor"`.
6. **Limpiar chat:** reinicia `history`, `datos`, el área de mensajes y el aviso; vuelve a pintar el saludo inicial.
7. **Panel de estado:** muestra `Nombre: — | Apellido: — | Cédula: —` con los valores acumulados en tiempo real.

### C. Detalles de interfaz

| Elemento | Comportamiento |
|----------|----------------|
| Selector de modelo | Opciones `qwen2.5:3b`, `llama3.2`, `qwen2.5:1.5b`; se deshabilita durante la petición |
| Botón `Enviar` | Se deshabilita mientras `busy` es `true` |
| Botón `Limpiar chat` | Reinicia la conversación y el estado |
| Burbujas | `textContent` en lugar de `innerHTML` para evitar inyección de HTML |
| Responsive | Ancho máximo de 860 px y adaptación a móviles por debajo de 600 px |
| Accesibilidad | `aria-live="polite"` en mensajes y avisos, `aria-label` en el selector |

> [!NOTE]
> La conversación **no se persiste** en el navegador: al recargar la página se pierde el historial y los datos en curso. La persistencia real está en PostgreSQL; con el esquema vigente (sección 6), el guardado del chat queda pendiente de migración porque `personas` ya no existe. El panel administrativo del puerto 8001 no depende de esta tabla.

---

## 8. Reglas de Negocio y Heurísticas

> [!NOTE]
> Las reglas siguientes describen el flujo actual del chat, que todavía usa la tabla heredada `personas`. El esquema vigente (sección 6) es el nuevo modelo de categorías, subcategorías, ciudadanos, funcionarios, reportes e historial; la integración del backend está pendiente.

1. **La IA extrae; el backend decide:** Ollama solo propone `nombre`, `apellido`, `cedula` y `respuesta`. Las validaciones, la combinación de estado y la inserción en PostgreSQL las realiza siempre `main.py`.
2. **Cédula de 10 dígitos:** `cedula_valida()` elimina espacios y guiones y exige exactamente 10 dígitos. Una cédula inválida nunca se guarda ni sustituye a una válida.
3. **Nunca borrar datos con `null`:** la combinación usa `valor_nuevo or valor_previo`, de modo que una extracción incompleta no elimina información ya capturada.
4. **Anti-repetición:** `es_repeticion()` compara la respuesta normalizada (sin tildes, signos ni mayúsculas) contra el último mensaje del usuario y la última respuesta del asistente. Si coincide, se considera eco.
5. **Segunda llamada conversacional:** si hubo repetición o el usuario acaba de aportar datos y aún faltan campos, se pide una respuesta natural sin JSON. Si también repite, se usa `pedir_dato()` como fallback determinista.
6. **Reinicio tras guardar:** al insertar correctamente, el backend responde `"Datos guardados"`, marca `guardado = true` y devuelve `datos` con los tres campos en `null`. El frontend refleja ese reinicio y el siguiente turno empieza una persona nueva.
7. **Aislamiento por persona:** el string exacto `"Datos guardados"` actúa como marcador de corte. `mensajes_persona_actual()` ignora todo lo anterior a ese mensaje para que la IA no mezcle personas.
8. **Determinismo:** ambas llamadas a Ollama usan `temperature: 0` para reducir variabilidad en la extracción y en las respuestas.
9. **Salida estructurada:** `FORMAT` obliga al modelo a devolver un objeto con `nombre`, `apellido`, `cedula` y `respuesta`; los tres primeros admiten `null`.
10. **Persistencia parametrizada:** `guardar_persona()` usa `%s` y `commit()` explícito; `psycopg.connect` se cierra con el context manager.

> [!WARNING]
> **Cédula duplicada persistente:** cuando PostgreSQL rechaza una cédula repetida, el estado `datos` **no se reinicia**. Si el usuario envía otro mensaje sin corregir la cédula, el backend vuelve a intentar el `INSERT` y responde de nuevo `"Esa cédula ya está registrada"`. Para registrarse, el usuario debe cambiar la cédula o usar `Limpiar chat`.

---

## 9. Instalación y Guía de Uso

### A. Requisitos previos

| Requisito | Versión / Nota |
|-----------|----------------|
| Python | 3.10 o superior (el código usa `str \| None` y `list[...]`) |
| PostgreSQL | 13 o superior, con una base de datos llamada `ganesha` |
| Ollama | 0.5 o superior, instalado y en ejecución en `http://localhost:11434` |
| Modelo | `qwen2.5:3b` descargado (**obligatorio**); los demás modelos del selector son opcionales |

### B. Preparación del entorno

```bash
# 1. Clonar el repositorio y acceder a la carpeta
git clone https://github.com/Leecsito/GANESHA.git
cd GANESHA

# 2. Crear entorno virtual (Windows)
python -m venv venv
.\venv\Scripts\activate

# 3. Instalar dependencias
pip install -r requirements.txt
```

### C. Configurar PostgreSQL

```sql
-- Desde psql o pgAdmin
CREATE DATABASE ganesha;

\c ganesha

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
    id             SERIAL PRIMARY KEY,
    ciudadano_id   INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id INTEGER REFERENCES funcionarios(id),
    subcategoria_id INTEGER NOT NULL REFERENCES subcategorias(id),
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
> La base aplicada incluye las 10 categorías y 55 subcategorías de referencia de la sección 6.3. Si se recrea la base desde cero, hay que cargar ese seed; sin subcategorías no se pueden crear reportes.

> [!TIP]
> El DDL completo está versionado en `db/schema.sql`. Para pruebas del geoportal, `db/seed_test.sql` carga 3 funcionarios, 8 ciudadanos y 15 reportes con coordenadas. Ese archivo es solo para desarrollo y asume una base recién creada.

> [!WARNING]
> Este es el esquema vigente. El backend del chat todavía ejecuta `INSERT INTO personas`; para que el chat guarde, primero hay que migrar `guardar_persona()` al nuevo modelo (ver sección 6). El panel administrativo ya consulta este esquema.

Crear el archivo `.env` en la raíz del proyecto:

```env
DB_PASSWORD=tu_contraseña_de_postgres
```

> [!IMPORTANT]
> `.env` está incluido en `.gitignore` y **nunca** debe subirse al repositorio. El código solo lee `DB_PASSWORD`; el resto de parámetros de conexión (`host`, `port`, `dbname`, `user`) está definido en `DB_CONFIG` dentro de `main.py` y `admin.py`.

### D. Preparar Ollama

**Para la IA local solo se necesita Ollama y un modelo.** No se requiere OpenAI, claves de API, PyTorch, Transformers ni ningún otro runtime de IA.

#### Modelo obligatorio

| Modelo | ¿Obligatorio? | Tamaño aprox. | Uso |
|--------|---------------|---------------|-----|
| `qwen2.5:3b` | **Sí** | ~1.9 GB | Modelo por defecto del backend y primera opción del selector |

```bash
# Verificar que Ollama está instalado
ollama --version

# Iniciar el servicio (si no corre como servicio del sistema)
ollama serve

# En otra terminal, descargar el modelo obligatorio
ollama pull qwen2.5:3b
```

> [!NOTE]
> El proyecto usa salida estructurada (`format` con JSON Schema). Se recomienda **Ollama 0.5 o superior**; las versiones actuales ya lo incluyen.

#### Modelos opcionales del selector

El frontend ofrece dos modelos adicionales. Solo hay que descargarlos si se van a elegir en el selector:

| Modelo | ¿Obligatorio? | Tamaño aprox. | Recomendación |
|--------|---------------|---------------|---------------|
| `qwen2.5:1.5b` | No | ~1.0 GB | Equipos con 4-6 GB de RAM |
| `llama3.2` | No | ~2.0 GB | Alternativa general |

```bash
ollama pull qwen2.5:1.5b   # opcional
ollama pull llama3.2        # opcional

# Verificar modelos instalados
ollama list
```

> [!IMPORTANT]
> Si se elige en el selector un modelo que no está descargado, Ollama devuelve un error de modelo no encontrado y el backend responde `502`. Para el funcionamiento mínimo basta con `qwen2.5:3b`.

#### Requisitos de hardware

| Modelo | RAM recomendada | Nota |
|--------|-----------------|------|
| `qwen2.5:3b` | 8 GB en total (el modelo ocupa ~2-3 GB) | Funciona sin GPU; con GPU es más rápido |
| `qwen2.5:1.5b` | 4-6 GB | Más rápido en equipos modestos |
| `llama3.2` | 8 GB | Rendimiento similar a `qwen2.5:3b` |

> [!NOTE]
> La primera respuesta de un modelo puede tardar más porque Ollama debe cargarlo en memoria. Las siguientes suelen ser más rápidas.

### E. Ejecutar las aplicaciones

Cada frontend tiene su propio servidor y puerto:

```bash
# Terminal 1: frontend ciudadano (ganesha)
python -m uvicorn main:app --reload --port 8000

# Terminal 2: panel administrativo (admisha)
python -m uvicorn admin:app --reload --port 8001
```

Abrir en el navegador:

```
http://127.0.0.1:8000          # chat ciudadano (ganesha)
http://127.0.0.1:8001          # login administrativo (admisha)
http://127.0.0.1:8001/geoportal/  # geoportal (requiere login)
```

Credenciales de prueba del panel administrativo:

```
Correo: maria.guaman@prueba.test
Contraseña: prueba123
```

Documentación interactiva de las APIs:

```
http://127.0.0.1:8000/docs
http://127.0.0.1:8001/docs
```

### F. Uso del chat

1. Elegir el modelo en el selector superior (debe existir en `ollama list`).
2. Escribir un mensaje con el nombre, apellido y cédula, por ejemplo: `Me llamo Ana Pérez y mi cédula es 1234567890`.
3. El panel inferior muestra los datos que se van capturando.
4. Cuando los tres datos sean válidos y el backend esté migrado al esquema vigente, aparecerá `✓ Datos guardados` y el formulario quedará listo para una nueva persona.
5. Usar `Limpiar chat` para reiniciar manualmente la conversación y el estado.

> [!NOTE]
> El guardado del chat requiere completar la migración al esquema vigente (sección 6). Mientras tanto, la conversación funciona, pero el `INSERT` fallará porque `personas` ya no existe.

### G. Prueba rápida con `curl`

```bash
curl -X POST http://127.0.0.1:8000/chat \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"qwen2.5:3b\",\"messages\":[{\"role\":\"user\",\"content\":\"Me llamo Ana Pérez, cédula 1234567890\"}],\"datos\":{}}"
```

---

## 10. Configuración y Variables

| Variable / Constante | Ubicación | Valor por defecto | Descripción |
|----------------------|-----------|-------------------|-------------|
| `DB_PASSWORD` | `.env` | — (obligatoria) | Contraseña del usuario `postgres` |
| `DB_CONFIG["host"]` | `main.py` / `admin.py` | `localhost` | Host de PostgreSQL |
| `DB_CONFIG["port"]` | `main.py` / `admin.py` | `5432` | Puerto de PostgreSQL |
| `DB_CONFIG["dbname"]` | `main.py` / `admin.py` | `ganesha` | Nombre de la base de datos |
| `DB_CONFIG["user"]` | `main.py` / `admin.py` | `postgres` | Usuario de PostgreSQL |
| `DB_CONFIG["connect_timeout"]` | `main.py` / `admin.py` | `5` s | Timeout de conexión a la base de datos |
| `OLLAMA_URL` | `main.py` | `http://localhost:11434/api/chat` | Endpoint de Ollama |
| Timeout de Ollama | `main.py` | `120` s | Timeout de `httpx.AsyncClient` en ambas llamadas |
| `temperature` | `main.py` | `0` | Determinismo de las respuestas |
| Modelo por defecto | `main.py` / frontend | `qwen2.5:3b` | Modelo usado si el cliente no envía otro |
| Modelos del selector | `ganesha/index.html` | `qwen2.5:3b`, `llama3.2`, `qwen2.5:1.5b` | Deben existir en Ollama para funcionar |
| `ADMISHA_DIR` | `admin.py` | `BASE_DIR / "admisha"` | Carpeta estática del panel |
| Intervalo WebSocket | `admin.py` | `3` s | Consulta de reportes nuevos |
| Puerto ciudadano | `uvicorn main:app` | `8000` | Chat y frontend `ganesha/` |
| Puerto administrativo | `uvicorn admin:app` | `8001` | Login y geoportal `admisha/` |

---

## 11. Deuda Técnica y Buenas Prácticas

1. **Dependencias sin versionar:** `requirements.txt` no fija versiones. Se recomienda anclar versiones (`fastapi==...`, `psycopg[binary]==...`) para reproducibilidad.
2. **Credenciales parcialmente hardcodeadas:** solo la contraseña se lee de `.env`; host, puerto, base de datos y usuario están en el código. Migrar todo a variables de entorno facilitaría despliegues.
3. **Sin autenticación ni autorización:** cualquier cliente con acceso a la URL puede enviar mensajes y registrar personas. Es aceptable para uso local, no para exposición pública.
4. **Sin CORS configurado:** el frontend se sirve desde el mismo origen que la API. Si se separa el frontend, será necesario añadir `CORSMiddleware`.
5. **Sin rate limiting:** no hay límite de peticiones; un cliente podría saturar Ollama o PostgreSQL.
6. **Sin logs ni auditoría:** no se registran peticiones ni errores. Las tablas nuevas sí tienen marcas de tiempo (`creado_en`, `cambiado_en`), pero no existe logging de aplicación ni auditoría de accesos.
7. **Sin migraciones ni ORM:** el esquema vigente (seis tablas) se creó manualmente. No existe un script de inicialización ni control de versiones del esquema; además, el backend aún apunta a la tabla eliminada `personas`.
8. **Sin tests automatizados:** las validaciones y el flujo de estados no tienen cobertura. Sería prioritario probar `cedula_valida`, la combinación de datos y los casos de error HTTP.
9. **Estado duplicado en el cliente:** `history` y `datos` viven solo en memoria; recargar la página pierde todo. Si se requiere continuidad, habría que persistir el estado o la sesión.
10. **Marcador de protocolo frágil:** el string exacto `"Datos guardados"` se usa tanto para mostrar el éxito como para cortar el contexto en `mensajes_persona_actual()`. Si se cambia el texto en `main.py`, debe cambiarse también en `ganesha/script.js`; de lo contrario se mezclarán personas.
11. **Latencia de la segunda llamada:** cuando se activa `generar_respuesta_natural()`, cada turno puede duplicar el tiempo de respuesta. Es una decisión de calidad conversacional, no un bug.
12. **Duplicado sin reinicio de estado:** ver la advertencia de la sección 8; conviene reiniciar `datos` o marcar la cédula como conflicto para evitar reintentos involuntarios.
13. **Formato de cédula rígido:** solo se aceptan 10 dígitos. Si el registro debe admitir pasaportes u otros documentos, la regla debe parametrizarse.
14. **Desalineación esquema-backend:** el chat captura `nombre`, `apellido` y `cedula`, pero el nuevo modelo no tiene `apellido` ni `cedula` en `ciudadanos` y `reportes` exige `subcategoria_id`, `ubicacion`, `urgencia` y `descripcion`. Antes de migrar hay que definir el mapeo funcional.
15. **Login demo con MD5:** el panel administrativo compara `md5(password)` y guarda la sesión en `localStorage`. Es aceptable para el prototipo, pero no para producción. Migrar a bcrypt/Argon2 y sesión HttpOnly.
16. **WebSocket por consulta periódica:** el backend del geoportal consulta la base cada 3 segundos. Es simple y detecta inserts directos, pero no escala como LISTEN/NOTIFY ni como eventos push. Es una decisión deliberada del prototipo.
17. **WebSocket sin autenticación:** `/ws/reportes` no valida sesión; cualquier cliente que conozca la URL puede escuchar los reportes. Es aceptable en local, no en exposición pública.
18. **Sin creación de reportes desde el admin:** el geoportal solo consulta y muestra. La creación/edición de reportes sigue pendiente para el flujo ciudadano.

---

## 12. Panel administrativo (`admisha`)

### A. Estructura y puertos

| Componente | Archivos | URL |
|------------|----------|-----|
| Login administrativo | `admisha/index.html`, `admisha/style.css`, `admisha/script.js` | `http://localhost:8001/` |
| Geoportal | `admisha/geoportal/index.html`, `style.css`, `script.js` | `http://localhost:8001/geoportal/` |
| Backend administrativo | `admin.py` | `http://localhost:8001` |

El frontend ciudadano (`ganesha/`) se ejecuta en el puerto 8000 con `main.py`; el panel administrativo se ejecuta en el puerto 8001 con `admin.py`.

### B. Login de demostración

- `POST /api/login` recibe `{ correo, password }`.
- Consulta `funcionarios` y compara `password_hash = md5(password)`.
- Devuelve `{ ok: true, funcionario: { id, nombre, correo } }`.
- El navegador guarda el funcionario en `localStorage` (`ganesha_admin`) y redirige a `/geoportal/`.
- La protección de `/geoportal/` es del lado del cliente. Es una autenticación de demostración; no usar MD5 ni este esquema de sesión en producción.
- Credenciales de prueba: `maria.guaman@prueba.test` / `prueba123`.

### C. WebSocket de reportes en vivo

- `WS /ws/reportes` envía un mensaje inicial con todos los reportes.
- Después consulta la tabla `reportes` cada 3 segundos y envía los que tengan un `id` mayor al último visto.
- Funciona también con inserciones directas en PostgreSQL, sin triggers ni colas.
- El cliente reconecta automáticamente si se cae la conexión.
- El mapa y el panel derecho se actualizan sin recargar la página.
- No hay autenticación en el WebSocket; es un prototipo local.

### D. Geoportal

- Mapa Leaflet/OpenStreetMap por CDN, centrado en Riobamba.
- Marcadores coloreados por urgencia: alta (rojo), media (ámbar) y baja (verde).
- Filtros por categoría, subcategoría, urgencia, estado y rango de fechas.
- Panel “Reportes en vivo” con ciudadano, categoría/subcategoría, urgencia, estado y fecha.
- Contadores de reportes visibles y nuevos en la sesión.
- Acceso directo a `/geoportal/` redirige al login si no hay sesión en `localStorage`.
- Layout de tres columnas: filtros, mapa y reportes; tema claro.
- El mapa y los tiles requieren conexión a Internet para Leaflet/OpenStreetMap.

### E. Endpoints del admin

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/login` | Valida funcionario y devuelve sus datos |
| WebSocket | `/ws/reportes` | Datos iniciales y reportes nuevos |
| GET | `/` y `/geoportal/` | Archivos estáticos de `admisha/` |

El backend administrativo usa `reportes`, `ciudadanos`, `subcategorias`, `categorias` y `funcionarios`, y comparte la misma base `ganesha` del frontend ciudadano.

---

## ⚠️ DIRECTIVA OBLIGATORIA DE MANTENIMIENTO DE DOCUMENTACIÓN

> [!IMPORTANT]
> **REGLA PERMANENTE DEL PROYECTO:**
>
> **Actualización obligatoria por cambios:** Cada vez que se realice cualquier modificación, refactorización o ampliación en el proyecto (por ejemplo: cambios en los prompts, validaciones, endpoints, modelos de Ollama, esquema de PostgreSQL, estructura del frontend o nuevos archivos), es **estrictamente obligatorio actualizar o incrementar este archivo `DOCUMENTACION.md`**. Ningún cambio de código o arquitectura se considerará finalizado sin haber reflejado sus nuevos conceptos, funciones, esquemas o parámetros dentro de esta documentación.
>
> **Corrección oportunista de inconsistencias:** Si durante la implementación de un cambio te encuentras con explicaciones confusas, desactualizadas o incorrectas en la documentación directamente relacionada con lo que estás tocando, corrígelas en ese mismo momento. No realices revisiones ni auditorías completas de todo el archivo para evitar consumo innecesario de tokens; únicamente subsana los errores puntuales que encuentres al paso.
>
> *"Con la idea de que la IA no tenga que revisar todo el proyecto, sino solo la documentación."*
