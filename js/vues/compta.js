// Compta : bilan et déclaration (Art. III), ventes de la caisse, recettes, dépenses, dons.
import { clients, nomsClients, q, rpc, table } from "../api.js?v=20261211184054";
import { encaisserVente } from "../encaissement.js?v=20261211184054";
import {
  $, BENEFICIAIRES, bornesMois, brancherActions, CATEGORIES_DEPENSE, confirmer, dateCourte, dateFr, decalerMois, detailCA, detailDepenses, echapper,
  depuisChamp, fenetre, fmt, formulaireEnFenetre, libelleMois, messageErreur, moisCourant, NATURES_DON, options, pourcent, tableau, toast, TYPES_CLIENT,
  versChamp,
} from "../outils.js?v=20261211184054";

const ONGLETS = [["banque", "🏦 Compte bancaire"], ["bilan", "Bilan & déclaration"], ["ventes", "Ventes caisse"], ["recettes", "Recettes"], ["depenses", "Dépenses"], ["dons", "Dons"]];
let mois = moisCourant();

export async function afficher(vue, params) {
  const onglet = ONGLETS.some(([k]) => k === params[0]) ? params[0] : "bilan";
  if (params[1] && /^\d{4}-\d{2}$/.test(params[1])) mois = params[1];
  vue.innerHTML = `<div class="page">
    <div class="titre-page"><h1>Compta</h1><span class="espace"></span>
      <div class="filtres"><button class="btn icone" id="mois-avant" title="Mois précédent">◀</button>
        <strong id="mois-libelle" style="min-width:150px;text-align:center">${libelleMois(mois)}</strong>
        <button class="btn icone" id="mois-apres" title="Mois suivant">▶</button></div></div>
    <div class="onglets-page">${ONGLETS.map(([k, v]) => `<button type="button" data-onglet="${k}" aria-selected="${k === onglet}">${v}</button>`).join("")}</div>
    <div id="contenu"></div></div>`;
  $("#mois-avant", vue).onclick = () => { location.hash = `#/compta/${onglet}/${decalerMois(mois, -1)}`; };
  $("#mois-apres", vue).onclick = () => { location.hash = `#/compta/${onglet}/${decalerMois(mois, 1)}`; };
  vue.querySelectorAll("[data-onglet]").forEach((b) => (b.onclick = () => { location.hash = `#/compta/${b.dataset.onglet}/${mois}`; }));
  const zone = $("#contenu", vue);
  await ({ banque, bilan, ventes, recettes, depenses, dons })[onglet](zone);
}

