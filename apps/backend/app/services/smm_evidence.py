"""Additional professional evidence for the SMM vacancy, without editing applications."""
import re
from app.services.hr_evidence import statements
from app.services.hr_scoring import normalized


def is_smm(name):
    return normalized(name) == "smm"


def english_level(answer):
    # Only whole level labels. Keep the actual wording in the answer.
    label = re.sub(r"^(?:рівень|уровень) | (?:рівень|уровень)$", "", normalized(answer))
    if label in ("вище середнього", "выше среднего", "upper intermediate", "upper-intermediate"):
        return "B2"
    if label in ("середній", "средний", "intermediate"):
        return "B1"
    if label in ("початковий", "начальный", "базовий", "базовый", "нижче середнього",
                 "ниже среднего", "pre-intermediate", "pre intermediate"):
        return "basic"
    return ""


_MONTHS = (
    "січень січня январь января", "лютий лютого февраль февраля", "березень березня март марта",
    "квітень квітня апрель апреля", "травень травня май мая", "червень червня июнь июня",
    "липень липня июль июля", "серпень серпня август августа", "вересень вересня сентябрь сентября",
    "жовтень жовтня октябрь октября", "листопад листопада ноябрь ноября", "грудень грудня декабрь декабря",
)
_NUM = {name: i for i, names in enumerate(_MONTHS, 1) for name in names.split()}
_NUM.update({word: i for i, word in enumerate(
    "січ лют бер квіт трав чер лип сер вер жов листоп груд".split(), 1)})
_LOCAL = re.compile(r"\b(" + "|".join(_NUM) + r")\.?[ \t]+((?:19|20)\d{2})\b", re.I)
_YEAR_RANGE = re.compile(
    r"(?<![\w./])((?:19|20)\d{2})[ \t]*(?:[-–—]|по|до|to)[ \t]*"
    r"((?:19|20)\d{2}|present|now|current|зараз|дотепер|нині|сейчас|теперішній час|сьогодні)"
    r"(?!\w|[./]\d)", re.I)
_EXCLUDE = re.compile(r"університет|университет|university|академія|коледж|освіта|"
                      r"образование|education|degree|бакалавр|магістр|студент|курси|courses?", re.I)


def work_history(text, when):
    """Normalize dates only in the work field, never across an entire PDF."""
    if normalized(text) in ("немає досвіду роботи", "без досвіду роботи", "нет опыта работы"):
        return "0", {}
    text = re.split(r"(?im)^\s*(?:освіта|образование|education|навички|skills)\s*:?\s*$", text)[0]
    text = _LOCAL.sub(lambda m: f"{_NUM[m[1].lower()]:02d}.{m[2]}", text)
    text = re.sub(r"(?i)\b(?:зараз|тепер)\b", "нині", text)
    text = re.sub(r"(?i)(\d{2}\.\d{4}),\s*(?:по\s+)?(?=\d{2}\.\d{4}|сьогодні|нині)", r"\1 – ", text)

    bounds = {}

    def bounded(m):
        # With years alone only the intervening calendar years are certain.
        lo = int(m[1]) + 1
        hi = int(m[2]) - 1 if m[2].isdigit() else when.year
        if lo > hi or lo > when.year or hi > when.year:
            return m[0]
        period = f"01.{lo}–12.{hi}"
        bounds[period] = m[0]
        return period

    work = "\n".join(_YEAR_RANGE.sub(bounded, line) for line in text.splitlines()
                     if not _EXCLUDE.search(line))
    return work, bounds


# A bare social handle or portfolio URL isn't proof of using a tool at work.
CONTEXT_TOOLS = {
    "instagram": r"insta ?gram|інстаграм(?:і|у|ом)?|инстаграм(?:е|а|ом)?",
    "tiktok": r"tik ?tok|тік ?ток(?:у|ом)?|тик ?ток(?:е|а|ом)?",
    "capcut": r"cap ?cut", "chatgpt": r"chat ?gpt", "canva": "canva",
    "adobe premiere pro": r"(?:adobe )?premiere pro",
    "meta business suite": "meta business suite",
    "social media analytics": "social media analytics|аналітика соцмереж|аналитика соцсетей",
    "ai content creation": "ai content creation", "ai video editing": "ai video editing",
}
_PATTERNS = {k: re.compile(r"(?<![\w@.])(?:" + p + r")(?!\w|\.\w)") for k,p in CONTEXT_TOOLS.items()}
_CONTEXT = re.compile(r"\b(?:[а-яіїє]*веден[а-яіїє]*|вів|вела|веду|розви\w*|просув\w*|продвиж\w*|"
                      r"створ\w*|ведени\w*|робот\w*|працю\w*|работ\w*|контент\w*|реклам\w*|"
                      r"аналіти\w*|інструмент\w*|використ\w*|монтаж\w*|запуск\w*|управл\w*|"
                      r"tools?|created?|managed?|led|grew|ran|built|content|campaigns?|ads|reels|"
                      r"analytics|stories|design|editor|platforms?|skills|video|editing|using)\b")


