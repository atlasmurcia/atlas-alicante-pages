# Retorno de campañas y facturación

`report.sql` es una propuesta para la función de servidor `atlas_marketing_campaign_roas`. No es una migración y no modifica las facturas ni los pagos. Requiere revisión y aplicación controlada por la persona responsable del backend.

## Criterio de facturación

- Solo se consideran facturas vinculadas a pagos de pacientes posteriores a su primer lead de Meta.
- Se suman documentos `issued` y originales con estado `rectified`. Las rectificativas R1 se restan por su importe absoluto, conforme a `atlas_rectify_sales_invoice`.
- Se informa como `invoiced_amount`, separado del importe de presupuestos aceptados y de los cobros netos.
- Las facturas de pacientes sin campaña única confirmada se muestran en `pending.invoiced_unassigned`.

La atribución sigue usando la cohorte actual por campaña única y las coincidencias únicas de teléfono o nombre. La vinculación de campañas de WhatsApp y la asignación directa de citas/presupuestos por `lead_id` quedan fuera de este cambio y deben revisarse por separado antes de considerar completa la atribución.

## Revisión necesaria antes de publicar

- Probar en entorno sintético un pago facturado, una rectificativa completa y una campaña ambigua.
- Comparar las sumas por paciente con documentos de prueba, sin usar datos de pacientes de producción.
- Aplicar primero la función SQL en backend según su flujo de cambios; después publicar la interfaz para que aparezca la columna de facturación.
