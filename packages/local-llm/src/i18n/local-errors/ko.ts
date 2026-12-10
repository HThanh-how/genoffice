import { copy as zh } from './zh'
export const copy = {
  busy: '로컬 모델이 이전 요청을 아직 처리하고 있습니다. 완료될 때까지 기다리거나 중지를 누른 뒤 다시 보내 주세요.',
  notReady:
    '로컬 모델이 준비되지 않았습니다. 설정을 열고 로컬 채팅 모델을 다운로드하거나 다시 불러온 뒤 다시 시도해 주세요.',
  contextOverflow:
    '대화가 로컬 모델에 비해 너무 깁니다. 새 대화를 시작하거나 설정에서 컨텍스트 크기를 늘려 주세요.',
  insufficientRam:
    '로컬 모델을 실행하기에 여유 메모리가 부족합니다(최소 2.5 GiB 필요). 다른 프로그램을 닫은 뒤 다시 시도해 주세요.',
  nativeCrash:
    '로컬 모델 프로세스가 예기치 않게 중지되었습니다. 요청을 다시 보내 주세요. 자동으로 다시 시작됩니다.',
  modelDamaged:
    '로컬 모델 파일이 없거나 손상되었습니다. 설정을 열고 모델을 삭제한 뒤 다시 다운로드해 주세요.',
} satisfies Record<keyof typeof zh, string>
