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
_LOCAL = re.compile(r"\b(" + "|".join(_NUM) + r")[ \t]+((?:19|20)\d{2})\b", re.I)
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
    text = re.sub(r"(?i)\bзараз\b", "нині", text)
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
