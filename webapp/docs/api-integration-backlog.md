# Pendientes de integración API e interfaz

Estado actualizado: 9 de diciembre de 2026. Este archivo separa endpoints que faltan por consumir de capacidades cuya interfaz aún está pendiente. Confirmar cada contrato con `backend/openapi.yaml` y los routers antes de implementar.

## En curso

- [x] Objetivos de aprendizaje en `RoadmapPage`: formulario, lista, completar y archivar.
- [x] Materiales generados en `MaterialsPage`: listado paginado y detalle.

## Exámenes

- [ ] Revisión manual de respuestas de desarrollo: definir rol revisor y pantalla de coordinación antes de llamar `PUT .../answers/{answerId}/review`.
- [x] Recuperación de estado/resultado de intento mediante GET y restauración de respuestas disponibles.

## Cuenta

- [ ] Verificación de correo: solicitar código y confirmar código.
- [ ] Recuperación de contraseña: solicitar y confirmar restablecimiento.
- [ ] Eliminación de cuenta: confirmación explícita, resultado de solicitud y salida de sesión.

## Conversaciones y documentos

- [ ] Eliminar conversación desde la lista de chats.
- [ ] Descargar documentos desde biblioteca/materiales.
- [ ] `POST /conversations/direct`: decidir si se requiere chat efímero; el chat actual crea conversaciones persistentes.

## Aprendizaje

- [x] Progreso por concepto mostrado en `RoadmapPage`.
- [x] Completar objetivos de aprendizaje en `RoadmapPage`.
- [ ] Flujo automático de brechas desde intentos: falta listado de intentos y asociación pregunta-concepto. Los endpoints actuales tienen adaptadores y OpenAPI documentado.
- [ ] Consultar y mantener conceptos, alias y prerrequisitos; definir primero una pantalla de edición para coordinadores.

## Actividad y notificaciones

- [ ] Definir ubicación y comportamiento de bandeja global de actividad/notificaciones.
- [ ] Definir vista de notificaciones por curso.

## Contrato OpenAPI

- [ ] Añadir operaciones que aún faltan respecto de las rutas backend: auth account, catálogo de conceptos/alias/prerrequisitos y descarga documental.
- [x] Documentar endpoints actuales de aprendizaje personalizado.
- [x] Alinear el esquema de progreso: backend devuelve lista de dominio por concepto.
- [x] Documentar operaciones y esquemas de objetivos de aprendizaje.

## Pruebas

- [ ] Añadir pruebas de interfaz para objetivos, revisión de examen, cuenta, documentos y brechas según cada entrega.
- [ ] Conservar pruebas de servicio para método/ruta, payload, envelope, DTO, paginación y errores HTTP.
