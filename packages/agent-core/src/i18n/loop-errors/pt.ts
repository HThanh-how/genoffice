import { copy as zh } from './zh'
export const copy = {
  noReply: 'O modelo não retornou nenhuma resposta. Reformule sua solicitação ou tente novamente.',
  noResults:
    'As ferramentas não retornaram um resultado utilizável: nenhum conteúdo correspondente foi encontrado ou a consulta falhou. Tente palavras-chave diferentes ou uma solicitação mais específica e verifique se os arquivos estão disponíveis.',
  completed: 'As ações solicitadas foram concluídas, mas o modelo não escreveu nenhum resumo.',
  generationLimit:
    'A resposta ficou longa demais ou começou a se repetir, então a geração foi interrompida. A parte já escrita foi mantida; tente uma solicitação mais curta e específica.',
  inputUnusable:
    'A entrada da ferramenta não pôde ser usada (não foi possível interpretá-la, estava truncada ou sem argumentos obrigatórios) {n} vezes seguidas; as novas tentativas foram interrompidas. Envie a solicitação novamente.',
  allErrors:
    'Todas as chamadas de ferramenta falharam por {n} turnos seguidos; a execução foi interrompida. Envie a solicitação novamente.',
  redundant:
    'O modelo continuou relendo o mesmo material ou obtendo o mesmo resultado por {n} turnos sem avançar; a execução foi interrompida. Envie a solicitação novamente.',
  identical:
    'O modelo repetiu exatamente o mesmo turno sem avançar; a execução foi interrompida. Envie a solicitação novamente.',
  streamTooLong:
    'O modelo gerou mais de {mib} MiB em um único turno; a execução foi interrompida. Envie a solicitação novamente.',
} satisfies Record<keyof typeof zh, string>
