# GANESHA — Documentación Técnica

**Tipo:** Aplicación web con frontend ciudadano, panel administrativo con geoportal en tiempo real, cálculo de urgencia por subcategoría y selección de ubicación exacta en mapa/GPS, sobre PostgreSQL para categorías, subcategorías, ciudadanos, funcionarios, reportes e historial de estados  
**Backend:** FastAPI (Python)  
**Frontend:** HTML, CSS y JavaScript estático organizado por componentes (sin frameworks; Leaflet para el mapa)  
**Motor de IA:** Ollama con modelos locales y salida estructurada JSON  
**Base de datos:** PostgreSQL (`ganesha`): `categorias`, `subcategorias`, `ciudadanos`, `funcionarios`, `reportes` e `historial_estados`  
**Entorno de ejecución:** Python 3.10+ (Windows / Linux)  
**Control de versiones:** Git / GitHub (`Leecsito/GANESHA`)

> [!IMPORTANT]
> **Estado del esquema:** la base `ganesha` está en el esquema nuevo (6 tablas) y el backend del chat ya fue migrado: `main.py` crea ciudadanos y reportes, clasifica el problema con el catálogo y exige que el usuario marque el punto exacto en el mapa o use GPS. La tabla `personas` ya no existe. Las secciones 3-5 describen el flujo actual; la sección 6 documenta el esquema vigente y la sección 12 el panel administrativo (`admisha`) con su geoportal en vivo. El historial y los riesgos de la migración están en [AUDITORIA.md](AUDITORIA.md).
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
│                      Navegador (ganesha/)                          │
│  - Historial de conversación en memoria (`history`)                │
│  - Datos acumulados del reporte (`datos`)                          │
│  - Selector de modelo / Limpiar chat                               │
└───────────────────────────────┬────────────────────────────────────┘
                                │ POST /chat
                                │ { model, messages, datos }
                                ▼
┌────────────────────────────────────────────────────────────────────┐
│                         FastAPI (main.py)                          │
│                                                                    │
│  1. Carga el catálogo de categorías/subcategorías desde PostgreSQL │
│  2. Recorta la conversación al reporte actual                      │
│  3. Normaliza y valida el estado recibido                          │
│  4. Construye el prompt con el catálogo y los datos ya recogidos   │
│  5. Llama a Ollama con salida estructurada (`format`)              │
│  6. Valida el punto del mapa, categoría, riesgo y urgencia          │
│  7. Detecta repeticiones y pide una segunda respuesta si aplica    │
│  8. Si los datos obligatorios están completos → INSERT             │
│     ciudadano + reporte en una transacción                         │
└───────────────┬────────────────────────────────┬───────────────────┘
                │ POST /api/chat                 │ INSERT INTO ciudadanos
                ▼                                │ INSERT INTO reportes
