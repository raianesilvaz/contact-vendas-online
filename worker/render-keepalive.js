import {RENDER_EVOLUTION_URL} from './evolution-servers.js';

// O Render free desliga ~15 min após a última chamada e leva mais de 1 min para voltar, o que derrubava
// a primeira cobrança depois de cada pausa. Uma chamada a cada 10 min mantém a Evolution acordada.
// Horário: cobrança automática (seg–sáb, 09h–21h de Brasília) com 10 min de folga antes e depois.
// Só nesse horário, porque o plano free tem limite de horas por mês. Se o horário do agente mudar, ajustar aqui.
const START=8*60+50, END=21*60+10;

export function shouldKeepRenderAwake(time){
  const local=new Date(time-3*3600000); // Brasília, UTC-3 sem horário de verão
  const minutes=local.getUTCHours()*60+local.getUTCMinutes();
  return local.getUTCDay()!==0&&minutes>=START&&minutes<=END&&minutes%10===0;
}

// Página inicial da Evolution: não usa chave e não mexe nos números.
export async function keepRenderAwake(time,fetchApi=fetch){
  if(!shouldKeepRenderAwake(time))return false;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),120000);
  try{
    const response=await fetchApi(RENDER_EVOLUTION_URL+'/',{redirect:'manual',signal:controller.signal});
    await response.body?.cancel();
    if(!response.ok)throw Error('http_'+response.status);
    return true;
  }finally{clearTimeout(timer)}
}
