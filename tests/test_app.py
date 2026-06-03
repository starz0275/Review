import tempfile
import unittest
import warnings
from pathlib import Path

from starlette.exceptions import StarletteDeprecationWarning

warnings.filterwarnings(
    "ignore",
    message=r"Using `httpx` with `starlette\.testclient` is deprecated; install `httpx2` instead\.",
    category=StarletteDeprecationWarning,
)

from fastapi.testclient import TestClient

from main import create_app


class InterviewQuestionAppTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "test.db"
        self.client = TestClient(create_app(self.db_path))

    def tearDown(self) -> None:
        self.client.close()
        self.temp_dir.cleanup()

    def create_question(self, title: str, company_tags: list[str], tech_tags: list[str]) -> dict:
        response = self.client.post(
            "/api/questions",
            json={
                "title": title,
                "answer_markdown": "```c\nint main(void) { return 0; }\n```",
                "company_tags": company_tags,
                "tech_tags": tech_tags,
            },
        )
        self.assertEqual(response.status_code, 201)
        return response.json()["question"]

    def test_create_question_reuses_existing_tags(self) -> None:
        first = self.create_question("解释虚函数表。", ["大疆", "华为"], ["C/C++"])
        second = self.create_question("线程切换发生了什么？", ["大疆"], ["Linux 驱动"])

        self.assertEqual(first["company_tags"], ["大疆", "华为"])
        self.assertEqual(second["company_tags"], ["大疆"])

        questions_response = self.client.get("/api/questions")
        tags_response = self.client.get("/api/tags")

        self.assertEqual(questions_response.status_code, 200)
        self.assertEqual(tags_response.status_code, 200)
        self.assertEqual(len(questions_response.json()["questions"]), 2)

        tag_names = {(tag["type"], tag["name"]) for tag in tags_response.json()["tags"]}
        self.assertEqual(
            tag_names,
            {
                ("company", "大疆"),
                ("company", "华为"),
                ("tech", "C/C++"),
                ("tech", "Linux 驱动"),
            },
        )

    def test_update_question_replaces_tags_and_updates_timestamp(self) -> None:
        created = self.create_question("FreeRTOS 调度机制", ["华为"], ["FreeRTOS"])

        response = self.client.put(
            f"/api/questions/{created['id']}",
            json={
                "title": "FreeRTOS 抢占式调度",
                "answer_markdown": "更新后的答案",
                "company_tags": ["大疆", " 华为 "],
                "tech_tags": ["FreeRTOS", "嵌入式"],
            },
        )

        self.assertEqual(response.status_code, 200)
        updated = response.json()["question"]
        self.assertEqual(updated["title"], "FreeRTOS 抢占式调度")
        self.assertEqual(updated["company_tags"], ["大疆", "华为"])
        self.assertEqual(updated["tech_tags"], ["FreeRTOS", "嵌入式"])
        self.assertNotEqual(updated["updated_at"], created["updated_at"])

    def test_delete_question_keeps_other_questions_relations_intact(self) -> None:
        first = self.create_question("中断上下文能否休眠？", ["大疆"], ["Linux 驱动"])
        second = self.create_question("C++ RAII 的优势", ["华为"], ["C/C++"])

        delete_response = self.client.delete(f"/api/questions/{first['id']}")
        self.assertEqual(delete_response.status_code, 204)

        questions_response = self.client.get("/api/questions")
        tags_response = self.client.get("/api/tags")

        remaining_questions = questions_response.json()["questions"]
        self.assertEqual(len(remaining_questions), 1)
        self.assertEqual(remaining_questions[0]["id"], second["id"])
        self.assertEqual(remaining_questions[0]["company_tags"], ["华为"])
        self.assertEqual(remaining_questions[0]["tech_tags"], ["C/C++"])

        remaining_tags = {(tag["type"], tag["name"]) for tag in tags_response.json()["tags"]}
        self.assertEqual(
            remaining_tags,
            {
                ("company", "华为"),
                ("tech", "C/C++"),
            },
        )


if __name__ == "__main__":
    unittest.main()
