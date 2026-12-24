"""Authenticated Work.ua and Djinni batch preview and atomic import with the original CVs."""
from datetime import date
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4
from zipfile import BadZipFile, ZipFile, ZIP_STORED
from contextlib import suppress
import errno
import re
import shutil

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.hr import vacancy
from app.api.v1.hr_tools import ManualCandidate
from app.core.config import settings
from app.core.database import get_db
from app.models.hr import Candidate, CandidateAttachment, ImportBatch, Vacancy, PRACTICE_VACANCY
from app.services.hr_import import row_keys
from app.services.hr_intake import CustomAnswers, fields_for, update_custom
from app.services.hr_match import match_candidate
from app.services.hr_resume import source
from app.services.hr_ai import AIUnavailable
from app.services.recruitment import notify_after_commit

router = APIRouter()
LIMIT = 40 * 1024**2
NO_SPACE = "В хранилище Estimate недостаточно места для резюме. Импорт отменён. Обратитесь к администратору."
NUMBER = r"^[1-9][0-9]{0,19}$"


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    applicant: str = Field(pattern=NUMBER)
    response: str = Field(pattern=NUMBER)
    applied: date
    file: str = Field(pattern=r"^[^/\\\x00-\x1f]{1,220}\.(pdf|docx|txt)$")
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    name: str = Field(min_length=1, max_length=240)
    email: str = Field(default="", max_length=320)
    phone: str = Field(default="", max_length=100)
    telegram_username: str | None = Field(default=None, max_length=200)
    location: str = Field(default="", max_length=240)
    original: str = Field(min_length=30, max_length=80000)
    experience: str = Field(default="", max_length=10000)
    english: str = Field(default="", max_length=2000)
    skills: str = Field(default="", max_length=2000)
    education: str = Field(default="", max_length=10000)
    languages: str = Field(default="", max_length=2000)
    about: str = Field(default="", max_length=30000)
    cover: str = Field(default="", max_length=15000)
    links: str = Field(default="", max_length=5000)
    custom: CustomAnswers = Field(default_factory=dict, max_length=30)

    @field_validator("email")
    @classmethod
    def valid_email(cls, value):
        return ManualCandidate.valid_email(value)

    @field_validator("telegram_username")
    @classmethod
    def handle(cls, value):
        return ManualCandidate.handle(value)

    def answers(self, job):
        values = {"Years of experience": self.experience, "English level": self.english,
                  "Skills": self.skills, "Образование и курсы": self.education,
                  "Языки": self.languages, "О себе": self.about,
                  "Сопроводительный текст": self.cover, "Ссылки": self.links,
                  "Дата отклика": self.applied.isoformat(), "Исходная анкета": self.original}
        update_custom(job, values, self.custom)
        return {k: v for k, v in values.items() if v}


