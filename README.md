# GANESHA — reportes ciudadanos con IA local

GANESHA es un MVP municipal para Riobamba que registra reportes urbanos y ambientales conversando con un chat, los clasifica y prioriza con modelos de IA ejecutados localmente, y los presenta en un geoportal administrativo y en un portal público de transparencia. La inferencia no depende de APIs de IA externas; PostgreSQL conserva los datos y el backend decide la urgencia, las validaciones y el guardado.

## Aplicaciones y puertos

| App | Puerto | Función |
|---|---:|---|
| `ganesha` | 8000 | Chat ciudadano, extracción, voz, foto/visión y consulta de la cuenta |
| `admisha` | 8001 | Login, geoportal, gestión, dashboard y ciudadanos |
| `viewesha` | 8002 | Portal público de transparencia y consulta “Mi reporte” |

## Requisitos

| Recurso | Mínimo | Recomendado |
|---|---|---|
| Sistema operativo | Windows 10/11 o Linux de 64 bits | Ubuntu 22.04/24.04 LTS |
| Python | 3.10 | 3.12 |
| PostgreSQL | 13 | 16+ |
| Ollama | 0.40.18 | última estable |
| RAM | 8 GB | 16 GB |
| CPU | 4 vCPU x86-64 con AVX2 | 6–8 vCPU |
| GPU | No obligatoria para texto/audio | NVIDIA con 8 GB VRAM para visión interactiva |
| Disco | 20 GB libres | 50 GB SSD |
| HTTPS | Obligatorio en producción para el micrófono | Dominio con certificado TLS |

Hardware de referencia donde se midió la Fase 0: Ryzen 5 7535HS, 7,21 GB de RAM y NVIDIA RTX 2050 de 4 GB. En CPU-only el análisis de una foto tarda decenas de segundos; sin GPU el texto y el audio siguen funcionando.

La geocodificación con Nominatim, los mapas de OpenStreetMap y los CDN de Leaflet/Chart.js requieren internet. La inferencia de los modelos es local.

## Modelos y datos

- Texto: `qwen2.5:3b` (`Q4_K_M`).
- Visión: `qwen3-vl:2b-instruct` (`Q4_K_M`).
- Voz: `faster-whisper small` en CPU (`int8`).

Los detalles de versiones, parámetros y mediciones están en [MODELOS.md](MODELOS.md). La procedencia de los datos, los seeds sintéticos y los datos personales detectados están en [DATOS.md](DATOS.md).

## Instalación

Los comandos se ejecutan desde la raíz del repositorio.

### 1. Clonar y crear el entorno

```bash
git clone https://github.com/Leecsito/GANESHA.git
cd GANESHA
python -m venv venv
```

Activación:

```powershell
# Windows PowerShell
.\venv\Scripts\Activate.ps1
```

```bat
:: Windows CMD
venv\Scripts\activate
```

```bash
# Linux/macOS
source venv/bin/activate
```

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### 2. Crear PostgreSQL y cargar el esquema

Crear la base `ganesha` una sola vez desde pgAdmin o con:

```bash
psql -U postgres -h localhost -c "CREATE DATABASE ganesha;"
```

Si `psql` no está en el PATH, usa la ruta completa de PostgreSQL, por ejemplo `C:\Program Files\PostgreSQL\19\bin\psql.exe`.

```bash
psql -U postgres -h localhost -d ganesha -f db/schema.sql
```

Datos de prueba opcionales (3 funcionarios, 8 ciudadanos y 15 reportes sintéticos):

```bash
psql -U postgres -h localhost -d ganesha -f db/seed_test.sql
```

Si la base ya existía antes de una versión anterior, aplica solo las migraciones que correspondan:

```bash
# Bases anteriores a la urgencia base y a la cédula:
psql -U postgres -h localhost -d ganesha -f db/migracion_urgencia.sql
psql -U postgres -h localhost -d ganesha -f db/migracion_cedula.sql

# Bases anteriores al código público, cuentas ciudadanas y adjuntos:
psql -U postgres -h localhost -d ganesha -f db/migracion_codigo_seguimiento.sql
psql -U postgres -h localhost -d ganesha -f db/migracion_cuenta_ciudadano.sql
psql -U postgres -h localhost -d ganesha -f db/migracion_adjuntos.sql
```

