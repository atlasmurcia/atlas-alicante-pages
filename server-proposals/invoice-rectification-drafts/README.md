# Borrador de rectificativa con fecha elegida · Alicante

1. Abrir la factura emitida desde la ficha o Caja y elegir fecha, abono y motivo.
2. En fecha futura, pulsar **Guardar borrador sin emitir**. Volver a la ficha o a Caja permite recuperarlo y revisarlo.
3. En el día seleccionado, pulsar **Confirmar y emitir rectificativa**. No existe tarea programada ni se emite si no se pulsa. Para cambiar el día hay que guardar el borrador otra vez y confirmar después en su fecha real de expedición. Para una emisión hoy y sin borrador previo, la confirmación directa sigue disponible.
4. Si el saldo cambió porque alguien emitió otro abono, se exige revisar y volver a guardar antes de confirmar. Si el borrador se ha cambiado o eliminado desde otra sesión, reabrir la factura y revisar.

El borrador no es un documento fiscal, no usa número de factura, no se muestra en ventas ni informes fiscales y no se envía a nadie. Solo pueden prepararlo o eliminarlo los perfiles que pueden emitir rectificativas en esa clínica. Los borradores no se guardan en localStorage ni se comparten entre clínicas. La confirmación reutiliza la RPC fiscal V2 y la misma referencia si el navegador no recibe respuesta, evitando duplicados. Para revertir, revertir la interfaz; no borrar documentos ya emitidos.

Desplegar primero `../invoice-rectification-v2/migration.sql`, después `migration.sql`, y antes de fusionar la interfaz confirmar ambas firmas y ACL por catálogo. Usar solo datos ficticios en las pruebas; comprobación después de publicación sin pulsar ningún botón de emisión ni crear registros reales.
