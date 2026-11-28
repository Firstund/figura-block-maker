import { useEffect, useMemo, useRef, useState } from 'react'
import { strToU8, zipSync } from 'fflate'
import { analyze, cleanImage, scaleConsistency, type Analysis, type RGBAImage, type SlotKind } from '../lib/imagecheck'
import { canvasToBlob, downscale, fileToRGBA, rgbaToCanvas, rgbaToDataUrl } from '../lib/browserimg'
import { BODY_CHIPS, buildImageGenInstruction, buildPrompt, EMPTY_CHAR, KIND_CHIPS, STYLE_CHIPS, type CharInfo } from '../lib/prompt'
import { describeIllustration, loadSettings, saveSettings, type AISettings } from '../lib/gemini'
import { GEMINI_MODEL_CHOICES } from '../lib/geminiApi'

interface Slot {
  name: string
  url: string
  img: RGBAImage
  a: Analysis
  flip: boolean
  cleanUrl?: string
  cleanBlob?: Blob
  cleanA?: Analysis
}

const SLOTS: { kind: SlotKind; label: string; file: string; desc: string }[] = [
  { kind: 'illust', label: '원본 일러스트', file: 'illust', desc: '캐릭터가 잘 보이는 대표 그림 (자세 상관없음)' },
  { kind: 'front', label: '정면', file: 'front', desc: '얼굴이 정면, 전신, 팔 살짝 벌림' },
  { kind: 'side', label: '측면', file: 'side', desc: '옆에서 본 전신 (정면과 같은 자세)' },
  { kind: 'back', label: '후면', file: 'back', desc: '뒤에서 본 전신 (정면과 같은 자세)' },
]

const CHECKLIST = [
  '머리끝부터 발끝까지 전신이 다 보여요 (잘린 곳 없음)',
  '정면·측면·후면이 같은 자세예요 (한 장만 T포즈 같은 거 없음)',
  '배경이 단색(흰색)이거나 투명해요',
  '팔이 몸에서 살짝 떨어진 A포즈예요 (팔짱·주머니 손 X)',
  '다리 사이가 살짝 벌어져 있어요',
  '세 장의 캐릭터 크기·높이가 비슷해요',
  '색·무늬·장식이 세 장에서 서로 맞아요 (왼쪽/오른쪽 장식 위치 포함)',
  '손에 든 무기·소품, 그림자, 효과(반짝이 등)가 없어요',
]

function download(name: string, data: Blob | Uint8Array) {
  const blob = data instanceof Blob ? data : new Blob([data as BlobPart])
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

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="copybox">
      <div className="copyhead">
        <b>{label}</b>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
            } catch {
              const t = document.createElement('textarea')
              t.value = text
              document.body.appendChild(t)
              t.select()
              document.execCommand('copy')
              t.remove()
            }
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          }}
        >
          {done ? '✅ 복사됨' : '📋 복사'}
        </button>
      </div>
      <pre>{text}</pre>
    </div>
  )
}

const lvIcon = { ok: '✅', warn: '⚠', bad: '⛔' }

