/** Synthetic AI panel: no external AI, credentials or real HR records. */
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost'});
for (const key of ['window','document','HTMLElement','HTMLInputElement','HTMLTextAreaElement','Event','MouseEvent','Node','FormData','localStorage']) globalThis[key]=dom.window[key];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const dir=await mkdtemp(resolve('.local/hr-ai-ui-'));
try {
 const b=await build({stdin:{contents:`export{default as CandidateAI}from'./apps/frontend/src/components/CandidateAI';export{outreachHtml,outreachRtf,copyOutreach}from'./apps/frontend/src/lib/outreachRich';export{loadCandidateReview}from'./apps/frontend/src/lib/hrReview';export{LanguageProvider}from'./apps/frontend/src/lib/i18n';export{NoticeProvider}from'./apps/frontend/src/components/ui';export{QueryClient,QueryClientProvider}from'@tanstack/react-query';export{createElement,act}from'react';export{createRoot}from'react-dom/client';`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,packages:'external',platform:'node',format:'esm',jsx:'automatic',write:false,define:{'import.meta.env.VITE_API_ORIGIN':'""'}});
 await writeFile(resolve(dir,'app.mjs'),b.outputFiles[0].contents);
 const {CandidateAI,outreachHtml,outreachRtf,copyOutreach,loadCandidateReview,LanguageProvider,NoticeProvider,QueryClient,QueryClientProvider,createElement:h,act,createRoot}=await import(pathToFileURL(resolve(dir,'app.mjs')));
 assert.ok(outreachHtml('<script>alert(1)</script>').includes('&lt;script&gt;'));
 assert.ok(!outreachHtml('<img src=x onerror=bad>').includes('<img'));
 assert.ok(outreachRtf('Вітаю!\nПривіт 🙂').startsWith('{\\rtf1'));
 assert.ok(outreachRtf('Вітаю!').includes('{\\b '));
 assert.ok(outreachRtf('a{b}\\c').includes('a\\{b\\}\\\\c'));
 const settle=async()=>{for(let i=0;i<5;i++)await act(async()=>new Promise(r=>setTimeout(r,10)));};
 const englishSample='Hello!\n\nAbout the company\nWallpanels.com.\n\nAbout the role\nProject coordination.\n\nNext step\nPlease send your CV.\n\nWebsite: https://wallpanels.com\nInstagram: https://www.instagram.com/wallpanels_com';
 const sample='Вітаю!\n\nПро компанію\nWallpanels.com.\n\nПро вакансію\nКоординація проєктів.\n\nНаступний крок\nНадішліть резюме.\n\nСайт: https://wallpanels.com\nInstagram: https://www.instagram.com/wallpanels_com';
 for(const lang of ['en','ru']) {
  localStorage.setItem('wallpanels.ui-language',lang);
  let review=null,writes=[],copied='',rich='',translationCalls=0;
  globalThis.ClipboardItem=class {constructor(data){this.data=data;}};
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{copied=text;},write:async items=>{copied=await items[0].data['text/plain'].text();rich=await items[0].data['text/html'].text();}},configurable:true});
  globalThis.fetch=async(path,options={})=>{
   const method=options.method||'GET';
   if(path.endsWith('/recruitment/message/synthetic') && method==='GET')return new Response(JSON.stringify({body:'',personal:false,revision:4,template_revision:2}));
   if(path.endsWith('/hr/localize')) {translationCalls++;const texts=JSON.parse(options.body).texts;assert.ok(!texts.includes('Які проєкти?'));const dictionary={'Професійний огляд':'Professional summary','5 років':'5 years','Досвід':'Experience','Які проєкти?':'Which projects?',[sample]:englishSample};return new Response(JSON.stringify({translations:Object.fromEntries(texts.map(text=>[text,dictionary[text]||text]))}));}
   if(method==='POST') {writes.push(method);review={content:{summary:'Професійний огляд',experience:'5 років',strengths:[{text:'Досвід',question:'Experience',answer:'5 years'}],gaps:[],interview_questions:['Які проєкти?'],message_uk:sample},message_draft:sample,created_by:'Example',created_at:'2026-11-05T12:00:00Z',updated_at:'v1',stale:false};}
   if(method==='PATCH') {const body=JSON.parse(options.body);writes.push(body);assert.equal(body.revision,4);assert.equal(body.template_revision,2);assert.equal(body.scope,'candidate');return new Response(JSON.stringify({detail:'Concurrent message edit'}),{status:409});}
   return new Response(JSON.stringify({enabled:true,review}),{headers:{'Content-Type':'application/json'}});
  };
  let client,root;
  async function mount(props={}) {
   client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});root=createRoot(document.getElementById('root'));
   await act(async()=>root.render(h(LanguageProvider,null,h(QueryClientProvider,{client},h(NoticeProvider,null,h(CandidateAI,{id:'synthetic',name:'Example',vacancy:'Tester',...props}))))));await settle();
  }
  await mount({active:false,legacyMessage:false});
  assert.equal(writes.length,0,'Opening notes does not generate a review');
  await act(async()=>root.unmount());client.clear();
  await mount({legacyMessage:false});
  assert.equal(document.querySelector('.rc-summary h4').textContent,lang==='ru'?'ИИ-разбор анкеты':'AI application review');
  assert.doesNotMatch(document.body.textContent,/Які проєкти|Which projects|Вопросы для интервью|Questions for the interview/);
  assert.equal(document.querySelector('.hr-ai-questions'),null);
  assert.equal(document.querySelector('.hr-ai-message'),null,'The new review has no duplicate composer');
  assert.equal(writes.length,1);
  await act(async()=>root.unmount());client.clear();
  await mount();
  assert.equal(writes.length,1,'Opening an unsaved application automatically generates once');
  assert.ok(document.body.textContent.includes(lang==='en'?'Professional summary':'Професійний огляд'));if(lang==='en')assert.ok(!document.body.textContent.includes('Професійний огляд'));
  assert.equal(document.querySelector('.hr-ai-heading p'),null);
  assert.equal(document.querySelectorAll('.hr-ai-heading button').length,0);
  const bold=[...document.querySelectorAll('.hr-message-preview strong')].map(x=>x.textContent);
  assert.deepEqual(bold,lang==='en'?['Hello!','About the company','About the role','Next step','Website:','Instagram:']:['Вітаю!','Про компанію','Про вакансію','Наступний крок','Сайт:','Instagram:']);
  await act(async()=>root.unmount());client.clear();await mount();
  assert.equal(writes.length,1,'Reopening in a fresh client reuses the review persisted on the server');
  const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
  await act(async()=>button(lang==='ru'?'Скопировать сообщение':'Copy message').click());
  assert.equal(copied,lang==='en'?englishSample:sample);assert.ok(rich.includes('<strong style="font-weight:700">'+(lang==='en'?'Next step':'Наступний крок')+'</strong>'));assert.ok(rich.includes('<strong style="font-weight:700">Instagram:</strong>'));
  await act(async()=>button(lang==='ru'?'Редактировать текст':'Edit message').click());
  const input=document.querySelector('textarea');
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Відредагований чернетковий текст');input.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>client.setQueryData(['hr-ai','synthetic'],{enabled:true,review:{...review,updated_at:'v2',message_draft:'Other employee change'}}));
  await act(async()=>button(lang==='ru'?'Сохранить для кандидата':'Save for this candidate').click());await settle();
  assert.ok(document.body.textContent.includes('Concurrent message edit'));
  assert.equal(input.value,'Відредагований чернетковий текст','Conflict does not discard draft');
  await act(async()=>root.unmount());client.clear();
  // Clipboard clients that reject rich text still get readable plain text.
  Object.defineProperty(navigator,'clipboard',{value:{write:async()=>{throw Error('unsupported');},writeText:async text=>{copied=text;}},configurable:true});
  assert.equal(await copyOutreach(sample),'plain');assert.equal(copied,sample);
 }
 assert.ok(outreachHtml('Hello!\nAbout the company\nNext step\nWebsite: https://wallpanels.com').includes('<strong style="font-weight:700">Next step</strong>'));
 // RTF-capable clipboard clients receive native rich data; rejection retries HTML.
 ClipboardItem.supports = type => type === 'text/rtf';
 let nativeRtf='', htmlWrites=0;
 Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{
   if(items[0].data['text/rtf']) nativeRtf=await items[0].data['text/rtf'].text();
   else htmlWrites++;
 }},configurable:true});
 assert.equal(await copyOutreach('Вітаю!'),'rich');assert.equal(nativeRtf,outreachRtf('Вітаю!'));
 Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{
   if(items[0].data['text/rtf']) throw Error('RTF denied');
   htmlWrites++;
 }},configurable:true});
 assert.equal(await copyOutreach('Вітаю!'),'rich');assert.equal(htmlWrites,1);
 // A second user/tab waits for the already-running review with GETs, never a second POST.
 let gets=0,posts=0;
 const complete={enabled:true,review:{stale:false}};
 globalThis.fetch=async(_path,options={})=>{
  if(options.method==='POST'){posts++;return new Response(JSON.stringify({detail:'AI review is already being prepared. Reopen the card shortly.'}),{status:409});}
  gets++;return new Response(JSON.stringify(gets===1?{enabled:true,review:null}:complete));
 };
 assert.deepEqual(await loadCandidateReview('concurrent'),complete);assert.equal(posts,1);assert.equal(gets,2);
 const empty={enabled:true,ready:false,review:null};
 globalThis.fetch=async(_path,options={})=>{
   assert.notEqual(options.method,'POST','Contacts alone should not trigger a review');
   return Response.json(empty);
 };
 assert.deepEqual(await loadCandidateReview('only-contacts'),empty);
 const pending={enabled:true,ready:true,review:null};
 for (const [delay,finished,expected] of [['0.01',true,1],['0.01',false,2],['90',false,1],['',false,1]]) {
   let writes=0;
   globalThis.fetch=async(_path,options={})=>{
     if(options.method==='POST'){
       writes++;
       return Response.json({detail:'Busy'},{status:429,headers:{'Retry-After':delay}});
     }
     return Response.json(writes && finished ? complete : pending);
   };
   if (finished) assert.deepEqual(await loadCandidateReview('busy'),complete);
   else await assert.rejects(loadCandidateReview('busy'),e=>e.status===429);
   assert.equal(writes,expected);
 }
 const controller=new AbortController();
 let requests=0;
 globalThis.fetch=async(_path,options={})=>{
   requests++;
   if (options.method!=='POST') return Response.json(pending);
   setTimeout(()=>controller.abort(),5);
   return Response.json({detail:'Busy'},{status:429,headers:{'Retry-After':'3'}});
 };
 await assert.rejects(loadCandidateReview('closed',controller.signal),e=>e.name==='AbortError');
 assert.equal(requests,2,'Closing the card cancels scheduled review requests');
 console.log('HR AI UI passed: automatic generation, saved reuse after reopen, bold preview/rich clipboard, fallback, concurrent request reuse, EN/RU and edit-conflict preservation.');
} finally {await rm(dir,{recursive:true,force:true});}
