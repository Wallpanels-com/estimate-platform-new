"""Measured group headings with their items; opt-in Final presentation layout."""
from collections import deque
from dataclasses import replace
from .presentation_groups import grouped_items, heading
from .pre_estimate_v1 import _wrap


def paginate(zone, number, quote, assets, introductions, show_calculations, show_descriptions):
    from .final_zone_layout import geometry, row_data, Row, W, X

    pages = list(introductions)
    page, _ = geometry(zone, number, assets)
    width = page.text_width if page.side else (W - 2 * X - 66) / 2
    capacity = page.body_top - page.body_bottom
    column, used = 0, 0
    pages.append(page)

    def advance():
        nonlocal page, column, used
        if column + 1 < page.columns:
            column += 1
        else:
            page, _ = geometry(zone, number, assets)
            pages.append(page)
            column = 0
        used = 0

    def put(row):
        nonlocal used
        row.column = column
        page.rows.append(row)
        used += row.height

    for label, items in grouped_items(zone.line_items):
        names = _wrap(heading(label), width, 22, 'WP-Bold')
        # Preserve even pathological imported group names, without clipping.
        # Normal headings always stay with at least one item fragment.
        limit = max(1, int((capacity - 85) // 28))
        while len(names) > limit:
            part, names = names[:limit], names[limit:]
            header = Row(None, part, '', len(part) * 28 + 20,
                         size=22, lead=28, group_heading=True)
            if used:
                advance()
            put(header)
            advance()
        header = Row(None, names, '', len(names) * 28 + 20,
                     size=22, lead=28, group_heading=True)
        rows = deque(row_data(items, width, capacity - header.height, quote,
                              size=20 if page.portrait else 18, padding=14,
                              show_calculations=show_calculations,
                              show_descriptions=show_descriptions))
        while rows:
            gap = 18 if used else 0
            if used + gap + header.height + rows[0].height > capacity:
                advance()
                gap = 0
            put(replace(header, height=header.height + gap, top_gap=gap))
            while rows and used + rows[0].height <= capacity:
                put(rows.popleft())
            if rows:
                advance()

    # Presentation notes remain separate from the priced groups.
    for note in getattr(zone, '_presentation_notes', []):
        names = [line for paragraph in note.splitlines()
                 for line in _wrap(paragraph, width, 20, 'WP-Medium')]
        while names:
            limit = int((capacity - used - 20) // 28)
            if limit < 1:
                advance()
                continue
            part, names = names[:limit], names[limit:]
            put(Row(None, part, '', len(part) * 28 + 20, size=20, lead=28, note=True))

    for index, page in enumerate(pages, 1):
        page.part, page.parts, page.final = index, len(pages), index == len(pages)
    return pages
