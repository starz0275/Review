from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field, field_validator

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = BASE_DIR / "data" / "interview_questions.db"
TAG_TYPES: tuple[Literal["company", "tech"], ...] = ("company", "tech")


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="microseconds")


class QuestionPayload(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    answer_markdown: str = Field(default="")
    company_tags: list[str] = Field(default_factory=list)
    tech_tags: list[str] = Field(default_factory=list)

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        title = value.strip()
        if not title:
            raise ValueError("题目不能为空。")
        return title

    @field_validator("answer_markdown", mode="before")
    @classmethod
    def validate_answer(cls, value: object) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("company_tags", "tech_tags", mode="before")
    @classmethod
    def validate_tags(cls, value: object) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("标签必须为数组。")
        return [str(item) for item in value]


class QuestionRepository:
    def __init__(self, db_path: Path | str) -> None:
        self.db_path = Path(db_path)

    def init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connection() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS questions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    answer_markdown TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS tags (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL COLLATE NOCASE,
                    type TEXT NOT NULL CHECK(type IN ('company', 'tech')),
                    UNIQUE(type, name)
                );

                CREATE TABLE IF NOT EXISTS question_tags (
                    question_id INTEGER NOT NULL,
                    tag_id INTEGER NOT NULL,
                    position INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (question_id, tag_id),
                    FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
                    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_questions_updated_at ON questions(updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_tags_type_name ON tags(type, name);
                CREATE INDEX IF NOT EXISTS idx_question_tags_tag_id ON question_tags(tag_id);
                """
            )
            columns = {
                row["name"]
                for row in connection.execute("PRAGMA table_info(question_tags)").fetchall()
            }
            if "position" not in columns:
                connection.execute(
                    "ALTER TABLE question_tags ADD COLUMN position INTEGER NOT NULL DEFAULT 0"
                )

    def list_questions(self) -> list[dict]:
        with self._connection() as connection:
            question_rows = connection.execute(
                """
                SELECT id, title, answer_markdown, created_at, updated_at
                FROM questions
                ORDER BY updated_at DESC, id DESC
                """
            ).fetchall()

            questions = {
                row["id"]: {
                    "id": row["id"],
                    "title": row["title"],
                    "answer_markdown": row["answer_markdown"],
                    "company_tags": [],
                    "tech_tags": [],
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                }
                for row in question_rows
            }

            if not questions:
                return []

            tag_rows = connection.execute(
                """
                SELECT qt.question_id, t.name, t.type
                FROM question_tags AS qt
                JOIN tags AS t ON t.id = qt.tag_id
                WHERE qt.question_id IN (
                    SELECT id FROM questions
                )
                ORDER BY qt.question_id, t.type, qt.position, t.name COLLATE NOCASE
                """
            ).fetchall()

            for row in tag_rows:
                question = questions.get(row["question_id"])
                if question is None:
                    continue
                bucket = "company_tags" if row["type"] == "company" else "tech_tags"
                question[bucket].append(row["name"])

            return list(questions.values())

    def list_tags(self) -> list[dict]:
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT id, name, type
                FROM tags
                ORDER BY type ASC, name COLLATE NOCASE ASC
                """
            ).fetchall()
        return [{"id": row["id"], "name": row["name"], "type": row["type"]} for row in rows]

    def create_question(self, payload: QuestionPayload) -> dict:
        timestamp = now_iso()
        with self._connection() as connection:
            cursor = connection.execute(
                """
                INSERT INTO questions (title, answer_markdown, created_at, updated_at)
                VALUES (?, ?, ?, ?)
                """,
                (payload.title, payload.answer_markdown, timestamp, timestamp),
            )
            question_id = cursor.lastrowid
            assert question_id is not None
            self._replace_question_tags(
                connection,
                question_id,
                payload.company_tags,
                payload.tech_tags,
            )
            return self._get_question(connection, question_id)

    def update_question(self, question_id: int, payload: QuestionPayload) -> dict:
        timestamp = now_iso()
        with self._connection() as connection:
            self._ensure_question_exists(connection, question_id)
            connection.execute(
                """
                UPDATE questions
                SET title = ?, answer_markdown = ?, updated_at = ?
                WHERE id = ?
                """,
                (payload.title, payload.answer_markdown, timestamp, question_id),
            )
            self._replace_question_tags(
                connection,
                question_id,
                payload.company_tags,
                payload.tech_tags,
            )
            self._delete_orphan_tags(connection)
            return self._get_question(connection, question_id)

    def delete_question(self, question_id: int) -> None:
        with self._connection() as connection:
            self._ensure_question_exists(connection, question_id)
            connection.execute("DELETE FROM questions WHERE id = ?", (question_id,))
            self._delete_orphan_tags(connection)

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    @contextmanager
    def _connection(self) -> sqlite3.Connection:
        connection = self._connect()
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _ensure_question_exists(self, connection: sqlite3.Connection, question_id: int) -> None:
        row = connection.execute(
            "SELECT id FROM questions WHERE id = ?",
            (question_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="题目不存在。")

    def _get_question(self, connection: sqlite3.Connection, question_id: int) -> dict:
        row = connection.execute(
            """
            SELECT id, title, answer_markdown, created_at, updated_at
            FROM questions
            WHERE id = ?
            """,
            (question_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="题目不存在。")

        question = {
            "id": row["id"],
            "title": row["title"],
            "answer_markdown": row["answer_markdown"],
            "company_tags": [],
            "tech_tags": [],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

        tag_rows = connection.execute(
            """
            SELECT t.name, t.type
            FROM question_tags AS qt
            JOIN tags AS t ON t.id = qt.tag_id
            WHERE qt.question_id = ?
            ORDER BY t.type ASC, qt.position ASC, t.name COLLATE NOCASE ASC
            """,
            (question_id,),
        ).fetchall()

        for tag_row in tag_rows:
            bucket = "company_tags" if tag_row["type"] == "company" else "tech_tags"
            question[bucket].append(tag_row["name"])

        return question

    def _replace_question_tags(
        self,
        connection: sqlite3.Connection,
        question_id: int,
        company_tags: list[str],
        tech_tags: list[str],
    ) -> None:
        normalized_company_tags = self._normalize_tags(company_tags)
        normalized_tech_tags = self._normalize_tags(tech_tags)

        connection.execute("DELETE FROM question_tags WHERE question_id = ?", (question_id,))

        company_tag_ids = self._resolve_tag_ids(connection, normalized_company_tags, "company")
        tech_tag_ids = self._resolve_tag_ids(connection, normalized_tech_tags, "tech")

        question_tag_rows: list[tuple[int, int, int]] = []
        question_tag_rows.extend(
            (question_id, tag_id, position)
            for position, tag_id in enumerate(company_tag_ids)
        )
        question_tag_rows.extend(
            (question_id, tag_id, position)
            for position, tag_id in enumerate(tech_tag_ids)
        )

        if question_tag_rows:
            connection.executemany(
                """
                INSERT INTO question_tags (question_id, tag_id, position)
                VALUES (?, ?, ?)
                """,
                question_tag_rows,
            )

    def _resolve_tag_ids(
        self,
        connection: sqlite3.Connection,
        names: list[str],
        tag_type: Literal["company", "tech"],
    ) -> list[int]:
        if tag_type not in TAG_TYPES:
            raise ValueError(f"未知标签类型: {tag_type}")
        if not names:
            return []

        for name in names:
            connection.execute(
                """
                INSERT INTO tags (name, type)
                VALUES (?, ?)
                ON CONFLICT(type, name) DO NOTHING
                """,
                (name, tag_type),
            )

        rows = connection.execute(
            f"""
            SELECT id, name
            FROM tags
            WHERE type = ?
              AND name IN ({",".join("?" for _ in names)})
            ORDER BY name COLLATE NOCASE ASC
            """,
            [tag_type, *names],
        ).fetchall()

        rows_by_name = {row["name"].casefold(): row["id"] for row in rows}
        return [rows_by_name[name.casefold()] for name in names if name.casefold() in rows_by_name]

    def _normalize_tags(self, names: list[str]) -> list[str]:
        seen: set[str] = set()
        normalized: list[str] = []
        for name in names:
            cleaned = str(name).strip()
            if not cleaned:
                continue
            marker = cleaned.casefold()
            if marker in seen:
                continue
            seen.add(marker)
            normalized.append(cleaned)
        return normalized

    def _delete_orphan_tags(self, connection: sqlite3.Connection) -> None:
        connection.execute(
            """
            DELETE FROM tags
            WHERE id NOT IN (
                SELECT DISTINCT tag_id
                FROM question_tags
            )
            """
        )


def create_app(db_path: Path | str | None = None) -> FastAPI:
    application = FastAPI(title="面试题库管理与背诵")
    repository = QuestionRepository(db_path or DEFAULT_DB_PATH)
    repository.init_db()

    templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))
    application.state.repository = repository
    application.state.templates = templates
    application.mount("/static", StaticFiles(directory=str(BASE_DIR / "static")), name="static")

    def get_repository(request: Request) -> QuestionRepository:
        return request.app.state.repository

    @application.get("/", response_class=HTMLResponse)
    async def index(request: Request) -> HTMLResponse:
        return templates.TemplateResponse(
            request=request,
            name="index.html",
            context={"app_name": "面试题库管理与背诵"},
        )

    @application.get("/api/questions")
    async def get_questions(
        repository: QuestionRepository = Depends(get_repository),
    ) -> dict:
        return {"questions": repository.list_questions()}

    @application.post("/api/questions", status_code=status.HTTP_201_CREATED)
    async def create_question(
        payload: QuestionPayload,
        repository: QuestionRepository = Depends(get_repository),
    ) -> dict:
        return {"question": repository.create_question(payload)}

    @application.put("/api/questions/{question_id}")
    async def update_question(
        question_id: int,
        payload: QuestionPayload,
        repository: QuestionRepository = Depends(get_repository),
    ) -> dict:
        return {"question": repository.update_question(question_id, payload)}

    @application.delete("/api/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT)
    async def delete_question(
        question_id: int,
        repository: QuestionRepository = Depends(get_repository),
    ) -> Response:
        repository.delete_question(question_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    @application.get("/api/tags")
    async def get_tags(
        repository: QuestionRepository = Depends(get_repository),
    ) -> dict:
        return {"tags": repository.list_tags()}

    return application


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