// --- Compte bancaire ----------------------------------------------------------------------------------------
const SOURCES_BANQUE = { banque: "🏦", recette: "💵", depense: "🧾", paie: "👷", part_patronale: "🏛️", don: "🎁", impot: "🏛️" };
const TYPES_OPERATION = { apport: "Apport de fonds propres (déclaré comme revenu)", retrait: "Retrait", correction: "Correction", autre: "Autre" };
let nombreBanque = 100;
async function banque(zone) {
  const b = await rpc("banque", { p_nombre: nombreBanque });
  const av = b.a_venir || {};
  const cls = (m) => (m >= 0 ? "vert" : "rouge");
  zone.innerHTML = `<div class="kpis">
      <div class="kpi"><div class="etiquette">Solde du compte</div><div class="valeur ${cls(b.solde)}" style="font-size:34px">${fmt(b.solde)}</div>
        <div class="discret">suivi depuis le ${b.debut ? dateCourte(b.debut + "T12:00") : "début"}</div></div>
      <div class="kpi"><div class="etiquette">Entrées ce mois-ci</div><div class="valeur vert">+${fmt(b.entrees_mois)}</div></div>
      <div class="kpi"><div class="etiquette">Sorties ce mois-ci</div><div class="valeur rouge">−${fmt(b.sorties_mois)}</div></div>
      <div class="kpi"><div class="etiquette">À venir</div><div class="discret" style="line-height:1.7">
        ${av.factures ? `+${fmt(av.factures)} factures impayées<br>` : ""}${av.a_encaisser ? `+${fmt(av.a_encaisser)} commandes à encaisser<br>` : ""}
        ${av.fournisseurs ? `−${fmt(av.fournisseurs)} à payer aux fournisseurs<br>` : ""}${av.avances ? `−${fmt(av.avances)} avances à rembourser` : ""}
        ${!av.factures && !av.a_encaisser && !av.fournisseurs && !av.avances ? "Rien en attente." : ""}</div></div></div>
    <div class="bloc"><div class="bloc-tete"><h2 class="titre-bloc">Mouvements</h2><span class="espace"></span>
        <button class="btn petit" id="banque-ajuster">⚖️ Ajuster au solde réel</button>
        <button class="btn petit principal" id="banque-ajout">+ Opération</button></div>
      <p class="discret">Les recettes, dépenses, paies, dons et impôts de la compta s'ajoutent tout seuls. « + Opération » sert au reste : apport de fonds propres (compté comme un revenu dans la déclaration du mois), retrait, correction.</p>
      <div id="banque-liste"></div>
      ${b.mouvements.length >= nombreBanque ? '<div style="text-align:center;margin-top:10px"><button class="btn petit" id="banque-plus">Voir plus</button></div>' : ""}</div>`;
  $("#banque-liste", zone).innerHTML = tableau(b.mouvements, [
      { titre: "Date", rendu: (m) => dateCourte(m.date) },
      { titre: "Opération", rendu: (m) => `${SOURCES_BANQUE[m.source] || ""} ${echapper(m.libelle)}` },
      { titre: "Entrée", classe: "droite", rendu: (m) => (m.montant > 0 ? `<span class="vert">+${fmt(m.montant)}</span>` : "") },
      { titre: "Sortie", classe: "droite", rendu: (m) => (m.montant < 0 ? `<span class="rouge">−${fmt(-m.montant)}</span>` : "") },
      { titre: "Solde", classe: "droite", rendu: (m) => `<strong>${fmt(m.solde_apres)}</strong>` },
    ], { vide: "Aucun mouvement.",
      actions: (m) => (m.source === "banque" ? '<button class="btn petit icone" data-action="supprimer" title="Supprimer cette opération manuelle">✕</button>' : "") });
  brancherActions($("#banque-liste", zone), () => b.mouvements, {
    supprimer: async (m) => {
      if (!(await confirmer(`Supprimer l'opération « ${m.libelle} » (${fmt(m.montant)}) ?`, "Supprimer"))) return;
      await q(table("banque_operations").delete().eq("id", m.ref_id)); toast("Opération supprimée."); banque(zone);
    },
  });
  const plus = $("#banque-plus", zone); if (plus) plus.onclick = () => { nombreBanque += 200; banque(zone); };
  $("#banque-ajout", zone).onclick = async () => {
    const ok = await formulaireEnFenetre("Opération sur le compte", [
      { nom: "type", libelle: "Type", type: "choix", options: Object.entries(TYPES_OPERATION), defaut: "apport" },
      { nom: "sens", libelle: "Sens", type: "choix", options: [["1", "Entrée (+)"], ["-1", "Sortie (−)"]], defaut: "1" },
      { nom: "montant", libelle: "Montant ($)", type: "argent", requis: true },
      { nom: "date", libelle: "Date", type: "date", requis: true, defaut: new Date().toISOString() },
      { nom: "libelle", libelle: "Libellé", requis: true, plein: true, aide: "ex. Fonds de roulement, retrait…" },
    ], {}, async (d) => {
      if (!d.montant) throw new Error("Montant invalide.");
      await rpc("banque_operation", { p: { type: d.type, libelle: d.libelle, date: d.date, montant: Number(d.sens) * d.montant } });
    });
    if (ok) { toast("Opération ajoutée."); banque(zone); }
  };
  $("#banque-ajuster", zone).onclick = async () => {
    const ok = await formulaireEnFenetre("Ajuster au solde réel", [
      { nom: "solde", libelle: "Solde affiché par la banque ($)", type: "argent", requis: true, plein: true,
        aide: `La différence avec ${fmt(b.solde).replace(/\u202f|\u00a0/g, " ")} est ajoutée comme « correction ».` },
    ], {}, async (d) => {
      const e = await rpc("banque_ajuster", { p_solde_reel: d.solde });
      toast(e ? `Correction de ${fmt(e)} ajoutée.` : "Le solde était déjà juste.");
    });
    if (ok) banque(zone);
  };
}

