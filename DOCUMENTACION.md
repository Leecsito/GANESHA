# GANESHA — Documentación Técnica

**Tipo:** Aplicación web dividida en tres apps sobre PostgreSQL: chat ciudadano (`ganesha`), geogestor administrativo con dashboard (`admisha`) y portal público de transparencia (`viewesha`)  
**Backend:** FastAPI (Python), código compartido en `comun/`  
**Frontend:** HTML, CSS y JavaScript estático organizado por componentes (sin frameworks; Leaflet, Leaflet.heat, Chart.js, html2canvas y jsPDF por CDN)  
**Motor de IA:** Ollama con modelos locales y salida estructurada JSON (`qwen2.5:3b` para texto y `qwen3-vl:2b-instruct` para visión)  
**Base de datos:** PostgreSQL (`ganesha`): `categorias`, `subcategorias`, `ciudadanos`, `funcionarios`, `reportes`, `historial_estados` y `reportes_adjuntos`  
**Entorno de ejecución:** Python 3.10+ (Windows / Linux)  
**Control de versiones:** Git / GitHub (`Leecsito/GANESHA`)

> [!IMPORTANT]
> **Estado del esquema:** la base `ganesha` está en el esquema nuevo (7 tablas) y el backend del chat fue migrado al flujo conversacional por fases: `ganesha/main.py` extrae hechos, clasifica con el catálogo, pregunta solo el contexto faltante, calcula la urgencia, redacta la descripción y exige cédula, nombre completo y punto exacto en el mapa o GPS. La Fase 2 agrega una foto opcional por reporte: se valida con Pillow, se guarda como temporal, se analiza una sola vez con `qwen3-vl:2b-instruct` y solo se vincula si es pertinente y no contiene documentos de identidad. `ciudadanos.cedula` es `VARCHAR(10) NOT NULL UNIQUE`; las filas de prueba se regeneraron con cédulas sintéticas válidas. La tabla `personas` ya no existe. Las secciones 3-5 describen el flujo actual; la sección 6 documenta el esquema vigente, la sección 12 el panel administrativo (`admisha`) y la sección 13 el portal público (`viewesha`). El historial y los riesgos de la migración están en [AUDITORIA.md](AUDITORIA.md).
>
> **Limitación de cédula:** la cédula se valida localmente con el algoritmo módulo 10 (provincia 01-24, tercer dígito &lt; 6 y verificador), pero **no se verifica contra el Registro Civil ni contra ninguna base externa**. La unicidad se garantiza con el índice de PostgreSQL.
>
> **Tres aplicaciones:** `ganesha/` se ejecuta en el puerto 8000 con `ganesha/main.py`; `admisha/` en el 8001 con `admisha/admin.py`; `viewesha/` en el 8002 con `viewesha/viewesha.py`. El código compartido (`.env` y conexión PostgreSQL) vive en `comun/`. El geoportal administrativo usa un WebSocket que consulta PostgreSQL cada 3 segundos y envía los reportes nuevos o modificados sin recargar la página.
>
> **Código de seguimiento:** cada reporte recibe un `codigo_seguimiento` público de 10 caracteres (formato `XXXXX-XXXXX`, alfabeto sin 0/O ni 1/I/L), generado con `secrets` y único en PostgreSQL. El ciudadano lo usa en `viewesha` junto con los últimos 4 dígitos de su cédula. El `id` numérico sigue siendo interno y nunca se expone en el portal público.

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
| **Motor de IA** | Ollama (`/api/chat`) | Extracción de datos, respuestas conversacionales y análisis de fotos |
| **Modelo fijo del chat** | `qwen2.5:3b` | Único modelo usado por el frontend ciudadano para texto; la API admite otro `model` si se invoca directamente |
| **Modelo de visión** | `qwen3-vl:2b-instruct` | Analiza una foto por reporte: relación con el problema, descripción, categoría sugerida y banderas de privacidad |
| **Procesamiento de imagen** | `Pillow==12.3.0` | Valida, orienta, reduce a 1600 px, normaliza a JPEG y calcula SHA-256; compatible con Python 3.10-3.12 |
| **Transcripción de voz** | `faster-whisper==1.2.1` + `CTranslate2==4.9.1` + `PyAV==16.1.0` | Transcripción local de notas de voz en CPU; el audio no se persiste |
| **Carga multipart** | `python-multipart==0.0.20` | Recepción de audio (`POST /api/adjuntos/audio`) y foto (`POST /api/adjuntos/imagen`) |
| **Frontend** | HTML5 + CSS3 + JavaScript vanilla + Leaflet + Font Awesome 7.3.1 + Chart.js + html2canvas/jsPDF (exportación del dashboard) | Chat ciudadano, cámara/archivo para la foto, login/geoportal/dashboard administrativo y portal público |
| **Base de datos relacional** | PostgreSQL | Persistencia de categorías, subcategorías, ciudadanos, funcionarios, reportes, historial de estados y adjuntos de imagen |
| **Control de versiones** | Git / GitHub | Repositorio `Leecsito/GANESHA` |

> [!NOTE]
> No se utilizan frameworks de frontend (React, Vue, etc.) ni ORM. Cada frontend está separado en componentes con `index.html`, `style.css` y `script.js`; Leaflet, Leaflet.heat, Font Awesome 7.3.1, Chart.js, html2canvas y jsPDF se cargan por CDN. El acceso a PostgreSQL se realiza con SQL parametrizado directo y la conexión común se centraliza en `comun/db.py`.

> [!NOTE]
> **Identidad visual:** las tres apps comparten el isotipo `ganesha.svg` y la paleta `#1D356D`, `#52366F`, `#86396E`, `#C23E73` y `#FFE4F6`. El body usa fondos claros, mientras que los encabezados, botones principales y elementos de énfasis usan los tonos oscuros. Los encabezados tienen una animación de blobs tipo lámpara de lava y el isotipo rota lentamente; el logo se refuerza con una copia difuminada de sí mismo y un scrim lateral para mantener el contraste. Las animaciones se desactivan con `prefers-reduced-motion`. Cada backend sirve el isotipo en `GET /ganesha.svg` para el encabezado y el favicon.

---

## 2. Estructura de Directorios

```
GANESHA/
│
├── comun/                   # Código compartido por las 3 apps
│   ├── __init__.py
│   └── db.py                # .env, DB_CONFIG y conectar()
│
├── ganesha/                 # App 1: chat ciudadano (puerto 8000)
│   ├── __init__.py
│   ├── main.py
│   ├── ganesha.svg          # Isotipo oficial
│   ├── adjuntos/            # Fotos JPEG normalizadas (IGNORADO en Git)
│   └── web/                 # index.html, style.css, script.js
│
├── admisha/                 # App 2: geogestor administrativo (puerto 8001)
│   ├── __init__.py
│   ├── admin.py
│   ├── ganesha.svg          # Isotipo oficial
│   └── web/                 # login, header/, geoportal/, dashboard/, gestion/, ciudadanos/
│       ├── index.html
│       ├── style.css
│       ├── script.js
│       ├── header/
│       │   ├── header.js
│       │   └── header.css
│       ├── geoportal/
│       ├── dashboard/
│       ├── gestion/
│       └── ciudadanos/
│
├── viewesha/                # App 3: portal público (puerto 8002)
│   ├── __init__.py
│   ├── viewesha.py
│   ├── ganesha.svg          # Isotipo oficial
│   └── web/                 # index.html, style.css, script.js, consulta/
│       ├── index.html
│       ├── style.css
│       ├── script.js
│       └── consulta/
│
├── db/                      # Esquema, migraciones y seed de prueba
│   ├── schema.sql
│   ├── migracion_urgencia.sql
│   ├── migracion_cedula.sql
│   ├── migracion_codigo_seguimiento.sql
│   ├── migracion_cuenta_ciudadano.sql
│   ├── migracion_adjuntos.sql
│   └── seed_test.sql
│
├── tests/                   # Pruebas unittest, audio, imagen y validación de 21 casos
│   ├── test_flujo_chat.py
│   ├── test_viewesha_privacidad.py
│   ├── test_cuenta.py
│   ├── test_audio.py
│   ├── test_imagenes.py
│   └── validar_21_casos.py
│
├── DOCUMENTACION.md
├── INFORME_FINAL.md
├── requirements.txt
├── .gitignore
└── .env                     # Contraseña de PostgreSQL (IGNORADO en Git)
```

### Convención de archivos

| Archivo | Rol | Se versiona |
|---------|-----|-------------|
| `comun/db.py` | Carga de `.env`, `DB_CONFIG` y `conectar()` compartidos | Sí |
| `ganesha/main.py` | Backend del chat, audio, foto/visión y servidor de `ganesha/web/` | Sí |
| `ganesha/adjuntos/` | Fotos JPEG normalizadas y temporales; nunca se versionan | No |
| `admisha/admin.py` | Login, API de gestión, dashboard, evidencia fotográfica y WebSocket | Sí |
| `viewesha/viewesha.py` | Backend de solo lectura del portal público | Sí |
| `ganesha/web/` | Componente del chat ciudadano | Sí |
| `admisha/web/` | Login, geoportal, dashboard, gestión y ciudadanos | Sí |
| `viewesha/web/` | Portal público y consulta "Mi reporte" | Sí |
| `db/` | Esquema, migraciones y seed de prueba | Sí |
| `tests/` | Pruebas `unittest` y validación de 21 casos | Sí |
| `tests/test_audio.py` | Pruebas del endpoint de notas de voz, sin modelo real ni PostgreSQL | Sí |
| `INFORME_FINAL.md` | Informe de implementación y validación | Sí |
| `requirements.txt` | Dependencias de Python | Sí |
| `.env` | Secreto `DB_PASSWORD` | **No** (ignorado por `.gitignore`) |
| `__pycache__/` | Caché de bytecode de Python | **No** (ignorado) |

---

## 3. Arquitectura del Sistema

### A. Diagrama Global de Flujo

```
┌────────────────────────────────────────────────────────────────────┐
│                      Navegador (ganesha/web/)                       │
│  - Historial de conversación en memoria (`history`)                │
│  - Datos acumulados del reporte (`datos`)                          │
│  - Chat y nuevo reporte                                           │
└───────────────────────────────┬────────────────────────────────────┘
                                │ POST /chat
                                │ { model, messages, datos }
                                ▼
┌────────────────────────────────────────────────────────────────────┐
│                         FastAPI (ganesha/main.py)                  │
│                                                                    │
│  1. Carga el catálogo de categorías/subcategorías desde PostgreSQL │
│  2. Recorta la conversación al reporte actual                      │
│  3. Normaliza y valida el estado recibido                          │
│  4. Construye el prompt con el catálogo y los datos ya recogidos   │
│  5. Llama a Ollama con salida estructurada (`format`)              │
│  6. Valida el punto del mapa, categoría, riesgo y urgencia          │
│  7. Detecta repeticiones y pide una segunda respuesta si aplica    │
│  8. Analiza la foto adjunta una sola vez y decide aceptarla        │
│  9. Si los datos obligatorios están completos → INSERT             │
│     ciudadano + reporte + vínculo de foto en una transacción       │
└───────────────┬────────────────────────────────┬───────────────────┘
                │ POST /api/chat                 │ INSERT INTO ciudadanos
                ▼                                │ INSERT INTO reportes
┌──────────────────────────────┐     ┌──────────────────────────────┐
│      Ollama (local)          │     │        PostgreSQL            │
│  http://127.0.0.1:11434      │     │  DB: ganesha                 │
│  qwen2.5:3b + qwen3-vl:2b    │     │  7 tablas del esquema        │
└──────────────────────────────┘     └──────────────────────────────┘
```

> [!NOTE]
> El backend ya está migrado al esquema vigente: no existe ninguna referencia a la tabla `personas`. El reporte se guarda en `reportes` y el ciudadano en `ciudadanos`; `funcionario_id` queda en `NULL` hasta que un funcionario lo atienda. La foto sigue un ciclo aparte: `POST /api/adjuntos/imagen` la guarda como temporal, `POST /chat` la analiza con visión local y, si se acepta, se vincula al reporte en la misma transacción del alta.

### B. Flujo de una Petición (`POST /chat`)

1. **Entrada:** el frontend envía `model`, el historial de mensajes, el estado acumulado `datos` y, opcionalmente, `evento` (`"ubicacion_confirmada"` al confirmar el mapa y `"foto_adjunta"` al enviar una foto sin texto).
2. **Catálogo:** `cargar_catalogo()` consulta `categorias` y `subcategorias` con descripciones y `urgencia_base`. Si PostgreSQL no responde, se devuelve `503`.
3. **Aislamiento del reporte:** `mensajes_persona_actual()` descarta la conversación anterior al último mensaje del asistente que contiene `"Reporte registrado"`. La conversación enviada al modelo se limita a los últimos 12 mensajes.
4. **Normalización del estado previo:** `normalizar_previos()` valida cédula, nombre, contactos, coordenadas, contexto, hechos, pregunta pendiente, intentos y banderas. `en_riobamba()` exige un punto dentro de Riobamba.
5. **Emergencia y alcance:** antes de clasificar, `detectar_emergencia()` y `detectar_fuera_de_alcance()` pueden detener el flujo. Una emergencia responde con el 911 sin llamar a Ollama, sin mapa y sin INSERT. Un cable de alta tensión caído genera una alerta de 911 y continúa el registro con urgencia alta.
6. **Extracción:** una sola llamada a Ollama con `EXTRACCION_PROMPT`, el catálogo y `construir_format(catalogo)` (enums de categorías/subcategorías, hechos y contexto). El modelo no conversa, no pide datos, no devuelve urgencia ni coordenadas.
7. **Combinación y pendientes:** `combinar_estado()` mezcla la extracción con el estado y las respuestas directas a la pregunta pendiente. `actualizar_pendientes()` incrementa intentos; tras dos “no sé” en contexto registra `no precisado` (y `no_determinado` para riesgo) con criterio conservador.
8. **Clasificación:** `decidir_clasificacion()` usa la propuesta del modelo y el clasificador local (`clasificar_local()`), con sinónimos y negaciones. Nunca pregunta categoría o subcategoría. “Otros” requiere confirmación explícita.
9. **Urgencia y descripción:** `evaluar_urgencia()` calcula solo en backend: base de la subcategoría; peligro inmediato = alta; personas vulnerables, varios afectados o bloqueo = al menos media; la base nunca se rebaja. `redactar_descripcion()` compone la descripción en tercera persona con fecha absoluta, hechos fusionados y contexto.
10. **Foto opcional:** si el cuerpo incluye `adjunto` (token temporal), `_procesar_vision_adjunto()` reutiliza el resultado guardado o llama una sola vez a `qwen3-vl:2b-instruct` con la categoría, subcategoría y hechos. `_evaluar_resultado_vision()` rechaza siempre documentos de identidad, contenido inapropiado e imágenes no relacionadas. La descripción de la IA se guarda solo en `reportes_adjuntos.descripcion_ia`. Si `evento="foto_adjunta"`, se analiza la foto pero se devuelve `datos` sin cambios y se conserva la pregunta pendiente.
11. **Preguntas:** `siguiente_pregunta()` devuelve una sola pregunta por turno, en orden natural, sin términos técnicos y sin repetir campos ya resueltos. `generar_respuesta_natural()` solo reformula esa pregunta; si la respuesta no cumple las validaciones, se usa la frase determinista.
12. **Guardado:** `puede_guardar()` exige cédula válida, nombre completo, ubicación, punto en Riobamba, hechos, contexto (o “no precisado”), subcategoría válida, urgencia y descripción útil. `guardar_reporte()` reutiliza el ciudadano por cédula o lo crea, crea el reporte y vincula la foto aceptada en una transacción. El reporte nace con `estado = 'pendiente'` y `funcionario_id = NULL`.
13. **Respuesta:** se devuelve `respuesta`, `datos`, `guardado`, `reporte_id`, `codigo_seguimiento`, `reporte_guardado`, `requiere_ubicacion`, `adjunto`, `adjunto_aviso` y `seconds`. `adjunto` solo expone token, estado, si fue analizada y el motivo de rechazo; nunca la descripción de la IA. Tras guardar, `datos` vuelve al estado vacío. El cierre no promete notificaciones inexistentes e indica guardar el código público para consultar el reporte en `viewesha`.

### C. Máquina de Estados Lógica

```
Entrada
  ├─ emergencia real ─────────────► 911, sin clasificar, sin mapa, sin INSERT
  ├─ fuera de alcance ────────────► explicar alcance, sin INSERT
  └─ reporte
       ├─ extracción de hechos + clasificación
       ├─ ¿faltan datos? ──► una pregunta por turno (sin categoría/urgencia)
       │                      └─ dos “no sé” → “no precisado” conservador
       ├─ ¿“Otros” sin confirmar? ──► confirmación explícita
       ├─ ¿baja confianza/ambigüedad? ──► confirmación breve
       ├─ descripción + urgencia calculadas por backend
       └─ puede_guardar
            ├─ sí ──► reutilizar/crear ciudadano por cédula + INSERT reporte
            │         └─ “Reporte registrado #N” + código de seguimiento
            └─ no ──► conservar datos y pedir lo que falta
```

