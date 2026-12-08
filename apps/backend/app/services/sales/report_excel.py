"""Application-side XLSX download: uses the exact same filtered report as the UI."""
import io
from datetime import datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.utils import get_column_letter

ROLES = {'sales_first': 'Sales 1 (Payments)', 'sales_second': 'Sales 2 (Payments)', 'partner': 'Партнёр (Payments)',
    'project_lead': 'Lead (Sales)', 'crm_owner': 'Ответственный CRM', 'communicated': 'Общался (CRM)'}
ISSUES = {'brand_unconfirmed': 'Бренд не подтверждён', 'ambiguous_contact': 'Несколько контактов с одинаковым именем',
    'crm_not_matched': 'Контакт CRM не найден', 'contract_unconfirmed': 'Дата и сумма договора не подтверждены',
    'duplicate_project_id': 'ID повторяется в Sales', 'payment_purpose_unclear': 'Смешанное назначение платежа',
    'crm_history_incomplete': 'История CRM загружена не полностью', 'amount_conflict': 'Расхождение сумм',
    'identity_review': 'Связь с CRM требует проверки', 'stage_review': 'Оплата есть — проверить stage',
    'missing_client': 'В Payments не указано имя клиента', 'missing_amount': 'В Payments не указана сумма'}


def excel_rows(data):
    headers = ['Клиент', 'ID проекта', 'Даты оплаты дизайна', 'Оплаты дизайна, USD', 'Дизайн за период, USD',
        'Первый платёж за проект', 'Первый платёж, USD', 'Даты договоров', 'Суммы договоров, USD',
        'Дата депозита (Sales)', 'Стоимость проекта (Sales), USD', 'Участники и роли', 'Проверка', 'Примечание',
        'Conversation', 'Opportunity', 'Payments', 'Sales', 'Название opportunity', 'Pipeline', 'Stage', 'Статус CRM', 'Бренд']
    rows = []
    for r in data['rows']:
        design = [p for p in r['payments'] if p['kind'] == 'design']
        first = r['first_project_payment']
        rows.append([r['client'], r['id'], '\n'.join(p['date'] for p in design), '\n'.join(f'{p["amount"]:,.2f}' if p['amount'] is not None else 'Не указана' for p in design),
            float(r['design_total']), datetime.fromisoformat(first['date']) if first else None, first['amount'] if first else None,
            '\n'.join(c['date'] for c in r['contracts']), '\n'.join(f'{c["amount"]:,.2f}' for c in r['contracts']),
            '\n'.join(s['deposit_date'] or '' for s in r['sales']),
            r['sales'][0]['amount'] if len(r['sales']) == 1 else None,
            '\n'.join(f'{p["name"]} — {ROLES.get(p["role"], p["role"])}' for p in r['people']),
            '\n'.join(ISSUES.get(i, i) for i in r['issues']) or 'По доступным источникам', r['evidence_note'],
            r['conversations'][0]['url'] if r['conversations'] else '',
            r['opportunities'][0]['url'] if r['opportunities'] else '',
            r['payments'][0]['url'] if r['payments'] else '', r['sales'][0]['url'] if r['sales'] else '',
            '\n'.join(o['name'] for o in r['opportunities']), '\n'.join(o['pipeline'] for o in r['opportunities']),
            '\n'.join(o['stage'] for o in r['opportunities']), '\n'.join(o['status'] for o in r['opportunities']),
            'WallPanels' if r['brand'] == 'wallpanels' else 'Не подтверждён'])
    return headers, rows


