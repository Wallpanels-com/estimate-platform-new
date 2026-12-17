"""Private employee commands and separate, participant-scoped delegated tasks."""
from datetime import date
from uuid import UUID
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
    handover: str = Field(default='', max_length=2000)
    half_day: StrictBool = False
    _dates = field_validator('start_date', 'end_date', mode='before')(calendar_date)

    @model_validator(mode='after')
    def check_period(self):
        days = (date.fromisoformat(self.end_date) - date.fromisoformat(self.start_date)).days + 1
        if days < 1:
            raise ValueError('Дата окончания не может быть раньше даты начала.')
        if self.half_day and days != 1:
            raise ValueError('Полдня можно выбрать только на одну дату.')
        if days > 366:
            raise ValueError('Одна заявка может включать не более 366 календарных дней.')
        return self


class RequestCancel(Command):
    action: Literal['request_cancel']
    request_id: str = Field(min_length=1, max_length=80)


class Review(Command):
    request_id: str = Field(min_length=1, max_length=80)
    decision: Literal['approved', 'rejected']
    comment: str = Field(default='', max_length=2000)

    @model_validator(mode='after')
    def rejection_comment(self):
        if self.decision == 'rejected' and not self.comment:
            raise ValueError('Укажите причину отказа.')
        return self


class RequestReview(Review):
    approval: str = Field(default='', max_length=500)
    exception: StrictBool = False
    action: Literal['request_review']


class Revoke(Command):
    action: Literal['revoke']
    request_id: str = Field(min_length=1,max_length=80)
    comment: str = Field(min_length=1,max_length=2000)


class RequestChange(Command):
    action: Literal['request_change']
    request_id: str = Field(min_length=1, max_length=80)
    kind: Literal['cancel', 'return']
    return_date: str | None = None
    comment: str = Field(default='', max_length=2000)

    @model_validator(mode='after')
    def check_return(self):
        if self.kind == 'return':
            if not self.return_date:
                raise ValueError('Укажите первый день работы.')
            calendar_date(self.return_date)
        elif self.return_date is not None:
            raise ValueError('Для отмены отпуска дата выхода не нужна.')
        return self


class ChangeReview(Review):
    action: Literal['change_review']
    change_id: str = Field(min_length=1, max_length=80)


class ChangeWithdraw(Command):
    action: Literal['change_withdraw']
    request_id: str = Field(min_length=1, max_length=80)
    change_id: str = Field(min_length=1, max_length=80)


class TaskStatus(Command):
    completed: StrictBool
    in_progress: StrictBool = False

    @model_validator(mode='after')
    def validate_status(self):
        if self.completed and self.in_progress:
            raise ValueError('Укажите один статус задачи.')
        return self


class TaskDelete(Command):
    action: Literal['task_delete']
    task_id: UUID


class TaskSet(TaskStatus):
    action: Literal['task_set']
    task_id: str = Field(min_length=1, max_length=80)


TaskPriority = Literal['urgent', 'normal', 'low']


class TextRun(BaseModel):
    model_config = ConfigDict(extra='forbid')
    text: str = Field(min_length=1, max_length=5000, pattern=r'^[^\x00]+$')
    bold: StrictBool = False
    italic: StrictBool = False
    underline: StrictBool = False
    href: str | None = Field(default=None, max_length=2048)

    @field_validator('href')
    @classmethod
    def validate_link(cls, value):
        from urllib.parse import urlsplit
        if value is not None:
            url = urlsplit(value)
            if (url.scheme not in ('https', 'http') or not url.hostname or url.username is not None
                    or re.search(r'[\s\\\x00-\x1f]', value)):
                raise ValueError('Ссылка должна начинаться с https:// или http://.')
        return value


class ImageInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: UUID | None = None
    data: str | None = Field(default=None, min_length=1, max_length=4_000_000)

    @model_validator(mode='after')
    def one_source(self):
        if bool(self.id) == bool(self.data):
            raise ValueError('Выберите изображение.')
        return self


class TaskDetails(BaseModel):
    model_config = ConfigDict(extra='forbid')
    description: list[list[TextRun]] = Field(default_factory=list, max_length=250)
    images: list[ImageInput] = Field(default_factory=list, max_length=5)

    @field_validator('description')
    @classmethod
    def validate_description(cls, value):
        runs = [run for para in value for run in para]
        if len(runs) > 600 or sum(len(r.text) for r in runs) + max(0, len(value)-1) > 5000:
            raise ValueError('Сократите описание до 5 000 символов.')
        if sum(len(r.href or '') for r in runs) > 20000:
            raise ValueError('Слишком много ссылок.')
        return value


class TaskFields(Command):
    details: TaskDetails | None = None
    title: str = Field(min_length=1, max_length=200)
    due_date: str | None
    priority: TaskPriority

    @field_validator('due_date', mode='before')
    @classmethod
    def validate_due_date(cls, value):
        return None if value is None else calendar_date(value)


class TaskCreate(TaskFields):
    action: Literal['task_create']
    due_date: str | None = None
    priority: TaskPriority = 'normal'


class TaskUpdate(TaskFields):
    action: Literal['task_update']
    task_id: str = Field(min_length=1, max_length=80)


class AvatarUpdate(Command):
    action: Literal['avatar_update']
    avatar_handle: str = Field(pattern=r'^(?:[a-zA-Z0-9_]{3,32})?$')

    @field_validator('avatar_handle')
    @classmethod
    def normalize_handle(cls, value):
        return value.lower()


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


EmployeeCommand = Annotated[Union[RequestCreate, RequestCancel, RequestReview, RequestChange, ChangeReview,
                                  ChangeWithdraw, TaskSet, TaskCreate, TaskUpdate, TaskDelete,
                                  ProfileUpdate, AvatarUpdate, DocumentAck], Field(discriminator='action')]


class AssignmentSave(TaskFields):
    action: Literal['assignment_save']
    task_id: UUID
    assignee_id: UUID


class AssignmentSet(TaskStatus):
    action: Literal['assignment_set']
    task_id: UUID


class AssignmentDelete(Command):
    action: Literal['assignment_delete']
    task_id: UUID


AssignmentCommand = Annotated[Union[AssignmentSave, AssignmentSet, AssignmentDelete], Field(discriminator='action')]
