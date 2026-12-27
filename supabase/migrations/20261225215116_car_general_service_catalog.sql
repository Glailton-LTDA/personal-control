begin;
-- An operation dictionary is separate from legacy milestone templates: it must
-- not invent mileage schedules or create performed work in existing revisions.
create table public.car_service_catalog (
 id uuid primary key default gen_random_uuid(),
 user_id uuid references auth.users(id) on delete cascade,
 catalog_code text,
 description text not null check(length(btrim(description)) between 1 and 160),
 labels jsonb not null default '{}'::jsonb check(jsonb_typeof(labels)='object' and pg_column_size(labels)<=2048),
 category text not null default 'custom' check(category in ('engine','transmission','cooling','air_conditioning','brakes','suspension','tyres','body','electrical','custom')),
 source_file text check(length(source_file)<=200),
 source_page integer check(source_page between 1 and 10000),
 check((user_id is null and catalog_code is not null and labels ?& array['pt','en','es']) or (user_id is not null and catalog_code is null and labels='{}'::jsonb and source_file is null and source_page is null))
);
create unique index car_service_catalog_seed on public.car_service_catalog(catalog_code) where user_id is null;
create unique index car_service_catalog_own_name on public.car_service_catalog(user_id,lower(btrim(description))) where user_id is not null;
create index car_service_catalog_owner on public.car_service_catalog(user_id,description,id);
alter table public.car_service_catalog enable row level security;
revoke all on public.car_service_catalog from public,anon,authenticated;
grant select on public.car_service_catalog to authenticated;
grant insert(id,user_id,description,category) on public.car_service_catalog to authenticated;
grant all on public.car_service_catalog to service_role;
create policy car_catalog_read on public.car_service_catalog for select to authenticated using((select auth.uid()) is not null and (user_id is null or user_id=(select auth.uid())));
create policy car_catalog_insert on public.car_service_catalog for insert to authenticated with check(user_id=(select auth.uid()));
create function public.car_catalog_limit() returns trigger language plpgsql security invoker set search_path='' as $fn$
begin
 if new.user_id is not null then
  if new.user_id is distinct from (select auth.uid()) then raise exception 'car_not_authorized' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,31));
  if (select count(*) from public.car_service_catalog where user_id=new.user_id)>=400 then raise exception 'car_catalog_limit' using errcode='22023'; end if;
 end if;
 return new;
