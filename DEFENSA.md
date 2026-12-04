# Defensa técnica de GANESHA

## 1. Flujo de `POST /chat`, función por función

1. `cargar_catalogo()` lee `categorias` y `subcategorias` de PostgreSQL. Si la base falla, responde `503`.
2. `mensajes_persona_actual()` aísla la conversación del reporte actual y conserva los últimos 12 mensajes.
3. `normalizar_previos()` valida y normaliza el estado que envía el frontend: cédula, nombre, contactos, coordenadas, hechos, pendientes, intentos y banderas.
4. `_cargar_adjunto()` recupera el token temporal de la foto si el cuerpo incluye `adjunto`.
5. Se procesan eventos: `ubicacion_confirmada` no se trata como relato; `foto_adjunta` no se trata como respuesta y conserva la pregunta pendiente.
6. `detectar_emergencia()` y `detectar_fuera_de_alcance()` pueden detener el flujo antes de llamar a Ollama. Las emergencias derivan al 911 sin guardar.
7. `combinar_estado()` mezcla la extracción del modelo con el estado previo y las respuestas a la pregunta pendiente.
8. `actualizar_pendientes()` incrementa intentos, cierra la pregunta cuando el campo ya está satisfecho o vuelve a preguntar.
9. `decidir_clasificacion()` combina la propuesta del modelo con el clasificador local y reglas de conflicto.
10. `_procesar_vision_adjunto()` analiza la foto una sola vez con `qwen3-vl:2b-instruct` y guarda el resultado en `reportes_adjuntos`.
11. `evaluar_urgencia()` calcula la urgencia solo en backend: parte de `urgencia_base` y aplica riesgo, vulnerables, afectados y bloqueo; nunca rebaja la base.
12. `redactar_descripcion()` compone la descripción final y `puede_guardar()` aplica la compuerta de campos obligatorios.
13. `guardar_reporte()` reutiliza o crea el ciudadano, inserta el reporte y vincula la foto aceptada en una transacción.
14. `siguiente_pregunta()` elige una sola pregunta; `generar_respuesta_natural()` la reformula; `responder()` devuelve el JSON con `datos`, `guardado`, código y estado del adjunto.

## 2. Tablas y relaciones

| Tabla | Rol | Relaciones |
|---|---|---|
| `categorias` | Catálogo de categorías | 1:N con `subcategorias` |
| `subcategorias` | Catálogo y urgencia base | N:1 con `categorias`; 1:N con `reportes` |
| `ciudadanos` | Persona que reporta | 1:N con `reportes` |
| `funcionarios` | Personal administrativo | 1:N con `reportes` e `historial_estados` |
| `reportes` | Reporte ciudadano | N:1 con ciudadano, subcategoría y funcionario; 1:N con historial; 1:0..1 con adjunto |
| `historial_estados` | Auditoría de transiciones | N:1 con reporte y funcionario |
| `reportes_adjuntos` | Foto y análisis de visión | N:1 con reporte; índice único parcial para una foto vinculada por reporte |

El esquema tiene **7 tablas**. `reportes.funcionario_id` es nullable; el reporte nace `pendiente` y sin responsable. `codigo_seguimiento` es único y tiene un CHECK de formato. `reportes_adjuntos` usa `ON DELETE CASCADE` y un índice único parcial `idx_adjuntos_reporte_unico`.

## 3. 30 preguntas probables del jurado

