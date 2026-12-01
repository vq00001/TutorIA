import json
from unittest import TestCase
from uuid import uuid4

from backend.core.lesson import (
    LessonContext,
    LessonNode,
    build_lesson_content,
    build_lesson_prompt,
)

CONTENT = (
    "## Explicación\nLa regla deriva composiciones.\n\n"
    "## Ejemplo resuelto\nPara (2x)^2, se obtiene 8x.\n\n"
    "## Ejercicio\nDeriva (3x + 1)^2."
)


class LessonPreparationTest(TestCase):
    def test_prompt_includes_the_node_prerequisites_and_course_fragments(self):
        context = LessonContext(
            LessonNode(uuid4(), "course", "Regla de la cadena", "Composición de funciones"),
            (LessonNode(uuid4(), "personal", "Derivadas", "Tasa de cambio"),),
        )

        prompt = build_lesson_prompt(context, ["Para f(g(x)), deriva la función externa."])
        data = json.loads(prompt.split("Datos de la lección:\n", 1)[1])

        self.assertEqual(data["concept"]["label"], "Regla de la cadena")
        self.assertEqual(
            data["prerequisites"], [{"label": "Derivadas", "description": "Tasa de cambio"}]
        )
        self.assertEqual(data["fragments"], ["Para f(g(x)), deriva la función externa."])
        self.assertIn("Devuelve la lección en Markdown", prompt)
        for heading in ("## Explicación", "## Ejemplo resuelto", "## Ejercicio"):
            self.assertIn(heading, prompt)

    def test_accepts_general_knowledge_without_sources(self):
        context = LessonContext(LessonNode(uuid4(), "personal", "Derivadas", ""), ())
        prompt = build_lesson_prompt(context, [])
        self.assertIn("enseña el concepto igualmente con conocimiento general", prompt)

        lesson = build_lesson_content(CONTENT, fragments=[])
        self.assertEqual(lesson.source_mode, "general_knowledge")

    def test_backend_builds_json_from_markdown_and_course_context(self):
        lesson = build_lesson_content(f"\n{CONTENT}\n", fragments=["Ejemplo del curso"])
        self.assertEqual(
            json.loads(lesson.model_dump_json()),
            {"content_markdown": CONTENT, "source_mode": "course_context"},
        )

    def test_rejects_blank_markdown(self):
        with self.assertRaises(ValueError):
            build_lesson_content(" \n ", fragments=["Ejemplo del curso"])