┌──────────────────────────────┐     ┌──────────────────────────────┐
│      Ollama (local)          │     │        PostgreSQL            │
│  http://127.0.0.1:11434      │     │  DB: ganesha                 │
│  Modelo: qwen2.5:3b (def.)   │     │  6 tablas del esquema        │
└──────────────────────────────┘     └──────────────────────────────┘
```

> [!NOTE]
> El backend ya está migrado al esquema vigente: no existe ninguna referencia a la tabla `personas`. El reporte se guarda en `reportes` y el ciudadano en `ciudadanos`; `funcionario_id` queda en `NULL` hasta que un funcionario lo atienda.

### B. Flujo de una Petición (`POST /chat`)

1. **Entrada:** el frontend envía el historial completo de mensajes y el estado acumulado `datos` (`nombre`, `telefono`, `correo`, `categoria`, `subcategoria`, `ubicacion`, `riesgo`, `urgencia`, `descripcion`, `latitud`, `longitud`).
2. **Catálogo:** `cargar_catalogo()` consulta `categorias` y `subcategorias` con sus descripciones y construye el texto que se inyecta en el prompt. Si PostgreSQL no responde, se devuelve `503`.
3. **Aislamiento del reporte:** `mensajes_persona_actual()` busca el último mensaje del asistente cuyo contenido sea exactamente `"Reporte registrado"` y descarta todo lo anterior. Así, tras un registro, el nuevo reporte empieza con el contexto limpio aunque el chat visible conserve el historial.
4. **Normalización del estado previo:** `texto_limitado()`, `telefono_valido()`, `correo_valido()`, `riesgo_valido()` y `coordenada()` validan y normalizan los campos; `en_riobamba()` comprueba que el punto elegido esté dentro de Riobamba; `normalizar_previos()` resuelve categoría/subcategoría contra el catálogo y calcula la urgencia.
5. **Primera llamada a Ollama:** se envía el `SYSTEM_PROMPT` junto con el catálogo, el JSON de datos ya recogidos, `format=FORMAT`, `stream=false` y `temperature=0`.
6. **Validación de la extracción:** si Ollama devuelve un JSON inválido o no es un objeto, se responde `502`. Los valores inválidos (riesgo, correo, teléfono, coordenadas, categoría/subcategoría) se descartan y se piden de nuevo.
7. **Combinación de datos:** los valores nuevos solo sustituyen a los previos si son válidos; un `null` del modelo nunca borra un dato ya recogido.
8. **Respuesta conversacional opcional:** si el modelo repite el mensaje del usuario o su propia respuesta anterior, o si el usuario acaba de aportar datos y aún faltan campos, se realiza una segunda llamada a Ollama con `NATURAL_PROMPT` (sin `format`). Si esa respuesta también es repetitiva, se usa la frase determinista de `pedir_dato()`.
9. **Ubicación y guardado:** el usuario marca el punto exacto en el mapa del chat o usa el botón de GPS. `en_riobamba()` valida que esté dentro de Riobamba; si faltan coordenadas, no se guarda y se pide marcarlas. Si están, `guardar_reporte()` busca o crea el ciudadano por correo/teléfono y crea el reporte en una sola transacción. El reporte nace con `estado = 'pendiente'` y `funcionario_id = NULL`.
10. **Respuesta:** se devuelve `respuesta`, el estado actualizado `datos`, la bandera `guardado`, el `reporte_id`, la bandera `requiere_ubicacion` y el tiempo total `seconds`.

### C. Máquina de Estados Lógica

```
                    ┌──────────────────────────────┐
                    │ Faltan datos obligatorios    │
                    │ (nombre, subcategoría,       │
                    │ ubicación, punto en el mapa, │
                    │ riesgo, descripción)         │
                    └──────────────┬───────────────┘
                                   │ usuario aporta datos
                                   ▼
                    ┌──────────────────────────────┐
                    │ Datos incompletos            │
                    │ → se piden los faltantes     │
                    └──────────────┬───────────────┘
                                   │ datos + punto en Riobamba +
                                   │ subcategoría del catálogo
                                   ▼
                    ┌──────────────────────────────┐
                    │ INSERT ciudadanos (si falta) │
                    │ INSERT reportes              │
                    └──────────────┬───────────────┘
                          ┌────────┴────────┐
                          │                 │
                    éxito │                 │ error DB
                          ▼                 ▼
              ┌────────────────────┐  ┌──────────────────────────┐
              │ "Reporte registrado"│  │ 500 / 503 con detalle   │
              │ guardado = true    │  │ guardado = false        │
              │ datos → null       │  │ datos se conservan      │
              └────────────────────┘  └──────────────────────────┘
```

> [!NOTE]
> El chat no escribe en `historial_estados`: esa tabla exige `funcionario_id NOT NULL` y registra cambios de estado realizados por funcionarios. El alta del reporte queda implícita en `reportes.creado_en`.

---

## 4. Módulos y Componentes en Detalle

### [Backend] `main.py`

#### Configuración y constantes

| Constante | Valor | Descripción |
|-----------|-------|-------------|
| `BASE_DIR` | Directorio de `main.py` | Base para resolver `.env` y `ganesha/` |
| `OLLAMA_URL` | `http://127.0.0.1:11434/api/chat` | Endpoint de chat de Ollama (IPv4 para evitar problemas con `::1`) |
| `GANESHA_DIR` | `BASE_DIR / "ganesha"` | Carpeta del frontend ciudadano |
| `DB_CONFIG` | host `localhost`, puerto `5432`, db `ganesha`, user `postgres`, password desde `.env`, `connect_timeout` 5 s | Configuración de PostgreSQL |
| `SYSTEM_PROMPT` | Prompt de extracción | Instruye a clasificar el problema con el catálogo, no inventar datos, pedir los faltantes y responder en español |
| `NATURAL_PROMPT` | Prompt conversacional | Instruye una respuesta natural, breve y amable para la segunda llamada |
| `FORMAT` | JSON Schema | Contrato de salida estructurada de Ollama con 11 campos |
| `CAMPOS` | Tupla | Nombres de los campos del reporte que se acumulan en el estado |

#### Modelos Pydantic

| Modelo | Campos | Uso |
|--------|--------|-----|
| `Message` | `role: str`, `content: str` | Mensajes del historial enviados por el frontend |
| `Datos` | `nombre`, `telefono`, `correo`, `categoria`, `subcategoria`, `ubicacion`, `riesgo`, `urgencia`, `descripcion` (`str \| None`), `latitud`, `longitud` (`float \| None`) | Estado acumulado del reporte; `riesgo` lo extrae la IA y `urgencia` la calcula el backend |
| `ChatRequest` | `model` (default `qwen2.5:3b`), `messages: list[Message]`, `datos: Datos` | Cuerpo de `POST /chat` |

#### Funciones auxiliares

