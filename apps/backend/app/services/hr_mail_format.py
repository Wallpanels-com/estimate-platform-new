"""Generate both MIME alternatives from validated text. Never accept HTML."""
from html import escape
from urllib.parse import unquote

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.employee_pilot import TextRun


class MailRun(TextRun):
    text: str = Field(min_length=1, max_length=15000, pattern=r'^[^\x00\r\n]+$')


class MailBody(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    body: str = Field(min_length=1, max_length=15000, pattern=r'^[^\x00]+$')
    formatting: list[list[MailRun]] | None = Field(default=None, max_length=1000)

    @model_validator(mode='after')
    def consistent(self):
        if self.formatting is None:
            return self
        lines = self.formatting
        if sum(map(len, lines)) > 1500 or sum(len(r.href or '') for line in lines for r in line) > 20000:
            raise ValueError('Слишком много фрагментов или ссылок.')
        plain = '\n'.join(''.join(r.text for r in line) for line in lines)
        if plain.strip() != self.body or len(plain) > 15000:
            raise ValueError('Текст и форматирование не совпадают.')
        for line in lines:
            for r in line:
                # Interview URLs must remain visible to the existing per-candidate token check.
                if r.href and any(path in unquote(r.href).lower() for path in ('/interview#', '/i#')) and r.href != r.text:
                    raise ValueError('Вставьте полную ссылку на интервью.')
        return self

    def stored_format(self):
        return self.model_dump(exclude_defaults=True).get('formatting')

    def attach_to(self, message):
        if not self.formatting:
            message.set_content(self.body)
            return
        html_lines, plain_lines = [], []
        for line in self.formatting:
            rich, plain = [], []
            for r in line:
                value = escape(r.text)
                if r.bold:
                    value = f'<strong>{value}</strong>'
                if r.italic:
                    value = f'<em>{value}</em>'
                if r.underline:
                    value = f'<u>{value}</u>'
                plain.append(r.text)
                if r.href:
                    value = f'<a href="{escape(r.href, quote=True)}">{value}</a>'
                    if r.href != r.text:
                        plain.append(f' ({r.href})')
                rich.append(value)
            html_lines.append(''.join(rich))
            plain_lines.append(''.join(plain))
        message.set_content('\n'.join(plain_lines))
        message.add_alternative('<div style="white-space:pre-wrap">' + '<br>'.join(html_lines) + '</div>', subtype='html')
