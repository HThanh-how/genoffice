import { copy as zh } from './zh'
export const copy = {
  busy: 'A helyi modell még az előző kérésen dolgozik. Várjon, amíg befejezi, vagy nyomja meg a Leállítás gombot, majd küldje újra.',
  notReady:
    'A helyi modell nem áll készen. Nyissa meg a Beállításokat, töltse le vagy töltse újra a helyi csevegőmodellt, majd próbálja újra.',
  contextOverflow:
    'A beszélgetés túl hosszú a helyi modell számára. Indítson új beszélgetést, vagy növelje a kontextusméretet a Beállításokban.',
  insufficientRam:
    'Nincs elég szabad memória a helyi modell futtatásához (legalább 2.5 GiB szükséges). Zárja be a többi programot, majd próbálja újra.',
  nativeCrash:
    'A helyi modell folyamata váratlanul leállt. Küldje el újra a kérést; a folyamat automatikusan újraindul.',
  modelDamaged:
    'A helyi modell fájlja hiányzik vagy sérült. Nyissa meg a Beállításokat, törölje a modellt, majd töltse le újra.',
} satisfies Record<keyof typeof zh, string>
