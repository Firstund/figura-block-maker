// three.js 미리보기 (원본 / 블록 / 부위 색 + 걷기 애니메이션)
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { boxCoords } from '../lib/boxes'
import type { Converted } from '../lib/pipeline'
import { PART_COLORS, type SplitParams } from '../lib/split'
import { encodePNG } from '../lib/png'

export type ViewMode = 'source' | 'blocks' | 'parts'

/** Blockbench 면 꼭짓점 (바깥에서 볼 때 TL, TR, BR, BL) */
export function faceQuad(f: number[], t: number[], d: number): number[][] {
  switch (d) {
    case 0: return [[t[0], t[1], f[2]], [f[0], t[1], f[2]], [f[0], f[1], f[2]], [t[0], f[1], f[2]]]
    case 1: return [[f[0], t[1], t[2]], [t[0], t[1], t[2]], [t[0], f[1], t[2]], [f[0], f[1], t[2]]]
    case 2: return [[f[0], t[1], f[2]], [f[0], t[1], t[2]], [f[0], f[1], t[2]], [f[0], f[1], f[2]]]
    case 3: return [[t[0], t[1], t[2]], [t[0], t[1], f[2]], [t[0], f[1], f[2]], [t[0], f[1], t[2]]]
    case 4: return [[f[0], t[1], f[2]], [t[0], t[1], f[2]], [t[0], t[1], t[2]], [f[0], t[1], t[2]]]
    default: return [[f[0], f[1], t[2]], [t[0], f[1], t[2]], [t[0], f[1], f[2]], [f[0], f[1], f[2]]]
  }
}

export class View3D {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(35, 1, 0.1, 1000)
  controls: OrbitControls
  sourceGroup = new THREE.Group()
  blockGroup = new THREE.Group()
  overlay = new THREE.Group()
  partGroups = new Map<string, THREE.Group>()
  mode: ViewMode = 'source'
  walking = false
  /** 테스트/스크린샷용: 걷기 자세 고정 (라디안 위상) */
  walkPhase: number | null = null
  showSplit = true
  private raf = 0
  private t0 = performance.now()
  private ro: ResizeObserver

  private host: HTMLElement

