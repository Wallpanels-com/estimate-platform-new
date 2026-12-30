import {StudioInput} from "../StudioDate";
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Download, Upload, ExternalLink, RefreshCw } from 'lucide-react';
import { ApiError, request, download, errorMessage } from '../../lib/api';
import { Button, ErrorNotice, Loading } from '../ui';
import Select from '../Select';
import { useSalesText } from './shared';
import { today } from '../crm/model';

type Receipt = { date: string; amount: number | null; purpose: string; kind: string; url: string };
type Link = { name?: string; url: string; id?: string; pipeline?: string; stage?: string; status?: string };
type Row = { id: string; client: string; brand: string; payments: Receipt[]; first_project_payment: Receipt | null;
  contracts: { date: string; amount: number; url: string; note?: string }[];
  sales: { amount: number | null; deposit_date: string | null; url: string }[];
  people: { name: string; role: string; source: string }[]; issues: string[]; evidence_note: string;
  opportunities: Link[]; conversations: Link[]; design_total: number; project_paid: number };
type Data = { rows: Row[]; people: string[]; fetched_at: string | null; source_name: string; source_url?: string; can_import: boolean; unconfirmed_projects?: number;
  totals: { projects: number; design: number; contracts: number; needs_review: number }; snapshot_id?: string };
const usd = (n: number | null) => n == null ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (v?: string | null) => v ? v.slice(0,10).split('-').reverse().join('.') : '—';

