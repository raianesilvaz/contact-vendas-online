const personalFields = [['nome completo','NOME COMPLETO:'],['data de nascimento','Data de nascimento:'],['CPF válido','CPF:'],['nome da mãe','Nome da mãe:'],['e-mail','Email:'],['segundo telefone','Segundo número de contato:']];
const names = {'nome completo':'o seu nome completo','data de nascimento':'a sua data de nascimento','CPF válido':'o seu CPF','nome da mãe':'o nome da sua mãe','e-mail':'o seu e-mail','segundo telefone':'o seu segundo telefone','CEP':'o CEP','número do endereço':'o número da casa','cidade':'a sua cidade','plano':'o plano que você escolheu','vencimento':'o dia de vencimento','opção de débito automático':'se você quer ativar o débito automático'};
const join = values => values.length < 2 ? values[0] : values.slice(0,-1).join(', ')+' e '+values.at(-1);
export function missingFieldsMessage(missing, config, messages, details) {
 const outgoing=(messages||[]).filter(m=>m.direction==='out').map(m=>String(m.body||''));
 const alreadyAsked=outgoing.some(body=>/análise de crédito.*(?:dados|precisar)|(?:nome completo|data de nascimento|nome da mãe|segundo número de contato)\s*:/i.test(body)||/(?:falt[ao]m?|preciso|manda|envi[ae]|conf[ie]r).*(?:CPF|nascimento|nome completo|nome da mãe|segundo (?:telefone|número)|e-mail)/i.test(body));
 const personal=personalFields.filter(([key])=>missing.includes(key)).map(([,label])=>label);
 const invalidCpf=missing.includes('CPF válido')&&Boolean(details?.cpf);
 if(invalidCpf&&missing.length<=2){
   const other=missing.filter(key=>key!=='CPF válido');
   return 'O CPF não passou na validação. Pode conferir os números e me enviar de novo? 😊'+(other.length?' Também preciso que você me envie '+join(other.map(key=>names[key]||key))+'.':'');
 }
 if(personal.length&&!alreadyAsked){
   const lines=String(config.prompt||'').split(/\r?\n/);
   const start=lines.findIndex(line=>/para fazer a sua análise de crédito vou precisar desses dados/i.test(line));
   const heading=start>=0?lines[start].trim().replace(/^["“]|["”]$/g,''):'✨ Para fazer a sua análise de crédito vou precisar desses dados: ✨';
   const other=missing.filter(key=>!personalFields.some(([field])=>field===key));
   return heading+'\n\n'+[...personal,...other.map(key=>key+':')].join('\n');
 }
 if(missing.length<=2){
   const list=join(missing.map(key=>names[key]||key));
   const candidates=[`Ops, ainda ${missing.length===1?'falta':'faltam'} ${list}. Pode me mandar, por favor? 😊`,`Só preciso que você me envie ${list} para continuar 😊`,`Me manda ${list}, por favor? Aí seguimos com o seu pedido 😊`];
   // Rotate gently, without relying on randomness or repeating the same opening.
   const last=outgoing.at(-1)||'';
   return candidates[last.startsWith('Ops,')?1:last.startsWith('Só preciso')?2:0];
 }
 return 'Para continuar, ainda preciso destes dados 😊\n\n'+missing.map(key=>personalFields.find(([field])=>field===key)?.[1]||key+':').join('\n');
}
