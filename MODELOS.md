# Modelos de IA de GANESHA

Todos los modelos se ejecutan localmente con Ollama o con `faster-whisper`. GANESHA no envía relatos, audios ni fotos a APIs de inferencia externas.

## Modelos usados

| Modelo | Digest / versión | Tamaño | Parámetros | Cuantización | Contexto | Tarea en GANESHA |
|---|---|---:|---:|---|---:|---|
| `qwen2.5:3b` | `357c53fb659c5076de1d65ccb0b397446227b71a42be9d1603d46168015c9e4b` | 1,93 GB | 3,1 B | `Q4_K_M` | 32 768 | Extracción de hechos, clasificación sugerida y redacción de preguntas; también redacta el análisis agregado de los dashboards |
| `qwen3-vl:2b-instruct` | `afc393e3572c07db0bc84aa460d928a16c75f3fbb9ca9e0dccc4fbd2dafb573e` | 1,93 GB | 1,7 B | `Q4_K_M` | 262 144 | Análisis de una foto por reporte: relación con el problema, descripción, categoría sugerida y banderas de privacidad |
| `faster-whisper small` | modelo `small`; caché local | 486 213 279 bytes (0,45 GB) | — | `int8` en CPU | — | Transcripción local de notas de voz |

El tamaño de los modelos de Ollama se obtuvo de `ollama list` y de `GET /api/tags`. El tamaño de `faster-whisper small` se midió sobre la caché local de Hugging Face.

## Parámetros reales del código

### `qwen2.5:3b`

| Uso | `temperature` | `num_predict` | Formato | Timeout |
|---|---:|---:|---|---:|
| Extracción en `POST /chat` | 0 | 400 | JSON Schema generado por `construir_format(catalogo)` | 120 s |
| Redacción de la pregunta natural | 0,35 | 120 | Texto libre | 120 s |
| Análisis de dashboards (`POST /api/admin/dashboard/insight` y `POST /api/publico/insight`) | 0 | no se fija | JSON Schema `{"hallazgos": [...]}` | 90 s |

La extracción usa `format` con enums de categorías/subcategorías y campos de contexto. El frontend fija `qwen2.5:3b`; la API acepta otro `model` si se invoca directamente, pero la interfaz no ofrece selector.

### `qwen3-vl:2b-instruct`

| Parámetro | Valor real |
|---|---|
| `temperature` | 0 |
| `num_predict` | 300 |
| `num_ctx` | 8192 |
| `keep_alive` | `5m` |
| `format` | `VISION_SCHEMA` (JSON estricto) |
| Timeout HTTP | 90 s |
| Entrada | Una foto JPEG normalizada + contexto de categoría/subcategoría/hechos |

`ollama show` muestra valores por defecto del modelo (`temperature=1`, `top_k=20`, `top_p=0.95`), pero GANESHA los sobrescribe en cada petición con `temperature=0`.

### `faster-whisper small`

| Parámetro | Valor real |
|---|---|
| Modelo | `small` |
| `device` | `cpu` |
| `compute_type` | `int8` |
| Idioma | `es` |
| `vad_filter` | `True` |
| `beam_size` | 5 |
| `condition_on_previous_text` | `False` |
| `initial_prompt` | Vocabulario local de Riobamba |
| Persistencia | El audio se escribe en un temporal y se elimina siempre al terminar |

## Qué aporta la IA y qué decide el backend

- **La IA extrae y propone:** hechos, nombre, cédula, contactos, ubicación, contexto y una categoría/subcategoría sugerida. En visión propone relación, descripción y banderas. En los dashboards solo redacta hechos agregados ya calculados.
- **El backend decide:** valida cédula módulo 10, normaliza el estado, mezcla respuestas pendientes, resuelve conflictos de clasificación, calcula la urgencia, exige ubicación dentro de Riobamba, aplica compuertas de guardado, decide emergencias/fuera de alcance y persiste en PostgreSQL.
- **La IA no guarda ni calcula la urgencia.** `evaluar_urgencia()` parte de `subcategorias.urgencia_base` y solo puede subirla por riesgo, personas vulnerables, varios afectados o bloqueo. La urgencia nunca se rebaja.
- **Anti-invención en dashboards:** `comun/insight_dashboard.py` construye primero los hechos deterministas, valida números y nombres de la respuesta del modelo y, si no coinciden, usa una plantilla local. Con menos de 5 reportes responde “Datos insuficientes para un análisis confiable”.

## Medición real de los 21 casos

PENDIENTE: ejecutar la medición con 	ests/validar_21_casos.py y registrar la tabla real.
