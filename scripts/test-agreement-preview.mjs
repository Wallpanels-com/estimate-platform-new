/** Exact-draft prefetch, stale-response isolation, retry and blob cleanup. */
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
const dom = new JSDOM('<div id="root"></div>', {url:'http://localhost'});
for (const key of ['window','document','localStorage']) globalThis[key] = dom.window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const dir = await mkdtemp(resolve('.local/agreement-preview-'));
try {
  const compiled = await build({stdin:{contents:`export { default as usePreview } from './apps/frontend/src/hooks/useAgreementPreview'; export {createElement,act} from 'react'; export {createRoot} from 'react-dom/client';`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',packages:'external',format:'esm',write:false,define:{'import.meta.env.VITE_API_ORIGIN':'""'}});
  await writeFile(resolve(dir,'test.mjs'),compiled.outputFiles[0].contents);
  const {usePreview,createElement:h,act,createRoot} = await import(pathToFileURL(resolve(dir,'test.mjs')));
  const calls=[],created=[],revoked=[];
  globalThis.fetch=(url,init)=>new Promise(resolve=>calls.push({url,init,resolve}));
  URL.createObjectURL=blob=>{const url='blob:'+created.length;created.push({blob,url});return url};
  URL.revokeObjectURL=url=>revoked.push(url);
  let view;
  function Harness(props){view=usePreview(props);return null}
  const root=createRoot(document.getElementById('root'));
  let props={path:'/estimates/one/service-agreement',document:{fields:{client:'A'}},snapshot:'s1',revision:'r1',mode:'pre',paused:false};
  const render=async changes=>{props={...props,...changes};await act(async()=>root.render(h(Harness,props)))};
  const flush=async()=>act(async()=>view.open());
  const reply=async(index,ok=true)=>act(async()=>calls[index].resolve({ok,json:async()=>ok?{pages:[{image:'page'+index,width:595,height:842,pixelWidth:1810,pixelHeight:2560}],images:{['page'+index]:Buffer.from(calls[index].init.body).toString('base64')}}:{detail:'Try again'}}));
  await render({});assert.equal(calls.length,0,'Editing is debounced');
  await flush();assert.equal(calls.length,1);assert.equal(calls[0].init.headers['If-Match'],'r1');
  await render({document:{fields:{client:'B'}}});assert.ok(calls[0].init.signal.aborted);
  await flush();assert.equal(calls.length,2);
  await reply(1);const newest=view.url;assert.ok(view.current);assert.match(await created.at(-1).blob.text(),/B/);
  await reply(0);assert.equal(view.url,newest,'Late A must never replace B');assert.equal(created.length,1);
  await flush();await render({});assert.equal(calls.length,2,'Tab switching/rerender reuses ready PDF');
  await render({revision:'autosaved-revision',paused:true});assert.ok(view.current,'A ready current preview stays visible while saving');
  await render({paused:false});await flush();assert.equal(calls.length,2,'Autosave revisions do not regenerate an unchanged preview');
  await render({document:{fields:{client:'C'},payments:[{condition:'Revised'}]}});assert.equal(view.current,false,'Old PDF is immediately hidden');
  await flush();assert.deepEqual(JSON.parse(calls[2].init.body).known_pages,['page1']);await reply(2,false);assert.equal(view.error,'Try again');
  await act(async()=>view.retry());await flush();await reply(3);assert.ok(view.current);assert.ok(revoked.includes(newest));
  await render({mode:'final'});await flush();assert.match(calls[4].url,/mode=final/);assert.equal(view.current,false);
  await render({paused:true});assert.ok(calls[4].init.signal.aborted);
  await reply(4);assert.equal(view.current,false);
  await render({paused:false,revision:'r2',snapshot:'s2'});await flush();assert.equal(calls[5].init.headers['If-Match'],'r2');await reply(5);assert.ok(view.current);
  const last=view.url;await act(async()=>root.unmount());assert.ok(revoked.includes(last));
  console.log('PASS agreement preview: debounce, immediate open, exact drafts, races, error/retry, modes, snapshot/revision, pause and URL cleanup.');
} finally {await rm(dir,{recursive:true,force:true});dom.window.close()}
