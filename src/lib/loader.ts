// 브라우저: GLB/GLTF/FBX/OBJ(+MTL, 텍스처) → three.js 장면 → MeshSource
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import type { MatInfo, MeshSource, TexInfo } from './mesh'

export interface LoadedModel {
  name: string
  root: THREE.Object3D
  source: MeshSource
  info: string
}

const MODEL_EXT = ['glb', 'gltf', 'fbx', 'obj']

export function pickMainFile(files: File[]): File | null {
  for (const ext of MODEL_EXT) {
    const f = files.find((f) => f.name.toLowerCase().endsWith('.' + ext))
    if (f) return f
  }
  return null
}

export async function loadFiles(files: File[]): Promise<LoadedModel> {
  const main = pickMainFile(files)
  if (!main) throw new Error('GLB, GLTF, FBX, OBJ 파일을 골라 주세요.')
  const urls = new Map<string, string>()
  for (const f of files) urls.set(f.name.toLowerCase(), URL.createObjectURL(f))
  const manager = new THREE.LoadingManager()
  manager.setURLModifier((url) => {
    if (url.startsWith('blob:') || url.startsWith('data:')) return url
    const base = decodeURIComponent(url.split(/[\\/]/).pop() ?? url).toLowerCase()
    return urls.get(base) ?? url
  })
  const mainUrl = urls.get(main.name.toLowerCase())!
  const ext = main.name.toLowerCase().split('.').pop()!
  let root: THREE.Object3D
  try {
    if (ext === 'glb' || ext === 'gltf') {
      const loader = new GLTFLoader(manager)
      const draco = new DRACOLoader()
      draco.setDecoderPath(import.meta.env.BASE_URL + 'draco/')
      loader.setDRACOLoader(draco)
      loader.setMeshoptDecoder(MeshoptDecoder)
      const gltf = await loader.loadAsync(mainUrl)
      root = gltf.scene
    } else if (ext === 'fbx') {
      root = await new FBXLoader(manager).loadAsync(mainUrl)
    } else {
      const loader = new OBJLoader(manager)
      const mtlFile = files.find((f) => f.name.toLowerCase().endsWith('.mtl'))
      if (mtlFile) {
        const mtl = await new MTLLoader(manager).loadAsync(urls.get(mtlFile.name.toLowerCase())!)
        mtl.preload()
        loader.setMaterials(mtl)
      }
      root = await loader.loadAsync(mainUrl)
      // MTL 텍스처 로딩 기다리기
      await new Promise((r) => setTimeout(r, 300))
    }
  } finally {
    // blob URL은 텍스처를 다 읽은 뒤 정리
  }
  await waitTextures(root)
  const source = extract(root)
  if (source.triCount === 0) throw new Error('모델 안에 메시(삼각형)가 없어요.')
  const nTex = new Set(source.materials.filter((m) => m.tex).map((m) => m.tex)).size
  return {
    name: main.name.replace(/\.[^.]+$/, ''),
    root,
    source,
    info: `삼각형 ${source.triCount.toLocaleString()}개 · 재질 ${source.materials.length}개 · 텍스처 ${nTex}장`,
  }
}

export async function loadUrl(url: string, name: string): Promise<LoadedModel> {
  const res = await fetch(url)
  const blob = await res.blob()
  return loadFiles([new File([blob], name)])
}

async function waitTextures(root: THREE.Object3D) {
  const imgs: Promise<void>[] = []
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material
    if (!m) return
    for (const mat of Array.isArray(m) ? m : [m]) {
      const map = (mat as THREE.MeshStandardMaterial).map
      const img = map?.image as HTMLImageElement | undefined
      if (img && 'complete' in img && !img.complete) imgs.push(new Promise((r) => { img.addEventListener('load', () => r(), { once: true }); img.addEventListener('error', () => r(), { once: true }) }))
    }
  })
  await Promise.race([Promise.all(imgs), new Promise((r) => setTimeout(r, 8000))])
}

const texCache = new Map<THREE.Texture, TexInfo | null>()

function readTexture(tex: THREE.Texture | null | undefined): TexInfo | null {
  if (!tex) return null
  if (texCache.has(tex)) return texCache.get(tex)!
  let info: TexInfo | null = null
  try {
    const img = tex.image as (CanvasImageSource & { width: number; height: number; data?: ArrayLike<number> }) | undefined
    if (img && img.width && img.height) {
      let data: Uint8ClampedArray
      const w = img.width, h = img.height
      if (img.data && (tex as THREE.DataTexture).isDataTexture) {
        data = new Uint8ClampedArray(img.data as ArrayLike<number>)
      } else {
        // 너무 큰 텍스처는 2048로 줄여서 읽기
        const scale = Math.min(1, 2048 / Math.max(w, h))
        const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale))
        const c = document.createElement('canvas')
        c.width = cw
        c.height = ch
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        ctx.drawImage(img, 0, 0, cw, ch)
        data = ctx.getImageData(0, 0, cw, ch).data
        tex.updateMatrix()
        info = { w: cw, h: ch, data, flipY: tex.flipY, matrix: tex.matrix.elements.slice() }
        texCache.set(tex, info)
        return info
      }
      tex.updateMatrix()
      info = { w, h, data, flipY: tex.flipY, matrix: tex.matrix.elements.slice() }
    }
  } catch (e) {
    console.warn('텍스처 읽기 실패', e)
  }
  texCache.set(tex, info)
  return info
}