> [!NOTE]
> El chat no escribe en `historial_estados`: esa tabla exige `funcionario_id NOT NULL` y registra cambios de estado realizados por funcionarios. El alta del reporte queda implícita en `reportes.creado_en`.

---

## 4. Módulos y Componentes en Detalle

### [Backend] `ganesha/main.py`

#### Configuración y constantes

| Constante | Valor | Descripción |
|-----------|-------|-------------|
| `BASE_DIR` | Directorio de `ganesha/main.py` | Base para resolver `web/` |
| `WEB_DIR` | `BASE_DIR / "web"` | Carpeta del frontend ciudadano |
| `OLLAMA_URL` | `http://127.0.0.1:11434/api/chat` | Endpoint de chat de Ollama (IPv4 para evitar problemas con `::1`) |
| `WHISPER_MODELO` / `WHISPER_DEVICE` / `WHISPER_COMPUTE_TYPE` | `small` / `cpu` / `int8` | Modelo y ejecución de transcripción local |
| `WHISPER_DOWNLOAD_ROOT` | `WHISPER_DOWNLOAD_ROOT` o `None` | Carpeta opcional de caché del modelo; si no se define, usa Hugging Face |
| `VOCABULARIO_RIOBAMBA` | Tupla de términos locales | Prompt inicial para mejorar nombres de calles y problemas |
| `AUDIO_MAX_BYTES` / `AUDIO_MIN_SEGUNDOS` / `AUDIO_MAX_SEGUNDOS` | `10 MB` / `1` / `60` | Límites del audio |
| `AUDIO_RATE_LIMITE` / `AUDIO_RATE_VENTANA` | `10` / `3600` | Rate limit por IP en memoria |
| `AUDIO_TEMP_PREFIX` | `ganesha-audio-` | Prefijo del temporal que se elimina siempre |
| `ADJUNTOS_DIR` | `BASE_DIR / "adjuntos"` | Carpeta local de fotos normalizadas; ignorada por Git |
| `VISION_MODELO` / `VISION_TIMEOUT` | `qwen3-vl:2b-instruct` / `90` | Modelo y timeout del análisis de imagen |
| `VISION_SEMAFORO` | `asyncio.Semaphore(1)` | Semáforo separado del audio; el texto de `/chat` no usa semáforo |
| `IMAGEN_MAX_BYTES` / `IMAGEN_MAX_PIXELES` | `10 MB` / `20 000 000` | Límites de subida y decodificación |
| `IMAGEN_MAX_LADO` / `IMAGEN_CALIDAD` | `1600` / `85` | Reducción y calidad JPEG de la copia almacenada |
| `IMAGEN_RATE_LIMITE` / `IMAGEN_RATE_VENTANA` | `10` / `3600` | Rate limit de fotos por IP en memoria |
| `ADJUNTOS_TTL_HORAS` | `24` | Vigencia de una foto temporal antes de eliminarse |
| `GANESHA_CLEANUP_ADJUNTOS` | `1` (se puede desactivar con `0`) | Limpieza oportunista de temporales vencidos; en pruebas se usa `0` |
| `DB_CONFIG` | En `comun/db.py` | Configuración compartida de PostgreSQL; password desde `.env` |
| `ALFABETO_CODIGO` | `ABCDEFGHJKMNPQRSTUVWXYZ23456789` | Alfabeto sin 0/O ni 1/I/L para el código de seguimiento |
| `LARGO_CODIGO` | `10` | Diez caracteres públicos, separados como `XXXXX-XXXXX` |
| `EXTRACCION_PROMPT` | Prompt de extracción | Extrae hechos y clasificación sin conversar, sin pedir datos, sin urgencia y sin coordenadas |
| `RESPUESTA_PROMPT` | Prompt de redacción | Reformula una sola pregunta elegida por el backend; prohíbe términos técnicos y promesas falsas |
| `construir_format(catalogo)` | JSON Schema dinámico | Enums de categorías/subcategorías, cédula, contexto, hechos, riesgo y banderas de emergencia/alcance |
| `CAMPOS` | Tupla | Campos del estado acumulado, incluidos hechos, pendientes, intentos y banderas |
| `CAMPOS_PREGUNTABLES` | Conjunto | Preguntas que el motor puede seleccionar; nunca incluye categoría, subcategoría ni urgencia |

#### Modelos Pydantic

| Modelo | Campos | Uso |
|--------|--------|-----|
| `Message` | `role: str`, `content: str` | Mensajes del historial enviados por el frontend |
| `Datos` | `cedula`, `nombre`, `telefono`, `correo`, `categoria`, `subcategoria`, `ubicacion`, `afectados`, `desde_cuando`, `grupos_vulnerables`, `bloqueo`, `solicitud`, `riesgo`, `urgencia`, `descripcion`, `latitud`, `longitud`, `hechos`, `pregunta_pendiente`, `campos_preguntados`, `intentos`, `intencion`, `emergencia`, `fuera_de_alcance`, `multiples_problemas`, `otros_confirmado`, `alerta_seguridad`, `confirmado`, `confianza_clasificacion`, `requiere_aclaracion`, `estado_flujo` | Estado acumulado; la IA extrae hechos/contexto y el backend calcula urgencia, clasificación y compuertas |
| `ChatRequest` | `model` (default `qwen2.5:3b`), `messages: list[Message]`, `datos: Datos`, `evento: str \| None`, `adjunto: str \| None` | Cuerpo de `POST /chat`; `evento="ubicacion_confirmada"` marca la confirmación del mapa, `evento="foto_adjunta"` adjunta una foto sin tratarla como respuesta y `adjunto` es el token temporal de la foto |
| `VisionResultado` | `descripcion`, `relacionada`, `probabilidad_relacion`, `categoria_sugerida`, `subcategoria_sugerida`, `motivo`, `contiene_rostros`, `contiene_placas`, `contiene_documento`, `contenido_inapropiado` | Salida validada de `qwen3-vl:2b-instruct`; no se expone en el chat ni en `reportes.descripcion` |

#### Funciones auxiliares

| Función | Propósito |
|---------|-----------|
| `texto_limpio(valor)` | Devuelve el texto sin espacios o `None` si está vacío |
| `texto_limitado(valor, maximo)` | Limpia y recorta un texto al máximo de su columna |
| `telefono_valido(valor)` | Exige entre 7 y 15 dígitos y limita el texto a 20 caracteres |
| `correo_valido(valor)` | Valida un correo con una expresión regular básica y lo pasa a minúsculas |
| `normalizar_texto(texto)` | Pasa a minúsculas, elimina tildes, signos y espacios redundantes |
| `cedula_valida(valor)` | Valida módulo 10, provincia 01-24, tercer dígito &lt; 6 y verificador; devuelve los 10 dígitos |
| `cedula_en_texto(texto)` | Busca una secuencia de exactamente 10 dígitos dentro de una frase y devuelve la cédula si pasa módulo 10; evita mezclar teléfonos u otros números |
| `riesgo_valido(valor)` / `riesgo_contexto_valido(valor)` | Normaliza `si`/`no` y conserva `no_determinado` |
| `inferir_riesgo(texto)` / `inferir_bloqueo(texto)` | Deduce peligro/bloqueo desde frases explícitas cuando el modelo no los extrae |
| `evaluar_urgencia(base, datos, forzar_alta)` | Base de subcategoría; peligro = alta; vulnerables/varios/bloqueo = al menos media; nunca rebaja |
| `base_urgencia(catalogo, categoria, subcategoria)` | Lee `urgencia_base` de la subcategoría |
| `en_riobamba(lat, lon)` | Comprueba que una coordenada esté dentro del área de Riobamba |
| `reverse_geocodificar(lat, lon)` | Obtiene una referencia textual desde el punto GPS/mapa |
| `_formato_audio_valido(contenedor, codec)` | Acepta WebM/OGG con Opus y MP4/M4A con AAC por contenido |
| `_validar_duracion(duracion)` | Exige entre 1 y 60 segundos |
| `_guardar_temporal(data)` | Escribe el audio en un temporal fuera del repositorio |
| `_decodificar_audio(ruta)` | Decodifica con PyAV a 16 kHz mono y valida el formato |
| `_cargar_modelo_whisper()` | Carga perezosa y única de `faster-whisper small`; si falla, el texto sigue funcionando |
| `_transcribir_audio(data)` | Transcribe en español y elimina el temporal en `finally` |
| `_permitir_audio(ip)` | Rate limit de 10 audios por IP cada hora |
| `_permitir_imagen(ip)` | Rate limit de 10 fotos por IP cada hora |
| `_preparar_imagen(data)` | Valida formato y píxeles con Pillow, corrige EXIF, reduce a 1600 px, convierte a JPEG y calcula SHA-256 |
| `_ruta_adjunto(nombre)` / `_guardar_archivo_adjunto()` / `_borrar_archivo_adjunto()` | Resuelven, escriben y eliminan archivos dentro de `ganesha/adjuntos/` sin aceptar rutas externas |
| `_insertar_adjunto()` / `_cargar_adjunto()` / `_actualizar_analisis_adjunto()` | Registran el temporal, leen sus metadatos y guardan el análisis una sola vez |
| `_evaluar_resultado_vision(resultado)` | Rechaza siempre documentos de identidad, contenido inapropiado e imágenes no relacionadas |
| `_analizar_imagen_vision(ruta, contexto)` | Llama a `qwen3-vl:2b-instruct` con JSON estructurado y valida la respuesta |
| `_procesar_vision_adjunto(adjunto, datos, texto)` | Reutiliza el resultado guardado o analiza una sola vez; no modifica `Datos` ni la descripción del reporte |
| `_eliminar_adjunto_temporal(token)` / `_limpiar_adjuntos_expirados()` | Eliminan solo fotos temporales no vinculadas; respetan `GANESHA_CLEANUP_ADJUNTOS` |
| `_adjunto_publico(adjunto)` | Devuelve solo token, estado, `analizada` y motivo de rechazo; nunca `descripcion_ia` |
| `coordenada(valor, limite)` | Convierte latitud/longitud a número y valida su rango |
| `datos_vacios()` | Devuelve el estado inicial con listas, diccionarios y banderas |
| `cargar_catalogo()` | Consulta categorías/subcategorías y genera texto, nombres y `urgencia_base` |
| `resolver_subcategoria(..., permitir_otros)` | Resuelve sinónimos, categoría canónica e `id`; puede rechazar “Otros” |
| `clasificar_local()` / `puntuar_subcategoria()` | Clasificador determinista por nombre, descripción, sinónimos y negaciones |
| `detectar_duda_clasificacion(texto)` | Detecta “no sé a qué categoría…” sin tratarlo como respuesta válida |
| `decidir_clasificacion()` | Combina modelo + local; devuelve confianza y si requiere aclaración |
| `normalizar_previos(datos, catalogo)` | Valida y resuelve todo el estado que envía el frontend |
| `combinar_estado()` | Fusiona extracción, estado previo y respuesta pendiente; conserva hechos |
| `actualizar_pendientes()` | Cuenta intentos y registra “no precisado”/`no_determinado` tras dos “no sé” |
| `siguiente_pregunta()` | Selecciona una sola pregunta, en orden natural y sin campos técnicos |
| `puede_guardar()` / `datos_obligatorios_faltantes()` | Compuerta final; exige cédula, nombre completo, mapa, contexto, descripción y confirmaciones |
| `detectar_emergencia()` / `detectar_fuera_de_alcance()` | Seguridad y alcance antes de clasificar |
| `redactar_descripcion()` | Texto oficial en tercera persona, fecha absoluta, hechos y contexto |
| `descripcion_util()` | Rechaza no-respuestas, preguntas y textos demasiado cortos |
| `mensajes_persona_actual(messages)` | Descarta la conversación anterior al último `"Reporte registrado"` |
| `generar_codigo_seguimiento()` | Genera `XXXXX-XXXXX` con `secrets` y el alfabeto sin caracteres ambiguos |
| `guardar_reporte(datos, subcategoria_id, adjunto_token=None)` | Reutiliza/crea ciudadano, inserta reporte con `codigo_seguimiento` y vincula la foto aceptada en la misma transacción; reintenta si choca el índice único |
| `generar_respuesta_natural(..., pregunta, campo)` | Reformula una sola pregunta; valida términos, repetición, longitud y foco |

#### Endpoints

| Método | Ruta | Descripción | Respuesta |
|--------|------|-------------|-----------|
| `GET` | `/` | Sirve `ganesha/web/index.html` | HTML |
| `GET` | `/ganesha.svg` | Isotipo oficial para el encabezado y el favicon | SVG |
| `GET` | `/style.css`, `/script.js` | Archivos del frontend ciudadano | CSS / JS |
| `POST` | `/chat` | Carga catálogo, detecta emergencia/alcance, extrae hechos, pregunta una cosa por turno y guarda si está listo; devuelve el código de seguimiento | JSON |
| `POST` | `/api/adjuntos/audio` | Recibe una nota de voz multipart, la transcribe localmente y devuelve el texto; el audio no se persiste | JSON |
| `POST` | `/api/adjuntos/imagen` | Recibe una foto multipart, la normaliza y la guarda como temporal; devuelve `token`, dimensiones y tiempo | JSON |
| `DELETE` | `/api/adjuntos/imagen/{token}` | Elimina solo una foto temporal no vinculada; responde `409` si ya pertenece a un reporte | JSON |
| `GET` | `/docs` | Swagger UI automática de FastAPI | HTML |
| `GET` | `/redoc` | ReDoc automática de FastAPI | HTML |

> [!NOTE]
> El frontend ciudadano se sirve con `StaticFiles` desde `ganesha/web/`. El chat usa el esquema vigente: `ciudadanos` y `reportes`. Los paneles administrativo (`admisha/admin.py`, puerto 8001) y público (`viewesha/viewesha.py`, puerto 8002) son independientes y comparten la conexión de `comun/`.

---

## 5. API `POST /chat`

### A. Cuerpo de la petición

```json
{
  "model": "qwen2.5:3b",
  "messages": [
    { "role": "assistant", "content": "Hola. Soy GANESHA. Cuéntame con tus palabras qué está pasando y dónde ocurre." },
    { "role": "user", "content": "Hay un bache en la Av. Daniel León Borja. Me llamo Ana Pérez y mi cédula es 0100000090." }
  ],
  "evento": null,
  "adjunto": null,
  "datos": {
    "cedula": null,
    "nombre": null,
    "telefono": null,
    "correo": null,
    "categoria": null,
    "subcategoria": null,
    "ubicacion": null,
    "afectados": null,
    "desde_cuando": null,
    "grupos_vulnerables": null,
    "bloqueo": null,
    "solicitud": null,
    "riesgo": null,
    "urgencia": null,
    "descripcion": null,
    "latitud": null,
    "longitud": null,
    "hechos": [],
    "pregunta_pendiente": null,
    "campos_preguntados": [],
    "intentos": {},
    "intencion": null,
    "emergencia": false,
    "fuera_de_alcance": false,
    "multiples_problemas": false,
    "otros_confirmado": false,
    "alerta_seguridad": false,
    "confirmado": false,
    "confianza_clasificacion": null,
    "requiere_aclaracion": false,
    "estado_flujo": null
  }
}
```

| Campo | Tipo | Obligatorio | Descripción |
|-------|------|-------------|-------------|
| `model` | TEXT | No | Modelo de Ollama; por defecto `qwen2.5:3b` |
| `messages` | ARRAY | Sí | Historial de la conversación (`role` + `content`) |
| `datos` | OBJECT | No | Estado acumulado; el frontend lo devuelve tal como lo recibió |
| `evento` | TEXT | No | `"ubicacion_confirmada"` cuando el ciudadano confirma el mapa y `"foto_adjunta"` cuando envía una foto sin texto; evita que el evento se trate como respuesta o relato |
| `adjunto` | TEXT | No | Token temporal devuelto por `POST /api/adjuntos/imagen`; la foto se analiza como máximo una vez y solo se vincula si es aceptada |

Los campos de `datos` son:

