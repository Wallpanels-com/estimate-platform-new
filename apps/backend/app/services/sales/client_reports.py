"""Evidence-led client reports. No network calls and no writes to source systems.

Payment dates, deposit dates, CRM deal values and signed contracts are different
facts. Never substitute one for another. Raw workbook snapshots remain intact.
"""
import re
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation


def text(value):
    return str(value).strip() if value is not None else ''


def money(value):
    if value is None or isinstance(value, bool) or text(value).startswith('#'):
        return None
    try:
        result = Decimal(text(value).replace('$', '').replace(',', '').replace(' ', ''))
        return float(result.quantize(Decimal('.01'))) if result.is_finite() else None
    except (InvalidOperation, ValueError):
        return None


def source_date(value):
    if isinstance(value, (datetime, date)):
        return value.date().isoformat() if isinstance(value, datetime) else value.isoformat()
    if isinstance(value, (int, float)) and 30000 < value < 100000:
        return (date(1899, 12, 30) + timedelta(days=int(value))).isoformat()
    try:
        return date.fromisoformat(text(value)[:10]).isoformat()
    except ValueError:
        return None


def name_key(value):
    words = re.findall(r'[a-z0-9]+', unicodedata.normalize('NFKD', text(value)).lower())
    return ' '.join(sorted(set(w for w in words if w not in ('and', 'verona', 'home', 'stock'))))


def cell(row, index):
    return row[index] if len(row) > index else None


def project_key(value):
    return str(int(value)) if isinstance(value, (int, float)) and float(value).is_integer() else text(value)


def validate_sources(sheets):
    required = {'Payments': {0: 'Date', 1: 'ID', 2: 'Client', 3: 'Sum', 4: 'What for'}}
    if sheets.get('Sales'):
        required['Sales'] = {0: 'Project_ID', 1: 'Project_Name', 8: 'Total_Cost'}
    for sheet, headers in required.items():
        rows = sheets.get(sheet)
        if not isinstance(rows, list) or not rows or len(rows) > 20000:
            raise ValueError(f'{sheet}: expected a table with at most 20,000 rows.')
        if any(text(cell(rows[0], col)).casefold() != label.casefold() for col, label in headers.items()):
            raise ValueError(f'{sheet}: column headers do not match the Payments / Sales workbook.')
        if any(not isinstance(r, list) or len(r) > 100 for r in rows):
            raise ValueError(f'{sheet}: invalid row.')


