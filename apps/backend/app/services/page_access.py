"""Owner-managed page grants; nullable grants preserve existing employee access."""
from hashlib import sha256
import re
import uuid
from fastapi import HTTPException
from sqlalchemy import select
from app.core.config import settings

LEGACY_PAGES = ('estimates', 'quick_estimate', 'price_book', 'users', 'trash')
HR_PREVIEW_SECTIONS = ('overview', 'recruitment', 'employees', 'leave', 'documents',
                       'onboarding',)
HR_PREVIEW_PAGES = ('hr_workspace', *(f'hr_preview_{section}' for section in HR_PREVIEW_SECTIONS))
EMPLOYEE_SECTIONS = ('overview', 'leave', 'tasks', 'documents', 'onboarding', 'profile')
EMPLOYEE_PAGES = ('employee_pilot', *(f'employee_pilot_{s}' for s in EMPLOYEE_SECTIONS))
PAGES = (*LEGACY_PAGES, 'hr', 'sales_control', 'crm_reports', 'payments', *HR_PREVIEW_PAGES, *EMPLOYEE_PAGES)


def effective_pages(grants):
    # The pilot allowed staging dormant hr_preview permissions. Only the new
    # parent, explicitly saved after release, activates individual grants.
    if not isinstance(grants, (list, tuple)):
        return []
    return [p for p in PAGES if p in grants
            and (p not in HR_PREVIEW_PAGES or 'hr_workspace' in grants)
            and (p not in EMPLOYEE_PAGES or 'employee_pilot' in grants)]


def can_view_hr_preview(user, section):
    if section == "settings" and not getattr(user, "deleted_at", None):
        return can_use_owner_preview(user)
    if section not in HR_PREVIEW_SECTIONS or not getattr(user, 'is_active', False) or getattr(user, 'deleted_at', None):
        return False
    if can_use_owner_preview(user):
        return True
    identity = getattr(user, '_portal_profile', None)
    if identity is not None and identity.get('module') not in (None, 'estimating'):
        return False
    grants = allowed_pages(user)
    return 'hr_workspace' in grants and f'hr_preview_{section}' in grants


def can_use_owner_preview(user):
    """Private QA remains restricted to the owner, independently of page grants."""
    owner = settings.ACCESS_MANAGER_USER_ID or settings.AGENTATION_USER_ID
    if not (owner and getattr(user, 'is_active', False) and user.id == owner):
        return False
    identity = getattr(user, '_portal_profile', None)
    return identity is None or (identity.get('owner') is True and identity.get('module') in (None, 'estimating'))


# Same managed login as the original Studio cohort (0039). A newly
# registered login or an external portal identity is never sufficient.
_HR_OPERATOR = 'a410b5bf29327087f83e5a424c32316c8da82978be253494f15cb4be2aa76484'


def is_hr_operator(user):
    return (getattr(user, 'studio_pilot', False) is True
            and getattr(user, 'is_active', False) is True
            and not getattr(user, 'deleted_at', None)
            and getattr(user, '_portal_profile', None) is None
            and sha256((getattr(user, 'email', '') or '').strip().lower().encode()).hexdigest() == _HR_OPERATOR)


def is_hr_recruiter(user):
    return (getattr(user, 'hr_recruiter', False) is True
            and getattr(user, 'studio_pilot', False) is True
            and getattr(user, 'is_active', False) is True
            and not getattr(user, 'deleted_at', None)
            and getattr(user, '_portal_profile', None) is None)


def can_use_hr_pilot(user):
    """Shared HR release. Each endpoint still checks its own section."""
    return any(can_view_hr_preview(user, section) for section in HR_PREVIEW_SECTIONS)


def can_use_recruitment_pilot(user):
    return can_use_hr_pilot(user) and can_view_hr_preview(user, 'recruitment')


def employee_sections(user):
    if not getattr(user, 'is_active', False) or getattr(user, 'deleted_at', None):
        return []
    if can_use_owner_preview(user):
        return list(EMPLOYEE_SECTIONS)
    identity = getattr(user, '_portal_profile', None)
    if identity is not None and identity.get('module') not in (None, 'estimating'):
        return []
    grants = allowed_pages(user)
    return [s for s in EMPLOYEE_SECTIONS if f'employee_pilot_{s}' in grants]


def can_assign_tasks(user):
    """Team delegation is independent of private HR and personal workspace grants."""
    if not getattr(user, 'is_active', False) or getattr(user, 'deleted_at', None):
        return False
    identity = getattr(user, '_portal_profile', None)
    if identity is not None:
        return identity.get('module') in (None, 'estimating') and bool(allowed_pages(user))
    # Public signups still need approval. Standalone Estimate accounts are
    # created by the owner when self-registration is disabled.
    return not settings.ALLOW_SELF_REGISTRATION or bool(allowed_pages(user))