| Campo | Tipo | Obligatorio para guardar | Descripción |
|-------|------|--------------------------|-------------|
| `cedula` | TEXT | Sí | Cédula validada módulo 10; se reutiliza el ciudadano si ya existe |
| `nombre` | TEXT | Sí | Nombre completo (al menos nombre y apellido) |
| `telefono` | TEXT | No | Teléfono de contacto opcional |
| `correo` | TEXT | No | Correo de contacto opcional |
| `categoria` | TEXT | Derivada | Categoría canónica resuelta desde el catálogo; no se pide al ciudadano |
| `subcategoria` | TEXT | Sí | Subcategoría canónica; “Otros” solo con `otros_confirmado` |
| `ubicacion` | TEXT | Sí | Dirección o referencia; si no se conoce, se usa el mapa y geocodificación inversa |
| `afectados` | TEXT | Sí o “no precisado” | Personas, viviendas, vehículos o sector afectado |
| `desde_cuando` | TEXT | Sí o “no precisado” | Fecha relativa que el backend convierte a fecha absoluta |
| `grupos_vulnerables` | TEXT | Sí o “no precisado” | Niños, adultos mayores, discapacidad, embarazo, etc. |
| `bloqueo` | TEXT | Sí o “no precisado” | `si`, `no` o `no precisado` |
| `solicitud` | TEXT | Sí o “no precisado” | Qué pide el ciudadano al municipio |
| `riesgo` | TEXT | Sí | `si`, `no` o `no_determinado`; el modelo solo propone `si`/`no` |
| `urgencia` | TEXT | Calculada | `baja`, `media` o `alta`; solo la calcula `evaluar_urgencia()` |
| `descripcion` | TEXT | Sí | Descripción oficial redactada por `redactar_descripcion()` |
| `latitud` / `longitud` | REAL | Sí | Punto elegido por el ciudadano en el mapa o GPS; el modelo no las devuelve |
| `hechos` | ARRAY | Sí | Afirmaciones del ciudadano; se fusionan y depuran entre turnos |
| `pregunta_pendiente` | TEXT | No | Campo de la última pregunta para interpretar respuestas cortas |
| `campos_preguntados` | ARRAY | No | Evita repetir preguntas ya resueltas |
| `intentos` | OBJECT | No | Conteo por campo; tras dos “no sé” aplica el sentinel conservador |
| `intencion` | TEXT | No | `reporte`, `aclaracion`, `consulta`, `correccion`, `emergencia`, `fuera_de_alcance`, `confirmacion_mapa` u `otro` |
| `emergencia` / `fuera_de_alcance` | BOOLEAN | No | Bloquean el guardado |
| `multiples_problemas` | BOOLEAN | No | Obliga a elegir qué problema registrar primero |
| `otros_confirmado` | BOOLEAN | No | Confirma explícitamente el uso de “Otros” |
| `alerta_seguridad` | BOOLEAN | No | Cable de alta tensión: alerta 911 y urgencia alta |
| `confirmado` | BOOLEAN | No | Confirma el resumen cuando hay ambigüedad |
| `confianza_clasificacion` / `requiere_aclaracion` | TEXT / BOOLEAN | No | Controlan la confirmación y la pregunta de aclaración |
| `estado_flujo` | TEXT | No | `preguntando`, `listo_para_guardar`, `guardado`, `derivado_emergencia`, `fuera_de_alcance` o `cancelado` |

### B. Cuerpo de la respuesta exitosa

```json
{
  "respuesta": "Reporte registrado con el número #19. Tu código de seguimiento es K7M2P-Q9XR4. Guárdalo: lo necesitarás para consultar el avance de tu reporte en el portal público de transparencia. El equipo municipal lo revisará.",
  "datos": {
    "cedula": null,
    "nombre": null,
    "hechos": [],
    "estado_flujo": null
  },
  "guardado": true,
  "reporte_id": 19,
  "codigo_seguimiento": "K7M2P-Q9XR4",
  "reporte_guardado": {
    "cedula": "0100000090",
    "nombre": "Ana Pérez",
    "categoria": "Vías y tránsito",
    "subcategoria": "Bache",
    "urgencia": "media",
    "ubicacion": "Av. Daniel León Borja",
    "descripcion": "Bache en la calzada..."
  },
  "requiere_ubicacion": false,
  "adjunto": {
    "token": "V1a2b3...",
    "estado": "vinculada",
    "analizada": true,
    "motivo": null
  },
  "adjunto_aviso": null,
  "seconds": 18.01
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `respuesta` | TEXT | Burbuja del asistente; el cierre conserva `"Reporte registrado"`, muestra el código y no promete notificaciones inexistentes |
| `datos` | OBJECT | Estado actualizado; tras guardar vuelve a `datos_vacios()` |
| `guardado` | BOOLEAN | `true` solo si se insertó una fila en `reportes` |
| `reporte_id` | INTEGER \| NULL | `id` interno del reporte creado; `null` si aún no se guardó |
| `codigo_seguimiento` | TEXT \| NULL | Código público `XXXXX-XXXXX` para consultar en `viewesha`; `null` si aún no se guardó |
| `reporte_guardado` | OBJECT \| NULL | Snapshot final del reporte (datos del ciudadano, clasificación, descripción, urgencia y ubicación); solo se envía al guardar y alimenta la vista previa del chat |
| `requiere_ubicacion` | BOOLEAN | `true` si falta el punto y la pregunta pendiente es ubicación/mapa; el frontend muestra la tarjeta |
| `adjunto` | OBJECT \| NULL | Estado mínimo de la foto: `token`, `estado` (`temporal`, `aceptada`, `rechazada`, `vinculada`), `analizada` y `motivo`; nunca incluye la descripción de la IA |
| `adjunto_aviso` | TEXT \| NULL | Aviso amable si la visión no estaba disponible o no se pudo guardar el análisis; el reporte puede continuar sin foto |
| `seconds` | REAL | Tiempo total del endpoint (IA + base de datos) |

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
> Una subcategoría que no pertenece al catálogo nunca se guarda: `resolver_subcategoria()` la rechaza, `decidir_clasificacion()` intenta la clasificación local y el backend pregunta por el hecho concreto, nunca por la categoría.
>
> Si el usuario no marcó un punto en el mapa ni usó el GPS, el backend **no guarda** el reporte y responde `200` pidiendo que marque la ubicación exacta. Esto evita reportes sin marcador o con una ubicación determinada por el programa.

### D. Cuenta ciudadana opcional

Después de registrar un reporte, el chat ofrece crear una cuenta con la cédula ya capturada y una contraseña de al menos 8 caracteres. El nombre y el correo se reutilizan del reporte/ciudadano, de modo que la cuenta solo pide cédula y contraseña. La contraseña se guarda como hash `PBKDF2-SHA256` con sal aleatoria en `ciudadanos.password_hash`; nunca se almacena en texto plano.

| Método | Ruta | Descripción |
|--------|------|-------------|
| `POST` | `/api/cuenta/crear` | Crea la cuenta de un ciudadano existente; recibe `{ cedula, password }` |
| `POST` | `/api/cuenta/login` | Valida cédula y contraseña; devuelve un token de sesión |
| `POST` | `/api/cuenta/logout` | Invalida el token recibido en `X-Cuenta-Token` |
| `GET` | `/api/cuenta/reportes` | Devuelve los reportes del ciudadano autenticado |

El token es aleatorio, se guarda en memoria del proceso y dura 8 horas con renovación por uso. El frontend lo conserva en `localStorage` (`ganesha_cuenta_v1`). **Limitación:** al reiniciar el backend se pierden las sesiones y no hay verificación externa de identidad; es una cuenta de prototipo.

### E. API de audio

`POST /api/adjuntos/audio` recibe `multipart/form-data` con el campo `file`. Formatos aceptados por contenido: **WebM/Opus, OGG/Opus y MP4/M4A/AAC**. Límite: **10 MB** y **1–60 s**.

```json
{
  "transcripcion": "Hay un bache en la Avenida Daniel León Borja.",
  "duracion": 12.34,
  "seconds": 6.21
}
```

| Código | Condición | `detail` |
|--------|-----------|----------|
| `200` | Transcripción correcta | Texto, duración y tiempo total |
| `413` | Supera 10 MB | `El audio supera el límite de 10 MB.` |
| `415` | Formato no admitido por contenido | `Formato de audio no admitido...` |
| `422` | Duración fuera de 1–60 s | `El audio debe durar entre 1 y 60 segundos.` |
| `422` | Sin voz detectable | `No se detectó voz en el audio. Intenta de nuevo.` |
| `429` | Más de 10 audios por IP en una hora | `Límite de audios alcanzado...` |
| `503` | Modelo o PyAV no disponibles | `La transcripción no está disponible` |

El audio se procesa en un temporal que se elimina en `finally`; **nunca se guarda en PostgreSQL ni se sirve como archivo**. La transcripción se devuelve al frontend para que el ciudadano la edite y la envíe como texto normal. El endpoint usa `asyncio.Semaphore(1)` y `run_in_executor` para no bloquear el servidor.

### F. API de imagen y visión

`POST /api/adjuntos/imagen` recibe `multipart/form-data` con el campo `file`. Acepta **JPEG, PNG y WebP** por contenido, hasta **10 MB** y **20 megapíxeles**. Pillow corrige la orientación EXIF, reduce el lado mayor a **1600 px**, convierte a JPEG calidad **85**, elimina metadatos y calcula SHA-256. El archivo se guarda en `ganesha/adjuntos/` con un token aleatorio; la base solo conserva el nombre relativo y los metadatos.

```json
{
  "token": "V1a2b3c4d5e6f7g8h9i0j",
  "mime": "image/jpeg",
  "ancho": 1600,
  "alto": 1200,
  "tamano_bytes": 248310,
  "seconds": 0.41
}
```

| Código | Condición | `detail` |
|--------|-----------|----------|
| `200` | Foto normalizada y registrada como temporal | Token y metadatos |
| `413` | Supera 10 MB | `La imagen supera el límite de 10 MB.` |
| `415` | Formato no admitido | `Formato de imagen no admitido. Usa JPEG, PNG o WebP.` |
| `422` | Supera 20 megapíxeles | `La imagen supera el límite de 20 megapíxeles.` |
| `429` | Más de 10 fotos por IP en una hora | `Límite de fotos alcanzado...` |
| `503` | Pillow o PostgreSQL no disponibles | Mensaje correspondiente |

`DELETE /api/adjuntos/imagen/{token}` solo elimina fotos **temporales y no vinculadas**. Si el token ya pertenece a un reporte responde `409`; si no existe, `404`. La eliminación marca `estado = 'eliminada'`, borra el archivo y nunca toca una evidencia vinculada.

El análisis de visión ocurre dentro de `POST /chat`, no al subir la foto. Si la foto se envía sin texto, el frontend usa `evento="foto_adjunta"`; el backend analiza la imagen, no la interpreta como respuesta y devuelve el mismo `datos` con la pregunta pendiente intacta. Cuando ya hay subcategoría y hechos, `_procesar_vision_adjunto()` llama a `qwen3-vl:2b-instruct` con `format` JSON y guarda en `reportes_adjuntos`:

- `descripcion_ia`, `probabilidad_relacion`, `categoria_sugerida` y `subcategoria_sugerida`;
- `contiene_rostros`, `contiene_placas`, `contiene_documento` y `contenido_inapropiado`.

Reglas de aceptación: **documento de identidad siempre se rechaza**; también contenido inapropiado e imágenes no relacionadas. La probabilidad se informa pero no decide sola porque no está calibrada. Si el análisis falla, el chat sigue sin foto y avisa; la foto temporal se limpia a las 24 horas. La descripción de la IA **no se copia** a `reportes.descripcion`, no viaja en `Datos` y solo se muestra en el detalle de `admisha`. Un reporte tiene como máximo una foto vinculada (índice único parcial).

---

## 6. Esquema de Datos

> [!WARNING]
> **Esquema vigente en PostgreSQL** (base `ganesha`). La tabla `personas` fue reemplazada por el modelo de categorías, subcategorías, ciudadanos, funcionarios, reportes, historial de estados y adjuntos de imagen. El backend del chat ya inserta en `ciudadanos`, `reportes` y `reportes_adjuntos`; el panel administrativo consulta este mismo esquema.

### 6.1 Relaciones

```text
categorias (1) ──< subcategorias (N)
subcategorias (1) ──< reportes (N)
ciudadanos (1) ──< reportes (N)
funcionarios (1) ──< reportes (N)          # funcionario_id opcional
reportes (1) ──< historial_estados (N)
funcionarios (1) ──< historial_estados (N)
reportes (1) ──< reportes_adjuntos (0..1)
```

| Relación | Cardinalidad | Detalle |
|----------|--------------|---------|
| `categorias` → `subcategorias` | 1:N | `subcategorias.categoria_id` es obligatorio |
| `subcategorias` → `reportes` | 1:N | `reportes.subcategoria_id` es obligatorio |
| `ciudadanos` → `reportes` | 1:N | `reportes.ciudadano_id` es obligatorio |
| `funcionarios` → `reportes` | 1:N | `reportes.funcionario_id` puede ser `NULL` (reporte sin asignar) |
| `reportes` → `historial_estados` | 1:N | Cada cambio de estado pertenece a un reporte |
| `funcionarios` → `historial_estados` | 1:N | El funcionario que realizó el cambio es obligatorio |
| `reportes` → `reportes_adjuntos` | 1:0..1 | Un reporte puede tener una sola foto vinculada; el índice único parcial lo garantiza |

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
> `urgencia_base` se combina con el contexto: peligro inmediato = `alta`; personas vulnerables, varios afectados o bloqueo = al menos `media`; la base nunca se rebaja. El chat nunca le pide al ciudadano elegir un nivel de urgencia.

#### `ciudadanos`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `SERIAL` | PK, NOT NULL | Identificador autoincremental |
| `cedula` | `VARCHAR(10)` | NOT NULL, UNIQUE | Cédula validada módulo 10; no se verifica contra el Registro Civil |
| `nombre` | `VARCHAR(100)` | NOT NULL | Nombre completo del ciudadano |
| `telefono` | `VARCHAR(20)` | NULL | Teléfono de contacto opcional |
| `correo` | `VARCHAR(100)` | NULL | Correo electrónico opcional |
| `password_hash` | `TEXT` | NULL | Hash PBKDF2-SHA256 de la cuenta ciudadana opcional; nunca texto plano |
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
| `codigo_seguimiento` | `VARCHAR(16)` | NOT NULL, UNIQUE, CHECK `^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$` | Código público para consultar en `viewesha`; se genera con `secrets` |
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

#### `reportes_adjuntos`

| Campo | Tipo | Restricción | Descripción |
|-------|------|-------------|-------------|
| `id` | `BIGSERIAL` | PK, NOT NULL | Identificador interno del adjunto |
| `token` | `VARCHAR(64)` | NOT NULL, UNIQUE | Token aleatorio que usa el chat; nunca es el `id` |
| `reporte_id` | `INTEGER` | NULL, FK → `reportes(id)` ON DELETE CASCADE | Reporte vinculado; `NULL` mientras es temporal |
| `estado` | `VARCHAR(15)` | NOT NULL, DEFAULT `'temporal'`, CHECK `temporal`, `aceptada`, `rechazada`, `vinculada`, `eliminada` | Ciclo de vida de la foto |
| `ruta` | `TEXT` | NULL | Nombre relativo dentro de `ganesha/adjuntos/`; se vacía al eliminar o rechazar |
| `mime` | `VARCHAR(40)` | NOT NULL | MIME de la copia almacenada (`image/jpeg`) |
| `tamano_bytes` | `BIGINT` | NOT NULL | Tamaño de la copia normalizada |
| `ancho` / `alto` | `INTEGER` | NOT NULL | Dimensiones de la copia normalizada |
| `hash_sha256` | `CHAR(64)` | NOT NULL | Huella de la copia almacenada |
| `descripcion_ia` | `TEXT` | NULL | Descripción generada por visión; **solo se muestra en admisha** |
| `probabilidad_relacion` | `NUMERIC(3,2)` | NULL, CHECK 0–1 | Probabilidad estimada de relación; no decide sola |
| `categoria_sugerida` / `subcategoria_sugerida` | `VARCHAR(50)` / `VARCHAR(60)` | NULL | Sugerencias del modelo para revisión administrativa |
| `contiene_rostros` / `contiene_placas` / `contiene_documento` | `BOOLEAN` | NOT NULL, DEFAULT `FALSE` | Banderas de privacidad; documento implica rechazo |
| `motivo_rechazo` | `TEXT` | NULL | Motivo controlado del rechazo |
| `creado_en` | `TIMESTAMP` | NOT NULL, DEFAULT `NOW()` | Fecha de subida |
| `expira_en` | `TIMESTAMP` | NULL | Vencimiento de la foto temporal; `NULL` al vincular |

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
    id             SERIAL PRIMARY KEY,
    ciudadano_id   INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id INTEGER REFERENCES funcionarios(id),
    subcategoria_id INTEGER NOT NULL REFERENCES subcategorias(id),
    codigo_seguimiento VARCHAR(16) NOT NULL UNIQUE
                    CHECK (codigo_seguimiento ~ '^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$'),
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
- `reportes.codigo_seguimiento` es `NOT NULL`, `UNIQUE` y tiene `CHECK` de formato. Lo genera `guardar_reporte()` con `secrets`; si el índice único choca, reintenta hasta 5 veces. La migración de dos etapas está en `db/migracion_codigo_seguimiento.sql` (columna nullable + único, relleno aleatorio, `SET NOT NULL`).
- `password_hash` debe almacenar un hash, nunca una contraseña en texto plano. En `funcionarios` es obligatorio (login MD5 de demostración); en `ciudadanos` es opcional y usa `PBKDF2-SHA256` cuando el ciudadano crea su cuenta.
- `ciudadanos.password_hash` se agrega con `db/migracion_cuenta_ciudadano.sql` en bases existentes. Las cuentas se crean después de registrar un reporte y no verifican identidad contra el Registro Civil.
- Las claves foráneas no tienen índices explícitos; conviene añadirlos para consultas por ciudadano, reporte o funcionario.
- El chat captura `cedula`, `nombre` completo, `telefono`/`correo` opcionales, contexto (afectados, desde cuándo, vulnerables, bloqueo, solicitud), `subcategoria`, `ubicacion`, `riesgo` y `descripcion`. La `urgencia` final la calcula solo el backend.
- `ciudadanos.cedula` es única y obligatoria. La migración de dos etapas está en `db/migracion_cedula.sql`; la validación módulo 10 es local y **no consulta el Registro Civil**.
- Las cédulas de `db/seed_test.sql` son sintéticas y válidas para pruebas; se regeneraron al aplicar la migración. El seed también asigna códigos `codigo_seguimiento` fijos y únicos a los 15 reportes de ejemplo.
- `personas` ya no existe. El backend del chat ya inserta en `ciudadanos` y `reportes`; `funcionario_id` queda en `NULL` hasta que un funcionario atienda el reporte.
- `reportes_adjuntos` guarda como máximo una foto vinculada por reporte mediante el índice único parcial `idx_adjuntos_reporte_unico`. Las fotos temporales no tienen `reporte_id` y vencen a las 24 horas.
- `reportes_adjuntos.ruta` es un nombre relativo, no una URL ni una ruta absoluta. El archivo vive en `ganesha/adjuntos/`, está ignorado por Git y solo lo sirve `admisha` a funcionarios autenticados.
- `reportes_adjuntos.descripcion_ia` es la única copia de la descripción generada por visión. No se escribe en `reportes.descripcion`, no se incluye en `Datos` ni en la respuesta pública del chat.
- Los documentos de identidad se rechazan siempre (`contiene_documento = TRUE`), se marca `estado = 'rechazada'`, se guarda un motivo controlado y se borra el archivo. Las fotos vinculadas no se pueden eliminar desde `DELETE /api/adjuntos/imagen/{token}`.

---

## 7. Frontend ciudadano (`ganesha/`)

El chat vive en `ganesha/web/index.html`, `ganesha/web/style.css` y `ganesha/web/script.js`. Se sirve en el puerto 8000 mediante `ganesha/main.py`.

### A. Estado en memoria

| Variable | Tipo | Descripción |
|----------|------|-------------|
| `history` | ARRAY | Historial de mensajes enviado completo en cada petición; inicia con el saludo del asistente |
| `datos` | OBJECT | Estado acumulado del reporte: cédula, nombre, contactos, hechos, contexto, pendientes, intentos y banderas |
| `reporteGuardado` | OBJECT \| NULL | Snapshot final recibido en `reporte_guardado`; alimenta la vista previa y la tarjeta de cierre |
| `reporteSeleccionado` | TEXT \| NULL | Código del reporte activo en el historial lateral |
| `reportesCompletos` | MAP | Snapshots completos de los reportes generados en esta sesión; se pierden al recargar |
| `sesionCuenta` | OBJECT \| NULL | Token y datos del ciudadano autenticado; se guarda en `localStorage` |
| `reportesCuenta` | ARRAY | Reportes cargados desde `/api/cuenta/reportes` cuando hay sesión |
| `cargandoCuenta` | BOOLEAN | Indica que el historial de la cuenta está cargando |
| `busy` | BOOLEAN | Bloquea envío, limpieza y cambio de modelo mientras hay una petición en vuelo |
| `avisoTimer` | TIMER | Controla la desaparición del aviso de éxito a los 3 segundos |
| `mapaCard` | ELEMENT \| NULL | Tarjeta de ubicación creada dinámicamente cuando `requiere_ubicacion = true` |
| `mapa` | OBJECT \| NULL | Instancia de Leaflet de la tarjeta de ubicación |
| `marcador` | OBJECT \| NULL | Marcador del punto elegido por el usuario |
| `audioStream` | MEDIASTREAM \| NULL | Flujo del micrófono; se detiene siempre al terminar o cancelar |
| `audioRecorder` | MEDIARECORDER \| NULL | Grabador activo |
| `audioChunks` | ARRAY | Fragmentos Blob de la grabación |
| `audioTimer` / `audioInicio` | TIMER / NUMBER | Contador y marca de inicio de la grabación |
| `audioCancelado` | BOOLEAN | Indica que la grabación se descartó |
| `audioTranscribiendo` | BOOLEAN | Bloquea el micrófono y el envío mientras se transcribe |
| `audioMime` | TEXT | Formato elegido con `MediaRecorder.isTypeSupported` |
| `fotoToken` | TEXT \| NULL | Token temporal de la foto; se envía como `adjunto` en cada turno hasta guardar o quitar |
| `fotoSubiendo` | BOOLEAN | Bloquea el envío mientras se sube y normaliza la foto |
| `fotoVinculada` | BOOLEAN | Indica que la foto ya quedó asociada al reporte |
| `fotoStream` | MEDIASTREAM \| NULL | Flujo de la cámara del diálogo; se detiene al cerrar o cancelar |
| `fotoObjectUrl` | TEXT \| NULL | URL local de la miniatura; se revoca al quitar o reiniciar |

`datosVacios()` devuelve el estado inicial:

```js
{
  cedula: null, nombre: null, telefono: null, correo: null,
  categoria: null, subcategoria: null, ubicacion: null,
  afectados: null, desde_cuando: null, grupos_vulnerables: null,
  bloqueo: null, solicitud: null, riesgo: null, urgencia: null,
  descripcion: null, latitud: null, longitud: null,
  hechos: [], pregunta_pendiente: null, campos_preguntados: [],
  intentos: {}, intencion: null, emergencia: false,
  fuera_de_alcance: false, multiples_problemas: false,
  otros_confirmado: false, alerta_seguridad: false,
  confirmado: false, confianza_clasificacion: null,
  requiere_aclaracion: false, estado_flujo: null
}
```

### B. Comportamiento

1. **Saludo inicial:** invita a describir el problema con palabras; no pide categoría, urgencia ni nombre de entrada.
2. **Envío:** al enviar, se añade el mensaje del usuario a `history`, se pinta su burbuja y aparece `"Pensando..."`.
3. **Petición:** `fetch("/chat")` envía `{ model, messages, datos, evento, adjunto }`. `evento="ubicacion_confirmada"` se usa al confirmar el mapa; si se envía una foto sin texto, se usa `evento="foto_adjunta"` para que no se trate como respuesta. `adjunto` lleva el token temporal de la foto si existe.
4. **Éxito:** actualiza `datos`, reemplaza la burbuja temporal por la respuesta y muestra `modelo · N s`. Actualiza la barra de progreso y la vista previa. Si `requiere_ubicacion` es `true`, inserta la tarjeta de ubicación. Si `guardado` es `true`, muestra `✓ Reporte #N registrado`, retira la tarjeta, inserta una tarjeta visible con el `codigo_seguimiento`, guarda el resumen en el historial lateral, muestra el reporte completo en la vista previa y despliega automáticamente los paneles laterales (historial y vista previa) para que el ciudadano descubra la función.
5. **Error:** elimina las burbujas temporales, revierte `history`, devuelve el texto al input y muestra una burbuja roja.
6. **Nuevo reporte:** reinicia `history`, `datos`, mensajes, aviso y mapa sin borrar el historial de reportes.
7. **Barra de progreso:** solo una barra fina encima del input; calcula 11 campos ciudadanos y avanza al completarse. Al guardar pasa a 100 % y muestra “Tu reporte ha sido registrado.”.
8. **Vista previa:** panel derecho con el reporte en borrador o generado: categoría, subcategoría, urgencia, descripción, ubicación, coordenadas, código y datos del ciudadano. En el historial resumido no se muestran datos personales.
9. **Historial:** columna izquierda con los reportes del ciudadano. Sin sesión usa `localStorage` (`ganesha_reportes_v1`) solo con código, categoría, subcategoría, urgencia y fecha. Con sesión consulta `GET /api/cuenta/reportes` y muestra los reportes de la cuenta.
10. **Crear cuenta:** después de guardar un reporte, si no hay sesión, aparece una invitación para crear una cuenta con la cédula ya registrada y una contraseña de al menos 8 caracteres. El modal de `Ingresar` también permite cambiar a **Crear cuenta**. El nombre y el correo se reutilizan del reporte/ciudadano; no se vuelven a pedir.
11. **Iniciar sesión:** el área de usuario del header permite entrar con cédula y contraseña; el token se guarda en `localStorage` y se valida contra `X-Cuenta-Token`. Al iniciar sesión se cargan los reportes de la cuenta.
12. **Tarjeta de ubicación:** se inserta debajo del mensaje cuando `requiere_ubicacion = true`; incluye buscador, mapa, GPS y confirmación.
13. **Buscador:** consulta Nominatim con `q=<texto>, Riobamba, Ecuador`, `viewbox` de Riobamba y hasta 5 resultados.
14. **Mapa:** el ciudadano toca el punto exacto; `datos.latitud` y `datos.longitud` se actualizan.
15. **Botón 📍:** usa `navigator.geolocation`; si no hay dirección, el backend obtiene una etiqueta con geocodificación inversa.
16. **Confirmar ubicación:** envía `evento="ubicacion_confirmada"` con el texto “Ya marqué el punto en el mapa.”; el backend lo trata como evento, no como relato.
17. **Paneles laterales:** dos iconos flotantes en las esquinas del workspace ocultan o muestran el historial y la vista previa. El chat conserva su ancho y posición central; por debajo de 980 px los paneles se abren como laterales deslizantes.
18. **Nota de voz:** el botón 🎙️ pide consentimiento la primera vez y guarda la aceptación en `sessionStorage` (`ganesha_audio_consent_v1`). Si el navegador no tiene `MediaRecorder`, no hay `getUserMedia` o el contexto no es seguro, el botón queda deshabilitado con un tooltip que exige HTTPS/localhost.
19. **Grabación:** usa `getUserMedia` + `MediaRecorder` con el primer formato soportado entre WebM/Opus, OGG/Opus y MP4. Muestra “Grabando…”, punto rojo y contador `00:12 / 01:00`; se detiene sola a los 60 s y ofrece **Detener** y **Cancelar**.
20. **Transcripción:** al detener, envía el Blob a `POST /api/adjuntos/audio` con `AbortController` de 60 s, muestra “Transcribiendo…”, coloca el texto al final del input y le da foco. **Nunca se envía automáticamente**; si el input tenía texto, lo conserva y agrega la transcripción.
21. **Errores de audio:** permiso denegado, micrófono inexistente, formato no soportado, falta de voz, límite de 10 audios/hora, servicio no disponible o timeout se muestran como aviso amable. `Nuevo reporte` cancela la grabación y libera el micrófono.
22. **Foto:** el botón de cámara abre un diálogo con vista en vivo (`getUserMedia`, cámara trasera si existe), opción **Elegir archivo** y texto de privacidad. Si la cámara falla, el archivo sigue disponible.
23. **Subida:** la captura se dibuja en un canvas, se reduce a 1600 px y se envía a `POST /api/adjuntos/imagen` con `AbortController` de 60 s. Mientras sube, se muestra la miniatura y se bloquea el envío.
24. **Estado de la foto:** el chat devuelve `adjunto` con estado `temporal`, `aceptada`, `rechazada` o `vinculada`; el frontend solo muestra ese estado y el motivo de rechazo. Nunca muestra la descripción de la IA. Si se rechaza, se borra el token y el ciudadano puede seguir sin foto. **Enviar solo la foto** usa `evento="foto_adjunta"`: no responde la pregunta pendiente, no completa ni sobrescribe `nombre`, `ubicacion`, `afectados` u otros campos, y mantiene la pregunta activa.
25. **Reemplazo y limpieza:** al elegir otra foto se elimina el temporal anterior con `DELETE /api/adjuntos/imagen/{token}`. `Quitar foto` hace lo mismo; una foto ya vinculada no se borra. `Nuevo reporte` limpia la foto y el servidor elimina el temporal.
26. **Privacidad de la foto:** el diálogo advierte que no se incluyan documentos de identidad, placas legibles, rostros ni datos de terceros. El backend rechaza siempre documentos de identidad y contenido inapropiado.
27. **Errores de foto:** formato, tamaño, límite por IP, cámara denegada, timeout o visión no disponible se muestran como aviso; el reporte puede completarse sin foto.