// --- Corriger une vente de la caisse --------------------------------------------------------------------------
async function modifierVente(v) {
  const [liste, carte] = await Promise.all([clients(), rpc("carte")]);
  const articles = carte.articles || [];
  const pctActuel = v.pourcentage ?? (v.sous_total ? Math.round((v.ajustement * 1000) / v.sous_total) / 10 : 0);
  const surFacture = v.facture_id && v.mode !== "comptant";
  let lignesV = v.lignes.map((l) => ({ ...l }));
  const contenu = document.createElement("div");
  const histo = (v.modifications || []).slice().reverse().map((m) =>
    `<li>${dateCourte(m.quand, true)} : ${echapper(Object.keys(m.apres || {}).filter((k) => !["ajustement", "payeur_id", "type_client"].includes(k)).join(", "))}${m.avant?.total != null ? ` (total ${fmt(m.avant.total)} → ${fmt(m.apres.total)})` : ""}</li>`).join("");
  contenu.innerHTML = `<form class="form">
      <label>Client (vide = de passage)<input name="client" list="liste-clients-v" value="${echapper(v.client_nom || "")}" ${surFacture ? "disabled" : ""}>
        <datalist id="liste-clients-v">${liste.map((c) => `<option value="${echapper(c.nom)}">`).join("")}</datalist></label>
      <label>Type (si nouveau client)<select name="type_client" ${surFacture ? "disabled" : ""}>${Object.entries(TYPES_CLIENT).map(([k, t]) => `<option value="${k}"${k === v.type_client ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Date et heure<input type="datetime-local" name="date" value="${versChamp(v.date, true)}"></label>
      <label>Vendeur<input name="vendeur" value="${echapper(v.vendeur || "")}"></label>
      ${v.recette_id ? `<label>Payée le<input type="date" name="paye_le" value="${versChamp(v.paye_le)}"></label>` : ""}</form>
    <div class="etiquette" style="margin-top:14px">Articles</div><div id="art-v"></div>
    <div class="form" style="margin-top:8px"><label>Ajouter un article<select id="ajout-v" ${surFacture ? "disabled" : ""}><option value="">—</option>${articles.map((a) => `<option value="${echapper(a.id)}">${echapper(a.nom)} (${fmt(a.prix)})</option>`).join("")}</select></label>
      <label>Remise (−) / majoration (+) en %<input type="number" step="any" name="pct" value="${pctActuel}" ${surFacture ? "disabled" : ""}></label>
      <label>Rabais en $<input type="number" min="0" step="1" name="rabais" value="${v.rabais / 100}" ${surFacture ? "disabled" : ""}></label>
      <label>Total<strong id="total-v" style="font-size:20px"></strong></label></div>
    <p class="discret" style="margin-top:10px">${surFacture ? "Cette vente est sur une facture : ici, seuls la date et le vendeur changent. Pour le client ou les montants, corrige la facture (Devis & factures ✏️)."
      : v.mode === "comptant" ? (v.recette_id ? "La recette suit (client, montant) ; elle compte à la date du paiement." : "Pas encore payée : utilise « 💵 Encaisser » quand le client paie.") + " Les prix restent ceux du jour de la vente."
      : "Vente à la semaine : elle sera sur la facture du lundi du client choisi."} L'ancienne version est gardée dans l'historique.</p>
    ${histo ? `<details><summary class="discret">Historique des corrections</summary><ul class="discret">${histo}</ul></details>` : ""}`;
  const zoneArt = $("#art-v", contenu);
  const arrondi = (c) => Math.round(c / 100) * 100;
  const calculer = () => {
    const sous = arrondi(lignesV.reduce((t, l) => t + l.prix * l.qte, 0));
    const pct = Number($("[name=pct]", contenu).value) || 0, ajust = arrondi(sous * pct / 100);
    const rab = Math.min(arrondi((Number($("[name=rabais]", contenu).value) || 0) * 100), sous + ajust);
    $("#total-v", contenu).textContent = fmt(sous + ajust - rab);
  };
  const dessiner = () => {
    zoneArt.innerHTML = lignesV.map((l, i) => `<div class="ligne-doc" data-i="${i}"><span>${echapper(l.nom)}</span>
      <input class="champ" type="number" min="1" max="999" step="1" value="${l.qte}" ${surFacture ? "disabled" : ""}><span class="discret">× ${fmt(l.prix)}</span>
      <span class="total">${fmt(l.prix * l.qte)}</span><button class="btn petit icone" type="button" title="Retirer" ${surFacture ? "disabled" : ""}>✕</button></div>`).join("");
    zoneArt.querySelectorAll(".ligne-doc").forEach((el) => {
      const i = Number(el.dataset.i);
      $("input", el).oninput = (e) => { lignesV[i].qte = Math.max(1, Math.round(Number(e.target.value) || 1)); $(".total", el).textContent = fmt(lignesV[i].prix * lignesV[i].qte); calculer(); };
      $("button", el).onclick = () => { lignesV.splice(i, 1); dessiner(); };
    });
    calculer();
  };
  $("#ajout-v", contenu).onchange = (e) => {
    const a = articles.find((x) => x.id === e.target.value); e.target.value = "";
    if (!a) return;
    const deja = lignesV.find((l) => l.id === a.id);
    if (deja) deja.qte += 1; else lignesV.push({ id: a.id, nom: a.nom, qte: 1, prix: a.prix });
    dessiner();
  };
  ["pct", "rabais"].forEach((n) => $(`[name=${n}]`, contenu).addEventListener("input", calculer));
  dessiner();
  return fenetre({ titre: `Modifier la vente n°${v.id}`, contenu, large: true, boutons: [{ texte: "Annuler" }, {
    texte: "Enregistrer les corrections", classe: "principal", action: async () => {
      const p = {}, val = (n) => $(`[name=${n}]`, contenu).value.trim();
      if (!surFacture) {
        const nom = val("client"), type = val("type_client");
        if (nom !== (v.client_nom || "") || (type !== v.type_client && !liste.some((c) => c.nom.toLowerCase() === nom.toLowerCase()))) {
          const connu = liste.find((c) => c.nom.toLowerCase() === nom.toLowerCase());
          if (connu) p.client_id = connu.id; else { p.client = nom; p.type_client = type; }
        }
        if (!lignesV.length) throw new Error("Il faut au moins un article (sinon, annule la vente).");
        const memes = lignesV.length === v.lignes.length && lignesV.every((l, i) => l.id === v.lignes[i].id && l.qte === v.lignes[i].qte);
        if (!memes) p.lignes = lignesV.map((l) => ({ id: l.id, nom: l.nom, qte: l.qte }));
        const pct = Number(val("pct")) || 0;
        if (pct !== pctActuel) p.pourcentage = pct;
        const rab = Math.round((Number(val("rabais")) || 0) * 100);
        if (rab !== v.rabais) p.rabais = rab;
      }
      if (val("date") !== versChamp(v.date, true)) { if (!val("date")) throw new Error("Indique la date."); p.date = depuisChamp(val("date"), true); }
      if (val("vendeur") !== (v.vendeur || "")) p.vendeur = val("vendeur");
      if (v.recette_id && val("paye_le") !== versChamp(v.paye_le)) { if (!val("paye_le")) throw new Error("Indique la date du paiement."); p.paye_le = depuisChamp(val("paye_le"), false); }
      if (!Object.keys(p).length) { toast("Rien n'a changé."); return; }
      try { await rpc("modifier_vente", { p_id: v.id, p }); toast(`Vente n°${v.id} corrigée.`); }
      catch (e) { throw new Error(messageErreur(e)); }
    } }] });
}

// --- Bilan et déclaration ------------------------------------------------------------------------------
async function bilan(zone) {
  const b = await rpc("bilan", { p_mois: mois });
  const ligne = (texte, montant, gras) => `<tr><td>${gras ? `<strong>${texte}</strong>` : texte}</td><td class="droite nowrap">${gras ? `<strong>${montant}</strong>` : montant}</td></tr>`;
  const section = (t) => `<tr><td colspan="2" class="discret" style="padding-top:16px;font-size:12px;letter-spacing:1px;text-transform:uppercase">${t}</td></tr>`;
  const detail = ([t, sous, m]) => ligne(`${echapper(t)}${sous ? `<div class="discret" style="font-size:12px">${echapper(sous)}</div>` : ""}`, fmt(m));
  const autres = detailDepenses(b, "autres");
  const decl = b.declaration;
  const enCours = mois >= moisCourant();
  const enRetard = !decl && !enCours && new Date() > new Date(b.limite_declaration);
  let statut;
  if (decl) statut = `<span class="badge vert">✅ Déclarée et réglée le ${dateFr(decl.declaree_le, true)}</span> <span class="discret">— impôt déclaré : ${fmt(decl.impot)}</span>`
    + (decl.benefice !== b.benefice ? `<p class="orange">⚠️ Les écritures ont changé depuis : bénéfice déclaré ${fmt(decl.benefice)}, bénéfice actuel ${fmt(b.benefice)}.</p>` : "");
  else if (enCours) statut = `<span class="badge">Mois en cours</span> <span class="discret">— à déclarer à la Mairie avant le ${dateFr(b.limite_declaration)}.</span>`;
  else statut = `<span class="badge ${enRetard ? "rouge" : "orange"}">${enRetard ? "⚠️ En retard" : "À déclarer"}</span> <span class="discret">— à déclarer et régler à la Mairie avant le <strong>${dateFr(b.limite_declaration)}</strong>.</span>`;

  zone.innerHTML = `<div class="bloc"><div class="bloc-tete"><h2 class="titre-bloc">🏛️ Déclaration de ${libelleMois(mois)}</h2><span class="espace"></span>
      <a class="btn" href="#/imprimer/declaration/${mois}">🖨️ Imprimer / PDF</a>
      ${!decl && !enCours ? `<button class="btn vert" id="btn-declarer">J'ai déclaré et payé</button>` : ""}
      ${decl ? `<button class="btn" id="btn-annuler-decl">Annuler la déclaration</button>` : ""}</div>
      <p style="margin:0">${statut}</p></div>
    <div class="grille-2">
      <div class="bloc"><table class="liste">
        ${section("Chiffre d'affaires")}
        ${detailCA(b).map(detail).join("")}
        ${ligne("Total chiffre d'affaires", fmt(b.ca), true)}
        ${b.a_encaisser?.n ? ligne(`<span class="orange">⏳ ${b.a_encaisser.n} commande(s) directe(s) pas encore encaissée(s) — comptées le jour du paiement</span>`, fmt(b.a_encaisser.total)) : ""}
        ${section("Dépenses déductibles")}
        ${detailDepenses(b, "deductibles").map(detail).join("")}
        ${ligne("Total dépenses déductibles", fmt(b.depenses_deductibles), true)}
        ${b.avances_non_remboursees ? ligne(`<span class="orange">⏳ Avances des gérants pas encore remboursées — comptées le jour du remboursement</span>`, fmt(b.avances_non_remboursees)) : ""}
        ${b.depenses_en_attente ? ligne(`<span class="orange">⏳ « Autre » en attente de validation Mairie (non déduites)</span>`, fmt(b.depenses_en_attente)) : ""}
      </table></div>
      <div class="bloc"><table class="liste">
        ${section("Imposition (Art. III)")}
        ${ligne("Bénéfice imposable (CA − dépenses déductibles)", fmt(b.benefice), true)}
        ${ligne("Taux", pourcent(b.taux))}
        ${ligne("Impôt dû", fmt(b.impot), true)}
        ${section("Après impôt (non déductible)")}
        ${ligne("Rémunération des intérimaires", fmt(b.paies))}
        ${ligne("Parts patronales", fmt(b.parts_patronales))}
        ${autres.map(detail).join("")}
        ${ligne("Dépenses non déductibles et en attente", fmt(b.depenses_non_deductibles + b.depenses_en_attente))}
        ${ligne("Dons", fmt(b.dons))}
        ${ligne("Résultat net", fmt(b.resultat_net), true)}
      </table></div></div>`;
  $("#btn-declarer", zone)?.addEventListener("click", async () => {
    if (!(await confirmer(`Confirmer que la déclaration de ${libelleMois(mois)} est faite et l'impôt (${fmt(b.impot)}) payé à la Mairie ?`))) return;
    try { await rpc("valider_declaration", { p_mois: mois }); toast("Déclaration enregistrée."); bilan(zone); } catch (e) { toast(e.message, true); }
  });
  $("#btn-annuler-decl", zone)?.addEventListener("click", async () => {
    if (!(await confirmer("Annuler cette déclaration (enregistrée par erreur) ?", "Annuler la déclaration"))) return;
    await q(table("declarations").delete().eq("mois", mois)); toast("Déclaration annulée."); bilan(zone);
  });
}

