"""Professional facts from the original application or CV. No inference from contacts."""
import re

from app.services.hr_scoring import normalized, MISSING

INDEX_VERSION = 2


def work_periods(text,limit=500,include_terms=False):
    from app.services.hr_match import DATES, duration
    # Work.ua employment dates often repeat under Education. Keep only the
    # employment section and do not add overlapping roles or assume today's date.
    section = re.split(r'(?i)\b(?:досвід роботи|опыт работы|work experience|employment history|professional experience|employment experience|професійний досвід|профессиональный опыт)\b', text, maxsplit=1)
    if len(section)!=2:
        return ''
    work = re.split(r'(?im)^\s*(?:освіта|образование|education|навички|навыки|skills)\b',section[1],maxsplit=1)[0]
    periods = []
    for m in DATES.finditer(work):
        prefix = re.sub(r'(?i)(?:^|\s)(?:з|с|from)$','',work[max(0,m.start()-100):m.start()].rstrip()).rstrip(' ·,:|–—-\t\n\r')
        role = prefix.splitlines()[-1].strip() if prefix else ''
        if not re.fullmatch(r"[\w'’ /–-]{2,84}",role) or re.search(r'\d|https?',role,re.I):
            role = ''
        value = (role+' · ' if role else '') + m[1] + '–' + m[2]
        if include_terms:
            stated = re.match(r'[ \t]*\(([^()\n]{1,45})\)',work[m.end():])
            if stated and duration(stated[1]):
                value += ' ('+stated[1]+')'
        if value not in periods and len('; '.join(periods+[value]))<=limit:
            periods.append(value)
    return '; '.join(periods)


def extract_fields(text):
    """Return only explicitly labelled values or literal fragments. Never use generated prose."""
    fields = {}
    positive = '\n'.join(statements(text))
    for key, label in [('Years of experience',r'years of experience|experience|опыт(?: работы)?|досвід(?: роботи)?'),
                       ('US market', r'us market|рынок сша|ринок сша'),
                       ('Technical drawings',r'technical drawings|чертежи|креслення'),
                       ('Skills',r'skills|инструменты|інструменти|навыки|навички')]:
        m = re.search(r'(?im)^[ \t]*(?:'+label+r')[ \t]*[:–—-][ \t]*([^\r\n;|]{1,300})',text)
        if m and '?' not in m[1] and not re.search(r'@|https?://|\+?\d[\d ()-]{8,}\d',m[1]):
            fields[key] = m[1].strip()
    level = re.search(r'(?i)\b(?:english|англ[а-яії.]*)(?:[ \t]+(?:level|язык|мова))?[ \t:–—(.-]*([abcавс][12]\+?|upper[ -]intermediate|intermediate|fluent|advanced|просунутий|продвинутый|вільно|свободно)(?!\w)',positive)
    if level:
        fields['English level'] = level[1]
    years = re.search(r'(?i)\b(?:\d{1,2}\+?\s*(?:years?|роки|років|рік|лет|года?)\s+(?:of experience|досвіду|опыта)|(?:досвід|опыт|experience)[^\d\n]{0,20}\d{1,2}\+?\s*(?:years?|роки|років|рік|лет|года?))\b', positive)
    if years:
        fields.setdefault('Years of experience', years[0])
    periods = work_periods(text)
    if periods:
        fields.setdefault('Years of experience',periods)
    tools = re.findall(r'(?i)\b(?:Revit|AutoCAD|ArchiCAD|SketchUp|Bluebeam|Navisworks?|Google Sheets|Salesforce|Excel|CRM|BIM|Figma|Photoshop|Blender|Python|JavaScript|TypeScript|React|SQL)\b', positive)
    if tools:
        explicit = fields.get('Skills','')
        if explicit and re.search(NEGATION,explicit,re.I):
            fields.pop('Skills',None)
        elif explicit:
            tools = re.split(r'[,;|] *', explicit) + tools
        if tools:
            fields['Skills'] = ', '.join(dict.fromkeys(tools))[:500]
    practice = drawing_evidence(text)
    if practice and normalized(fields.get('Technical drawings')) in MISSING | {'+'}:
        fields['Technical drawings'] = practice
    if normalized(fields.get('US market')) in MISSING:
        market = market_evidence(text)
        if market:
            fields['US market'] = market
    return fields


NEGATION = r"\b(?:не|ні|без|нет|немає|never|no|not|without|didn't|don't|cannot|can't|планую|хочу|willing|learning|вивчаю|requirements?|required|can you|do you|требования|вимоги|требуется|потрібно|потрібен|must|seeking)\b"
DRAWINGS = re.compile(
    r'\b(?:робот[аиу] з|працю(?:ю|вав|вала) (?:з|із)|работ[ауы] с|работа(?:ю|л|ла) с|'
    r'читання|чтение|читаю|читал[аи]?|чита[вл]а?|work(?:ed|ing)? with|read(?:ing)?|interpreted)\s+'
    r'(?:(?:технічн|техническ|архитектурн|архітектурн|робоч|рабоч)\w* |technical |architectural )?'
    r'(?:черт[её]ж\w*|креслен\w*|drawings?|blueprints?)\b',re.I)


def statements(text):
    for phrase in re.split(r'[;\n\u2028\u2029!]|(?<=[.?])\s+',text):
        if phrase and '?' not in phrase and not re.search(NEGATION,phrase,re.I):
            yield phrase


def drawing_evidence(text):
    for phrase in statements(text):
        match = DRAWINGS.search(phrase)
        if match:
            # Evidence of working with drawings is not a claim of advanced literacy.
            return match[0]
    return ''


def market_evidence(text):
    # A duration must be directly associated with the US market, not another job.
    term = r'\d{1,2}\+?\s*(?:years?|yrs?|роки|років|рік|лет|года?|months?|міс(?:яців)?|мес(?:яцев)?)\b'
    market = r'(?:американськ\w* ринк\w*|американск\w* рынк\w*|рин\w* сша|рын\w* сша|us[a]? market|us[a]? clients)'
    for phrase in statements(text):
        found = re.search(r'\b('+term+r')\s+(?:(?:of |досвіду |опыта |работы |роботи |working |with |the |на |з |с |in |for ){0,5})'+market+r'\b',phrase,re.I)
        if found:
            return found[1]
    return ''


def pasted_fields(answers):
    raw = str(answers.get('Исходная анкета') or '').strip()
    if not raw:
        return {}
    fields = extract_fields(raw)
    periods = work_periods(raw, limit=8000, include_terms=True)
    if periods:
        fields['Years of experience'] = periods
    return fields