class Package(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: Literal["work", "djinni"] = "work"
    job: str = Field(pattern=NUMBER)
    vacancy: str = Field(min_length=1, max_length=160)
    rows: list[Record] = Field(min_length=1, max_length=10)


def unpack(raw):
    # Only flat, stored members from the skill. Never extract paths from an archive.
    with ZipFile(BytesIO(raw)) as z:
        members = z.infolist()
        if not 2 <= len(members) <= 11 or len(set(z.namelist())) != len(members):
            raise ValueError
        if any(m.compress_type != ZIP_STORED or m.flag_bits & 1 or
               not 0 < m.file_size <= 20 * 1024**2 for m in members):
            raise ValueError
        if z.getinfo("manifest.json").file_size > 3_000_000:
            raise ValueError
        manifest = z.read("manifest.json")
        if b"\\u0000" in manifest:
            raise ValueError
        batch = Package.model_validate_json(manifest)
        if len(batch.rows) + 1 != len(members) or len({r.file for r in batch.rows}) != len(batch.rows):
            raise ValueError
        if len({r.response for r in batch.rows}) != len(batch.rows):
            raise ValueError
        if batch.provider == "djinni":
            # The inbox conversation is the stable, vacancy-specific response.
            if any(r.applicant != r.response for r in batch.rows) or re.search(
                    r'cv\.djinni\.co/|[?&]token=', manifest.decode(), re.I):
                raise ValueError
        files = {}
        for row in batch.rows:
            content = z.read(row.file)
            if row.sha256 in files or sha256(content).hexdigest() != row.sha256:
                raise ValueError
            if row.file.endswith(".pdf") and not content.startswith(b"%PDF-"):
                raise ValueError
            if row.file.endswith(".docx") and not content.startswith(b"PK"):
                raise ValueError
            if not (row.email or row.phone or row.telegram_username):
                raise ValueError
            files[row.sha256] = content
        return batch, files


def contact_keys(data):
    keys = row_keys(data)
    for key in list(keys):
        if re.fullmatch(r"phone:0[0-9]{9}", key):
            keys.add("phone:38" + key[6:])
    return keys


async def plan(db, job, batch):
    if job.id == PRACTICE_VACANCY or job.archived or job.name.strip() != batch.vacancy.strip():
        raise HTTPException(409, "Проверьте название и доступность вакансии.")
    if batch.provider == "djinni":
        # Keep the Work.ua mapping independent. Only committed native imports count.
        linked = await db.execute(select(ImportBatch.vacancy_id, ImportBatch.filename).where(
            ImportBatch.filename.startswith("Djinni "), ImportBatch.result.is_not(None)))
        for vacancy_id, label in linked:
            if re.fullmatch(r"Djinni [0-9]+", label) and ((vacancy_id == job.id) != (label == "Djinni " + batch.job)):
                raise HTTPException(409, "Проверьте привязку вакансии Djinni.")
    elif job.work_job_id and job.work_job_id != batch.job:
        raise HTTPException(409, "Здесь подключена другая вакансия Work.ua.")
    elif await db.scalar(select(Vacancy.id).where(Vacancy.work_job_id == batch.job, Vacancy.id != job.id)):
        raise HTTPException(409, "Вакансия Work.ua уже связана с другой вакансией Estimate.")
    contacts, known = set(), set()
    existing = await db.execute(select(Candidate.fingerprint, Candidate.email, Candidate.phone,
                                       Candidate.telegram_username).where(Candidate.vacancy_id == job.id))
    for item in existing.mappings():
        contacts.update(contact_keys(item))
        known.add(item["fingerprint"])
    for row in batch.rows:
        fp = sha256(f"{batch.provider}:{batch.job}:{row.response}".encode()).hexdigest()
        keys = contact_keys(row.model_dump())
        status = "imported" if fp in known else "conflict" if keys & contacts else "new"
        if status == "new":
            known.add(fp)
            contacts.update(keys)
        yield row, fp, status


@router.post("/vacancies/{ident}/work-import")
async def work_import(ident: UUID, file: UploadFile, confirm: str = "",
                      db=Depends(get_db), user=Depends(get_current_user),
                      provider: Literal["work", "djinni"] = "work"):
    raw = await file.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise HTTPException(413, "Разделите архив на части до 40 МБ.")
    try:
        batch, files = await run_in_threadpool(unpack, raw)
    except (BadZipFile, KeyError, ValueError, RuntimeError, EOFError, OSError):
        raise HTTPException(422, "Проверьте состав пакета, контакты и файлы резюме.") from None
    if provider != batch.provider:
        raise HTTPException(422, "Пакет создан для другого источника.")
    label = "Djinni" if provider == "djinni" else "Work.ua"
    job = await vacancy(db, ident, bool(confirm))
    items = [item async for item in plan(db, job, batch)]
    for row, _, status in items:
        if status == "new":
            row.answers(job)
    snapshot = (fields_for(job), [s for _, _, s in items])
    token = sha256(raw + ident.bytes + repr(snapshot).encode()).hexdigest()
    result = {"provider": provider, "job": batch.job, "vacancy": job.name, "token": token,
              "items": [dict(name=r.name, file=r.file, status=s, response=r.response,
                             size=len(files[r.sha256])) for r, _, s in items]}
    if not confirm:
        return result
    if token != confirm:
        raise HTTPException(409, "Данные изменились. Повторите проверку пакета.")
    if not any(s == "new" for _, _, s in items):
        return result
    # Exclude previously imported files. A concurrent upload can still fill the
    # volume after this check, so handle write failures inside the transaction.
    required = sum(len(files[r.sha256]) for r, _, status in items if status == "new")
    storage = Path(settings.STORAGE_PATH)
    if await run_in_threadpool(lambda: shutil.disk_usage(storage).free) < required:
        raise HTTPException(507, NO_SPACE)
    paths = []
    created_dirs = []
    actor = user.name or user.email
    try:
        if provider == "work":
            job.work_job_id = batch.job
        if job.intake_fields is None:
            job.intake_fields = fields_for(job)
        for entry, (row, fp, status) in zip(result["items"], items):
            if status != "new":
                continue
            c = Candidate(id=uuid4(), vacancy_id=job.id, intake_fields=fields_for(job), name=row.name, email=row.email,
                          phone=row.phone, telegram_username=row.telegram_username, location=row.location,
                          answers=row.answers(job), updated_by=actor, channel=provider, fingerprint=fp,
                          source=(f"https://djinni.co/home/inbox/{row.response}/" if provider == "djinni" else
                                  f"https://www.work.ua/employer/my/applicants/{row.applicant}/?jobId={batch.job}"),
                          status="new", extra_statuses=[])
            data = files[row.sha256]
            f = CandidateAttachment(id=uuid4(), candidate_id=c.id, name=row.file, size=len(data),
                                    resume=True, created_by=actor)
            path = storage / "hr-files" / str(c.id) / str(f.id)
            path.parent.mkdir(parents=True, exist_ok=False)
            created_dirs.append(path.parent)
            with path.open("xb") as out:
                paths.append(path)
                out.write(data)
            db.add(c)
            await db.flush()
            db.add(f)
            await db.flush()
            facts = {}
            await source(db, c, job, read=True, facts=facts)
            if not facts or sha256(path.read_bytes()).hexdigest() != row.sha256:
                raise HTTPException(422, "Не удалось проверить резюме.")
            c.cv_facts = facts
            c.score = match_candidate(c, job)["score"]
            entry.update(status="added", candidate=str(c.id), attachment=str(f.id))
        db.add(ImportBatch(vacancy_id=job.id, filename=label + " " + batch.job, payload={},
                           result={"items": [{k: v for k, v in e.items() if k not in ("name", "file")}
                                             for e in result["items"]]}))
        await db.flush()
        notify_after_commit(db)
    except BaseException as exc:
        try:
            for path in paths:
                path.unlink(missing_ok=True)
            for folder in created_dirs:
                with suppress(OSError):
                    folder.rmdir()
        finally:
            await db.rollback()
        if isinstance(exc, OSError) and exc.errno in (errno.ENOSPC, errno.EDQUOT):
            raise HTTPException(507, NO_SPACE) from None
        if isinstance(exc, AIUnavailable):
            raise HTTPException(422, f"{row.file} — {exc.message}") from None
        raise
    # Keep files on ambiguous commit acknowledgement. Retrying checks the vacancy fingerprint.
    await db.commit()
    return result
