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

Ejecución del **4 de diciembre de 2026** con `qwen2.5:3b`, PostgreSQL y Ollama reales. Se usó `tests/validar_21_casos.py` con `guardar_reporte` interceptado para no insertar reportes. Equipo: AMD Ryzen 5 7535HS (6 núcleos/12 hilos), 7,21 GB de RAM y NVIDIA RTX 2050 de 4 GB.

| Métrica | Resultado |
|---|---:|
| Casos ejecutados | 21 |
| Aciertos de categoría | 15/18 (83,3 %) |
| Aciertos de urgencia | 14/18 (77,8 %) |
| Respuestas JSON de extracción válidas | 19/19 (100 %) |
| Llamadas al modelo | 19 |
| Tiempo total | 107,08 s |
| Tiempo medio por caso | 5,10 s |
| Tiempo medio por llamada | 5,10 s |

> El caso 21 termina en pregunta pendiente (`¿Alguien se cayó o algún vehículo se dañó?`), no en una urgencia final. Si se excluye de la métrica de urgencia, el resultado es 14/17 (82,4 %). Se deja el 77,8 % para no ocultar el caso.

### Casos que no coincidieron

| Caso | Esperado | Resultado real | Lectura |
|---:|---|---|---|
| 2 | Bache / alta | Derivación a 911, sin categoría | `detectar_emergencia()` se activó por la persona mayor que casi cae; es una decisión conservadora de seguridad |
| 11 | Bache / media | Pidió aclaración, sin categoría | El caso “no sé a qué categoría pertenece” no debe cerrarse sin más contexto |
| 20 | Otros / baja | Pidió aclaración, sin categoría | “Otros” exige confirmación explícita antes de guardar |
| 21 | Bache / pendiente | Bache / media, pregunta pendiente | El flujo conserva la pregunta por riesgo; la urgencia queda en `media` hasta responder |

### Modelos no medidos

`qwen2.5:1.5b` y `llama3.2` **no están instalados** en el equipo de medición. No se inventan resultados.

- **PENDIENTE:** ejecutar `ollama pull qwen2.5:1.5b` y `ollama pull llama3.2`, adaptar el modelo del script de validación y repetir la tabla. El script actual fija `qwen2.5:3b` en `ChatRequest`.

## Cómo demostrar que la inferencia es local

Con una petición en curso o después de cargar el modelo:

```bash
ollama ps
nvidia-smi
```

Salida observada durante la validación:

```text
NAME          ID              SIZE    PROCESSOR    CONTEXT    RUNNER     UNTIL
qwen2.5:3b    357c53fb659c    2.2 GB  100% GPU     4096       llamacpp   4 minutes from now
```

```text
NVIDIA GeForce RTX 2050, 4096 MiB, 2186 MiB, 0 %
```

`ollama ps` confirma qué modelo está cargado y si usa CPU o GPU. `nvidia-smi` confirma el consumo de VRAM. Si no hay GPU, `ollama ps` mostrará CPU y la latencia de visión será mayor.
