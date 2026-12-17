import { copy as zh } from './zh'
export const copy = {
  busy: 'O modelo local ainda está processando a solicitação anterior. Aguarde a conclusão ou clique em Parar e envie novamente.',
  notReady:
    'O modelo local não está pronto. Abra as Configurações, baixe ou recarregue o modelo de chat local e tente novamente.',
  contextOverflow:
    'A conversa está longa demais para o modelo local. Inicie uma nova conversa ou aumente o tamanho do contexto nas Configurações.',
  insufficientRam:
    'Memória livre insuficiente para executar o modelo local (é necessário pelo menos 2.5 GiB). Feche outros programas e tente novamente.',
  nativeCrash:
    'O processo do modelo local foi interrompido inesperadamente. Envie a solicitação novamente; ele será reiniciado automaticamente.',
  modelDamaged:
    'O arquivo do modelo local está ausente ou danificado. Abra as Configurações, exclua o modelo e baixe-o novamente.',
} satisfies Record<keyof typeof zh, string>
