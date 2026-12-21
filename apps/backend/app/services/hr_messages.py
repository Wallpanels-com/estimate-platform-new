"""One message per vacancy. A personal edit belongs to a specific template revision."""
from fastapi import HTTPException
from app.models.recruitment import MailTemplate
from app.services.recruitment import VACANCY


def vacancy_letter(vid, template):
    if template:
        return {'subject': template.subject, 'body': template.body, 'revision': template.revision}
    if vid != VACANCY:
        return None
    return {
        'revision': 0,
        'subject': 'Ваш отклик на вакансию архитектора-координатора в Wallpanels.com',
        'body': """Здравствуйте! Я рекрутер американской компании Wallpanels.com. Спасибо за отклик на нашу вакансию «Архитектор-координатор мебельных и интерьерных проектов»!

Wallpanels.com создает премиальные стеновые панели, мебель и интерьерные решения для американского рынка. Мы реализуем масштабные проекты в сфере премиальных интерьеров, где дизайн сочетается с качественным исполнением и современными технологиями производства.

Ищем специалиста с архитектурным или техническим образованием, опытом в мебельном производстве, уверенным пониманием чертежей и хорошим разговорным английским.

Вам предстоит сопровождать проекты от технической проработки до производства и монтажа, видеть результат своей работы в готовых интерьерах и напрямую взаимодействовать с американскими клиентами и командой.

Буду рада познакомиться с вашим опытом! Пришлите, пожалуйста, актуальное резюме.

Наш сайт: https://wallpanels.com

Instagram: https://www.instagram.com/wallpanels_com"""
    }


def check_shared(body):
    if any(path in body.lower() for path in ('/interview#', '/interview%23', '/i#', '/i%23')):
        raise HTTPException(422, 'Персональную ссылку нельзя сохранять в шаблоне.')
    if chr(0) in body:
        raise HTTPException(422, 'Проверьте текст сообщения.')


async def save_shared(db, vid, revision, body, subject=None, formatting=None):
    # The caller holds the vacancy row lock across the revision check and write.
    current = await db.get(MailTemplate, vid)
    if (current.revision if current else 0) != revision:
        raise HTTPException(409, 'Шаблон изменился. Откройте карточку заново.')
    old = vacancy_letter(vid, current)
    if subject is None:
        subject = old['subject'] if old else 'Отклик на вакансию «{vacancy}» · Wallpanels.com'
    check_shared(body)
    check_shared(subject)
    await db.merge(MailTemplate(vacancy_id=vid, subject=subject, body=body.strip(), formatting=formatting, revision=revision + 1))
    await db.flush()
    return {'revision': revision + 1}
