"""Isolated CV extraction, with resource limits on Linux."""
from pathlib import Path
import sys
from zipfile import ZipFile
from xml.etree import ElementTree

class TooLong(ValueError):
    pass


def extract(path, suffix):
    text = _read(path,suffix)
    if len(text)>60000:
        raise TooLong
    return text


def _read(path, suffix):
    if suffix == '.txt':
        with path.open('rb') as f:
            return f.read(240004).decode('utf-8-sig')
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
        if len(doc)>40:
            raise TooLong
        for i in range(len(doc)):
            page = doc[i]
            try:
                text = page.get_textpage()
                try:
                    if text.count_chars()+sum(map(len,pages))>60000:
                        raise TooLong
                    content = text.get_text_range() if text.count_chars() else ''
                    if not content.strip():
                        raise ValueError('Missing text layer')
                    pages.append(content)
                finally:
                    text.close()
            finally:
                page.close()
        return '\n'.join(pages)



if __name__ == '__main__':
    if sys.platform.startswith('linux'):
        import resource
        resource.setrlimit(resource.RLIMIT_CPU,(6,6))
        resource.setrlimit(resource.RLIMIT_AS,(512*1024**2,512*1024**2))
    try:
        print(extract(Path(sys.argv[1]),sys.argv[2]))
    except TooLong:
        sys.exit(3)