// --- Ventes de la caisse -----------------------------------------------------------------------------------
async function ventes(zone) {
  const { debut, fin } = bornesMois(mois);
  let lignes = [];
  const charger = async () => {
    lignes = await q(table("ventes").select("*").gte("date", debut).lt("date", fin).order("date", { ascending: false }));
    const total = lignes.reduce((s, v) => s + v.total, 0), rabais = lignes.reduce((s, v) => s + v.rabais, 0);
    const aEncaisser = lignes.filter((v) => v.mode === "comptant" && !v.recette_id);
    const parArticle = {};
    lignes.forEach((v) => v.lignes.forEach((l) => { parArticle[l.nom] = (parArticle[l.nom] || 0) + l.qte; }));
    const top = Object.entries(parArticle).sort((a, b) => b[1] - a[1]).slice(0, 8);
    zone.innerHTML = `<div class="kpis"><div class="kpi"><div class="etiquette">Commandes</div><div class="valeur">${lignes.length}</div></div>
      <div class="kpi"><div class="etiquette">Vendu</div><div class="valeur">${fmt(total)}</div>${lignes.some((v) => v.mode !== "comptant") ? `<div class="discret">dont ${fmt(lignes.filter((v) => v.mode !== "comptant").reduce((s2, v) => s2 + v.total, 0))} sur facture</div>` : ""}</div>
      <div class="kpi"><div class="etiquette">À encaisser</div><div class="valeur ${aEncaisser.length ? "orange" : ""}">${fmt(aEncaisser.reduce((s2, v) => s2 + v.total, 0))}</div><div class="discret">${aEncaisser.length} commande${aEncaisser.length > 1 ? "s" : ""} directe${aEncaisser.length > 1 ? "s" : ""} pas encore payée${aEncaisser.length > 1 ? "s" : ""}</div></div>
      <div class="kpi"><div class="etiquette">Rabais accordés</div><div class="valeur">${fmt(rabais)}</div></div>
      <div class="kpi"><div class="etiquette">Meilleure vente</div><div class="valeur" style="font-size:20px">${top[0] ? `${echapper(top[0][0])} ×${top[0][1]}` : "—"}</div></div></div>
      <div class="bloc">${tableau(lignes, [
        { titre: "N°", rendu: (v) => `<strong>${v.id}</strong>` + ((v.modifications || []).length ? ` <span class="discret" title="Corrigée">✏️</span>` : "") },
        { titre: "Date", rendu: (v) => dateCourte(v.date, true) },
        { titre: "Commande", rendu: (v) => echapper(v.lignes.map((l) => `${l.qte}× ${l.nom}`).join(", ")) },
        { titre: "Tarif / rabais", rendu: (v) => [v.ajustement ? `<span class="badge">${echapper(v.tarif)} ${v.ajustement > 0 ? "+" : ""}${fmt(v.ajustement)}</span>` : "",
          v.rabais ? `<span class="badge vert">−${fmt(v.rabais)}${v.motif_rabais ? " · " + echapper(v.motif_rabais) : ""}</span>` : ""].join(" ") },
        { titre: "Client", rendu: (v) => `${echapper(v.client_nom || "De passage")} <span class="discret">${echapper(TYPES_CLIENT[v.type_client] || "")}</span>`
          + (v.mode === "semaine" ? `<div><span class="badge orange">📅 ${v.facture_id ? "facturée" : "facture du lundi"}</span></div>`
            : v.mode === "facture" ? '<div><span class="badge orange">🧾 sur facture</span></div>'
            : v.recette_id ? (v.paye_le ? `<div class="discret">💵 payée le ${dateCourte(v.paye_le)}</div>` : "") : '<div><span class="badge orange">⏳ à encaisser</span></div>') },
        { titre: "Vendeur", rendu: (v) => echapper(v.vendeur || "—") },
        { titre: "Total", classe: "droite", rendu: (v) => `<strong>${fmt(v.total)}</strong>` },
      ], { vide: "Aucune vente ce mois-ci.", actions: (v) => (v.mode === "comptant" && !v.recette_id ? `<button class="btn petit vert" data-action="encaisser">💵 Encaisser</button> `
          : v.mode === "comptant" ? `<button class="btn petit icone" data-action="desencaisser" title="Annuler l'encaissement (redevient « à encaisser »)">↩︎</button> ` : "")
          + `<button class="btn petit icone" data-action="modifier" title="Modifier (client, date, articles…)">✏️</button> <button class="btn petit" data-action="annuler" title="Annuler la vente">Annuler</button>`,
        pied: `<td colspan="6">Total</td><td class="droite">${fmt(total)}</td><td></td>` })}</div>`;
  };
  brancherActions(zone, () => lignes, {
    modifier: async (v) => { if (await modifierVente(v)) charger(); },
    encaisser: async (v) => { if (await encaisserVente(v)) charger(); },
    desencaisser: async (v) => {
      if (!(await confirmer(`Annuler l'encaissement de la commande n°${v.id} (${fmt(v.total)}) ? La recette est retirée ; la commande redevient « à encaisser ».`, "Annuler l'encaissement"))) return;
      await rpc("annuler_encaissement_vente", { p_id: v.id }); toast("Encaissement annulé."); charger();
    },
    annuler: async (v) => {
      if (!(await confirmer(`Annuler la vente n°${v.id} (${fmt(v.total)}) ? ${v.mode === "comptant" ? "La recette sera retirée de la compta." : "Elle ne sera pas facturée."}`, "Annuler la vente"))) return;
      await rpc("annuler_vente", { p_id: v.id }); toast("Vente annulée."); charger();
    },
  });
  await charger();
}

