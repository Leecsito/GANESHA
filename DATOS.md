# Datos de GANESHA

## Procedencia

| Origen | Contenido | Clasificación |
|---|---|---|
| `db/schema.sql` | 10 categorías y 55 subcategorías del catálogo municipal | **Sintético/elaborado por el equipo**; no es un dataset oficial |
| `db/seed_test.sql` | 3 funcionarios, 8 ciudadanos, 15 reportes y 14 cambios de estado | **Sintético**; solo para pruebas locales |
| `tests/` | Cédulas, nombres, teléfonos y correos de prueba | **Sintético** |
| `validar_21_casos.py` | 21 relatos de prueba con estado precompletado | **Sintético**; no escribe reportes porque intercepta `guardar_reporte` |
| `docs/EQUIPO.md` y `README.md` | Datos de los integrantes del equipo | **Real**; se listan abajo |
| Base PostgreSQL local | Datos creados durante pruebas manuales y validaciones | **Mixto**; no forma parte del repositorio versionado |

No se utiliza un dataset externo. El catálogo de categorías y subcategorías fue elaborado por el equipo para el contexto de Riobamba.

## Seed sintético

`db/seed_test.sql` crea:

- 3 funcionarios con correos `@prueba.test` y contraseña de demostración `prueba123` (hash MD5).
- 8 ciudadanos con cédulas `01000000xx`, teléfonos `099000000x` y correos `@prueba.test`.
- 15 reportes con coordenadas, descripciones y estados de ejemplo.
- 14 filas de historial de estados.

Los nombres, cédulas, teléfonos, correos y direcciones del seed son ficticios. No deben usarse como datos reales ni cargarse en producción.

## Estado de la base local de desarrollo

Al cierre de esta revisión, la base local usada para pruebas contiene:

| Tabla | Filas |
|---|---:|
| `categorias` | 10 |
| `subcategorias` | 55 |
| `ciudadanos` | 11 |
| `funcionarios` | 3 |
| `reportes` | 21 |
| `historial_estados` | 20 |
| `reportes_adjuntos` | 9 |

Esas cifras incluyen registros creados por validaciones manuales y no coinciden con el seed de 15 reportes. La base local no se versiona; el repositorio solo contiene el esquema y el seed.

## Datos personales reales detectados

Se detectaron los siguientes datos reales. **No se eliminaron**, tal como se solicitó. Si se usa la base local para una demo pública, deben revisarse antes de mostrarla.

### Integrantes del equipo

| Nombre | Cédula | Correo |
|---|---|---|
| Juan Carlos Tapia Gavidia | `0606013761` | `juanc.tapia@unach.edu.ec` |
| Henry Nicolas Flores Redroban | `1753688256` | `henry.flores@unach.edu.ec` |
| Paul Alexander Lluguin Garces | `0605567494` | `paul.lluguin@unach.edu.ec` |
| Edwin Stalin Calero Rochina | `0250336971` | `edwin.calero@unach.edu.ec` |

Estos datos aparecen en `docs/EQUIPO.md` y en la tabla de integrantes de `README.md`.

### Registro real en la base local

| Campo | Valor |
|---|---|
| `ciudadanos.id` | 9 |
| Nombre | Juan Carlos Tapia Gavidia |
| Cédula | `0606013761` |
| Teléfono | `0990000000` |
| Correo | `juanc.tapia@unach.edu.ec` |
| Reportes vinculados | #16 `EHX2E-2XVQ5`, #17 `NKN95-2KDPU`, #25 `TJCAB-WGWMH`, #26 `AAZRG-FJDNS` |

El teléfono `0990000000` parece un valor de prueba, pero está asociado al registro real. No se encontraron otros teléfonos o correos personales fuera de los datos sintéticos y de los integrantes.

## Qué datos se guardan

- `ciudadanos`: cédula, nombre, teléfono, correo, hash PBKDF2 de la cuenta y fecha de creación.
- `funcionarios`: nombre, correo y hash MD5 de la contraseña de demostración.
- `reportes`: ciudadano, categoría/subcategoría, código público, ubicación textual, latitud/longitud, urgencia, descripción, estado, funcionario asignado y fecha.
- `historial_estados`: funcionario, estado anterior/nuevo y fecha del cambio.
- `reportes_adjuntos`: token, ruta local, MIME, dimensiones, hash SHA-256, descripción de visión, probabilidad, categoría/subcategoría sugerida, banderas de privacidad y fechas.
- Archivos de foto en `ganesha/adjuntos/`, ignorados por Git.

## Qué nunca se expone públicamente

- `GET /api/publico/panel` no devuelve cédula, nombre, teléfono, correo, `ciudadano_id`, `funcionario_id`, nombre de funcionario, `id` numérico, código de seguimiento, descripción, ubicación textual ni adjuntos.
- Los reportes públicos solo tienen ocho claves: categoría, subcategoría, estado, urgencia, fecha, fecha de cierre, latitud y longitud redondeadas a 3 decimales.
- Las zonas públicas agrupan mínimo 3 reportes, usan calle/sector sin números de casa y nunca devuelven coordenadas.
- La consulta “Mi reporte” exige código + últimos 4 dígitos de la cédula y no revela qué dato falló.
- La evidencia fotográfica solo se sirve a funcionarios autenticados con `X-Funcionario-Id`; la descripción de visión no sale del detalle administrativo.
- El portal público no incluye conversaciones, audios ni historiales clínicos/personales.

## Retención y riesgos

- Las fotos temporales vencen a las 24 horas; las vinculadas no tienen purga automática.
- El audio nunca se persiste.
- Las sesiones de cuenta y los rate limits viven en memoria y se pierden al reiniciar.
- El login administrativo usa MD5 y `localStorage`; es una demostración, no autenticación de producción.
- La cédula se valida con módulo 10, pero no se verifica contra el Registro Civil.