end $fn$;
revoke all on function public.car_catalog_limit() from public,anon,authenticated;
create trigger car_catalog_limit before insert on public.car_service_catalog for each row execute function public.car_catalog_limit();
-- Source: user-provided Chevrolet Onix MY2024, printed pp.214-216,
-- physical PDF pp.217-219. Names only, available to every vehicle. Intervals,
-- severe-use conditions and performed-service status are deliberately not seeded.
insert into public.car_service_catalog(id,catalog_code,description,labels,category,source_file,source_page) values
('3ab35695-0819-58e7-bd70-364868f40c11','onix-2024-engine-leaks','Inspeção de vazamentos do motor e transmissão','{"pt": "Inspeção de vazamentos do motor e transmissão", "en": "Engine and transmission leak inspection", "es": "Inspección de fugas del motor y la transmisión"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('d2a32c60-ff0c-5baf-8bc3-c0d250574dfa','onix-2024-spark-plugs','Troca das velas de ignição','{"pt": "Troca das velas de ignição", "en": "Spark plug replacement", "es": "Cambio de bujías"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('67939f86-749d-52ad-8ca8-409bb4ece3e1','onix-2024-timing-belt','Troca da correia sincronizadora e tensor','{"pt": "Troca da correia sincronizadora e tensor", "en": "Timing belt and tensioner replacement", "es": "Cambio de correa de distribución y tensor"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('b4a87d07-8bc0-5dd3-9f4b-29a0e4d24364','onix-2024-accessory-belt','Troca da correia de acessórios','{"pt": "Troca da correia de acessórios", "en": "Accessory belt replacement", "es": "Cambio de correa de accesorios"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('d3649e7c-1d78-5828-8597-5c79d3e2242c','onix-2024-oil-pump-belt','Troca da correia da bomba de óleo','{"pt": "Troca da correia da bomba de óleo", "en": "Oil pump belt replacement", "es": "Cambio de correa de la bomba de aceite"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('d4faa975-4b10-557f-8524-ce602e169849','onix-2024-engine-oil','Troca do óleo do motor','{"pt": "Troca do óleo do motor", "en": "Engine oil change", "es": "Cambio de aceite del motor"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('6a7c987c-35c0-5e73-b11b-5f2f18db425b','onix-2024-oil-filter','Troca do filtro de óleo','{"pt": "Troca do filtro de óleo", "en": "Oil filter replacement", "es": "Cambio del filtro de aceite"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('9b6c0a84-e6ff-5227-9461-2361ef48cd30','onix-2024-manual-fluid-check','Verificação do óleo da transmissão manual e limpeza do ímã','{"pt": "Verificação do óleo da transmissão manual e limpeza do ímã", "en": "Manual transmission oil check and magnet cleaning", "es": "Revisión del aceite de transmisión manual y limpieza del imán"}','transmission','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('50e20a9c-82a3-569f-8ec6-1d4facafd4d8','onix-2024-manual-transmission-leaks','Inspeção de vazamentos da transmissão manual','{"pt": "Inspeção de vazamentos da transmissão manual", "en": "Manual transmission leak inspection", "es": "Inspección de fugas de la transmisión manual"}','transmission','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('f1c57da9-3b70-591c-9428-b81ab92e6f06','onix-2024-automatic-transmission-leaks','Inspeção de vazamentos da transmissão automática','{"pt": "Inspeção de vazamentos da transmissão automática", "en": "Automatic transmission leak inspection", "es": "Inspección de fugas de la transmisión automática"}','transmission','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('a591dcc2-cd1d-5731-aaed-1064b2b98654','onix-2024-automatic-fluid-change','Troca do óleo da transmissão automática','{"pt": "Troca do óleo da transmissão automática", "en": "Automatic transmission fluid change", "es": "Cambio del aceite de transmisión automática"}','transmission','om_ng-chevrolet_Onix_my24-pt_BR.pdf',217),
('875213b2-7264-56b2-aab1-35a5697ac885','onix-2024-axles','Inspeção dos semieixos e protetores das articulações','{"pt": "Inspeção dos semieixos e protetores das articulações", "en": "Axle shaft and joint boot inspection", "es": "Inspección de semiejes y protectores de articulaciones"}','transmission','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('dbcabb38-7acc-57f3-8847-1b480db21baf','onix-2024-air-filter-inspection','Inspeção do filtro de ar do motor','{"pt": "Inspeção do filtro de ar do motor", "en": "Engine air filter inspection", "es": "Inspección del filtro de aire del motor"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('595c37bf-74cc-56a3-b6a5-57d649975dbb','onix-2024-air-filter-replacement','Troca do filtro de ar do motor','{"pt": "Troca do filtro de ar do motor", "en": "Engine air filter replacement", "es": "Cambio del filtro de aire del motor"}','engine','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('7ed7754f-a2f0-59c9-b035-b6de4ad337ab','onix-2024-coolant','Troca do líquido de arrefecimento','{"pt": "Troca do líquido de arrefecimento", "en": "Coolant replacement", "es": "Cambio del líquido refrigerante"}','cooling','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('65286f8b-28f7-531c-bd13-15067c25f558','onix-2024-cooling-leaks','Inspeção de vazamentos do sistema de arrefecimento','{"pt": "Inspeção de vazamentos do sistema de arrefecimento", "en": "Cooling system leak inspection", "es": "Inspección de fugas del sistema de refrigeración"}','cooling','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('98effcfc-0276-5968-8502-d4c11ea836f5','onix-2024-air-conditioning','Inspeção do sistema de ar-condicionado','{"pt": "Inspeção do sistema de ar-condicionado", "en": "Air conditioning system inspection", "es": "Inspección del sistema de aire acondicionado"}','air_conditioning','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('4245a55f-39cf-56c3-a287-332422e87fa6','onix-2024-cabin-filter','Troca do filtro do ar-condicionado','{"pt": "Troca do filtro do ar-condicionado", "en": "Cabin air filter replacement", "es": "Cambio del filtro del aire acondicionado"}','air_conditioning','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('2353209d-a32a-5ec1-b240-f7fed6aab6db','onix-2024-brake-discs','Inspeção dos discos e pastilhas de freio','{"pt": "Inspeção dos discos e pastilhas de freio", "en": "Brake disc and pad inspection", "es": "Inspección de discos y pastillas de freno"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('0695b593-19fb-53b8-99da-019abfae8238','onix-2024-brake-drums','Inspeção dos revestimentos e tambores de freio','{"pt": "Inspeção dos revestimentos e tambores de freio", "en": "Brake lining and drum inspection", "es": "Inspección de revestimientos y tambores de freno"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('97903ef6-4087-568c-8e5f-f7bfd5b95280','onix-2024-brake-lines','Inspeção das tubulações e mangueiras de freio','{"pt": "Inspeção das tubulações e mangueiras de freio", "en": "Brake pipe and hose inspection", "es": "Inspección de tuberías y mangueras de freno"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('61763a76-482c-5db2-b70f-bdabc5f2a0c3','onix-2024-parking-brake','Inspeção e regulagem do freio de estacionamento','{"pt": "Inspeção e regulagem do freio de estacionamento", "en": "Parking brake inspection and adjustment", "es": "Inspección y ajuste del freno de estacionamiento"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('b8d6f2b5-d708-505a-a72e-f4f94b9b9a53','onix-2024-brake-fluid-level','Verificação do nível e vazamentos do fluido de freio','{"pt": "Verificação do nível e vazamentos do fluido de freio", "en": "Brake fluid level and leak check", "es": "Revisión del nivel y fugas del líquido de frenos"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('2f0af71e-dd84-5b8b-b728-74058d45a7c8','onix-2024-brake-fluid-change','Troca do fluido de freio','{"pt": "Troca do fluido de freio", "en": "Brake fluid replacement", "es": "Cambio del líquido de frenos"}','brakes','om_ng-chevrolet_Onix_my24-pt_BR.pdf',218),
('a3dd292e-af59-595f-81dc-a8f6879bb529','onix-2024-shock-absorbers','Inspeção dos amortecedores','{"pt": "Inspeção dos amortecedores", "en": "Shock absorber inspection", "es": "Inspección de amortiguadores"}','suspension','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('eab6e463-3caf-5829-ad79-9913ec5f3ba8','onix-2024-steering','Inspeção do sistema de direção','{"pt": "Inspeção do sistema de direção", "en": "Steering system inspection", "es": "Inspección del sistema de dirección"}','suspension','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('b781497b-bee9-56ea-81ff-4489e313a3ff','onix-2024-boots','Inspeção das guarnições e protetores contra pó','{"pt": "Inspeção das guarnições e protetores contra pó", "en": "Seal and dust boot inspection", "es": "Inspección de juntas y protectores contra polvo"}','suspension','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('600260d9-6604-5d7e-93d6-66d11fe1b71c','onix-2024-tyre-inspection','Inspeção e calibragem dos pneus','{"pt": "Inspeção e calibragem dos pneus", "en": "Tyre inspection and pressure adjustment", "es": "Inspección y ajuste de presión de neumáticos"}','tyres','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('19f47fbe-1d18-5809-9584-6d413543b508','onix-2024-tyre-rotation','Rodízio de pneus','{"pt": "Rodízio de pneus", "en": "Tyre rotation", "es": "Rotación de neumáticos"}','tyres','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('0f79303c-2e35-5f8f-a1e3-b40c36439a86','onix-2024-wheel-balancing','Balanceamento das rodas','{"pt": "Balanceamento das rodas", "en": "Wheel balancing", "es": "Equilibrado de ruedas"}','tyres','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('fa734606-3dbc-59d4-a3b2-ad50e9b1a673','onix-2024-wheel-nuts','Aperto das porcas das rodas','{"pt": "Aperto das porcas das rodas", "en": "Wheel nut tightening", "es": "Apriete de tuercas de las ruedas"}','tyres','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('91132c77-b94a-53e2-ab29-a9328ee21364','onix-2024-body','Inspeção da carroceria e chassi','{"pt": "Inspeção da carroceria e chassi", "en": "Body and chassis inspection", "es": "Inspección de carrocería y chasis"}','body','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('8dcb15c6-4ca9-5589-a898-d06e8277ec55','onix-2024-seat-belts','Inspeção dos cintos de segurança','{"pt": "Inspeção dos cintos de segurança", "en": "Seat belt inspection", "es": "Inspección de cinturones de seguridad"}','body','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('3d2e698b-41a2-5231-924c-f98edab447f3','onix-2024-diagnostics','Diagnóstico eletrônico e leitura de códigos de falha','{"pt": "Diagnóstico eletrônico e leitura de códigos de falha", "en": "Electronic diagnostics and fault code reading", "es": "Diagnóstico electrónico y lectura de códigos de avería"}','electrical','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('f4d8f9a4-848b-5d64-9ffd-cb44c2547ae5','onix-2024-lights','Inspeção da iluminação e sinalização','{"pt": "Inspeção da iluminação e sinalização", "en": "Lighting and signalling inspection", "es": "Inspección de iluminación y señalización"}','electrical','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('89789f67-29c1-555d-a927-ccf4f297d485','onix-2024-wipers','Inspeção dos limpadores e lavadores dos vidros','{"pt": "Inspeção dos limpadores e lavadores dos vidros", "en": "Wiper and washer inspection", "es": "Inspección de limpiaparabrisas y lavaparabrisas"}','electrical','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219),
('7046784e-025d-5894-a7a7-4563d7f1e927','onix-2024-headlights','Regulagem dos faróis','{"pt": "Regulagem dos faróis", "en": "Headlight adjustment", "es": "Ajuste de faros"}','electrical','om_ng-chevrolet_Onix_my24-pt_BR.pdf',219);
commit;
