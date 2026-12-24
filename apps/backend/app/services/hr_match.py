"""Deterministic, job-specific match from professional fields only."""
import re
from datetime import date, datetime, timezone
from typing import Annotated, Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services import smm_evidence
from app.services.hr_scoring import details, normalized, points_for
from app.services.hr_evidence import pasted_fields, drawing_evidence

Weight = Annotated[int, Field(strict=True, ge=0, le=100)]
KEYS = ('experience', 'english', 'drawings', 'us_market', 'skills')


class Rubric(BaseModel):
    model_config = ConfigDict(extra='forbid')
    experience: Weight = 25
    english: Weight = 25
    drawings: Weight = 25
    us_market: Weight = 25
    skills: Weight = 0
    years: int = Field(5, strict=True, ge=1, le=40)
    level: Literal['B1', 'B2', 'C1'] = 'C1'
    roles: str = Field('', max_length=400)
    tools: str = Field('', max_length=300)

    @model_validator(mode='after')
    def check(self):
        if sum(getattr(self,k) for k in KEYS) != 100:
            raise ValueError('Сумма весов должна быть 100.')
        if self.skills and not terms(self.tools):
            raise ValueError('Укажите инструменты для оценки.')
        return self


def terms(value):
    return list(dict.fromkeys(normalized(x) for x in value.split(',') if x.strip()))


DEFAULT = Rubric().model_dump()
ORIGINAL_INTERIOR_ROLES = ('архитектор, архітектор, architect, interior design, дизайнер интерьера, '
                  'дизайнер інтер, project manager, проєктного менеджера, проектного менеджера, '
                  'менеджер проект, менеджер проєкт, управління проєкт, управление проект, '
                  'координатор проект, координатор проєкт, project coordinator')

INTERIOR_ROLES = (ORIGINAL_INTERIOR_ROLES + ', проєктний менеджер, проектный менеджер, '
                  'координатор бригад, crew coordinator')

MONTH_NAMES = ('jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec')
MONTH = r'(?:0?[1-9]|1[0-2])[./](?:19|20)\d{2}|(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])'
MONTH += r'|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?[ \t]+(?:19|20)\d{2}'
NOW = r'нині|теперішній час|дотепер|сейчас|настоящее время|н\. ?в\.?|по сей день|present|now|current|сьогодні|наш час'
DATES = re.compile(rf'(?<!\d)({MONTH})\s*(?:[-–—]|по|до|to|until)\s*({MONTH}|{NOW})(?!\w)', re.I)
YEAR = r'(?:years?|yrs?|роки|років|рік|лет|года?)'
MONTH_UNIT = r'(?:мес(?:яц(?:а|ев)?)?|міс(?:яц(?:ь|і|ів))?|months?)'


def month_index(value):
    if value[0].isalpha():
        return int(value[-4:])*12+MONTH_NAMES.index(value[:3].lower())
    a,b = map(int,re.split(r'[./-]',value))
    year, month = (a,b) if a>100 else (b,a)
    return year*12+month-1


def ranges(text, as_of):
    """Extract only bounded work intervals with their preceding job title."""
    stop = as_of.year*12+as_of.month-1
    previous = 0
    for match in DATES.finditer(text):
        prefix = text[previous:match.start()].strip(' \t\n·,:;|–—-')
        role = re.split(r'[\n;|]|(?<=\.)\s+',prefix)[-1].strip()
        previous = match.end()
        start = month_index(match[1])
        end = stop if not match[2][-1].isdigit() else min(stop,month_index(match[2]))
        # Work.ua sometimes names both boundary months but reports a shorter
        # duration. Respect the stated duration, never extend the date interval.
        stated = re.match(r'[ \t]*\(([^()\n]{1,45})\)',text[match.end():])
        term = duration(stated[1]) if stated else None
        if term and term[1]=='exact' and term[0] and match[2][-1].isdigit():
            end = min(end,start+term[0]-1)
        if start<=end and start>=stop-12*70:
            yield role, start, end, match[0]


def matched_role(role, labels):
    if not labels:
        return True
    value = normalized(role)
    return any(re.search(r'(?<!\w)'+re.escape(label),value) for label in labels)