  constructor(host: HTMLElement) {
    this.host = host
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    host.appendChild(this.renderer.domElement)
    this.scene.background = new THREE.Color('#1d2230')
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6))
    const dl = new THREE.DirectionalLight(0xffffff, 1.6)
    dl.position.set(-20, 40, -30)
    this.scene.add(dl)
    const dl2 = new THREE.DirectionalLight(0xffffff, 0.6)
    dl2.position.set(30, 20, 40)
    this.scene.add(dl2)
    // 바닥: 1칸 = 16px (블록 1개)
    const grid = new THREE.GridHelper(96, 6, 0x5a6890, 0x39425c)
    this.scene.add(grid)
    const fine = new THREE.GridHelper(96, 96, 0x2c3347, 0x2c3347)
    fine.position.y = -0.01
    this.scene.add(fine)
    this.scene.add(this.sourceGroup, this.blockGroup, this.overlay)
    this.camera.position.set(-34, 28, -70)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, 15, 0)
    this.controls.enableDamping = true
    this.controls.update()
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(host)
    this.resize()
    const loop = () => {
      this.raf = requestAnimationFrame(loop)
      this.tick()
    }
    loop()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  resize() {
    const w = this.host.clientWidth || 300
    const h = this.host.clientHeight || 300
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  setMode(m: ViewMode) {
    this.mode = m
    this.sourceGroup.visible = m === 'source'
    this.blockGroup.visible = m !== 'source'
    this.overlay.visible = this.showSplit && (m === 'source' || m === 'parts')
    for (const g of this.partGroups.values())
      for (const c of g.children) {
        const mesh = c as THREE.Mesh
        if (mesh.userData.tex && mesh.userData.partMat) mesh.material = m === 'parts' ? mesh.userData.partMat : mesh.userData.tex
      }
  }

  /** 옆에서 보기 (걷기 팔 흔들림 확인) */
  sideView() {
    this.camera.position.set(-75, 20, -14)
    this.controls.target.set(0, 15, 0)
    this.controls.update()
  }

  frontView() {
    this.camera.position.set(0, 17, -78)
    this.controls.target.set(0, 15, 0)
    this.controls.update()
  }

  setSource(root: THREE.Object3D | null, matrix: number[] | null) {
    this.sourceGroup.clear()
    if (!root || !matrix) return
    const holder = new THREE.Group()
    holder.matrixAutoUpdate = false
    holder.matrix.fromArray(matrix)
    holder.add(root)
    this.sourceGroup.add(holder)
  }

  setSplit(p: SplitParams | null, height: number) {
    this.overlay.clear()
    if (!p) return
    const mk = (color: string, w: number, h: number) =>
      new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }))
    const neck = mk('#ffcc33', 40, 24)
    neck.rotation.x = -Math.PI / 2
    neck.position.y = p.neckY
    const crotch = mk('#3ccf6e', 40, 24)
    crotch.rotation.x = -Math.PI / 2
    crotch.position.y = p.crotchY
    const armH = p.neckY - p.armBottomY
    const r = mk('#ff5a5a', 24, armH)
    r.rotation.y = Math.PI / 2
    r.position.set(p.centerX + p.shoulderX, p.armBottomY + armH / 2, 0)
    const l = mk('#ff9a3c', 24, armH)
    l.rotation.y = Math.PI / 2
    l.position.set(p.centerX - p.shoulderX, p.armBottomY + armH / 2, 0)
    this.overlay.add(neck, crotch, r, l)
    // 키 표시 선
    const lineMat = new THREE.LineBasicMaterial({ color: 0x8899bb })
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-14, 0, 0), new THREE.Vector3(-14, height, 0)])
    this.overlay.add(new THREE.Line(g, lineMat))
    this.overlay.visible = this.showSplit && (this.mode === 'source' || this.mode === 'parts')
  }

  setBlocks(res: Converted | null) {
    this.blockGroup.clear()
    this.partGroups.clear()
    if (!res) return
    const { model, atlas } = res
    const tex = new THREE.DataTexture(atlas.data, atlas.size, atlas.size, THREE.RGBAFormat)
    tex.flipY = false
    tex.colorSpace = THREE.SRGBColorSpace
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.needsUpdate = true
    const texMat = new THREE.MeshLambertMaterial({ map: tex })
    for (const part of model.parts) {
      if (!part.boxes.length) continue
      const pos: number[] = []
      const uv: number[] = []
      const idx: number[] = []
      for (const box of part.boxes) {
        const { from, to } = boxCoords(model.grid, box)
        const fuv = atlas.uvs.get(box)
        for (let d = 0; d < 6; d++) {
          const f = fuv?.[d]
          if (!f) continue
          const q = faceQuad(from, to, d)
          const [u1, v1, u2, v2] = f.uv
          const base = pos.length / 3
          const uvs = [[u1, v1], [u2, v1], [u2, v2], [u1, v2]]
          for (let k = 0; k < 4; k++) {
            pos.push(q[k][0] - part.pivot[0], q[k][1] - part.pivot[1], q[k][2] - part.pivot[2])
            // DataTexture(flipY=false): 데이터 0행 = v 0
            uv.push(uvs[k][0] / atlas.size, uvs[k][1] / atlas.size)
          }
          idx.push(base, base + 3, base + 2, base, base + 2, base + 1)
        }
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
      geo.setIndex(idx)
      geo.computeVertexNormals()
      const partMat = new THREE.MeshLambertMaterial({ color: PART_COLORS[part.name] })
      const mesh = new THREE.Mesh(geo, this.mode === 'parts' ? partMat : texMat)
      mesh.userData = { tex: texMat, partMat }
      const g = new THREE.Group()
      g.position.set(part.pivot[0], part.pivot[1], part.pivot[2])
      g.add(mesh)
      this.blockGroup.add(g)
      this.partGroups.set(part.name, g)
    }
    this.setMode(this.mode)
  }

  private tick() {
    const t = (performance.now() - this.t0) / 1000
    const sw = this.walking ? Math.sin(this.walkPhase ?? t * 6) * 0.7 : 0
    const set = (n: string, x: number) => {
      const g = this.partGroups.get(n)
      if (g) g.rotation.x = x
    }
    // 마크 걷기: 오른팔 ↔ 왼다리 같이
    set('RightArm', sw)
    set('LeftArm', -sw)
    set('RightLeg', -sw)
    set('LeftLeg', sw)
    const head = this.partGroups.get('Head')
    if (head) head.rotation.y = this.walking ? Math.sin(t * 1.3) * 0.25 : 0
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  /** 아바타 아이콘 (정면 살짝 옆, 128px PNG) */
  captureIcon(size = 128): Uint8Array {
    const rt = new THREE.WebGLRenderTarget(size, size, { colorSpace: THREE.SRGBColorSpace })
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 500)
    cam.position.set(-18, 26, -48)
    cam.lookAt(0, 17, 0)
    const prevMode = this.mode
    const prevOverlay = this.overlay.visible
    const prevBg = this.scene.background
    this.setMode('blocks')
    this.overlay.visible = false
    this.scene.background = null
    const grids = this.scene.children.filter((c) => (c as THREE.GridHelper).isLineSegments)
    grids.forEach((g) => (g.visible = false))
    this.renderer.setRenderTarget(rt)
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.clear()
    this.renderer.render(this.scene, cam)
    const buf = new Uint8Array(size * size * 4)
    this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf)
    this.renderer.setRenderTarget(null)
    grids.forEach((g) => (g.visible = true))
    this.scene.background = prevBg
    this.setMode(prevMode)
    this.overlay.visible = prevOverlay
    rt.dispose()
    // 위아래 뒤집기
    const out = new Uint8Array(buf.length)
    for (let y = 0; y < size; y++) out.set(buf.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4)
    return encodePNG(size, size, out)
  }
}