def can_use_employee_pilot(user):
    return bool(employee_sections(user))


def can_read_team(user):
    return any(can_view_hr_preview(user, s) for s in ('leave', 'onboarding', 'documents'))


def can_view_hr_design(user):
    """HR department 3 is a separate owner-only design trial, never a team grant."""
    return not getattr(user, 'deleted_at', None) and can_use_owner_preview(user)


def can_view_sales(user):
    if not getattr(user, 'is_active', False):
        return False
    if can_use_owner_preview(user):
        return True
    identity = getattr(user, '_portal_profile', None)
    if identity is not None and identity.get('module') not in (None, 'estimating'):
        return False
    return 'sales_control' in allowed_pages(user)



def can_view_payments(user):
    if not getattr(user, 'is_active', False):
        return False
    if can_use_owner_preview(user):
        return True
    identity = getattr(user, '_portal_profile', None)
    if identity is not None and identity.get('module') not in (None, 'estimating'):
        return False
    return 'payments' in allowed_pages(user)


def is_access_manager(user):
    identity = getattr(user, '_portal_profile', None)
    if identity is not None:
        return bool(identity.get('owner') and identity.get('module') is None)
    owner = settings.ACCESS_MANAGER_USER_ID or settings.AGENTATION_USER_ID
    return bool(owner and getattr(user, 'is_active', False) and user.id == owner)


def allowed_pages(user):
    identity = getattr(user, '_portal_profile', None)
    if identity is not None:
        return effective_pages(identity.get('pages', []))
    if is_access_manager(user):
        return list(PAGES)
    configured = getattr(user, 'page_access', None)
    return list(LEGACY_PAGES) if configured is None else effective_pages(configured)


def estimate_mode(user):
    if 'estimates' not in allowed_pages(user):
        return None
    if is_access_manager(user):
        return 'create'
    return getattr(user, 'estimate_mode', None) or 'create'  # legacy grants


def profile_pages(user):
    pages = allowed_pages(user)
    if estimate_mode(user) == 'view':
        return [p for p in pages if p != 'quick_estimate']
    return pages


def studio_enabled(user):
    """Appearance only. Page and owner permissions remain independent."""
    return bool(getattr(user, 'is_active', False) and not getattr(user, 'deleted_at', None))


def can_view_crm_reports(user):
    if not getattr(user, 'is_active', False) or getattr(user, 'deleted_at', None):
        return False
    if can_use_owner_preview(user):
        return True
    identity = getattr(user, '_portal_profile', None)
    if identity is not None:
        return identity.get('module') in (None, 'estimating') and 'crm_reports' in effective_pages(identity.get('pages'))
    return 'crm_reports' in effective_pages(getattr(user, 'page_access', None))


def require_manager(user):
    if not is_access_manager(user):
        raise HTTPException(403, 'Only the platform owner can manage employee accounts and access.')


def require_any(user, *pages):
    if not set(allowed_pages(user)).intersection(pages):
        raise HTTPException(403, 'You do not have access to this page. Contact Dmitry.')