| Función | Propósito |
|---------|-----------|
| `texto_limpio(valor)` | Devuelve el texto sin espacios o `None` si está vacío |
| `texto_limitado(valor, maximo)` | Limpia y recorta un texto al máximo de su columna |
| `telefono_valido(valor)` | Exige entre 7 y 15 dígitos y limita el texto a 20 caracteres |
| `correo_valido(valor)` | Valida un correo con una expresión regular básica y lo pasa a minúsculas |
| `normalizar_texto(texto)` | Pasa a minúsculas, elimina tildes, signos y espacios redundantes |
| `riesgo_valido(valor)` | Normaliza la respuesta de riesgo inmediato a `si` o `no` |
| `calcular_urgencia(base, riesgo)` | Devuelve `alta` si hay riesgo; si no, la urgencia base de la subcategoría |
| `base_urgencia(catalogo, categoria, subcategoria)` | Lee `urgencia_base` de la subcategoría |
| `en_riobamba(lat, lon)` | Comprueba que una coordenada esté dentro del área de Riobamba |
| `reverse_geocodificar(lat, lon)` | Obtiene una referencia textual desde el punto GPS elegido por el usuario (opcional) |
| `coordenada(valor, limite)` | Convierte latitud/longitud a número y valida su rango |
| `datos_vacios()` | Devuelve el estado inicial con todos los campos en `None` |
| `cargar_catalogo()` | Consulta categorías y subcategorías con sus descripciones y genera el texto para el prompt |
| `resolver_subcategoria(catalogo, categoria, subcategoria)` | Devuelve la categoría, el nombre canónico y el `id` de la subcategoría |
| `resolver_categoria(catalogo, categoria)` | Devuelve el nombre canónico de una categoría |
| `combinar_categoria(catalogo, previos, extraido)` | Combina la categoría/subcategoría nueva con la previa sin perder datos válidos |
| `normalizar_previos(datos, catalogo)` | Valida y resuelve el estado que envía el frontend |
| `campos_faltantes(datos)` | Lista las etiquetas de los datos obligatorios que faltan |
| `pedir_dato(datos)` | Genera una frase natural y determinista pidiendo los faltantes |
| `mensajes_persona_actual(messages)` | Descarta la conversación anterior al último `"Reporte registrado"` |
| `es_repeticion(respuesta, messages)` | Detecta si la respuesta copia al último usuario o repite la última respuesta del asistente |
| `generar_respuesta_natural(model, messages, datos)` | Segunda llamada a Ollama sin salida estructurada; devuelve `None` si falla |
| `guardar_reporte(datos, subcategoria_id)` | Busca o crea el ciudadano y crea el reporte en una transacción; devuelve el `reporte_id` |

#### Endpoints

| Método | Ruta | Descripción | Respuesta |
|--------|------|-------------|-----------|
| `GET` | `/` | Sirve `ganesha/index.html` | HTML |
| `GET` | `/style.css`, `/script.js` | Archivos del frontend ciudadano | CSS / JS |
| `POST` | `/chat` | Carga el catálogo, extrae los datos, los valida y crea el reporte | JSON |
| `GET` | `/docs` | Swagger UI automática de FastAPI | HTML |
| `GET` | `/redoc` | ReDoc automática de FastAPI | HTML |

> [!NOTE]
> El frontend ciudadano se sirve con `StaticFiles` desde `ganesha/`. El chat ya usa el esquema vigente: `ciudadanos` y `reportes`. El panel administrativo (`admin.py`, puerto 8001) es independiente y consulta las mismas tablas.

---

## 5. API `POST /chat`

### A. Cuerpo de la petición

```json
{
  "model": "qwen2.5:3b",
  "messages": [
    { "role": "assistant", "content": "Hola. Soy GANESHA. Cuéntame qué problema quieres reportar." },
    { "role": "user", "content": "Hay un bache en la Av. Daniel León Borja. Me llamo Ana Pérez y mi teléfono es 0991234567." }
  ],
  "datos": {
    "nombre": null,
    "telefono": null,
    "correo": null,
    "categoria": null,
    "subcategoria": null,
    "ubicacion": null,
    "riesgo": null,
    "urgencia": null,
    "descripcion": null,
    "latitud": null,
    "longitud": null
  }
}
```

| Campo | Tipo | Obligatorio | Descripción |
|-------|------|-------------|-------------|
| `model` | TEXT | No | Modelo de Ollama; por defecto `qwen2.5:3b` |
| `messages` | ARRAY | Sí | Historial completo de la conversación (`role` + `content`) |
| `datos` | OBJECT | No | Estado acumulado del reporte; por defecto todos los campos en `null` |

Los campos de `datos` son:

| Campo | Tipo | Obligatorio para guardar | Descripción |
|-------|------|--------------------------|-------------|
| `nombre` | TEXT | Sí | Nombre del ciudadano |
| `telefono` | TEXT | No | Teléfono de contacto |
| `correo` | TEXT | No | Correo de contacto |
| `categoria` | TEXT | Derivada | Categoría canónica resuelta desde el catálogo |
| `subcategoria` | TEXT | Sí | Subcategoría canónica del catálogo |
| `ubicacion` | TEXT | Sí | Dirección o referencia del lugar |
| `riesgo` | TEXT | Sí | `si` o `no`; lo extrae la IA de una pregunta concreta |
| `urgencia` | TEXT | Calculada | `baja`, `media` o `alta`; la calcula el backend con `urgencia_base` + `riesgo` |
| `descripcion` | TEXT | Sí | Detalle del problema |
| `latitud` | REAL | Sí | Punto elegido por el usuario en el mapa o GPS; dentro de Riobamba |
| `longitud` | REAL | Sí | Punto elegido por el usuario en el mapa o GPS; dentro de Riobamba |

