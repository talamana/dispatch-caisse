// Valider le paiement d'une commande directe : le revenu compte dans la compta à la date du paiement.
import { rpc } from "./api.js?v=20261203181911";
import { $, depuisChamp, echapper, fenetre, fmt, toast, versChamp } from "./outils.js?v=20261203181911";

export async function encaisserVente(v, par = null) {
  const ok = await fenetre({
    titre: `Encaisser la commande n°${v.id}`,
    contenu: `<p><strong>${fmt(v.total)}</strong>${v.client || v.client_nom ? ` — ${echapper(v.client || v.client_nom)}` : ""}</p>
      <form class="form"><label class="plein">Date du paiement<input type="date" name="date" value="${versChamp(new Date().toISOString())}"></label></form>
      <p class="discret">Le revenu compte dans la déclaration du mois du paiement (commande le 28, payée le 3 du mois suivant → mois suivant).</p>`,
    boutons: [{ texte: "Annuler" }, { texte: "💵 Payé", classe: "principal", action: async (z) => {
      const d = $("[name=date]", z).value;
      if (!d) throw new Error("Indique la date du paiement.");
      await rpc("encaisser_vente", { p_id: v.id, p_quand: depuisChamp(d, false), p_par: par });
    } }],
  });
  if (ok) toast(`💵 Commande n°${v.id} encaissée.`);
  return !!ok;
}
