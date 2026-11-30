"""No-price presentations keep scope and saved money, omit every price block."""
from copy import deepcopy
from datetime import date
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
import sys, uuid
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'apps/backend'), str(ROOT/'tests')]
from pypdf import PdfReader
from pydantic import ValidationError
from test_final_layout import estimate, zone, item
from app.services.proposal_display import select_display_options, presentation_view, without_prices, price_free_detail
from app.services.proposal_brands import select_brand, initial_layout, profile
from app.services.final_estimate_service import generate_final_estimate
from app.services.pre_estimate_service import generate_pre_estimate
from app.services import final_zone_layout, pre_estimate_v2
from app.api.v1.estimates import PresentationOptionsUpdate

class PriceFree(TestCase):
    def test_embedded_currency_removed_dimensions_and_quantity_preserved(self):
        for source, expected in [
            ('Panels — $9,800.00', 'Panels'), ('Glass doors — $1500 total.', 'Glass doors.'), ('5 LF × $1,200.00 = 6000', '5 LF'),
            ('17.6 linear x 1200 = 21120', '17.6 linear'),
            ('Finish at $70.00 per SF', 'Finish'), ('2 x 4 lumber', '2 x 4 lumber'), ('2 x 4 = 8 sq ft', '2 x 4 = 8 sq ft'),
            ('Panel 2 ft x 8 ft', 'Panel 2 ft x 8 ft'), ('WP-SL-001 Walnut 3D', 'WP-SL-001 Walnut 3D')]:
            self.assertEqual(without_prices(source), expected)
        measured=item(description='Kitchen cabinetry 12 SF.', quantity=Decimal(12), unit='SF')
        self.assertEqual(price_free_detail(measured), 'Kitchen cabinetry 12 SF.')
        self.assertEqual(price_free_detail(measured, False), '12 SF')
        with self.assertRaises(ValidationError): PresentationOptionsUpdate(show_prices='false')
        self.assertFalse(PresentationOptionsUpdate(show_prices=False).show_prices)

    def test_both_brands_modes_hide_money_totals_summary_and_keep_source(self):
        est=estimate([zone(count=3)])
        est.prepared_by='Local QA';est.estimate_date=date(2026,11,30)
        z=est.zones[0];z.label='Kitchen';z._presentation_notes=['Bench is not included']
        z._pre_range={'lower':'10000','upper':'12000'}
        est._pre_range_summary={'lower':'10000','upper':'12000','grand_lower':'10700','grand_upper':'12840','direct_total':None,'tax_label':'Tax (7%)','tax_lower':'700','tax_upper':'840'}
        est._presentation_notes_enabled=True
        for i in est.line_items:
            i.zone_id=z.id;i.calc_type='sf';i.unit='SF';i.name='Panels 2 x 4';i.description='Matte finish at $70.00 per SF'
        direct=item(name='Additional fitting',calc_type='fixed',quantity=Decimal(1),zone_id=None)
        est.line_items.append(direct)
        est.subtotal=est.final_total=sum(i.total_price for i in est.line_items)
        with TemporaryDirectory() as folder:
            for brand in ('wallpanels','verona'):
                select_brand(est,brand)
                est.pdf_layout['presentation_tax']={'enabled':True,'mode':'percent','rate':'7','amount':'0'}
                select_display_options(est,{'show_prices':False,'show_calculations':False})
                self.assertFalse(initial_layout(est)['presentation_options']['show_prices'])
                before=deepcopy(est)
                for mode in ('pre','final'):
                    with self.subTest(brand=brand,mode=mode):
                        out=Path(folder)/f'{mode}-{brand}.pdf'
                        with patch.object(final_zone_layout,'draw_total',wraps=final_zone_layout.draw_total) as totals,patch.object(pre_estimate_v2,'money_block',wraps=pre_estimate_v2.money_block) as blocks:
                            path=generate_pre_estimate(est,out) if mode=='pre' else generate_final_estimate(est,folder)
                            totals.assert_not_called();blocks.assert_not_called()
                        pages=PdfReader(path).pages[:-profile(brand).company_pages]
                        text=' '.join(p.extract_text() for p in pages)
                        for forbidden in ('$', 'Investment summary','Investment Summary','GRAND TOTAL','Estimated Zone Investment','Fixed amount','7%'):
                            self.assertNotIn(forbidden,text)
                        for kept in ('Panels 2 x 4','Matte finish','12 SF','Bench is not included','Additional fitting'):
                            self.assertIn(kept,text)
                        self.assertEqual(est,before)
                        # Enabling prices again restores output without losing other flags.
                        select_display_options(est,{'show_prices':True})
                        self.assertFalse(est.pdf_layout['presentation_options']['show_calculations'])
                        path=generate_pre_estimate(est,out) if mode=='pre' else generate_final_estimate(est,folder)
                        text=' '.join(p.extract_text() for p in PdfReader(path).pages[:-profile(brand).company_pages])
                        self.assertIn('$',text);self.assertIn('summary',text.lower())
                        select_display_options(est,{'show_prices':False})
