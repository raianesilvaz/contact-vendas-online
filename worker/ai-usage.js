// Standard text pricing checked 2026-12-03. Unknown models/tiers remain unpriced.
const rates = {
 'gpt-6-luna':[0.10,0.01,0.50], 'gpt-6.1-terra':[1,0.05,5],
 'gpt-6.1-sol':[2,0.10,10], 'gpt-6.2-sol':[2,0.10,10],
 'gpt-6-astra':[10,1,50], 'gpt-6.2-astra':[8,0.40,40],
 'gpt-4.1-mini':[0.40,0.10,1.60], 'gpt-4.1':[2,0.50,8],
 'gpt-4o-mini':[0.15,0.075,0.60], 'gpt-4o':[2.50,1.25,10]
};
export function usageRecord(data, kind) {
 const u=data.usage;
 if (!data.id || !u || !Number.isSafeInteger(u.input_tokens) || !Number.isSafeInteger(u.output_tokens) || u.input_tokens<0 || u.output_tokens<0) return null;
 const cached=u.input_tokens_details?.cached_tokens || 0;
 if (!Number.isSafeInteger(cached) || cached<0 || cached>u.input_tokens) return null;
 const rate=rates[data.model];
 // Conservatively omit long-context and nonstandard pricing in this first version.
 const priced=!!rate && u.input_tokens<=128000 && (!data.service_tier || ['default','standard'].includes(data.service_tier));
 return {response_id:data.id,model:data.model || 'unknown',kind,input_tokens:u.input_tokens,cached_tokens:cached,output_tokens:u.output_tokens,
   cost_usd:priced?((u.input_tokens-cached)*rate[0]+cached*rate[1]+u.output_tokens*rate[2])/1e6:null,
   price_date:priced?'2026-12-03':null};
}
