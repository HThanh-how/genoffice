import type { zh } from './zh'

export const copy = {
  using: '使用中のバックエンド: {name}',
  cpu: 'CPU',
  fellBack: 'GPU バックエンドを起動できなかったため、モデルは CPU で動作しています。',
  fellBackLowMemory: 'GPU に使える空きメモリが足りないため、モデルは CPU で動作しています。',
  fellBackPrevious:
    '前回の GPU 実行が完了しなかったため、モデルは CPU で動作しています。Vulkan を選ぶと再試行できます。',
  gpuNote:
    '「auto」は動作するドライバーが見つかればグラフィックスカード (Vulkan) を使い、起動できなければ CPU に切り替えます。「cpu」は常にプロセッサのみを使います。変更は次回モデルを読み込むときに反映されます。',
} satisfies Record<keyof typeof zh, string>
