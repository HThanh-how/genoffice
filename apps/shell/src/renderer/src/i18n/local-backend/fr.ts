import type { zh } from './zh'

export const copy = {
  using: 'Exécution sur : {name}',
  cpu: 'CPU',
  fellBack: 'Le backend GPU n’a pas pu démarrer : le modèle s’exécute sur le CPU.',
  fellBackLowMemory: 'Pas assez de mémoire libre pour le GPU : le modèle s’exécute sur le CPU.',
  fellBackPrevious:
    'Une exécution GPU précédente ne s’est pas terminée : le modèle s’exécute sur le CPU. Choisissez Vulkan pour réessayer.',
  gpuNote:
    '« auto » utilise la carte graphique (Vulkan) quand un pilote fonctionnel est trouvé et revient au CPU s’il ne peut pas démarrer. « cpu » n’utilise jamais la carte graphique. Un changement s’applique au prochain chargement du modèle.',
} satisfies Record<keyof typeof zh, string>