### B. Cuerpo de la respuesta exitosa

```json
{
  "respuesta": "Reporte registrado con el número #19. El equipo municipal lo revisará y se comunicará contigo por teléfono o correo si necesita más información. Te avisaremos cuando cambie el estado. ¡Gracias por tu reporte!",
  "datos": {
    "nombre": null,
    "telefono": null,
    "correo": null,
    "categoria": null,
    "subcategoria": null,
    "ubicacion": null,
    "riesgo": null,
    "urgencia": null,
    "descripcion": null,
    "latitud": null,
    "longitud": null
  },
  "guardado": true,
  "reporte_id": 19,
  "requiere_ubicacion": false,
  "seconds": 18.01
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `respuesta` | TEXT | Mensaje que se muestra en la burbuja del asistente |
| `datos` | OBJECT | Estado actualizado del reporte; tras guardar vuelve a `null` |
| `guardado` | BOOLEAN | `true` solo si se insertó una fila en `reportes` |
| `reporte_id` | INTEGER \| NULL | `id` del reporte creado; `null` si aún no se guardó |
| `requiere_ubicacion` | BOOLEAN | `true` si falta el punto y la respuesta pide dirección/mapa/GPS o ya hay una dirección textual; el frontend muestra la tarjeta debajo del mensaje |
| `seconds` | REAL | Tiempo total del endpoint en segundos (incluye IA y base de datos) |

### C. Errores

| Código | Condición | `detail` |
|--------|-----------|----------|
| `503` | Ollama no está corriendo (`ConnectError` / `ConnectTimeout`) | `Ollama no está corriendo` |
| `504` | Ollama supera los 120 segundos | `Ollama tardó más de 120 segundos` |
| `502` | Ollama responde con error HTTP (p. ej., modelo no descargado) | Mensaje devuelto por Ollama |
| `502` | Ollama devuelve contenido que no es un objeto JSON válido | `Ollama devolvió una respuesta inválida` |
| `503` | No se puede conectar con PostgreSQL al leer el catálogo o guardar | `No se pudo conectar con PostgreSQL` |
| `500` | Error al leer el catálogo de categorías | `Error al leer el catálogo de reportes` |
| `500` | Error al insertar el ciudadano o el reporte | `Error al guardar el reporte en PostgreSQL` |
| `503` | La tabla `categorias` está vacía | `El catálogo de categorías está vacío` |

> [!IMPORTANT]
> Los datos inválidos **no** generan un error HTTP. Si el riesgo, el correo, el teléfono, las coordenadas o la subcategoría no son válidos, se descartan, se conserva el estado previo y el backend responde `200` con una pregunta para completar el reporte (`guardado = false`, `reporte_id = null`).
>
> Una subcategoría que no pertenece al catálogo nunca se guarda: `resolver_subcategoria()` la rechaza y el chat vuelve a pedir una clasificación válida.
>
> Si el usuario no marcó un punto en el mapa ni usó el GPS, el backend **no guarda** el reporte y responde `200` pidiendo que marque la ubicación exacta. Esto evita reportes sin marcador o con una ubicación determinada por el programa.

---

## 6. Esquema de Datos

> [!WARNING]
> **Esquema vigente en PostgreSQL** (base `ganesha`). La tabla `personas` fue reemplazada por el modelo de categorías, subcategorías, ciudadanos, funcionarios, reportes e historial de estados. El backend del chat ya inserta en `ciudadanos` y `reportes`; el panel administrativo consulta este mismo esquema.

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
| `urgencia_base` | `VARCHAR(10)` | NOT NULL, DEFAULT `'media'`, CHECK `baja`, `media`, `alta` | Urgencia de partida de la subcategoría |

> La combinación `(categoria_id, nombre)` es única.
>
> `urgencia_base` se combina con la respuesta de riesgo inmediato del ciudadano: si hay riesgo, la urgencia final es `alta`; si no, se conserva la base. El chat nunca le pide al ciudadano elegir un nivel de urgencia.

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
    id            SERIAL PRIMARY KEY,
    categoria_id  INTEGER NOT NULL REFERENCES categorias(id),
    nombre        VARCHAR(60) NOT NULL,
    descripcion   TEXT NOT NULL,
    urgencia_base VARCHAR(10) NOT NULL DEFAULT 'media'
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

La distribución de `urgencia_base` quedó en **15 altas, 24 medias y 16 bajas**. La migración que agrega la columna y carga esos valores está en `db/migracion_urgencia.sql`.

### 6.4 Notas de integridad

- Las claves foráneas no declaran `ON DELETE`; por defecto PostgreSQL aplica `NO ACTION` y no permite borrar filas referenciadas.
- `categorias.nombre` es único; `subcategorias` tiene la restricción única `(categoria_id, nombre)`.
- `reportes.subcategoria_id` es obligatorio; la antigua columna `reportes.tipo` ya no existe.
- `funcionarios.correo` es único. `reportes.funcionario_id` es opcional; en `historial_estados` el funcionario es obligatorio.
- `reportes.urgencia` y `reportes.estado` tienen `CHECK`; `historial_estados.estado_nuevo` no lo tiene actualmente.
- `password_hash` debe almacenar un hash, nunca una contraseña en texto plano.
- Las claves foráneas no tienen índices explícitos; conviene añadirlos para consultas por ciudadano, reporte o funcionario.
- El chat captura `nombre`, `telefono`/`correo`, `subcategoria`, `ubicacion`, `riesgo` y `descripcion`; no usa `apellido` ni `cedula`. La `urgencia` final la calcula el backend con `urgencia_base` y `riesgo`.
- `personas` ya no existe. El backend del chat ya inserta en `ciudadanos` y `reportes`; `funcionario_id` queda en `NULL` hasta que un funcionario atienda el reporte.

---

## 7. Frontend ciudadano (`ganesha/`)

El chat se separó en `ganesha/index.html`, `ganesha/style.css` y `ganesha/script.js`. Se sirve en el puerto 8000 mediante `main.py`.

### A. Estado en memoria

| Variable | Tipo | Descripción |
|----------|------|-------------|
| `history` | ARRAY | Historial de mensajes enviado completo en cada petición; inicia con el saludo del asistente |
| `datos` | OBJECT | Datos acumulados del reporte en curso (11 campos) |
| `busy` | BOOLEAN | Bloquea envío, limpieza y cambio de modelo mientras hay una petición en vuelo |
| `avisoTimer` | TIMER | Controla la desaparición del aviso de éxito a los 3 segundos |
| `mapaCard` | ELEMENT \| NULL | Tarjeta de ubicación creada dinámicamente cuando `requiere_ubicacion = true` |
| `mapa` | OBJECT \| NULL | Instancia de Leaflet de la tarjeta de ubicación |
| `marcador` | OBJECT \| NULL | Marcador del punto elegido por el usuario |

`datosVacios()` devuelve el estado inicial:

```js
{
  nombre: null, telefono: null, correo: null,
  categoria: null, subcategoria: null, ubicacion: null,
  riesgo: null, urgencia: null, descripcion: null,
  latitud: null, longitud: null
}
```

### B. Comportamiento

1. **Saludo inicial:** `SALUDO = "Hola. Soy GANESHA. Cuéntame qué problema quieres reportar..."` se pinta como primera burbuja y primer mensaje del historial.
2. **Envío:** al enviar, se añade el mensaje del usuario a `history`, se pinta su burbuja y aparece una burbuja temporal `"Pensando..."`.
3. **Petición:** `fetch("/chat")` envía `{ model, messages, datos }`.
4. **Éxito:** actualiza `datos` con la respuesta, reemplaza la burbuja temporal por la respuesta real y muestra debajo `modelo · N s`. Si `requiere_ubicacion` es `true`, inserta la tarjeta de ubicación debajo del mensaje. Si `guardado` es `true`, aparece el aviso `✓ Reporte #N registrado` durante 3 segundos y se retira la tarjeta.
5. **Error:** elimina la burbuja temporal y la del usuario, revierte `history`, devuelve el texto al input y pinta una burbuja roja con el mensaje de error. Un `TypeError` se traduce como `"No se pudo conectar con el servidor"`.
6. **Limpiar chat:** reinicia `history`, `datos`, el área de mensajes y el aviso; vuelve a pintar el saludo inicial.
7. **Panel de estado:** muestra nombre y contacto, categoría/subcategoría, urgencia/ubicación y descripción con los valores acumulados en tiempo real. Si hay coordenadas GPS, añade una línea con latitud/longitud.
8. **Tarjeta de ubicación dinámica:** si la respuesta trae `requiere_ubicacion = true`, se inserta una tarjeta debajo del mensaje del asistente, no al final fijo del chat. La tarjeta contiene buscador, mapa, GPS y el botón de confirmación.
9. **Buscador:** consulta Nominatim con `q=<texto>, Riobamba, Ecuador`, `viewbox` de Riobamba y hasta 5 resultados. Al elegir uno, se coloca el marcador y el mapa se centra en ese punto.
10. **Mapa:** el usuario también puede tocar cualquier punto para colocar el marcador; `datos.latitud` y `datos.longitud` se actualizan.
11. **Botón 📍:** usa `navigator.geolocation` para colocar el marcador en la ubicación actual. Si el usuario no escribió una dirección, el backend puede obtener una etiqueta textual con geocodificación inversa.
12. **Confirmar ubicación:** envía el mensaje `"Ubicación confirmada en el mapa."`; el backend valida el punto y guarda el reporte si el resto de datos está completo. La tarjeta permanece disponible hasta que el reporte se guarda o se limpia el chat.

