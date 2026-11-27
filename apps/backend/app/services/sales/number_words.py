"""Conservative English/Russian number evidence for free-form estimate notes.

This normalizes written numbers, not prices or units inferred from context. The
original note is always retained and AI numeric output must match this evidence.
"""
import re

VALUES = {}
for names, start in [
    ('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen', 0),
    ('ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать', 0),
]:
    VALUES.update({word: i + start for i, word in enumerate(names.split())})
VALUES.update(dict(zip('twenty thirty forty fifty sixty seventy eighty ninety'.split(), range(20, 100, 10))))
VALUES.update(dict(zip('двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто'.split(), range(20, 100, 10))))
VALUES.update(dict(zip('сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот'.split(), range(100, 1000, 100))))
VALUES.update({'одна': 1, 'одно': 1, 'одну': 1, 'две': 2, 'двух': 2, 'трех': 3, 'нуль': 0})
SCALES = {'hundred': 100, 'thousand': 1000, 'тысяча': 1000, 'тысячи': 1000,
          'тысяч': 1000, 'тысячу': 1000, 'million': 1_000_000, 'миллион': 1_000_000,
          'миллиона': 1_000_000, 'миллионов': 1_000_000}
POINTS = {'point', 'dot', 'точка', 'запятая', 'целых', 'целая', 'целое'}
DENOMINATORS = {'десятых': 1, 'десятая': 1, 'сотых': 2, 'сотая': 2}
JOINERS = {'and', 'и'}
TOKEN = re.compile(r'[A-Za-zА-Яа-яЁё]+|\d+(?:[.,]\d+)?')


def integer(words):
    total, group, last, scale_limit = 0, 0, None, 10**12
    for index, word in enumerate(words):
        if word in JOINERS:
            if last not in ('hundred', 'scale') or index == len(words) - 1:
                raise ValueError('Ambiguous number joiner')
            continue
        if word in SCALES:
            scale = SCALES[word]
            if scale == 100:
                if last is None and group == 0:
                    group = 1
                elif last not in ('unit', 'tens') or not 1 <= group <= 99:
                    raise ValueError('Invalid hundreds')
                group *= 100
                last = 'hundred'
            else:
                if scale >= scale_limit:
                    raise ValueError('Invalid scale order')
                total += (group or 1) * scale
                group, last, scale_limit = 0, 'scale', scale
            continue
        value = int(word) if word.isdigit() else VALUES[word]
        if value >= 100:
            if group:
                raise ValueError('Ambiguous large number')
            group, last = value, 'hundred' if value % 100 == 0 else 'unit'
        elif value >= 10:
            if last not in (None, 'hundred', 'scale'):
                raise ValueError('Ambiguous tens')
            group += value
            last = 'tens' if value >= 20 and value % 10 == 0 else 'unit'
        else:
            if last not in (None, 'hundred', 'scale', 'tens'):
                raise ValueError('Adjacent number words')
            group += value
            last = 'unit'
    return total + group


def number(words):
    separators = [i for i, w in enumerate(words) if w in POINTS]
    if not separators:
        return str(integer(words))
    if len(separators) != 1:
        raise ValueError('Multiple decimal separators')
    at = separators[0]
    if at == 0 or at == len(words) - 1:
        raise ValueError('Incomplete decimal')
    whole = integer(words[:at])
    fractional = words[at + 1:]
    places = DENOMINATORS.get(fractional[-1])
    if places:
        fractional = fractional[:-1]
    if not fractional:
        raise ValueError('Missing decimal digits')
    if all(w in VALUES and VALUES[w] < 10 or w.isdigit() and int(w) < 10 for w in fractional):
        digits = ''.join(str(VALUES[w] if w in VALUES else int(w)) for w in fractional)
    else:
        digits = str(integer(fractional))
    if places:
        if len(digits) > places:
            raise ValueError('Invalid decimal denominator')
        digits = digits.zfill(places)
    if len(digits) > 2:
        raise ValueError('Too many decimal places')
    return f'{whole}.{digits}'


def normalize_number_words(text):
    tokens = list(TOKEN.finditer(text))
    output, cursor, index = [], 0, 0
    vocabulary = set(VALUES) | set(SCALES) | POINTS | set(DENOMINATORS) | JOINERS
    while index < len(tokens):
        first = tokens[index]
        word = first.group().lower().replace('ё', 'е')
        if word not in VALUES and word not in SCALES and not word.isdigit():
            index += 1
            continue
        sequence, best = [], None
        for end in range(index, min(len(tokens), index + 18)):
            token = tokens[end]
            value = token.group().lower().replace('ё', 'е')
            gap = text[tokens[end - 1].end():token.start()] if end > index else ''
            if value not in vocabulary and not value.isdigit() or not re.fullmatch(r'[\s-]*', gap):
                break
            sequence.append(value)
            try:
                converted = number(sequence)
                if any(v in VALUES or v in SCALES for v in sequence):
                    best = end, converted
            except (ValueError, KeyError):
                continue
        if best:
            end, converted = best
            output.extend([text[cursor:first.start()], converted])
            cursor = tokens[end].end()
            index = end + 1
        else:
            index += 1
    output.append(text[cursor:])
    result = ''.join(output)
    result = re.sub(r'(?<![\d.,])(\d+)\s+(?:and\s+(?:a\s+)?half|с\s+половиной)\b',
                    lambda m: m[1] + '.5', result, flags=re.I)
    result = re.sub(r'\b(?:полтора|полторы)\b', '1.5', result, flags=re.I)
    result = re.sub(r'\bhalf\b', '0.5', result, flags=re.I)
    return re.sub(r'\b(?:minus|минус)\s+(?=\d)', '-', result, flags=re.I)
