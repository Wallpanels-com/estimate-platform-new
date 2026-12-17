"""Employee pilot state transitions and transactional persistence.

No source integration, outbound notification, HR personnel mutation or account edits.
Employee commands are isolated by account. HR review targets one locked request.
"""
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from app.models.employee_pilot import EmployeePilotState


def timestamp():
    return datetime.now(timezone.utc).isoformat()


GUIDES = {
    'welcome': 'Чтобы поставить задачу, выберите «Мои задачи» → «Новая задача» и укажите ответственного. '
               'Во вкладке «Поручено коллегам» видно, что уже выполнено. Личные задачи видите только вы. '
               'В «Моём профиле» можно изменить контакты, сохранив прежние данные для входа.\n\n'
               'Кабинет доступен только вам. Ваши действия не меняют рабочие таблицы HR.',
    'leave-guide': 'Выберите тип отсутствия и даты. Длительность считается в календарных днях. '
                   'Одобренные заявки и заявки на рассмотрении не могут пересекаться.\n\n'
                   'Пока заявка на рассмотрении, её можно отозвать. После одобрения откройте отпуск и '
                   'запросите отмену или укажите первый день работы для досрочного выхода. '
                   'До решения HR прежние даты остаются в календаре.\n\n'
                   'Решения и комментарии доступны в разделе «Отпуск и больничный».\n\n'
                   'Заявки видны HR в Estimate и не меняют баланс отпуска в таблице.',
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
            {'id': 'first-request', 'title': 'Подать заявку на отсутствие', 'category': 'onboarding',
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
    # Existing pilot rows predate priorities. Reading never writes defaults back.
    for task in data['tasks']:
        task.setdefault('priority', 'normal')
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


def mark_task(data, ident, completed, now, in_progress=False):
    task = find(data['tasks'], ident, 'Задача')
    task['in_progress'] = in_progress
    task['completed'] = completed
    task['completed_at'] = now if completed else None


def change_leave(item, command, now):
    # Original approval and effective dates survive a withdrawal or a refusal.
    if item['status'] != 'approved' or item['type'] not in ('annual', 'unpaid'):
        raise HTTPException(409, 'Изменить можно только одобренный отпуск.')
    changes = item.setdefault('changes', [])
    pending = changes[0] if changes and changes[0]['status'] == 'pending' else None
    if command.action == 'request_change':
        if pending:
            raise HTTPException(409, 'Изменение отпуска уже на рассмотрении.')
        if len(changes) >= 100:
            raise HTTPException(409, 'Достигнут лимит изменений этой заявки.')
        if command.kind == 'return' and not item['start_date'] < command.return_date <= item['end_date']:
            raise HTTPException(422, 'Укажите первый день работы после начала и до конца отпуска включительно.')
        changes.insert(0, {
            'id': str(uuid4()), 'kind': command.kind, 'status': 'pending',
            'created_at': now, 'comment': command.comment, 'return_date': command.return_date,
            'previous_end': item['end_date'], 'review_comment': '', 'reviewed_at': None,
        })
        return 'Запрошена отмена отпуска' if command.kind == 'cancel' else 'Запрошен досрочный выход'
    if not pending or pending['id'] != command.change_id:
        raise HTTPException(409, 'Запрос уже рассмотрен или отозван.')
    if command.action == 'change_withdraw':
        pending.update(status='cancelled', withdrawn_at=now)
        return 'Запрос на изменение отпуска отозван'
    pending.update(status=command.decision, review_comment=command.comment, reviewed_at=now)
    if command.decision == 'rejected':
        return 'HR отклонил отмену отпуска' if pending['kind'] == 'cancel' else 'HR отклонил досрочный выход'
    if pending['kind'] == 'cancel':
        item.update(status='revoked', days=0)
        return 'Отпуск отменён'
    first_workday = date.fromisoformat(pending['return_date'])
    item.update(end_date=(first_workday - timedelta(days=1)).isoformat(),
                days=(first_workday - date.fromisoformat(item['start_date'])).days)
    return 'Досрочный выход согласован на ' + first_workday.strftime('%d.%m.%Y')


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
    elif action == 'revoke':
        item = find(data['requests'], command.request_id, 'Заявка')
        changes = item.setdefault('changes', [])
        if item['status'] != 'approved' or (changes and changes[0]['status']=='pending'):
            raise HTTPException(409, 'Проверьте состояние заявки и запросы на изменение.')
        changes.insert(0, {'id':str(uuid4()),'kind':'cancel','status':'approved',
                           'created_at':now,'reviewed_at':now,'previous_end':item['end_date'],
                           'return_date':None,'comment':'Отмена по инициативе HR','review_comment':command.comment})
        item.update(status='revoked',days=0)
        title = 'Отсутствие отменено HR'
    elif action == 'request_review':
        item = find(data['requests'], command.request_id, 'Заявка')
        if item['status'] != 'pending':
            raise HTTPException(409, 'Решение уже принято или заявка отозвана.')
        item.update(status=command.decision, review_comment=command.comment, reviewed_at=now)
        title = 'Заявка одобрена' if command.decision == 'approved' else 'Заявка отклонена'
    elif action in ('request_change', 'change_review', 'change_withdraw'):
        item = find(data['requests'], command.request_id, 'Заявка')
        title = change_leave(item, command, now)
        # Keep newly submitted or resolved changes visible on both overviews.
        data['requests'].remove(item)
        data['requests'].insert(0, item)
    elif action == 'task_set':
        mark_task(data, command.task_id, command.completed, now, command.in_progress)
        title = 'Задача выполнена' if command.completed else ('Задача в работе' if command.in_progress else 'Задача к выполнению')
    elif action == 'task_delete':
        task = find(data['tasks'], str(command.task_id), 'Задача')
        if task['category'] != 'personal':
            raise HTTPException(403, 'Можно удалить только собственную задачу.')
        data['tasks'].remove(task)
        title = 'Личная задача удалена'
    elif action == 'task_create':
        if len(data['tasks']) >= 500:
            raise HTTPException(409, 'Достигнут лимит задач пилота.')
        data['tasks'].insert(0, {'id': str(uuid4()), 'title': command.title, 'category': 'personal',
                                  'completed': False, 'completed_at': None, 'due_date': command.due_date,
                                  'priority': command.priority})
        title = 'Добавлена личная задача'
    elif action == 'task_update':
        task = find(data['tasks'], command.task_id, 'Задача')
        if task['completed']:
            raise HTTPException(409, 'Сначала верните задачу в работу.')
        if task['category'] != 'personal' and task['title'] != command.title:
            raise HTTPException(422, 'Название шага адаптации изменить нельзя.')
        task.update(title=command.title, priority=command.priority, due_date=command.due_date)
        title = 'Задача обновлена'
    elif action == 'avatar_update':
        data['profile']['avatar_handle'] = command.avatar_handle
        return data
    elif action == 'profile_update':
        data['profile'].update({field: getattr(command, field) for field in ('display_name', 'phone', 'contact_email', 'location')})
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


async def apply_command(db, user_id, command, *, actor=None, leave_preview=False):
    # Competing first writes serialize through the PK conflict before taking the row lock.
    await db.execute(insert(EmployeePilotState).values(user_id=user_id, revision=0, data=initial_data())
                     .on_conflict_do_nothing(index_elements=[EmployeePilotState.user_id]))
    row = (await db.execute(select(EmployeePilotState).where(EmployeePilotState.user_id == user_id)
                            .with_for_update().execution_options(populate_existing=True))).scalar_one()
    if row.revision != command.revision:
        raise HTTPException(409, 'Данные изменились в другом окне. Обновите страницу и повторите действие.')
    if command.action == 'avatar_update' and command.avatar_handle:
        from app.services.hr_avatars import validate_avatar_handle
        if not await validate_avatar_handle(command.avatar_handle):
            raise HTTPException(422, 'Выберите сотрудника из реестра.')
    if not leave_preview:
        if (command.action=='revoke' or getattr(command, 'half_day', False)
                or getattr(command, 'handover', '') or getattr(command, 'approval', '')
                or getattr(command, 'exception', False)):
            raise HTTPException(403, 'Нет доступа к политике отпусков.')
        if command.action in ('request_review','change_review'):
            item=find(row.data['requests'],command.request_id,'Заявка')
            if item.get('policy_versions'):
                raise HTTPException(403, 'Нет доступа к политике отпусков.')
    next_data = transition(row.data, command)
    if leave_preview and command.action in ('request_create','request_review','change_review'):
        from app.services.leave_policy import enforce
        await enforce(db,user_id,next_data,command,actor or user_id)
    if command.action=='revoke':
        item=find(next_data['requests'], command.request_id, 'Заявка')
        item['changes'][0]['reviewer_id']=str(actor)
    if command.action in ('task_create', 'task_update', 'task_delete'):
        from app.services.task_details import store_details
        if command.action == 'task_delete':
            old = find(row.data['tasks'], str(command.task_id), 'Задача')
            if old.get('details'):
                await store_details(db, user_id, old['id'], False, None, old['details'])
        elif command.details is not None:
            task = next_data['tasks'][0] if command.action == 'task_create' else find(next_data['tasks'], command.task_id, 'Задача')
            if task['category'] != 'personal':
                raise HTTPException(422, 'Описание доступно только для личных задач и поручений.')
            task['details'] = await store_details(db, user_id, task['id'], False, command.details, task.get('details'))
    row.data = next_data
    row.revision += 1
    await db.flush()
    return envelope(row)
