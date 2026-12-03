// Routeur du site : #/caisse (libre) et l'espace gérant (code).
import { connecter, deconnecter, definirCode, etatAcces, sessionActive } from "./api.js?v=20261203181911";
import { $, echapper, messageErreur, toast } from "./outils.js?v=20261203181911";

const PAGES = [
  { id: "caisse", titre: "Caisse", libre: true, module: () => import("./vues/caisse.js?v=20261203181911") },
  { id: "cuisine", titre: "Cuisine", libre: true, module: () => import("./vues/cuisine.js?v=20261203181911") },
  { id: "tableau", titre: "Tableau de bord", module: () => import("./vues/tableau.js?v=20261203181911") },
  { id: "compta", titre: "Compta", module: () => import("./vues/compta.js?v=20261203181911") },
  { id: "factures", titre: "Devis & factures", module: () => import("./vues/documents.js?v=20261203181911") },
  { id: "clients", titre: "Clients", module: () => import("./vues/clients.js?v=20261203181911") },
  { id: "stock", titre: "Stock & achats", module: () => import("./vues/stock.js?v=20261203181911") },
  { id: "interim", titre: "Intérim", module: () => import("./vues/interim.js?v=20261203181911") },
  { id: "organisation", titre: "Tâches & agenda", module: () => import("./vues/organisation.js?v=20261203181911") },
  { id: "carte", titre: "Carte & réglages", module: () => import("./vues/carte.js?v=20261203181911") },
];

let session = null;
let nettoyage = null;
let rendu = 0;  // chaque affichage a son numéro : un affichage dépassé n'écrit plus rien

function route() {
  const [id, ...reste] = (location.hash.replace(/^#\/?/, "") || "caisse").split("/");
  return { id, params: reste.map(decodeURIComponent) };
}

function dessinerEntete() {
  const { id } = route();
  const visibles = session ? PAGES : PAGES.filter((p) => p.libre);
  $("#nav").innerHTML = visibles.map((p) =>
    `<a href="#/${p.id}" ${p.id === id ? 'aria-current="page"' : ""}>${echapper(p.titre)}</a>`).join("")
    + (session ? "" : `<a href="#/tableau" ${!PAGES.some((p) => p.libre && p.id === id) ? 'aria-current="page"' : ""}>Espace gérant</a>`);
  const compte = $("#puce-compte");
  compte.innerHTML = session ? '🔓<span class="texte-compte"> Gérant · Déconnexion</span>' : '🔒<span class="texte-compte"> Gérant</span>';
  $("#nav [aria-current]")?.scrollIntoView({ inline: "center", block: "nearest" });   // menu étroit (téléphone)
  compte.title = session ? "Se déconnecter de l'espace gérant" : "Ouvrir l'espace gérant";
}

async function pageConnexion(vue, cible) {
  let premier = false;
  try { premier = !(await etatAcces(true)).code_defini; } catch { /* base injoignable : formulaire normal */ }
  if (!vue.isConnected) return;
  vue.innerHTML = premier ? `<div class="ecran-centre"><div class="fenetre">
    <h3>Choisis le code gérant</h3>
    <p class="discret">Première ouverture de l'espace gérant : choisis le code que les gérants taperont pour entrer
      (4 caractères minimum). Tu pourras le changer dans « Carte &amp; réglages ».</p>
    <form class="form" id="form-code"><label class="plein">Nouveau code
      <input type="password" name="code" autocomplete="new-password" required></label>
      <label class="plein">Confirme le code
      <input type="password" name="confirmation" autocomplete="new-password" required></label></form>
    <div class="actions"><a class="btn" href="#/caisse">Retour à la caisse</a><button class="btn principal" id="btn-code" type="button">Enregistrer le code</button></div>
  </div></div>` : `<div class="ecran-centre"><div class="fenetre">
    <h3>Espace gérant</h3>
    <p class="discret">Compta, factures, clients, intérim, tâches… Entre le code gérant.</p>
    <form class="form" id="form-code"><label class="plein">Code gérant
      <input type="password" name="code" autocomplete="current-password" required></label></form>
    <div class="actions"><a class="btn" href="#/caisse">Retour à la caisse</a><button class="btn principal" id="btn-code" type="button">Entrer</button></div>
  </div></div>`;
  const form = $("#form-code", vue), bouton = $("#btn-code", vue);
  const valider = async () => {
    const code = form.elements.code.value;
    if (!code) return;
    if (premier && code !== form.elements.confirmation.value) { toast("Les deux codes ne sont pas identiques.", true); return; }
    bouton.disabled = true;
    try {
      if (premier) { await definirCode(code); toast("Code gérant enregistré. Bienvenue !"); }
      else { await connecter(code); toast("Bienvenue dans l'espace gérant."); }
      afficher(cible);
    } catch (err) { toast(messageErreur(err), true); form.elements.code.select(); }
    finally { bouton.disabled = false; }
  };
  bouton.addEventListener("click", valider);
  form.addEventListener("submit", (e) => { e.preventDefault(); valider(); });
  form.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); valider(); } });
  setTimeout(() => form.elements.code.focus(), 30);
}

