import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Viewer } from './components/Viewer'
import { TripoGuide } from './components/TripoGuide'
import type { View3D, ViewMode } from './components/view3d'
import { extract, loadFiles, loadUrl, type LoadedModel } from './lib/loader'
import { boundsOf, detectPose, lowerArms, mcMapY, remapMinecraft, splitHint, type PoseInfo } from './lib/pose'
import { hasSkeleton, poseArmsDown, resetArmBones } from './lib/skelpose'
import { guessUpAxis, normalizeMesh, type UpAxis } from './lib/mesh'
import { autoFit, finish, FIGURA_LIMITS, makeSolid, type Converted } from './lib/pipeline'
import { autoSplit, PART_COLORS, PART_KO, PARTS, type SplitParams } from './lib/split'
import type { Grid } from './lib/voxel'
import { buildBBModel } from './lib/bbmodel'
import { buildZip, type AvatarOptions } from './lib/figura'

const RES_OPTIONS = [16, 24, 32, 48, 64]
const COLOR_OPTIONS = [0, 8, 12, 16, 24, 32]

function download(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([data as BlobPart], { type })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    URL.revokeObjectURL(a.href)
    a.remove()
  }, 2000)
}

function safeName(s: string) {
  return (s || 'block_avatar').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)
}

export default function App() {
  const [view, setView] = useState<View3D | null>(null)
  const [loaded, setLoaded] = useState<LoadedModel | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [up, setUp] = useState<UpAxis>('y')
  const [yaw, setYaw] = useState(0)
  const [height, setHeight] = useState(32)
  const [res, setRes] = useState(32)
  const [simp, setSimp] = useState(0)
  const [colors, setColors] = useState(16)
  const [despeckle, setDespeckle] = useState(2)
  const [dropSmall, setDropSmall] = useState(true)
  const [thin, setThin] = useState(false)
  const [armFix, setArmFix] = useState(false)
  const [armAngle, setArmAngle] = useState(84)
  const [armGap, setArmGap] = useState(0.5)
  const [mcRatio, setMcRatio] = useState(false)
  const [limit, setLimit] = useState<number>(2048)
  const [grid, setGrid] = useState<Grid | null>(null)
  const [split, setSplit] = useState<SplitParams | null>(null)
  const [mode, setMode] = useState<ViewMode>('source')
  const [walking, setWalking] = useState(false)
  const [showSplit, setShowSplit] = useState(true)
  const [opts, setOpts] = useState<AvatarOptions>({ name: '', authors: '', description: '', hideArmor: true, hideCape: true, breathing: true })
  const fileRef = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const [tab, setTab] = useState<'tripo' | 'convert'>(() => (location.hash === '#convert' ? 'convert' : 'tripo'))
  useEffect(() => {
    history.replaceState(null, '', tab === 'convert' ? '#convert' : '#tripo')
  }, [tab])

  // 원래 자세 그대로의 정규화 + 팔 자세 알아내기
  const base = useMemo(() => (loaded ? normalizeMesh(loaded.source, { up, yaw, height }) : null), [loaded, up, yaw, height])
  const pose0: PoseInfo | null = useMemo(() => (base ? detectPose(base.mesh, base.bounds, height) : null), [base, height])
  const skinned = useMemo(() => (loaded ? hasSkeleton(loaded.root) : false), [loaded])
  useEffect(() => {
    ;(window as unknown as { __fbmPose?: unknown }).__fbmPose = pose0
  }, [pose0])
  // 새 모델이면 T/A포즈일 때 팔 내리기 자동 ON
  const poseKey = useRef<LoadedModel | null>(null)
  useEffect(() => {
    if (!pose0 || !loaded || poseKey.current === loaded) return
    poseKey.current = loaded
    setArmFix(pose0.kind === 'T' || pose0.kind === 'A')
  }, [pose0, loaded])

  // 팔 내리기 (뼈대 있으면 뼈 돌리기, 없으면 꼭짓점 돌리기) + 마크 비율
  const norm = useMemo(() => {
    if (!loaded || !base || !pose0) return null
    let src = base
    let how: 'none' | 'skeleton' | 'mesh' = 'none'
    if (skinned) {
      resetArmBones(loaded.root)
      const sc = Math.hypot(base.matrix[0], base.matrix[1], base.matrix[2]) || 1
      const r = pose0.arms.length ? pose0.arms.reduce((a, b) => a + b.radius, 0) / pose0.arms.length : 1
      if (armFix && poseArmsDown(loaded.root, up, armAngle, (r * 1.3 + armGap) / sc) > 0) {
        src = normalizeMesh(extract(loaded.root), { up, yaw, height })
        how = 'skeleton'
      }
    }
    let mesh = src.mesh
    if (armFix && pose0.arms.length) {
      // 뼈로 못 내렸거나(뼈대 없음) 덜 내려갔으면 꼭짓점으로
      const p = how === 'skeleton' ? detectPose(src.mesh, src.bounds, height) : pose0
      if (p.kind === 'T' || p.kind === 'A') {
        mesh = lowerArms(src.mesh, p, { target: armAngle, gap: armGap })
        how = how === 'skeleton' ? 'skeleton' : 'mesh'
      }
    }
    let hint = armFix ? splitHint(pose0, armAngle) : {}
    // 뼈로 내린 팔은 어깨 관절 위치가 달라서 어깨 폭은 새로 찾기 (팔과 몸통 사이 틈으로)
    if (how === 'skeleton') {
      const { shoulderX: _drop, ...rest } = hint
      void _drop
      hint = rest
    }
    if (mcRatio) {
      mesh = remapMinecraft(mesh, pose0.split, height, { half: pose0.headHalf, z: pose0.headZ })
      const f = mcMapY(pose0.split, height)
      const r2 = (v: number) => Math.round(v * 100) / 100
      hint = { ...hint, neckY: r2((height * 24) / 32), crotchY: r2((height * 12) / 32) }
      if (hint.armBottomY !== undefined) hint.armBottomY = r2(f(hint.armBottomY))
    }
    return { mesh, bounds: boundsOf(mesh), matrix: src.matrix, how, hint }
  }, [loaded, base, pose0, skinned, armFix, armAngle, armGap, mcRatio, up, yaw, height])

  // 복셀화 (무거움 → 다음 틱에)
  useEffect(() => {
    if (!norm) {
      setGrid(null)
      return
    }
    setBusy('블록으로 바꾸는 중…')
    const id = setTimeout(() => {
      try {
        const g = makeSolid(norm.mesh, norm.bounds, { res, height, simplify: simp, colors, despeckle, dropFrac: dropSmall ? 0.03 : 0, thin: thin ? res : 0 })
        setGrid(g)
        setError('')
      } catch (e) {
        setError(String((e as Error).message ?? e))
      }
      setBusy('')
    }, 30)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [norm, res, simp, colors, despeckle, dropSmall, thin])

  // 처음/모델 바뀌면 자동 부위 나누기
  const splitKey = useRef('')
  useEffect(() => {
    if (!grid || !loaded) return
    const key = `${loaded.name}|${up}|${yaw}|${height}|${armFix}|${armAngle}|${armGap}|${mcRatio}`
    if (splitKey.current !== key || !split) {
      splitKey.current = key
      setSplit(autoSplit(grid, height, norm?.hint))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid])

  const conv: Converted | null = useMemo(() => {
    if (!grid || !split) return null
    try {
      return finish(grid, split)
    } catch (e) {
      setError(String((e as Error).message ?? e))
      return null
    }
  }, [grid, split])

  // 뷰어 동기화
  useEffect(() => {
    view?.setSource(loaded?.root ?? null, norm?.matrix ?? null)
  }, [view, loaded, norm])
  useEffect(() => {
    view?.setBlocks(conv)
  }, [view, conv])
  useEffect(() => {
    view?.setSplit(split, height)
  }, [view, split, height])
  useEffect(() => {
    if (!view) return
    view.showSplit = showSplit
    view.setMode(mode)
  }, [view, mode, showSplit])
  useEffect(() => {
    if (view) view.walking = walking
  }, [view, walking])

  const onModel = useCallback((m: LoadedModel) => {
    setLoaded(m)
    setUp(guessUpAxis(m.source))
    setYaw(0)
    setSplit(null)
    splitKey.current = ''
    setOpts((o) => ({ ...o, name: m.name }))
    setMode('blocks')
  }, [])

  const openFiles = async (files: File[]) => {
    if (!files.length) return
    setError('')
    setBusy('모델 불러오는 중…')
    try {
      onModel(await loadFiles(files))
    } catch (e) {
      setError('불러오기 실패: ' + String((e as Error).message ?? e))
    }
    setBusy('')
  }

  const openSample = async () => {
    setError('')
    setBusy('샘플 불러오는 중…')
    try {
      const m = await loadUrl(import.meta.env.BASE_URL + 'samples/RobotExpressive.glb', 'RobotExpressive.glb')
      onModel(m)
      setOpts((o) => ({ ...o, name: 'Robot' }))
    } catch (e) {
      setError('샘플 불러오기 실패: ' + String((e as Error).message ?? e))
    }
    setBusy('')
  }

  const runAutoFit = () => {
    if (!norm) return
    setBusy('목표에 맞추는 중…')
    setTimeout(() => {
      const r = autoFit(norm.mesh, norm.bounds, { res: 64, height, simplify: 0, colors, despeckle, dropFrac: dropSmall ? 0.03 : 0, thin: thin ? 32 : 0 }, limit, norm.hint)
      setRes(r.opts.res)
      setSimp(r.opts.simplify)
      setBusy('')
    }, 30)
  }

  const exportZip = () => {
    if (!conv || !view) return
    const bb = buildBBModel(conv.model, conv.atlas, opts.name || 'model')
    let icon: Uint8Array | undefined
    try {
      icon = view.captureIcon()
    } catch {
      icon = undefined
    }
    const zip = buildZip(opts, bb.text, bb.png, icon)
    download(`${safeName(opts.name)}.zip`, zip, 'application/zip')
  }
  const exportBB = () => {
    if (!conv) return
    const bb = buildBBModel(conv.model, conv.atlas, opts.name || 'model')
    download(`${safeName(opts.name)}.bbmodel`, bb.text, 'application/json')
  }
  const exportPng = () => {
    if (!conv) return
    const bb = buildBBModel(conv.model, conv.atlas, opts.name || 'model')
    download(`${safeName(opts.name)}_texture.png`, bb.png, 'image/png')
  }

  const faces = conv?.model.faceCount ?? 0
  const level = faces <= 512 ? 0 : faces <= 2048 ? 1 : faces <= 4096 ? 2 : 3
  const levelText = ['✅ 낮음(Low) 신뢰도에서도 보여요', '✅ 기본(Default) 신뢰도에서 다른 사람에게도 보여요', '⚠ 다른 사람이 신뢰도를 "높음"으로 올려야 다 보여요', '⛔ 너무 복잡해요 — 해상도를 낮추거나 자동 맞추기를 눌러 주세요'][level]
  const texOk = (conv?.atlas.size ?? 0) <= 512

  const setSp = (k: keyof SplitParams, v: number) => split && setSplit({ ...split, [k]: v })

  return (
    <div
      className={'app' + (drag ? ' drag' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (tab === 'convert') setDrag(true)
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDrag(false)
        if (tab !== 'convert') return
        openFiles([...e.dataTransfer.files])
      }}
    >
      <header>
        <h1>🧱 Figura 블록 아바타 메이커</h1>
        <span className="sub">캐릭터 그림 → Tripo3D 3D 모델 → 마크 블록 스타일 Figura 아바타</span>
        <nav className="tabs">
          <button className={tab === 'tripo' ? 'on' : ''} onClick={() => setTab('tripo')} data-testid="tab-tripo">① Tripo 준비</button>
          <button className={tab === 'convert' ? 'on' : ''} onClick={() => setTab('convert')} data-testid="tab-convert">② 블록 변환</button>
        </nav>
      </header>
      {tab === 'tripo' && (
        <div className="guidewrap">
          <TripoGuide
            onGoConvert={() => {
              setTab('convert')
              setTimeout(() => fileRef.current?.click(), 50)
            }}
          />
        </div>
      )}
      <main style={tab === 'tripo' ? { display: 'none' } : undefined}>
        <aside className="panel">
          <section className="card">
            <h2>① 모델 불러오기</h2>
            <p className="hint">Tripo3D에서 받은 <b>GLB</b> 파일을 끌어다 놓거나 골라 주세요. (FBX, OBJ+MTL+PNG도 돼요)</p>
            <input ref={fileRef} type="file" multiple accept=".glb,.gltf,.fbx,.obj,.mtl,.png,.jpg,.jpeg,.bin" hidden onChange={(e) => openFiles([...(e.target.files ?? [])])} data-testid="file" />
            <div className="row">
              <button className="big primary" onClick={() => fileRef.current?.click()}>📂 파일 고르기</button>
              <button className="big" onClick={openSample}>🤖 샘플로 해보기</button>
            </div>
            {loaded && (
              <p className="ok" data-testid="loaded">
                <b>{loaded.name}</b> — {loaded.info}
              </p>
            )}
          </section>

          {loaded && (
            <section className="card">
              <h2>② 방향 · 크기</h2>
              <p className="hint">오른쪽 화면에서 <b>얼굴이 화면 쪽(정면 보기)</b>을 보고 똑바로 서 있으면 OK.</p>
              <div className="row wrap">
                <label>
                  위쪽 축
                  <select value={up} onChange={(e) => setUp(e.target.value as UpAxis)}>
                    <option value="y">Y (GLB 기본)</option>
                    <option value="z">Z (블렌더식)</option>
                    <option value="-z">-Z</option>
                    <option value="x">X</option>
                  </select>
                </label>
                <button onClick={() => setYaw((yaw + 90) % 360)}>↻ 90° 돌리기</button>
                <button onClick={() => view?.frontView()}>🎯 정면 보기</button>
                <span className="pill">회전 {yaw}°</span>
              </div>
              <label className="slider">
                키: <b>{height}px</b> {height === 32 ? '(마크 플레이어와 같음)' : `(플레이어의 ${(height / 32).toFixed(2)}배)`}
                <input type="range" min={20} max={48} step={1} value={height} onChange={(e) => setHeight(+e.target.value)} />
              </label>
              {pose0 && (
                <div className="posebox" data-testid="pose">
                  <div className={pose0.kind === 'T' ? 'warn' : 'ok'} data-testid="pose-text">
                    🧍 {pose0.text}
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={armFix} onChange={(e) => setArmFix(e.target.checked)} data-testid="armfix" /> 🙆 팔 내리기 (마크처럼 몸 옆에 붙이기)
                  </label>
                  {armFix && (
                    <>
                      <label className="slider">
                        팔 각도: <b>{armAngle}°</b> {armAngle >= 88 ? '(완전 차렷)' : '(살짝 벌림)'}
                        <input type="range" min={60} max={90} step={1} value={armAngle} onChange={(e) => setArmAngle(+e.target.value)} data-testid="armangle" />
                      </label>
                      <label className="slider">
                        몸통과 간격: <b>{armGap.toFixed(1)}px</b>
                        <input type="range" min={0} max={2} step={0.25} value={armGap} onChange={(e) => setArmGap(+e.target.value)} />
                      </label>
                      <p className="hint">
                        {norm?.how === 'skeleton'
                          ? '뼈대(리깅)가 있어서 윗팔 뼈를 돌려 내렸어요.'
                          : norm?.how === 'mesh'
                            ? '뼈대가 없어서 어깨 바깥 부분을 어깨 중심으로 돌려 내렸어요. (원본 화면은 원래 자세 그대로)'
                            : '팔이 이미 내려가 있어서 그대로 뒀어요.'}
                      </p>
                    </>
                  )}
                  <label className="check">
                    <input type="checkbox" checked={mcRatio} onChange={(e) => setMcRatio(e.target.checked)} data-testid="mcratio" /> 📐 마크 비율 (다리 12 · 몸통 12 · 머리 8칸 높이로)
                  </label>
                </div>
              )}
            </section>
          )}

          {loaded && (
            <section className="card">
              <h2>③ 블록 변환</h2>
              <label>
                해상도 (키를 몇 칸으로 나눌지)
                <div className="seg">
                  {RES_OPTIONS.map((r) => (
                    <button key={r} className={r === res ? 'on' : ''} onClick={() => setRes(r)}>
                      {r}
                    </button>
                  ))}
                </div>
              </label>
              <p className="hint">32 = 마크 스킨과 같은 픽셀 크기. 높을수록 자세하지만 큐브가 많아져요.</p>
              <label className="slider">
                다듬기: <b>{['안 함', '조금', '보통', '많이'][simp]}</b>
                <input type="range" min={0} max={3} value={simp} onChange={(e) => setSimp(+e.target.value)} />
              </label>
              <label>
                색 개수 (팔레트 — 적을수록 깔끔한 스킨 느낌)
                <div className="seg">
                  {COLOR_OPTIONS.map((c) => (
                    <button key={c} className={c === colors ? 'on' : ''} onClick={() => setColors(c)}>
                      {c === 0 ? '원본' : c}
                    </button>
                  ))}
                </div>
              </label>
              <label className="slider">
                얼룩 없애기: <b>{['안 함', '약하게', '보통', '강하게'][despeckle]}</b>
                <input type="range" min={0} max={3} value={despeckle} onChange={(e) => setDespeckle(+e.target.value)} data-testid="despeckle" />
              </label>
              <p className="hint">자글자글한 점을 주변 색으로 정리해요. 눈·입처럼 확 튀는 색은 남겨요.</p>
              <label className="check">
                <input type="checkbox" checked={dropSmall} onChange={(e) => setDropSmall(e.target.checked)} data-testid="dropsmall" /> 떨어져 있는 작은 조각 없애기
              </label>
              <label className="check">
                <input type="checkbox" checked={thin} onChange={(e) => setThin(e.target.checked)} data-testid="thin" /> 얇은 끈·줄 깎기 (허리 끈, 체인 등 1칸 두께 장식)
              </label>
              <div className="row wrap">
                <label>
                  목표 복잡도
                  <select value={limit} onChange={(e) => setLimit(+e.target.value)}>
                    {FIGURA_LIMITS.map((l) => (
                      <option key={l.key} value={l.faces}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="primary" onClick={runAutoFit}>✨ 자동 맞추기</button>
              </div>
              {conv && (
                <div className="stats" data-testid="stats">
                  <div>
                    큐브 <b data-testid="cubes">{conv.model.boxCount}</b>개 · 면 <b data-testid="faces">{faces}</b>개 · 텍스처 <b>{conv.atlas.size}×{conv.atlas.size}</b>
                  </div>
                  <div className={level <= 1 ? 'ok' : 'warn'}>{levelText}</div>
                  {!texOk && <div className="warn">⚠ 텍스처가 512보다 커서 기본 신뢰도에서는 안 보일 수 있어요</div>}
                </div>
              )}
            </section>
          )}

          {split && (
            <section className="card">
              <h2>④ 부위 나누기</h2>
              <p className="hint">자동으로 나눴어요. 오른쪽 <b>부위 색</b> 화면을 보면서 선을 움직여 고치세요.</p>
              <div className="legend">
                {PARTS.map((p) => (
                  <span key={p}>
                    <i style={{ background: PART_COLORS[p] }} />
                    {PART_KO[p]}
                  </span>
                ))}
              </div>
              <label className="slider">
                🟡 목 높이 (이 위 = 머리): <b>{split.neckY.toFixed(1)}</b>
                <input type="range" min={0} max={height} step={0.25} value={split.neckY} onChange={(e) => setSp('neckY', +e.target.value)} />
              </label>
              <label className="slider">
                🟢 가랑이 높이 (이 아래 = 다리): <b>{split.crotchY.toFixed(1)}</b>
                <input type="range" min={0} max={height} step={0.25} value={split.crotchY} onChange={(e) => setSp('crotchY', +e.target.value)} />
              </label>
              <label className="slider">
                🔴 어깨 폭 (이 바깥 = 팔): <b>{split.shoulderX.toFixed(1)}</b>
                <input type="range" min={0.5} max={height * 0.5} step={0.25} value={split.shoulderX} onChange={(e) => setSp('shoulderX', +e.target.value)} />
              </label>
              <label className="slider">
                팔 아래 끝 높이: <b>{split.armBottomY.toFixed(1)}</b>
                <input type="range" min={0} max={height} step={0.25} value={split.armBottomY} onChange={(e) => setSp('armBottomY', +e.target.value)} />
              </label>
              <label className="slider">
                좌우 중심: <b>{split.centerX.toFixed(2)}</b>
                <input type="range" min={-6} max={6} step={0.25} value={split.centerX} onChange={(e) => setSp('centerX', +e.target.value)} />
              </label>
              <button onClick={() => grid && setSplit(autoSplit(grid, height, norm?.hint))}>↺ 자동으로 다시</button>
              {conv && (
                <table className="parts">
                  <tbody>
                    {conv.model.parts.map((p) => (
                      <tr key={p.name}>
                        <td>
                          <i style={{ background: PART_COLORS[p.name] }} /> {PART_KO[p.name]} <small>({p.name})</small>
                        </td>
                        <td>{p.boxes.length}큐브</td>
                        <td>
                          <small>피벗 {p.pivot.map((v) => v.toFixed(1)).join(', ')}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}

          {conv && (
            <section className="card">
              <h2>⑤ 내보내기</h2>
              <label>
                아바타 이름
                <input value={opts.name} onChange={(e) => setOpts({ ...opts, name: e.target.value })} placeholder="예: 내 로봇" />
              </label>
              <label>
                만든 사람 (쉼표로 여러 명)
                <input value={opts.authors} onChange={(e) => setOpts({ ...opts, authors: e.target.value })} placeholder="예: Firstund" />
              </label>
              <label className="check">
                <input type="checkbox" checked={opts.hideArmor} onChange={(e) => setOpts({ ...opts, hideArmor: e.target.checked })} /> 갑옷 숨기기
              </label>
              <label className="check">
                <input type="checkbox" checked={opts.hideCape} onChange={(e) => setOpts({ ...opts, hideCape: e.target.checked })} /> 망토·겉날개 숨기기
              </label>
              <label className="check">
                <input type="checkbox" checked={opts.breathing} onChange={(e) => setOpts({ ...opts, breathing: e.target.checked })} /> 가만히 있을 때 숨쉬는 애니메이션
              </label>
              <button className="big primary" onClick={exportZip} data-testid="zip">⬇ Figura 아바타 ZIP 받기</button>
              <div className="row">
                <button onClick={exportBB} data-testid="bb">.bbmodel만 (Blockbench용)</button>
                <button onClick={exportPng}>텍스처 PNG</button>
              </div>
              <details className="howto" open>
                <summary>Figura에 넣는 법</summary>
                <ol>
                  <li>마인크래프트 실행 → 인벤토리(E) 왼쪽 위 Figura 아이콘 → <b>위시리스트(옷장)</b> 화면</li>
                  <li>왼쪽 아래 <b>📁 폴더 열기</b> 버튼 → <code>figura\avatars</code> 폴더가 열려요</li>
                  <li>받은 ZIP을 그 폴더에 그대로 넣기 (압축 풀어서 폴더째 넣어도 돼요)</li>
                  <li>옷장 목록에서 아바타를 클릭하면 끝! 다른 사람에게 보이려면 ⬆ 업로드</li>
                </ol>
                <p className="hint">기본 런처면 폴더는 <code>%appdata%\.minecraft\figura\avatars</code> 예요. CurseForge/Modrinth/Prism은 각 인스턴스 폴더 안 <code>figura\avatars</code>.</p>
              </details>
            </section>
          )}

          <details className="card howto">
            <summary>Tripo3D에서 모델 받는 법 (자세한 건 위 ① Tripo 준비 탭)</summary>
            <ol>
              <li>tripo3d.ai에서 캐릭터 생성 (프롬프트에 <b>"full body, standing, A-pose, arms slightly away from body, legs apart"</b> 넣으면 부위 나누기가 잘 돼요)</li>
              <li>완성된 모델 → <b>Download / Export</b> → 형식 <b>GLB</b>, 텍스처 포함</li>
              <li>받은 .glb 파일을 여기에 끌어다 놓기</li>
            </ol>
          </details>
        </aside>

        <section className="stage">
          <div className="toolbar">
            {(['source', 'blocks', 'parts'] as ViewMode[]).map((m) => (
              <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} disabled={!loaded}>
                {{ source: '원본', blocks: '블록', parts: '부위 색' }[m]}
              </button>
            ))}
            <button className={walking ? 'on' : ''} onClick={() => setWalking(!walking)} disabled={!conv}>
              🚶 걷기 {walking ? 'ON' : 'OFF'}
            </button>
            <button className={showSplit ? 'on' : ''} onClick={() => setShowSplit(!showSplit)} disabled={!split}>
              나누는 선
            </button>
            <button onClick={() => view?.frontView()}>🎯 정면</button>
            <button onClick={() => view?.sideView()}>👉 옆</button>
          </div>
          <Viewer onReady={setView} />
          {!loaded && <div className="empty">GLB 파일을 여기로 끌어다 놓으세요</div>}
          {busy && <div className="busy">{busy}</div>}
          {error && <div className="error">{error}</div>}
        </section>
      </main>
    </div>
  )
}