### C. Detalles de interfaz

| Elemento | Comportamiento |
|----------|----------------|
| Selector de modelo | Opciones `qwen2.5:3b`, `llama3.2`, `qwen2.5:1.5b`; se deshabilita durante la petición |
| Botón `Enviar` | Se deshabilita mientras `busy` es `true` |
| Buscador de direcciones | Consulta Nominatim limitado a Riobamba y muestra hasta 5 resultados |
| Resultados de búsqueda | Al hacer clic en uno, coloca el marcador y centra el mapa en ese punto |
| Mapa Leaflet | El usuario toca el punto exacto del problema; se coloca un marcador azul |
| Botón 📍 | Solicita la ubicación GPS del navegador y coloca el marcador |
| Botón `✓ Confirmar ubicación` | Envía el punto seleccionado al chat para completar el reporte |
| Botón `Limpiar chat` | Reinicia la conversación, el estado y el mapa |
| Panel de datos | Usa `white-space: pre-line` para mostrar varias líneas |
| Burbujas | `textContent` en lugar de `innerHTML` para evitar inyección de HTML |
| Responsive | Ancho máximo de 860 px y adaptación a móviles por debajo de 600 px |
| Accesibilidad | `aria-live="polite"` en mensajes y avisos, `aria-label` en el selector |