export default function ClientReports() {
  const s = useSalesText();
  const cache = useQueryClient();
  const reloadReports = () => cache.invalidateQueries({ queryKey: ['sales', 'client-reports'] });
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const value = (k: string, fallback = '') => params.get(`report_${k}`) ?? fallback;
  const change = (k: string, v: string) => setParams(old => {
    const next = new URLSearchParams(old); v ? next.set(`report_${k}`, v) : next.delete(`report_${k}`); return next;
  });
  const from = value('from_date', '2026-01-01'); const to = value('to_date', today());
  const filters = new URLSearchParams({ from_date: from, to_date: to });
  for (const k of ['q', 'person', 'kind', 'review', 'brand']) if(value(k)) filters.set(k, value(k));
  const query = filters.toString();
  const data = useQuery({ queryKey: ['sales','client-reports',query], queryFn: ({signal}) => request<Data>(`/sales/client-reports?${query}`, {signal}), enabled: !!from && !!to && from <= to });
  const d = data.data;
  async function exportFile() {
    if (!d?.snapshot_id) return;
    setBusy(true); setError('');
    try {
      const selection = new URLSearchParams(query);
      selection.set('snapshot_id', d.snapshot_id);
      await download(`/sales/client-reports/export?${selection}`, `WallPanels ${from} – ${to}.xlsx`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await reloadReports();
        setError(s('Источник изменился. Проверьте данные и скачайте Excel ещё раз.',
                   'The source changed. Check the report and download Excel again.'));
      } else setError(errorMessage(e));
    } finally { setBusy(false); }
  }
  async function upload(file?: File) {
    if (!file) return;
    setBusy(true); setError('');
    const body = new FormData(); body.append('file',file);
    try { await request('/sales/client-reports/workbook',{method:'POST',body},120000); await reloadReports(); }
    catch(e) {setError(errorMessage(e));} finally {setBusy(false);}
  }
  async function refresh() {
    setBusy(true);setError('');
    try {await request('/sales/client-reports/refresh',{method:'POST'},120000);await reloadReports();}
    catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const role = (r: string) => ({sales_first:s('Sales 1 (Payments)','Sales 1 (Payments)'),sales_second:'Sales 2',partner:s('Партнёр (Payments)','Partner (Payments)'),project_lead:'Lead (Sales)',crm_owner:s('Ответственный (CRM)','Owner (CRM)'),communicated:s('Общался (CRM)','Communicated (CRM)')}[r] || r);
  const issue = (i: string) => ({stage_review:s("Оплата есть — проверить stage","Payment recorded — review stage"),missing_client:s("В Payments нет имени","Client missing in Payments"),missing_amount:s("В Payments нет суммы","Amount missing in Payments"),brand_unconfirmed:s('Бренд не подтверждён','Brand unconfirmed'),ambiguous_contact:s('Совпадение имён в CRM','Ambiguous CRM identity'),crm_not_matched:s('Контакт CRM не найден','CRM contact not matched'),contract_unconfirmed:s('Договор не подтверждён','Contract unverified'),duplicate_project_id:s('ID повторяется в Sales','Duplicate ID in Sales'),payment_purpose_unclear:s('Уточнить назначение оплаты','Mixed payment purpose'),crm_history_incomplete:s('История CRM неполная','Incomplete CRM history'),amount_conflict:s('Расхождение сумм','Amount discrepancy'),identity_review:s('Проверить связь с CRM','Review CRM identity')}[i] || i);
  return <section className="client-reports" aria-labelledby="client-report-title">
    <div className="client-report-heading">
      <div><h2 id="client-report-title">{s('Клиенты и оплаты','Clients & payments')}</h2>
        <p>{s('WallPanels — фактические оплаты из Payments, договоры и CRM — отдельными колонками.','WallPanels — Payments receipts, contracts and CRM shown separately.')}</p></div>
      <div className="client-report-actions">
        <Button variant="secondary" onClick={refresh} disabled={busy||!d?.snapshot_id}><RefreshCw size={15}/>{s('Сверить с CRM','Check CRM')}</Button>
        {d?.can_import && <label className="client-report-upload"> <Upload size={15}/>{s('Загрузить Payments','Upload Payments')}<input type="file" accept=".xlsx" disabled={busy} onChange={e=>{void upload(e.target.files?.[0]);e.target.value='';}} /></label>}
        <Button onClick={exportFile} disabled={busy || !d?.snapshot_id || data.isFetching || from > to}><Download size={16}/>{busy?s('Подготовка…','Preparing…'):s('Скачать Excel','Download Excel')}</Button>
      </div>
    </div>
    <div className="client-report-filters">
      <label>{s('С','From')}<StudioInput type="date" value={from} onChange={e=>change('from_date',e.target.value)} /></label>
      <label>{s('По','Through')}<StudioInput type="date" value={to} onChange={e=>change('to_date',e.target.value)} /></label>
      <label>{s('Клиент / ID','Client / ID')}<input type="search" maxLength={200} value={value('q')} onChange={e=>change('q',e.target.value)} placeholder={s('Найти клиента','Find a client')}/></label>
      <div className="client-report-filter"><label htmlFor="report-person">{s('Участник','Team member')}</label><Select id="report-person" aria-label={s('Участник','Team member')} value={value('person')} onChange={e=>change('person',e.target.value)}><option value="">{s('Все участники','All team members')}</option>{d?.people.map(n=><option key={n}>{n}</option>)}</Select></div>
      <div className="client-report-filter"><label htmlFor="report-kind">{s('Покупка','Purchase')}</label><Select id="report-kind" aria-label={s('Покупка','Purchase')} value={value('kind')} onChange={e=>change('kind',e.target.value)}><option value="">{s('Дизайн и проекты','Design & projects')}</option><option value="design">{s('Дизайн','Design')}</option><option value="project">{s('Проект','Project')}</option></Select></div>
      <div className="client-report-filter"><label htmlFor="report-brand">{s('Бренд','Brand')}</label><Select id="report-brand" aria-label={s('Бренд','Brand')} value={value('brand','wallpanels')} onChange={e=>change('brand',e.target.value)}><option value="wallpanels">WallPanels</option><option value="unconfirmed">{s('Нужно уточнить бренд','Brand needs review')}</option><option value="all">{s('Оба списка без Verona','Both lists, excludes Verona')}</option></Select></div>
      <label className="client-report-check"><input type="checkbox" checked={value('review')==='needs_review'} onChange={e=>change('review',e.target.checked?'needs_review':'')}/>{s('Требует сверки','Needs review')}</label>
    </div>
    {from>to && <ErrorNotice>{s('Начало периода должно быть раньше его окончания.','Start date must precede end date.')}</ErrorNotice>}
    {error && <ErrorNotice>{error}</ErrorNotice>}
    {data.error && <ErrorNotice>{s('Не удалось загрузить отчёт.','Could not load the report.')} <Button variant="secondary" onClick={()=>void data.refetch()} disabled={data.isFetching}>{s('Повторить','Retry')}</Button></ErrorNotice>}
    {data.isLoading ? <Loading layout="summary" /> : d && <>
      <div className="client-report-summary" aria-live="polite">
        <span>{s('Проектов','Projects')}: <strong>{d.totals.projects}</strong></span>
        <span>{s('Оплачено за дизайн','Design paid')}: <strong>${usd(d.totals.design)}</strong></span>
        <span>{s('Требует сверки','Needs review')}: <strong>{d.totals.needs_review}</strong></span>
        <span>{s('Снимок Payments','Payments snapshot')}: <strong>{day(d.fetched_at)}</strong></span>
      </div>
      <p className="client-report-method">{s('Даты и суммы не подменяются: первый платёж может быть до выбранного периода. Sales — дополнительный источник, не подтверждение договора. Пустое поле означает, что данных нет. Excel содержит все строки по текущим фильтрам.','Dates and amounts are kept distinct: the first payment may predate this period. Sales is supplementary, not proof of a contract. Blank means unavailable. Excel includes every filtered row.')}</p>
      {!!d.unconfirmed_projects && value('brand','wallpanels')==='wallpanels' && <p className="client-report-method">{s('Отдельно требуют проверки бренда','Separately awaiting brand verification')}: {d.unconfirmed_projects}. <button className="sales-text-button" onClick={()=>change('brand','unconfirmed')}>{s('Показать список','View list')}</button></p>}
      {!d.snapshot_id ? <p>{s('Источник отчёта ещё не загружен.','The report source has not been imported yet.')}</p> : !d.rows.length ? <p>{s('По этим фильтрам клиентов нет. Измените период или фильтры.','No clients match. Adjust the dates or filters.')}</p> : <div className="client-report-table-wrap" tabIndex={0} aria-label={s('Таблица клиентов и оплат','Client payments table')}>
      <table className="client-report-table">
        <colgroup>{[10,7,7,7,7,7,7,8,11,11,8,10].map((w,i)=><col key={i} style={{width:`${w}%`}}/>)}</colgroup>
        <thead><tr>{[s('Клиент','Client'),s('Оплата дизайна, дата','Design paid, date'),s('Дизайн, USD','Design, USD'),s('Первый платёж за проект','First project payment'),s('Платёж, USD','Payment, USD'),s('Договор, дата','Contract, date'),s('Договор, USD','Contract, USD'),s('Проект (Sales)','Project (Sales)'),s('Участники','Team'),s('Opportunity / Pipeline / Stage','Opportunity / Pipeline / Stage'),s('Источники','Sources'),s('Сверка','Review')].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{d.rows.map(r=>{
          const design=r.payments.filter(p=>p.kind==='design');
          const differs=r.contracts.some(c=>r.first_project_payment && c.date.slice(0,7)!==r.first_project_payment.date.slice(0,7)) || r.sales.some(v=>v.deposit_date&&r.first_project_payment&&v.deposit_date.slice(0,7)!==r.first_project_payment.date.slice(0,7));
          return <tr key={r.id}>
            <th scope="row">{r.client}<small>#{r.id}</small>{r.brand==='unconfirmed'&&<span className="client-report-warning">{s('Бренд?','Brand?')}</span>}</th>
            <td>{design.length?design.map((p,i)=><div className="report-number-line" key={i}>{day(p.date)}</div>):'—'}</td>
            <td className="client-report-money">{design.length?design.map((p,i)=><div className="report-number-line" key={i}>{usd(p.amount)}</div>):'—'}</td>
            <td className={differs?'client-report-date-diff':''}>{day(r.first_project_payment?.date)}</td>
            <td className="client-report-money">{usd(r.first_project_payment?.amount??null)}</td>
            <td className={differs?'client-report-date-diff':''}>{r.contracts.length?r.contracts.map((c,i)=><div key={i}>{day(c.date)}</div>):'—'}</td>
            <td className="client-report-money">{r.contracts.length?r.contracts.map((c,i)=><div key={i}>{usd(c.amount)}</div>):'—'}</td>
            <td>{r.sales.length?r.sales.map((v,i)=><div key={i}><span className="client-report-money">{usd(v.amount)}</span><small>{s('Депозит','Deposit')}: {day(v.deposit_date)}</small></div>):'—'}</td>
            <td>{Array.from(new Set(r.people.map(p=>p.name))).map(name=><div className="client-report-person" key={name}>{name}<small>{r.people.filter(p=>p.name===name).map(p=>role(p.role)).join('; ')}</small></div>)}</td>
            <td>{r.opportunities.length?r.opportunities.map(o=><div className="client-report-person" key={o.id}><strong>{o.name}</strong><small>Pipeline: {o.pipeline}</small><small>Stage: {o.stage}</small><small>{s('Статус','Status')}: {o.status}</small></div>):'—'}</td>
            <td className="client-report-links">{r.conversations.map((l,i)=><a key={'c'+i} href={l.url} target="_blank" rel="noreferrer">{s('Диалог','Conversation')}{r.conversations.length>1?` ${i+1}`:''}<ExternalLink size={11}/></a>)}{r.opportunities.map((l,i)=><a key={'o'+i} href={l.url} target="_blank" rel="noreferrer">{s("Сделка","Deal")}{r.opportunities.length>1?` ${i+1}`:''}<ExternalLink size={11}/></a>)}{r.payments[0]?.url&&<a href={r.payments[0].url} target="_blank" rel="noreferrer">Payments<ExternalLink size={11}/></a>}{r.sales[0]?.url&&<a href={r.sales[0].url} target="_blank" rel="noreferrer">Sales<ExternalLink size={11}/></a>}</td>
            <td>{r.issues.map(i=><div key={i} className="client-report-warning">{issue(i)}</div>)}{differs&&<div className="client-report-warning">{s('Месяцы отличаются','Months differ')}</div>}{r.evidence_note&&<p>{r.evidence_note}</p>}</td>
          </tr>;
        })}</tbody>
      </table></div>}
    </>}
  </section>;
}
