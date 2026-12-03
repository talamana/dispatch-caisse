-- LE DISPATCH — corriger les factures et les ventes (client, dates, lignes, paiement) + bilan détaillé.
-- Supabase > SQL Editor > New query > coller TOUT ce fichier > Run. (Relançable sans risque.)
-- Ne supprime et ne modifie aucune donnée : ajoute deux colonnes (historique des corrections) et des fonctions.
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

-- Corrige une vente de la caisse : client, date, vendeur, articles, remise, rabais.
-- Les prix restent ceux du jour de la vente (un article ajouté prend le prix de la carte).
-- Vente comptant : la recette suit. Vente déjà sur une facture : seuls la date et le vendeur changent ici.
-- Rien n'est supprimé : l'ancienne version est gardée dans « modifications ».
alter table ventes add column if not exists modifications jsonb not null default '[]';

create or replace function modifier_vente(p_id bigint, p jsonb) returns jsonb
language plpgsql as $$
declare v ventes; n ventes; cli clients; payeur clients; a articles; l jsonb; q numeric; prix bigint; base bigint;
        lignes jsonb := '[]'; sous bigint := 0; avant jsonb := '{}'; apres jsonb := '{}'; k text; les_mois text[];
        doc documents; sur_facture boolean; detail text := '';
begin
  perform exiger_gerant();
  select * into v from ventes where id = p_id for update;
  if not found then raise exception 'Vente n°% introuvable.', p_id; end if;
  select * into doc from documents where id = v.facture_id and statut <> 'annulee';
  sur_facture := doc.id is not null;
  n := v;
  if p ? 'date' then n.date := coalesce(nullif(p ->> 'date', '')::timestamptz, v.date); end if;
  if p ? 'vendeur' then n.vendeur := coalesce(nullif(left(trim(coalesce(p ->> 'vendeur', '')), 60), ''), v.vendeur); end if;
  -- client
  if p ? 'client' or p ? 'client_id' then
    cli := client_caisse(p || '{"creer_client": true}');
    n.client_id := cli.id;
    n.client_nom := coalesce(cli.nom, nullif(left(trim(coalesce(p ->> 'client', '')), 80), ''));
    n.type_client := coalesce(cli.type, nullif(p ->> 'type_client', ''), 'particulier');
    if n.mode = 'semaine' and not sur_facture then
      if cli.id is null then raise exception 'Une vente à la semaine a besoin d''un client (c''est lui qui reçoit la facture du lundi).'; end if;
      select * into payeur from clients where id = coalesce(cli.facture_a, cli.id);
      n.payeur_id := payeur.id;
    end if;
  end if;
  -- articles, remise, rabais
  if p ? 'lignes' or p ? 'pourcentage' or p ? 'rabais' then
    if p ? 'lignes' then
      if jsonb_typeof(p -> 'lignes') is distinct from 'array' or jsonb_array_length(p -> 'lignes') = 0 then
        raise exception 'La vente doit garder au moins un article (sinon, annule-la).'; end if;
      for l in select value from jsonb_array_elements(p -> 'lignes') loop
        q := (l ->> 'qte')::numeric;
        if q is null or q <> trunc(q) or q < 1 or q > 999 then raise exception 'Quantité invalide pour %.', coalesce(l ->> 'nom', l ->> 'id'); end if;
        select (x ->> 'prix')::bigint into prix from jsonb_array_elements(v.lignes) x where x ->> 'id' = l ->> 'id' limit 1;
        select * into a from articles where id = l ->> 'id';
        if prix is null then
          if a.id is null then raise exception 'Article inconnu : %', coalesce(l ->> 'nom', l ->> 'id'); end if;
          prix := a.prix;
        end if;
        lignes := lignes || jsonb_build_object('id', l ->> 'id',
                    'nom', coalesce((select x ->> 'nom' from jsonb_array_elements(v.lignes) x where x ->> 'id' = l ->> 'id' limit 1), a.nom),
                    'qte', q::int, 'prix', prix);
        sous := sous + prix * q::int;
      end loop;
      n.lignes := lignes; n.sous_total := arrondi_dollar(sous);
    end if;
    if p ? 'pourcentage' then
      n.pourcentage := coalesce((p ->> 'pourcentage')::numeric, 0);
      if n.pourcentage < -100 or n.pourcentage > 100 then raise exception 'Remise ou majoration impossible : % %%.', n.pourcentage; end if;
    end if;
    n.ajustement := arrondi_dollar(n.sous_total * coalesce(n.pourcentage,
                      case when v.sous_total = 0 then 0 else v.ajustement * 100.0 / v.sous_total end) / 100);
    base := n.sous_total + n.ajustement;
    if p ? 'rabais' then
      n.rabais := arrondi_dollar(coalesce((p ->> 'rabais')::numeric, 0));
      if n.rabais < 0 then raise exception 'Montant du rabais invalide.'; end if;
      if n.rabais = 0 then n.motif_rabais := null; end if;
    end if;
    n.rabais := least(n.rabais, base);
    n.total := base - n.rabais;
  end if;
  -- ce qui change vraiment
  foreach k in array array['date', 'vendeur', 'client_id', 'client_nom', 'type_client', 'lignes', 'pourcentage',
                           'ajustement', 'rabais', 'total', 'payeur_id'] loop
    if to_jsonb(v) -> k is distinct from to_jsonb(n) -> k then
      avant := avant || jsonb_build_object(k, to_jsonb(v) -> k);
      apres := apres || jsonb_build_object(k, to_jsonb(n) -> k);
    end if;
  end loop;
  if apres = '{}' then return to_jsonb(v); end if;
  if sur_facture and (apres ?| array['client_id', 'client_nom', 'lignes', 'total', 'payeur_id']) then
    raise exception 'Cette vente est sur la facture % : corrige plutôt la facture (Devis & factures ✏️). Ici, seuls la date et le vendeur peuvent changer.', doc.numero;
  end if;
  -- vente comptant : la recette suit
  if v.recette_id is not null and (apres ?| array['date', 'total', 'client_id', 'type_client', 'lignes']) then
    les_mois := array[to_char(v.date at time zone fuseau(), 'YYYY-MM'), to_char(n.date at time zone fuseau(), 'YYYY-MM')];
    if (apres ?| array['date', 'total', 'client_id', 'type_client'])
       and exists (select 1 from declarations dc where dc.mois = any (les_mois)) then
      raise exception 'Cette vente touche un mois déjà déclaré (%) : son chiffre d''affaires ne peut plus changer.',
        (select string_agg(x.m, ', ') from (select distinct u.m from unnest(les_mois) u(m) where u.m in (select dc.mois from declarations dc)) x);
    end if;
    select string_agg((x ->> 'qte') || '× ' || (x ->> 'nom'), ', ') into detail from jsonb_array_elements(n.lignes) x;
    update recettes set date = n.date, montant = n.total, client_id = n.client_id, type_client = n.type_client,
                        description = left('Caisse n°' || v.id || ' — ' || detail, 500)
     where id = v.recette_id;
  end if;
  update ventes set date = n.date, vendeur = n.vendeur, client_id = n.client_id, client_nom = n.client_nom,
                    type_client = n.type_client, lignes = n.lignes, sous_total = n.sous_total, pourcentage = n.pourcentage,
                    ajustement = n.ajustement, rabais = n.rabais, motif_rabais = n.motif_rabais, total = n.total,
                    payeur_id = n.payeur_id,
                    modifications = modifications || jsonb_build_object('quand', now(), 'avant', avant, 'apres', apres)
   where id = v.id
  returning * into n;
  return to_jsonb(n);
