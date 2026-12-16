"""Recruitment exports contain the selected applications, never interview tokens or mail."""
from io import BytesIO
import re
from zoneinfo import ZoneInfo

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.hr_scoring import qualification_score


def worksheet_url(value):
    # Only canonical job sheets. Strip the individual application row from each link.
    match = re.fullmatch(r'(https://docs\.google\.com/spreadsheets/d/[\w-]{20,120}/edit(?:#gid=\d+)?)(?:&range=A\d+)?', value or '', re.ASCII)
    return match[1] if match else None


def candidate_workbook(vacancy_name, candidates, statuses):
    book = Workbook()
    sheet = book.active
    sheet.title = 'Кандидаты'
    sheet.freeze_panes = 'B2'
    sheet.sheet_view.showGridLines = False
    headers = ['Кандидат', 'Вакансия', 'Отклик (Киев)', 'Статус', 'Приоритет', 'Оценка',
               'Email', 'Телефон', 'Telegram', 'Местоположение', 'Заметки HR', 'Источник', 'Канал']
    widths = [30, 28, 22, 24, 15, 12, 34, 22, 22, 26, 48, 42, 18]
    for index, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width

    row_numbers = {}

    def write(target, values):
        target.append([ILLEGAL_CHARACTERS_RE.sub('', v) if isinstance(v, str) else v for v in values])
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
        write(sheet, [
            row.name, vacancy_name, row.created_at.astimezone(kyiv).replace(tzinfo=None),
            ', '.join(statuses.get(k,k) for k in [row.status, *(getattr(row,'extra_statuses',None) or [])]), 'Да' if row.priority else 'Нет',
            qualification_score(row.answers or {})['score'], row.email, row.phone,
            row.telegram_username, row.location, row.notes, row.source,
            {'target':'Target','work':'Work.ua','djinni':'Djinni','manual':'Вручную','telegram':'Telegram'}.get(getattr(row,'channel',None),'Другое'),
        ])
        for question, value in (row.answers or {}).items():
            if not value:
                continue
            if answers is None:
                answers = book.create_sheet('Анкеты')
                answers.freeze_panes = 'B2'
                for col, width in zip('ABCD', [30, 32, 55, 72]):
                    answers.column_dimensions[col].width = width
                write(answers, ['Кандидат', 'Контакт', 'Вопрос', 'Ответ'])
            write(answers, [row.name, row.email or row.phone or row.telegram_username, question, str(value)])
    for tab in book:
        tab.auto_filter.ref = tab.dimensions
        tab.row_dimensions[1].height = 26
    output = BytesIO()
    book.save(output)
    return output.getvalue()
