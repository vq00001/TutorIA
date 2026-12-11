from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import MagicMock, patch
from uuid import uuid4

from requests import Timeout

from backend.core.config import Config
from backend.core.lesson import LessonContext, LessonNode
from backend.workers import lesson_worker


class LessonWorkerTest(TestCase):
    def test_provider_timeout_stops_before_publication_and_is_retryable(self):
        job = SimpleNamespace(
            id=uuid4(), lease_token=uuid4(), course_id=uuid4(), requested_by=uuid4()
        )
        engine = MagicMock()
        config = Config("http://ollama", "embeddings", "chat")
        node = LessonNode(uuid4(), "course", "Derivadas", "Tasas de cambio")
        with (
            patch.object(
                lesson_worker, "load_lesson_job_context", return_value=(LessonContext(node, ()), "chat")
            ),
            patch.object(lesson_worker, "resolve_user_config", return_value=config),
            patch.object(lesson_worker, "embed", return_value=[[1.0, 0.0]]),
            patch.object(lesson_worker, "search_course_chunks", return_value=[]),
            patch.object(lesson_worker, "chat_completion", side_effect=Timeout),
            self.assertRaises(Timeout) as error,
        ):
            lesson_worker.process_lesson_job(engine, job, config, uuid4())

        self.assertEqual(engine.begin.call_count, 2)
        engine.begin.return_value.__enter__.return_value.scalar.assert_not_called()
        self.assertEqual(
            lesson_worker.lesson_failure(error.exception), ("LESSON_PROVIDER_UNAVAILABLE", True)
        )