### C. Detalles de interfaz

| Elemento | Comportamiento |
|----------|----------------|
| Modelo fijo | El frontend usa `qwen2.5:3b`; no muestra selector de modelo |
| Botón `Enviar` | Se deshabilita mientras `busy` es `true` |
| Buscador de direcciones | Consulta Nominatim limitado a Riobamba y muestra hasta 5 resultados |
| Resultados de búsqueda | Al hacer clic en uno, coloca el marcador y centra el mapa en ese punto |
| Mapa Leaflet | El usuario toca el punto exacto del problema; se coloca un marcador azul |
| Botón 📍 | Solicita la ubicación GPS del navegador y coloca el marcador |
| Botón `✓ Confirmar ubicación` | Envía el evento `ubicacion_confirmada` al chat |
| Botón `Nuevo reporte` | Reinicia la conversación, el estado y el mapa; conserva el historial lateral |
| Barra de progreso | Solo una barra fina sobre el input; al 100 % muestra “Tu reporte ha sido registrado.” |
| Historial lateral | Reportes locales o de la cuenta; los resúmenes locales no guardan datos personales |
| Vista previa | Panel derecho con el reporte en borrador o generado y botón para copiar el código |
| Cuenta ciudadana | Área de usuario en el header: ingresar, nombre del ciudadano y salir; invitación después de guardar |
| Código de seguimiento | Tarjeta posterior al cierre con el código, indicación de guardarlo y botón `Copiar` |
| Avisos | Icono `✓` solo para éxito; `!` para errores o advertencias |
| Burbujas | `textContent` en lugar de `innerHTML` para evitar inyección de HTML |
| Responsive | Tres columnas en escritorio; historial y vista previa como paneles laterales por debajo de 980 px |
| Botón 🎙️ | Graba una nota de voz; `aria-label`, `aria-pressed` y deshabilitado si falta HTTPS/soporte o si el chat está ocupado |
| Estado de audio | Punto rojo, contador `00:00 / 01:00`, “Grabando…”, “Transcribiendo…”, Detener y Cancelar |
| Consentimiento de audio | Modal con el texto aprobado, casilla “He leído y acepto” y botones “Acepto y grabar” / “Cancelar” |
| Botón de cámara | Abre el diálogo de foto; `aria-label`, título y deshabilitado si el chat está ocupado o el reporte ya se guardó |
| Diálogo de foto | Video en vivo, `Tomar foto`, `Elegir archivo`, `Cancelar`, texto de privacidad y estado de cámara con `aria-live` |
| Miniatura de foto | Barra sobre el composer con imagen local, estado (“Foto lista”, “Foto aceptada”, “Foto no utilizada”) y botón para quitar |
| Evidencia en vista previa | Si la foto quedó vinculada, la vista previa muestra la miniatura con el rótulo “Foto adjunta”; no muestra la descripción de la IA |
| Iconos | Font Awesome 7.3.1 desde cdnjs; sin emojis; todo botón de solo icono lleva `aria-label` |
| Accesibilidad | `aria-live="polite"` en mensajes, avisos y estado de audio; `aria-label` en la barra de progreso, paneles y micrófono |

> [!NOTE]
> La conversación **no se persiste** en el navegador: al recargar la página se pierde el historial de mensajes y los datos en curso. Sin sesión, el historial lateral solo conserva un resumen no sensible de los reportes generados (código, categoría, subcategoría, urgencia y fecha). Con sesión, los reportes se consultan desde PostgreSQL con el token de cuenta. La persistencia real está en PostgreSQL: `ciudadanos` y `reportes`. El geoportal y el dashboard del puerto 8001 y el portal público del puerto 8002 consultan las mismas tablas. La aceptación del consentimiento de audio se guarda en `sessionStorage` (`ganesha_audio_consent_v1`) y se pierde al cerrar la pestaña; el audio nunca se persiste. La foto sí se guarda en `ganesha/adjuntos/` mientras el reporte está en curso o queda vinculado; los temporales vencen a las 24 horas y los rechazados se borran de inmediato.

---

## 8. Reglas de Negocio y Heurísticas