`migracion_cedula.sql` deja la columna nullable y documenta la segunda fase (`SET NOT NULL`) para cuando todas las filas tengan cédula.

### 3. Variables de entorno

Crea un archivo `.env` en la raíz con la contraseña local de PostgreSQL:

```env
DB_PASSWORD=tu_contraseña_local
```

PowerShell:

```powershell
"DB_PASSWORD=tu_contraseña_local" | Set-Content .env
```

`.env` está ignorado por Git. La conexión usa `localhost:5432`, base `ganesha` y usuario `postgres`; el resto de la configuración está en `comun/db.py`.

### 4. Carpeta de evidencias

```bash
mkdir -p ganesha/adjuntos
```

PowerShell:

```powershell
New-Item -ItemType Directory -Force ganesha\adjuntos
```

La carpeta está ignorada por Git. Ahí se guardan las fotos normalizadas y temporales.

### 5. Ollama y modelos

```bash
ollama serve
ollama pull qwen2.5:3b
ollama pull qwen3-vl:2b-instruct
ollama list
ollama show qwen2.5:3b
ollama show qwen3-vl:2b-instruct
```

`faster-whisper small` se descarga en el primer uso. Para predescargarlo o usar otra carpeta:

```env
WHISPER_DOWNLOAD_ROOT=C:\modelos\whisper
```

### 6. Levantar las tres aplicaciones

En tres terminales distintas, desde la raíz y con el entorno activado:

```bash
python -m uvicorn ganesha.main:app --reload --port 8000
python -m uvicorn admisha.admin:app --reload --port 8001
python -m uvicorn viewesha.viewesha:app --reload --port 8002
```

## URLs

- Chat ciudadano: <http://127.0.0.1:8000>
- Login administrativo: <http://127.0.0.1:8001>
- Geoportal: <http://127.0.0.1:8001/geoportal/>
- Dashboard: <http://127.0.0.1:8001/dashboard/>
- Gestión: <http://127.0.0.1:8001/gestion/>
- Portal público: <http://127.0.0.1:8002>
- Consulta “Mi reporte”: <http://127.0.0.1:8002/consulta/>

## Credenciales de prueba

Si se cargó `db/seed_test.sql`:

- Administración: `maria.guaman@prueba.test` / `prueba123`
- Consulta pública: código `K7M2P-Q9XR4` y últimos 4 dígitos de cédula `0017`

Los datos del seed son sintéticos. No usar estas credenciales en producción.

## Pruebas

Desde la raíz del repositorio:

```bash
python -m unittest discover tests -v
```

La suite actual tiene **69 pruebas** y no requiere Ollama ni PostgreSQL para ejecutarse. La validación manual de los 21 casos sí requiere ambos:

```bash
python tests/validar_21_casos.py
```

## Errores comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| `503 No se pudo conectar con PostgreSQL` | PostgreSQL apagado, base inexistente o contraseña incorrecta | Inicia el servicio, revisa `DB_PASSWORD` en `.env` y ejecuta `db/schema.sql`. |
| `503 Ollama no está corriendo` | Ollama apagado o no está en `127.0.0.1:11434` | Ejecuta `ollama serve` y `ollama list`. |
| `502` al conversar | Ollama devolvió un JSON inválido o un error HTTP | Revisa `ollama show qwen2.5:3b`; vuelve a intentar. |
| `504` | Ollama superó el timeout de 120 s | Usa un equipo con más recursos o un modelo menor; revisa la carga de GPU/CPU. |
| `av 19.x` rompe `faster-whisper` | Incompatibilidad de PyAV con `faster-whisper==1.2.1` | Mantén `av==16.1.0` como fija `requirements.txt`. |
| `415` en audio o foto | Formato no admitido | Audio: WebM/Opus, OGG/Opus o MP4/M4A. Foto: JPEG, PNG o WebP. |
| `429` | Límite por IP | Espera la ventana indicada por el endpoint. |

## Documentación adicional

- [DOCUMENTACION.md](DOCUMENTACION.md): arquitectura, API, esquema y operación.
- [MODELOS.md](MODELOS.md): modelos, parámetros, mediciones y demostración local.
- [DATOS.md](DATOS.md): procedencia, seeds, privacidad y datos reales detectados.
- [DEFENSA.md](DEFENSA.md): guía de defensa técnica y 30 preguntas del jurado.
