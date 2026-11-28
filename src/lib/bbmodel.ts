// Blockbench .bbmodel (Generic Model / "free", format 4.10) 만들기 — Figura가 그대로 읽는 형식
import type { Atlas } from './atlas'
import { boxCoords, type BoxModel } from './boxes'
import { DIR_NAMES } from './voxel'
import { encodePNG, toBase64 } from './png'

let uuidCounter = 0
export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  uuidCounter++
  const h = (n: number, l: number) => n.toString(16).padStart(l, '0').slice(-l)
  return `${h(Date.now(), 8)}-${h(uuidCounter, 4)}-4${h(Math.random() * 0xfff, 3)}-8${h(Math.random() * 0xfff, 3)}-${h(Math.random() * 0xffffffffffff, 12)}`
}

export interface BBModelResult {
  json: Record<string, unknown>
  text: string
  png: Uint8Array
}

export function buildBBModel(model: BoxModel, atlas: Atlas, name: string): BBModelResult {
  const png = encodePNG(atlas.size, atlas.size, atlas.data)
  const dataUrl = 'data:image/png;base64,' + toBase64(png)
  const elements: Record<string, unknown>[] = []
  const outliner: Record<string, unknown>[] = []
  let n = 0
  for (const part of model.parts) {
    if (!part.boxes.length) continue
    const children: string[] = []
    for (const box of part.boxes) {
      const { from, to } = boxCoords(model.grid, box)
      const fuv = atlas.uvs.get(box) ?? []
      const faces: Record<string, unknown> = {}
      DIR_NAMES.forEach((dn, d) => {
        const f = fuv[d]
        faces[dn] = f ? { uv: f.uv, texture: 0 } : { uv: [0, 0, 0, 0], texture: null }
      })
      const id = uuid()
      children.push(id)
      elements.push({
        // 큐브 이름은 소문자 'blk_' 로 시작 → Figura 부위 키워드(Head, Body…)와 안 겹침
        name: `blk_${part.name.toLowerCase()}_${++n}`,
        box_uv: false,
        rescale: false,
        locked: false,
        render_order: 'default',
        allow_mirror_modeling: true,
        from,
        to,
        autouv: 0,
        color: 0,
        origin: part.pivot,
        faces,
        type: 'cube',
        uuid: id,
      })
    }
    outliner.push({
      // 그룹 이름 = Figura 부모 키워드 (Head, Body, RightArm, LeftArm, RightLeg, LeftLeg)
      name: part.name,
      origin: part.pivot,
      color: 0,
      uuid: uuid(),
      export: true,
      mirror_uv: false,
      isOpen: true,
      locked: false,
      visibility: true,
      autouv: 0,
      children,
    })
  }
  const json = {
    meta: { format_version: '4.10', model_format: 'free', box_uv: false },
    name,
    model_identifier: '',
    visible_box: [1, 1, 0],
    variable_placeholders: '',
    variable_placeholder_buttons: [],
    timeline_setups: [],
    unhandled_root_fields: {},
    resolution: { width: atlas.size, height: atlas.size },
    elements,
    outliner,
    textures: [
      {
        path: '',
        name: 'texture.png',
        folder: '',
        namespace: '',
        id: '0',
        group: '',
        width: atlas.size,
        height: atlas.size,
        uv_width: atlas.size,
        uv_height: atlas.size,
        particle: false,
        use_as_default: false,
        layers_enabled: false,
        sync_to_project: '',
        render_mode: 'default',
        render_sides: 'auto',
        pbr_channel: 'color',
        frame_time: 1,
        frame_order_type: 'loop',
        frame_order: '',
        frame_interpolate: false,
        visible: true,
        internal: true,
        saved: false,
        uuid: uuid(),
        relative_path: 'texture.png',
        source: dataUrl,
      },
    ],
  }
  return { json, text: JSON.stringify(json), png }
}