1. **La IA extrae; el backend decide:** Ollama devuelve hechos, contexto y una propuesta de categoría/subcategoría. El backend valida, clasifica con respaldo local, calcula urgencia, redacta la descripción y decide si guarda.
2. **Nunca se piden campos técnicos:** el chat no pregunta categoría, subcategoría, urgencia ni nivel de riesgo. Si no puede clasificar, pregunta por el hecho concreto o pide confirmación de “Otros”.
3. **Cédula y nombre obligatorios:** la cédula se valida módulo 10 (provincia 01-24, tercer dígito &lt; 6, verificador) y el nombre debe tener al menos nombre y apellido. Teléfono y correo son opcionales, pero el chat pide uno de ellos una vez y acepta “no”. Si el ciudadano se niega a dar cédula o nombre, se explica y no se guarda.
4. **Reutilización por cédula:** `guardar_reporte()` busca primero `ciudadanos.cedula`; si existe, reutiliza el registro y completa contactos faltantes. Si no, crea el ciudadano.
5. **Catálogo cerrado:** la subcategoría debe existir y pertenecer a la categoría. `resolver_subcategoria()` acepta sinónimos, rechaza inventos y bloquea “Otros” sin `otros_confirmado`.
6. **“Otros” como último recurso:** solo si no es emergencia ni fuera de alcance, el problema es municipal, hubo al menos una aclaración, ninguna subcategoría encaja y el ciudadano confirma.
7. **Urgencia solo backend:** base de la subcategoría; peligro inmediato = `alta`; personas vulnerables, varios afectados o bloqueo = al menos `media`; la base nunca se rebaja. `no_determinado` aplica piso `media` tras dos “no sé”.
8. **Emergencias:** asalto, heridos, violencia, incendio, gas o persona atrapada → 911, sin clasificar, sin mapa y sin INSERT. Cable de alta tensión caído → alerta 911 y registro con urgencia alta.
9. **Fuera de alcance:** deudas, trámites, salud, justicia o denuncias personales no se registran; se explica el alcance.
10. **Una pregunta por turno:** `siguiente_pregunta()` usa `pregunta_pendiente`, `campos_preguntados` e `intentos`; no repite campos resueltos. Tras dos “no sé” en contexto registra `no precisado` (riesgo `no_determinado`) y sigue.
11. **Descripción oficial:** `redactar_descripcion()` usa tercera persona, hechos fusionados, fecha de inicio absoluta, afectados, vulnerables, peligro, bloqueo, solicitud, fecha del reporte y coordenadas. No usa “hace X días” como única referencia.
12. **Confirmación selectiva:** solo ante baja confianza, ambigüedad u “Otros”. En casos claros se guarda y confirma en el mismo turno.
13. **Cierre veraz:** se informa el número de reporte, se muestra el `codigo_seguimiento` y se indica guardarlo para consultarlo en `viewesha`. No se promete contacto si no hay teléfono/correo ni notificaciones que el sistema no implementa.
14. **Anti-repetición:** `validar_respuesta()` exige una pregunta, prohíbe términos técnicos, promesas falsas, respuestas largas, inicio con “Entiendo” y alta similitud con el último mensaje del ciudadano. Si falla, se usa la pregunta determinista.
15. **Persistencia transaccional:** `guardar_reporte()` reutiliza/crea ciudadano e inserta el reporte en `conn.transaction()` con parámetros `%s`. El reporte nace con `estado = 'pendiente'`, `funcionario_id = NULL`, `creado_en = NOW()` y un `codigo_seguimiento` único generado con `secrets`. El `id` numérico queda para uso interno.
16. **Sin historial en el alta:** el chat no escribe en `historial_estados` porque `funcionario_id` es `NOT NULL`.
17. **Privacidad pública:** `viewesha` solo lee y nunca devuelve cédula, nombre, contactos, ids numéricos, funcionario ni descripción completa en el panel. La consulta por código + últimos 4 de cédula sí muestra la descripción solo al dueño del reporte.
18. **Cuenta ciudadana opcional:** después de guardar se ofrece crear una cuenta con la cédula ya registrada y una contraseña. Se almacena PBKDF2-SHA256 con sal; el login devuelve un token en memoria que permite consultar solo los reportes del propio ciudadano.
19. **Audio no persistente y transcripción editable:** la nota de voz se transcribe en local, el archivo de audio se elimina siempre y solo se conserva el texto que el ciudadano decide enviar. La transcripción se agrega al input, nunca se envía sola y puede corregirse. La ubicación no depende del texto de la dirección: el punto se marca en el mapa o se obtiene con GPS activo.
20. **Una sola foto por reporte:** el índice único parcial impide más de una evidencia vinculada. La foto es opcional; si se rechaza o la visión no está disponible, el reporte se guarda sin ella.
21. **Documentos de identidad siempre rechazados:** aunque el modelo diga que la imagen es relacionada, `contiene_documento = TRUE` obliga a rechazarla, borrar el archivo y no vincularla. También se rechazan contenido inapropiado e imágenes no relacionadas.
22. **La IA describe, el backend decide:** `probabilidad_relacion` es informativa y no está calibrada; la aceptación usa reglas deterministas (`relacionada`, `contiene_documento`, `contenido_inapropiado`). La descripción de visión no reemplaza la descripción ciudadana.
23. **Descripción de visión solo en admisha:** `descripcion_ia` vive en `reportes_adjuntos` y solo la devuelve el detalle administrativo autenticado. No se copia a `reportes.descripcion`, no viaja en `Datos` ni se muestra en el chat o en `viewesha`.
24. **Reintento de cédula y nombre:** un intento inválido no cancela el reporte. Al alcanzar el límite, el contador se reinicia y el chat vuelve a pedir el dato; una cédula válida escrita después de una cancelación antigua reabre el flujo. `cedula_en_texto()` extrae solo secuencias de exactamente 10 dígitos y las valida con módulo 10. La cancelación definitiva queda para descripciones que no aportan información tras varios intentos.

---

## 9. Instalación y Guía de Uso

### A. Requisitos previos

| Requisito | Versión / Nota |
|-----------|----------------|
| Python | 3.10 o superior (el código usa `str \| None` y `list[...]`) |
| PostgreSQL | 13 o superior, con una base de datos llamada `ganesha` |
| Ollama | 0.40.18 o superior (versión validada en el análisis); instalado y en ejecución en `http://127.0.0.1:11434` |
| Modelo de texto | `qwen2.5:3b` descargado (**obligatorio**); el frontend no ofrece otros modelos |
| Modelo de visión | `qwen3-vl:2b-instruct` descargado para la foto opcional; sin él, el chat sigue funcionando sin foto y avisa |
| Pillow | `Pillow==12.3.0`; misma versión en GANESHA y en la entrega; compatible con Python 3.10-3.12 |
| Internet | Necesario para cargar los mapas y gráficos (Leaflet/OpenStreetMap, heat, Chart.js y, en dashboard y portal público, html2canvas/jsPDF para exportar) del chat, geoportal, dashboard y portal público; la geocodificación inversa es opcional |

#### Características mínimas y recomendadas del servidor

> [!IMPORTANT]
> Las cifras marcadas como **estimado** provienen del análisis de factibilidad; las marcadas como **medido Fase 0** se obtuvieron en un equipo de pruebas con RTX 2050 de 4 GB, Ryzen 5 7535HS y 7,21 GB de RAM. No sustituyen una prueba de carga en el servidor definitivo. La GPU es **opcional para texto y audio**, pero **muy recomendada para imágenes interactivas**: en CPU-only el análisis de una foto tarda decenas de segundos.

| Recurso | Mínimo | Recomendado | Observaciones |
|---------|--------|-------------|---------------|
| **RAM** | **8 GB (estimado)** | **16 GB** | 8 GB alcanza para texto + audio y para imágenes cargando los modelos por turnos; 16 GB evita swap y deja margen para PostgreSQL, el sistema operativo y varios funcionarios. Para uso concurrente intensivo, 32 GB. |
| **CPU** | **4 vCPU x86-64 con AVX2 (estimado)** | **6–8 vCPU** | `faster-whisper`/CTranslate2 y Ollama se benefician de AVX2. En CPU-only la latencia de imágenes es alta: **81–145 s por foto (medido Fase 0)**, no apta para uso interactivo. |
| **GPU** | **No obligatoria para texto/audio; recomendada para imágenes** | **NVIDIA 8 GB VRAM** | Con 4 GB se carga un modelo a la vez (`qwen2.5:3b` o `qwen3-vl:2b-instruct`) y hay que intercambiarlos; con 8 GB se pueden mantener ambos cargados y evitar la recarga. Sin GPU, texto y audio funcionan; las imágenes quedan para proceso por lotes o uso no interactivo. |
| **Disco** | **20 GB libres (estimado)** | **50 GB SSD** | Modelos: `qwen2.5:3b` 1,9 GB + `qwen3-vl:2b-instruct` 1,9 GB + `faster-whisper small` ~0,5 GB. Sumar PostgreSQL, adjuntos (una imagen vinculada por reporte, retención de 90 días tras el cierre) y respaldos. |
| **Sistema operativo** | **Linux 64-bit o Windows Server 64-bit** | **Ubuntu 22.04/24.04 LTS** | Ollama, Python 3.10+, PostgreSQL 13+ y CTranslate2 tienen soporte para ambos. Linux simplifica el despliegue como servicio y el uso de un proxy TLS. |
| **HTTPS** | **Obligatorio en producción** | **Dominio con certificado TLS válido** | `getUserMedia` (micrófono) exige contexto seguro. En desarrollo se usa `http://127.0.0.1:8000`; nunca se debe publicar el chat con HTTP. |
| **Python** | 3.10+ | **3.12** | `faster-whisper` 1.2.1 y CTranslate2 4.9.1 tienen wheels para Windows/Linux. **Fijar `av==16.1.0`**: `av` 19.0.2 rompe `faster-whisper` 1.2.1 con `metadata_errors`. |
| **PostgreSQL** | 13+ | **16+** | Base `ganesha`; respaldos periódicos y políticas de retención. |
| **Ollama** | 0.40.18+ | Última estable | Se usa para `qwen2.5:3b` y `qwen3-vl:2b-instruct`. La transcripción de audio usa `faster-whisper`, no Ollama. |
| **Internet** | Solo para provisión y mapas | — | Descargar los modelos una vez; después la inferencia es local. El frontend sigue necesitando internet para Leaflet/OpenStreetMap y Chart.js por CDN. |

**Latencia por turno (medido Fase 0 en el equipo de pruebas; servidor por verificar):**

| Escenario | Texto | Imagen | Audio de 19–26 s |
|-----------|------:|-------:|-----------------:|
| CPU-only, 8 GB | 10–25 s (estimado) | **81–145 s (medido)** | **6,1–6,3 s (medido)** |
| GPU 4 GB, 8 GB RAM | 5–20 s (estimado) | **18–24 s en caliente; 146 s en frío (medido)** | **2,1–3,5 s + 5 s de carga (medido)** |
| GPU 8 GB, 16 GB RAM | 3–10 s (estimado) | 3–8 s (estimado) | 2–4 s (estimado) |

> [!NOTE]
> Medición de visión del 2 de diciembre de 2026 con `qwen3-vl:2b-instruct`: **GPU 4 GB: 7/7 aciertos**, primer turno **146 s** (53 s de carga + 73 s de evaluación del prompt), turnos siguientes **18–24 s**; **CPU-only: 6/7 aciertos**, **81–145 s** por foto. El primer turno incluye carga y compilación de kernels; con 8 GB de VRAM y los modelos precargados se evita el intercambio.
>
> Medición de audio con `faster-whisper small` sobre dos Opus de WhatsApp convertidos a WAV 16 kHz mono: **CPU 6,06 s y 6,32 s** (RTF 0,32 y 0,25); **GPU 3,46 s y 2,12 s** (RTF 0,18 y 0,08), más **4,97 s** de carga del modelo. La GPU de audio requiere **CUDA 12 + cuBLAS + cuDNN 9**; sin `cublas64_12.dll` la inferencia falla y debe usarse CPU. Las cifras de texto siguen siendo estimadas. No deben usarse como SLA.

> [!IMPORTANT]
> Para habilitar imágenes en el chat con una experiencia aceptable, el servidor debe tener **GPU** o aceptar latencias de más de un minuto por foto. La configuración recomendada es **8 GB de VRAM** para mantener `qwen2.5:3b` y `qwen3-vl:2b-instruct` cargados; con 4 GB hay que intercambiarlos y el primer análisis tras el cambio es mucho más lento.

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

# Fase 1: incluye faster-whisper, CTranslate2, PyAV y python-multipart.
# Fase 2: incluye Pillow==12.3.0 para validar y normalizar la foto.
# Los modelos "small" y de visión se descargan en el primer uso; para
# producción se recomienda predescargarlos.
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
    id             SERIAL PRIMARY KEY,
    ciudadano_id   INTEGER NOT NULL REFERENCES ciudadanos(id),
    funcionario_id INTEGER REFERENCES funcionarios(id),
    subcategoria_id INTEGER NOT NULL REFERENCES subcategorias(id),
    codigo_seguimiento VARCHAR(16) NOT NULL UNIQUE
                    CHECK (codigo_seguimiento ~ '^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$'),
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
```

> [!NOTE]
> La base aplicada incluye las 10 categorías y 55 subcategorías de referencia de la sección 6.3. Si se recrea la base desde cero, hay que cargar ese seed; sin subcategorías no se pueden crear reportes.

> [!TIP]
> El DDL completo está versionado en `db/schema.sql`. Para bases existentes, `db/migracion_urgencia.sql` agrega `subcategorias.urgencia_base`, `db/migracion_cedula.sql` agrega la cédula en dos etapas, `db/migracion_codigo_seguimiento.sql` agrega `reportes.codigo_seguimiento`, `db/migracion_cuenta_ciudadano.sql` agrega `ciudadanos.password_hash` y `db/migracion_adjuntos.sql` crea `reportes_adjuntos` con sus índices. Para pruebas del geoportal, `db/seed_test.sql` carga 3 funcionarios, 8 ciudadanos con cédulas sintéticas válidas y 15 reportes con coordenadas y códigos de seguimiento. Ese archivo es solo para desarrollo y asume una base recién creada.

> [!IMPORTANT]
> Este es el esquema vigente. El backend del chat ya fue migrado: `guardar_reporte()` inserta en `ciudadanos` y `reportes`. El panel administrativo consulta las mismas tablas.

Crear el archivo `.env` en la raíz del proyecto:

```env
DB_PASSWORD=tu_contraseña_de_postgres
```

> [!IMPORTANT]
> `.env` está incluido en `.gitignore` y **nunca** debe subirse al repositorio. El código solo lee `DB_PASSWORD`; el resto de parámetros de conexión (`host`, `port`, `dbname`, `user`) está definido en `DB_CONFIG` dentro de `comun/db.py` y lo usan las tres apps.

### D. Preparar Ollama

**Para la IA local solo se necesita Ollama y un modelo.** No se requiere OpenAI, claves de API, PyTorch, Transformers ni ningún otro runtime de IA.

#### Modelos obligatorios

| Modelo | ¿Obligatorio? | Tamaño aprox. | Uso |
|--------|---------------|---------------|-----|
| `qwen2.5:3b` | **Sí** | ~1.9 GB | Modelo fijo del chat ciudadano (texto) |
| `qwen3-vl:2b-instruct` | **Sí para la foto** | ~1.9 GB | Análisis de una foto por reporte; sin él, el chat sigue sin foto |

```bash
# Verificar que Ollama está instalado
ollama --version

# Iniciar el servicio (si no corre como servicio del sistema)
ollama serve

# En otra terminal, descargar los modelos
ollama pull qwen2.5:3b
ollama pull qwen3-vl:2b-instruct
```

> [!NOTE]
> El proyecto usa salida estructurada (`format` con JSON Schema). Se recomienda **Ollama 0.40.18 o superior**; es la versión validada en la Fase 0.

#### Otros modelos para llamadas directas a la API

El frontend ciudadano usa siempre `qwen2.5:3b`. La API acepta un `model` distinto si se invoca directamente, pero esos modelos no se ofrecen en la interfaz:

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
> Si se invoca la API con un modelo que no está descargado, Ollama devuelve un error de modelo no encontrado y el backend responde `502`. Para el funcionamiento del frontend basta con `qwen2.5:3b`.

#### Requisitos de hardware

| Modelo | RAM recomendada | Nota |
|--------|-----------------|------|
| `qwen2.5:3b` | 8 GB en total (el modelo ocupa ~2-3 GB) | Funciona sin GPU; con GPU es más rápido |
| `qwen2.5:1.5b` | 4-6 GB | Más rápido en equipos modestos |
| `llama3.2` | 8 GB | Rendimiento similar a `qwen2.5:3b` |

> [!NOTE]
> La primera respuesta de un modelo puede tardar más porque Ollama debe cargarlo en memoria. Las siguientes suelen ser más rápidas.

#### Transcripción local de audio

La Fase 1 usa `faster-whisper==1.2.1` con `CTranslate2==4.9.1`, `PyAV==16.1.0` y el modelo `small` en CPU (`int8`). No usa Ollama para audio. El modelo se descarga en el primer uso; para un servidor sin internet, predescargarlo y definir `WHISPER_DOWNLOAD_ROOT` con la carpeta de caché. Al iniciar el servidor se precarga en un hilo daemon para evitar los ~17 s del primer audio; `GANESHA_PRELOAD_AUDIO=0` desactiva esa precarga (pruebas).

```bash
# Opcional: forzar una carpeta de caché local del modelo
set WHISPER_DOWNLOAD_ROOT=D:\modelos\whisper
```

> [!IMPORTANT]
> No actualizar `av` a 19.x: `faster-whisper==1.2.1` falla con `metadata_errors`. La versión fijada es `av==16.1.0`.

#### Foto y visión local

La Fase 2 usa `Pillow==12.3.0` para validar y normalizar la foto y `qwen3-vl:2b-instruct` para analizarla. La carpeta `ganesha/adjuntos/` debe existir o poder crearse; está ignorada por Git. En un servidor nuevo:

```bash
# 1. Crear la carpeta local de adjuntos
mkdir ganesha/adjuntos

# 2. Aplicar la migración una sola vez
psql -U postgres -h localhost -d ganesha -f db/migracion_adjuntos.sql

# 3. Verificar que el modelo de visión está descargado
ollama list | grep qwen3-vl
```

La limpieza de temporales vencidos se ejecuta al iniciar y antes de cada subida. Se puede desactivar con `GANESHA_CLEANUP_ADJUNTOS=0` (pruebas o diagnóstico). Las fotos vinculadas no se eliminan automáticamente; la retención de evidencias debe definirse con el municipio.

### E. Ejecutar las aplicaciones

Cada app tiene su propio servidor y puerto:

```bash
# Terminal 1: chat ciudadano (ganesha)
python -m uvicorn ganesha.main:app --reload --port 8000