// --- Recettes ------------------------------------------------------------------------------------------------
async function recettes(zone) {
  const { debut, fin } = bornesMois(mois);
  let lignes = [], noms = {};
  const champs = async () => [
    { nom: "montant", libelle: "Montant ($)", type: "argent", requis: true },
    { nom: "date", libelle: "Date", type: "date", defaut: new Date().toISOString() },
    { nom: "client_id", libelle: "Client enregistré", type: "choix", entier: true, options: [["", "— Aucun —"], ...(await clients()).map((c) => [c.id, c.nom])] },
    { nom: "type_client", libelle: "Type de client", type: "choix", options: options(TYPES_CLIENT), aide: "Ignoré si un client enregistré est choisi." },
    { nom: "description", libelle: "Description", plein: true, requis: true },
  ];
  const charger = async () => {
    [lignes, noms] = await Promise.all([q(table("recettes").select("*").gte("date", debut).lt("date", fin).order("date", { ascending: false })), nomsClients()]);
    const total = lignes.reduce((s, r) => s + r.montant, 0);
    zone.innerHTML = `<div class="bloc"><div class="bloc-tete"><h2 class="titre-bloc">💰 Recettes — ${fmt(total)}</h2><span class="espace"></span>
      <button class="btn principal" data-action="ajouter">+ Ajouter une recette</button></div>
      ${tableau(lignes, [
        { titre: "Date", rendu: (r) => dateCourte(r.date, true) },
        { titre: "Description", rendu: (r) => echapper(r.description || "") + (r.vente_id ? ' <span class="badge">caisse</span>' : r.facture_id ? ' <span class="badge">facture</span>' : "") },
        { titre: "Client", rendu: (r) => `${echapper(noms[r.client_id] || "")} <span class="discret">${echapper(TYPES_CLIENT[r.type_client] || r.type_client)}</span>` },
        { titre: "Montant", classe: "droite", rendu: (r) => `<strong>${fmt(r.montant)}</strong>` },
      ], { vide: "Aucune recette ce mois-ci.", actions: (r) => r.vente_id ? "" : `<button class="btn petit icone" data-action="supprimer" title="Supprimer">🗑</button>`,
        pied: `<td colspan="3">Total</td><td class="droite">${fmt(total)}</td><td></td>` })}</div>`;
  };
  brancherActions(zone, () => lignes, {
    ajouter: async () => formulaireEnFenetre("Nouvelle recette", await champs(), { type_client: "particulier" }, async (o) => {
      if (o.client_id) o.type_client = (await clients()).find((c) => c.id === o.client_id)?.type || o.type_client;
      if (!o.montant) throw new Error("Le montant doit être supérieur à 0.");
      await q(table("recettes").insert({ ...o, date: o.date || new Date().toISOString() })); toast("Recette enregistrée."); charger();
    }),
    supprimer: async (r) => {
      const msg = r.facture_id ? "Supprimer cette recette ? La facture liée redeviendra « impayée »." : "Supprimer cette recette ?";
      if (!(await confirmer(msg, "Supprimer"))) return;
      await q(table("recettes").delete().eq("id", r.id)); toast("Recette supprimée."); charger();
    },
  });
  await charger();
}

