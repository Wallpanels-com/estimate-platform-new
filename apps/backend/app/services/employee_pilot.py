"""Employee pilot state transitions and transactional persistence.

No source integration, outbound notification, HR personnel mutation or account edits.
Every command changes only the authenticated owner's isolated pilot row.
"""
from copy import deepcopy
from datetime import date, datetime, timezone
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from app.models.employee_pilot import EmployeePilotState


def timestamp():
    return datetime.now(timezone.utc).isoformat()


GUIDES = {
    'welcome': 'В «Моих задачах» можно поставить себе задачу со сроком и отметить её выполнение. '
               'В «Моём профиле» можно изменить контакты, сохранив прежние данные для входа.\n\n'
               'Кабинет доступен только вам. Ваши действия не меняют рабочие таблицы HR.',
    'leave-guide': 'Выберите тип отсутствия и даты. Длительность считается в календарных днях. '
                   'Одобренные заявки и заявки на рассмотрении не могут пересекаться.\n\n'
                   'До принятия решения заявку можно отозвать. Чтобы проверить согласование, откройте '
                   'раздел «Для Марьяны» или «Для Марьяны 2» и выберите заявку в обзоре. '
                   'Решение появится в разделе «Отпуск и больничный».\n\n'
                   'Это тест. Заявки не передаются сотрудникам HR и не меняют баланс отпуска.',
}


def initial_data():
    return {
        'profile': {'display_name': '', 'phone': '', 'contact_email': '', 'location': ''},
        'requests': [],
        'tasks': [
            {'id': 'profile', 'title': 'Проверить свои контакты', 'category': 'onboarding',
             'completed': False, 'completed_at': None, 'due_date': None},
            {'id': 'handbook', 'title': 'Ознакомиться с личным кабинетом', 'category': 'onboarding',
             'completed': False, 'completed_at': None, 'due_date': None},
            {'id': 'first-request', 'title': 'Подать тестовую заявку на отсутствие', 'category': 'onboarding',
             'completed': False, 'completed_at': None, 'due_date': None},
        ],
        'documents': [
            {'id': 'welcome', 'title': 'Как пользоваться кабинетом', 'acknowledged_at': None,
             'content': GUIDES['welcome']},
            {'id': 'leave-guide', 'title': 'Как подать заявку', 'acknowledged_at': None,
             'content': GUIDES['leave-guide']},
        ],
        'activity': [],
    }


def envelope(record=None):
    data = deepcopy(record.data) if record else initial_data()
    # Guide text evolves with the UI. Existing rows keep their acknowledgement dates.
    for document in data['documents']:
        if document['id'] in GUIDES:
            document['content'] = GUIDES[document['id']]
    return {'revision': record.revision if record else 0, **data}


def find(items, ident, label):
    item = next((item for item in items if item['id'] == ident), None)
    if item is None:
        raise HTTPException(404, f'{label} не найдена.')
    return item


def mark_task(data, ident, completed, now):
    task = find(data['tasks'], ident, 'Задача')
    task['completed'] = completed
    task['completed_at'] = now if completed else None


def transition(previous, command, *, now=None):
    """Pure transition: invalid commands leave the previous state untouched."""
    data = deepcopy(previous)
    now = now or timestamp()
    action = command.action
    if action == 'request_create':
        if len(data['requests']) >= 1000:
            raise HTTPException(409, 'Достигнут лимит заявок пилота.')
        if any(row['status'] in ('pending', 'approved') and row['start_date'] <= command.end_date
               and command.start_date <= row['end_date'] for row in data['requests']):
            raise HTTPException(409, 'Период пересекается с заявкой на рассмотрении или одобренной заявкой.')
        data['requests'].insert(0, {
            'id': str(uuid4()), 'type': command.type, 'start_date': command.start_date,
            'end_date': command.end_date,
            'days': (date.fromisoformat(command.end_date) - date.fromisoformat(command.start_date)).days + 1,
            'comment': command.comment, 'status': 'pending', 'created_at': now,
            'review_comment': '', 'reviewed_at': None,
        })
        mark_task(data, 'first-request', True, now)
        title = 'Создана заявка на отсутствие'
    elif action == 'request_cancel':
        item = find(data['requests'], command.request_id, 'Заявка')
        if item['status'] != 'pending':
            raise HTTPException(409, 'Отозвать можно только заявку на рассмотрении.')
        item['status'] = 'cancelled'
        title = 'Заявка отозвана'
    elif action == 'request_review':
        item = find(data['requests'], command.request_id, 'Заявка')
        if item['status'] != 'pending':
            raise HTTPException(409, 'Решение уже принято или заявка отозвана.')
        item.update(status=command.decision, review_comment=command.comment, reviewed_at=now)
        title = 'Тест HR: заявка одобрена' if command.decision == 'approved' else 'Тест HR: заявка отклонена'
    elif action == 'task_set':
        mark_task(data, command.task_id, command.completed, now)
        title = 'Задача выполнена' if command.completed else 'Задача возвращена в работу'
    elif action == 'task_create':
        if len(data['tasks']) >= 500:
            raise HTTPException(409, 'Достигнут лимит задач пилота.')
        data['tasks'].insert(0, {'id': str(uuid4()), 'title': command.title, 'category': 'personal',
                               'completed': False, 'completed_at': None, 'due_date': command.due_date})
        title = 'Добавлена личная задача'
    elif action == 'profile_update':
        data['profile'] = {field: getattr(command, field) for field in ('display_name', 'phone', 'contact_email', 'location')}
        mark_task(data, 'profile', True, now)
        title = 'Контактные данные сохранены'
    elif action == 'document_ack':
        document = find(data['documents'], command.document_id, 'Памятка')
        if document['acknowledged_at']:
            return data
        document['acknowledged_at'] = now
        if command.document_id == 'welcome':
            mark_task(data, 'handbook', True, now)
        title = 'Ознакомление с памяткой отмечено'
    else:
        raise HTTPException(422, 'Неизвестное действие.')
    data['activity'].insert(0, {'id': str(uuid4()), 'kind': action, 'title': title, 'created_at': now})
    data['activity'] = data['activity'][:200]
    return data


async def read_state(db, user_id):
    return envelope(await db.get(EmployeePilotState, user_id))


async def apply_command(db, user_id, command):
    # Competing first writes serialize through the PK conflict before taking the row lock.
    await db.execute(insert(EmployeePilotState).values(user_id=user_id, revision=0, data=initial_data())
                     .on_conflict_do_nothing(index_elements=[EmployeePilotState.user_id]))
    row = (await db.execute(select(EmployeePilotState).where(EmployeePilotState.user_id == user_id)
                            .with_for_update().execution_options(populate_existing=True))).scalar_one()
    if row.revision != command.revision:
        raise HTTPException(409, 'Данные изменились в другом окне. Обновите страницу и повторите действие.')
    row.data = transition(row.data, command)
    row.revision += 1
    await db.flush()
    return envelope(row)