def build_report(sheets, opportunities, users, evidence, location, source_url='', fetched_at=None, pipelines=None):
    """One row per source project. Multiple receipts stay separate, not duplicated joins."""
    validate_sources(sheets)
    index = defaultdict(dict)
    for opp in opportunities:
        if opp.get('locationId') != location:
            continue
        for value in (opp.get('name'), (opp.get('contact') or {}).get('name')):
            key = name_key(value)
            if key:
                index[key][opp['id']] = opp
    user_names = {u['id']: u.get('name') or u['id'] for u in users}
    aliases = defaultdict(set)
    for full in user_names.values():
        aliases[full.casefold()].add(full)
        if full.split(): aliases[full.split()[0].casefold()].add(full)
    pipeline_names = {p['id']: p.get('name') or p['id'] for p in pipelines or []}
    stages = {s['id']: s.get('name') or s['id'] for p in pipelines or [] for s in (p.get('stages') or []) if isinstance(s, dict) and s.get('id')}
    projects = {}
    def get_project(pid, client):
        key = project_key(pid) or 'name:' + name_key(client)
        return projects.setdefault(key, {'id': key, 'client': text(client), 'names': set(), 'payments': [], 'sales_rows': []})
    for n, values in enumerate(sheets['Payments'][1:], 2):
        day = source_date(cell(values, 0))
        if not day:
            continue
        pid = cell(values, 1)
        if not text(pid): pid = f'row:{n}' if not text(cell(values, 2)) else None
        p = get_project(pid, cell(values, 2) or 'Клиент не указан'); p['names'].add(text(cell(values, 2)))
        purpose = text(cell(values, 4)).lower()
        kind = 'design' if purpose == 'design' else 'unclassified' if 'design' in purpose else 'other' if any(x in purpose for x in ('sample', 'ticket', 'stock order')) else 'project_payment'
        p['payments'].append({'date': day, 'amount': money(cell(values, 3)), 'purpose': text(cell(values, 4)),
            'kind': kind, 'source_row': n, 'url': f'{source_url}#gid=1086902098&range=A{n}:J{n}' if source_url else '',
            'sales_first': text(cell(values, 5)), 'sales_second': text(cell(values, 6)), 'partner': text(cell(values, 7))})
    for n, values in enumerate(sheets.get('Sales', [])[1:], 2):
        pid, client = cell(values, 0), cell(values, 1)
        if not text(pid) or not text(client) or text(pid).startswith('#'):
            continue
        p = get_project(pid, client); p['names'].add(text(client))
        p['sales_rows'].append({'source_row': n, 'amount': money(cell(values, 8)), 'deposit_date': source_date(cell(values, 16)),
            'manager': text(cell(values, 12)), 'address': text(cell(values, 6)),
            'url': f'{source_url}#gid=0&range=A{n}:Q{n}' if source_url else ''})
    result = []
    for p in projects.values():
        matches = {oid: o for name in p['names'] for oid, o in index.get(name_key(name), {}).items()}
        contact_ids = {o.get('contactId') for o in matches.values() if o.get('contactId')}
        # Same names on multiple contacts are not a verified identity join.
        ambiguous = len(contact_ids) > 1
        ev = evidence.get(p['id'], {})
        if ev.get('client_key') and ev['client_key'] not in {name_key(n) for n in p['names']}:
            ev = {}
        verified_ids = set(ev.get('opportunity_ids', []))
        if verified_ids:
            matches = {o['id']: o for o in opportunities if o.get('id') in verified_ids and o.get('locationId') == location}
            contact_ids = {o.get('contactId') for o in matches.values() if o.get('contactId')}
            ambiguous = len(contact_ids) > 1
        brand = ev.get('brand')
        if brand not in ('wallpanels', 'verona'):
            if any('verona' in text(o.get('name')).lower() or 'verona' in text((o.get('contact') or {}).get('name')).lower() for o in matches.values()):
                brand = 'verona'
            else:
                brand = 'wallpanels' if matches and not ambiguous and all(len(name_key(n).split()) >= 2 for n in p['names']) else 'unconfirmed'
        issues = []
        if brand == 'unconfirmed': issues.append('brand_unconfirmed')
        if ambiguous: issues.append('ambiguous_contact')
        elif not matches: issues.append('crm_not_matched')
        trusted_matches = [] if ambiguous else list(matches.values())
        paid_design = any(x['kind'] == 'design' and (x['amount'] or 0) > 0 for x in p['payments'])
        paid_project = any(x['kind'] == 'project_payment' and (x['amount'] or 0) > 0 for x in p['payments'])
        for o in trusted_matches:
            stage = stages.get(o.get('pipelineStageId'), '').lower()
            expected = ('project sold', 'deposit received') if paid_project else ('design sold', 'project sold', 'deposit received')
            if (paid_design or paid_project) and stage and not any(s in stage for s in expected):
                issues.append('stage_review')
        people = {}
        def person(name, role, source):
            if name:
                known = aliases.get(name.casefold(), set())
                if len(known) == 1: name = next(iter(known))
                k = (name, role); people.setdefault(k, {'name': name, 'role': role, 'source': source})
        for payment in p['payments']:
            person(payment['sales_first'], 'sales_first', 'Payments')
            person(payment['sales_second'], 'sales_second', 'Payments')
            person(payment['partner'], 'partner', 'Payments')
        for sr in p['sales_rows']:
            person(sr['manager'], 'project_lead', 'Sales')
        for o in trusted_matches:
            person(user_names.get(o.get('assignedTo')), 'crm_owner', 'CRM')
        for item in ev.get('communicators', []):
            person(item.get('name'), 'communicated', item.get('source', 'CRM messages'))
        contracts = ev.get('contracts', [])
        if any(x['kind'] == 'project_payment' for x in p['payments']) and not contracts:
            issues.append('contract_unconfirmed')
        if len(p['sales_rows']) > 1: issues.append('duplicate_project_id')
        if any(x['kind'] == 'unclassified' for x in p['payments']): issues.append('payment_purpose_unclear')
        if p['client'] == 'Клиент не указан': issues.append('missing_client')
        if any(x['amount'] is None for x in p['payments']): issues.append('missing_amount')
        if ev.get('issues'): issues.extend(ev['issues'])
        crm_base = f'https://app.gohighlevel.com/v2/location/{location}'
        result.append({'id': p['id'], 'client': p['client'], 'brand': brand, 'payments': p['payments'],
            'first_project_payment': min((x for x in p['payments'] if x['kind'] == 'project_payment'), key=lambda x: (x['date'], x['source_row']), default=None),
            'contracts': contracts, 'sales': p['sales_rows'], 'people': list(people.values()), 'issues': sorted(set(issues)),
            'opportunities': [{'name': o['name'], 'url': f'{crm_base}/opportunities/list/{o["id"]}?tab=OpportunityDetails', 'id': o['id'],
                'pipeline': pipeline_names.get(o.get('pipelineId'), o.get('pipelineId') or ''),
                'stage': stages.get(o.get('pipelineStageId'), o.get('pipelineStageId') or ''), 'status': o.get('status', '')} for o in trusted_matches],
            'conversations': ev.get('conversations', []), 'evidence_note': ev.get('note', ''),
            'match_basis': ev.get('match_basis', 'exact_name' if trusted_matches else '')})
    return {'rows': result, 'source_url': source_url, 'fetched_at': fetched_at, 'location_id': location}


