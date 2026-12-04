import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
class Element{constructor(tag){this.tag=tag;this.children=[];}append(...items){this.children.push(...items)}replaceChildren(...items){this.children=items}setAttribute(key,value){this[key]=value}}
const flatten=node=>node.children.flatMap(x=>[x,...flatten(x)]);
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function setup(result){const calls=[],window={supabaseClient:{rpc:async(name,args)=>{calls.push({name,args});return typeof result==='function'?result():result}}};vm.runInNewContext(fs.readFileSync(new URL('../public/billing-numbers.js',import.meta.url),'utf8'),{window,document:{createElement:t=>new Element(t)}});return {panel:window.contactBillingNumbers,calls}}
const rows=[{id:'one',display_name:'Cobrança 1',enabled:true,state:'open'},{id:'two',display_name:'Cobrança 2',enabled:false,state:'close'}];
test('loads existing participation, allows offline selection, and never writes on checkbox changes',async()=>{
 const f=setup({data:{ok:true,numbers:rows}}),state={agentId:'agent',rows:null,promise:null},root=new Element('root');let changes=0;
 f.panel.mount(root,state,()=>changes++);await flush();
 const inputs=flatten(root).filter(x=>x.tag==='input');assert.equal(inputs.length,2);assert.equal(inputs[0].checked,true);assert.equal(inputs[1].checked,false);
 inputs[1].checked=true;inputs[1].onchange();assert.equal(state.selected.has('two'),true);assert.equal(changes,1);assert.equal(f.calls.length,1);assert.equal(f.calls[0].args.p_operation,'numbers');
 const reopened=new Element('root');f.panel.mount(reopened,state,()=>changes++);assert.equal(flatten(reopened).filter(x=>x.tag==='input')[1].checked,true);assert.equal(f.calls.length,1);
});
test('loading failure offers a retry without resetting the rest of the editor',async()=>{
 let attempts=0;const f=setup(()=>++attempts===1?{error:{message:'Connection unavailable'}}:{data:{ok:true,numbers:rows}}),state={agentId:'agent',rows:null,promise:null},root=new Element('root');
 f.panel.mount(root,state,()=>{});await flush();const retry=flatten(root).find(x=>x.tag==='button');assert.ok(retry);retry.onclick();await flush();assert.equal(attempts,2);assert.equal(flatten(root).filter(x=>x.tag==='input').length,2);
});
test('empty agents get linking guidance and no participation controls',async()=>{
 const f=setup({data:{ok:true,numbers:[]}}),root=new Element('root');f.panel.mount(root,{agentId:'new',rows:null,promise:null},()=>{});await flush();assert.equal(flatten(root).filter(x=>x.tag==='input').length,0);assert.ok(flatten(root).some(x=>x.textContent?.includes('ainda não tem números vinculados')));
});
