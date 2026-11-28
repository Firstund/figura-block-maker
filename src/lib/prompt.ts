// Tripo용 영어 태그 프롬프트 만들기

export interface CharInfo {
  name: string
  /** 종류 칩 (영어 값) */
  kind: string
  hair: string
  eyes: string
  outfit: string
  colors: string
  accessories: string
  extra: string
  styles: string[]
  body: string
}

export const EMPTY_CHAR: CharInfo = { name: '', kind: 'girl', hair: '', eyes: '', outfit: '', colors: '', accessories: '', extra: '', styles: ['anime style'], body: 'normal proportions' }

export const KIND_CHIPS: [string, string][] = [
  ['girl', '여자'],
  ['boy', '남자'],
  ['woman', '성인 여성'],
  ['man', '성인 남성'],
  ['robot', '로봇'],
  ['animal character, anthropomorphic', '수인/동물'],
  ['monster', '몬스터'],
  ['mascot character', '마스코트'],
]
export const STYLE_CHIPS: [string, string][] = [
  ['anime style', '애니'],
  ['cartoon style', '카툰'],
  ['cel shaded', '셀 셰이딩'],
  ['stylized game character', '게임 캐릭터'],
  ['cute', '귀여움'],
  ['semi-realistic', '반실사'],
  ['toy figure', '피규어'],
  ['simple shapes, low detail', '단순한 모양'],
]
export const BODY_CHIPS: [string, string][] = [
  ['normal proportions', '보통 비율'],
  ['chibi, 3 heads tall, big head', '치비(3등신)'],
  ['2 heads tall, super deformed', 'SD(2등신)'],
  ['tall, slim', '키 크고 마름'],
  ['stocky, sturdy build', '다부짐'],
]

/** 피규라 블록 아바타용 고정 태그 (부위 나누기가 잘 되는 자세) */
export const POSE_TAGS = [
  'full body',
  'standing',
  'front view',
  'A-pose',
  'arms slightly away from body',
  'legs slightly apart',
  'symmetrical',
  'feet visible',
  'plain white background',
  'even diffused lighting',
  'no shadow',
]

export const NEGATIVE_TAGS = [
  'cropped',
  'cut off',
  'out of frame',
  'background scenery',
  'props',
  'weapon held in hand',
  'cast shadow',
  'ground plane',
  'motion blur',
  'dynamic pose',
  'sitting',
  'crossed arms',
  'hands in pockets',
  'arms touching body',
  'floating particles',
  'extra limbs',
  'multiple characters',
  'text',
  'watermark',
  'blurry',
  'low quality',
]

function tags(s: string): string[] {
  return s
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean)
}

/** 중복/빈 태그 제거 (대소문자 무시) */
export function joinTags(list: string[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of list) {
    const k = t.trim().toLowerCase()
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push(t.trim())
  }
  return out.join(', ')
}

export function buildPrompt(c: CharInfo): { prompt: string; negative: string } {
  const subject = ['single character', c.kind || 'character']
  const desc: string[] = []
  if (c.hair) desc.push(...tags(c.hair).map((t, i) => (i > 0 || /hair|bald/i.test(t) ? t : `${t} hair`)))
  if (c.eyes) desc.push(...tags(c.eyes).map((t, i) => (i > 0 || /eye/i.test(t) ? t : `${t} eyes`)))
  desc.push(...tags(c.outfit))
  if (c.colors) {
    const cs = tags(c.colors)
    desc.push(cs.some((t) => /colou?r/i.test(t)) ? cs.join(', ') : `${cs.length > 1 ? cs.slice(0, -1).join(', ') + ' and ' + cs[cs.length - 1] : cs[0]} color scheme`)
  }
  desc.push(...tags(c.accessories))
  desc.push(...tags(c.extra))
  const prompt = joinTags([...POSE_TAGS.slice(0, 2), ...subject, ...desc, c.body, ...c.styles, ...POSE_TAGS.slice(2), 'clean silhouette', '3D-ready character reference'])
  // Tripo 텍스트 입력 1024자 / 네거티브 255자 제한 (API 문서 기준)
  let negative = joinTags(NEGATIVE_TAGS)
  while (negative.length > 255) negative = negative.split(', ').slice(0, -1).join(', ')
  return { prompt: prompt.slice(0, 1024), negative }
}

/** Tripo 이미지 생성(참고 이미지 첨부)에 넣을 문장형 지시 */
export function buildImageGenInstruction(c: CharInfo): string {
  const who = c.name ? `the character "${c.name}"` : 'this character'
  return [
    `Redraw ${who} from the attached illustration as a clean 3D modeling reference.`,
    'Keep the exact same design, hairstyle, outfit, colors and accessories.',
    'Full body from head to feet, standing straight, front view, A-pose with arms slightly away from the body, legs slightly apart, neutral expression, mouth closed.',
    'Plain white background, even lighting, no shadow, no props, nothing cropped.',
    `Details: ${buildPrompt(c).prompt}`,
  ].join(' ')
}
