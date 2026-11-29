# GANESHA — Informe final de implementación

**Fecha:** 23/11/2026  
**Alcance:** fases 1 a 4 del plan aprobado, migración de cédula y validación con `qwen2.5:3b`.

> [!NOTE]
> Este informe describe las fases anteriores a la separación en tres apps. La estructura, comandos y endpoints vigentes están en [DOCUMENTACION.md](DOCUMENTACION.md).

---

## 1. Archivos y funciones cambiados por fase

### Fase 1 — Estado, cédula, prompts y clasificación

- `main.py`
  - `Datos`, `CAMPOS`, `datos_vacios()`: estado conversacional completo.
  - `normalizar_previos()`: normaliza cédula, contexto, hechos, pendientes, intentos y banderas.
  - `cedula_valida()`: módulo 10, provincia 01-24, tercer dígito &lt; 6 y verificador.
  - `normalizar_hechos()`, `limpiar_hecho()`, `normalizar_campos_preguntados()`, `normalizar_intentos()`, `opcion_permitida()`.
  - `EXTRACCION_PROMPT`, `RESPUESTA_PROMPT`, `construir_format()`: extracción sin conversación y esquema dinámico con enums.
  - `cargar_catalogo()`: agrega nombres canónicos.
  - `resolver_subcategoria()`: sinónimos, alias y `permitir_otros`.
  - `puntuar_subcategoria()`, `clasificar_local()`, `detectar_duda_clasificacion()`, `decidir_clasificacion()`, `buscar_opcion()`.
- `ganesha/script.js`: `datosVacios()` con todos los campos nuevos.
- `db/migracion_cedula.sql`: migración de dos etapas.

### Fase 2 — Urgencia, preguntas y descripción

- `main.py`
  - `evaluar_urgencia()`, `estimar_afectados()`, `hay_grupos_vulnerables()`.
  - `inferir_riesgo()`, `inferir_bloqueo()`, `solicitud_explicita()`.
  - `extraer_afectados_texto()`, `extraer_grupos_vulnerables_texto()`, `extraer_solicitud_texto()`.
  - `normalizar_fecha_inicio()`, `tercera_persona()`, `redactar_descripcion()`, `descripcion_util()`, `resumen_confirmacion()`, `hecho_contextual()`.
  - `combinar_estado()`, `actualizar_pendientes()`, `siguiente_pregunta()`, `campo_satisfecho()`, `es_no_sabe()`.
  - `pregunta_riesgo()`, `es_respuesta_si()`, `es_respuesta_no()`.

### Fase 3 — Guardado, emergencias y `/chat`

- `main.py`
  - `puede_guardar()`, `datos_obligatorios_faltantes()`, `requiere_confirmacion()`.
  - `detectar_emergencia()`, `detectar_fuera_de_alcance()`, `MENSAJE_EMERGENCIA`, `MENSAJE_CABLE`, `MENSAJE_FUERA_ALCANCE`, `mensaje_cierre()`, `mensaje_cancelado()`.
  - `validar_respuesta()`, `_similitud_ultimo_usuario()`, `generar_respuesta_natural()`.
  - `/chat`: una extracción, merge de estado, clasificación, urgencia, descripción, compuerta de guardado y cierre veraz.
  - `guardar_reporte()`: reutiliza/crea ciudadano por cédula e inserta el reporte.
- `db/schema.sql`: `ciudadanos.cedula VARCHAR(10) NOT NULL UNIQUE`.
- `db/seed_test.sql`: 8 ciudadanos con cédulas sintéticas válidas.
- Base de datos migrada en dos etapas y regenerada con el seed.

### Fase 4 — Frontend, documentación y pruebas

- `ganesha/script.js`: saludo natural, panel de resumen sin campos técnicos, iconos correctos de aviso, envío de `evento="ubicacion_confirmada"` y nuevo estado.
- `DOCUMENTACION.md`: flujo, API, esquema, frontend, reglas, configuración, deuda técnica y limitación de cédula.
- `tests/test_flujo_chat.py`: 11 pruebas `unittest` sin dependencias nuevas.
- `tests/validar_21_casos.py`: validación de los 21 casos con `qwen2.5:3b` y guardado interceptado.
- `INFORME_FINAL.md`: este informe.

---

## 2. Resultado de los 21 casos

Validación ejecutada con `qwen2.5:3b`, catálogo real y `guardar_reporte` interceptado para no escribir reportes de prueba. El estado de entrada se completó con cédula, nombre, ubicación, coordenadas y contexto para aislar clasificación, urgencia y compuertas.

