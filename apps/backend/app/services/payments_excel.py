"""Application download of the exact displayed snapshot; never reads/writes Google."""
import io
import math
from datetime import datetime
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.utils import get_column_letter
from app.services.payments import COLUMNS, SOURCE_URL, parse_amount, parse_date


def export_payments(rows, checked_at):
    book = Workbook()
    sheet = book.active
    sheet.title = 'Payments'
    sheet.sheet_view.showGridLines = False
    sheet.freeze_panes = 'D5'
    sheet.cell(1, 1, 'Payments').font = Font(name='Helvetica Neue', size=14, bold=True)
    sheet.cell(2, 1, 'Google Sheets · Payments').hyperlink = SOURCE_URL
    sheet.cell(2, 1).font = Font(name='Helvetica Neue', size=10, color='795A34', underline='single')
    sheet.cell(2, 6, 'Source checked: ' + checked_at.isoformat()).font = Font(name='Helvetica Neue', size=10)
    sheet.merge_cells('F2:J2')
    for col, name in enumerate(COLUMNS, 1):
        sheet.cell(4, col, name)
    widths = [15, 12, 32, 18, 30, 21, 21, 21, 22, 22]
    edge = Side(style='thin', color='D5D7D0')
    total = 0
    for rowno, item in enumerate(rows, 5):
        values = item['cells']
        for col, value in enumerate(values, 1):
            cell = sheet.cell(rowno, col, value or None)
            if isinstance(cell.value, str):
                cell.data_type = 's'  # Source text cannot become an Excel formula.
            if col == 1:
                parsed = parse_date(value)
                if parsed:
                    cell.value = datetime.fromisoformat(parsed)
                    cell.number_format = 'dd.mm.yyyy'
            if col == 4:
                amount = parse_amount(value)
                if amount is not None:
                    cell.value = amount
                    cell.number_format = '$#,##0.00;[Red]($#,##0.00);$0.00'
                    total += round(amount * 100)
            if col == 3:
                cell.hyperlink = f'{SOURCE_URL}&range=A{item["source_row"]}:J{item["source_row"]}'
                if not cell.value:
                    cell.value = 'Client not specified'
                cell.data_type = 's'
        lines = max(max(1, sum(max(1, math.ceil(len(part) / max(1, widths[i] - 3))) for part in str(value).split('\n'))) for i, value in enumerate(values))
        sheet.row_dimensions[rowno].height = max(28, 15 * lines + 8)
    last = len(rows) + 4
    for row in sheet.iter_rows(min_row=4, max_row=max(4, last), max_col=10):
        for cell in row:
            cell.font = Font(name='Helvetica Neue', size=10, bold=cell.row == 4,
                             color='795A34' if cell.hyperlink else '252620',
                             underline='single' if cell.hyperlink else None)
            cell.border = Border(left=edge, right=edge, top=edge, bottom=edge)
            cell.alignment = Alignment(vertical='center', wrap_text=True, horizontal='right' if cell.column == 4 and cell.row > 4 else 'left')
            if cell.row == 4:
                cell.fill = PatternFill('solid', fgColor='ECEEE7')
    for col, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(col)].width = width
    sheet.row_dimensions[4].height = 30
    if rows:
        table = Table(displayName='Payments', ref=f'A4:J{last}')
        table.tableStyleInfo = TableStyleInfo(name='TableStyleLight1', showRowStripes=True)
        sheet.add_table(table)
    sheet.cell(last + 2, 3, f'Total · {len(rows)} payments').font = Font(name='Helvetica Neue', size=10, bold=True)
    sheet.cell(last + 2, 4, total / 100).number_format = '$#,##0.00;[Red]($#,##0.00);$0.00'
    sheet.cell(last + 2, 4).font = Font(name='Helvetica Neue', size=10, bold=True)
    sheet.print_title_rows = '1:4'
    sheet.print_options.horizontalCentered = True
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = 'landscape'
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A3
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()
