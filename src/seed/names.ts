// Word lists for fictitious French companies. Any resemblance to a real
// company is coincidental.
export const NOMS = [
  "Martin", "Bernard", "Dubois", "Durand", "Lefèvre", "Moreau", "Laurent", "Simon",
  "Michel", "Garnier", "Rousseau", "Fontaine", "Chevalier", "Robin", "Masson", "Sanchez",
  "Gauthier", "Perrin", "Morel", "Girard", "André", "Mercier", "Blanc", "Guérin",
  "Boyer", "Roussel", "Lemoine", "Brunet", "Faure", "Rolland", "Picard", "Renaud",
  "Leclerc", "Caron", "Aubert", "Dumont", "Marchal", "Barbier", "Brun", "Meunier",
  "Lacroix", "Roche", "Colin", "Vidal", "Carpentier", "Hubert", "Lemaire", "Royer",
  "Joly", "Huet", "Benoît", "Bouvier", "Charpentier", "Poirier", "Langlois", "Dupuis",
  "Besson", "Tessier", "Pelletier", "Lebrun", "Vasseur", "Marechal", "Collet", "Hamel",
] as const;

export const ACTIVITES = [
  "Boulangerie", "Transports", "Garage", "Plomberie", "Électricité", "Menuiserie",
  "Imprimerie", "Pharmacie", "Hôtel", "Restaurant", "Cabinet", "Laboratoire",
  "Maçonnerie", "Paysages", "Logistique", "Informatique", "Optique", "Peinture",
  "Couverture", "Ambulances", "Traiteur", "Carrosserie", "Serrurerie", "Nettoyage",
] as const;

export const FORMES = ["SARL", "SAS", "SA", "EURL", "SASU"] as const;

export const VILLES = [
  "Lyon", "Villeurbanne", "Grenoble", "Annecy", "Chambéry", "Valence", "Saint-Étienne",
  "Mâcon", "Bourg-en-Bresse", "Vienne", "Roanne", "Clermont-Ferrand", "Dijon",
  "Besançon", "Montélimar", "Aix-les-Bains", "Oyonnax", "Villefranche-sur-Saône",
] as const;

export const OBJETS = [
  "Formation sécurité incendie", "Maintenance extincteurs", "Audit conformité ERP",
  "Formation SST", "Vérification annuelle", "Prestation de conseil", "Location matériel",
  "Contrat d'entretien", "Fourniture signalétique", "Formation habilitation électrique",
  "Exercice d'évacuation", "Formation manipulation extincteurs",
] as const;

export const MOTIFS_AVOIR = [
  "Remise commerciale", "Annulation session", "Erreur de facturation",
  "Geste commercial", "Prestation non réalisée",
] as const;
