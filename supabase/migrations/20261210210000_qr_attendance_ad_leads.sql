-- Números por QR (VPS de vendas): quem chega por anúncio do Facebook/Instagram traz os dados do anúncio
-- na primeira mensagem (contextInfo.externalAdReply). A fila passa a devolver from_ad e ad, no mesmo
-- formato do número oficial (headline, body, sourceType, sourceUrl, sourceId), para o selo "Anúncio" e o cartão.

create or replace function contact_attendance.ad_info(p_context jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_context->'externalAdReply') = 'object'
      and (p_context#>>'{externalAdReply,sourceType}' in ('ad', 'post')
           or p_context->>'entryPointConversionSource' like 'ctwa%'
           or p_context->>'conversionSource' = 'FB_Ads')
    then jsonb_strip_nulls(jsonb_build_object(
      'headline', left(nullif(btrim(p_context#>>'{externalAdReply,title}'), ''), 200),
      'body', left(nullif(btrim(p_context#>>'{externalAdReply,body}'), ''), 600),
      'sourceType', left(coalesce(p_context#>>'{externalAdReply,sourceType}', 'ad'), 20),
      'sourceUrl', case when p_context#>>'{externalAdReply,sourceUrl}' ~ '^https://' then left(p_context#>>'{externalAdReply,sourceUrl}', 500) end,
      'sourceId', left(p_context#>>'{externalAdReply,sourceId}', 40),
      'sourceApp', left(p_context#>>'{externalAdReply,sourceApp}', 20)))
  end
$$;
revoke all on function contact_attendance.ad_info(jsonb) from public, anon, authenticated;

do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.contact_attendance_queue_snapshot(uuid)'::regprocedure);
  if position('contact_attendance.ad_info' in v_def) = 0 then
    v_def := replace(v_def, $a$@s[.]whatsapp[.]net$'))[1] phone$a$,
      $a$@s[.]whatsapp[.]net$'))[1] phone,
   (array_agg(contact_attendance.ad_info(m."contextInfo") order by l.message_at,l.message_id) filter(where m.key->>'fromMe'='false' and contact_attendance.ad_info(m."contextInfo") is not null))[1] ad$a$);
    v_def := replace(v_def, $a$'full',c.id is not distinct from p_cycle_id,$a$,
      $a$'from_ad',meta.ad is not null,'ad',meta.ad,
 'full',c.id is not distinct from p_cycle_id,$a$);
    if position('[1] ad' in v_def) = 0 or position('''from_ad''' in v_def) = 0 then
      raise exception 'contact_attendance_queue_snapshot: trecho não encontrado';
    end if;
    execute v_def;
  end if;
end $$;