def filter_report(report, from_date, to_date, q='', person='', kind='', review='', brand='wallpanels'):
    if from_date > to_date: raise ValueError('Start date must precede end date.')
    rows = []
    for row in report['rows']:
        if row['brand'] == 'verona': continue  # Verona never enters this report or its export.
        if brand == 'wallpanels' and row['brand'] != 'wallpanels': continue
        if brand == 'unconfirmed' and row['brand'] != 'unconfirmed': continue
        if q and q.casefold() not in (row['client'] + ' ' + row['id']).casefold(): continue
        if person and not any(p['name'] == person for p in row['people']): continue
        if review == 'needs_review' and not row['issues']: continue
        if review == 'clear' and row['issues']: continue
        payments = [p for p in row['payments'] if from_date <= p['date'] <= to_date]
        contracts = [c for c in row['contracts'] if from_date <= c['date'] <= to_date]
        # Include projects without receipts only if a dated, sourced contract is present.
        if not payments and not contracts: continue
        design = [p for p in payments if p['kind'] == 'design']
        project = [p for p in payments if p['kind'] == 'project_payment']
        if kind == 'design' and not design: continue
        if kind == 'project' and not (project or contracts): continue
        if not design and not project and not contracts and not any(p['kind'] == 'unclassified' for p in payments): continue
        rows.append({**row, 'payments': payments, 'contracts_in_period': contracts,
            'design_total': round(sum((Decimal(str(p['amount'])) for p in design if p['amount'] is not None), Decimal(0)), 2),
            'project_paid': round(sum((Decimal(str(p['amount'])) for p in project if p['amount'] is not None), Decimal(0)), 2)})
    rows.sort(key=lambda r: (r['client'].casefold(), r['id']))
    return {**{k: v for k, v in report.items() if k != 'rows'}, 'rows': rows,
        'unconfirmed_projects': sum(r['brand'] == 'unconfirmed' and any(from_date <= p['date'] <= to_date and p['kind'] != 'other' for p in r['payments']) for r in report['rows']),
        'from_date': from_date, 'to_date': to_date,
        'people': sorted({p['name'] for r in report['rows'] if r['brand'] != 'verona' for p in r['people']}, key=str.casefold),
        'totals': {'projects': len(rows), 'design': round(sum(r['design_total'] for r in rows), 2),
            'contracts': round(sum(Decimal(str(c['amount'])) for r in rows for c in r['contracts_in_period']), 2),
            'needs_review': sum(bool(r['issues']) for r in rows)}}
