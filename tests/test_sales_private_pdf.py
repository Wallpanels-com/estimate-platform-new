"""CRM authorship belongs in the register, never on the proposal presentation."""
import sys
from io import BytesIO
from pathlib import Path
from unittest import TestCase
from pypdf import PdfReader
sys.path[:0]=[str(Path(__file__).resolve().parents[1]/'apps/backend'),str(Path(__file__).parent)]
from test_export_layouts import example
from app.services import pre_estimate_v2 as pdf

class PrivateAuthorPDF(TestCase):
    def test_author_label_is_absent_from_regular_and_private_ai_presentations(self):
        for layout in [{},{'private_preview_owner':'owner'},
                       {'private_preview_owner':'owner','sales_note_import':{'author_source':'crm'}}]:
            estimate=example();estimate.prepared_by='Jenny Cartner';estimate.pdf_layout=layout
            output=BytesIO();pdf.generate_pre_estimate(estimate,output)
            text='\n'.join(page.extract_text() or '' for page in PdfReader(output).pages)
            self.assertNotIn('Prepared by',text)
            self.assertNotIn('Jenny Cartner',text)
            self.assertEqual(estimate.prepared_by,'Jenny Cartner')
