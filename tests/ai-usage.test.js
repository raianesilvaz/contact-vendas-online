import test from 'node:test';
import assert from 'node:assert/strict';
import {usageRecord} from '../worker/ai-usage.js';
const response={id:'resp-test',model:'gpt-6-luna',service_tier:'default',usage:{input_tokens:1000,input_tokens_details:{cached_tokens:200},output_tokens:100}};
test('uses separate input, cached input and output prices',()=>{
 const r=usageRecord(response,'classifier');assert.equal(r.cost_usd,0.000132);assert.equal(r.kind,'classifier');assert.equal(r.cached_tokens,200);
 assert.deepEqual(Object.keys(r).sort(),['response_id','model','kind','input_tokens','cached_tokens','output_tokens','cost_usd','price_date'].sort());
});
test('unknown models, nonstandard tiers and long context are not priced as zero',()=>{
 for(const extra of [{model:'unknown-model'},{service_tier:'priority'},{usage:{input_tokens:130000,output_tokens:100}}])assert.equal(usageRecord({...response,...extra},'reply').cost_usd,null);
});
test('missing usage and invalid counters are not invented',()=>{
 assert.equal(usageRecord({id:'resp'},'reply'),null);
 assert.equal(usageRecord({...response,usage:{input_tokens:-1,output_tokens:100}},'reply'),null);
 assert.equal(usageRecord({...response,usage:{input_tokens:1,output_tokens:2,input_tokens_details:{cached_tokens:3}}},'reply'),null);
});
