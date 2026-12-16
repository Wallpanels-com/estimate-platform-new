"""Isolated CV extraction, with resource limits on Linux."""
from pathlib import Path
import sys
from zipfile import ZipFile
from xml.etree import ElementTree

def extract(path, suffix):
    if suffix == '.txt':
        with path.open('rb') as f:
            return f.read(60000).decode('utf-8-sig', errors='replace')
    if suffix == '.docx':
        with ZipFile(path) as doc:
            with doc.open('word/document.xml') as stream:
                xml = stream.read(2_000_001)
            if len(xml)>2_000_000 or b'<!' in xml or b'\x00' in xml:
                raise ValueError('Invalid DOCX')
            root = ElementTree.fromstring(xml)
            return '\n'.join(
                ''.join(t.text or '' for t in p.findall('.//{*}t')) for p in root.findall('.//{*}p'))
    if suffix != '.pdf':
        raise ValueError('Unsupported extension')
    import pypdfium2 as pdf
    with pdf.PdfDocument(str(path)) as doc:
        pages = []
        for i in range(min(len(doc),10)):
            page = doc[i]
            try:
                text = page.get_textpage()
                try:
                    pages.append(text.get_text_range(0,min(8000,text.count_chars())) if text.count_chars() else '')
                finally:
                    text.close()
            finally:
                page.close()
            if sum(map(len,pages)) > 20000:
                break
        return '\n'.join(pages)



if __name__ == '__main__':
    if sys.platform.startswith('linux'):
        import resource
        resource.setrlimit(resource.RLIMIT_CPU,(6,6))
        resource.setrlimit(resource.RLIMIT_AS,(512*1024**2,512*1024**2))
    print(extract(Path(sys.argv[1]),sys.argv[2])[:60000])