# Terminal 2: geogestor administrativo (admisha)
python -m uvicorn admisha.admin:app --reload --port 8001

# Terminal 3: portal público de transparencia (viewesha)
python -m uvicorn viewesha.viewesha:app --reload --port 8002
```

Abrir en el navegador:

```
http://127.0.0.1:8000              # chat ciudadano (ganesha)
http://127.0.0.1:8001              # login administrativo (admisha)
http://127.0.0.1:8001/geoportal/   # geoportal y gestión (requiere login)
http://127.0.0.1:8001/dashboard/   # dashboard administrativo (requiere login)
http://127.0.0.1:8002              # portal público de transparencia (viewesha)
http://127.0.0.1:8002/consulta/    # consulta "Mi reporte" por código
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
http://127.0.0.1:8002/docs
```

### F. Uso del chat

1. El chat usa siempre `qwen2.5:3b`; no hay selector de modelo.
2. Describir el problema con palabras: qué pasa y dónde. El chat hará una o dos preguntas de contexto y **nunca** pedirá categoría, subcategoría ni nivel de urgencia. Ejemplo: `Hay un bache grande en la Av. Daniel León Borja frente al Terminal. No hay heridos. Me llamo Ana Pérez y mi cédula es 0100000090.`
3. El panel inferior muestra un resumen natural: nombre/cédula/contacto, problema, ubicación, desde cuándo, afectados, personas vulnerables, peligro y punto marcado.
4. Cuando el chat pida la ubicación, aparecerá una tarjeta. Busca la dirección, toca el mapa o pulsa **📍 Usar mi ubicación**; luego **✓ Confirmar ubicación**.
5. El chat pide cédula y nombre completo si no los tiene. La cédula se valida localmente; si ya existe, se reutiliza el ciudadano. Teléfono y correo son opcionales.
6. Cuando el contexto esté completo, el backend calcula urgencia, redacta la descripción y guarda. Aparecerá `✓ Reporte #N registrado` junto con la tarjeta del código de seguimiento; si hay ambigüedad u “Otros”, pedirá una confirmación breve antes.
7. Guardar el código de seguimiento y usarlo en `http://127.0.0.1:8002/consulta/` junto con los últimos 4 dígitos de la cédula.
8. Usar `Nuevo reporte` para reiniciar conversación, estado y mapa.
9. Opcional: adjuntar una foto con el botón de cámara o **Elegir archivo**. La foto se analiza antes de guardar; si es aceptada, aparece como evidencia en `admisha`. No incluir documentos de identidad, placas legibles ni rostros.

> [!NOTE]
> Si Ollama no está corriendo, el backend responde `503`; si PostgreSQL no está disponible, también. Una emergencia real responde con el 911 y no crea un reporte. El mapa Leaflet necesita internet para los tiles de OpenStreetMap; la geocodificación inversa es opcional. La cédula **no se verifica contra el Registro Civil**.

### G. Prueba rápida con `curl`

```bash
curl -X POST http://127.0.0.1:8000/chat \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"qwen2.5:3b\",\"messages\":[{\"role\":\"user\",\"content\":\"Hay un bache grande en la Av. Daniel Leon Borja. No hay heridos. Me llamo Ana Perez y mi cedula es 0100000090.\"}],\"datos\":{},\"evento\":null}"
```

---

## 10. Configuración y Variables

| Variable / Constante | Ubicación | Valor por defecto | Descripción |
|----------------------|-----------|-------------------|-------------|
| `DB_PASSWORD` | `.env` | — (obligatoria) | Contraseña del usuario `postgres` |
| `DB_CONFIG["host"]` | `comun/db.py` | `localhost` | Host de PostgreSQL |
| `DB_CONFIG["port"]` | `comun/db.py` | `5432` | Puerto de PostgreSQL |
| `DB_CONFIG["dbname"]` | `comun/db.py` | `ganesha` | Nombre de la base de datos |
| `DB_CONFIG["user"]` | `comun/db.py` | `postgres` | Usuario de PostgreSQL |
| `DB_CONFIG["connect_timeout"]` | `comun/db.py` | `5` s | Timeout de conexión a la base de datos |
| `OLLAMA_URL` | `ganesha/main.py` | `http://127.0.0.1:11434/api/chat` | Endpoint de Ollama (IPv4) |
| `WHISPER_MODELO` | `ganesha/main.py` | `small` | Modelo de transcripción local |
| `WHISPER_DEVICE` / `WHISPER_COMPUTE_TYPE` | `ganesha/main.py` | `cpu` / `int8` | Ejecución de faster-whisper |
| `WHISPER_DOWNLOAD_ROOT` | `ganesha/main.py` | `None` | Carpeta opcional de caché; si no se define, usa Hugging Face |
| `GANESHA_PRELOAD_AUDIO` | `ganesha/main.py` | `1` | `0` desactiva la precarga en segundo plano; las pruebas la fijan en `0` |
| `VOCABULARIO_RIOBAMBA` | `ganesha/main.py` | Tupla de términos | Prompt inicial de vocabulario local |
| `AUDIO_MAX_BYTES` | `ganesha/main.py` | `10485760` | Límite de 10 MB |
| `AUDIO_MIN_SEGUNDOS` / `AUDIO_MAX_SEGUNDOS` | `ganesha/main.py` | `1` / `60` | Duración válida |
| `AUDIO_RATE_LIMITE` / `AUDIO_RATE_VENTANA` | `ganesha/main.py` | `10` / `3600` | Rate limit por IP |
| `AUDIO_TEMP_PREFIX` | `ganesha/main.py` | `ganesha-audio-` | Prefijo del temporal eliminado siempre |
| `ADJUNTOS_DIR` | `ganesha/main.py` | `ganesha/adjuntos/` | Carpeta local de fotos normalizadas |
| `VISION_MODELO` / `VISION_TIMEOUT` | `ganesha/main.py` | `qwen3-vl:2b-instruct` / `90` | Modelo y timeout de visión |
| `IMAGEN_MAX_BYTES` / `IMAGEN_MAX_PIXELES` | `ganesha/main.py` | `10485760` / `20000000` | Límites de subida y decodificación |
| `IMAGEN_MAX_LADO` / `IMAGEN_CALIDAD` | `ganesha/main.py` | `1600` / `85` | Reducción y calidad JPEG |
| `IMAGEN_RATE_LIMITE` / `IMAGEN_RATE_VENTANA` | `ganesha/main.py` | `10` / `3600` | Rate limit de fotos por IP |
| `ADJUNTOS_TTL_HORAS` | `ganesha/main.py` | `24` | Vigencia de una foto temporal |
| `GANESHA_CLEANUP_ADJUNTOS` | `ganesha/main.py` | `1` | `0` desactiva la limpieza de temporales vencidos; las pruebas la fijan en `0` |
| `AUDIO_SEMAFORO` | `ganesha/main.py` | `asyncio.Semaphore(1)` | Una transcripción a la vez |
| `NOMINATIM_REVERSE_URL` | `ganesha/main.py` | `https://nominatim.openstreetmap.org/reverse` | Etiqueta textual para un punto GPS (opcional) |
| Buscador de direcciones | `ganesha/web/script.js` | `https://nominatim.openstreetmap.org/search` | Búsqueda de direcciones desde la tarjeta del mapa |
| `viewbox` del buscador | `ganesha/web/script.js` | `-78.75,-1.60,-78.58,-1.75` | Limita los resultados al área de Riobamba |
| `RIOBAMBA_LAT_MIN/MAX` | `ganesha/main.py` | `-1.75` / `-1.60` | Límite de latitud para validar el punto |
| `RIOBAMBA_LON_MIN/MAX` | `ganesha/main.py` | `-78.75` / `-78.58` | Límite de longitud para validar el punto |
| Timeout de Ollama | `ganesha/main.py` | `120` s | Timeout de `httpx.AsyncClient` en ambas llamadas |
| Timeout de geocodificación inversa | `ganesha/main.py` | `12` s | Timeout de Nominatim |
| `temperature` | `ganesha/main.py` | `0` extracción / `0.35` redacción | Determinismo en extracción y variedad controlada en la respuesta |
| `num_predict` | `ganesha/main.py` | `400` extracción / `120` redacción | Límite de generación para evitar respuestas largas |
| `ALFABETO_CODIGO` | `ganesha/main.py` | `ABCDEFGHJKMNPQRSTUVWXYZ23456789` | Alfabeto sin 0/O ni 1/I/L |
| `LARGO_CODIGO` | `ganesha/main.py` | `10` | Caracteres del código público (formato `XXXXX-XXXXX`) |
| Migración de cédula | `db/migracion_cedula.sql` | — | Columna nullable + único + CHECK; la segunda fase `SET NOT NULL` se aplica tras el backfill |
| Migración de código | `db/migracion_codigo_seguimiento.sql` | - | Columna nullable + único, relleno aleatorio y `SET NOT NULL` |
| Migración de cuenta | `db/migracion_cuenta_ciudadano.sql` | - | Agrega `ciudadanos.password_hash` nullable |
| Token de cuenta | `ganesha/main.py` | `8` h | Token en memoria, con renovación por uso |
| Modelo fijo | `ganesha/web/script.js` | `qwen2.5:3b` | Modelo que envía el frontend en cada petición |
| Otros modelos API | `ganesha/main.py` | — | Solo si se invoca `/chat` directamente con otro `model` |
| `WEB_DIR` | `ganesha/main.py`, `admisha/admin.py`, `viewesha/viewesha.py` | `BASE_DIR / "web"` | Carpeta estática de cada app |
| Intervalo WebSocket | `admisha/admin.py` | `3` s | Consulta de reportes nuevos o modificados |
| Límite "Mi reporte" | `viewesha/viewesha.py` | `8` intentos / `600` s | Límite en memoria por IP |
| Puerto ciudadano | `uvicorn ganesha.main:app` | `8000` | Chat y frontend `ganesha/web/` |
| Puerto administrativo | `uvicorn admisha.admin:app` | `8001` | Login, geoportal y dashboard `admisha/web/` |
| Puerto público | `uvicorn viewesha.viewesha:app` | `8002` | Portal público `viewesha/web/` |

---

## 11. Deuda Técnica y Buenas Prácticas

1. **Dependencias parcialmente versionadas:** `requirements.txt` fija `faster-whisper`, `CTranslate2`, `av`, `python-multipart` y `Pillow==12.3.0`; el resto sigue sin versión. Se recomienda anclar también `fastapi`, `psycopg[binary]`, `httpx` y `uvicorn` para reproducibilidad.
2. **Credenciales parcialmente hardcodeadas:** solo la contraseña se lee de `.env`; host, puerto, base de datos y usuario están en el código. Migrar todo a variables de entorno facilitaría despliegues.
3. **Autenticación de demostración:** el chat y `viewesha` son públicos por diseño. La gestión de `admisha` exige `X-Funcionario-Id` y valida que el funcionario exista, pero no hay token firmado: el header puede falsificarse. Es aceptable para uso local, no para exposición pública.
4. **Sin CORS configurado:** cada frontend se sirve desde el mismo origen que su API. Si se separa el frontend, será necesario añadir `CORSMiddleware`.
5. **Rate limiting limitado:** `viewesha` limita los intentos de "Mi reporte" (8 por IP cada 10 minutos, en memoria); audio y foto limitan 10 archivos por IP cada hora, también en memoria; el chat y los endpoints administrativos no tienen límite de peticiones.
6. **Sin logs ni auditoría:** no se registran peticiones ni errores. Las tablas nuevas sí tienen marcas de tiempo (`creado_en`, `cambiado_en`), pero no existe logging de aplicación ni auditoría de accesos.
7. **Sin migraciones ni ORM:** el esquema se creó manualmente y ahora está versionado en `db/schema.sql`; no hay herramienta de migraciones (Alembic/Flyway) ni ORM.
8. **Pruebas automatizadas:** `tests/` usa `unittest` y simula Ollama/PostgreSQL para cubrir clasificación, urgencia, preguntas, emergencias, "Otros", guardado, generación del código de seguimiento y privacidad de `viewesha`. `tests/test_audio.py` cubre tamaño, duración, formato, falta de voz, temporal, rate limit y contrato del endpoint. `tests/test_imagenes.py` cubre normalización con Pillow, límites, rate limit, borrado solo temporal, rechazo de documentos, análisis una sola vez y que `descripcion_ia` no salga del detalle administrativo. `tests/test_viewesha_privacidad.py` verifica las 8 claves de `reportes`, fechas sin hora, coordenadas a 3 decimales, zonas con mínimo 3 reportes y ausencia de campos personales. `tests/test_flujo_chat.py` incluye el reintento de cédula inválida, la recuperación de un flujo cancelado con una cédula válida y que `evento="foto_adjunta"` no cambie `datos.nombre` ni la pregunta pendiente. La suite completa suma **69 pruebas**. La validación manual de los 21 casos está en `INFORME_FINAL.md`; la prueba real con Ollama depende de que el servicio esté corriendo.
9. **Estado duplicado en el cliente:** `history` y `datos` viven solo en memoria; recargar la página pierde todo. Si se requiere continuidad, habría que persistir el estado o la sesión.
10. **Marcador de protocolo:** `mensajes_persona_actual()` corta en cualquier mensaje del asistente que contenga `"Reporte registrado"`, no solo al inicio. Si se cambia el cierre, debe conservarse esa subcadena o actualizarse el frontend y el backend a la vez.
11. **Latencia de dos llamadas:** cada turno puede hacer una extracción y una redacción. Si la redacción no cumple las validaciones, se usa la pregunta determinista y no se duplica la espera con una tercera llamada.
12. **Deduplicación por cédula:** se reutiliza el ciudadano por `cedula` única. Teléfono y correo no son únicos y pueden repetirse entre ciudadanos; no se normaliza el formato internacional ni se verifica que el contacto exista.
13. **Cédula no verificada externamente:** el algoritmo módulo 10 detecta errores de formato/verificador, pero **no confirma que la cédula exista ni que pertenezca a quien la escribe**. No se consulta el Registro Civil ni ninguna base externa.
14. **Dependencia del catálogo:** cada petición carga las 65 filas de categorías/subcategorías. Si el catálogo está vacío, el chat responde `503`; si se agregan o renombran subcategorías, el comportamiento cambia sin caché intermedia.
15. **Login demo con MD5:** el panel administrativo compara `md5(password)` y guarda la sesión en `localStorage`. Es aceptable para el prototipo, pero no para producción. Migrar a bcrypt/Argon2 y sesión HttpOnly.
16. **WebSocket por consulta periódica:** el backend del geoportal consulta la base cada 3 segundos y envía un snapshot cuando cambia la huella de `id/estado/funcionario/historial`. Detecta inserts y cambios de estado, pero no escala como LISTEN/NOTIFY ni como eventos push.
17. **WebSocket sin autenticación:** `/ws/reportes` no valida sesión; cualquier cliente que conozca la URL puede escuchar los reportes. Es aceptable en local, no en exposición pública.
18. **Gestión administrativa acotada:** el geoportal permite que el funcionario autenticado tome reportes sin responsable y cambie el estado solo si es el responsable, con transiciones válidas e historial; no crear, editar ni borrar reportes. El login MD5 + `localStorage` sigue siendo de demostración.
19. **Dependencia de CDN:** chat, geoportal, dashboard y portal público cargan Leaflet/OpenStreetMap; `ganesha`, `admisha` y ahora `viewesha` (incluida `/consulta/`) cargan Font Awesome 7.3.1 desde cdnjs; `viewesha` y `admisha` usan Leaflet.heat y Chart.js; dashboard y portal público cargan además html2canvas y jsPDF para exportar PDF/PNG. Sin internet no se ven mapas ni gráficos y la exportación no está disponible. El buscador consulta Nominatim desde el navegador (CORS abierto y máximo 1 petición/segundo); si falla, se puede tocar el mapa o usar GPS.
20. **Geocodificación inversa opcional:** si el usuario marca el mapa pero no escribe una dirección, el backend intenta obtener una etiqueta textual con Nominatim. Si falla, usa `Ubicación GPS (lat, lon)`. El punto del mapa sigue siendo el que eligió el usuario.
21. **`urgencia_base` es una decisión de negocio:** los 15/24/16 valores asignados son una propuesta inicial. Deben revisarse con el municipio y ajustarse en `subcategorias.urgencia_base` sin tocar el código.
22. **Consulta pública por código + 4 dígitos:** el código es aleatorio y único, pero los últimos 4 dígitos de la cédula son un segundo factor débil. El límite por IP es en memoria y se reinicia al reiniciar el proceso o al usar varios workers.
23. **Historial del chat sin sesión:** guarda en `localStorage` solo un resumen no sensible de los reportes (código, categoría, subcategoría, urgencia y fecha). Con cuenta, el historial se consulta desde PostgreSQL y el detalle completo vive en la respuesta autenticada.
24. **Cuenta ciudadana de prototipo:** las contraseñas usan PBKDF2-SHA256 y el token es aleatorio, pero se guarda en memoria y el frontend lo conserva en `localStorage`. Al reiniciar el backend se pierden las sesiones; no hay recuperación de contraseña, verificación de correo ni cookies HttpOnly. No usar tal cual en producción.
25. **Probabilidad de visión no calibrada:** en la Fase 0, `qwen3-vl:2b-instruct` devolvió 0,95 para imágenes relacionadas, 0,85 para una mascota no relacionada y 0,50 para un paisaje no relacionado. `probabilidad_relacion` se guarda como referencia, pero la aceptación usa reglas deterministas (`relacionada`, `contiene_documento`, `contenido_inapropiado`); debe calibrarse con un conjunto etiquetado antes de usarla como umbral.
26. **Rate limit de audio en memoria:** `AUDIO_INTENTOS` limita 10 audios por IP cada hora, pero se reinicia al reiniciar el proceso, no se comparte entre workers y usa `request.client.host` (puede ser la IP del proxy). Para producción, moverlo a Redis o a la base y confiar en el proxy para la IP real.
27. **Precisión del STT con nombres de calles:** en la Fase 0, `faster-whisper small` transcribió correctamente el problema general, pero confundió nombres propios y calles. La transcripción es editable y la ubicación se marca en el mapa o con GPS activo, por lo que el error de dirección no bloquea el reporte; aun así, conviene ampliar `VOCABULARIO_RIOBAMBA` solo con nombres validados por el municipio.
28. **Rate limit de foto en memoria:** `IMAGEN_INTENTOS` limita 10 fotos por IP cada hora con las mismas limitaciones que el audio; moverlo a Redis o a la base para producción.
29. **Retención de evidencias:** los temporales vencen a las 24 horas y los rechazados se borran de inmediato, pero las fotos vinculadas no tienen purga automática. El municipio debe definir cuánto tiempo conservar la evidencia y si se elimina al cerrar el reporte; el disco puede crecer sin límite.
30. **Visión en CPU:** el análisis puede tardar 81-145 s por foto y el semáforo de visión permite una inferencia a la vez. Para uso interactivo se recomienda GPU; sin ella, el chat avisa y permite continuar sin foto.

