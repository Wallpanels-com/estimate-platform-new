"""Strict commands for the private employee pilot; no caller-selected employee ID."""
from datetime import date
import re
from typing import Annotated, Literal, Union
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, field_validator, model_validator


class Command(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    revision: StrictInt = Field(ge=0)


def calendar_date(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        raise ValueError('Укажите дату в формате ГГГГ-ММ-ДД.')
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        raise ValueError('Некорректная календарная дата.') from None
    if parsed.year < 1900 or parsed.year > 2200:
        raise ValueError('Дата должна быть между 1900 и 2200 годом.')
    return value


class RequestCreate(Command):
    action: Literal['request_create']
    type: Literal['annual', 'sick', 'unpaid', 'other']
    start_date: str
    end_date: str
    comment: str = Field(default='', max_length=2000)
    _dates = field_validator('start_date', 'end_date', mode='before')(calendar_date)

    @model_validator(mode='after')
    def check_period(self):
        days = (date.fromisoformat(self.end_date) - date.fromisoformat(self.start_date)).days + 1
        if days < 1:
            raise ValueError('Дата окончания не может быть раньше даты начала.')
        if days > 366:
            raise ValueError('Одна заявка может включать не более 366 календарных дней.')
        return self


class RequestCancel(Command):
    action: Literal['request_cancel']
    request_id: str = Field(min_length=1, max_length=80)


class RequestReview(Command):
    action: Literal['request_review']
    request_id: str = Field(min_length=1, max_length=80)
    decision: Literal['approved', 'rejected']
    comment: str = Field(default='', max_length=2000)

    @model_validator(mode='after')
    def rejection_comment(self):
        if self.decision == 'rejected' and not self.comment:
            raise ValueError('Укажите причину отказа.')
        return self


class TaskSet(Command):
    action: Literal['task_set']
    task_id: str = Field(min_length=1, max_length=80)
    completed: StrictBool


class TaskCreate(Command):
    action: Literal['task_create']
    title: str = Field(min_length=1, max_length=200)
    due_date: str | None = None

    @field_validator('due_date', mode='before')
    @classmethod
    def validate_due_date(cls, value):
        return None if value is None else calendar_date(value)


class ProfileUpdate(Command):
    action: Literal['profile_update']
    display_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(default='', max_length=80)
    contact_email: str = Field(default='', max_length=254)
    location: str = Field(default='', max_length=160)

    @field_validator('contact_email')
    @classmethod
    def validate_email(cls, value):
        if value and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', value):
            raise ValueError('Укажите корректный контактный email.')
        return value


class DocumentAck(Command):
    action: Literal['document_ack']
    document_id: str = Field(min_length=1, max_length=80)


EmployeeCommand = Annotated[Union[RequestCreate, RequestCancel, RequestReview, TaskSet, TaskCreate,
                                  ProfileUpdate, DocumentAck], Field(discriminator='action')]
