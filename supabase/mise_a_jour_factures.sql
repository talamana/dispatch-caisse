-- LE DISPATCH — pouvoir corriger les factures (client, dates, lignes, date du paiement).
-- Supabase > SQL Editor > New query > coller TOUT ce fichier > Run.
-- Ne supprime et ne modifie aucune donnée : ajoute seulement une colonne (historique) et une fonction.
begin;
-- historique des corrections : [{quand, avant: {...}, apres: {...}}]
alter table documents add column if not exists modifications jsonb not null default '[]';

-- Corrige un devis ou une facture déjà créé(e) : client, dates, lignes, note, date du paiement.
-- Rien n'est supprimé : le numéro reste le même et l'ancienne version est gardée dans « modifications ».
-- Si la facture est payée, la recette suit (montant, client, date) ; un mois déjà déclaré ne peut pas changer.
create or replace function modifier_document(p_id bigint, p jsonb) returns jsonb
language plpgsql as $$
declare d documents; n documents; c clients; r recettes; l jsonb; q numeric; pu bigint;
        lignes jsonb := '[]'; total bigint := 0; avant jsonb := '{}'; apres jsonb := '{}'; k text; les_mois text[];
begin
  perform exiger_gerant();
  select * into d from documents where id = p_id for update;
  if not found then raise exception 'Document introuvable.'; end if;
  if d.statut in ('annulee', 'converti') then raise exception 'Ce document est % : il ne peut plus être modifié.',
    case d.statut when 'annulee' then 'annulé' else 'déjà transformé en facture' end; end if;
  n := d;
  if p ? 'client_id' then
    n.client_id := nullif(p ->> 'client_id', '')::bigint;
    if n.client_id is not null and not exists (select 1 from clients where id = n.client_id) then
      raise exception 'Client introuvable.'; end if;
  end if;
  if p ? 'date' then
    n.date := coalesce(nullif(p ->> 'date', '')::timestamptz, d.date); end if;
  if p ? 'echeance' then n.echeance := nullif(p ->> 'echeance', '')::timestamptz; end if;
  if p ? 'note' then n.note := nullif(trim(coalesce(p ->> 'note', '')), ''); end if;
  if p ? 'payee_le' then
    if d.statut <> 'payee' then raise exception 'La date de paiement ne se change que sur une facture payée.'; end if;
    n.payee_le := coalesce(nullif(p ->> 'payee_le', '')::timestamptz, d.payee_le);
  end if;
  if p ? 'lignes' then
    if jsonb_typeof(p -> 'lignes') is distinct from 'array' or jsonb_array_length(p -> 'lignes') = 0 then
      raise exception 'Ajoute au moins une ligne.'; end if;
    for l in select value from jsonb_array_elements(p -> 'lignes') loop
      if coalesce(trim(l ->> 'description'), '') = '' then raise exception 'Une ligne n''a pas de description.'; end if;
      q := (l ->> 'quantite')::numeric; pu := (l ->> 'prix_unitaire')::bigint;
      if q is null or q <= 0 or pu is null or pu < 0 then raise exception 'Quantité ou prix invalide : %', l ->> 'description'; end if;
      lignes := lignes || jsonb_build_object('description', trim(l ->> 'description'), 'quantite', q,
                                             'prix_unitaire', pu, 'total', arrondi_dollar(q * pu));
      total := total + arrondi_dollar(q * pu);
    end loop;
    n.lignes := lignes; n.total := total;
  end if;
  -- ce qui change vraiment
  foreach k in array array['client_id', 'date', 'echeance', 'note', 'payee_le', 'lignes', 'total'] loop
    if to_jsonb(d) -> k is distinct from to_jsonb(n) -> k then
      avant := avant || jsonb_build_object(k, to_jsonb(d) -> k);
      apres := apres || jsonb_build_object(k, to_jsonb(n) -> k);
    end if;
  end loop;
  if apres = '{}' then return to_jsonb(d); end if;
  -- facture payée : la recette suit
  if d.statut = 'payee' then
    select * into c from clients where id = n.client_id;
    for r in select * from recettes where facture_id = d.id loop
      if r.montant <> n.total or r.date is distinct from coalesce(n.payee_le, r.date) or r.client_id is distinct from n.client_id then
        les_mois := array[to_char(r.date at time zone fuseau(), 'YYYY-MM'), to_char(coalesce(n.payee_le, r.date) at time zone fuseau(), 'YYYY-MM')];
        if exists (select 1 from declarations dc where dc.mois = any (les_mois)) then
          raise exception 'Le paiement touche un mois déjà déclaré (%) : son chiffre d''affaires ne peut plus changer.',
            (select string_agg(x.m, ', ') from (select distinct u.m from unnest(les_mois) u(m) where u.m in (select dc.mois from declarations dc)) x);
        end if;
        update recettes set montant = n.total, date = coalesce(n.payee_le, r.date), client_id = n.client_id,
                            type_client = coalesce(c.type, type_client),
                            description = 'Facture ' || d.numero
         where id = r.id;
      end if;
    end loop;
  end if;
  -- factures de la semaine : les commandes suivent le nouveau payeur
  if apres ? 'client_id' and n.client_id is not null then
    update ventes set payeur_id = n.client_id where facture_id = d.id;
  end if;
  update documents set client_id = n.client_id, date = n.date, echeance = n.echeance, note = n.note,
                       payee_le = n.payee_le, lignes = n.lignes, total = n.total,
                       modifications = modifications || jsonb_build_object('quand', now(), 'avant', avant, 'apres', apres)
   where id = d.id
  returning * into n;
  return to_jsonb(n);
end $$;

commit;
notify pgrst, 'reload schema';
select 'OK : les factures peuvent être corrigées' as resultat, count(*) as factures_et_devis from documents;
