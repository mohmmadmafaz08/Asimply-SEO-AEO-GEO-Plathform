-- M4.7 corrections (review of da92ddc / 241146c), before M4.7c:
--
--   * Evidence levels move to the server. The level of a finding is derived from its rule, its attribution and the
--     observation count recorded in its evidence, and every list, filter and facet uses that one derivation, so a
--     level filter covers the whole result set (not only the page the browser holds). "Confirmed" now means seen on
--     two checks at least 30 seconds apart (as the worker's own finding text says): a rule that can be confirmed is
--     "observed" unless its evidence records the required observations; missing or malformed evidence never
--     confirms. Single-response availability rules are "observed".
--   * audit_finding_facets counts each dimension under every other filter (disjunctive facets), so a filter rail can
--     show what selecting another value would give; total still applies every filter. Adds by_evidence_level.
--   * Structured-data types: a maintained allowlist of schema.org type names replaces the naming-pattern check.
--     Unrecognized names are not shown at all; only their number is (structured_data_types_unrecognized).
--   * Hreflang: language codes checked as the extractor checks them, each masked href capped at 300 characters,
--     audit_page returns at most 50 alternates with the stored total and the number of invalid declarations.

-- ---------------------------------------------------------------------------
-- Evidence levels
-- ---------------------------------------------------------------------------

-- One row per rule shown by the dashboard (the 38 site-run rules and the homepage-only rule). observations_required
-- is set exactly for the rules that can be confirmed: they are "confirmed" only with that many recorded observations.
create table audit_internal.rule_levels (
  rule_id text primary key check (rule_id ~ '^[a-z0-9_.-]{1,80}$'),
  level text not null check (level in ('confirmed', 'observed', 'advisory')),
  observations_required smallint check (observations_required = 2),
  check ((level = 'confirmed') = (observations_required is not null))
);
alter table audit_internal.rule_levels enable row level security;
create policy rule_levels_read on audit_internal.rule_levels for select to authenticated using (true);
revoke all on audit_internal.rule_levels from public, anon, authenticated;
grant select (rule_id, level, observations_required) on audit_internal.rule_levels to authenticated;
grant select on audit_internal.rule_levels to service_role;

insert into audit_internal.rule_levels (rule_id, level, observations_required) values
  ('availability.not_found', 'observed', null),
  ('availability.access_restricted', 'observed', null),
  ('availability.rate_limited', 'observed', null),
  ('availability.server_error', 'observed', null),
  ('availability.http_error', 'observed', null),
  ('availability.fetch_failed', 'observed', null),
  ('availability.redirect_chain', 'observed', null),
  ('availability.redirect_loop', 'observed', null),
  ('metadata.title.missing', 'observed', null),
  ('metadata.title.long', 'advisory', null),
  ('metadata.title.short', 'advisory', null),
  ('metadata.description.missing', 'observed', null),
  ('metadata.description.long', 'advisory', null),
  ('metadata.description.short', 'advisory', null),
  ('headings.h1.missing', 'observed', null),
  ('headings.h1.multiple', 'observed', null),
  ('headings.level_skipped', 'observed', null),
  ('canonical.missing', 'observed', null),
  ('canonical.multiple', 'observed', null),
  ('canonical.invalid', 'observed', null),
  ('canonical.points_elsewhere', 'observed', null),
  ('structured_data.parse_error', 'observed', null),
  ('content.thin', 'advisory', null),
  ('indexability.noindex_in_sitemap', 'observed', null),
  ('links.internal.none', 'observed', null),
  ('metadata.title.duplicate', 'observed', null),
  ('metadata.description.duplicate', 'observed', null),
  ('content.duplicate', 'observed', null),
  ('content.near_duplicate', 'advisory', null),
  ('links.internal.broken', 'confirmed', 2),
  ('links.internal.redirects_to_broken', 'confirmed', 2),
  ('links.internal.redirected', 'observed', null),
  ('links.internal.to_unavailable_page', 'observed', null),
  ('indexability.blocked_by_robots_but_linked', 'observed', null),
  ('canonical.points_to_non_200', 'confirmed', 2),
  ('international.hreflang_invalid', 'observed', null),
  ('international.hreflang_target_unavailable', 'confirmed', 2),
  ('international.hreflang_missing_return_link', 'observed', null),
  ('links.orphan_in_sitemap', 'advisory', null);

-- limitation: not attributed to the website (what the analysis could not assess). unrated: a rule without a row.
-- The observation count is read from the masked evidence (numbers and plain keys are kept by mask_jsonb); anything
-- but a JSON number counts as no observation.
create function audit_internal.evidence_level(p_attribution text, p_level text, p_required smallint, p_evidence jsonb)
returns text
language sql
immutable
parallel safe
as $$
  select case
    when p_attribution is distinct from 'website' then 'limitation'
    when p_level is null then 'unrated'
    when p_required is not null and coalesce(case when jsonb_typeof(p_evidence -> 'observations') = 'number'
      then (p_evidence ->> 'observations')::numeric end, 0) < p_required then 'observed'
    else p_level end;
$$;
revoke all on function audit_internal.evidence_level(text, text, smallint, jsonb) from public, anon;
grant execute on function audit_internal.evidence_level(text, text, smallint, jsonb) to authenticated, service_role;

alter type audit_internal.finding_query add attribute evidence_levels text[];

create or replace function audit_internal.finding_query(p_filters jsonb)
returns audit_internal.finding_query
language plpgsql
immutable
set search_path = ''
as $$
declare
  filters jsonb := audit_internal.filters(p_filters,
    array['severity', 'category', 'attribution', 'rule', 'origin', 'scope', 'page_id', 'affects_page_id', 'q', 'evidence']);
  result audit_internal.finding_query;
begin
  result.severities := audit_internal.text_list(filters, 'severity', array['critical', 'high', 'medium', 'low']);
  result.categories := audit_internal.text_list(filters, 'category', array['availability', 'metadata', 'headings', 'links',
    'content', 'indexability', 'canonical', 'structured_data', 'international']);
  result.attributions := audit_internal.text_list(filters, 'attribution', array['website', 'provider', 'crawler_policy', 'unknown']);
  result.rules := audit_internal.text_list(filters, 'rule', null, '^[a-z0-9_.-]{1,80}$');
  result.origin := audit_internal.one_of(filters, 'origin', array['page_rule', 'site_rule']);
  result.scope := audit_internal.one_of(filters, 'scope', array['page', 'site']);
  result.page_id := audit_internal.uuid_param(filters, 'page_id');
  result.affects := audit_internal.uuid_param(filters, 'affects_page_id');
  result.pattern := audit_internal.search_pattern(filters);
  result.evidence_levels := audit_internal.text_list(filters, 'evidence', array['confirmed', 'observed', 'advisory', 'limitation', 'unrated']);
  result.normalized := concat_ws('|', array_to_string(result.severities, ','), array_to_string(result.categories, ','),
    array_to_string(result.attributions, ','), array_to_string(result.rules, ','), result.origin, result.scope,
    result.page_id::text, result.affects::text, result.pattern, 'evidence=' || array_to_string(result.evidence_levels, ','));
  return result;
end;
$$;

-- Rows of the run matching the filters other than the five facet dimensions and the evidence level (scope, page,
-- affected page, search), with their evidence level. Callers apply the dimension filters, so the facets can count
-- each dimension under the others.
drop function audit_internal.matching_findings(uuid, text[], text[], text[], text[], text, text, uuid, uuid, text);
create function audit_internal.finding_rows(p_run_id uuid, p_scope text, p_page_id uuid, p_affects uuid, p_pattern text)
returns table (id uuid, severity text, severity_rank smallint, category text, attribution text, origin text, rule_id text,
  title text, page_id uuid, evidence_level text)
language sql
stable
as $$
  select finding.id, finding.severity, finding.severity_rank, finding.category, finding.attribution, finding.origin,
    finding.rule_id, finding.title, finding.page_id,
    audit_internal.evidence_level(finding.attribution, rule.level, rule.observations_required, finding.evidence_display)
  from public.analysis_findings as finding
  left join audit_internal.rule_levels as rule on rule.rule_id = finding.rule_id
  where finding.run_id = p_run_id
    and (p_scope is null or finding.scope = p_scope)
    and (p_page_id is null or finding.page_id = p_page_id)
    and (p_affects is null or finding.id in (select affected.finding_id from public.analysis_finding_pages as affected
                                             where affected.page_id = p_affects))
    -- Search: title, rule id, or the masked URL of the finding's page or of a page it lists (never the original).
    and (p_pattern is null or finding.title ilike p_pattern or finding.rule_id ilike p_pattern
         or finding.page_id = any (array(select page.id from public.analysis_pages as page
                                         where page.run_id = p_run_id and page.url_display ilike p_pattern))
         or finding.id in (select affected.finding_id from public.analysis_finding_pages as affected
                           where affected.page_id = any (array(select page.id from public.analysis_pages as page
                                                               where page.run_id = p_run_id and page.url_display ilike p_pattern))));
$$;
revoke all on function audit_internal.finding_rows(uuid, text, uuid, uuid, text) from public, anon;
grant execute on function audit_internal.finding_rows(uuid, text, uuid, uuid, text) to authenticated, service_role;

-- Every filter applied (the list and the facet total).
create function audit_internal.matching_findings(p_run_id uuid, q audit_internal.finding_query)
returns table (id uuid, severity text, severity_rank smallint, category text, attribution text, origin text, rule_id text,
  title text, page_id uuid, evidence_level text)
language sql
stable
as $$
  select row.* from audit_internal.finding_rows(p_run_id, q.scope, q.page_id, q.affects, q.pattern) as row
  where (q.severities is null or row.severity = any (q.severities))
    and (q.categories is null or row.category = any (q.categories))
    and (q.attributions is null or row.attribution = any (q.attributions))
    and (q.rules is null or row.rule_id = any (q.rules))
    and (q.origin is null or row.origin = q.origin)
    and (q.evidence_levels is null or row.evidence_level = any (q.evidence_levels));
$$;
revoke all on function audit_internal.matching_findings(uuid, audit_internal.finding_query) from public, anon;
grant execute on function audit_internal.matching_findings(uuid, audit_internal.finding_query) to authenticated, service_role;

create or replace function public.audit_finding_facets(p_project_id uuid, p_run_id uuid, p_filters jsonb default '{}')
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  q audit_internal.finding_query := audit_internal.finding_query(p_filters);
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- One pass over the rows matching the non-dimension filters, with one flag per dimension filter. Each by_* counts
  -- the rows matching every other dimension (its own filter ignored); total requires all of them.
  return (
    with flagged as materialized (
      select row.severity, row.category, row.attribution, row.origin, row.rule_id, row.evidence_level,
        (q.severities is null or row.severity = any (q.severities)) as m_severity,
        (q.categories is null or row.category = any (q.categories)) as m_category,
        (q.attributions is null or row.attribution = any (q.attributions)) as m_attribution,
        (q.origin is null or row.origin = q.origin) as m_origin,
        (q.rules is null or row.rule_id = any (q.rules)) as m_rule,
        (q.evidence_levels is null or row.evidence_level = any (q.evidence_levels)) as m_evidence
      from audit_internal.finding_rows(p_run_id, q.scope, q.page_id, q.affects, q.pattern) as row
    )
    select jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row),
      'total', (select count(*) from flagged where m_severity and m_category and m_attribution and m_origin and m_rule and m_evidence),
      'by_severity', coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) as n from flagged
        where m_category and m_attribution and m_origin and m_rule and m_evidence group by 1) as d), '{}'),
      'by_category', coalesce((select jsonb_object_agg(category, n) from (select category, count(*) as n from flagged
        where m_severity and m_attribution and m_origin and m_rule and m_evidence group by 1) as d), '{}'),
      'by_attribution', coalesce((select jsonb_object_agg(attribution, n) from (select attribution, count(*) as n from flagged
        where m_severity and m_category and m_origin and m_rule and m_evidence group by 1) as d), '{}'),
      'by_origin', coalesce((select jsonb_object_agg(origin, n) from (select origin, count(*) as n from flagged
        where m_severity and m_category and m_attribution and m_rule and m_evidence group by 1) as d), '{}'),
      'by_rule', coalesce((select jsonb_object_agg(rule_id, n) from (select rule_id, count(*) as n from flagged
        where m_severity and m_category and m_attribution and m_origin and m_evidence group by 1) as d), '{}'),
      'by_evidence_level', coalesce((select jsonb_object_agg(evidence_level, n) from (select evidence_level, count(*) as n from flagged
        where m_severity and m_category and m_attribution and m_origin and m_rule group by 1) as d), '{}'))
  );
