"""Only selected candidate data, without interview tokens or mail."""
import re
from zoneinfo import ZoneInfo

from app.services.hr_match import DEFAULT, confirmed_fact, match_profile
from app.services.hr_scoring import details, FIELDS, criterion
from app.services.hr_workbook import HRBook, link, select_keys


def worksheet_url(value):
    # Only canonical job sheets. Strip the individual application row from each link.
    match = re.fullmatch(r'(https://docs\.google\.com/spreadsheets/d/[\w-]{20,120}/edit(?:#gid=\d+)?)(?:&range=A\d+)?', value or '', re.ASCII)
    return match[1] if match else None


COLUMNS = {
    'name': ('Имя и фамилия', 36), 'vacancy': ('Вакансия', 22), 'created': ('Добавлен (Киев)', 25),
    'status': ('Статус', 26), 'priority': ('Приоритет', 18), 'score': ('Оценка', 16),
    'email': ('Email', 40), 'phone': ('Телефон', 24), 'telegram': ('Telegram', 25),
    'location': ('Местоположение', 27), 'notes': ('Заметки HR', 46), 'source': ('Источник', 51),
    'channel': ('Канал', 19), **{key: (label, 42 if key in ('experience', 'skills') else 24)
                                 for key, label in FIELDS.items()},
    'coverage': ('Данные по критериям', 24), 'months': ('Стаж, мес.', 18),
    **{key + '_points': (label + ' · баллы', 25) for key, label in FIELDS.items()},
    'answers': ('Ответы анкеты', 23), 'original': ('Исходная анкета', 23),
}


def candidate_options(intake_fields=None):
    result = [dict(key=key, label=label) for key, (label, _) in COLUMNS.items()]
    result.extend(dict(key=f["key"], label=f["label"]) for f in intake_fields or []
                  if f["key"].startswith("field_") and not f.get("hidden"))
    return result


def candidate_workbook(vacancy_name, candidates, statuses, rubric=None, intake_fields=None, columns=None):
    options = candidate_options(intake_fields)
    schema_columns = {item['key']: COLUMNS.get(item['key'], (item['label'], 40)) for item in options}
    selected = select_keys(options, columns)
    if columns is not None:
        front = ['name', 'status', 'phone', 'email', 'telegram', 'location', 'vacancy', 'created', 'channel']
        selected = [k for k in front if k in selected] + [k for k in selected if k not in front]
    book = HRBook()
    sheet = book.table('Кандидаты', [schema_columns[k] for k in selected], selected[0] == 'name')
    kyiv = ZoneInfo('Europe/Kyiv')
    answers = None
    contacts = [k for k in ('email', 'phone', 'telegram') if k in selected]
    for index, row in enumerate(candidates, 2):
        schema = getattr(row, 'intake_fields', None)
        field_labels = {f['key']: f['label'] for f in (schema if schema is not None else intake_fields or [])}
        facts = getattr(row, 'cv_facts', None)
        confirmed = getattr(row, 'score_overrides', None) or {}
        profile = match_profile(row.answers or {}, rubric, facts, row.created_at, vacancy_name=vacancy_name,
                                overrides=confirmed)
        breakdown = {e['criterion']: e for e in profile['evidence']}
        period = breakdown.get('experience', {})
        fields = details((facts or {}).get('fields', {})) | details(row.answers or {})
        for key, item in breakdown.items():
            if item['points'] is not None and item['answer'] and item['origin'] in ('cv', 'text', 'both', 'hr'):
                fields[key] = item['question'], item['answer']
        # Disabling a weight removes its points, not the facts HR already confirmed.
        for key in confirmed.keys() - breakdown.keys():
            value = confirmed[key]
            label = (', '.join(value) or 'Нет из списка') if key == 'skills' else confirmed_fact(key, value, rubric or DEFAULT)[2]
            fields[key] = key, label
        values = dict(name=row.name, vacancy=vacancy_name, created=row.created_at.astimezone(kyiv).replace(tzinfo=None),
                      status=', '.join(statuses.get(k,k) for k in [row.status, *(getattr(row,'extra_statuses',None) or [])]),
                      priority='Да' if row.priority else 'Нет', score=profile['score'], email=row.email,
                      phone=row.phone, telegram=row.telegram_username, location=row.location, notes=row.notes,
                      source=row.source, channel={'target':'Target','work':'Work.ua','djinni':'Djinni',
                      'manual':'Вручную','telegram':'Telegram'}.get(getattr(row,'channel',None),'Другое'),
                      coverage=f"{profile['coverage']}/{len(breakdown)}",
                      months=confirmed.get('experience', period.get('months') if period.get('short') in ('dates','exact') else None))
        for key in FIELDS:
            values[key] = str(fields[key][1]) if key in fields else None
            values[key + '_points'] = breakdown.get(key, {}).get('points')
        person = row.name if 'name' in selected else f'Строка {index}'
        # Respect the schema captured when this person applied. Never move a
        # historical answer beneath a re-purposed field with a different label.
        custom = {k for k, (label, _) in schema_columns.items()
                  if k.startswith('field_') and field_labels.get(k) == label}
        for k in custom:
            values[k] = (row.answers or {}).get(k)
        targets = {}
        for question, value in (row.answers or {}).items():
            if question in custom and question not in selected:
                continue
            if criterion(question) and criterion(question) not in selected:
                continue
            group = 'original' if question == 'Исходная анкета' else 'answers'
            if group not in selected or value is None or value == '':
                continue
            if answers is None:
                answers = book.table('Анкеты', [('Кандидат' if 'name' in selected else 'Строка', 31),
                    *([('Контакт', 36)] if contacts else []), ('Вопрос', 30), ('Ответ', 80)])
            contact = next((values[k] for k in contacts if values[k]), '')
            title = field_labels.get(question) or FIELDS.get(criterion(question)) or question
            n = book.row(answers, [person, *([contact] if contacts else []), title, str(value)],
                         person=person, limit=9, band=index, detail=title)
            targets.setdefault(group, n)
            if not answers.cell(n, 1).hyperlink:
                link(answers.cell(n, 1), sheet, f'A{index}')
            values[group] = 'Открыть'
        book.row(sheet, [values.get(k) for k in selected], person=person, limit=2)
        if 'source' in selected and re.fullmatch(
                r'https://(?:www\.work\.ua/employer/my/applicants/\d+/\?jobId=\d+|djinni\.co/home/inbox/\d+/)', row.source or ''):
            cell = sheet.cell(index, selected.index('source') + 1)
            if not cell.hyperlink:
                cell.hyperlink = row.source
        for key, n in targets.items():
            link(sheet.cell(index, selected.index(key) + 1), answers, f'A{n}')
    return book.save()
