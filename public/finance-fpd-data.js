/* Financial import adapter. Kept separate from the FPD collection workspace. */
(function(root){
  function isoDate(value, label){
    if(value==null||String(value).trim()==='')return null;
    let parts;
    if(value instanceof Date){
      if(!Number.isFinite(value.getTime()))throw Error(`${label}: data inválida.`);
      parts=[value.getUTCFullYear(),value.getUTCMonth()+1,value.getUTCDate()];
    }else if(typeof value==='number'){
      if(value<1||value>100000)throw Error(`${label}: data inválida.`);
      const d=new Date(Date.UTC(1899,11,30)+Math.floor(value)*86400000);
      parts=[d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate()];
    }else{
      const s=String(value).trim();let m=s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if(m)parts=[+m[3],+m[2],+m[1]];
      else {m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);if(m)parts=[+m[1],+m[2],+m[3]];}
    }
    if(!parts)throw Error(`${label}: use uma data completa válida.`);
    const [y,m,d]=parts,check=new Date(Date.UTC(y,m-1,d));
    if(y<1990||y>2100||check.getUTCFullYear()!==y||check.getUTCMonth()+1!==m||check.getUTCDate()!==d)throw Error(`${label}: data inválida.`);
    return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  function parse(grid){
    const norm=root.contactFpdData.normalize;
    const h=grid.findIndex(row=>row.some(v=>norm(v)==='NUMCONTRATO'));
    if(h<0)throw Error('Coluna NUM_CONTRATO não encontrada.');
    const headers=grid[h].map(norm);
    for(const field of ['NUM_FATURA','DAT_VENCIMENTO','DAT_PAGAMENTO','DSC_SITUACAO_COBRANCA']){
      if(!headers.includes(norm(field)))throw Error(`Coluna ${field} não encontrada.`);
    }
    // Reuse the existing validated contract/invoice/day parser; normalize dates first.
    const copy=grid.map(row=>row.slice());
    for(let i=h+1;i<copy.length;i++){
      if(!copy[i].some(v=>String(v??'').trim()))continue;
      for(const field of ['DAT_VENCIMENTO','DAT_PAGAMENTO']){
        const j=headers.indexOf(norm(field));
        copy[i][j]=isoDate(copy[i][j],`Linha ${i+1}, ${field}`)||'';
      }
    }
    const seen=new Set();
    return root.contactFpdData.parse(copy).map(r=>{
      if(!/^\d+$/.test(r.contract_number))throw Error('NUM_CONTRATO deve conter somente números.');
      const contract=r.contract_number.replace(/^0+(?=\d)/,'');
      const key=`${contract}:${r.invoice_no}`;
      if(seen.has(key))throw Error(`Contrato ${contract}, fatura ${r.invoice_no} duplicados.`);
      seen.add(key);
      return {contract_number:contract,invoice_no:r.invoice_no,due_date:r.due_date_text||null,
        payment_date:r.payment_date_text||null,collection_situation:r.collection_situation,
        days_open:r.days_open,follow_up:r.follow_up};
    });
  }
  root.contactFinanceFpd={parse,isoDate};
})(typeof window==='undefined'?globalThis:window);
