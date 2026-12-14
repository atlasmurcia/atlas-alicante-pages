# Aviso opcional al cambiar una cita existente

Candidato preparado para Murcia y Alicante. No instalado ni publicado.

## Comportamiento

Solo en edición de una cita real ya guardada y vinculada al mismo paciente,
cuando cambia su fecha o su hora, se muestra la elección solicitada. También
se cubre el arrastre que cambia la hora. Cambiar solo el recurso/profesional,
las notas o la duración no ofrece envío. Las citas nuevas, contactos internos,
cancelaciones, restauraciones y reprogramaciones que crean otra cita conservan
sus rutas actuales.

Guardar sin enviar usa la operación actual. Volver sin guardar o Escape no
modifica la cita. Guardar y avisar añade a esa escritura un identificador de
operación estable. Los reintentos de esa operación reutilizan la fila exacta,
incluido el historial y la versión esperada, para no generar escrituras nuevas.
El puente devuelve ID, versión, paciente y horario efectivos del servidor.
Solo tras verificarlos se pide el envío, sin pasar teléfono ni texto del cliente.

Texto elegido por Ana, con fecha y hora de Europe/Madrid:

> Hola, desde Fisiosport-EVENSO te informamos que tu cita se ha cambiado al [FECHA] a las [HORA]. ¡Te esperamos!

## Registro y duplicados

El disparador AFTER UPDATE genera el registro de aviso en la misma transacción
que el cambio de cita: si falla el guardado no queda intención de envío. No
crea registros para inserciones ni cuando no cambia el minuto de inicio. El
horario previo se contrasta con OLD y el nuevo con NEW. Se conserva el control
de versión y los disparadores de citas existentes.

La tabla registra queued, sending, sent, failed o uncertain, autor, operación,
cita, paciente, horarios, ID del proveedor y error. El acceso directo de los
usuarios está revocado y RLS está activado. El disparador usa una función
SECURITY DEFINER en un esquema privado porque el usuario no puede insertar
avisos directamente; verifica auth.uid() y agenda_write y no actualiza citas.
La consulta de no contactar es SECURITY INVOKER, solo ejecutable por el servidor.

El emisor comprueba agenda_write y patients_write en esa clínica y organización,
resuelve el teléfono exclusivamente de la ficha vinculada y respeta no contactar.
Solo un proceso puede reclamar queued -> sending con UPDATE condicional. Un
reintento devuelve el estado persistido. No se repiten llamadas al proveedor
ante una respuesta perdida, incluso si WhatsApp aceptó el mensaje pero falló
el registro posterior. Nunca se muestra enviado sin ID confirmado del proveedor.
Si la cita se ha vuelto a modificar, el aviso antiguo no se envía.

No se cambia whatsapp-send ni appointment-reminders. El aviso transaccional de Alicante usa una ruta interna de la función específica, sin modificar la pausa ni el traspaso de conversaciones de IA. Mantiene la reserva de envío, los permisos, la ventana de conversación y el registro en el historial.
En particular, el texto libre requiere una conversación recibida dentro de
24 horas. Fuera de ella se registra failed y se explica que hace falta una
plantilla aprobada de cambio de cita. No se sustituye el texto por otra plantilla,
no se registra una aprobación inexistente y no se modifica Meta desde este PR.
Para cubrir ese caso debe aprobarse el texto como plantilla y añadirse su ruta
en una revisión posterior del emisor existente.

## Comprobaciones

Sin conexiones al CRM ni mensajes reales:

- appointment-change-notice.cjs: criterio de horario, nuevas/canceladas/contactos,
  misma fila en reintentos, confirmación de identidad y fecha, envío único,
  fallos/estado incierto, texto exacto, cambio horario de Madrid, teléfono,
  envío concurrente, falta de permisos, no contactar y ventana de WhatsApp.
- appointment-change-notice-integration.cjs: ejecuta el manejador real de Guardar
  y el adaptador central extraídos de agenda.html, con transportes simulados.
  Cancelar/sin enviar/enviar, nuevas/sin cambio horario, doble clic, esperar
  confirmación, respuesta incorrecta y fallo de WhatsApp después de guardar.
- appointment-change-notice-database.cjs: PostgreSQL local PGlite 0.5.17;
  intención atómica, actualización silenciosa, permiso privado, versión/horario,
  rollback, unicidad de la operación y reclamación que solo gana una vez.
- Revisión visual del diálogo, cancelación, guardado silencioso, error de
  guardado y fallo parcial de WhatsApp en navegador, con datos ficticios.
- Sintaxis de 138 scripts inline de Alicante y 141 de Murcia; módulo y adaptador
  de servidor analizados. git diff --check.

Ejecutar las pruebas:

    node tests/appointment-change-notice.cjs
    node tests/appointment-change-notice-integration.cjs
    PGLITE_PATH=/ruta/a/@electric-sql/pglite node tests/appointment-change-notice-database.cjs

## Instalación y publicación pendientes

Este cambio de comunicaciones y de servidor requiere revisión humana antes de
aplicarlo. El procedimiento de Murcia reserva los cambios de envío a Rubén.
No se han instalado funciones/disparadores ni alterado registros de producción.
Solo se leyeron definiciones y configuración de WhatsApp, sin pacientes/citas.

Orden para una instalación autorizada:

1. Revisar database.sql contra las definiciones reales, las restricciones de
   appointments y las funciones de permisos/teléfono. Comprobar que los nombres
   nuevos están libres; la migración es de instalación única, sin DROP ni borrado.
2. Instalar database.sql en cada proyecto y verificar definiciones, privilegios,
   RLS y recomendaciones de seguridad. No crear citas reales para probar.
3. Desplegar edge/index.ts y edge/notify.mjs como appointment-change-notify.
   Autoriza cada petición mediante getUser y permisos de clínica, aunque se
   despliegue sin verificación JWT del gateway como el emisor actual. Usa los
   secretos ya presentes en el servidor; no precisa incluirlos en el cliente.
4. Publicar las respectivas PR de interfaz, cada una desde su main y raíz.
   No publicar el cliente antes del servidor. Comprobar archivos publicados
   por separado del resultado de la fusión.
5. Recepción: recargar ATLAS. No hay correcciones manuales de citas ni mensajes
   anteriores. La primera comprobación real exige identificar la cita/paciente
   y autorizar explícitamente su cambio y su aviso, o usar una prueba acordada.

Reversión: revertir primero la PR de interfaz. Retirar el disparador si se
requiere, conservando el registro de avisos; no borrar citas ni mensajes.

## Salvaguardas de la revisión de instalación

La captura queda limitada a este centro. Antes de enviar se valida la revisión exacta guardada y se vuelve a leer la cita; un aviso de una versión anterior no se reutiliza. Solo el usuario que pidió el aviso puede reclamarlo. Un borrado permitido por el flujo original no queda bloqueado por la auditoría: la referencia se desvincula y la auditoría conserva el resultado. No hay reenvío automático. El caso fuera de 24 horas sigue sin envío ni plantilla activa.

## Paridad con Murcia

En Alicante, el aviso de cita no activa la toma de control humano. Los envíos manuales por el emisor general conservan su política. La función específica utiliza también `edge/appointment-transport.mjs`; incluir este archivo al desplegarla. Prueba local adicional: `node tests/appointment-change-transactional-transport.cjs`. Los secretos se leen del entorno, nunca se incorporan al repositorio.
