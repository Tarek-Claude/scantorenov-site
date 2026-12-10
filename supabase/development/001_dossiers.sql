-- Appliquer une fois sur un projet Supabase de développement.
begin;
create extension if not exists btree_gist;
create table public.contacts (
 id uuid primary key default gen_random_uuid(), auth_user_id uuid unique references auth.users on delete set null,
 prenom text, nom text not null, email text not null, telephone text
);
create table public.biens (
 id uuid primary key default gen_random_uuid(), adresse text, code_postal text, commune text, type_bien text
);
create table public.dossiers (
 id uuid primary key default gen_random_uuid(), reference bigint generated always as identity unique,
 bien_id uuid references public.biens, objet text not null, etape text not null default 'prise_contact',
 created_at timestamptz not null default now(), closed_at timestamptz
);
create table public.dossier_membres (
 dossier_id uuid references public.dossiers, contact_id uuid references public.contacts,
 role text not null check(role in ('demandeur','coproprietaire','intervenant')), primary key(dossier_id,contact_id)
);
create table public.disponibilites (
 id uuid primary key default gen_random_uuid(), intervenant_id uuid not null references public.contacts,
 debut timestamptz not null, fin timestamptz not null, check(fin>debut)
);
create table public.rendez_vous (
 id uuid primary key default gen_random_uuid(), dossier_id uuid not null references public.dossiers,
 intervenant_id uuid not null references public.contacts, demande_par uuid not null references public.contacts,
 type text not null check(type in ('phone_call','scan_3d','phone_offer')),
 debut timestamptz not null, fin timestamptz not null, check(fin>debut),
 statut text not null default 'confirme' check(statut in ('confirme','annule')),
 exclude using gist(intervenant_id with =, tstzrange(debut,fin,'[)') with &&) where(statut='confirme')
);
create table public.reprise_clients (
 ancien_client_id uuid primary key, contact_id uuid not null references public.contacts,
 dossier_id uuid not null references public.dossiers
);
alter table public.contacts enable row level security;
alter table public.biens enable row level security;
alter table public.dossiers enable row level security;
alter table public.dossier_membres enable row level security;
alter table public.disponibilites enable row level security;
alter table public.rendez_vous enable row level security;
alter table public.reprise_clients enable row level security;
revoke all on public.contacts,public.biens,public.dossiers,public.dossier_membres,public.disponibilites,public.rendez_vous,public.reprise_clients from public,anon,authenticated;
grant select on public.contacts,public.dossiers,public.biens,public.dossier_membres,public.rendez_vous to authenticated;
create policy contact_personnel on public.contacts for select to authenticated using(auth_user_id=(select auth.uid()));
create policy mes_liens on public.dossier_membres for select to authenticated using(contact_id in(select id from public.contacts));
create policy mes_dossiers on public.dossiers for select to authenticated using(id in(select dossier_id from public.dossier_membres));
create policy mes_biens on public.biens for select to authenticated using(id in(select bien_id from public.dossiers));
create policy mes_rdv on public.rendez_vous for select to authenticated using(dossier_id in(select id from public.dossiers));

-- Une disponibilité correspond à un créneau réservable entier.
create function public.creneaux_libres() returns table(id uuid,debut timestamptz,fin timestamptz)
language sql stable security definer set search_path='' as $$
 select d.id,d.debut,d.fin from public.disponibilites d where d.debut>now()
 and exists(select 1 from public.contacts c join public.dossier_membres m on m.contact_id=c.id where c.auth_user_id=auth.uid())
 and not exists(select 1 from public.rendez_vous r where r.intervenant_id=d.intervenant_id and r.statut='confirme'
 and r.debut<d.fin and d.debut<r.fin) order by d.debut
$$;
create function public.reserver(p_dossier uuid,p_creneau uuid,p_type text) returns uuid
language plpgsql security definer set search_path='' as $$
declare demandeur uuid; plage public.disponibilites; resultat uuid;
begin
 select c.id into strict demandeur from public.contacts c join public.dossier_membres m on m.contact_id=c.id
 join public.dossiers d on d.id=m.dossier_id where c.auth_user_id=auth.uid() and d.id=p_dossier and d.closed_at is null
 and m.role in ('demandeur','coproprietaire') for share of d,m,c;
 select * into strict plage from public.disponibilites where id=p_creneau and debut>now() for share;
 insert into public.rendez_vous(dossier_id,intervenant_id,demande_par,type,debut,fin)
 values(p_dossier,plage.intervenant_id,demandeur,p_type,plage.debut,plage.fin) returning id into resultat;
 return resultat;
end $$;
create function public.annuler_rdv(p_rdv uuid) returns void language sql security definer set search_path='' as $$
 update public.rendez_vous r set statut='annule' where id=p_rdv and debut>now() and exists(
 select 1 from public.contacts c join public.dossier_membres m on m.contact_id=c.id where c.auth_user_id=auth.uid()
 and m.dossier_id=r.dossier_id and m.role in ('demandeur','coproprietaire'))
$$;
revoke all on function public.creneaux_libres(), public.reserver(uuid,uuid,text),public.annuler_rdv(uuid) from public,anon;
grant execute on function public.creneaux_libres(), public.reserver(uuid,uuid,text),public.annuler_rdv(uuid) to authenticated;
-- Appel serveur après validation du formulaire et de son captcha.
create function public.ouvrir_dossier(p_nom text,p_email text,p_objet text,p_contact uuid default null)
returns uuid language plpgsql set search_path='' as $$
declare personne uuid; dossier uuid;
begin
 if nullif(trim(p_objet),'') is null then raise exception 'Objet requis'; end if;
 if p_contact is null then
  if nullif(trim(p_nom),'') is null or nullif(trim(p_email),'') is null then raise exception 'Coordonnées requises'; end if;
  insert into public.contacts(nom,email) values(trim(p_nom),lower(trim(p_email))) returning id into personne;
 else
  select id into strict personne from public.contacts where id=p_contact;
 end if;
 insert into public.dossiers(objet) values(trim(p_objet)) returning id into dossier;
 insert into public.dossier_membres values(dossier,personne,'demandeur');
 return dossier;
end $$;
revoke all on function public.ouvrir_dossier(text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.ouvrir_dossier(text,text,text,uuid) to service_role;
grant all on public.contacts,public.biens,public.dossiers,public.dossier_membres,public.disponibilites,public.rendez_vous,public.reprise_clients to service_role;
grant usage on sequence public.dossiers_reference_seq to service_role;
create view public.cockpit_rendez_vous with (security_invoker=true) as
 select d.reference,d.objet,r.id,r.type,r.debut,r.fin,r.statut,c.nom as demandeur,i.nom as intervenant
 from public.rendez_vous r join public.dossiers d on d.id=r.dossier_id
 join public.contacts c on c.id=r.demande_par join public.contacts i on i.id=r.intervenant_id;
revoke all on public.cockpit_rendez_vous from public,anon,authenticated;
grant select on public.cockpit_rendez_vous to service_role;
commit;