def duration(value):
    """Explicit duration; use the lower bound for ranges, never an upper bound."""
    a = normalized(value)
    if a in ('нет','ні','no','0','без опыта','немає','нет опыта','досвіду немає','no experience'):
        return 0,'exact'
    if re.search(r'\b(?:менее|менше|до|less than|under)\s*1\s*'+YEAR,a):
        return 0,'under'
    bare = re.fullmatch(r'(\d{1,2})(?:\s*-\s*(\d{1,2})|\+)',a)
    if bare and int(bare[1])<=70 and (not bare[2] or int(bare[1])<=int(bare[2])):
        return int(bare[1])*12,'range' if bare[2] else 'minimum'
    span = re.search(rf'\b(\d{{1,2}})\s*(?:{YEAR}\s*)?(?:-|до|to)\s*(\d{{1,2}})\s*{YEAR}\b',a)
    if span and int(span[1])<=int(span[2])<=70:
        return int(span[1])*12,'range'
    if re.search(r'\b(?:до|менее|менше|under|less than)\s*\d',a):
        return None
    years = re.search(rf'(?<![\d.,])(\d{{1,2}})([.,]\d)?\+?\s*{YEAR}\b',a)
    months = re.search(rf'(?<![\d.])(\d{{1,3}})\s*{MONTH_UNIT}\b',a)
    if not years and not months:
        return None
    total = round(float((years[1]+(years[2] or '')).replace(',','.'))*12) if years else 0
    total += int(months[1]) if months else 0
    if total > 840:
        return None
    return total, 'minimum' if re.search(r'\+|более|понад|more than|від |от ',a) else 'exact'


def experience(value, labels, as_of, *, questionnaire=False):
    value = str(value)
    spans = list(ranges(value,as_of))
    relevant = [s for s in spans if matched_role(s[0],labels)]
    if relevant:
        months = set()
        for _,start,end,_ in relevant:
            months.update(range(start,end+1))
        return len(months),'dates','; '.join(f'{role} {period}'.strip() for role,_,_,period in relevant)
    # A separate declared term, e.g. "Assistant PM · 1 year 8 months", may
    # coexist with dated employment in a different occupation. Never sum them.
    for part in re.split(r'[;\n]|(?<=\.)\s+',value):
        if DATES.search(part):
            continue
        amount = duration(part)
        if amount is None:
            continue
        if labels and not questionnaire and not matched_role(part,labels) and not re.match(
            rf'(?i)^(?:от |від |менее |до |более |понад |more than )?\d|^(?:нет|без опыта|ні|no)\b',part.strip()):
            continue
        return *amount, part.strip()
    return None


def proficiency(key,a):
    if key == "us_market":
        if "другие страны" in a or "інші країни" in a:
            return 0
        term = duration(a)
        if term:
            m, kind = term
            return 25 if m >= 36 else 20 if m >= 12 else 10 if m or kind=="under" else 0
    if key == "drawings" and a.startswith(("не читаю","не умею","не работал","не вмію","не працював")):
        return 0
    return points_for(key,a)


def employment(sources,labels):
    # Use dates from every source. Deduplicate a repeated period before merging
    # overlaps. A summary duration is a fallback, never an additional role.
    months, origins, seen, evidence = set(), [], set(), []
    for origin,q,a,when in sources:
        for role,start,end,period in ranges(a,when):
            if not matched_role(role,labels):
                continue
            identity = (start,normalized(period))
            if identity in seen:
                continue
            seen.add(identity)
            new = set(range(start,end+1))-months
            if new:
                months.update(new)
                origins.append(origin)
                evidence.append(f'{role} {period}'.strip())
    if months:
        origin = 'both' if 'cv' in origins and len(set(origins))>1 else origins[0]
        return origin, 'Years of experience', (len(months),'dates','; '.join(evidence))
    for origin,q,a,when in sources:
        if a:
            result = experience(a,labels,when,questionnaire='?' in q)
            if result:
                return origin,q,result
    return 'form','experience',None


