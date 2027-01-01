import {test} from 'node:test'
import assert from 'node:assert/strict'
import {packet,planTransfer} from '../web/transfer-component.js'

const rect=[20,100,3200,2100]
const port={frames:{notes:0,calendar:rect,tasks:0},forms:{calendar:{level:2},usage:{group:1,parents:[2]},clock:{group:1,parents:[2]},footer:{group:2}},names:{notes:'便签',calendar:'日历',tasks:'待办'}}
const selection={frames:{notes:rect,calendar:[3500,100,3300,2100],tasks:[6800,100,3100,2100]},forms:{notes:{group:1,parents:[2],material:'glass',rotate:15},calendar:{group:1,parents:[2],level:5},tasks:{group:2}}}
test('transfer packets take only validated layout fields, never data or pin state',()=>{
 const clip=packet({frames:{notes:rect},forms:{notes:{locked:true,shape:'round',group:1,level:2}},private:'body text'})
 assert.deepEqual(clip,{frames:{notes:rect},forms:{notes:{shape:'round'}}})
 assert.notEqual(clip.frames.notes,rect)
 for(const id of ['ext0','netease','qq','baidu','app0','__proto__','constructor','a'])assert.equal(packet({frames:{[id]:rect},forms:{}}),null)
 for(const bad of [null,[],{},{frames:{notes:0},forms:{}},{frames:{notes:[0,0,12000,300]},forms:{}},{frames:{notes:rect},forms:{notes:{title:'hidden'}}},{frames:{notes:rect},forms:{calendar:{}}}]) assert.equal(packet(bad),null)
})
test('nested groups are remapped to local IDs and existing levels are retained',()=>{
 const before=structuredClone(port)
 const {clip,replace}=planTransfer(port,selection)
 assert.deepEqual(replace,['calendar'])
 assert.deepEqual(clip.forms.notes,{group:3,parents:[4],material:'glass',rotate:15})
 assert.equal(clip.forms.calendar.level,2)
 assert.equal(clip.forms.tasks.group,4)
 assert.deepEqual(port,before)
 assert.equal(selection.forms.notes.group,1)
})
test('one conflicting component blocks the entire transfer',()=>{
 for(const form of [{locked:true},{group:5}]){
  const dest={...port,forms:{...port.forms,calendar:form}}
  assert.throws(()=>planTransfer(dest,selection),/锁定|解组/)
  assert.equal(dest.frames.notes,0)
 }
 assert.throws(()=>planTransfer({...port,frames:{}},selection),/不支持/)
 assert.throws(()=>planTransfer(null,selection),/编辑/)
})
