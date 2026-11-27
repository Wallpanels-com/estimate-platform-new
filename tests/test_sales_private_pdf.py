"""Only private AI proposal overviews gain the CRM-author label."""
import sys
from io import BytesIO
from pathlib import Path
from unittest import TestCase
from pypdf import PdfReader
sys.path[:0]=[str(Path(__file__).resolve().parents[1]/'apps/backend'),str(Path(__file__).parent)]
from test_export_layouts import example
from app.services import pre_estimate_v2 as pdf

class PrivateAuthorPDF(TestCase):
    def test_author_label_is_scoped_to_private_ai_proposals(self):
        for layout,expected in [({},False),({'private_preview_owner':'owner'},False),
                                ({'private_preview_owner':'owner','sales_note_import':{'author_source':'crm'}},True)]:
            estimate=example();estimate.prepared_by='Jenny Cartner';estimate.pdf_layout=layout
            output=BytesIO();pdf.generate_pre_estimate(estimate,output)
            text='\n'.join(page.extract_text() or '' for page in PdfReader(output).pages)
            self.assertEqual('Prepared by Jenny Cartner' in text,expected)
