"""Observed WallPanels workflows. Flags are prompts for review, never automatic edits."""

import re
from html import unescape

STANDARD_PIPELINES = {"PIPELINE", "Cheap Leads PIPELINE"}
NOTES = {"INTERNAL_COMMENT", "INTERNAL_NOTE", "NOTE"}
EARLY = {
    "NEW LEAD",
    "NEW LEAD (CHEAP LEAD)",
    "NEW LEAD — VERIFIED",
    "FOLLOW UP CALL",
    "UNREACHED",
}
QUALIFIED = "QUALIFIED LEAD"
PRESENTATION = "DESIGN SELLING APPT"
ADVANCED = {
    PRESENTATION,
    "NEGOTIATIONS AFTER 1ST MEET",
    "DESIGN SOLD",
    "PROJECT SELLING APPT",
    "DESIGN NEGOTIATIONS",
    "PROJECT SOLD",
    "DEPOSIT RECEIVED",
}
STEPS = {
    QUALIFIED: "qualified",
    PRESENTATION: "design_appt",
    "DESIGN SOLD": "design",
    "PROJECT SELLING APPT": "project_appt",
    "PROJECT SOLD": "project",
    "DEPOSIT RECEIVED": "deposit",
    "CALENDAR CALL": "scheduled_call",
}
CHANNELS = {
    "SMS",
    "EMAIL",
    "INSTAGRAM",
    "FACEBOOK",
    "WHATSAPP",
    "LIVE_CHAT",
    "GMB",
    "WEBCHAT",
    "CUSTOM_SMS",
    "CUSTOM_EMAIL",
    "FB",
    "IG",
}
AUTOMATION = {
    "workflow", "campaign", "bulk", "bulk_actions", "automation", "api",
    "bot", "conversation_ai", "voice_ai",
}
MANUAL = {"app", "mobile", "mobile_app", "web"}
BAD = {
    "failed",
    "undelivered",
    "canceled",
    "cancelled",
    "draft",
    "scheduled",
    "queued",
    "pending",
    "sending",
    "bounced",
}
FORMS = [
    [
        "the_project_is_at_",
        "budget_range",
        "you_are_looking_at",
        "project_type",
        "client_want_it__required",
        "you_want_it_fully_finished_by",
        "and_you_are_making_the_decision",
    ],
    [
        "decision_maker",
        "number_of_zones",
        "scope__what_is_included_in_the_zones",
        "timeframe",
        "budget",
        "location_area",
        "full",
    ],
]


def card_items(raw):
    """Keep IDs until the current field catalogue is applied to a report."""
    for f in raw if isinstance(raw, list) else ():
        if not isinstance(f, dict) or not isinstance(f.get("id"), str):
            continue
        for k, v in f.items():
            if not k.startswith("fieldValue") or v is None or v == [] or v == {}:
                continue
            value = str(v).strip()
            if value.lower() not in ("", "-", "—", "n/a", "tbd", "unknown", "null"):
                yield f["id"], value


def card_values(raw, fields):
    items = raw if isinstance(raw, tuple) else card_items(raw)
    return {fields[k]: value for k, value in items if fields.get(k)}


def missing(values):
    # Do not silently combine a partially filled old and new form.
    form = max(FORMS, key=lambda group: sum(k in values for k in group))
    return [k for k in form if k not in values]


def plain(s):
    return " ".join(unescape(re.sub("<[^>]*>", " ", str(s or ""))).split())[:220]


def booking_status(item):
    if item.get("deleted"):
        return "deleted"
    value = str(item.get("appointmentStatus") or "unknown")
    return re.sub(r"[\s_-]", "", value.casefold())


def booking_type(title, calendar):
    value = f"{title or ''} {calendar or ''}".lower()
    if re.search(
        r"\b(phone|calls?|callback|call back|звонок)\b", value
    ) and not re.search("zoom|presentation|on.site", value):
        return "phone_booking"
    if re.search(
        r"zoom|on.site|visit|measure|presentation|consultation|design|meeting|showroom|estimate|appointment|встреч",
        value,
    ):
        return "meeting"
    return "other_booking"


