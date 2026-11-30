import assert from 'node:assert/strict';
import {build} from 'esbuild';import{mkdtemp,writeFile,rm}from'node:fs/promises';import{resolve}from'node:path';import{pathToFileURL}from'node:url';
const dir=await mkdtemp(resolve('.local/agreement-autosave-'));
try{
 const result=await build({entryPoints:['apps/frontend/src/lib/agreementSaveQueue.ts'],bundle:true,format:'esm',write:false});
 await writeFile(resolve(dir,'queue.mjs'),result.outputFiles[0].contents);
 const{AgreementSaveQueue}=await import(pathToFileURL(resolve(dir,'queue.mjs')));
 const calls=[],results=[],errors=[];let active=0,max=0;
 const queue=new AgreementSaveQueue((action,document,revision)=>new Promise((resolve,reject)=>{active++;max=Math.max(active,max);calls.push({action,document,revision,resolve:result=>{active--;resolve(result)},reject:error=>{active--;reject(error)}})}),(result,sent)=>results.push({result,sent}),e=>errors.push(e),()=>{});
 queue.data={document:{text:'Original',enabled:false},revision:'r1'};queue.document=queue.data.document;
 assert.equal(await queue.flush(),true);assert.equal(calls.length,0);
 queue.document={text:'A',enabled:true};const first=queue.flush();assert.equal(calls.length,1);
 queue.document={text:'AB',enabled:false};const close=queue.flush();assert.equal(calls.length,1);
 calls[0].resolve({document:{text:'A',enabled:true},revision:'r2'});
 await new Promise(r=>setTimeout(r,0));assert.equal(calls.length,2);assert.equal(calls[1].revision,'r2');assert.equal(calls[1].document.text,'AB');assert.equal(calls[1].document.enabled,false);
 calls[1].resolve({document:calls[1].document,revision:'r3'});assert.equal(await first,true);assert.equal(await close,true);assert.equal(max,1);assert.equal(queue.dirty,false);
 queue.document={text:'ABC',enabled:false};const fail=queue.flush();calls[2].reject(new Error('offline'));assert.equal(await fail,false);assert.equal(queue.document.text,'ABC');assert.equal(queue.dirty,true);assert.equal(errors.length,1);
 const retry=queue.flush();assert.equal(calls[3].revision,'r3');calls[3].resolve({document:calls[3].document,revision:'r4'});assert.equal(await retry,true);
 queue.document={text:'Manual change',enabled:true};const command=queue.command('fill');assert.equal(calls[4].action,'autosave');calls[4].resolve({document:calls[4].document,revision:'r5'});
 await new Promise(r=>setTimeout(r,0));assert.equal(calls[5].action,'fill');assert.equal(calls[5].revision,'r5');calls[5].resolve({document:{text:'Filled',enabled:true},revision:'r6'});assert.equal(await command,true);assert.equal(queue.document.text,'Filled');assert.equal(queue.dirty,false);
 console.log('PASS agreement autosave: serialized writes, rapid toggles, in-flight edits, close flush, errors, retry and explicit fill ordering.');
}finally{await rm(dir,{recursive:true,force:true})}