class ScoreChanges(BaseModel):
    """Sparse patch. Missing keys are preserved, null restores the current source."""
    model_config = ConfigDict(extra='forbid')
    experience: int | None = Field(None, strict=True, ge=0, le=840)  # total months
    english: Literal['none', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'] | None = None
    drawings: Literal['none', 'basic', 'advanced'] | None = None
    us_market: Literal['none', 'under_year', 'one_to_three', 'three_plus'] | None = None
    skills: list[Annotated[str, Field(min_length=1, max_length=300)]] | None = Field(None, max_length=150)

    def merge(self, previous, rules):
        result = dict(previous or {})
        for key, val in self.model_dump(exclude_unset=True).items():
            if val is None:
                result.pop(key, None)
                continue
            if not rules[key]:
                raise ValueError('Критерии вакансии изменились. Обновите карточку.')
            if key == 'skills':
                wanted = terms(rules['tools'])
                chosen = {normalized(t) for t in val}
                if not chosen.issubset(wanted):
                    raise ValueError('Список инструментов изменился. Обновите карточку.')
                val = [t for t in wanted if t in chosen]
            result[key] = val
        return result


def confirmed_fact(key, val, rules):
    """Return the same normalized facts used by the profile, list and workbook."""
    if key == 'experience':
        years, months = divmod(val, 12)
        label = ' '.join(filter(None, [f'{years} г.' if years else '', f'{months} мес.' if months else '']))
        return min(val / (12 * rules['years']), 1), 'exact', label or 'Без стажа', val
    if key == 'skills':
        wanted = terms(rules['tools'])
        found = [t for t in wanted if t in val]
        labels = {normalized(t): t.strip() for t in rules['tools'].split(',')}
        return (len(found) / len(wanted), f'{len(found)}/{len(wanted)}',
                ', '.join(labels[t] for t in found) or 'Нет из списка', None)
    if key == 'english':
        points = proficiency(key, normalized(val if val != 'none' else 'no'))
        maximum = proficiency(key, normalized(rules['level']))
        label = val if val != 'none' else 'Не владеет'
        return min(points / maximum, 1), label, label, None
    if key == 'drawings':
        label = {'none':'Не читает', 'basic':'Базовый уровень', 'advanced':'Уверенно читает'}[val]
        points = proficiency(key, val if val != 'none' else 'no')
    else:
        label, term = {'none':('Нет опыта', 0), 'under_year':('Меньше года', 1),
                       'one_to_three':('От 1 до 3 лет', 12), 'three_plus':('3 года и больше', 36)}[val]
        points = proficiency(key, f'{term} months')
    return points / 25, str(points), label, None


def match_profile(answers, rubric=None, cv=None, as_of=None, *, include_columns=False, vacancy_name="", overrides=None):
    smm = smm_evidence.is_smm(vacancy_name)
    rules = rubric or DEFAULT
    cv = cv or {}
    when = as_of or datetime.now(timezone.utc)
    cv_date = date.fromisoformat(cv['date']) if cv.get('date') else when
    form = details(answers or {})
    pasted = details(pasted_fields(answers or {}))
    resume = details(cv.get('fields',{}))
    evidence = []
    unscored = []
    total = known = 0
    for key in KEYS:
        weight = rules[key]
        if not weight and not (include_columns and key in ('english','experience')):
            continue
        sources = []
        for label,fields,stamp in [('form',form,when),('text',pasted,when),('cv',resume,cv_date)]:
            q,a = fields.get(key,('',''))
            sources.append((label,q,str(a),stamp))
        origin, question, value, _ = sources[0]
        ratio, short, months = None, '', None
        if key=='experience':
            bounds = {}
            if smm:
                label, q, a, stamp = sources[0]
                work, bounds = smm_evidence.work_history(a, stamp)
                sources[0] = (label, q, work, stamp)
            origin,question,found = employment([sources[2],sources[1],sources[0]],terms(rules['roles']))
            if found:
                months, short, value = found
                for period, original in bounds.items():
                    if period in value:
                        value = value.replace(period, original + ' (только полные годы между датами)')
                        short = 'minimum'
                if smm and origin == 'form' and value == '0':
                    value = str(form['experience'][1])
                ratio = min(months/(12*rules['years']),1)
        elif key=='skills':
            wanted = terms(rules['tools'])
            actual = {}
            for label,q,a,_ in sources:
                for token in re.split(r'[,;|\n]+',a):
                    if smm and normalized(token) in smm_evidence.CONTEXT_TOOLS:
                        continue  # Check the whole statement for negation first.
                    if normalized(token):
                        actual.setdefault(normalized(token),label)
                if smm:
                    for tool in smm_evidence.professional_tools(a, wanted, skills=True):
                        actual.setdefault(tool, label)
            if smm:
                for label, content in [('form', form.get('experience', ('', ''))[1]),
                                       ('text', (answers or {}).get('Исходная анкета'))]:
                    for tool in smm_evidence.professional_tools(str(content or ''), wanted):
                        actual.setdefault(tool, label)
            if actual:
                found = [t for t in wanted if t in actual]
                ratio = len(found)/len(wanted)
                short = f'{len(found)}/{len(wanted)}'
                value = ', '.join(found)
                labels = set(actual[t] for t in found or actual)
                origin = 'both' if 'cv' in labels and len(labels)>1 else sorted(labels)[0]
        else:
            practice = None
            for source, q, a, _ in sources:
                if not a:
                    continue
                level_label = smm_evidence.english_level(a) if smm and key == 'english' else ''
                points = (proficiency(key, normalized(level_label)) if level_label in ('B1', 'B2')
                          else 0 if level_label == 'basic' else proficiency(key, normalized(a)))
                if points is None:
                    if key=='drawings' and drawing_evidence(a):
                        practice = (source,q,a)
                    continue
                origin,question,value = source,q,a
                if source=='form' and normalized(sources[2][2])==normalized(value):
                    origin = 'both'
                maximum = {'C1':25,'B2':20,'B1':12}[rules['level']] if key=='english' else 25
                ratio = min(points/maximum,1)
                if key=='english':
                    level = re.search(r'\b([abcавс][12]\+?)',normalized(a))
                    short = (level[1].translate(str.maketrans('авс','abc')).upper() if level else
                             {25:'Advanced',20:'Upper-Intermediate',12:'Intermediate',0:'—'}[points])
                    if level_label:
                        short = a
                else:
                    short = str(points)
                break
            if smm and key == 'us_market' and ratio is None and not form.get('us_market'):
                explicit = smm_evidence.market_evidence(
                    str(form.get('experience', ('', ''))[1]),
                    str((answers or {}).get('Сопроводительный текст') or ''),
                    str((answers or {}).get('О себе') or ''), when)
                if explicit:
                    length, question, value = explicit
                    points = proficiency('us_market', f'{length} months')
                    short, ratio, origin = str(points), points/25, 'text'
            if ratio is None and practice:
                origin,question,value = practice
                short,ratio = 'practice',12/25
        # A free-form English answer can be displayed even without a scored level.
        if include_columns and key=='english' and not value:
            for label,q,a,_ in sources:
                if a:
                    origin,question,value = label,q,a
                    break
        automatic = None
        if overrides and key in overrides:
            if include_columns and weight:
                automatic = dict(origin=origin, short=short, months=months, answer=value or '',
                                 points=None if ratio is None else int(weight*ratio+0.5))
            ratio, short, value, months = confirmed_fact(key, overrides[key], rules)
            origin, question = 'hr', key
        # Keep display-only facts out of the score, evidence and coverage.
        if not weight:
            if short or (key=='english' and value):
                unscored.append(dict(criterion=key, short=short, months=months,
                                     answer=value if key=='english' or short=='range' else ''))
            continue
        points = None if ratio is None else int(weight*ratio+0.5)
        if points is not None:
            known += 1
            total += points
        evidence.append(dict(criterion=key, question=question or key, answer=value or '',
                             points=points,maximum=weight,origin=origin,short=short,months=months))
        if automatic is not None:
            evidence[-1]['automatic'] = automatic
    result = {'score':total if known else None,'evidence':evidence,'coverage':known}
    if unscored:
        result['unscored'] = unscored
    return result


def match_candidate(candidate,job, *, include_columns=False):
    return match_profile(candidate.answers,job.rubric,candidate.cv_facts,candidate.created_at,
                         include_columns=include_columns, vacancy_name=getattr(job, "name", ""),
                         overrides=getattr(candidate, 'score_overrides', None))
