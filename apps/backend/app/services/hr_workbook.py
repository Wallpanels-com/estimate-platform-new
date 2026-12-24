"""Presentation shared by all HR downloads. Only selected data reaches a sheet."""
from datetime import datetime
from io import BytesIO
import re
import unicodedata

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import quote_sheetname
from openpyxl.worksheet.hyperlink import Hyperlink

_INVALID = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]')


def select_keys(options, columns):
    available = [item['key'] for item in options]
    if columns is None:
        return available
    wanted = set(columns.split(','))
    if not wanted or not wanted.issubset(available):
        raise ValueError('Проверьте выбранные поля и повторите выгрузку.')
    return [key for key in available if key in wanted]


def clean(value):
    return _INVALID.sub(' ', value).replace('\r\n', '\n').replace('\r', '\n') if isinstance(value, str) else value


def lines(value, width):
    # Conservative word wrapping with a margin for font differences and filter icons.
    if not isinstance(value, str):
        return 1
    limit = max(6, int((width - 3) * .81))
    count = 0
    for line in value.split('\n'):
        count += 1
        used = 0
        for token in re.findall(r'\S+\s*|\s+', line):
            size = sum(2 if unicodedata.east_asian_width(ch) in 'WF' or ch in 'ШЩЖЮMW@' else 1
                       for ch in token.expandtabs(4))
            if used and used + size > limit:
                count += 1
                used = 0
            count += max(0, (size - 1) // limit)
            used += (size - 1) % limit + 1
    return count


def chunks(text):
    # Keep paragraph boundaries where possible. Joining the pieces reproduces
    # the source, even with empty lines and long words. Never rely on Excel autofit.
    while text:
        end = min(600, len(text))
        while lines(text[:end], 88) > 12:
            end = max(1, end * 3 // 4)
        if end < len(text):
            for sep in ('\n', ' '):
                pos = text.rfind(sep, end // 2, end)
                if pos >= 0:
                    end = pos + 1
                    break
        yield text[:end]
        text = text[end:]


def link(cell, target, address):
    cell.hyperlink = Hyperlink(ref=cell.coordinate, location=f'{quote_sheetname(target.title)}!{address}')
    cell.font = Font(name='Calibri', size=11, color='126455', underline='single')


class HRBook:
    def __init__(self):
        self.book = Workbook()
        self.book.remove(self.book.active)
        self.texts = None
        self.last = {}

    def table(self, title, columns, freeze=True):
        sheet = self.book.create_sheet(title)
        sheet.sheet_view.showGridLines = False
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.orientation = 'landscape'
        sheet.page_setup.fitToWidth = 1 if len(columns) <= 6 else 0
        sheet.page_setup.fitToHeight = 0
        sheet.sheet_properties.tabColor = '245649' if len(self.book.worksheets) == 1 else '7EAA99'
        sheet.freeze_panes = 'B2' if freeze and len(columns)>1 else 'A2'
        sheet.print_title_rows = '1:1'
        height = 2
        for idx, (label, width) in enumerate(columns, 1):
            label = clean(label)
            cell = sheet.cell(1, idx, label)
            cell.data_type = 's'
            sheet.column_dimensions[cell.column_letter].width = width
            height = max(height, lines(label, width - 3))
            cell.font = Font(name='Calibri', size=11, bold=True, color='FFFFFF')
            cell.fill = PatternFill('solid', fgColor='244A40')
            cell.alignment = Alignment(vertical='center', horizontal='left', wrap_text=True, indent=1)
        sheet.row_dimensions[1].height = min(400, 12 + height * 16)
        self.last[sheet] = 1
        return sheet

    def row(self, sheet, values, *, person='', limit=3, band=None, detail=None):
        index = self.last[sheet] + 1
        self.last[sheet] = index
        shade = (index if band is None else band) % 2
        fill = PatternFill('solid', fgColor='F0F6F3' if shade else 'FFFFFF')
        height = 1
        for idx, raw in enumerate(values, 1):
            cell = sheet.cell(index, idx)
            width = sheet.column_dimensions[cell.column_letter].width
            value = clean(raw)
            count = lines(value, width)
            if sheet != self.texts and isinstance(value, str) and (count > limit or len(value) > 16000):
                if self.texts is None:
                    self.texts = self.table('Длинные тексты', [('Запись', 30), ('Поле', 26), ('Часть', 14), ('Полный текст', 88)])
                first = self.last[self.texts] + 1
                ref = detail or sheet.cell(1, idx).value
                for part, chunk in enumerate(chunks(value), 1):
                    entry = clean(person) or f'Строка {index}'
                    if len(entry) > 160 or lines(entry, 30) > 10:
                        entry = f'Строка {index}'
                    row = self.row(self.texts, [entry, ref if lines(ref, 26) <= 10 else sheet.title, part, chunk], band=index)
                    link(self.texts.cell(row, 2), sheet, cell.coordinate)
                value = 'Читать'
                link(cell, self.texts, f'D{first}')
                count = 1
            cell.value = value
            if isinstance(value, str):
                cell.data_type = 's'
            if isinstance(value, datetime):
                cell.number_format = 'dd.mm.yyyy hh:mm'
            if not cell.hyperlink:
                cell.font = Font(name='Calibri', size=11, color='203B34' if idx == 1 else '23332F',
                                 bold=idx == 1 and sheet != self.texts)
            cell.fill = fill
            cell.alignment = Alignment(vertical='top' if count > 1 or sheet == self.texts else 'center',
                                       horizontal='right' if type(value) in (int, float) else 'left',
                                       wrap_text=True, indent=1)
            height = max(height, count)
        sheet.row_dimensions[index].height = min(400, height * 16 + 10)
        return index

    def save(self):
        for sheet in self.book:
            sheet.auto_filter.ref = sheet.dimensions
        output = BytesIO()
        self.book.save(output)
        return output.getvalue()
