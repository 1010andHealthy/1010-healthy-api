-- Fourth migration, reviewed cutover only. Existing rows are untouched.
-- Keep old names for download-only calls. Checked requests must use the confirmation API.
begin;
CREATE OR REPLACE FUNCTION public.submit_ebook_lead(p_first_name text, p_email text, p_last_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_email_consent boolean DEFAULT false, p_utm_source text DEFAULT NULL::text, p_utm_medium text DEFAULT NULL::text, p_utm_campaign text DEFAULT NULL::text, p_utm_content text DEFAULT NULL::text, p_landing_page text DEFAULT NULL::text, p_referrer text DEFAULT NULL::text, p_first_visit text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_person_id    uuid;
  v_is_new       boolean := false;
  v_is_duplicate boolean := false;
  v_email_clean  text    := lower(trim(p_email));
  v_source       text    := COALESCE(NULLIF(trim(p_utm_source),''), 'direct');
  v_source_detail text   := 'Website eBook Form — /ebook';
  v_campaign_label text  := '4 Hormones Sabotaging Your Weight Loss — eBook';
BEGIN
  IF v_email_clean IS NULL OR v_email_clean = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'email_required');
  END IF;

  IF p_email_consent IS TRUE THEN
    RETURN jsonb_build_object('success',false,'error','confirmation_required');
  END IF;
  p_landing_page:=nullif(split_part(split_part(p_landing_page,'?',1),'#',1),'');
  p_referrer:=nullif(split_part(split_part(p_referrer,'?',1),'#',1),'');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_email_clean,0));
  SELECT id INTO v_person_id FROM public.persons WHERE email = v_email_clean LIMIT 1;

  IF v_person_id IS NULL THEN
    v_is_new := true;
    INSERT INTO public.persons (
      first_name, last_name, email, phone,
      original_source, original_source_detail, original_campaign, original_entry_point,
      most_recent_source, most_recent_campaign, most_recent_interaction_at,
      email_marketing_consent, email_consent_source, email_consent_at,
      lead_magnet_4_hormones, created_at, updated_at
    ) VALUES (
      p_first_name, p_last_name, v_email_clean, NULLIF(trim(p_phone),''),
      v_source, v_source_detail, v_campaign_label, COALESCE(p_landing_page, '/ebook'),
      v_source, v_campaign_label, now(),
      false, NULL, NULL, true, now(), now()
    )
    RETURNING id INTO v_person_id;
  ELSE
    UPDATE public.persons SET
      first_name  = COALESCE(NULLIF(first_name,''), p_first_name),
      last_name   = COALESCE(last_name, p_last_name),
      phone       = COALESCE(NULLIF(phone,''), NULLIF(trim(p_phone),'')),
      lead_magnet_4_hormones = true,
      most_recent_source         = v_source,
      most_recent_campaign       = v_campaign_label,
      most_recent_interaction_at = now(),
      updated_at = now()
    WHERE id = v_person_id;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.ebook_downloads
    WHERE person_id = v_person_id AND ebook_key = '4_hormones'
  ) INTO v_is_duplicate;

  INSERT INTO public.ebook_downloads (
    person_id, ebook_key, is_duplicate,
    utm_source, utm_medium, utm_campaign, utm_content,
    landing_page, referrer, downloaded_at
  ) VALUES (
    v_person_id, '4_hormones', v_is_duplicate,
    p_utm_source, p_utm_medium, p_utm_campaign, p_utm_content,
    p_landing_page, p_referrer, now()
  );

  RETURN jsonb_build_object(
    'success', true, 'person_id', v_person_id,
    'is_new', v_is_new, 'is_duplicate', v_is_duplicate
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'error', 'resource_save_failed');
END;
$function$
;
revoke all on function public.submit_ebook_lead(text,text,text,text,boolean,text,text,text,text,text,text,text) from public;
grant execute on function public.submit_ebook_lead(text,text,text,text,boolean,text,text,text,text,text,text,text) to anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.submit_electrolyte_lead(p_first_name text, p_email text, p_last_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_email_consent boolean DEFAULT false, p_utm_source text DEFAULT NULL::text, p_utm_medium text DEFAULT NULL::text, p_utm_campaign text DEFAULT NULL::text, p_utm_content text DEFAULT NULL::text, p_landing_page text DEFAULT NULL::text, p_referrer text DEFAULT NULL::text, p_first_visit text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_person_id    uuid;
  v_is_new       boolean := false;
  v_is_duplicate boolean := false;
  v_email_clean  text    := lower(trim(p_email));
  v_source       text    := COALESCE(NULLIF(trim(p_utm_source),''), 'direct');
  v_source_detail text   := 'Website Guide Form — /electrolytes';
  v_campaign_label text  := 'Electrolytes Guide — Essential Minerals for Optimal Health';
BEGIN
  IF v_email_clean IS NULL OR v_email_clean = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'email_required');
  END IF;

  IF p_email_consent IS TRUE THEN
    RETURN jsonb_build_object('success',false,'error','confirmation_required');
  END IF;
  p_landing_page:=nullif(split_part(split_part(p_landing_page,'?',1),'#',1),'');
  p_referrer:=nullif(split_part(split_part(p_referrer,'?',1),'#',1),'');
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_email_clean,0));
  SELECT id INTO v_person_id FROM public.persons WHERE email = v_email_clean LIMIT 1;

  IF v_person_id IS NULL THEN
    v_is_new := true;
    INSERT INTO public.persons (
      first_name, last_name, email, phone,
      original_source, original_source_detail, original_campaign, original_entry_point,
      most_recent_source, most_recent_campaign, most_recent_interaction_at,
      email_marketing_consent, email_consent_source, email_consent_at,
      lead_magnet_electrolytes, created_at, updated_at
    ) VALUES (
      p_first_name, p_last_name, v_email_clean, NULLIF(trim(p_phone),''),
      v_source, v_source_detail, v_campaign_label, COALESCE(p_landing_page, '/electrolytes'),
      v_source, v_campaign_label, now(),
      false, NULL, NULL, true, now(), now()
    )
    RETURNING id INTO v_person_id;
  ELSE
    UPDATE public.persons SET
      first_name  = COALESCE(NULLIF(first_name,''), p_first_name),
      last_name   = COALESCE(last_name, p_last_name),
      phone       = COALESCE(NULLIF(phone,''), NULLIF(trim(p_phone),'')),
      lead_magnet_electrolytes = true,
      most_recent_source         = v_source,
      most_recent_campaign       = v_campaign_label,
      most_recent_interaction_at = now(),
      updated_at = now()
    WHERE id = v_person_id;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM public.ebook_downloads
    WHERE person_id = v_person_id AND ebook_key = 'electrolytes_guide'
  ) INTO v_is_duplicate;

  INSERT INTO public.ebook_downloads (
    person_id, ebook_key, is_duplicate,
    utm_source, utm_medium, utm_campaign, utm_content,
    landing_page, referrer, downloaded_at
  ) VALUES (
    v_person_id, 'electrolytes_guide', v_is_duplicate,
    p_utm_source, p_utm_medium, p_utm_campaign, p_utm_content,
    p_landing_page, p_referrer, now()
  );

  RETURN jsonb_build_object(
    'success', true, 'person_id', v_person_id,
    'is_new', v_is_new, 'is_duplicate', v_is_duplicate
  );
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('success', false, 'error', 'resource_save_failed');
END;
$function$
;
revoke all on function public.submit_electrolyte_lead(text,text,text,text,boolean,text,text,text,text,text,text,text) from public;
grant execute on function public.submit_electrolyte_lead(text,text,text,text,boolean,text,text,text,text,text,text,text) to anon,authenticated,service_role;
commit;