end;
$$;

create or replace function public.audit_findings(
  p_project_id uuid, p_run_id uuid, p_filters jsonb default '{}', p_sort text default 'severity',
  p_cursor text default null, p_limit integer default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  q audit_internal.finding_query := audit_internal.finding_query(p_filters);
  page_size integer := audit_internal.page_limit(p_limit);
  sort text := coalesce(p_sort, 'severity');
  binding text;
  anchor_id uuid;
  result jsonb;
begin
  if sort not in ('severity', 'title') then
    perform audit_internal.fail('INVALID_SORT', 'sort must be severity or title');
  end if;
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  binding := audit_internal.binding(array['findings', p_project_id::text, p_run_id::text, q.normalized, sort]);
  anchor_id := audit_internal.uuid_anchor(audit_internal.cursor_anchor(p_cursor, 'findings', binding));
  -- One sort tuple (k1, k2, k3, id) serves both ORDER BY and the keyset comparison (every key NOT NULL).
  with matched as materialized (
    select finding.id, finding.evidence_level,
      case when sort = 'severity' then finding.severity_rank else 0 end as k1, finding.title as k2,
      case when sort = 'title' then finding.severity_rank else 0 end as k3
    from audit_internal.matching_findings(p_run_id, q) as finding
  ), anchor_row as (
    select k1, k2, k3, id from matched where anchor_id is not null and id = anchor_id
  ), numbered as (
    select matched.*, row_number() over (order by k1 nulls last, k2 nulls last, k3 nulls last, id) as position
    from matched
    where anchor_id is null or (k1, k2, k3, id) > (select a.k1, a.k2, a.k3, a.id from anchor_row as a)
    order by k1 nulls last, k2 nulls last, k3 nulls last, id
    limit page_size + 1
  )
  select jsonb_build_object(
    'status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'limit', page_size,
    'anchor_found', anchor_id is null or exists (select 1 from anchor_row),
    'total', (select count(*) from matched),
    'returned', (select count(*) from numbered where position <= page_size),
    'has_more', (select count(*) from numbered) > page_size,
    'next_cursor', case when (select count(*) from numbered) > page_size then audit_internal.cursor_encode('findings', binding,
      (select id::text from numbered where position = page_size)) end,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', finding.id, 'rule_id', finding.rule_id, 'rule_version', finding.rule_version, 'category', finding.category,
        'severity', finding.severity, 'title', finding.title, 'description', finding.description_display,
        'recommendation', finding.recommendation_display, 'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
        'evidence_level', numbered.evidence_level,
        'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', page.url_display,
          'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched')) end,
        'affected_pages', (select count(*) from public.analysis_finding_pages as affected where affected.finding_id = finding.id),
        'detected_at', finding.created_at) order by numbered.position)
      from numbered join public.analysis_findings as finding on finding.id = numbered.id
      left join public.analysis_pages as page on page.id = finding.page_id
      where numbered.position <= page_size), '[]'::jsonb))
  into result;
  if not (result ->> 'anchor_found')::boolean then
    perform audit_internal.fail('INVALID_CURSOR', 'the cursor row is no longer in this result');
  end if;
  return result - 'anchor_found';