async def request_fields(request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(422, 'Expected an object request body.')
    return body


async def authorize_request(user, db, request):
    """One boundary for every authenticated API, including media and exports."""
    path = request.url.path.removeprefix('/api/v1').rstrip('/')
    method = request.method
    if path in ('/estimates/managers', '/estimates/managers/photos'):
        require_any(user, 'estimates')
        if method != 'GET':
            raise HTTPException(403, 'Manager filters are unavailable.')
        return
    if re.match(r'^/(estimates|pdf|documents|media|voice|sales/preestimates)(/|$)', path):
        if estimate_mode(user) == 'view':
            # Some export GETs create document versions. Only allow pure reads.
            if method not in ('GET', 'HEAD') or not re.fullmatch(
                r'/(estimates(/(trash|[0-9a-fA-F-]{36}))?|media/[0-9a-fA-F-]{36}|sales/preestimates(/.*)?)', path
            ):
                raise HTTPException(403, 'Your estimate access is view only.')
    if path == '/staff-office' or path.startswith('/staff-office/'):
        if not can_view_hr_preview(user, 'employees'):
            raise HTTPException(403, 'Нет доступа к сотрудникам.')
        return
    if path == '/hr-avatars' or path.startswith('/hr-avatars/'):
        if path != '/hr-avatars' or not can_view_hr_preview(user, 'employees'):
            raise HTTPException(403, 'Employee photos are private.')
        if method != 'GET':
            raise HTTPException(405, 'Employee photos are read-only.')
        return
    if path.startswith('/corporate/'):
        if path.startswith('/corporate/mine/') and 'documents' in employee_sections(user):
            return
        if path.startswith('/corporate/hr/') and can_view_hr_preview(user, 'documents'):
            return
        raise HTTPException(403, 'Нет доступа к документам.')
    if path == '/employee-pilot/board':
        if not can_use_owner_preview(user) or getattr(user, 'deleted_at', None):
            raise HTTPException(403, 'Personal workspace only.')
        if method not in ('GET', 'PUT'):
            raise HTTPException(405, 'Method not allowed.')
        return
    if path == '/employee-pilot' or path.startswith('/employee-pilot/'):
        if path in ('/employee-pilot/leave-policy', '/employee-pilot/leave-policy/team'):
            if can_view_hr_preview(user, 'leave') and (
                    (path.endswith('/team') and method == 'GET')
                    or (path == '/employee-pilot/leave-policy' and method == 'PUT')):
                return
            if path == '/employee-pilot/leave-policy' and method == 'GET' and 'leave' in employee_sections(user):
                return
            raise HTTPException(403, 'Нет доступа к политике отпусков.')
        if path == '/employee-pilot/onboarding' and method == 'POST':
            if not can_view_hr_preview(user, 'onboarding'):
                raise HTTPException(403, 'Нет доступа к адаптации.')
            return
        if path == '/employee-pilot/team' and method == 'GET' and can_read_team(user):
            return
        if re.fullmatch(r'/employee-pilot/team/[0-9a-f-]{36}', path) and method == 'POST' and can_view_hr_preview(user, 'leave'):
            return
        if ((path == '/employee-pilot/assignments' and method in ('GET', 'POST'))
                or (re.fullmatch(r'/employee-pilot/task-images/[0-9a-f-]{36}', path) and method == 'GET')
                or (path == '/employee-pilot/assignments/photos' and method == 'GET')):
            if not can_assign_tasks(user):
                raise HTTPException(403, 'Раздел задач недоступен.')
            return
        if not can_use_employee_pilot(user):
            raise HTTPException(403, 'Нет доступа к кабинету сотрудника.')
        if (path == '/employee-pilot' and method in ('GET', 'HEAD')) or (path == '/employee-pilot/actions' and method == 'POST'):
            return
        raise HTTPException(405, 'Это действие недоступно в пилоте сотрудника.')
    if path == '/hr-design' or path.startswith('/hr-design/'):
        match = re.fullmatch(r'/hr-design/(?:export/)?([a-z]+)', path)
        section = match.group(1) if match else ''
        if not can_view_hr_design(user) or section not in HR_PREVIEW_SECTIONS:
            raise HTTPException(403, 'HR department 3 is not available for your account.')
        if method not in ('GET', 'HEAD'):
            raise HTTPException(405, 'HR department 3 is read-only.')
        return
    if (method == 'GET' and re.fullmatch(r'/hr-preview/documents/files/[0-9a-f-]{36}', path)
            and can_view_hr_preview(user, 'documents')):
        return
    if path == '/hr-preview/employees/connect' and method == 'POST' and can_view_hr_preview(user, 'employees'):
        return  # HR operator and Google identity are checked separately in the route.
    if path == '/hr-preview/documents/index' and method == 'POST':
        require_manager(user)
        return
    if path == '/hr-preview' or path.startswith('/hr-preview/'):
        match = re.fullmatch(r'/hr-preview/(?:export/)?([a-z]+)', path)
        section = match.group(1) if match else ''
        if not can_view_hr_preview(user, section):
            raise HTTPException(403, 'HR department 2 is not available for your account.')
        if method not in ('GET', 'HEAD'):
            raise HTTPException(405, 'HR department 2 is read-only.')
        return
    if path == '/payments' or path.startswith('/payments/'):
        if not can_view_payments(user):
            raise HTTPException(403, 'You do not have access to Payments. Contact Dmitry.')
        if method == 'POST' and path == '/payments/export':
            return  # Render a local XLSX snapshot; never writes to the source.
        if method not in ('GET', 'HEAD'):
            raise HTTPException(405, 'Payments is read-only.')
        return
    if path == '/crm-reports' or path.startswith('/crm-reports/'):
        if not can_view_crm_reports(user):
            raise HTTPException(403, 'Private CRM reports.')
        if method not in ('GET', 'HEAD'):
            raise HTTPException(405, 'Read only.')
        return
    if path == '/sales' or path.startswith('/sales/'):
        if not can_view_sales(user):
            raise HTTPException(403, 'You do not have access to Sales Control. Contact Dmitry.')
        if method == 'POST' and path == '/sales/client-reports/refresh':
            return  # Rebuild a local report from the existing read-only CRM mirror.
        if method == 'POST' and path in ('/sales/client-reports/import', '/sales/client-reports/workbook'):
            require_manager(user)
            return  # Local source snapshots only. No upstream mutation.
        if method == 'POST' and (path in ('/sales/preestimates/test', '/sales/preestimates/source') or re.fullmatch(r'/sales/preestimates/[a-f0-9]{64}/retry', path)):
            if path == '/sales/preestimates/test' and not can_use_owner_preview(user):
                raise HTTPException(403, 'Test imports are available only to the platform owner.')
            return  # Local estimator writes only; upstream CRM stays read-only.
        if method not in ('GET', 'HEAD'):
            raise HTTPException(405, 'Sales Control is read-only.')
        return
    if path.startswith('/auth/'):
        return  # Login/profile/password-self remain available even with no grants.
    if path == '/hr' or path.startswith('/hr/'):
        if path in ('/hr/reports', '/hr/reports/cards', '/hr/reports/reviews', '/hr/reports/boards') or path.startswith('/hr/video-interviews'):
            if can_view_hr_preview(user, 'recruitment'):
                return
            raise HTTPException(403, 'Нет доступа к рекрутингу.')
        # The two workspaces share only recruiting. Legacy staff files retain the separate grant.
        if path.removeprefix('/hr/').partition('/')[0] in {
            'vacancies', 'candidates', 'candidate-files', 'statuses', 'imports', 'localize', 'recruitment'
        } and can_view_hr_preview(user, 'recruitment'):
            return
        require_any(user, 'hr')
        return
    if path.startswith('/users'):
        require_any(user, 'users')
        if method not in ('GET', 'HEAD'):
            require_manager(user)
            if getattr(user, '_portal_profile', None) is not None:
                raise HTTPException(409, 'Manage accounts, passwords and permissions in WALLPANELS OS.')
        return
    if path.startswith('/operations/') or path == '/audit':
        require_manager(user)
        return
    if path.startswith('/pricing'):
        read = method in ('GET', 'HEAD') or (method == 'POST' and (re.fullmatch(r'/pricing/calc/(wall|cabinet|mirror)', path) or re.fullmatch(r'/pricing/catalog/items/[^/]+/quote', path)))
        require_any(user, *('estimates', 'quick_estimate', 'price_book') if read else ('price_book',))
        return
    if path.startswith('/voice/'):
        require_any(user, 'estimates', 'quick_estimate')
        return
    if path == '/estimates/trash' or re.fullmatch(r'/estimates/[^/]+/(restore|permanent)', path):
        require_any(user, 'trash')
        if path == '/estimates/trash':
            return
    if path == '/estimates':
        if method == 'POST':
            body = await request_fields(request)
            require_any(user, 'quick_estimate' if body.get('type') == 'quick' else 'estimates')
        else:
            require_any(user, 'estimates')
        return
    match = re.match(r'/(?:estimates|pdf)/([^/]+)', path)
    media = re.fullmatch(r'/media/([^/]+)', path)
    document = re.fullmatch(r'/documents/([^/]+)', path)
    if match or media or document:
        from app.models.estimate import Estimate, EstimateImage
        from app.models.governance import DocumentVersion
        try:
            ident = uuid.UUID((match or media or document).group(1))
        except ValueError:
            raise HTTPException(404, 'Estimate not found')
        query = select(Estimate.type, Estimate.deleted_at, Estimate.pdf_layout).where(Estimate.id == ident)
        if media:
            query = select(Estimate.type, Estimate.deleted_at, Estimate.pdf_layout).join(EstimateImage, EstimateImage.estimate_id == Estimate.id).where(EstimateImage.id == ident)
        elif document:
            query = select(Estimate.type, Estimate.deleted_at, Estimate.pdf_layout).join(DocumentVersion, DocumentVersion.estimate_id == Estimate.id).where(DocumentVersion.id == ident)
        row = (await db.execute(query)).first()
        if not row:
            raise HTTPException(404, 'Estimate not found')
        from .photo_pair_trial import require_read
        require_read(getattr(row, 'pdf_layout', None), user)
        require_any(user, *('trash',) if row.deleted_at else ('estimates', 'quick_estimate') if row.type == 'quick' else ('estimates',))
        if row.deleted_at and method not in ('GET', 'HEAD') and not re.fullmatch(r'/estimates/[^/]+/(restore|permanent)', path):
            raise HTTPException(409, 'Restore this estimate before editing it.')
        if method == 'POST' and path.endswith('/mode'):
            require_any(user, 'estimates')
        if method == 'PATCH' and match and path.startswith('/estimates/') and len(path.split('/')) == 3:
            body = await request_fields(request)
            if body.get('type'):
                require_any(user, 'quick_estimate' if body['type'] == 'quick' else 'estimates')
        return
    # New APIs must explicitly declare how they map to the page registry.
    raise HTTPException(403, 'This operation is not available for your account.')