> [!NOTE]
> La conversación **no se persiste** en el navegador: al recargar la página se pierde el historial y los datos en curso. La persistencia real está en PostgreSQL: `ciudadanos` y `reportes`. El panel administrativo del puerto 8001 consulta las mismas tablas.

---

## 8. Reglas de Negocio y Heurísticas

1. **La IA extrae; el backend decide:** Ollama propone `nombre`, `telefono`, `correo`, `categoria`, `subcategoria`, `ubicacion`, `riesgo`, `descripcion`, `latitud`, `longitud` y `respuesta`. Las validaciones, la resolución contra el catálogo, el cálculo de urgencia y la inserción en PostgreSQL las realiza siempre `main.py`.
2. **Catálogo obligatorio:** la subcategoría debe existir en `subcategorias` y pertenecer a su categoría. `resolver_subcategoria()` normaliza tildes y mayúsculas, y rechaza cualquier valor que no esté en el catálogo. Sin subcategoría válida no se guarda el reporte.
3. **Datos obligatorios:** `nombre`, `subcategoria`, `ubicacion`, `riesgo` y `descripcion`. El teléfono y el correo son opcionales; el chat puede pedirlos, pero no bloquean el registro.
4. **Urgencia determinada por el sistema:** el chat **no** pregunta al usuario si el reporte es de urgencia baja, media o alta. La IA hace una pregunta concreta sobre peligro inmediato y devuelve `riesgo = si/no`. `calcular_urgencia()` aplica: `riesgo = si` → `alta`; `riesgo = no` → `urgencia_base` de la subcategoría. La base se guarda en `subcategorias.urgencia_base`.
5. **Coordenadas:** `coordenada()` valida latitud entre -90 y 90 y longitud entre -180 y 180; `en_riobamba()` exige que el punto caiga dentro del área de Riobamba. Si el usuario comparte su ubicación con el botón 📍 o marca el mapa, se usan esas coordenadas; si están fuera de Riobamba, se descartan y se pide marcar el punto de nuevo.
6. **Ubicación elegida por el usuario:** el chat muestra un mapa Leaflet; el usuario toca el punto exacto o usa el botón de GPS. El backend **no** geocodifica la dirección para decidir el punto. `en_riobamba()` valida que el punto esté dentro del área de Riobamba; si falta, no se guarda. `reverse_geocodificar()` solo se usa para obtener una etiqueta textual cuando el usuario usa GPS y no escribió una dirección.
7. **Nunca borrar datos con `null`:** la combinación usa `valor_nuevo or valor_previo`, de modo que una extracción incompleta no elimina información ya capturada.
8. **Anti-repetición:** `es_repeticion()` compara la respuesta normalizada (sin tildes, signos ni mayúsculas) contra el último mensaje del usuario y la última respuesta del asistente. Si coincide, se considera eco.
9. **Insistencia en datos faltantes:** `faltantes_sin_mencionar()` evita repetir campos que la IA ya preguntó; si falta alguno, `pedir_dato()` añade una solicitud determinista. Así el chat no concluye hasta tener nombre, dirección, riesgo y descripción.
10. **Segunda llamada conversacional:** si hubo repetición o el usuario acaba de aportar datos y aún faltan campos, se pide una respuesta natural sin JSON. Si también repite, se usa `pedir_dato()` como fallback determinista.
11. **Cierre amable:** al guardar, el backend responde con el número de reporte, explica que el equipo municipal lo revisará, que se contactará por teléfono/correo si necesita más información y que se avisará cuando cambie el estado.
12. **Reinicio tras guardar:** marca `guardado = true`, devuelve `reporte_id` y reinicia `datos` a `null`. El frontend refleja ese reinicio y el siguiente turno empieza un reporte nuevo.
13. **Aislamiento por reporte:** `mensajes_persona_actual()` descarta la conversación anterior al último mensaje del asistente que empieza con `"Reporte registrado"`.
14. **Determinismo:** ambas llamadas a Ollama usan `temperature: 0` para reducir variabilidad en la extracción y en las respuestas.
15. **Salida estructurada:** `FORMAT` obliga al modelo a devolver 10 campos de datos (incluido `riesgo`) y `respuesta`; los campos de datos admiten `null`.
16. **Persistencia transaccional:** `guardar_reporte()` busca un ciudadano por correo o teléfono; si no existe, lo crea; luego inserta el reporte. Todo ocurre dentro de `conn.transaction()` y con parámetros `%s`.
17. **Sin historial en el alta:** el chat no escribe en `historial_estados` porque `funcionario_id` es `NOT NULL`. El reporte nace con `estado = 'pendiente'`, `funcionario_id = NULL` y `creado_en = NOW()`.
18. **Reutilización de ciudadanos:** si ya existe un ciudadano con el mismo correo (sin distinguir mayúsculas) o el mismo teléfono, se reutiliza su `id` en lugar de crear un duplicado.

