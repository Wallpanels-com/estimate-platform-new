"""Same evidence and rubric for imported answers and manual profiles."""
import re

FIELDS = {'experience':'Опыт', 'english':'Английский', 'us_market':'Рынок США',
          'drawings':'Чертежи', 'skills':'Навыки и инструменты'}
MISSING = {'', '-', 'нет данных', 'не указано', 'не вказано', 'n/a', 'unknown', 'неизвестно', '?'}


def normalized(s):
    return re.sub(r'\s+', ' ', str(s or '').lower().replace('_',' ').replace('–','-').replace('—','-')).strip()


def criterion(question):
    q = normalized(question)
    if q in ('english','english language') or re.search(r'английск|англійськ|english level|english proficiency',q):
        return 'english'
    if re.search(r'американским рынком|американським ринком|us market|рынок сша|ринок сша',q):
        return 'us_market'
    if re.search(r'черт[её]ж|креслен|technical drawing',q):
        return 'drawings'
    if q in ('experience','work experience','стаж') or re.search(r'сколько лет.*(?:опыта|маркетинг|работаете)|скільки років.*досвід|years of experience|^(?:досвід|опыт)(?: работы| роботи)?$',q):
        return 'experience'
    if q in ('skills','навыки','навички','навыки и инструменты'):
        return 'skills'


def details(answers):
    result = {}
    for question, value in answers.items():
        key = criterion(question)
        if key and normalized(value) not in MISSING:
            result.setdefault(key, (question, value))
    return result


def points_for(key, a):
    a = re.sub(r'от (\d+) (?:года?|лет) до (\d+)', r'\1-\2', a)
    if key == 'experience':
        if re.search(r'\b(?:более|понад|more than) (?:5|8)\b|\b(?:5-8|8\+|5\+)', a):
            return 25
        if re.search(r'\b3-5\b',a):
            return 20
        if re.search(r'\b1-[23]\b',a):
            return 12
        duration = re.search(r'(?<![\d.])(\d{1,2})\+?\s*(?:years?|yrs?|роки|років|рік|лет|года?)\b', a)
        if duration and not re.search(r'\b(?:менее|менше|до|less than)\s*'+duration[1]+r'\b',a):
            years = int(duration[1])
            return 25 if years >= 5 else 20 if years >= 3 else 12 if years else 0
        if re.search(r'\b(?:менее|менше|до|less than) 1\b|^\d{1,2} (?:мес|міс|months)',a):
            return 0
    elif key == 'english':
        if re.search(r'\b[cс][12]\b|свободное владение|^fluent$|^advanced$|^просунутий$|^продвинутый$|^вільно$|^свободно$',a):
            return 25
        if re.search(r'\b[bв]1\b',a):
            return 12
        if re.search(r'\b[bв]2\b|upper[ -]intermediate',a):
            return 20
        if a == 'intermediate':
            return 12
        if re.search(r'\b[aа][12]\b|понимаю английский|не использую|beginner|elementary',a):
            return 0
    elif key == 'us_market':
        if re.search(r'более 3|3\+|^[3-9] (?:год|рок|year|лет)',a):
            return 25
        if re.search(r'1-3|^[12] (?:год|рок|рік|year)',a):
            return 20
        if 'менее 1' in a or 'less than 1' in a:
            return 10
        if 'другие страны' in a or 'без опыта' in a:
            return 0
    elif key == 'drawings':
        if a.startswith(('хорошо читаю','добре читаю')) or a in ('advanced','proficient'):
            return 25
        if 'базов' in a or a=='basic':
            return 12
        if a.startswith(('не читаю','не умею','не работал')):
            return 0
    if a in ('нет','ні','no','немає','без опыта','0','нет опыта','досвіду немає'):
        return 0
    # A description without a stated level is not evidence of a zero.
    return None


def qualification_score(answers):
    evidence = []
    fields = details(answers)
    for key in ('english','experience','us_market','drawings'):
        if key not in fields:
            continue
        question, value = fields[key]
        points = points_for(key,normalized(value))
        if points is not None:
            evidence.append(dict(criterion=key, question=question, answer=value, points=points, maximum=25))
    score = round(sum(e['points'] for e in evidence)*100/(25*len(evidence))) if evidence else None
    return {'score':score, 'evidence':evidence}