/** root 를 잠깐 부모(미리보기 화면 등)에서 떼어 원래 좌표로 계산 */
export function detached<T>(root: THREE.Object3D, fn: () => T): T {
  const parent = root.parent
  if (parent) parent.remove(root)
  try {
    root.updateMatrixWorld(true)
    return fn()
  } finally {
    if (parent) {
      parent.add(root)
      root.updateMatrixWorld(true)
    }
  }
}

/** three.js 장면의 모든 메시 → 월드 좌표 삼각형 (root 기준) */
export function extract(root: THREE.Object3D): MeshSource {
  return detached(root, () => extractInner(root))
}

function extractInner(root: THREE.Object3D): MeshSource {
  root.updateMatrixWorld(true)
  const pos: number[] = []
  const uvs: number[] = []
  const cols: number[] = []
  const mats: number[] = []
  const materials: MatInfo[] = []
  const matIndex = new Map<THREE.Material, number>()
  let anyUV = false
  const v = new THREE.Vector3()
  const c = new THREE.Color()
  const getMat = (m: THREE.Material): number => {
    if (matIndex.has(m)) return matIndex.get(m)!
    const sm = m as THREE.MeshStandardMaterial
    const col = sm.color ? sm.color.clone() : new THREE.Color(1, 1, 1)
    const srgb = { r: 1, g: 1, b: 1 }
    col.getRGB(srgb as THREE.Color, THREE.SRGBColorSpace)
    const info: MatInfo = {
      color: [srgb.r, srgb.g, srgb.b],
      tex: readTexture(sm.map),
      alphaCut: sm.alphaTest > 0 ? sm.alphaTest : 0.5,
    }
    if (m.visible === false || (sm.transparent && sm.opacity < 0.05)) info.alphaCut = 2 // 안 보이는 재질은 무시
    matIndex.set(m, materials.length)
    materials.push(info)
    return materials.length - 1
  }
  root.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || !mesh.visible) return
    const geo = mesh.geometry as THREE.BufferGeometry
    const pa = geo.getAttribute('position')
    if (!pa) return
    const ua = geo.getAttribute('uv')
    const ca = geo.getAttribute('color')
    const index = geo.getIndex()
    const matList = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: index ? index.count : pa.count, materialIndex: 0 }]
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh
    if (skinned) (mesh as THREE.SkinnedMesh).skeleton?.update()
    // 버텍스 위치 캐시 (스키닝/모프 적용)
    const world = new Float32Array(pa.count * 3)
    for (let i = 0; i < pa.count; i++) {
      mesh.getVertexPosition(i, v)
      v.applyMatrix4(mesh.matrixWorld)
      world[i * 3] = v.x
      world[i * 3 + 1] = v.y
      world[i * 3 + 2] = v.z
    }
    const flip = mesh.matrixWorld.determinant() < 0
    for (const gr of groups) {
      const mat = matList[gr.materialIndex ?? 0] ?? matList[0]
      if (!mat) continue
      const mi = getMat(mat)
      const end = Math.min(gr.start + gr.count, index ? index.count : pa.count)
      for (let t = gr.start; t + 2 < end; t += 3) {
        const ids = index ? [index.getX(t), index.getX(t + 1), index.getX(t + 2)] : [t, t + 1, t + 2]
        if (flip) ids.reverse()
        for (const id of ids) {
          pos.push(world[id * 3], world[id * 3 + 1], world[id * 3 + 2])
          if (ua) {
            uvs.push(ua.getX(id), ua.getY(id))
            anyUV = true
          } else uvs.push(0, 0)
          if (ca) {
            c.setRGB(ca.getX(id), ca.getY(id), ca.getZ(id), THREE.LinearSRGBColorSpace)
            const o2 = { r: 1, g: 1, b: 1 }
            c.getRGB(o2 as THREE.Color, THREE.SRGBColorSpace)
            cols.push(o2.r, o2.g, o2.b)
          } else cols.push(1, 1, 1)
        }
        mats.push(mi)
      }
    }
  })
  return {
    triCount: mats.length,
    positions: new Float32Array(pos),
    uvs: anyUV ? new Float32Array(uvs) : null,
    colors: new Float32Array(cols),
    mat: new Uint16Array(mats),
    materials: materials.length ? materials : [{ color: [0.8, 0.8, 0.8], tex: null, alphaCut: 0.5 }],
  }
}
