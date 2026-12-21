"""End-to-end synthetic imports in a rolled-back ASGI test database."""
import io
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw
from pypdf import PdfReader
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas
from test_corporate import ReleaseCase, corporate, drawing
from test_corporate_word import WRITER, document, line


def samples():
    for kind in ["Letter", "A4", "Legal", "Half", "Landscape", "Columns", "Pages", "Printed",
                 "Repeat", "Scan", "Scan two", "Form", "Check", "Choice", "Short", "Mixed"]:
        buf = io.BytesIO()
        size = {"Letter": (612, 792), "Legal": (612, 1008), "Half": (400, 500),
                "Landscape": (842, 595)}.get(kind, (595, 842))
        c = Canvas(buf, pagesize=size)
        c.drawString(35, 445, kind)
        if kind.startswith("Scan"):
            img = Image.new("RGB", (1190, 1684), "white")
            draw = ImageDraw.Draw(img)
            draw.line((200, 884, 460, 884), "black", width=2)
            if kind == "Scan two":
                draw.line((200, 984, 460, 984), "black", width=3)
            c.drawImage(ImageReader(img), 0, 0, 595, 842)
        elif kind in ("Form", "Check", "Choice", "Short", "Mixed"):
            c.acroForm.textfield(name="Employee name", x=100, y=400, width=24 if kind == "Short" else 130,
                                 height=16)
            if kind == "Check":
                c.acroForm.checkbox(name="Remote", x=270, y=400, size=12)
            if kind == "Choice":
                c.acroForm.choice(name="Office", x=300, y=400, width=95, height=16,
                                  value="North", options=["North", "South"])
            if kind == "Mixed":
                c.showPage()
                c.drawString(40, 350, "Signature:")
                c.line(100, 350, 230, 350)
        elif kind == "Printed":
            c.drawString(100, 400, "____________________")
        else:
            c.drawString(45, 400, "Name:")
            c.line(100, 400, 230, 400)
            if kind == "Columns":
                c.drawString(260, 400, "Office:")
                c.line(320, 400, 430, 400)
            if kind in ("Pages", "Repeat"):
                if kind == "Pages":
                    c.showPage()
                c.drawString(45, 320, "Name:")
                c.line(100, 320, 230, 320)
        c.showPage()
        c.save()
        count = 2 if kind in ("Pages", "Columns", "Repeat", "Scan two", "Check", "Mixed") else 1
        yield kind + ".pdf", buf.getvalue(), count

    yield "Address.docx", document(line("ПІБ: ______________") + line("Адреса: ______________")), 2
    yield "Table.docx", document("<w:tbl><w:tblGrid><w:gridCol w:w='3000'/></w:tblGrid><w:tr><w:tc>"
                                 + line("Department: __________") + "</w:tc></w:tr></w:tbl>"), 1
    yield "Agreement.docx", document(line("Employee: ____________")
        + '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' + line("Signature: _____________")), 2
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        (folder / "old.docx").write_bytes(document(line("Company: ______________")))
        subprocess.run([WRITER, "-env:UserInstallation=" + (folder / "profile").as_uri(),
                        "--headless", "--convert-to", "doc", "old.docx"],
                       cwd=folder, timeout=25, capture_output=True, check=True)
        yield "Legacy.doc", (folder / "old.doc").read_bytes(), 1


