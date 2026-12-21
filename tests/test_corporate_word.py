"""Real Writer conversions of synthetic documents, with no employee data."""
import io
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from fastapi import HTTPException
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.services.corporate_word import LIMIT, convert

WRITER = shutil.which("soffice") or shutil.which("libreoffice")


def document(body, extras=None):
    data = io.BytesIO()
    with ZipFile(data, "w") as z:
        z.writestr("[Content_Types].xml", """
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Override PartName="/word/document.xml"
             ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
        </Types>""")
        z.writestr("_rels/.rels", """
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
          <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"
                        Target="word/document.xml"/>
        </Relationships>""")
        z.writestr("word/document.xml", f"""
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>{body}</w:body>
        </w:document>""")
        for name, contents in (extras or {}).items():
            z.writestr(name, contents)
    return data.getvalue()


def line(text):
    return f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"


@unittest.skipUnless(WRITER, "Requires LibreOffice Writer")
class CorporateWord(unittest.TestCase):
    def test_layouts(self):
        forms = (
            (line("ПІБ: ______________") + line("Адреса: ______________"), ["ПІБ", "Адреса"]),
            (line("Employee: ____________") + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
             + line("Signature: _____________"), ["Employee", "Signature"]),
            ("<w:tbl><w:tblGrid><w:gridCol w:w='3000'/></w:tblGrid><w:tr><w:tc>"
             + line("Department: __________") + "</w:tc></w:tr></w:tbl>", ["Department"]),
        )
        for i, (body, expected) in enumerate(forms):
            with self.subTest(index=i):
                pdf = convert(document(body), "../Тест.DOCX")
                pages = PdfReader(io.BytesIO(pdf)).pages
                self.assertEqual(len(pages), 2 if i == 1 else 1)
                texts = [page.extract_text() for page in pages]
                for label in expected:
                    self.assertIn(label, " ".join(texts))
                for text in texts:
                    self.assertIn("_____", text)

    def test_legacy_doc(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            (folder / "file.docx").write_bytes(document(line("Company: ______________")))
            subprocess.run(
                [WRITER, "-env:UserInstallation=" + (folder / "profile").as_uri(),
                 "--headless", "--convert-to", "doc", "file.docx"],
                cwd=folder, timeout=25, capture_output=True, check=True,
            )
            pdf = convert((folder / "file.doc").read_bytes(), "Sample.doc")
            self.assertIn("Company", PdfReader(io.BytesIO(pdf)).pages[0].extract_text())

    def test_rejected(self):
        for filename, raw in (
            ("file.doc", b"%PDF-1.4"),
            ("file.docx", b"spoof"),
            ("file.docx", b"*" * (LIMIT + 1)),
            ("file.docm", document(line("Name"))),
            ("file.docx", document(line("Name"), {"word/vbaProject.bin": b"test"})),
            ("file.docx", document(line("Name"), {"word/embeddings/data.bin": b"test"})),
            ("file.docx", document(line("Name"), {
                "word/_rels/document.xml.rels": (
                    '<Relationships><Relationship Type="image" TargetMode="External" '
                    'Target="https://example.invalid/"/></Relationships>'
                ),
            })),
        ):
            with self.subTest(name=filename, size=len(raw)):
                with self.assertRaises(HTTPException) as err:
                    convert(raw, filename)
                self.assertEqual(err.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