1. **¿Qué es GANESHA?** Un MVP municipal con tres apps FastAPI sobre PostgreSQL: chat ciudadano, gestión administrativa y portal público.
2. **¿Qué puertos usa?** `ganesha` 8000, `admisha` 8001, `viewesha` 8002.
3. **¿Por qué tres aplicaciones?** Separan responsabilidades y superficies de exposición: ciudadano, funcionario autenticado y público de solo lectura.
4. **¿Qué tecnología usa?** FastAPI, PostgreSQL, HTML/CSS/JS vanilla, Leaflet, Chart.js y Ollama local.
5. **¿Cómo entra un reporte?** El ciudadano conversa en `POST /chat`; el backend extrae, clasifica, pregunta lo faltante y guarda cuando la compuerta está completa.
6. **¿Qué hace la IA?** Extrae hechos y propone categoría/subcategoría, analiza fotos y redacta preguntas o análisis agregados.
7. **¿Qué decide el backend?** Urgencia, validaciones, clasificación final, emergencias, ubicación, compuerta de guardado y persistencia.
8. **¿Cómo evita que el modelo invente?** La extracción tiene JSON Schema y el backend valida; en dashboards los hechos se calculan antes y se validan números/nombres.
9. **¿Cómo clasifica?** `decidir_clasificacion()` combina la propuesta del modelo con `clasificar_local()` y reglas de respaldo textual.
10. **¿Cómo calcula la urgencia?** Base de la subcategoría; riesgo inmediato = alta; vulnerables, varios afectados o bloqueo = al menos media; nunca baja la base.
11. **¿Cuándo guarda?** Cuando `puede_guardar()` confirma cédula, nombre, ubicación, punto en Riobamba, hechos, contexto, subcategoría, urgencia y descripción útil.
12. **¿Cómo valida la cédula?** Módulo 10, provincia 01-24, tercer dígito menor que 6 y dígito verificador; no consulta el Registro Civil.
13. **¿Qué pasa en una emergencia?** `detectar_emergencia()` responde con el 911 y no guarda; un cable caído alerta y continúa con urgencia alta.
14. **¿Qué pasa con un tema fuera de alcance?** `detectar_fuera_de_alcance()` responde y no registra deudas, temas médicos, judiciales o denuncias personales.
15. **¿Cómo procesa una foto?** Se sube como temporal, Pillow la normaliza, `qwen3-vl` la analiza una vez y solo se vincula si es aceptada.
16. **¿Qué rechaza en una foto?** Documentos de identidad siempre, contenido inapropiado e imágenes no relacionadas.
17. **¿Cómo procesa el audio?** WebM/OGG/MP4 se decodifica, se transcribe con `faster-whisper small` en CPU y el temporal se borra.
18. **¿Cómo protege datos personales?** Viewesha no expone datos personales; el detalle administrativo exige `X-Funcionario-Id`; la consulta usa código + 4 dígitos.
19. **¿Qué muestra viewesha?** KPIs, tendencia, horas, categorías, estado, urgencia, problemas y zonas agregadas; nunca datos por persona.
20. **¿Cómo se guarda el reporte?** `guardar_reporte()` abre una transacción, reutiliza/crea ciudadano, inserta reporte, vincula foto y reintenta si choca el código.
21. **¿Cómo se genera el código?** `secrets` sobre un alfabeto sin caracteres ambiguos, formato `XXXXX-XXXXX`, único en PostgreSQL.
22. **¿Cómo se controlan los estados?** `TRANSICIONES` permite `pendiente → en atencion → cerrada`; solo el funcionario asignado cambia el estado y se registra historial.
23. **¿Cómo actualiza el geoportal?** WebSocket `/ws/reportes` consulta cada 3 s y envía snapshot cuando cambia la huella.
24. **¿Cómo funciona el login?** Compara `md5(password)` y guarda el funcionario en `localStorage`; es demostración, no producción.
25. **¿Qué pasa si Ollama falla?** `503` si no está corriendo, `502` si devuelve JSON inválido o error HTTP, `504` si supera 120 s.
26. **¿Qué modelos usa?** `qwen2.5:3b` para texto, `qwen3-vl:2b-instruct` para visión y `faster-whisper small` para audio.
27. **¿Cómo se prueba?** 69 pruebas `unittest` sin Ollama/PostgreSQL y 21 casos manuales con ambos.
28. **¿Qué datos son sintéticos?** Catálogo, seed y tests; el seed tiene 3 funcionarios, 8 ciudadanos y 15 reportes ficticios.
29. **¿Qué debilidades reconoce?** Login MD5, header de funcionario falsificable, WebSocket sin auth, sesiones/rate limits en memoria y cédula no verificada externamente.
30. **¿Cómo escalaría?** Redis para sesiones/rate limits, LISTEN/NOTIFY para WebSocket, GPU de 8 GB, índices y workers; autenticación real y HTTPS.

## 4. Debilidades y respuesta honesta

| Debilidad | Riesgo | Respuesta para la defensa |
|---|---|---|
| Login con MD5 y `localStorage` | Robo de sesión y contraseñas débiles | Es una demo local; producción exige bcrypt/Argon2, cookies HttpOnly y TLS |
| `X-Funcionario-Id` falsificable | Suplantación de funcionario | El header se valida contra la tabla, pero no está firmado; producción requiere JWT/sesión firmada |
| WebSocket sin autenticación | Lectura de reportes si se expone | Mantener en red interna; producción requiere token y autorización |
| Sesiones y rate limits en memoria | Se pierden al reiniciar y no se comparten entre workers | Redis o PostgreSQL para estado compartido |
| Cédula no verificada | Suplantación de identidad | Módulo 10 solo valida forma; producción requiere Registro Civil o verificación institucional |
| Fotos vinculadas sin purga | Crecimiento de disco y retención | Definir política municipal y purga programada |
| Dependencia de CDN | Sin internet no se ven mapas/gráficos | La inferencia sigue local; para producción, servir assets localmente |

## 5. Mensaje de cierre

GANESHA no intenta que el modelo decida solo: la IA propone y el backend valida. Esa separación permite demostrar trazabilidad, privacidad y control técnico, y deja claras las mejoras necesarias para producción.