async function afficher() {
  const jeton = ++rendu;
  const { id, params } = route();
  // Pages gérant : on revérifie le jeton auprès de la base (code changé ailleurs, session expirée…)
  session = await sessionActive(id === "imprimer" || !(PAGES.find((p) => p.id === id) || PAGES[0]).libre);
  if (jeton !== rendu) return;
  dessinerEntete();
  if (typeof nettoyage === "function") { try { nettoyage(); } catch { /* rien */ } }
  nettoyage = null;
  document.querySelectorAll(".voile").forEach((v) => v.remove());   // fenêtre restée ouverte d'une autre page
  // Nouveau conteneur à chaque page : une page encore en chargement écrit dans l'ancien, détaché
  const vue = document.createElement("div");
  $("#vue").replaceChildren(vue);
  if (id === "imprimer") {
    if (!session) return pageConnexion(vue);
    const m = await import("./vues/imprimer.js?v=20261203181911");
    nettoyage = await m.afficher(vue, params);
    return;
  }
  const page = PAGES.find((p) => p.id === id) || PAGES[0];
  if (!page.libre && !session) return pageConnexion(vue);
  document.title = `${page.titre} — Le Dispatch`;
  vue.innerHTML = `<div class="page"><div class="vide">Chargement…</div></div>`;
  try {
    const m = await page.module();
    if (jeton !== rendu) return;
    const fin = await m.afficher(vue, params, { session });
    if (jeton === rendu) nettoyage = fin; else if (typeof fin === "function") fin();
  } catch (err) {
    if (jeton !== rendu) return;  // erreur d'une page déjà quittée : on l'ignore
    console.error(err);
    vue.innerHTML = `<div class="page"><div class="bloc"><h2 class="titre-bloc">Oups</h2><p>${echapper(messageErreur(err))}</p>
      <button class="btn" onclick="location.reload()">Recharger</button></div></div>`;
  }
}

// Version de test : bandeau bien visible + remise à zéro des données fictives
if (window.DISPATCH?.essai) {
  const b = document.createElement("div");
  b.className = "bandeau-essai";
  b.innerHTML = `🧪 <strong>VERSION DE TEST</strong> — données fictives, enregistrées seulement sur cet appareil. La vraie base n'est pas touchée.
    Code gérant : <strong>essai</strong>. <button class="lien" type="button" id="essai-zero">Remettre à zéro</button>`;
  document.body.prepend(b);
  document.body.classList.add("essai");
  $("#essai-zero").onclick = async () => {
    if (!confirm("Effacer toutes les données de test de cet appareil et repartir des données d'exemple ?")) return;
    (await import("./essai/backend.js?v=20261203181911")).reinitialiser();
  };
  $("#vue").innerHTML = `<div class="page"><div class="vide">🧪 Préparation de la base de test… (quelques secondes la première fois)</div></div>`;
}

$("#puce-compte").addEventListener("click", async () => {
  if (session) { await deconnecter(); toast("Déconnecté."); location.hash = "#/caisse"; afficher(); }
  else location.hash = "#/tableau";
});
window.addEventListener("hashchange", afficher);
afficher();
