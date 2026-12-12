(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.WorkDomains = factory();
})(function () {
  'use strict';

  const definitions = [
    { id: 'heavy', label: 'Travaux lourds', fields: [
      ['areas', 'Zones et transformations', 'Pièces ou niveaux concernés, cloisons, ouvertures, redistribution ou extension souhaitée.'],
      ['existing', 'État existant et documents', 'Plans disponibles, matériaux connus, désordres visibles et travaux déjà réalisés.'],
      ['constraints', 'Contraintes de réalisation', 'Occupation, accès, copropriété ou autorisations connues. Précisez les éléments à conserver.']
    ] },
    { id: 'energy', label: 'Efficacité énergétique', fields: [
      ['comfort', 'Inconfort et objectif', 'Pièces froides ou chaudes, humidité, courants d’air et améliorations recherchées.'],
      ['equipment', 'Isolation, chauffage et ventilation', 'Isolation et fenêtres connues, chauffage, eau chaude et ventilation en place.'],
      ['evidence', 'DPE et consommations', 'Classe et date du DPE, consommations annuelles si disponibles et travaux énergétiques déjà réalisés.']
    ] },
    { id: 'finishes', label: 'Embellissement', fields: [
      ['areas', 'Pièces et surfaces à traiter', 'Pièces prioritaires, sols, murs, plafonds, éclairage ou mobilier à revoir.'],
      ['style', 'Ambiance et références', 'Matériaux, couleurs, photos ou références de produits que vous aimez.'],
      ['keep', 'Éléments à conserver et usages', 'Mobilier, équipements, contraintes d’entretien et besoins du quotidien.']
    ] }
  ];

  function normalizeSelection(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return Object.fromEntries(definitions.map(({ id }) =>
      [id, typeof value[id] === 'boolean' ? value[id] : null]));
  }

  function normalizeAnswers(domain, value) {
    return Object.fromEntries(domain.fields.map(([id]) => [
      id, typeof value?.[id] === 'string' ? value[id].trim().slice(0, 1000) : ''
    ]));
  }

  function notePayload(note) {
    try {
      return (typeof note?.internal_notes === 'string'
        ? JSON.parse(note.internal_notes) : note?.internal_notes) || {};
    } catch {
      return {};
    }
  }

  function active(selection) {
    return definitions.filter(({ id }) => selection?.[id] === true);
  }

  return { definitions, normalizeSelection, normalizeAnswers, notePayload, active };
});