def export_report(data):
    wb = Workbook(); main = wb.active; main.title = 'Клиенты'
    details = wb.create_sheet('Платежи'); links = wb.create_sheet('Источники')
    heads, rows = excel_rows(data)
    all_payments = [[r['client'], r['id'], datetime.fromisoformat(p['date']), p['amount'], p['purpose'],
        p['sales_first'], p['sales_second'], p['partner'], p['source_row'], p['url']] for r in data['rows'] for p in r['payments']]
    all_links = []
    for r in data['rows']:
        all_links += [[r['client'], r['id'], 'Conversation', x.get('name') or 'Диалог', x['url']] for x in r['conversations']]
        all_links += [[r['client'], r['id'], 'Opportunity', x.get('name') or 'Сделка', x['url']] for x in r['opportunities']]
        all_links += [[r['client'], r['id'], 'Договор', x.get('note', ''), x['url']] for x in r['contracts']]
    def write(sheet, title, headers, values, widths, link_columns):
        sheet.sheet_view.showGridLines = False; sheet.freeze_panes = 'D6'
        sheet.cell(2, 2, title); sheet.cell(2, 2).font = Font(name='Helvetica Neue', size=14, bold=True)
        sheet.cell(3, 2, f'{data["from_date"]} — {data["to_date"]} · источник: {data.get("source_name", "Payments")} · снимок {str(data.get("fetched_at") or "")[:10]}')
        for col, name in enumerate(headers, 2): sheet.cell(5, col, name)
        for rowno, values_row in enumerate(values, 6):
            for col, value in enumerate(values_row, 2):
                c = sheet.cell(rowno, col, value)
                if isinstance(value, str) and value.startswith(('=', '+', '-', '@')): c.data_type = 's'
                if col - 2 in link_columns and value:
                    c.hyperlink = value; c.value = 'Открыть'; c.font = Font(name='Helvetica Neue', size=10, color='245A77', underline='single')
                if isinstance(value, datetime): c.number_format = 'dd.mm.yyyy'
                elif isinstance(value, (int, float)) and col - 2 not in (8,) : c.number_format = '#,##0.00;[Red](#,##0.00);–'
        last = max(6, len(values) + 5)
        for row in sheet.iter_rows(min_row=3, max_row=last, min_col=2, max_col=len(headers)+1):
            for c in row:
                if not c.hyperlink: c.font = Font(name='Helvetica Neue', size=10, bold=c.row == 5)
                c.alignment = Alignment(vertical='center', wrap_text=True)
                if c.row == 5: c.fill = PatternFill('solid', fgColor='E8E8E4')
        sheet.column_dimensions['A'].width = 2
        for col, width in enumerate(widths, 2): sheet.column_dimensions[get_column_letter(col)].width = width
        for n, row in enumerate(values, 6): sheet.row_dimensions[n].height = max(28, 14 * max((str(v).count('\n')+1 for v in row), default=1))
        sheet.row_dimensions[5].height = 32
        if values:
            table = Table(displayName={'Клиенты': 'Clients', 'Платежи': 'Payments', 'Источники': 'Sources'}[sheet.title], ref=f'B5:{get_column_letter(len(headers)+1)}{last}')
            table.tableStyleInfo = TableStyleInfo(name='TableStyleLight1', showRowStripes=True); sheet.add_table(table)
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.orientation = 'landscape'; sheet.page_setup.fitToWidth = 1; sheet.page_setup.fitToHeight = 0
        sheet.print_title_rows = '1:5'
    write(main, 'WallPanels · Клиенты и оплаты', heads, rows, [25,12,20,20,18,20,18,20,20,20,20,40,42,48,15,15,15,15,30,22,24,15,20], {14,15,16,17})
    write(details, 'WallPanels · Платежи за выбранный период', ['Клиент','ID проекта','Дата','Сумма, USD','Назначение','Sales 1','Sales 2','Партнёр','Строка Payments','Источник'], all_payments, [28,12,15,18,28,20,20,20,15,15], {9})
    write(links, 'WallPanels · Ссылки для сверки', ['Клиент','ID проекта','Тип','Описание','Источник'], all_links, [28,12,18,55,18], {4})
    main.cell(len(rows)+8, 2, 'Пустые поля договора — данные не подтверждены. Стоимость и депозит из Sales показаны только для сверки. Первый платёж может быть до выбранного периода.')
    out = io.BytesIO(); wb.save(out); return out.getvalue()