end;
$$;

create or replace function public.audit_finding(p_project_id uuid, p_run_id uuid, p_finding_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  item jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select jsonb_build_object('id', finding.id, 'rule_id', finding.rule_id, 'rule_version', finding.rule_version,
      'category', finding.category, 'severity', finding.severity, 'title', finding.title,
      'description', finding.description_display, 'recommendation', finding.recommendation_display,
      'attribution', finding.attribution, 'origin', finding.origin, 'scope', finding.scope,
      'evidence', finding.evidence_display, 'detected_at', finding.created_at,
      'evidence_level', audit_internal.evidence_level(finding.attribution, rule.level, rule.observations_required, finding.evidence_display),
      'page', case when page.id is null then null else jsonb_build_object('id', page.id, 'url', page.url_display,
        'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched')) end,
      'affected_pages', (select count(*) from public.analysis_finding_pages as affected where affected.finding_id = finding.id))
  into item
  from public.analysis_findings as finding
  left join public.analysis_pages as page on page.id = finding.page_id
  left join audit_internal.rule_levels as rule on rule.rule_id = finding.rule_id
  where finding.id = p_finding_id and finding.run_id = p_run_id;
  if item is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'finding', item);
end;
$$;

-- ---------------------------------------------------------------------------
-- Structured-data types: maintained allowlist (schema.org names), unrecognized names counted, never shown
-- ---------------------------------------------------------------------------