---

## 12. Panel administrativo (`admisha`)

### A. Estructura y puertos

| Componente | Archivos | URL |
|------------|----------|-----|
| Login administrativo | `admisha/web/index.html`, `style.css`, `script.js` | `http://localhost:8001/` |
| Geoportal | `admisha/web/geoportal/` | `http://localhost:8001/geoportal/` |
| Dashboard | `admisha/web/dashboard/` | `http://localhost:8001/dashboard/` |
| Gestión de reportes | `admisha/web/gestion/` | `http://localhost:8001/gestion/` |
| Ciudadanos | `admisha/web/ciudadanos/` | `http://localhost:8001/ciudadanos/` |
| Header compartido | `admisha/web/header/header.js`, `header.css` | Insertado en geoportal, dashboard, gestión y ciudadanos |
| Backend administrativo | `admisha/admin.py` | `http://localhost:8001` |

> [!NOTE]
> **Header compartido:** `admisha/web/header/header.js` inserta el encabezado en `<header id="app-header" data-active="...">` de geoportal, dashboard, gestión y ciudadanos. Las rutas viven en un único array `RUTAS`; el orden actual es Geoportal, Gestión, Ciudadanos y Dashboard, y el ítem activo recibe `aria-current="page"`. El mismo script lee `localStorage('ganesha_admin')`, redirige a `/` si no hay funcionario y expone `window.GaneshaSesion` con `funcionario`, `headers(extra)` (añade `X-Funcionario-Id`) y `logout()`. `header.css` concentra los estilos, los blobs, la rotación del isotipo y `prefers-reduced-motion`; en anchos ≤1180 px la navegación pasa a una segunda fila y permanece visible. El login (`admisha/web/index.html`) no usa este header.

El chat ciudadano (`ganesha/`) se ejecuta en el puerto 8000 con `ganesha/main.py`; el panel administrativo en el 8001 con `admisha/admin.py`; el portal público en el 8002 con `viewesha/viewesha.py`.

### B. Login de demostración

- `POST /api/login` recibe `{ correo, password }`.
- Consulta `funcionarios` y compara `password_hash = md5(password)`.
- Devuelve `{ ok: true, funcionario: { id, nombre, correo } }`.
- El navegador guarda el funcionario en `localStorage` (`ganesha_admin`) y redirige a `/geoportal/`.
- La protección de `/geoportal/`, `/dashboard/`, `/gestion/` y `/ciudadanos/` es del lado del cliente. Es una autenticación de demostración; no usar MD5 ni este esquema de sesión en producción.
- Los endpoints de `/api/admin/*` exigen el header `X-Funcionario-Id` y verifican que el funcionario exista. No hay token firmado: el header es falsificable.
- Credenciales de prueba: `maria.guaman@prueba.test` / `prueba123`.

### C. WebSocket de reportes en vivo

- `WS /ws/reportes` envía un mensaje inicial con todos los reportes.
- Después consulta la base cada 3 segundos y compara una huella de `id`, `estado`, `funcionario_id` y último `historial_estados`.
- Cuando hay cambios envía `{ tipo: "actualizacion", reportes: [...] }` con el snapshot completo; así se reflejan reportes nuevos, asignaciones y cambios de estado.
- Funciona también con inserciones o cambios directos en PostgreSQL, sin triggers ni colas.
- El cliente reconecta automáticamente si se cae la conexión.
- No hay autenticación en el WebSocket; es un prototipo local.

### D. Geoportal y gestión

- Mapa Leaflet/OpenStreetMap por CDN, centrado en Riobamba.
- Marcadores coloreados por urgencia: alta (rojo), media (ámbar) y baja (verde).
- Filtros por chips accesibles en lugar de listas desplegables: categoría y subcategoría de selección única; urgencia y estado de selección múltiple. Los valores usados para filtrar son los exactos de la BD (`alta`/`media`/`baja` y `pendiente`/`en atencion`/`cerrada`) y las etiquetas visibles son “Alta”, “Media”, “Baja”, “Pendiente”, “En atención” y “Cerrada”. El chip “Todas”/“Todos” queda activo cuando no hay selección y el filtrado es inmediato.
- Los chips son `<button>` con `aria-pressed`, foco visible y navegación por teclado. El contador junto a “Filtros” muestra los grupos activos y “Limpiar filtros” se deshabilita cuando no hay ninguno.
- La subcategoría solo muestra las subcategorías de la categoría elegida, cargadas desde `GET /api/admin/catalogo`; con la categoría en “Todas” el grupo se oculta. No se listan las 55 subcategorías a la vez.
- Cada chip de urgencia incluye un punto con los colores ya definidos en el proyecto: alta rojo (`--danger`), media ámbar (`--warning`) y baja verde (`--success`).
- Rango de fechas con Desde/Hasta y chips rápidos “Siempre”, “Hoy”, “7 días” y “30 días”. “Siempre” está activo por defecto y limpia ambas fechas para no aplicar límite temporal. Los `input[type="date"]` usan columnas `minmax(0, 1fr)` y `min-width: 0` para no desbordar el panel.
- La multiselección de urgencia y estado se resuelve en el cliente sobre el snapshot completo que llega por WebSocket. `GET /api/admin/reportes` conserva sus parámetros de un solo valor; el backend no cambia.
- Panel “Reportes en vivo” con ciudadano, categoría/subcategoría, urgencia, estado, código público y fecha.
- Contadores de reportes visibles y nuevos en la sesión.
- Al pulsar un punto del mapa en escritorio (≥980 px) se abre **solo** un popup con subcategoría, urgencia, estado, código, ubicación y fecha; no incluye el nombre del ciudadano. El botón **Gestionar** del popup abre el panel lateral con el detalle completo y las acciones de estado. El panel no se abre automáticamente.
- En móvil (<980 px), al pulsar un punto se abre **solo** el panel lateral deslizante, sin popup. El panel de detalle muestra ciudadano, cédula, contactos, ubicación, coordenadas, urgencia, descripción, código público, evidencia e historial.
- El detalle muestra el responsable del reporte. Si está sin asignar, el funcionario autenticado puede pulsar “Tomar reporte” para autoasignárselo; no existe un selector para asignarlo a terceros. Si ya pertenece a otro funcionario, el detalle es de solo lectura.
- El estado se cambia solo con el flujo `pendiente → en atencion → cerrada` y solo si el reporte pertenece al funcionario autenticado; cada cambio inserta una fila en `historial_estados`.
- La navegación y el encabezado son compartidos entre geoportal, dashboard, gestión y ciudadanos mediante `admisha/web/header/`.
- En móvil (≤720 px) solo se muestra el mapa, que ocupa el alto disponible. Los botones “Filtros” (izquierda) y “Reportes” (derecha) abren los paneles laterales como cajones deslizantes; se cierran con la ×, con Escape o tocando el fondo. El foco queda atrapado dentro del cajón abierto y vuelve al botón correspondiente al cerrar.
- El mapa y los tiles requieren conexión a Internet para Leaflet/OpenStreetMap.

### E. Dashboard

- Ruta `/dashboard/`; archivos `admisha/web/dashboard/index.html`, `style.css` y `script.js`. Usa Chart.js, Leaflet, Leaflet.heat, html2canvas y jsPDF por CDN.
- Diseño de analítica: cabecera de página con el botón “Exportar reporte”; seis KPIs a ancho completo; debajo, filtros en columna izquierda y mapa de calor a la derecha; al final, tres columnas con tendencia, resumen ejecutivo, horas, zonas/problemas, categoría, estado, urgencia y carga por funcionario.
- KPIs calculados sobre el filtro activo: Total analizado, Pendientes, Alta urgencia (urgencia `alta` y estado distinto de `cerrada`), En atención, Cerradas y Ciudadanos activos (ciudadanos distintos con reportes en el filtro).
- Resumen ejecutivo: **Tiempo promedio de resolución** (promedio de días entre `creado_en` y `cerrado_en` de los cerrados filtrados; “Sin datos” si no hay cerrados), **Atrasados** (no cerrados con más de `DIAS_ATRASO = 7` días desde `creado_en`) y **Tasa de cierre**. Debajo, la tabla “Casos críticos sin atender” con urgencia `alta` y estado distinto de `cerrada`, ordenada por días de espera descendente, máximo 8, y columnas Código, Subcategoría, Ubicación, Días de espera y Estado; no muestra el nombre del ciudadano.
- Filtros: atajos de fecha por chips (Últimos 7 días, Últimos 30 días, Este mes, Este trimestre y Todo por defecto) más Desde/Hasta para un rango personalizado; categoría por chips desde `GET /api/admin/catalogo`; subcategoría por chips visibles solo al elegir una categoría; urgencia (Todas, Alta, Media, Baja); estado (Todos, Pendiente, En atención, Cerrada); funcionario asignado (Todos, Sin asignar y funcionarios del catálogo); antigüedad (Todos, Abiertos más de 7 días y Abiertos más de 30 días); rango de hora 00:00–24:00 dentro de “Filtros avanzados”; contador “N reportes” y botón “Limpiar todo”. El filtrado se resuelve en el cliente sobre el array `reportes` de `GET /api/admin/dashboard`, de modo que KPIs, mapa, gráficos, rankings y tabla responden a la vez.
- Mapa: solo `L.heatLayer`, sin marcadores ni círculos. Intensidad ponderada por urgencia (alta 1, media 0.6, baja 0.3), `minOpacity = 0.45`, `max = 1` fijo y radio dinámico entre 18 y 70 px según el zoom, recalculado en `zoomend`; así un solo reporte se ve con claridad a cualquier zoom. Título “Mapa de calor de incidencias”, subtítulo “N reportes georreferenciados” y botón “Centrar mapa” que encuadra Riobamba. Los tiles usan `crossOrigin: true` para que la captura de exportación no quede vacía. La capa de calor crea su contexto 2D con `willReadFrequently` para evitar el aviso de Canvas2D al usar `getImageData`.
- Gráficos: tendencia con dos series, **Recibidos** (por `creado_en`) y **Cerrados** (por `cerrado_en`), agrupada por día cuando el rango filtrado es de 14 días o menos y por semana de lunes a domingo cuando es mayor; distribución por hora 0–23 con etiqueta “Pico: HH:00 (N reportes)”; composición por categoría en dona con leyenda personalizada, total al centro, leyenda de Chart.js desactivada (`plugins.legend.display = false`) y tooltip en `position: "nearest"` para no tapar el total; embudo acumulado **Recibidos → Atendidos → Cerrados** con cantidades y porcentajes; distribución por urgencia (barras); y carga por funcionario en barras apiladas de abiertos/cerrados más una barra “Sin asignar”.
- Rankings: “Zonas con mayor concentración” agrupa `latitud`/`longitud` en una cuadrícula de `0.0045°` (aproximadamente 500 m), muestra la ubicación más frecuente del grupo, la cantidad de reportes y cuántos siguen abiertos; Top 5. “Problemas más frecuentes” muestra el Top 5 de subcategorías con cantidad, porcentaje del total filtrado y cuántos casos siguen abiertos.
- La hora se deriva de `creado_en` en el backend y se mantiene entre 00 y 23; no se usa `new Date()` para la hora del reporte, evitando el desfase de zona horaria. Las fechas de generación, los atajos de fecha y el nombre del archivo usan `America/Guayaquil`.
- Estados vacíos “Sin datos para este filtro”, “Sin casos críticos pendientes” y, en el público de zonas, “Sin zonas con concentración suficiente”.
- Exportación: menú con dos modos, **Interno** y **Público**, cada uno en PDF o dos imágenes PNG. Genera dos páginas A4 horizontales con html2canvas y jsPDF: página 1 con encabezado Ganesha, fecha de generación, filtros aplicados en texto legible y KPIs + mapa de calor; página 2 con tendencia, resumen, tabla de casos críticos, horas, rankings, categoría, estado, urgencia y carga por funcionario. El modo interno incluye todos los datos de pantalla. El modo público elimina códigos, tabla de casos críticos, carga por funcionario y cualquier dato personal; solo conserva KPIs agregados, mapa de calor, tendencia, categorías, problemas frecuentes, zonas (solo grupos con 3 reportes o más y sin coordenadas numéricas), estado y urgencia, y agrega el pie “Información agregada. No contiene datos personales.”. Los archivos se llaman `dashboard_ganesha_interno_AAAA-MM-DD.pdf` / `dashboard_ganesha_publico_AAAA-MM-DD.pdf`; las imágenes usan la misma base con `_p1.png` y `_p2.png`. Durante la captura se ocultan filtros y botones, se espera la carga de tiles y se usan gráficos temporales sin animación.
- Responsive: por debajo de 980 px las columnas de filtros/mapa y los gráficos se apilan; los KPIs usan `auto-fit` con mínimo de 160 px: tres columnas en escritorio, dos en móvil y una solo en pantallas muy estrechas. Todos los datos del usuario se pintan con `textContent`.
- Integración con la última entrega: el chat envía `evento="foto_adjunta"` al adjuntar una foto sin texto, sin alterar `datos` ni la pregunta pendiente; el geoportal abre solo popup en escritorio y solo panel en móvil; el detalle carga la evidencia con `fetch` + `X-Funcionario-Id` + `objectURL`; y viewesha comparte los agregados públicos de horas, tiempo promedio, categorías, estados, urgencias, problemas y zonas.
- Análisis IA por gráfico: cada tarjeta con gráfico o ranking muestra un botón de varita (`fa-wand-magic-sparkles`) en su encabezado. Al pulsarlo se abre un bloque de análisis debajo del gráfico, dentro de la misma tarjeta, con “Qué muestra” y “Qué significa”; se cierra con ×, Escape o clic fuera. El frontend envía `{ filtros, grafico }` a `POST /api/admin/dashboard/insight`. El backend calcula primero hechos deterministas (categoría y subcategoría líderes con porcentaje, hora pico, tendencia frente al período anterior, tasa de cierre, urgencia alta abierta y zona líder) y luego pide a `qwen2.5:3b` (temperatura 0, JSON) entre 3 y 5 hallazgos con recomendación. Si la respuesta contiene números o nombres que no están en los hechos, se descarta y se usa una plantilla determinista. Con menos de 5 reportes responde “Datos insuficientes para un análisis confiable”. El resultado se cachea por gráfico, filtros y hechos durante 5 minutos. El popover incluye el aviso “Generado por IA local a partir de datos agregados; verifica antes de decidir.”.

### F. Endpoints del admin