end $$;

create or replace function bilan(p_mois text default null) returns jsonb
language plpgsql stable as $$
declare
  m text := coalesce(p_mois, mois_courant()); b record;
  ca bigint; ca_types jsonb; ded bigint; ded_cat jsonb; nonded bigint; attente bigint;
  v_paies bigint; v_parts bigint; v_dons bigint; benef bigint; imp record; decl declarations;
  ca_clients jsonb; dep_detail jsonb;
begin
  perform exiger_gerant();
  select * into b from bornes_mois(m);
  select coalesce(sum(montant), 0) into ca from recettes where date >= b.debut and date < b.fin;
  select coalesce(jsonb_object_agg(type_client, s), '{}') into ca_types
    from (select type_client, sum(montant) s from recettes where date >= b.debut and date < b.fin group by 1) x;
  select coalesce(sum(montant) filter (where categorie <> 'non_deductible' and (categorie <> 'autre' or validee_mairie)), 0),
         coalesce(sum(montant) filter (where categorie = 'non_deductible'), 0),
         coalesce(sum(montant) filter (where categorie = 'autre' and not validee_mairie), 0)
    into ded, nonded, attente
    from depenses where date >= b.debut and date < b.fin;
  select coalesce(jsonb_object_agg(categorie, s), '{}') into ded_cat
    from (select categorie, sum(montant) s from depenses
          where date >= b.debut and date < b.fin and categorie <> 'non_deductible'
            and (categorie <> 'autre' or validee_mairie) group by 1) x;
  select coalesce(sum(montant), 0) into v_paies from paies where date >= b.debut and date < b.fin;
  select coalesce(sum(montant), 0) into v_parts from parts_patronales where date >= b.debut and date < b.fin;
  select coalesce(sum(montant), 0) into v_dons from dons where date >= b.debut and date < b.fin;
  benef := ca - ded;
  select * into imp from calcul_impot(benef);
  select * into decl from declarations where mois = m;
  -- détail : qui a payé (par client) et à qui / pour quoi on a dépensé
  select coalesce(jsonb_agg(x order by x.montant desc, x.client), '[]') into ca_clients from (
    select coalesce(c.nom, case when r.type_client = 'particulier' then 'Particuliers (de passage)'
                                else 'Sans nom (' || r.type_client || ')' end) as client,
           coalesce(c.type, r.type_client) as type, count(*) as n, sum(r.montant) as montant
      from recettes r left join clients c on c.id = r.client_id
     where r.date >= b.debut and r.date < b.fin
     group by 1, 2) x;
  select coalesce(jsonb_agg(x order by x.deductible desc, x.categorie, x.montant desc), '[]') into dep_detail from (
    select y.categorie, y.libelle, case when y.a_fournisseur then string_agg(distinct y.intitule, ' · ') end as details,
           count(*) as n, sum(y.montant) as montant, y.deductible, y.en_attente
      from (select d.categorie, d.montant, nullif(trim(d.description), '') as intitule,
                   nullif(trim(d.fournisseur), '') is not null as a_fournisseur,
                   coalesce(nullif(trim(d.fournisseur), ''), nullif(trim(d.description), ''), 'Sans intitulé') as libelle,
                   (d.categorie <> 'non_deductible' and (d.categorie <> 'autre' or d.validee_mairie)) as deductible,
                   (d.categorie = 'autre' and not d.validee_mairie) as en_attente
              from depenses d where d.date >= b.debut and d.date < b.fin) y
     group by y.categorie, y.libelle, y.a_fournisseur, y.deductible, y.en_attente) x;
  return jsonb_build_object(
    'mois', m, 'ca', ca, 'ca_par_type', ca_types, 'ca_par_client', ca_clients, 'depenses_detail', dep_detail,
    'depenses_deductibles', ded, 'deductibles_par_categorie', ded_cat,
    'depenses_non_deductibles', nonded, 'depenses_en_attente', attente,
    'benefice', benef, 'impot', imp.impot, 'taux', imp.taux,
    'paies', v_paies, 'parts_patronales', v_parts, 'dons', v_dons,
    'resultat_net', benef - imp.impot - v_paies - v_parts - nonded - attente - v_dons,
    'limite_declaration', limite_declaration(m),
    'declaration', case when decl.mois is null then null else to_jsonb(decl) end);
end $$;

commit;
notify pgrst, 'reload schema';
select 'OK : factures et ventes peuvent être corrigées' as resultat,
       (select count(*) from documents) as factures_et_devis, (select count(*) from ventes) as ventes,
       (select count(*) from recettes) as recettes;