// --- Dépenses -----------------------------------------------------------------------------------------------
async function depenses(zone) {
  const { debut, fin } = bornesMois(mois);
  let lignes = [];
  const champs = [
    { nom: "montant", libelle: "Montant ($)", type: "argent", requis: true },
    { nom: "date", libelle: "Date", type: "date", defaut: new Date().toISOString() },
    { nom: "categorie", libelle: "Catégorie", type: "choix", options: options(CATEGORIES_DEPENSE), requis: true, plein: true,
      aide: "Déductibles : matières premières, services, essence, fournitures. « Autre » : seulement après validation de la Mairie." },
    { nom: "fournisseur", libelle: "Fournisseur", requis: true },
    { nom: "description", libelle: "Détail" },
    { nom: "justificatif", libelle: "Justificatif (lien de la capture)", plein: true, max: 500 },
    { nom: "avance_par", libelle: "Avancé par (gérant)", aide: "Vide = payé par l'entreprise. Rempli = l'entreprise lui doit ce montant jusqu'au remboursement." },
    { nom: "validee_mairie", libelle: "Validée par la Mairie (catégorie « Autre »)", type: "case" },
    { nom: "ref_validation", libelle: "Référence de validation Mairie" },
  ];
  const etat = (d) => d.categorie === "non_deductible" ? '<span class="badge rouge">non déductible</span>'
    : d.categorie === "autre" && !d.validee_mairie ? '<span class="badge orange">attente Mairie</span>' : '<span class="badge vert">déductible</span>';
  const charger = async () => {
    lignes = await q(table("depenses").select("*").gte("date", debut).lt("date", fin).order("date", { ascending: false }));
    const total = lignes.reduce((s, d) => s + d.montant, 0);
    zone.innerHTML = `<div class="bloc"><div class="bloc-tete"><h2 class="titre-bloc">📉 Dépenses — ${fmt(total)}</h2><span class="espace"></span>
      <button class="btn principal" data-action="ajouter">+ Ajouter une dépense</button></div>
      ${tableau(lignes, [
        { titre: "Date", rendu: (d) => dateCourte(d.date) },
        { titre: "Catégorie", rendu: (d) => `${echapper(CATEGORIES_DEPENSE[d.categorie]?.split(" (")[0].split(" —")[0] || d.categorie)} ${etat(d)}` },
        { titre: "Fournisseur", rendu: (d) => echapper(d.fournisseur || "") + (d.description ? `<div class="discret">${echapper(d.description)}</div>` : "")
          + (d.avance_par ? `<div><span class="badge ${d.rembourse_le ? "vert" : "orange"}">💸 avancé par ${echapper(d.avance_par)} · ${d.rembourse_le ? "remboursé" : "à rembourser"}</span></div>` : "") },
        { titre: "Justificatif", rendu: (d) => d.justificatif ? (/^https?:\/\//.test(d.justificatif) ? `<a href="${echapper(d.justificatif)}" target="_blank" rel="noopener">voir</a>` : echapper(d.justificatif)) : "" },
        { titre: "Montant", classe: "droite", rendu: (d) => `<strong>${fmt(d.montant)}</strong>` },
      ], { vide: "Aucune dépense ce mois-ci.", actions: (d) => (d.categorie === "autre" && !d.validee_mairie ? `<button class="btn petit vert" data-action="valider">Validée Mairie</button> ` : "")
        + `<button class="btn petit icone" data-action="modifier" title="Modifier">✏️</button> <button class="btn petit icone" data-action="supprimer" title="Supprimer">🗑</button>`,
        pied: `<td colspan="4">Total</td><td class="droite">${fmt(total)}</td><td></td>` })}</div>`;
  };
  const enregistrer = (id) => async (o) => {
    if (!o.montant) throw new Error("Le montant doit être supérieur à 0.");
    if (o.categorie === "autre" && !o.justificatif) throw new Error("Une dépense « Autre » doit avoir un justificatif (Art. III).");
    if (o.categorie !== "autre") o.validee_mairie = false;
    o.date = o.date || new Date().toISOString();
    await q(id ? table("depenses").update(o).eq("id", id) : table("depenses").insert(o));
    toast("Dépense enregistrée."); charger();
  };
  brancherActions(zone, () => lignes, {
    ajouter: () => formulaireEnFenetre("Nouvelle dépense", champs, { categorie: "matieres_premieres" }, enregistrer(null)),
    modifier: (d) => formulaireEnFenetre("Modifier la dépense", champs, d, enregistrer(d.id)),
    valider: async (d) => { await q(table("depenses").update({ validee_mairie: true }).eq("id", d.id)); toast("Validée : elle est maintenant déductible."); charger(); },
    supprimer: async (d) => { if (await confirmer(`Supprimer la dépense de ${fmt(d.montant)} ?`, "Supprimer")) { await q(table("depenses").delete().eq("id", d.id)); toast("Dépense supprimée."); charger(); } },
  });
  await charger();
}