---

## 9. Instalación y Guía de Uso

### A. Requisitos previos

| Requisito | Versión / Nota |
|-----------|----------------|
| Python | 3.10 o superior (el código usa `str \| None` y `list[...]`) |
| PostgreSQL | 13 o superior, con una base de datos llamada `ganesha` |
| Ollama | 0.5 o superior, instalado y en ejecución en `http://127.0.0.1:11434` |
| Modelo | `qwen2.5:3b` descargado (**obligatorio**); los demás modelos del selector son opcionales |
| Internet | Necesario para cargar el mapa Leaflet/OpenStreetMap del chat y del geoportal; la geocodificación inversa es opcional |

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
    id            SERIAL PRIMARY KEY,
    categoria_id  INTEGER NOT NULL REFERENCES categorias(id),
    nombre        VARCHAR(60) NOT NULL,
    descripcion   TEXT NOT NULL,
    urgencia_base VARCHAR(10) NOT NULL DEFAULT 'media'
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
> El DDL completo está versionado en `db/schema.sql`. Para bases existentes, `db/migracion_urgencia.sql` agrega `subcategorias.urgencia_base` y carga los valores. Para pruebas del geoportal, `db/seed_test.sql` carga 3 funcionarios, 8 ciudadanos y 15 reportes con coordenadas. Ese archivo es solo para desarrollo y asume una base recién creada.

> [!IMPORTANT]
> Este es el esquema vigente. El backend del chat ya fue migrado: `guardar_reporte()` inserta en `ciudadanos` y `reportes`. El panel administrativo consulta las mismas tablas.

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
2. Describir el problema: qué pasa, dónde ocurre y el nombre de contacto. El chat preguntará si hay riesgo inmediato para personas, vehículos o viviendas; **no** te pedirá elegir un nivel de urgencia. Ejemplo: `Hay un bache grande en la Av. Daniel León Borja frente al Terminal. Es peligroso para los carros. Me llamo Ana Pérez y mi teléfono es 0991234567.`
3. El panel inferior muestra los datos que se van capturando: nombre/contacto, categoría/subcategoría, urgencia calculada/ubicación, descripción y, si se usó, la ubicación GPS.
4. Cuando el chat pida la ubicación, aparecerá una tarjeta debajo del mensaje. Busca la dirección en el buscador, toca el mapa en el lugar del problema o pulsa **📍 Usar mi ubicación** si estás en el sitio. Luego pulsa **✓ Confirmar ubicación**.
5. Cuando los datos obligatorios estén completos y el punto esté marcado dentro de Riobamba, el backend crea el ciudadano (si hace falta) y el reporte. Aparecerá `✓ Reporte #N registrado` y el formulario quedará listo para un nuevo reporte. Si falta el punto, el chat pedirá que lo marques y no guardará todavía.
6. Usar `Limpiar chat` para reiniciar manualmente la conversación, el estado y el mapa.

> [!NOTE]
> El modelo puede pedir aclaraciones si no alcanza a clasificar el problema. Si Ollama no está corriendo, el backend responde `503`; si PostgreSQL no está disponible, también. La creación del reporte no depende de que el usuario dé teléfono o correo. El mapa Leaflet necesita conexión a internet para los tiles de OpenStreetMap; la geocodificación inversa es opcional.

### G. Prueba rápida con `curl`

