# Alicante: saturación y recuperación de la agenda

## Diagnóstico del 22/12/2026

La pantalla devolvió `PGRST003` y errores de tiempo de espera al cargar pacientes
y citas. El servicio de datos notificó una tasa elevada de errores. Se
identificaron estos defectos concretos; no se ha demostrado que sean la única
fuente de carga del proyecto:

- El sondeo de cambios consulta la última `appointments.updated_at` incluyendo
  filas eliminadas. El índice de revisión existente solo incluía filas con
  `deleted_at IS NULL`, por lo que no sirve para esa consulta. Las estadísticas
  acumuladas mostraban 7.156 ejecuciones y una media de 1.121 ms; esa media
  histórica no es una medición de latencia de la agenda completa.
- Tras un fallo inicial, los temporizadores volvían a activar la carga sin
  espera progresiva. Pacientes se reintentaba a los 700 ms y, tras dos fallos,
  se abría un aviso modal. El padre no agrupaba las lecturas del directorio.
- La promesa inicial de pacientes podía resolverse con `false`; la agenda no
  comprobaba ese resultado. Un nuevo intento podía mapear citas antes de que
  se recuperase el directorio de pacientes.

## Corrección del servidor ya aplicada

La migración `appointments_revision_probe_full_index` añadió
`appointments_org_clinic_revision_all_idx` sobre organización, clínica y
`updated_at DESC`, sin excluir eliminaciones. El SQL está conservado en
`server-proposals/agenda-revision-index.sql`. Se aplicó con límites de bloqueo
de 1 segundo y duración de 15 segundos a una tabla de aproximadamente 26 MB.
No modifica filas, funciones ni políticas.

Se verificaron `indisvalid=true`, `indisready=true` y el uso de `Index Only Scan`
en el servidor. La consulta diagnóstica ejecutada por la conexión de
administración tardó 0,345 ms, incluyendo sus dos subconsultas para obtener el
ámbito. No mide la red, la cola de PostgREST ni la evaluación de permisos de una
sesión de recepción, y no debe compararse directamente con la media histórica.
La comprobación de salud aún reflejaba errores en su ventana reciente; añadir
el índice no demuestra que todos los errores del servicio hayan desaparecido.

## Corrección de la web pendiente de publicación

- Una sola lectura de pacientes por ámbito y modo, compartida entre solicitudes
  simultáneas. El ámbito se captura al empezar la lectura.
- Se abortan las páginas de lectura de pacientes a los 25 segundos y las de
  citas a los 50 segundos, antes de los límites de espera de sus módulos.
  Los errores no se guardan como listas vacías en la caché. Los envíos de
  escritura y sus referencias de recuperación mantienen su funcionamiento.
- Pacientes y agenda reintentan con espera exponencial de 5 a 60 segundos y
  un pequeño desfase aleatorio. Los sondeos de revisiones esperan entre
  30 y 120 segundos tras errores. Un éxito reinicia la espera.
- La agenda espera a que terminen ambas lecturas y exige una confirmación
  positiva de pacientes. En un reintento consulta su estado actual, incluso si
  la promesa del primer intento terminó en error.
- Las citas ya visibles se conservan cuando falla una actualización. El primer
  fallo deja un aviso visible y permite recuperar la conexión automáticamente,
  sin un diálogo que bloquee la pantalla.
- No se inician lecturas de agenda o pacientes con el documento oculto. La URL
  del módulo renueva su caché mediante `agendaRecovery=20261222`.

## Validación

- `node tests/agenda-load-recovery.cjs`: 16 escenarios sintéticos de errores,
  recuperación, coalescencia, aislamiento del ámbito, respuestas incompletas,
  vencimiento y cancelación de lecturas, y notificación de eliminaciones.
- `node tests/agenda-load-concurrency.cjs`: se mantiene el solapamiento de las
  lecturas de citas y pacientes y la espera antes de mapear resultados.
- `node tests/budget-refresh.cjs`: 20 escenarios existentes de presupuestos;
  el arnés del sondeo avanza el tiempo entre comprobaciones.
- `node tests/agenda-revision-index.cjs`: requiere `@electric-sql/pglite`.
  Ejecuta el mismo SQL con 14.000 filas ficticias, comprueba idempotencia,
  validez del índice, cambio del plan y detección de eliminaciones.
- Se analizaron sintácticamente los scripts inline completos de los dos
  documentos modificados. `main` ya termina con un bloque de script incompleto
  en `agenda.html`, que permanece intacto y queda fuera de esta comprobación;
  no se ha atribuido a ese bloque el error de conexiones observado. Los
  escenarios de la aplicación no se conectaron a producción.

Las pruebas se ejecutaron con Node del entorno de herramientas; para las
pruebas existentes se proporcionó el directorio del repositorio como ruta de
trabajo. PGlite se cargó desde el paquete local disponible, sin instalarlo en
el proyecto ni acceder a servicios de producción.

## Publicación y seguimiento

La web se entrega en una rama desde `main` y requiere autorización antes de
fusionarse. Verificar GitHub Pages desde `main` y la raíz, el despliegue y la
agenda servida por separado. El índice ya aplicado beneficia también a los
clientes anteriores; no depende del despliegue estático. Tras publicar, las
sesiones necesitan recargar la página para usar el nuevo control de cargas.

El éxito de las pruebas sintéticas no demuestra por sí solo la recuperación
permanente del servicio. Comprobar la tasa de errores del servicio de datos
después de que transcurra su ventana reciente y revisar cualquier fuente de
carga persistente antes de dar el incidente por cerrado.
