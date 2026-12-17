import { copy as zh } from './zh'
export const copy = {
  noReply: 'Le modèle n’a fourni aucune réponse. Veuillez reformuler votre demande ou réessayer.',
  noResults:
    'Les outils n’ont pas fourni de résultat exploitable : aucun contenu correspondant n’a été trouvé, ou la recherche a échoué. Essayez d’autres mots-clés ou une demande plus précise, et vérifiez que les fichiers sont disponibles.',
  completed: 'Les actions demandées ont été effectuées, mais le modèle n’a rédigé aucun résumé.',
  generationLimit:
    'La réponse est devenue trop longue ou s’est mise à se répéter, la génération a donc été arrêtée. La partie déjà rédigée est conservée ; essayez une demande plus courte et plus précise.',
  inputUnusable:
    'Les données d’entrée de l’outil étaient inutilisables (illisibles, tronquées ou sans les arguments requis) {n} fois de suite ; les nouvelles tentatives ont été arrêtées. Veuillez renvoyer la demande.',
  allErrors:
    'Tous les appels d’outils ont échoué pendant {n} tours consécutifs ; l’exécution a été arrêtée. Veuillez renvoyer la demande.',
  redundant:
    'Le modèle a continué à relire le même contenu ou à obtenir le même résultat pendant {n} tours, sans progresser ; l’exécution a été arrêtée. Veuillez renvoyer la demande.',
  identical:
    'Le modèle a répété exactement le même tour sans progresser ; l’exécution a été arrêtée. Veuillez renvoyer la demande.',
  streamTooLong:
    'Le modèle a généré plus de {mib} MiB en un seul tour ; l’exécution a été arrêtée. Veuillez renvoyer la demande.',
} satisfies Record<keyof typeof zh, string>
