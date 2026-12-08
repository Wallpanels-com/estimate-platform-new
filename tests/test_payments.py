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

    async def test_sales_grant_required_and_writes_denied(self):
        await access.authorize_request(user(['sales_control']), O(), request('/payments'))
        for pages, method, status in [(['estimates'], 'GET', 403), ([], 'GET', 403), (['sales_control'], 'POST', 405), (['sales_control'], 'PATCH', 405), (['sales_control'], 'DELETE', 405)]:
            with self.subTest(pages=pages, method=method):
                with self.assertRaises(HTTPException) as error:
                    await access.authorize_request(user(pages), O(), request('/payments', method))
                self.assertEqual(error.exception.status_code, status)
