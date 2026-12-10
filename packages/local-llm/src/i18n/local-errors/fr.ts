import { copy as zh } from './zh'
export const copy = {
  busy: 'Le modèle local traite encore la demande précédente. Attendez qu’il ait terminé ou appuyez sur Arrêter, puis envoyez à nouveau.',
  notReady:
    'Le modèle local n’est pas prêt. Ouvrez les Paramètres, téléchargez ou rechargez le modèle de chat local, puis réessayez.',
  contextOverflow:
    'La conversation est trop longue pour le modèle local. Commencez une nouvelle conversation ou augmentez la taille du contexte dans les Paramètres.',
  insufficientRam:
    'Mémoire libre insuffisante pour exécuter le modèle local (au moins 2.5 GiB sont nécessaires). Fermez les autres programmes et réessayez.',
  nativeCrash:
    'Le processus du modèle local s’est arrêté de façon inattendue. Renvoyez la demande ; il redémarre automatiquement.',
  modelDamaged:
    'Le fichier du modèle local est manquant ou endommagé. Ouvrez les Paramètres, supprimez le modèle puis téléchargez-le à nouveau.',
} satisfies Record<keyof typeof zh, string>