class ImportTests(ReleaseCase):
    async def doc(self, path, *args, **kw):
        return await self.call("corporate/" + path, *args, **kw)

    @unittest.skipUnless(WRITER, "Needs Writer for Word samples")
    async def test_twenty_documents(self):
        checked = 0
        for filename, raw, count in samples():
            with self.subTest(filename=filename):
                tpl = await self.doc("hr/upload", files={"document": (filename, raw)})
                path = "hr/item/" + tpl["id"]
                self.assertEqual(await self.doc(path + "/file/source"), raw)
                self.assertEqual(tpl["sourceExt"], filename.split(".")[-1])
                fields = tpl["fields"]
                self.assertEqual(len(fields), count, (filename, fields))
                self.assertEqual(len({f["key"] for f in fields}), count)
                if filename.endswith(".pdf"):
                    self.assertAlmostEqual(fields[0]["x"], 100, delta=2)
                    self.assertAlmostEqual(fields[0]["y"], 400, delta=4)
                if filename in ("Pages.pdf", "Agreement.docx", "Mixed.pdf"):
                    self.assertEqual(fields[-1]["page"], 2)
                if filename in ("Mixed.pdf", "Agreement.docx"):
                    self.assertEqual(fields[-1]["key"], "signature")
                if filename == "Check.pdf":
                    self.assertTrue(fields[1]["checkbox"])
                if filename == "Letter.pdf":
                    self.assertEqual(fields[0]["key"], "name")
                rev = await self.doc(path + "/revision", dict(title=tpl["title"], category="HR", fields=fields))
                values = {f["key"]: "X" if f.get("checkbox") else "Test" for f in fields}
                preview = await self.doc("hr/item/" + rev["id"] + "/preview/1", {"values": values})
                draft, = await self.doc("hr/prepare", dict(templates=[rev["id"]], purpose="read",
                      values=values, recipients=[str(self.other)]))
                await self.doc("hr/assign", {"ids": [draft["id"]]})
                copy = await self.doc("mine/item/" + draft["id"] + "/file/original", account=self.other)
                self.assertEqual(corporate.pdf.preview(copy, 1), preview)
                self.assertIn("Test", PdfReader(io.BytesIO(copy)).pages[0].extract_text())
                checked += 1
        self.assertEqual(checked, 20)

    async def test_empty_box_and_manual_fallback(self):
        for boxed in (True, False):
            out = io.BytesIO()
            c = Canvas(out)
            c.drawString(65, 410, "City")
            if boxed:
                c.rect(100, 400, 160, 20)
            c.showPage()
            c.save()
            template = await self.doc("hr/upload", files={"document": ("City.pdf", out.getvalue())})
            self.assertEqual(len(template["fields"]), int(boxed))
            if not boxed:
                payload = dict(title="City", category="HR", fields=[corporate.pdf.field("city", 1, 100, 400, 160)])
                revised = await self.doc("hr/item/" + template["id"] + "/revision", payload)
                self.assertEqual(revised["fields"][0]["key"], "city")

    async def test_tax_template_and_signing(self):
        form = await self.doc("hr/item/W-8BEN")
        self.assertEqual(len(form["fields"]), 22)
        rev = await self.doc("hr/item/W-8BEN/revision", {k: form[k] for k in ("title", "category", "fields")})
        values = {"name": "QA Name", "citizenship": "Example", "noFTIN": "X", "birthDate": "05-22-1989",
                  "treatyRate": "10", "signerName": "QA Name"}
        preview = await self.doc("hr/item/" + rev["id"] + "/preview/1", {"values": values})
        draft, = await self.doc("hr/prepare", dict(templates=[rev["id"]], recipients=[str(self.other)], values=values))
        await self.doc("hr/assign", {"ids": [draft["id"]]})
        path = "mine/item/" + draft["id"]
        self.assertEqual(preview, await self.doc(path + "/page/1", account=self.other))
        await self.doc(path+"/action", {"action": "view"}, account=self.other)
        sign = dict(action="sign", consent=True, sha=draft["sha"], png=drawing())
        await self.doc(path+"/action", sign, 422, account=self.other)
        await self.doc(path+"/action", sign | {"capacity": True}, account=self.other)
        raw = await self.doc("hr/item/" + draft["id"] + "/file/signed")
        pages = PdfReader(io.BytesIO(raw)).pages
        self.assertEqual(len(pages), 1)
        self.assertIn("QA Name", pages[0].extract_text())
        self.assertNotIn("/Annots", pages[0])
        self.assertTrue(pages[0].images)
