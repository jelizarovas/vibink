import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeCopySelection,createCopyOptions,sanitizeCopyChoice} from '../bridge/copy-options.mjs';
const id='11111111-1111-4111-8111-111111111111', clean=text=>text.replace('secret','[redacted]');
test('copy alternatives bind to the selection and enforce text bounds',()=>{
  const selection=sanitizeCopySelection({id,text:'Original'},clean);
  assert.equal(sanitizeCopySelection({id,text:'a'.repeat(501)},clean),null);
  assert.throws(()=>createCopyOptions({selection_id:'stale',options:['New']},selection,clean,'options'));
  for(const options of [[],Array(9).fill('New'),[''],['a'.repeat(501)],[{}]]) assert.throws(()=>createCopyOptions({selection_id:id,options},selection,clean,'options'));
  const result=createCopyOptions({selection_id:id,options:['secret','<img onerror=alert(1)>']},selection,clean,'options',1000);
  assert.deepEqual(result.options,['[redacted]','<img onerror=alert(1)>']);
  assert.equal(Date.parse(result.expiresAt),121000);
});
test('choice uses only an unexpired server-owned option, never browser-supplied copy',()=>{
  const options=createCopyOptions({selection_id:id,options:['Actual choice']},{id},clean,'options',1000);
  const choice={selectionId:id,optionsId:'options',status:'chosen',index:0,text:'Forged choice'};
  assert.equal(sanitizeCopyChoice(choice,options,2000).text,'Actual choice');
  for(const change of [{index:2},{selectionId:'stale'},{optionsId:'stale'},{index:0.5}]) assert.equal(sanitizeCopyChoice({...choice,...change},options,2000),null);
  assert.equal(sanitizeCopyChoice(choice,options,121000),null);
  assert.equal(sanitizeCopyChoice({...choice,status:'cancelled'},options,2000).text,undefined);
});