-- schema.org types commonly published for search features and site identity. Exact, case-sensitive names (the worker
-- stores the last segment of URL-form types: "https://schema.org/Product" is "Product"). Extend in a new migration
-- and recompute the display columns (alter column ... set expression).
create function audit_internal.recognized_structured_type(p_type text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_type = any ('{
    Thing,CreativeWork,Intangible,StructuredValue,Action,SearchAction,EntryPoint,ReadAction,BuyAction,OrderAction,
    WebSite,WebPage,AboutPage,ContactPage,FAQPage,QAPage,CollectionPage,ItemPage,SearchResultsPage,CheckoutPage,ProfilePage,
    MedicalWebPage,RealEstateListing,WebPageElement,SiteNavigationElement,WPHeader,WPFooter,WPSideBar,Table,
    BreadcrumbList,ListItem,ItemList,HowTo,HowToStep,HowToSection,HowToDirection,HowToTip,HowToSupply,HowToTool,
    Question,Answer,Comment,Article,NewsArticle,BlogPosting,LiveBlogPosting,TechArticle,Report,ScholarlyArticle,
    SocialMediaPosting,DiscussionForumPosting,AnalysisNewsArticle,OpinionNewsArticle,ReviewNewsArticle,Blog,
    Organization,Corporation,NGO,GovernmentOrganization,EducationalOrganization,CollegeOrUniversity,School,
    NewsMediaOrganization,Airline,OnlineBusiness,OnlineStore,MedicalOrganization,Hospital,Pharmacy,Physician,Dentist,
    LocalBusiness,Store,ProfessionalService,LegalService,Attorney,FinancialService,AccountingService,InsuranceAgency,
    RealEstateAgent,AutomotiveBusiness,AutoDealer,AutoRepair,HomeAndConstructionBusiness,GeneralContractor,Plumber,
    Electrician,HVACBusiness,RoofingContractor,HousePainter,Locksmith,MovingCompany,HealthAndBeautyBusiness,BeautySalon,
    DaySpa,HairSalon,NailSalon,MedicalBusiness,MedicalClinic,Optician,SportsActivityLocation,ExerciseGym,
    FoodEstablishment,Restaurant,CafeOrCoffeeShop,Bakery,BarOrPub,FastFoodRestaurant,LodgingBusiness,Hotel,Motel,
    BedAndBreakfast,Resort,VacationRental,Accommodation,TravelAgency,EmploymentAgency,ChildCare,AnimalShelter,
    EntertainmentBusiness,Library,Person,Brand,Service,Product,ProductGroup,ProductModel,IndividualProduct,Vehicle,Car,
    Offer,AggregateOffer,OfferCatalog,OfferShippingDetails,MerchantReturnPolicy,ShippingDeliveryTime,DefinedRegion,
    PriceSpecification,UnitPriceSpecification,MonetaryAmount,QuantitativeValue,PropertyValue,Review,EmployerReview,
    CriticReview,AggregateRating,EmployerAggregateRating,Rating,ClaimReview,Event,BusinessEvent,MusicEvent,SportsEvent,
    EducationEvent,Festival,TheaterEvent,ExhibitionEvent,Place,TouristAttraction,TouristTrip,Trip,Country,State,City,
    AdministrativeArea,PostalAddress,GeoCoordinates,GeoShape,ContactPoint,OpeningHoursSpecification,ImageObject,
    VideoObject,AudioObject,MediaObject,ImageGallery,MediaGallery,VideoGallery,Clip,BroadcastEvent,Recipe,
    NutritionInformation,Menu,MenuItem,MenuSection,Course,CourseInstance,JobPosting,Occupation,SoftwareApplication,
    MobileApplication,WebApplication,VideoGame,Game,Book,Movie,TVSeries,Episode,PodcastSeries,PodcastEpisode,
    CreativeWorkSeries,Periodical,PublicationIssue,MusicRecording,MusicAlbum,MusicGroup,MusicPlaylist,Dataset,
    DataDownload,DataCatalog,SpeakableSpecification,Language,Audience,Map,Collection,DefinedTerm,DefinedTermSet,
    MathSolver,LearningResource,Quiz,EducationalOccupationalCredential,Certification,MemberProgram,
    MemberProgramTier,LoyaltyProgram,Grant,WebContent
  }'::text[]);
$$;
revoke all on function audit_internal.recognized_structured_type(text) from public, anon, authenticated;
grant execute on function audit_internal.recognized_structured_type(text) to service_role;

create or replace function audit_internal.mask_structured_types(p_types text[])
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_types is null then null else array(
    select type_name from unnest(p_types) with ordinality as item(type_name, position)
    where position <= 50 and audit_internal.recognized_structured_type(type_name) order by position) end;
$$;

create function audit_internal.unrecognized_structured_types(p_types text[])
returns smallint
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when p_types is null then null else (select count(*)::smallint from unnest(p_types) with ordinality as item(type_name, position)
    where position <= 50 and not coalesce(audit_internal.recognized_structured_type(type_name), false)) end;
$$;
revoke all on function audit_internal.unrecognized_structured_types(text[]) from public, anon, authenticated;
grant execute on function audit_internal.unrecognized_structured_types(text[]) to service_role;

-- ---------------------------------------------------------------------------
-- Hreflang: codes as the extractor accepts them (head.ts), each href bounded
-- ---------------------------------------------------------------------------

create or replace function audit_internal.mask_hreflang(p_hreflang jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when jsonb_typeof(p_hreflang) = 'array' then coalesce((
    select jsonb_agg(jsonb_build_object(
        'hreflang', case when lower(alternate ->> 'hreflang') ~ '^(x-default|[a-z]{2,3}(-[a-z0-9]{2,8}){0,3})$'
          then lower(alternate ->> 'hreflang') else '***' end,
        'href', case when length(masked.href) > 300 then left(masked.href, 299) || '…' else masked.href end) order by position)
    from jsonb_array_elements(p_hreflang) with ordinality as item(alternate, position),
      lateral (select audit_internal.mask_url(alternate ->> 'href') as href) as masked
    where jsonb_typeof(alternate) = 'object' and position <= 200), '[]'::jsonb) end;
$$;

-- Recompute the stored projections with the new functions (ADR 0005: a changed masking function must recompute).
alter table public.analysis_pages
  alter column hreflang_display set expression as (audit_internal.mask_hreflang(hreflang)),
  alter column structured_data_types_display set expression as (audit_internal.mask_structured_types(structured_data_types));
alter table public.analysis_pages
  add column structured_data_types_unrecognized smallint
    generated always as (audit_internal.unrecognized_structured_types(structured_data_types)) stored;
grant select (structured_data_types_unrecognized) on public.analysis_pages to authenticated;

-- Page detail: at most 50 alternates, with the stored total and the declarations the extractor rejected.
create or replace function public.audit_page(p_project_id uuid, p_run_id uuid, p_page_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_custom_plan
as $$
declare
  run_row public.analysis_runs%rowtype;
  item jsonb;
begin
  select * into run_row from public.analysis_runs where id = p_run_id and project_id = p_project_id;
  if run_row.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select jsonb_build_object('id', page.id, 'url', page.url_display, 'final_url', page.final_url_display,
      'http_status', page.http_status, 'fetch_status', coalesce(page.fetch_status, 'fetched'), 'fetch_error_code', page.fetch_error_code,
      'failure_attribution', page.failure_attribution, 'title', page.title, 'meta_description', page.meta_description,
      'headings', page.headings, 'internal_link_count', page.internal_link_count, 'external_link_count', page.external_link_count,
      'word_count', page.word_count, 'word_count_source', page.content_stats ->> 'word_count_source',
      'canonical_url', page.canonical_url_display, 'canonical_kind', page.canonical_kind,
      'indexability', page.indexability, 'indexability_reasons', to_jsonb(page.indexability_reasons), 'h1_count', page.h1_count,
      'lang', page.lang, 'depth', page.depth, 'inlinks_internal', page.inlinks_internal, 'signal_status', page.signal_status,
      'in_sitemap', coalesce(crawl.in_sitemap, false), 'fetched_at', page.fetched_at,
      'redirect_chain', page.redirect_chain_display,
      'hreflang', case when page.hreflang_display is null then null else coalesce((select jsonb_agg(alternate order by position)
        from jsonb_array_elements(page.hreflang_display) with ordinality as item(alternate, position) where position <= 50), '[]'::jsonb) end,
      'hreflang_total', case when page.hreflang_display is null then null else jsonb_array_length(page.hreflang_display) end,
      'hreflang_invalid', case when jsonb_typeof(page.content_stats -> 'hreflang_invalid') = 'number'
        then (page.content_stats ->> 'hreflang_invalid')::integer end,
      'structured_data_types', to_jsonb(page.structured_data_types_display),
      'structured_data_types_unrecognized', page.structured_data_types_unrecognized,
      'truncated_fields', case when jsonb_typeof(page.content_stats -> 'truncated_fields') = 'array'
        then page.content_stats -> 'truncated_fields' else '[]'::jsonb end,
      'findings', (select count(*) from public.analysis_findings as finding where finding.run_id = p_run_id and finding.page_id = page.id),
      'site_findings', (select count(*) from public.analysis_finding_pages as affected join public.analysis_findings as finding
        on finding.id = affected.finding_id where affected.page_id = page.id and finding.page_id is null))
  into item
  from public.analysis_pages as page
  left join public.analysis_crawl_urls as crawl on crawl.run_id = page.run_id and crawl.url_hash = page.url_hash
  where page.id = p_page_id and page.run_id = p_run_id;
  if item is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'snapshot', audit_internal.snapshot(run_row), 'page', item);
end;
$$;
