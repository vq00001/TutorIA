# Integración de resultados de exámenes con brechas del grafo

## Problema actual

La vista previa de brechas necesita `results`: una lista de `conceptId`, `correct` y `total`, además de un `threshold` opcional. No existe hoy una operación para listar los intentos de un estudiante ni para consultar desde la interfaz los resultados que ya alimentan el cálculo de dominio. El frontend solo puede consultar un intento si ya conoce `attemptId`; esa respuesta tampoco es suficiente en todos los estados: el backend devuelve `answers` para estados `graded` y `needs_review`, mientras que para `in_progress`, `expired` e `invalidated` entrega la lista vacía.

El endpoint de brechas acepta puntajes agregados por concepto. Las respuestas de examen, sin embargo, se guardan por pregunta y no tienen una asignación contractual pregunta→concepto. El progreso de dominio ya produce evidencia agregada por concepto, pero su respuesta expone `score` y `evidence_count`, no `correct` y `total`. No es correcto convertir el score bayesiano en una cantidad de aciertos sin una regla de producto.

## Requisitos

- Obtener datos evaluados de exámenes que el estudiante ya entregó.
- Asociar cada respuesta/pregunta a un concepto del curso de forma explícita.
- Calcular `correct` y `total` por concepto sin inferirlos a partir de un porcentaje de dominio.
- Permitir seleccionar los conceptos y resultados que entran al análisis.
- Enviar una vista previa; permitir aceptar o descartar recomendaciones antes de persistir nodos personales.
- Mostrar nodos personales y recomendaciones aceptadas en un plan personalizado separado del grafo compartido del curso.
- Respetar la autorización del backend: las rutas personales requieren estudiante y curso activo.
- Tratar respuestas de desarrollo según `gradeStatus`; definir si pendientes/no evaluadas se excluyen del denominador.

## Endpoints involucrados

1. `GET /api/v1/courses/{courseId}/exams?limit=...`: exámenes publicados del curso. No devuelve intentos.
2. `GET /api/v1/courses/{courseId}/exams/{examId}`: preguntas y opciones. El contrato actual no asocia preguntas con conceptos.
3. `GET /api/v1/courses/{courseId}/exams/{examId}/attempts/{attemptId}`: estado y respuestas de un intento conocido. No lista intentos y en estados no evaluados puede devolver `answers: []`.
4. `GET /api/v1/courses/{courseId}/progress`: dominio y número de evidencias agregadas por concepto; no reemplaza `correct/total`.
5. `POST /api/v1/courses/{courseId}/knowledge-graph/learning-gaps/preview`: recibe `results: [{conceptId, correct, total}]` y `threshold`; devuelve débiles, nodos hipotéticos y recomendaciones.
6. `POST /api/v1/courses/{courseId}/knowledge-graph/learning-gaps/accept`: persiste nodos personales y recomendaciones aceptadas.
7. `GET /api/v1/courses/{courseId}/knowledge-graph/learning-gaps/accepted`: recupera la propuesta personal guardada.
8. `GET /api/v1/courses/{courseId}/knowledge-graph/personalized`: devuelve nodos, relaciones, recomendaciones y orden de estudio personalizado.

## Integración propuesta

1. Ampliar backend/contrato para listar intentos del usuario por curso o por examen, con estado y fecha; filtrar intentos entregados/evaluados.
2. Añadir en el contrato del examen el concepto asociado a cada pregunta (uno o más, definido por backend); revisar persistencia y publicación para conservar esa asociación.
3. Definir y documentar regla de puntuación por formato de pregunta. Excluir respuestas de desarrollo no evaluadas; no usar estados pendientes como incorrectos.
4. Crear adaptadores frontend para listar intentos, recuperar resultados y agregarlos por `conceptId` en `correct/total`.
5. Construir la pantalla de análisis con selector de intentos/umbral y revisión de la propuesta.
6. Tras aceptación, volver a consultar brechas aceptadas y el grafo personalizado y mostrar su orden en `RoadmapPage` para el estudiante actual.
7. Cubrir contrato con pruebas: llamadas/métodos, paginación, envelope, formatos, estados de intento, mapeo pregunta-concepto, agregación, errores, autorización y no inclusión de respuestas pendientes.

## Estado

Los adaptadores frontend de los endpoints 5–8 y pruebas de sus rutas/payloads/envelopes ya están en `databaseApi.ts` y `learning-gaps-api.test.cjs`. Falta documentar estas operaciones en OpenAPI. No se puede completar responsablemente la interfaz automática hasta que backend exponga listado de intentos y la relación pregunta-concepto, y producto defina el tratamiento de respuestas de desarrollo pendientes.
