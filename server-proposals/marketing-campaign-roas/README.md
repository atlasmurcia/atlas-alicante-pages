# Retorno de campañas y facturación

`report.sql` es una propuesta para la función de servidor `atlas_marketing_campaign_roas`. No es una migración y no modifica las facturas ni los pagos. Requiere revisión y aplicación controlada por la persona responsable del backend.

## Criterio de facturación

- Solo se consideran facturas vinculadas a pagos de pacientes posteriores a su primer lead de Meta.
- Se suman documentos `issued` y originales con estado `rectified`. Las rectificativas R1 se restan por su importe absoluto, conforme a `atlas_rectify_sales_invoice`.
- Se informa como `invoiced_amount`, separado del importe de presupuestos aceptados y de los cobros netos.
- Las facturas de pacientes sin campaña única confirmada se muestran en `pending.invoiced_unassigned`.

La atribución toma primero un ID de campaña verificado del lead y usa `whatsapp_ad_attribution` como respaldo cuando el lead tiene una sola campaña registrada. Si hay varias campañas en WhatsApp o hay contradicción con el ID del lead, el paciente queda pendiente. Los IDs de campaña de los registros actuales de WhatsApp coinciden con la tabla de gasto de Meta.

Cuando el paciente tiene campañas distintas, la propuesta puede resolverlo por una cita completada, un presupuesto aceptado o un pago posterior vinculado al lead. Si los vínculos directos apuntan a campañas distintas, la facturación y el cobro permanecen pendientes. Se observaron 17 citas y 16 presupuestos vinculados a leads Meta; la función nueva usará esos campos al calcular las conversiones.

## Revisión necesaria antes de publicar

- Probar en entorno sintético un pago facturado, una rectificativa completa y una campaña ambigua.
- Comparar las sumas por paciente con documentos de prueba, sin usar datos de pacientes de producción.
- Aplicar primero la función SQL en backend según su flujo de cambios; después publicar la interfaz para que aparezca la columna de facturación.
