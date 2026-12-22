# Agenda de Alicante: primera carga por etapas

Actualización sobre la recuperación de conexiones de #198.

La agenda seguía esperando al directorio completo de pacientes, sus pagos,
deudas y fotos. En el navegador se observaron páginas de 1.000 fichas con
respuestas correctas que tardaban alrededor de 1,6 segundos cada una y
transportaban más de medio megabyte de contenido sin comprimir. La suma de
páginas y consultas auxiliares podía superar el límite global de la lectura,
abortar los datos ya descargados y volver a empezar. El índice de revisión
aplicado anteriormente no elimina ese coste de descarga.

La primera lectura de citas se limita al día elegido. A partir de esas citas se
piden únicamente las fichas referenciadas, en lotes de hasta 100 identificadores.
Se mantienen todos los campos originales de esas fichas y los mismos cálculos
de ingresos, deuda y fotografías, restringiendo también sus consultas auxiliares
a ese lote. La confirmación de las fichas necesarias sigue siendo obligatoria
antes de mapear las citas; nunca se interpreta un error como una agenda vacía.

La lectura completa se inicia después del primer evento de agenda cargada. Su
límite pasa a 120 segundos en el padre y 135 en el módulo, sin afectar a los
límites de las escrituras. Una lectura de fondo lenta no bloquea la navegación
a otro día: las fichas que falten se consultan por separado. El listado y la
búsqueda distinguen el directorio todavía en carga de un resultado vacío. Las
actualizaciones posteriores vuelven a ampliar la ventana de citas a ±14 días.

`patients:list` solo admite un ámbito explícito de hasta 100 pacientes por
llamada. Un ámbito vacío devuelve una lista vacía sin consultar el directorio;
uno demasiado grande produce error. Las claves de coalescencia incluyen los
identificadores ordenados, el modo, la clínica, la organización y el usuario.
Todos los filtros de clínica y los permisos existentes se conservan. No hay
cambios de citas, pacientes, cobros, funciones SQL ni políticas.

Validación sintética: 25 escenarios en `tests/agenda-load-recovery.cjs`, la
regresión de carga de citas y 20 escenarios de presupuestos. Incluyen directorio
aplazado, lotes limitados, fichas ausentes, campos económicos y de contacto,
caducidad de lecturas, ámbito vacío y navegación con el directorio bloqueado.
Se compilaron los bloques inline completos; el bloque final incompleto que ya
existía en `main` no se modifica. Las pruebas no acceden a producción.

Verificar por separado el despliegue y la pantalla servida. El fallo previo de la prueba de orden de planificación sigue
documentado en #198; este cambio no modifica el planificador ni relaja pruebas.