```bash
curl -X POST http://127.0.0.1:8000/chat \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"qwen2.5:3b\",\"messages\":[{\"role\":\"user\",\"content\":\"Hay un bache grande en la Av. Daniel Leon Borja. Me llamo Ana Perez y mi telefono es 0991234567.\"}],\"datos\":{}}"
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
| `OLLAMA_URL` | `main.py` | `http://127.0.0.1:11434/api/chat` | Endpoint de Ollama (IPv4) |
| `NOMINATIM_REVERSE_URL` | `main.py` | `https://nominatim.openstreetmap.org/reverse` | Etiqueta textual para un punto GPS (opcional) |
| Buscador de direcciones | `ganesha/script.js` | `https://nominatim.openstreetmap.org/search` | Búsqueda de direcciones desde la tarjeta del mapa |
| `viewbox` del buscador | `ganesha/script.js` | `-78.75,-1.60,-78.58,-1.75` | Limita los resultados al área de Riobamba |
| `RIOBAMBA_LAT_MIN/MAX` | `main.py` | `-1.75` / `-1.60` | Límite de latitud para validar el punto |
| `RIOBAMBA_LON_MIN/MAX` | `main.py` | `-78.75` / `-78.58` | Límite de longitud para validar el punto |
| Timeout de Ollama | `main.py` | `120` s | Timeout de `httpx.AsyncClient` en ambas llamadas |
| Timeout de geocodificación inversa | `main.py` | `12` s | Timeout de Nominatim |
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
3. **Sin autenticación ni autorización:** cualquier cliente con acceso a la URL puede enviar mensajes y registrar reportes. Es aceptable para uso local, no para exposición pública.
4. **Sin CORS configurado:** el frontend se sirve desde el mismo origen que la API. Si se separa el frontend, será necesario añadir `CORSMiddleware`.
5. **Sin rate limiting:** no hay límite de peticiones; un cliente podría saturar Ollama o PostgreSQL.
6. **Sin logs ni auditoría:** no se registran peticiones ni errores. Las tablas nuevas sí tienen marcas de tiempo (`creado_en`, `cambiado_en`), pero no existe logging de aplicación ni auditoría de accesos.
7. **Sin migraciones ni ORM:** el esquema se creó manualmente y ahora está versionado en `db/schema.sql`; no hay herramienta de migraciones (Alembic/Flyway) ni ORM.
8. **Sin tests automatizados:** las validaciones y el flujo de estados no tienen cobertura. Sería prioritario probar `cargar_catalogo`, `resolver_subcategoria`, `guardar_reporte` y los casos de error HTTP. Se realizó una prueba manual de integración con Ollama y PostgreSQL.
9. **Estado duplicado en el cliente:** `history` y `datos` viven solo en memoria; recargar la página pierde todo. Si se requiere continuidad, habría que persistir el estado o la sesión.
10. **Marcador de protocolo frágil:** el string exacto `"Reporte registrado"` se usa tanto para mostrar el éxito como para cortar el contexto en `mensajes_persona_actual()`. Si se cambia el texto en `main.py`, debe cambiarse también en `ganesha/script.js`; de lo contrario se mezclarán reportes.
11. **Latencia de la segunda llamada:** cuando se activa `generar_respuesta_natural()`, cada turno puede duplicar el tiempo de respuesta. Es una decisión de calidad conversacional, no un bug.
12. **Deduplicación limitada de ciudadanos:** se reutiliza un ciudadano si coincide el correo (sin distinguir mayúsculas) o el teléfono; no hay restricciones `UNIQUE` en esas columnas, por lo que dos registros concurrentes o con formatos distintos pueden duplicar personas.
13. **Validación básica de contacto:** el correo se valida con una expresión regular simple y el teléfono solo exige entre 7 y 15 dígitos. No se normaliza el formato internacional ni se verifica que el contacto exista.
14. **Dependencia del catálogo:** cada petición carga las 65 filas de categorías/subcategorías. Si el catálogo está vacío, el chat responde `503`; si se agregan o renombran subcategorías, el comportamiento cambia sin caché intermedia.
15. **Login demo con MD5:** el panel administrativo compara `md5(password)` y guarda la sesión en `localStorage`. Es aceptable para el prototipo, pero no para producción. Migrar a bcrypt/Argon2 y sesión HttpOnly.
16. **WebSocket por consulta periódica:** el backend del geoportal consulta la base cada 3 segundos. Es simple y detecta inserts directos, pero no escala como LISTEN/NOTIFY ni como eventos push. Es una decisión deliberada del prototipo.
17. **WebSocket sin autenticación:** `/ws/reportes` no valida sesión; cualquier cliente que conozca la URL puede escuchar los reportes. Es aceptable en local, no en exposición pública.
18. **Sin gestión de reportes desde el admin:** el geoportal solo consulta y muestra. No hay endpoints para crear, editar, asignar funcionario o cambiar el estado de un reporte, ni una UI para `historial_estados`.
19. **Dependencia del mapa Leaflet/OpenStreetMap:** el chat y el geoportal cargan Leaflet y los tiles desde CDN. Sin internet no se puede marcar visualmente el punto; el botón de GPS sigue funcionando, pero el usuario no verá el mapa. El buscador consulta Nominatim directamente desde el navegador (CORS abierto y máximo 1 petición/segundo); si falla, el usuario puede tocar el mapa o usar GPS.
20. **Geocodificación inversa opcional:** si el usuario marca el mapa pero no escribe una dirección, el backend intenta obtener una etiqueta textual con Nominatim. Si falla, usa `Ubicación GPS (lat, lon)`. El punto del mapa sigue siendo el que eligió el usuario.
21. **`urgencia_base` es una decisión de negocio:** los 15/24/16 valores asignados son una propuesta inicial. Deben revisarse con el municipio y ajustarse en `subcategorias.urgencia_base` sin tocar el código.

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