export function TripoGuide({ onGoConvert }: { onGoConvert: () => void }) {
  const [slots, setSlots] = useState<Partial<Record<SlotKind, Slot>>>({})
  const [busy, setBusy] = useState('')
  const [checks, setChecks] = useState<boolean[]>(CHECKLIST.map(() => false))
  const [info, setInfo] = useState<CharInfo>(EMPTY_CHAR)
  const [ai, setAi] = useState<AISettings>(loadSettings)
  const [aiMsg, setAiMsg] = useState('')
  const [done, setDone] = useState<Record<string, boolean>>({})
  const inputs = useRef<Partial<Record<SlotKind, HTMLInputElement | null>>>({})

  useEffect(() => saveSettings(ai), [ai])

  const addFile = async (kind: SlotKind, file: File | undefined) => {
    if (!file) return
    setBusy('이미지 검사 중…')
    try {
      const img = await fileToRGBA(file, 2048)
      const a = analyze(downscale(img, 512), kind)
      a.width = img.width
      a.height = img.height
      const resItem = a.items.find((i) => i.key === 'res')
      if (resItem) {
        const short = Math.min(img.width, img.height)
        resItem.level = short < 256 ? 'bad' : short < 512 ? 'warn' : 'ok'
        resItem.text = short < 256 ? `해상도가 너무 낮아요 (${img.width}×${img.height})` : short < 512 ? `해상도 ${img.width}×${img.height} — 512px 이상 권장 (정리하면 1024로 키워요)` : `해상도 ${img.width}×${img.height} 좋아요`
      }
      setSlots((s) => {
        if (s[kind]) URL.revokeObjectURL(s[kind]!.url)
        return { ...s, [kind]: { name: file.name, url: URL.createObjectURL(file), img, a, flip: false } }
      })
    } catch (e) {
      alert('이미지를 읽지 못했어요: ' + String(e))
    }
    setBusy('')
  }

  const clean = async (kind: SlotKind, flip?: boolean) => {
    const s = slots[kind]
    if (!s) return
    setBusy('정리하는 중…')
    await new Promise((r) => setTimeout(r, 20))
    const f = flip ?? s.flip
    const out = cleanImage(s.img, { flip: f, minSize: 1024, maxSize: 1024 })
    const blob = await canvasToBlob(rgbaToCanvas(out))
    const cleanA = analyze(downscale(out, 512), kind)
    setSlots((all) => {
      const cur = all[kind]
      if (!cur) return all
      if (cur.cleanUrl) URL.revokeObjectURL(cur.cleanUrl)
      return { ...all, [kind]: { ...cur, flip: f, cleanBlob: blob, cleanA, cleanUrl: URL.createObjectURL(blob) } }
    })
    setBusy('')
  }

  const cleanAll = async () => {
    for (const k of Object.keys(slots) as SlotKind[]) await clean(k)
  }

  const downloadAll = () => {
    const files: Record<string, Uint8Array> = {}
    const pending = (Object.keys(slots) as SlotKind[]).filter((k) => slots[k]?.cleanBlob)
    Promise.all(
      pending.map(async (k) => {
        files[`${SLOTS.find((x) => x.kind === k)!.file}.png`] = new Uint8Array(await slots[k]!.cleanBlob!.arrayBuffer())
      }),
    ).then(() => {
      files['README.txt'] = strToU8(guideText)
      download('tripo_images.zip', zipSync(files, { level: 0 }))
    })
  }

  const remove = (kind: SlotKind) =>
    setSlots((s) => {
      const n = { ...s }
      delete n[kind]
      return n
    })

  const runGemini = async () => {
    const src = slots.illust ?? slots.front
    if (!src) return setAiMsg('원본 일러스트(또는 정면)를 먼저 넣어 주세요.')
    setAiMsg('Gemini가 그림을 보는 중…')
    try {
      let switched = ''
      const d = await describeIllustration(rgbaToDataUrl(downscale(src.img, 768)), ai, (m) => {
        switched = m
        setAi((cur) => ({ ...cur, geminiModel: m }))
      })
      const { notes_ko, ...rest } = d
      setInfo((i) => ({ ...i, ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v && (Array.isArray(v) ? v.length : true))) }))
      setAiMsg((switched ? `(모델을 ${switched}(으)로 자동 변경했어요) ` : '') + (notes_ko ? '✅ 채웠어요. 팁: ' + notes_ko : '✅ 채웠어요. 틀린 곳은 고쳐 주세요.'))
    } catch (e) {
      setAiMsg('⛔ ' + String((e as Error).message ?? e))
    }
  }

  const { prompt, negative } = useMemo(() => buildPrompt(info), [info])
  const instruction = useMemo(() => buildImageGenInstruction(info), [info])
  const scale = scaleConsistency((Object.keys(slots) as SlotKind[]).map((k) => ({ kind: k, a: slots[k]!.cleanA ?? slots[k]!.a })))

  const hasFront = !!slots.front
  const nViews = ['front', 'side', 'back'].filter((k) => slots[k as SlotKind]).length
  const route: 'multi' | 'image' | 'text' = hasFront && nViews >= 2 ? 'multi' : slots.illust || slots.front ? 'image' : 'text'

  const steps = useMemo(() => {
    const st: { id: string; title: string; body: React.ReactNode }[] = []
    st.push({
      id: 'open',
      title: 'Tripo Studio 열기',
      body: (
        <>
          <a href="https://studio.tripo3d.ai/" target="_blank" rel="noreferrer" className="biglink">🌐 studio.tripo3d.ai 열기</a> → 로그인 → 위쪽 <b>3D Workspace</b>.
        </>
      ),
    })
    if (route === 'image') {
      st.push({
        id: 'imagegen',
        title: '(추천) 3D용 깔끔한 그림 먼저 만들기 — Image Generation',
        body: (
          <>
            <b>3D Workspace → Image Generation</b> 탭 → 참고 이미지로 <b>{slots.illust ? '원본 일러스트' : '정면'}</b>(정리한 PNG) 올리기 → 아래 <b>이미지 생성 지시문</b> 붙여넣기 → 모델 <b>Nano Banana Pro</b>, 비율 <b>1:1</b> → Generate.
            <br />
            전신·A포즈·흰 배경인 결과를 골라 <b>Send to 3D</b>. (Tripo의 <b>T Pose</b> 템플릿도 있지만 T포즈는 마크에서 팔이 옆으로 뻗어요)
          </>
        ),
      })
      st.push({
        id: 'mv',
        title: '(선택) 옆·뒷모습도 Tripo가 그리게 하기',
        body: (
          <>
            Generate Model 패널에서 <b>Generate Multi-Views</b>를 누르면 Tripo가 4방향 그림을 만들어 줘요. 뒷모습이 원본과 다르면 다시 만들거나 그냥 한 장으로 진행.
          </>
        ),
      })
    }
    if (route === 'multi') {
      st.push({
        id: 'multi',
        title: 'Multi-view 칸에 이미지 넣기',
        body: (
          <>
            <b>Smart Mesh</b>(또는 HD Model) → 입력 패널에서 <b>Multi-view</b> 클릭 → 정리한 이미지 넣기:
            <table className="slotmap">
              <tbody>
                <tr><td>Front</td><td>{slots.front ? '✅ front.png (정면)' : '—'}</td></tr>
                <tr><td>Left 또는 Right</td><td>{slots.side ? '✅ side.png (측면) — 아래 주의 참고' : '비워 둠'}</td></tr>
                <tr><td>Back</td><td>{slots.back ? '✅ back.png (후면)' : '비워 둠'}</td></tr>
              </tbody>
            </table>
            <p className="hint">
              ⚠ Left/Right 칸이 "캐릭터의 왼쪽"인지 "화면 왼쪽을 보는 모습"인지는 문서마다 달라서 확인을 못 했어요. 헷갈리면 정면 한 장만 넣고 <b>Generate Multi-Views</b>로 Tripo가 만든 옆모습이 어느 칸에 어느 방향으로 들어가는지 보고, 내 측면도 같은 방향이 되게 여기서 <b>↔ 좌우 뒤집기</b> 후 넣으세요. 방향이 틀리면 뒤통수에 얼굴이 하나 더 생길 수 있어요.
            </p>
          </>
        ),
      })
    }
    if (route === 'text') {
      st.push({
        id: 'text',
        title: '그림이 없으면: Text to 3D',
        body: (
          <>
            입력에서 <b>Text</b> 선택 → <b>텍스트 프롬프트</b> 붙여넣기 → <b>Negative Prompt</b> 칸에 네거티브 붙여넣기 → Pose가 있으면 <b>A-pose</b> → Confirm으로 미리보기 그림 확인(별로면 Retry) → Generate.
          </>
        ),
      })
    }
    st.push({
      id: 'settings',
      title: '설정 고르기 (Figura 블록 아바타용)',
      body: (
        <table className="slotmap">
          <tbody>
            <tr><td>경로</td><td><b>Smart Mesh (Clean Topology)</b> 추천 — 10~40초로 빠르고 파일이 작아요. 디테일이 더 필요하면 HD Model.</td></tr>
            <tr><td>Polycount</td><td>기본 <b>10,000</b> 그대로 (5,000~20,000이면 충분, 어차피 블록으로 바꿔요)</td></tr>
            <tr><td>Topology</td><td>Triangle / Quad 아무거나</td></tr>
            <tr><td>HD Model일 때</td><td>Texture <b>2K</b>, Ultra <b>끔</b></td></tr>
            <tr><td>텍스처</td><td>꼭 <b>색이 입혀진</b> 모델로 (회색이면 Texture 단계에서 생성 ⚠버튼 이름 미확인)</td></tr>
            <tr><td>리깅(Auto Rig)</td><td><b>안 해도 돼요</b> — 변환기는 서 있는 모양만 써요</td></tr>
          </tbody>
        </table>
      ),
    })
    st.push({
      id: 'gen',
      title: 'Generate 후 360° 확인',
      body: <>모델을 돌려서 뒤통수, 손, 발, 다리 사이 틈, 얇은 장식을 확인. 이상한 쪽은 그 방향 이미지를 고쳐서 다시 생성.</>,
    })
    st.push({
      id: 'export',
      title: 'GLB로 받기',
      body: <><b>Export</b> → 형식 <b>GLB</b> → 다운로드. (Bottom-center pivot 옵션이 보이면 켜도 좋아요)</>,
    })
    return st
  }, [route, slots.front, slots.side, slots.back, slots.illust])

  const guideText = useMemo(
    () =>
      [
        'Tripo 가이드 (Figura 블록 아바타 메이커)',
        ...steps.map((s, i) => `${i + 1}. ${s.title}`),
        '',
        '[이미지 생성 지시문]',
        instruction,
        '',
        '[텍스트 프롬프트]',
        prompt,
        '',
        '[네거티브 프롬프트]',
        negative,
      ].join('\n'),
    [steps, instruction, prompt, negative],
  )

  const cleaned = SLOTS.filter((s) => s.kind !== 'illust' && slots[s.kind]?.cleanUrl)
  const progress = steps.filter((s) => done[s.id]).length

  return (
    <div className="guide" data-testid="guide">
      <section className="card">
        <h2>① 이미지 넣기</h2>
        <p className="hint">파일은 이 컴퓨터 안에서만 처리돼요. 원본 일러스트 한 장만 있어도 되고, 정면·측면·후면이 있으면 더 정확해요.</p>
        <div className="slots">
          {SLOTS.map((s) => {
            const v = slots[s.kind]
            return (
              <div className="slot" key={s.kind} data-testid={`slot-${s.kind}`}>
                <div className="slothead">
                  <b>{s.label}</b>
                  <small>{s.desc}</small>
                </div>
                <input ref={(el) => { inputs.current[s.kind] = el }} type="file" accept="image/*" hidden data-testid={`file-${s.kind}`} onChange={(e) => addFile(s.kind, e.target.files?.[0])} />
                {v ? (
                  <>
                    <div className="thumbs">
                      <img src={v.url} alt={s.label} />
                      {v.cleanUrl && <img src={v.cleanUrl} alt="정리됨" className="cleaned" />}
                    </div>
                    <ul className="checks">
                      {v.a.items.map((it) => (
                        <li key={it.key} className={it.level}>
                          {lvIcon[it.level]} {it.text}
                        </li>
                      ))}
                    </ul>
                    <div className="row wrap">
                      <button className="primary" onClick={() => clean(s.kind)}>🧽 정리하기</button>
                      {s.kind === 'side' && <button onClick={() => clean(s.kind, !v.flip)}>↔ 좌우 뒤집기{v.flip ? ' (뒤집힘)' : ''}</button>}
                      {v.cleanBlob && <button onClick={() => download(`${s.file}.png`, v.cleanBlob!)}>⬇ 받기</button>}
                      <button onClick={() => inputs.current[s.kind]?.click()}>바꾸기</button>
                      <button onClick={() => remove(s.kind)}>✕</button>
                    </div>
                  </>
                ) : (
                  <button className="drop" onClick={() => inputs.current[s.kind]?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFile(s.kind, e.dataTransfer.files[0]) }}>
                    ＋ 이미지 넣기
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {scale && <p className={scale.level}>{lvIcon[scale.level]} {scale.text}</p>}
        {Object.keys(slots).length > 0 && (
          <div className="row wrap">
            <button className="big primary" onClick={cleanAll}>🧽 전부 정리 (흰 배경 · 가운데 · 정사각형 · 같은 크기)</button>
            <button className="big" onClick={downloadAll} disabled={!Object.values(slots).some((s) => s?.cleanBlob)} data-testid="dl-all">⬇ 정리된 이미지 ZIP</button>
          </div>
        )}
        {cleaned.length >= 2 && (
          <div className="align" data-testid="align">
            <p className="hint">세 장의 머리끝·발끝이 두 선에 맞으면 크기가 같아요 (Charakuru의 삼면도 맞추기처럼)</p>
            <div className="alignrow">
              {cleaned.map((s) => (
                <figure key={s.kind}>
                  <img src={slots[s.kind]!.cleanUrl} alt={s.label} />
                  <figcaption>{s.label}</figcaption>
                </figure>
              ))}
              <div className="line top" />
              <div className="line bottom" />
            </div>
          </div>
        )}
        <details className="review">
          <summary>
            👀 눈으로 확인하기 ({checks.filter(Boolean).length}/{CHECKLIST.length})
          </summary>
          {CHECKLIST.map((c, i) => (
            <label className="check" key={i}>
              <input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((v, j) => (j === i ? e.target.checked : v)))} /> {c}
            </label>
          ))}
        </details>
      </section>

      <section className="card">
        <h2>② 캐릭터 정보 → 태그 만들기</h2>
        <p className="hint">영어로 쓰면 Tripo가 더 잘 알아들어요. 쉼표로 여러 개.</p>
        <div className="aibox">
          <label>
            Gemini API 키 (선택 — 있으면 그림 보고 자동으로 채워요)
            <input type="password" value={ai.geminiKey} placeholder="AIza…  (이 브라우저에만 저장)" onChange={(e) => setAi({ ...ai, geminiKey: e.target.value })} />
          </label>
          <label>
            모델
            <input data-testid="gemini-model" list="gemini-models" value={ai.geminiModel} onChange={(e) => setAi({ ...ai, geminiModel: e.target.value.trim() })} />
            <datalist id="gemini-models">
              {GEMINI_MODEL_CHOICES.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </datalist>
          </label>
          <button onClick={runGemini} disabled={!ai.geminiKey || !(slots.illust || slots.front)}>🤖 Gemini로 자동 채우기</button>
          {aiMsg && <p className="hint">{aiMsg}</p>}
          {!ai.geminiKey && <p className="hint">키는 aistudio.google.com 에서 무료로 받을 수 있어요. 없어도 아래 칸을 직접 채우면 돼요.</p>}
        </div>
        <label>
          이름
          <input value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} placeholder="예: Miru" />
        </label>
        <div className="chips">
          {KIND_CHIPS.map(([v, k]) => (
            <button key={v} className={info.kind === v ? 'on' : ''} onClick={() => setInfo({ ...info, kind: v })}>{k}</button>
          ))}
        </div>
        {([['hair', '머리카락', 'long silver hair, twin tails'], ['eyes', '눈 색', 'red'], ['outfit', '옷', 'black hoodie, shorts, sneakers'], ['colors', '주요 색', 'black, white, red'], ['accessories', '장식', 'cat ear headphones, red scarf'], ['extra', '기타 특징', 'fox tail']] as const).map(([k, label, ph]) => (
          <label key={k}>
            {label}
            <input value={info[k]} onChange={(e) => setInfo({ ...info, [k]: e.target.value })} placeholder={`예: ${ph}`} data-testid={`info-${k}`} />
          </label>
        ))}
        <div>
          <small>체형</small>
          <div className="chips">
            {BODY_CHIPS.map(([v, k]) => (
              <button key={v} className={info.body === v ? 'on' : ''} onClick={() => setInfo({ ...info, body: v })}>{k}</button>
            ))}
          </div>
        </div>
        <div>
          <small>스타일 (여러 개)</small>
          <div className="chips">
            {STYLE_CHIPS.map(([v, k]) => (
              <button key={v} className={info.styles.includes(v) ? 'on' : ''} onClick={() => setInfo({ ...info, styles: info.styles.includes(v) ? info.styles.filter((x) => x !== v) : [...info.styles, v] })}>{k}</button>
            ))}
          </div>
        </div>
        <Copy label="이미지 생성 지시문 (Image Generation에 참고 이미지와 함께)" text={instruction} />
        <Copy label="텍스트 프롬프트 (Text to 3D)" text={prompt} />
        <Copy label="네거티브 프롬프트 (Text to 3D의 Negative Prompt 칸)" text={negative} />
        <p className="hint">※ Tripo 문서 기준으로 Image to 3D / Multi-view에는 글 입력칸이 없어요. 태그는 Image Generation(3D용 그림 만들기)이나 Text to 3D에서 써요.</p>
      </section>

      <section className="card">
        <h2>③ Tripo에서 만들기 — 단계별 가이드</h2>
        <p className="pill">
          {route === 'multi' ? `📐 Multi-view (이미지 ${nViews}장)` : route === 'image' ? '🖼 이미지 1장 → 3D' : '✍ 글로 만들기 (Text to 3D)'} · 진행 {progress}/{steps.length}
        </p>
        <ol className="steps">
          {steps.map((s) => (
            <li key={s.id} className={done[s.id] ? 'done' : ''}>
              <div className="stephead">
                <b>{s.title}</b>
                <button className={done[s.id] ? 'on' : ''} onClick={() => setDone({ ...done, [s.id]: !done[s.id] })}>{done[s.id] ? '✓ 했어요' : '했어요'}</button>
              </div>
              <div className="stepbody">{s.body}</div>
            </li>
          ))}
        </ol>
        <button className="big primary" onClick={onGoConvert} data-testid="go-convert">📦 GLB 받았으면 여기로 → 블록 변환</button>
      </section>
      {busy && <div className="busy fixed">{busy}</div>}
    </div>
  )
}
