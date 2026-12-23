"""Labels can change without rewriting application evidence or scoring keys."""
from typing import Annotated
import re
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

BUILTINS = {
    "english": "Английский", "us_market": "Рынок США",
    "drawings": "Чертежи", "skills": "Навыки и инструменты",
}
SMM = {"field_pay": "Желаемая зарплата", "field_format": "Формат работы",
       "field_portfolio": "Портфолио и соцсети"}
CustomAnswers = dict[Annotated[str, Field(pattern=r"^field_[a-z0-9]{1,32}$")],
                     Annotated[str, Field(max_length=2000)]]


def fields_for(job, candidate=None):
    saved = getattr(candidate, "intake_fields", None)
    if saved is not None:
        return saved
    fields = getattr(job, "intake_fields", None)
    if fields is not None:
        return fields
    defaults = BUILTINS.copy()
    if re.search(r"\bsmm\b", getattr(job, "name", "") or "", re.I):
        del defaults["us_market"], defaults["drawings"]
        defaults.update(SMM)
    return [{"key": k, "label": v} for k, v in defaults.items()]


class IntakeField(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    key: str = Field(pattern=r"^(english|us_market|drawings|skills|field_[a-z0-9]{1,32})$")
    label: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f]+$")
    hidden: bool = False


class IntakeUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected: list[IntakeField] = Field(max_length=80)
    fields: list[IntakeField] = Field(max_length=80)

    @model_validator(mode="after")
    def distinct(self):
        active = [f for f in self.fields if not f.hidden]
        keys = {f.key for f in self.fields}
        labels = {" ".join(f.label.casefold().split()) for f in active}
        if len(active) > 30 or len(labels) != len(active) or len(keys) != len(self.fields):
            raise ValueError("Не более 30 полей с разными названиями.")
        if not {f.key for f in self.expected} <= keys:
            raise ValueError("Скрывайте поля без удаления истории.")
        return self

    def stored(self, part):
        return [f.model_dump(exclude_defaults=True) for f in part]


def update_custom(job, answers, values, candidate=None):
    active = {f["key"] for f in fields_for(job, candidate) if not f.get("hidden")}
    for key, value in values.items():
        if key not in active:
            raise HTTPException(409, "Поля вакансии изменились. Обновите форму.")
        if value.strip() or key in answers:
            answers[key] = value.strip()


def labeled_answers(job, answers, candidate=None):
    labels = {f["key"]: f["label"] for f in fields_for(job, candidate) if f["key"].startswith("field_")}
    return {labels.get(k, k): v for k, v in answers.items()}