Todos los endpoints `/api/admin/*` requieren `X-Funcionario-Id` de un funcionario existente.

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/login` | Valida funcionario y devuelve sus datos |
| GET | `/api/admin/catalogo` | Categorías y subcategorías para filtros; funcionarios disponibles |
| GET | `/api/admin/ciudadanos` | Lista de solo lectura de ciudadanos con conteo de reportes y si tienen cuenta |
| GET | `/api/admin/reportes` | Lista paginada con filtros de categoría, subcategoría, urgencia, estado y fechas |
| GET | `/api/admin/reportes/{id}` | Detalle completo con ciudadano, historial y `adjunto` (incluye `descripcion_ia` solo aquí) |
| GET | `/api/admin/reportes/{id}/adjunto` | Entrega la foto vinculada; exige `X-Funcionario-Id` y nunca expone la ruta del archivo |
| POST | `/api/admin/reportes/{id}/asignar` | Autoasigna el reporte al funcionario autenticado; rechaza terceros y reportes ya tomados |
| POST | `/api/admin/reportes/{id}/estado` | Cambia el estado con transiciones válidas e inserta historial; exige que el reporte pertenezca al funcionario autenticado |
| GET | `/api/admin/dashboard` | KPIs, agregados, carga por funcionario, puntos del mapa y array `reportes` con detalle mínimo (código, ciudadano, categoría, subcategoría, ubicación, lat/lon, urgencia, estado, `creado_en`, `cerrado_en`, `funcionario_id`, `funcionario`, fecha y hora) para los filtros del cliente |
| POST | `/api/admin/dashboard/insight` | Analiza los filtros y el `grafico` solicitado con hechos agregados y `qwen2.5:3b`; devuelve 3-5 hallazgos con recomendación, fuente (`ia`/`plantilla`/`insuficiente`) y total |
| GET | `/ganesha.svg` | Isotipo oficial para las páginas administrativas |
| WebSocket | `/ws/reportes` | Snapshot inicial y actualizaciones de reportes/estados |
| GET | `/`, `/geoportal/`, `/dashboard/`, `/gestion/`, `/ciudadanos/` | Archivos estáticos de `admisha/web/` |

La toma de reportes es una autoasignación: `/asignar` solo acepta el `funcionario_id` del usuario autenticado y rechaza reportes cerrados o ya asignados a otra persona. `/estado` exige que el reporte pertenezca a ese mismo funcionario antes de aplicar la transición.

El backend administrativo usa `reportes`, `ciudadanos`, `subcategorias`, `categorias` y `funcionarios`, y comparte la misma base `ganesha` del chat y del portal público.

### G. Gestión de reportes

- Ruta `/gestion/`; archivos `admisha/web/gestion/index.html`, `style.css` y `script.js`. Reutiliza `../geoportal/style.css` para chips, badges y botones, y `../header/header.css` para el encabezado compartido.
- Es una vista nueva de cola operativa: tomar el reporte, contactar al ciudadano, resolverlo y cerrarlo. No modifica el geoportal ni el dashboard; solo agrega el enlace “Gestión” a la navegación compartida.
- Requiere la sesión de `localStorage` (`ganesha_admin`); si no existe, redirige al login. Todas las peticiones usan el header `X-Funcionario-Id`.
- KPIs globales, calculados sobre el snapshot completo y no sobre los filtros:
  - **Críticas:** `urgencia = 'alta'` y estado distinto de `cerrada`.
  - **Última hora:** `creado_en` dentro de los últimos 60 minutos.
  - **Geolocalizadas:** reportes con `latitud` y `longitud`.
  - **Total recibido:** total del snapshot.
- Columna izquierda “Filtros” con reinicio inmediato: categoría por chips (Todas y las categorías de `GET /api/admin/catalogo`); urgencia por chips (Todas, Alta, Media, Baja); estado por chips (Todos, Pendiente, En atención, Cerrada); y rango de fechas con chips (Siempre, Hoy, 7 días, 30 días) más Desde/Hasta. Los chips de categoría tienen mayor tamaño; urgencia y estado se muestran como chips compactos en flujo, no como botones de ancho completo. La búsqueda por nombre, cédula, código de seguimiento o subcategoría y el botón “Solo míos” —que compara `funcionario_id` con el funcionario autenticado— están en la cabecera de la cola para dejar espacio a los filtros.
- Columna central “Cola de reportes”: contador de visibles, orden por “Más recientes”, “Mayor urgencia” o “Más antiguos”, y tarjetas con código, categoría/subcategoría, urgencia, estado, ubicación, fecha y funcionario asignado. Sin resultados muestra “Esperando reportes”; si los filtros ocultan todo, muestra “No hay reportes que coincidan con los filtros.”.
- Actualización en vivo por `/ws/reportes` con reconexión automática cada 3 segundos y la misma lógica del geoportal. Si el reporte seleccionado cambia, se vuelve a consultar su detalle.
- Columna derecha "Detalle operativo": sin selección muestra el mensaje "Selecciona un reporte para ver datos del ciudadano, contacto, ubicación y acciones de atención". Con selección consulta `GET /api/admin/reportes/{id}` y muestra ciudadano, cédula, teléfono (`tel:`), correo (`mailto:`), ubicación, descripción, código, acciones e historial. El mini mapa Leaflet permanece visible centrado en Riobamba y marca el punto del reporte cuando existe.
- Evidencia fotográfica: si el reporte tiene una foto vinculada, el detalle la carga con `fetch` a `GET /api/admin/reportes/{id}/adjunto`, envía `X-Funcionario-Id` mediante `GaneshaSesion.headers()`, valida `status` y `Content-Type: image/*`, crea un `objectURL` y lo revoca al reemplazar el detalle o cerrar la página. Muestra la **descripción generada por visión**, la probabilidad de relación, categoría/subcategoría sugeridas, dimensiones, tamaño, fecha y banderas de rostros/placas/documento. Esta descripción es la única vista de `descripcion_ia`; no aparece en el chat ni en `viewesha`. Sin foto, muestra "Sin foto adjunta.".
- Acciones:
  - `pendiente` sin asignar → “Tomar reporte”: `POST /asignar` y luego `POST /estado` con `en atencion`. Si la asignación funciona pero el cambio de estado falla, se muestra el error y queda disponible “Iniciar atención” para reintentar solo el estado, sin volver a asignar.
  - `pendiente` ya asignado al funcionario autenticado → “Iniciar atención” directamente.
  - `en atencion` asignado al funcionario autenticado → “Marcar como cerrado”, con confirmación previa.
  - `cerrada` → solo historial y el aviso de que no admite más cambios.
  - Los reportes asignados a otro funcionario son de solo lectura, igual que en el geoportal.
- Tras cada acción se actualizan el detalle y la cola con la respuesta del backend; el WebSocket termina de sincronizar el resto. Todos los datos del usuario se pintan con `textContent` y nodos del DOM, no con `innerHTML`.
- Los errores de carga del detalle o de las acciones se muestran dentro del panel, sin recargar la página. Si el reporte seleccionado desaparece del snapshot, el panel vuelve a “Sin selección”.
- Reparto de anchos: filtros 320 px, cola flexible y detalle operativo `clamp(400px, 37vw, 660px)` para darle más anchura; por debajo de 1180 px se ajusta a 300 px y `clamp(360px, 33vw, 430px)`. Por debajo de 980 px las columnas se apilan y los KPIs usan `auto-fit` con mínimo de 160 px (dos columnas en móvil y una en pantallas muy estrechas).
- En ≤720 px los paneles “Filtros” y “Detalle operativo” se abren como cajones laterales con dos botones flotantes (“Filtros” y “Reporte”), backdrop, cierre con × o Escape, foco atrapado y retorno al botón. Al seleccionar una tarjeta se abre automáticamente el detalle; la cola ocupa el ancho completo.

### H. Ciudadanos

- Ruta `/ciudadanos/`; archivos `admisha/web/ciudadanos/index.html`, `style.css` y `script.js`. Reutiliza `../geoportal/style.css` para la tabla y los paneles, y `../header/header.css` para el encabezado compartido.
- Es una vista **de solo lectura**: no crea, edita ni borra ciudadanos. Requiere la sesión de `localStorage` (`ganesha_admin`); si no existe, redirige a `/`. Todas las peticiones usan el header `X-Funcionario-Id`.
- `GET /api/admin/ciudadanos` devuelve `{ total, ciudadanos }`. Cada fila incluye `id`, `nombre`, `cedula`, `telefono`, `correo`, `creado_en` (`YYYY-MM-DD HH24:MI`), `tiene_cuenta` (`password_hash IS NOT NULL`) y `total_reportes` (conteo de `reportes`). Nunca se devuelve `password_hash`; el orden es `creado_en DESC`.
- Encabezado con la etiqueta “ADMINISTRACIÓN”, el título “Ciudadanos”, el subtítulo “Ciudadanos registrados desde el chat.” y una tarjeta con el total de registros.
- Barra con buscador en el cliente por nombre, cédula o teléfono, y botón “Recargar”. La tabla muestra Ciudadano, Cédula, Teléfono, Correo, Reportes, Cuenta (Sí/No) y Registrado (dd/mm/aaaa).
- Estados: “Cargando ciudadanos...”, “No hay ciudadanos registrados” y “Sin resultados para la búsqueda”; los errores de carga se muestran en el mismo espacio con el texto devuelto por el backend.
- Todos los datos se pintan con `textContent` y nodos del DOM, no con `innerHTML`. Por debajo de 980 px la tabla tiene scroll horizontal.
- No modifica el esquema: usa las columnas existentes de `ciudadanos` y `reportes`. No existen “género” ni “fecha de nacimiento”.

---

## 13. Portal público de transparencia (`viewesha`)

### A. Estructura y puertos

| Componente | Archivos | URL |
|------------|----------|-----|
| Portal público | `viewesha/web/index.html`, `style.css`, `script.js` | `http://localhost:8002/` |
| Consulta "Mi reporte" | `viewesha/web/consulta/` | `http://localhost:8002/consulta/` |
| Backend de solo lectura | `viewesha/viewesha.py` | `http://localhost:8002` |

### B. Reglas de privacidad

- Ningún endpoint escribe en PostgreSQL: solo ejecuta `SELECT`.
- El panel público nunca devuelve cédula, nombre, teléfono, correo, `ciudadano_id`, `funcionario_id`, nombre del funcionario, `id` numérico, `codigo_seguimiento`, `descripcion`, `ubicacion` ni adjuntos.
- `GET /api/publico/panel` devuelve exactamente `kpis`, `reportes`, `horas` y `zonas`. Cada elemento de `reportes` tiene solo ocho claves: `categoria`, `subcategoria`, `estado`, `urgencia`, `fecha`, `cerrado_en`, `lat` y `lon`.
- Las fechas públicas por reporte son solo día (`YYYY-MM-DD`), nunca hora. Las coordenadas se redondean a 3 decimales en SQL y en Python.
- `horas` es un arreglo agregado de 24 conteos (00:00–23:00) calculado en el backend; no se expone la hora de ningún reporte individual.
- `kpis.tiempo_promedio_resolucion` se calcula en el backend con los timestamps completos `creado_en` y `cerrado_en` de los reportes cerrados, con la misma fórmula del dashboard administrativo; solo se devuelve el promedio agregado.
- `zonas` contiene grupos de aproximadamente 500 m con **3 o más reportes**, máximo 5, etiquetados con la calle o sector más frecuente del grupo. Se eliminan números de casa y nunca se devuelven latitud, longitud ni la ubicación textual por reporte; si dos grupos comparten nombre, se añade un sufijo de sector (norte/sur/este/oeste).
- El mapa público es un `Leaflet.heat` sin marcadores ni popups; no permite identificar un reporte individual. Usa `minOpacity = 0.45`, `max = 1` y radio dinámico entre 18 y 70 px según el zoom.
- La consulta "Mi reporte" exige `codigo_seguimiento` + últimos 4 dígitos de la cédula y usa `POST` (el código no va en la URL).
- Si los datos no coinciden, responde siempre `404` con `No se encontró un reporte con esos datos`, sin indicar qué campo falló.
- Límite simple en memoria: 8 intentos por IP cada 10 minutos. Se reinicia al reiniciar el proceso o al usar varios workers.

### C. Contenido del portal

- Seis KPIs: total, pendientes, en atención, cerradas, tasa de cierre y tiempo promedio de resolución en días.
- Filtros sin búsqueda ni datos personales: atajos de fecha (7 días, 30 días, este mes, este trimestre, todo por defecto), rango personalizado, categoría, urgencia y estado. Los chips usan `aria-pressed` y "Limpiar filtros" vuelve a Todo/Todas/Todos. El período inicial es **Todo**, igual que en admisha.
- Layout alineado con el dashboard administrativo: filtros en columna izquierda; a la derecha, KPIs arriba, mapa de calor y grilla de tarjetas con el mismo orden, colores y tipografía. Se excluyen búsqueda, funcionario, casos críticos y carga por funcionario.
- Mapa de calor `Leaflet.heat` ponderado por urgencia (alta 1, media 0.6, baja 0.3), sin marcadores. `minOpacity = 0.45`, `max = 1` y radio dinámico entre 18 y 70 px recalculado en `zoomend`, para que un solo reporte se vea claramente a cualquier zoom. El canvas se crea con `willReadFrequently` y solo se redibuja cuando el contenedor tiene ancho y alto mayores que cero, evitando el aviso de Canvas2D y los errores de `getImageData` con tamaño 0. Subtítulo con el número de reportes georreferenciados y botón "Centrar mapa".
- Tendencia de recibidos frente a cerrados, diaria si el rango es de 14 días o menos y semanal (lunes a domingo) si es mayor.
- Distribución por hora del día con 24 conteos agregados del backend y etiqueta de hora pico.
- Composición por categoría en dona con leyenda personalizada, cantidades y total al centro; leyenda de Chart.js desactivada y tooltip desplazado para no tapar el total.
- Top 5 de subcategorías con cantidad, porcentaje del total y casos abiertos; zonas con mayor concentración (solo grupos de 3 o más, con nombre de calle o sector y sin números de casa ni coordenadas); embudo Recibidos → Atendidos → Cerrados, donde Atendidos = en atención + cerradas; distribución por urgencia.
- Exportación "Descargar informe": PDF de 2 páginas A4 horizontales o 2 PNG. Página 1 con encabezado, filtros aplicados, KPIs y mapa de calor; página 2 con tendencia, distribución por hora, zonas, problemas frecuentes, categorías, embudo y urgencia en una grilla 3×2. Pie exacto en ambas: `Información agregada. No contiene datos personales.` Nombres `informe_publico_riobamba_AAAA-MM-DD.pdf`, `_p1.png` y `_p2.png`.
- Análisis IA público por gráfico: botón de varita en cada tarjeta que llama a `POST /api/publico/insight` con `{ filtros, grafico }` y abre un popover con “Qué muestra” y “Qué significa”. Usa solo agregados públicos (categoría/subcategoría líderes, hora pico, tendencia, tasa de cierre, urgencia alta abierta y zona líder) y el mismo esquema de 3-5 hallazgos con recomendación, validación anti-invención, plantilla de respaldo y caché. Rate limit de 30 solicitudes por IP cada 10 minutos; nunca envía ni devuelve datos personales.
- CDN: Font Awesome 7.3.1 también en `/consulta/`, Leaflet 1.9.4, Leaflet.heat 0.2.0, Chart.js 4.4.1, html2canvas 1.4.1 y jsPDF 2.5.2. Sin emojis; los botones de solo icono llevan `aria-label`.
- Diseño responsive, textos con `textContent`, foco visible y estados vacíos accesibles.

### D. Endpoints de viewesha

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/publico/panel` | Devuelve `kpis` (incluye tiempo promedio agregado), `reportes` (8 claves), `horas` (24 conteos) y `zonas` (mínimo 3 reportes, con calle/sector); acepta `categoria`, `urgencia`, `estado`, `desde`, `hasta` |
| POST | `/api/publico/insight` | Analiza solo agregados públicos y el `grafico` solicitado con `qwen2.5:3b`; devuelve 3-5 hallazgos con recomendación; rate limit por IP y validación anti-invención |
| GET | `/api/publico/catalogo` | Nombres de categorías para el filtro |
| GET | `/ganesha.svg` | Isotipo oficial para el portal público |
| POST | `/api/publico/consulta` | Consulta por `codigo` + `cedula_ultimos4`; devuelve estado, categoría, subcategoría, urgencia, ubicación, fecha, descripción e historial sin funcionario |
| GET | `/`, `/consulta/` | Archivos estáticos de `viewesha/web/` |

---

## 14. Documentos de entrega y evidencia

| Documento | Contenido |
|---|---|
| `README.md` | Qué es GANESHA, las tres apps y puertos, requisitos, instalación paso a paso, credenciales, URLs, pruebas y errores comunes |
| `MODELOS.md` | Nombre, digest, tamaño, parámetros reales, tareas, medición de los 21 casos y demostración de inferencia local |
| `DATOS.md` | Procedencia del catálogo y seeds sintéticos, estado de la base local, datos personales reales detectados y reglas de exposición |
| `DEFENSA.md` | Flujo de `POST /chat`, tablas y relaciones, 30 preguntas probables y debilidades con plan de escalamiento |
| `INFORME_FINAL.md` | Resultado histórico de las fases 1-4 y validación de los 21 casos |
| `DOCUMENTACION.md` | Arquitectura, API, esquema, operación y mantenimiento |

`requirements.txt` fija las dependencias directas a las versiones instaladas y verificadas: FastAPI 0.165.0, Uvicorn 0.54.0, HTTPX 0.28.1, psycopg 3.3.9, python-dotenv 1.2.4, websockets 17.4, pydantic 2.14.4, faster-whisper 1.2.1, CTranslate2 4.9.1, av 16.1.0, python-multipart 0.0.20 y Pillow 12.3.0.

La suite automatizada suma **69 pruebas** y se ejecuta desde la raíz con `python -m unittest discover tests -v`. La validación manual de los 21 casos está en `tests/validar_21_casos.py` y sus resultados reales se documentan en `MODELOS.md`.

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