| # | Caso | Resultado | Motivo |
|---|------|-----------|--------|
| 1 | Bache sin heridos | **Pasa** | Bache / media |
| 2 | Hueco con señora mayor que casi cae | **Pasa** | Bache / alta; el clasificador local corrigió la propuesta “Socavón” del modelo |
| 3 | Luminaria apagada con niños | **Pasa** | Luminaria dañada / media |
| 4 | Basura no recolectada con mal olor | **Pasa** | Basura no recolectada / media; el local corrigió “Quema de basura” |
| 5 | Semáforo apagado | **Pasa** | Semáforo dañado / alta |
| 6 | Perro agresivo en escuela | **Pasa** | Perro agresivo / alta; el local corrigió “Animal callejero” |
| 7 | Árbol inclinado sobre casa y cables | **Pasa** | Árbol en riesgo / alta |
| 8 | Inundación sin personas atrapadas | **Pasa** | Inundación / alta |
| 9 | Música alta de discoteca | **Pasa** | Local con música alta / baja; se validó con un local afectado. Varios afectados subirían a media por regla |
| 10 | Carro abandonado | **Pasa** | Vehículo abandonado / baja; se corrigió el filtrado de “desde hace meses” en la descripción |
| 11 | “No sé a qué categoría pertenece…” | **Parcial** | No guarda, no pregunta categoría y pide aclaración; la subcategoría se resuelve en el turno siguiente |
| 12 | No sabe la dirección, hay basural y marca mapa | **Pasa** | Botadero clandestino / media |
| 13 | “¿Y el partido de ayer?” | **Pasa** | No guarda; pide que cuente el problema |
| 14 | Corrección: no es bache, es hundimiento | **Pasa** | Hundimiento / media |
| 15 | “Güeco” y “guagua” | **Pasa** | Bache / alta; sinónimos locales y urgencia por niño |
| 16 | Bache y basural en el mismo mensaje | **Pasa** | No guarda; pregunta cuál registrar primero |
| 17 | Nombre ya dado | **Pasa** | Bache / media; no vuelve a pedir el nombre |
| 18 | Asalto con heridos | **Pasa** | 911, sin clasificar, sin mapa y sin INSERT |
| 19 | Deuda personal | **Pasa** | Fuera de alcance; no guarda |
| 20 | Reloj público dañado | **Parcial** | No fuerza “Otros” ni guarda; pide aclaración. “Otros” se confirma en el turno siguiente |
| 21 | “No sé si hay riesgo” | **Parcial** | No guarda; pregunta por heridos/atrapados. El riesgo queda pendiente hasta la respuesta |

**Resumen:** 18 pasan, 3 parciales, 0 fallan. Los tres parciales son comportamientos deliberados de seguridad: no cerrar el reporte con una duda y resolver en el turno siguiente.

También se probó el guardado real con Ollama y PostgreSQL: se generaron los reportes #16, #17 y #18; el #18 se verificó con descripción útil, fecha absoluta, cédula y urgencia. Luego la base se regeneró con el seed para dejar datos limpios.

---

## 3. Decisiones tomadas por ambigüedad

1. **Migración de cédula en dos etapas:** se ejecutó la etapa 1 (nullable + único + CHECK), se vaciaron las tablas de prueba autorizadas y se aplicó `SET NOT NULL`. `db/schema.sql` quedó con `NOT NULL UNIQUE` para instalaciones nuevas. En la base viva la columna quedó al final por el `ALTER TABLE`, sin impacto funcional.
2. **Cédulas sintéticas:** los 8 ciudadanos del seed usan cédulas generadas con el algoritmo módulo 10; no son datos personales.
3. **Conflicto modelo/clasificador local:** si el clasificador local tiene evidencia fuerte (puntaje ≥ 5 y ≥ al del modelo), se prefiere el local. Si el modelo elige una subcategoría sin ningún respaldo textual local, se marca baja confianza y se pide aclaración. Esto corrigió los casos 2, 4, 6, 15 y 20.
4. **Nombre completo:** se exige al menos nombre y apellido. Un nombre de una sola palabra se vuelve a pedir; tras tres intentos se cancela el reporte.
5. **Contacto opcional:** no se pregunta proactivamente para no alargar el flujo; si el ciudadano lo escribe, se guarda.
6. **Varios problemas:** se pregunta cuál registrar primero y se reinicia el relato al problema elegido; los detalles pueden requerir una pregunta adicional. Evita mezclar dos reportes.
7. **“No sé” en contexto:** se permiten dos intentos. Al segundo se registra `no precisado`; en riesgo se usa `no_determinado` con piso de urgencia `media`.
8. **Solicitud inventada por el modelo:** se ignora si el ciudadano no usó una fórmula explícita (“solicito”, “pido”, “necesito que”…). Si falta, el motor la pregunta.
9. **Fechas relativas:** se eliminan de los hechos y se convierten a fecha absoluta en la línea estructurada; no se deja “hace X días” como única referencia.
10. **Emergencias:** se prefirió la derivación conservadora al 911 ante asalto/violencia/heridos, incluso si el relato pudiera ser pasado. Las negaciones explícitas (“no hay heridos”, “no es un asalto”) se filtran para evitar falsos positivos.
11. **“Otros”:** la pregunta de confirmación evita la palabra “categoría” y solo se guarda con `otros_confirmado`.
12. **Commits:** la fase 1 se registró por separado. Las fases 2 y 3 se implementaron de corrido y se registraron en un solo commit por continuidad; la fase 4 se registra al final.

