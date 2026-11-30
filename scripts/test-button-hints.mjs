import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {JSDOM} from 'jsdom';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {resolve} from 'node:path';import{pathToFileURL}from'node:url';
const dom=new JSDOM('<div id="root"></div>',{url:'http://localhost'});
for(const k of ['window','document','HTMLElement','Element','Event','MouseEvent','KeyboardEvent','Node','localStorage'])globalThis[k]=dom.window[k];
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});globalThis.IS_REACT_ACT_ENVIRONMENT=true;
let tick=0,seq=0;const timers=new Map();window.setTimeout=(fn,ms)=>{const id=++seq;timers.set(id,{fn,at:tick+ms});return id};window.clearTimeout=id=>timers.delete(id);
const advance=ms=>{tick+=ms;for(const[id,t]of [...timers])if(t.at<=tick){timers.delete(id);t.fn()}};
const dir=await mkdtemp(resolve('.local/button-hints-'));
try{
const result=await build({stdin:{contents:`import{MemoryRouter,useNavigate}from'react-router-dom';import ButtonHints from './apps/frontend/src/components/ButtonHints';export{act,createElement}from'react';export{createRoot}from'react-dom/client';function Test(){globalThis.go=useNavigate();return <><ButtonHints/><button id="button" title="Hide prices" aria-describedby="existing"><svg/></button><button disabled id="disabled" aria-label="Save changes"/></>}export function Harness(){return <MemoryRouter><Test/></MemoryRouter>}`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,packages:'external',format:'esm',platform:'node',jsx:'automatic',write:false});
await writeFile(resolve(dir,'test.mjs'),result.outputFiles[0].contents);const{act,createElement:h,createRoot,Harness}=await import(pathToFileURL(resolve(dir,'test.mjs')));
const root=createRoot(document.querySelector('#root'));await act(()=>root.render(h(Harness)));
const button=document.querySelector('#button');const hint=()=>document.querySelector('[role=tooltip]');
const pointer=(el,type,pointerType='mouse')=>{const e=new Event(type,{bubbles:true});Object.defineProperty(e,'pointerType',{value:pointerType});el.dispatchEvent(e)};
await act(()=>pointer(button.querySelector('svg'),'pointerover'));assert.equal(button.getAttribute('title'),null);
await act(()=>advance(1799));assert.equal(hint(),null);await act(()=>advance(1));assert.equal(hint().textContent,'Hide prices');assert.ok(button.getAttribute('aria-describedby').includes(hint().id));
await act(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.equal(hint(),null);assert.equal(button.getAttribute('title'),'Hide prices');assert.equal(button.getAttribute('aria-describedby'),'existing');
await act(()=>pointer(button,'pointerover','touch'));await act(()=>advance(2000));assert.equal(hint(),null);
const disabled=document.querySelector('#disabled');await act(()=>pointer(disabled,'pointerover'));await act(()=>advance(1800));assert.equal(hint().textContent,'Save changes');await act(()=>document.dispatchEvent(new Event('scroll')));assert.equal(hint(),null);
await act(()=>button.focus());await act(()=>advance(1800));assert.ok(hint());await act(()=>globalThis.go('/other'));assert.equal(hint(),null);
await act(()=>pointer(button,'pointerover'));await act(()=>pointer(button,'pointerdown'));await act(()=>advance(2000));assert.equal(hint(),null);
await act(()=>root.unmount());assert.equal(timers.size,0);console.log('Button hints: delayed hover, SVG/disabled buttons, keyboard, Escape, route/scroll cleanup, no touch hints or native duplication.');
}finally{await rm(dir,{recursive:true,force:true});dom.window.close()}
