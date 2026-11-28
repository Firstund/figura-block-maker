// Figura 아바타 패키지 (avatar.json + model.bbmodel + texture.png + script.lua)
import { strToU8, zipSync } from 'fflate'

export interface AvatarOptions {
  name: string
  authors: string
  description: string
  hideArmor: boolean
  hideCape: boolean
  breathing: boolean
}

export function avatarJson(o: AvatarOptions): string {
  const authors = o.authors
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const j: Record<string, unknown> = {
    name: o.name || 'Block Avatar',
    description: o.description || 'Figura Block Maker로 만든 블록 아바타',
    authors: authors.length ? authors : ['Firstund'],
    color: '#5ac8fa',
  }
  return JSON.stringify(j, null, 2)
}

export function scriptLua(o: AvatarOptions): string {
  const lines = [
    '-- Figura Block Maker 가 만든 스크립트',
    '-- 기본(바닐라) 플레이어 모델 숨기기 → 블록 모델만 보임',
    'vanilla_model.PLAYER:setVisible(false)',
  ]
  if (o.hideArmor) lines.push('-- 갑옷 숨기기 (모양이 달라 겹쳐 보이는 것 방지)', 'vanilla_model.ARMOR:setVisible(false)')
  if (o.hideCape) lines.push('-- 망토/겉날개 숨기기', 'vanilla_model.CAPE:setVisible(false)', 'vanilla_model.ELYTRA:setVisible(false)')
  if (o.breathing)
    lines.push(
      '',
      '-- 가만히 있을 때 살짝 숨쉬는 애니메이션',
      'function events.render(delta, context)',
      '  local t = world.getTime(delta)',
      '  local s = math.sin(t * 0.1)',
      '  if models.model.Head then models.model.Head:setPos(0, s * 0.15, 0) end',
      '  if models.model.Body then models.model.Body:setScale(1, 1 + s * 0.01, 1) end',
      'end',
    )
  return lines.join('\n') + '\n'
}

export function buildZip(o: AvatarOptions, bbmodelText: string, texturePng: Uint8Array, iconPng?: Uint8Array): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'avatar.json': strToU8(avatarJson(o)),
    'model.bbmodel': strToU8(bbmodelText),
    'texture.png': texturePng,
    'script.lua': strToU8(scriptLua(o)),
  }
  if (iconPng) files['avatar.png'] = iconPng
  return zipSync(files, { level: 6 })
}