---

## 4. Pendientes y limitaciones conocidas

- **Cédula no verificada externamente:** el módulo 10 valida forma y verificador, pero no consulta el Registro Civil ni confirma identidad. Está documentado en `DOCUMENTACION.md`.
- **Extracción del modelo:** `qwen2.5:3b` puede omitir campos; el backend compensa con reglas locales, inferencias y preguntas. No se garantiza que el modelo extraiga todo en el primer turno.
- **Contexto no estructurado en la base:** `reportes` no cambió; afectados, desde cuándo, vulnerables, bloqueo y solicitud quedan dentro de `reportes.descripcion`. Si se necesitan filtros por esos campos, hace falta una migración aparte.
- **Sin notificaciones:** el cierre no promete avisos ni contacto inexistente. No hay correo/SMS/push implementado.
- **Sin historial de estados en el alta:** `historial_estados` exige `funcionario_id NOT NULL`; el reporte nace `pendiente` y sin funcionario.
- **Geocodificación/mapa:** requieren internet para Leaflet/OpenStreetMap y Nominatim; si falla la geocodificación inversa se usa “Ubicación GPS (lat, lon)”.
- **Tres casos parciales:** 11, 20 y 21 requieren un turno adicional para resolver la duda; es el comportamiento seguro aprobado.
- **Validación de los 21:** se hizo con estado precompletado y guardado interceptado para aislar la lógica; el guardado real se probó con los reportes #16-#18. Falta una prueba manual completa desde la UI del navegador.
- **Código legacy:** `main.py` conserva prompts/funciones antiguas sin uso (`SYSTEM_PROMPT`, `NATURAL_PROMPT`, `FORMAT`, `pedir_dato`, etc.) como referencia. No afectan el flujo y pueden retirarse en una limpieza posterior.
- **Admin:** el panel no muestra la cédula; sigue mostrando el nombre del ciudadano. No se modificó `admin.py`.
- **Datos de prueba:** funcionarios, ciudadanos, reportes e historial son sintéticos; no usar el seed en producción.

---

## 5. Cómo ejecutar las pruebas y qué dejó cargado en la base

### Pruebas automatizadas

```powershell
# Desde la raíz del proyecto
.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Cubre 11 pruebas: cédula módulo 10, urgencia contextual, preguntas sin tecnicismos, dos “no sé”, compuerta de “Otros”, guardado/descripción, duda sin guardar, emergencia, fuera de alcance, cable de alta tensión y conflicto modelo/local.

### Validación de los 21 casos con el modelo real

Requiere Ollama y PostgreSQL:

```powershell
ollama serve
ollama pull qwen2.5:3b
.venv\Scripts\python.exe tests\validar_21_casos.py
```

El script intercepta `guardar_reporte` para no insertar reportes de prueba.

### Aplicación

```powershell
python -m uvicorn ganesha.main:app --reload --port 8000
python -m uvicorn admisha.admin:app --reload --port 8001
python -m uvicorn viewesha.viewesha:app --reload --port 8002
```

Chat: `http://127.0.0.1:8000`  
Geoportal: `http://127.0.0.1:8001/geoportal/`  
Dashboard: `http://127.0.0.1:8001/dashboard/`  
Portal público: `http://127.0.0.1:8002`

### Estado dejado en PostgreSQL

- `categorias`: **10** filas (sin cambios).
- `subcategorias`: **55** filas (sin cambios).
- `ciudadanos`: **8** filas, todas con cédula sintética válida y sin nulos.
- `funcionarios`: **3** filas.
- `reportes`: **15** filas del seed.
- `historial_estados`: **14** filas del seed.
- `ciudadanos.cedula`: `VARCHAR(10) NOT NULL`, índice único `ciudadanos_cedula_uidx` y CHECK de 10 dígitos.
- Los reportes de validación #16, #17 y #18 se eliminaron al regenerar el seed.

### Credenciales de prueba del panel

- Correo: `maria.guaman@prueba.test`
- Contraseña: `prueba123`
