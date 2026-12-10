# Endpoints del backend sin consumo desde la interfaz

Inventario estático revisado el 7 de diciembre de 2026 comparando las rutas registradas en `backend/api/app.py` y sus routers con las llamadas de `webapp/src/services/`. “Sin consumo” significa que no se encontró una llamada desde el frontend; no implica que el endpoint esté obsoleto ni que deba eliminarse. Rutas de administración/operación pueden estar destinadas a otros clientes.

## Bloqueo backend: generación de exámenes

El frontend llama los endpoints correctos y el contrato coincide con `backend/api/routes/exams.py` y `backend/api/routes/jobs.py`. Sin embargo, `POST /api/v1/courses/{courseId}/exams` solo encola un trabajo `generate_exam`. En el Compose actual, `chat-worker` reclama únicamente `generate_chat` y `genz llama los endpoints correctos y adapta los formatos de pregunta según el contrato. También encontré un bloqueo del backend: POST /exams encola el trabajo, pero el chat-worker de Compose no procesa trabajos generate_exam. Por eso el examen no llega a publicarse. Lo documenté, junto con los endpoints sin consumo frontend, en unused-api-endpoints.md.erate_lesson`; no existe un consumidor que procese `generate_exam`. El README raíz también indica que la generación aún requiere un consumidor aparte. Por eso, en el despliegue descrito, el trabajo queda en cola y nunca publica el examen, aunque la API responda `202` correctamente. Se requiere implementar y desplegar el worker de exámenes para resolver la generación; la interfaz ahora informa el progreso durante el plazo de 15 minutos y muestra un aviso si el servidor no termina el trabajo.

## Exámenes

La interfaz usa listar y generar exámenes, consultar el trabajo, leer la definición, iniciar el intento y entregar respuestas. Siguen sin consumo estos endpoints:

| Método y ruta | Uso disponible en backend |
| --- | --- |
| `GET /api/v1/courses/{courseId}/exams/{examId}/attempts/{attemptId}` | Consultar el estado y resultado de un intento. |
| `PUT /api/v1/courses/{courseId}/exams/{examId}/attempts/{attemptId}/answers/{answerId}/review` | Revisar manualmente respuestas de desarrollo. |

## Cuenta, membresías y eliminación

| Método y ruta | Función |
| --- | --- |
| `POST /api/v1/auth/email-verification/request` y `/confirm` | Solicitar y confirmar verificación de correo. |
| `POST /api/v1/auth/password-reset/request` y `/confirm` | Solicitar y completar recuperación de contraseña. |
| `DELETE /api/v1/users/me` y `DELETE /api/v1/courses/{courseId}` | Solicitar eliminación de cuenta o curso. |

## Conversaciones, documentos y materiales

| Método y ruta | Función |
| --- | --- |
| `DELETE /api/v1/courses/{courseId}/conversations/{conversationId}` | Eliminar una conversación. |
| `POST /api/v1/courses/{courseId}/conversations/direct` | Crear una conversación directa. |
| `GET /api/v1/courses/{courseId}/documents/{documentId}/status` | Consultar el procesamiento de un documento. |
| `GET /api/v1/courses/{courseId}/documents/{documentId}/download` | Descargar un documento. |
| `GET /api/v1/courses/{courseId}/materials` y `GET /api/v1/courses/{courseId}/materials/{materialId}` | Listar y consultar materiales generados (lecciones/resúmenes). |

## Aprendizaje, actividad y sesiones

| Método y ruta | Función |
| --- | --- |
| `GET /api/v1/activity` | Consultar actividad reciente. |
| `GET /api/v1/notifications`, `GET /api/v1/courses/{courseId}/notifications` | Notificaciones globales y del curso. |
| `POST /api/v1/courses/{courseId}/knowledge-graph/learning-gaps/preview`, `/accept` | Detectar y aceptar brechas de aprendizaje. |
| `GET /api/v1/courses/{courseId}/knowledge-graph/learning-gaps/accepted`, `/personalized` | Consultar brechas aceptadas y grafo personalizado. |
| `POST /api/v1/courses/{courseId}/lessons` | Generar una lección desde un nodo del grafo. |
| `GET /api/v1/courses/{courseId}/study-sessions/{sessionId}` | Consultar una sesión de estudio específica. |
| `GET /api/v1/courses/{courseId}/progress` | Consultar dominio del curso. |
| `GET /api/v1/courses/{courseId}/concepts/{conceptId}/aliases` | Consultar alias de un concepto. |
| `POST /api/v1/courses/{courseId}/concepts`, `/concepts/{conceptId}/aliases`, `/concepts/{conceptId}/prerequisites` | Mantener conceptos, alias y prerrequisitos. |
| `GET /api/v1/courses/{courseId}/learning-goals`, `POST` sobre `learning-goals`, `PATCH /api/v1/courses/{courseId}/learning-goals/{goalId}` | Consultar y mantener objetivos de aprendizaje. |

El cliente sí consulta el resumen del dashboard, el grafo del curso, miembros e invitaciones; también usa gestión de cursos, sesiones, vista previa/aplicación del grafo, metadatos y eliminación de documentos. Esas rutas se excluyeron de este inventario.

## Siguiente paso

Antes de integrar cualquiera de estas rutas, confirmar su contrato en `backend/api/routes/` y `backend/openapi.yaml`, definir el consumidor esperado y agregar el adaptador y los tipos frontend correspondientes. Algunas capacidades pueden ser futuras o administrativas.
