"""Read-only source fidelity, cache recovery and Payments access boundaries."""
import asyncio
import csv
import io
import sys
from pathlib import Path
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services.payments import COLUMNS, PaymentsFeed, parse_csv, parse_date, parse_amount
from test_page_access import access, request, user, O, HTTPException


def sheet(*rows):
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(COLUMNS)
    writer.writerows(rows)
    return out.getvalue()


class PaymentsParsing(TestCase):
    def test_preserves_source_values_partial_rows_and_row_links(self):
        rows = parse_csv('\ufeff' + sheet(
            ['1-2-2026', '0021', 'Example, Client', '$1,200.50', '60% payment', 'A', 'B', '-', 'YES', 'NO'],
            ['', '', '', '', '', '', '', '-', '', 'NO'],
            ['', '0022', 'Undated client', '', 'Technical Drawings'],
            ['11-30-2026', '0023', 'Zero payment', '$0.00', 'Delivery payment'],
        ))
        self.assertEqual([r['source_row'] for r in rows], [2, 4, 5])
        self.assertEqual(rows[0]['project_id'], '0021')
        self.assertEqual(rows[0]['date_iso'], '2026-01-02')
        self.assertEqual(rows[0]['amount_value'], 1200.50)
        self.assertEqual(rows[0]['what_for'], '60% payment')
        self.assertIn('&range=A4:J4', rows[1]['source_url'])
        self.assertIsNone(rows[1]['date_iso'])
        self.assertIsNone(rows[1]['amount_value'])
        self.assertEqual(rows[2]['amount_value'], 0)

    def test_invalid_values_remain_visible_without_fabricated_numbers(self):
        row = parse_csv(sheet(['not a date', '9', 'Name', 'TBD', 'Progress payment']))[0]
        self.assertEqual(row['date'], 'not a date')
        self.assertEqual(row['amount'], 'TBD')
        self.assertIsNone(row['date_iso'])
        self.assertIsNone(row['amount_value'])
        self.assertEqual(parse_amount('($5,200.10)'), -5200.10)
        self.assertIsNone(parse_amount('NaN'))
        self.assertIsNone(parse_date('2-30-2026'))

    def test_rejects_login_page_or_changed_schema(self):
        for content in ['<html>Login</html>', sheet().replace('What for', 'Other')]:
            with self.assertRaises(ValueError): parse_csv(content)


class PaymentsRefresh(IsolatedAsyncioTestCase):
    async def test_single_flight_cache_refresh_and_source_deletions(self):
        now = [0]
        fetch = AsyncMock(return_value=sheet(['1-1-2026', '1', 'A', '$1', '10% payment']))
        feed = PaymentsFeed(fetch, clock=lambda: now[0])
        results = await asyncio.gather(*[feed.get() for _ in range(8)])
        self.assertEqual(fetch.await_count, 1)
        self.assertTrue(all(r['rows'] == results[0]['rows'] for r in results))
        now[0] = 14
        await feed.get()
        self.assertEqual(fetch.await_count, 1)
        now[0] = 20
        fetch.return_value = sheet(['2-1-2026', '2', 'B', '$2', '60% payment'])
        updated = await feed.get()
        self.assertEqual([r['client'] for r in updated['rows']], ['B'])
        self.assertNotEqual(updated['version'], results[0]['version'])

    async def test_failure_retains_snapshot_then_recovers(self):
        now = [0]
        fetch = AsyncMock(return_value=sheet(['1-1-2026', '1', 'A', '$1']))
        feed = PaymentsFeed(fetch, clock=lambda: now[0])
        first = await feed.get()
        now[0] = 20
        fetch.return_value = '<html>Login</html>'
        failed = await feed.get()
        self.assertTrue(failed['stale'])
        self.assertEqual(failed['rows'], first['rows'])
        self.assertEqual(failed['checked_at'], first['checked_at'])
        now[0] = 40
        fetch.return_value = sheet()
        recovered = await feed.get()
        self.assertFalse(recovered['stale'])
        self.assertEqual(recovered['rows'], [])

    async def test_initial_failure_does_not_look_like_empty_payments(self):
        feed = PaymentsFeed(AsyncMock(return_value='Access denied'))
        with self.assertRaisesRegex(ValueError, 'temporarily unavailable'): await feed.get()

    async def test_payments_grant_is_independent_and_writes_denied(self):
        await access.authorize_request(user(['payments']), O(), request('/payments'))
        await access.authorize_request(user(['payments']), O(), request('/payments/export', 'POST'))
        with self.assertRaises(HTTPException):
            await access.authorize_request(user(['estimates']), O(), request('/payments/export', 'POST'))
        for pages, method, status in [(['sales_control'], 'GET', 403), (['estimates'], 'GET', 403), ([], 'GET', 403), (['payments'], 'POST', 405), (['payments'], 'PATCH', 405), (['payments'], 'DELETE', 405)]:
            with self.subTest(pages=pages, method=method):
                with self.assertRaises(HTTPException) as error:
                    await access.authorize_request(user(pages), O(), request('/payments', method))
                self.assertEqual(error.exception.status_code, status)


class PaymentsExcel(TestCase):
    def test_download_preserves_order_types_links_and_literal_text(self):
        from datetime import datetime, timezone
        from openpyxl import load_workbook
        from app.services.payments_excel import export_payments
        rows = [
            dict(source_row=12, cells=['11-30-2026','0007','=1+1','$1,200.50','60% payment','A','B','C','YES','NO']),
            dict(source_row=2, cells=['1-1-2026','9','Other','$0.00','Delivery payment','','','','','']),
            dict(source_row=4, cells=['','10','No amount','','Progress payment','','','','','']),
        ]
        book = load_workbook(io.BytesIO(export_payments(rows, datetime(2026,12,9,tzinfo=timezone.utc))))
        self.assertEqual(book.sheetnames, ['Payments'])
        sheet = book.active
        self.assertEqual([c.value for c in sheet[4]], list(COLUMNS))
        self.assertEqual([sheet.cell(r,2).value for r in (5,6,7)], ['0007','9','10'])
        self.assertEqual(sheet['A5'].value, datetime(2026,11,30))
        self.assertEqual(sheet['D5'].value, 1200.5)
        self.assertEqual(sheet['D6'].value, 0)
        self.assertIsNone(sheet['D7'].value)
        self.assertEqual(sheet['C5'].value, '=1+1')
        self.assertEqual(sheet['C5'].data_type, 's')
        self.assertTrue(sheet['C5'].hyperlink.target.endswith('&range=A12:J12'))
        self.assertEqual(sheet['E5'].value, '60% payment')
        self.assertEqual(sheet.freeze_panes, 'D5')
        self.assertEqual(sheet.tables['Payments'].ref, 'A4:J7')
        self.assertEqual(sheet['D9'].value, 1200.5)
        self.assertEqual(sheet['C5'].border.bottom.style, 'thin')

    def test_empty_selection_has_headers_and_zero_total(self):
        from datetime import datetime, timezone
        from openpyxl import load_workbook
        from app.services.payments_excel import export_payments
        sheet = load_workbook(io.BytesIO(export_payments([], datetime.now(timezone.utc)))).active
        self.assertEqual([c.value for c in sheet[4]], list(COLUMNS))
        self.assertEqual(sheet['D6'].value, 0)
        self.assertEqual(len(sheet.tables), 0)