# A hint is only attached to the actual matching message. Never promote a
# request, stage, note, invoice or payment phrase to a completed transaction.
def signal(body, inbound, stage):
    text = body.lower()
    if inbound and re.search(
        r"\b(stop|unsubscribe|remove me|do not (?:contact|call|text)|don.t (?:contact|call|text) me)\b|не (?:пишите|звоните)",
        text,
    ):
        return "optout"
    if inbound and re.search(
        r"not interested|cancel(?:led|ing)? (?:the |our )?project|no longer need|put .*on hold|передумал|пока отмен",
        text,
    ):
        return "pause"
    # A client's explicit request may be a question. A rep's invitation to
    # arrange a call is not a booking, even if the excerpt ends at "call at".
    if (
        inbound
        and stage in EARLY
        and not re.search(
            r"\b(?:if|don't|don’t|cannot|can't|never|not)\b|не (?:надо|нужно|перезванивайте)",
            text,
        )
        and re.search(
            r"\b(?:call me (?:back|at|tomorrow|now|today)|(?:can|could|would) you (?:please )?call me|please call me|перезвоните)\b",
            text,
        )
    ):
        return "call_hint"
    if (
        re.search(
            r"\b(failed|if |not |cancel|would|could|can we|please confirm|do you|не |если )",
            text,
        )
        or "?" in text
    ):
        return ""
    if stage not in ADVANCED and re.search(
        r"(?:we.ve |we have |we )received (?:your |the )?.{0,16}(?:deposit|payment)|(?:i.ve |i |already )paid (?:the |my )?deposit|оплатил[аи]? (?:аванс|депозит)",
        text,
    ):
        return "payment_hint"
    if stage in EARLY | {
        "CONTACTED LEAD",
        "CONCTACTED LEAD",
        "CALENDAR CALL",
        QUALIFIED,
    }:
        if re.search(
            r"(?:scheduled|confirmed|booked|see you).{0,38}(?:zoom|meeting|consultation|visit)|(?:zoom|meeting|consultation|visit).{0,36}(?:scheduled|confirmed|booked)|встреча назначена",
            text,
        ):
            return "meeting_hint"
        if (
            stage in EARLY
            and not inbound
            and re.search(
                r"\b(?:(?:i|we)(?:['’]ll| will) call you (?:back|at \d|today|tomorrow)"
                r"|(?:scheduled|booked|confirmed) (?:a |our |the )?call (?:at|for) (?:\d|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
                r"|(?:our |the )?call (?:is |was )?(?:scheduled|booked|confirmed) (?:at|for) (?:\d|today|tomorrow)"
                r"|перезвоню (?:в \d|завтра|сегодня))",
                text,
            )
        ):
            return "call_commitment"
        if (
            stage in EARLY
            and inbound
            and re.search(
                r"\b(?:my project|my budget|looking for|interested in|need a quote|send me a quote|my (?:wall|room))\b|мой бюджет",
                text,
            )
        ):
            return "contact_hint"
    return ""


SERVICE = re.compile(
    r"^(?:new lead|new appointment|missed call)\b.{0,110}?\bassigned to you\b|you have a new lead|just replied in crm|new (?:on.site|showroom) visit is scheduled|reminder for (?:on.site|showroom) visit|phone number:.{0,120}date:",
    re.I,
)
DECLINE = re.compile(
    r"^(?:no|nope|stop|unsubscribe|opt[ -]?out|wrong (?:person|number)|do not contact me|not interested)[.! ]*$",
    re.I,
)


def topic(text):
    for key, pattern in (
        ("stop", r"\b(stop|unsubscribe|opt out|remove me|do not contact)\b"),
        ("pause", r"not interested|on hold|no longer|отлож|передум"),
        (
            "price",
            r"\b(cost|costs|budget|pricing|price|estimate|quote|how much)\b|бюджет|стоимост",
        ),
        (
            "appointment",
            r"\b(zoom|consultation|showroom|visit|appointment|meeting|reschedule)\b|встреч",
        ),
        ("photos", r"\b(photo|photos|pictures?|dimensions|measurements)\b|фото|размер"),
        ("call", r"\b(call|phone|callback)\b|звон"),
        ("brochure", r"\b(brochure|catalog|samples)\b|каталог"),
        ("project", r"\b(design|wall|project|fireplace|panels)\b|проект"),
    ):
        if re.search(pattern, text, re.I):
            return key
    return ""