def professional_tools(text, wanted, *, skills=False):
    found = set()
    patterns = {key: _PATTERNS[key] for key in wanted if key in _PATTERNS}
    if "Сервіс пошуку роботи" in text[:120]:
        text = text.split("Резюме від", 1)[-1]
    for phrase in statements(text):
        phrase = normalized(re.sub(r"(?i)(?:https?://|www\.|@)\S+|\S+@\S+", "", phrase))
        if not phrase or re.search(r"\b(?:контакти|контакты|contacts?|навчаюся|изучаю|планирую|learn|want)\b",phrase):
            continue
        if not skills and not _CONTEXT.search(phrase):
            continue
        found.update(key for key, rx in patterns.items() if rx.search(phrase))
    return found


# Require actual work tied to the market. A country, headquarters or audience
# in a contact block, a client's name, and generic knowledge are not sufficient.
_MARKET = (r"(?:рин(?:ок|ку|ком) США|рын(?:ок|ке|ком) США|американськ\w* рин\w*|"
           r"американск\w* рын\w*|US(?:A)? market)")
_TERM = re.compile(
    r"(?<![\d.,])(?P<term>\d{1,2}(?:[.,]\d)?\+?\s*(?:years?|months?|роки|років|рік|лет|года?|місяц\w+|месяц\w+))"
    r"\s+(?:of )?(?:роботи|досвіду|работы|опыта|working|managing|experience|працюва\w+|работал\w*)"
    r"(?:[ \t]+[\w'-]+){0,9}[ \t]+" + _MARKET + r"\b", re.I)
_TARGET = re.compile(r"\b(?:smm|просуван\w*|продвижен\w*|контент\w*|стратег\w*|"
                     r"реклам\w*|кампані\w*|marketing|campaigns?|managed|content)\b"
                     r"[^.;!?\n]{0,68}\b" + _MARKET + r"\b", re.I)


def market_evidence(work, cover, about, when):
    from app.services.hr_match import DATES, ranges, duration
    for label, text in (("Опыт", work), ("Сопроводительный текст", cover), ("О себе", about)):
        for phrase in statements(text):
            match = _TERM.search(phrase)
            if not match or re.search(r"\b(?:до|менше|менее|близько|около|about|less than|under)\s*$",
                                      phrase[:match.start()], re.I):
                continue
            if re.search(r"\b(?:але|но|but|та|и|and|або|or|план\w*|хот\w*)\b", match[0], re.I):
                continue
            term = duration(match["term"])
            if term:
                return term[0], label, match[0]

    # Count each calendar month at most once in dated assignments.
    # Never sum a project with a narrative summary.
    history, bounds = work_history(work, when)
    periods = list(DATES.finditer(history))
    months, proof = set(), []
    for i, period in enumerate(periods):
        end = periods[i+1].start() if i+1 < len(periods) else len(history)
        # Restrict the evidence to the opening of the assignment, not a
        # later project or the job title belonging to the next period.
        body = history[period.end():end]
        if i + 1 < len(periods):
            body = re.sub(r'(?i)(?:^|\s)[зс]\s*$', '', body).strip()
            before, sep, last_line = body.rpartition('\n')
            if sep and re.match(r'(?i)^(?:smm|head|manager|marketing|editor|менеджер|керівник)\b', last_line):
                body = before
        fragment = body[:450]
        match = next((m for line in statements(fragment) if (m := _TARGET.search(line))), None)
        if not match or re.search(r"\b(?:лише|окремий|разовий|одноразовий|one-off|лишь|только|міжнародн\w*|"
                                  r"international|різних ринках|ринки|рынки|планую|хочу|хотел|want|plan)\b",
                                  fragment, re.I):
            continue
        for _, start, last, stamp in ranges(history[period.start():end], when):
            months.update(range(start, last+1))
            proof.append(bounds.get(stamp, stamp) + ' · ' + match[0])
    if months:
        return len(months), 'Опыт', '; '.join(proof)