// --- Dons ---------------------------------------------------------------------------------------------------
async function dons(zone) {
  const { debut, fin } = bornesMois(mois);
  const reglages = await q(table("reglages").select("plafond_dons, periode_dons").eq("id", 1).single());
  let lignes = [];
  const champs = [
    { nom: "montant", libelle: "Valeur du don ($)", type: "argent", requis: true },
    { nom: "date", libelle: "Date", type: "date", defaut: new Date().toISOString() },
    { nom: "beneficiaire", libelle: "Structure bénéficiaire", requis: true },
    { nom: "type_beneficiaire", libelle: "Type", type: "choix", options: options(BENEFICIAIRES) },
    { nom: "nature", libelle: "Nature", type: "choix", options: options(NATURES_DON) },
    { nom: "description", libelle: "Détail" },
  ];
  const charger = async () => {
    lignes = await q(table("dons").select("*").gte("date", debut).lt("date", fin).order("date", { ascending: false }));
    const total = lignes.reduce((s, d) => s + d.montant, 0);
    const periode = { mois: "par mois", annee: "par an", don: "par don" }[reglages.periode_dons];
    zone.innerHTML = `<div class="bloc"><div class="bloc-tete"><h2 class="titre-bloc">🤝 Dons — ${fmt(total)}</h2>
      <span class="discret">plafond ${fmt(reglages.plafond_dons * 100)} ${periode}</span><span class="espace"></span>
      <button class="btn principal" data-action="ajouter">+ Ajouter un don</button></div>
      ${tableau(lignes, [
        { titre: "Date", rendu: (d) => dateCourte(d.date) },
        { titre: "Bénéficiaire", rendu: (d) => `${echapper(d.beneficiaire)} <span class="discret">${echapper(BENEFICIAIRES[d.type_beneficiaire])}</span>` },
        { titre: "Nature", rendu: (d) => echapper(NATURES_DON[d.nature]) + (d.description ? `<div class="discret">${echapper(d.description)}</div>` : "") },
        { titre: "Montant", classe: "droite", rendu: (d) => `<strong>${fmt(d.montant)}</strong>` },
      ], { vide: "Aucun don ce mois-ci.", actions: () => `<button class="btn petit icone" data-action="supprimer" title="Supprimer">🗑</button>` })}</div>`;
  };
  brancherActions(zone, () => lignes, {
    ajouter: () => formulaireEnFenetre("Nouveau don", champs, { type_beneficiaire: "association", nature: "monetaire" }, async (o) => {
      if (!o.montant) throw new Error("Le montant doit être supérieur à 0.");
      await q(table("dons").insert({ ...o, date: o.date || new Date().toISOString() })); toast("Don enregistré."); charger();
    }),
    supprimer: async (d) => { if (await confirmer(`Supprimer le don à ${d.beneficiaire} ?`, "Supprimer")) { await q(table("dons").delete().eq("id", d.id)); charger(); } },
  });
  await charger();
}
