"""Recruitment exports contain the selected applications, never interview tokens or mail."""
from io import BytesIO
import re
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.hr_match import match_profile
from app.services.hr_scoring import details, FIELDS, criterion


# XML 1.0 Char excludes noncharacters emitted by some PDF text layers.
# Keep tabs, line breaks, multilingual text and supplementary characters.
_INVALID_XML = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]')


def worksheet_url(value):
    # Only canonical job sheets. Strip the individual application row from each link.
    match = re.fullmatch(r'(https://docs\.google\.com/spreadsheets/d/[\w-]{20,120}/edit(?:#gid=\d+)?)(?:&range=A\d+)?', value or '', re.ASCII)
    return match[1] if match else None


def candidate_workbook(vacancy_name, candidates, statuses, rubric=None, intake_fields=None):
    book = Workbook()
    sheet = book.active
    sheet.title = 'Кандидаты'
    sheet.freeze_panes = 'B2'
    sheet.sheet_view.showGridLines = False
    headers = ['Кандидат', 'Вакансия', 'Отклик (Киев)', 'Статус', 'Приоритет', 'Оценка',
               'Email', 'Телефон', 'Telegram', 'Местоположение', 'Заметки HR', 'Источник', 'Канал', *FIELDS.values(),
               'Данные по критериям', 'Стаж, мес.', *(f'{label} · баллы' for label in FIELDS.values())]
    widths = [30, 28, 22, 24, 15, 12, 34, 22, 22, 26, 48, 42, 18, 42, 34, 30, 38, 42, 24, 16, *([23]*len(FIELDS))]
    for index, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width

    row_numbers = {}
    long_text = None

    def write(target, values):
        nonlocal long_text
        # openpyxl silently truncates long strings. Keep the full value in
        # numbered parts and leave one row per candidate on the main sheet.
        cleaned = []
        for column, value in enumerate(values, 1):
            if isinstance(value, str):
                value = _INVALID_XML.sub(' ', value)
                if len(value.encode('utf-16-le')) > 32767 * 2:
                    if long_text is None:
                        long_text = book.create_sheet("Длинные тексты")
                        long_text.freeze_panes = "D2"
                        for letter, width in zip("ABCD", (36, 25, 15, 90)):
                            long_text.column_dimensions[letter].width = width
                        write(long_text, ["Кандидат", "Ячейка", "Часть", "Текст"])
                    cell = f"{target.title}!{get_column_letter(column)}{row_numbers[target] + 1}"
                    first = row_numbers[long_text] + 1
                    # Even supplementary characters fit, without cutting surrogate pairs.
                    for part, start in enumerate(range(0, len(value), 16000), 1):
                        write(long_text, [values[0], cell, part, value[start:start+16000]])
                    value = f'Полный текст на листе «Длинные тексты», строки {first}–{row_numbers[long_text]}'
            cleaned.append(value)
        target.append(cleaned)
        row_numbers[target] = row_numbers.get(target, 0) + 1
        for cell in target[row_numbers[target]]:
            if isinstance(cell.value, str):
                cell.data_type = 's'
            if cell.row == 1:
                cell.font = Font(bold=True, color='FFFFFF')
                cell.fill = PatternFill('solid', fgColor='2E493C')
            cell.alignment = Alignment(vertical='center', wrap_text=True)

    write(sheet, headers)
    kyiv = ZoneInfo('Europe/Kyiv')
    answers = None
    for row in candidates:
        schema = getattr(row, "intake_fields", None)
        field_labels = {f["key"]: f["label"] for f in (schema if schema is not None else intake_fields or [])}
        facts = getattr(row,'cv_facts',None)
        profile = match_profile(row.answers or {},rubric,facts,row.created_at)
        breakdown = {e['criterion']:e for e in profile['evidence']}
        period = breakdown.get('experience',{})
        fields = details((facts or {}).get('fields',{})) | details(row.answers or {})
        for key,item in breakdown.items():
            if item['points'] is not None and item['answer'] and item['origin'] in ('cv','text','both'):
                fields[key] = item['question'],item['answer']
        notes = [row.notes] if row.notes else []
        for label, answer in (row.answers or {}).items():
            if (answer and not criterion(label) and label != 'Исходная анкета'
                    and not re.search(r'^(id|created_time|lead_status|platform|is_organic|priority)$|^(ad|adset|campaign|form)_',label,re.I)):
                label = field_labels.get(label, label)
                notes.append(f"{label.replace('_',' ')} — {answer}")
        write(sheet, [
            row.name, vacancy_name, row.created_at.astimezone(kyiv).replace(tzinfo=None),
            ', '.join(statuses.get(k,k) for k in [row.status, *(getattr(row,'extra_statuses',None) or [])]), 'Да' if row.priority else 'Нет',
            profile['score'], row.email, row.phone,
            row.telegram_username, row.location, "\n".join(notes), row.source,
            {'target':'Target','work':'Work.ua','djinni':'Djinni','manual':'Вручную','telegram':'Telegram'}.get(getattr(row,'channel',None),'Другое'),
            *(str(fields[key][1]).replace('_',' ') if key in fields else None for key in FIELDS),
            f"{profile['coverage']}/{len(breakdown)}",
            period['months'] if period.get('short') in ('dates','exact') else None,
            *(breakdown.get(key,{}).get('points') for key in FIELDS),
        ])
        for question, value in (row.answers or {}).items():
            if value is None or value == "":
                continue
            if answers is None:
                answers = book.create_sheet('Анкеты')
                answers.freeze_panes = 'B2'
                for col, width in zip('ABCD', [30, 32, 55, 72]):
                    answers.column_dimensions[col].width = width
                write(answers, ['Кандидат', 'Контакт', 'Вопрос', 'Ответ'])
            write(answers, [row.name, row.email or row.phone or row.telegram_username, field_labels.get(question, question), str(value)])
    for tab in book:
        tab.auto_filter.ref = tab.dimensions
        tab.row_dimensions[1].height = 26
    output = BytesIO()
    book.save(output)
    return output.getvalue()
