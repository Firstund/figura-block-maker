# 🧱 Figura 블록 아바타 메이커

**Tripo3D로 만든 3D 모델(GLB/FBX/OBJ)** 을 마인크래프트 **블록 스타일(큐브) FiguraMC 아바타**로 바꿔 주는 웹앱이에요.
설치 없이 브라우저에서 바로 돌아가고, 파일은 내 컴퓨터 밖으로 나가지 않아요.

👉 **사용하기: https://firstund.github.io/figura-block-maker/**

## 하는 일
1. GLB / GLTF / FBX / OBJ(+MTL+PNG) 불러오기 (텍스처·버텍스 컬러·재질 색 지원, Draco/Meshopt 압축 GLB 지원)
2. 방향(위쪽 축, 90° 회전)·크기 맞추기 — 기본 키 32px = 마크 플레이어와 같음
3. 복셀화(표면 + 속 채우기) → 칸마다 원본 텍스처에서 색 뽑기 (면 방향별 색)
4. 그리디 박스 합치기(6가지 축 순서 중 최소) + 가려진 면 끄기 → 큐브 수 / Figura 복잡도(면 수) 최소화
5. 사람형 자동 부위 나누기: `Head`, `Body`, `RightArm`, `LeftArm`, `RightLeg`, `LeftLeg` (Figura 바닐라 부모 키워드) + 슬라이더로 직접 조정, 피벗 자동 계산
6. 면마다 픽셀 영역을 잡은 텍스처 아틀라스 PNG (색 개수 줄이기 선택)
7. 내보내기: Figura 아바타 ZIP (`avatar.json`, `model.bbmodel`, `texture.png`, `script.lua`, `avatar.png`) / `.bbmodel`만 / 텍스처만
8. 블록 미리보기 + 걷기 애니메이션 미리보기

## ① Tripo 준비 탭 (캐릭터 그림 → Tripo 3D 모델)
Charakuru(きゃらくる)처럼 단계별로 따라가는 가이드예요. 이미지는 브라우저 안에서만 처리돼요 (서버로 안 보냄).
1. **원본 일러스트 / 정면 / 측면 / 후면** 칸에 그림 넣기 (원본 한 장만 있어도 OK)
2. 자동 검사: 해상도, 배경(단색·투명·복잡), 잘림, 캐릭터 크기, 팔 자세(A-포즈), 세 방향 크기 일치
3. `🧽 전부 정리` → 흰 배경 · 가운데 · 1024×1024 정사각형 · 같은 키로 맞춤 → `⬇ 정리된 이미지 ZIP`
   - 측면이 반대쪽을 보면 `↔ 좌우 뒤집기`
   - 배경 지우기는 단색/투명 배경에서만 잘 돼요. 복잡한 배경은 배경 지우기 앱으로 먼저.
4. 캐릭터 정보(머리, 눈, 옷, 색…) + 스타일 칩 → **영어 프롬프트 / 네거티브 프롬프트 / 이미지 생성 지시문** 복사
   - (선택) Gemini API 키가 있으면 그림 보고 자동으로 채우기. 키는 브라우저(localStorage)에만 저장.
5. 단계별 안내(했어요 체크): studio.tripo3d.ai → Multi-view(정면 + 측면/후면) 또는 Image to 3D → Smart Mesh, 10,000 폴리 → 텍스처 → **GLB Export**
6. `📦 GLB 받았으면 여기로` → ② 블록 변환 탭

## ② 블록 변환 사용법
1. **Tripo3D**에서 캐릭터 생성 → Download → **GLB** (텍스처 포함) — 자세한 건 ① 탭
2. 이 사이트에 GLB 끌어다 놓기
3. 정면 보기에서 얼굴이 화면 쪽인지 확인 (아니면 `↻ 90° 돌리기`)
4. 해상도/다듬기/색 개수 고르기, 또는 목표 복잡도 고르고 `✨ 자동 맞추기`
5. `부위 색` 화면에서 머리/몸/팔/다리 나뉜 걸 확인, 이상하면 슬라이더 조정
6. `⬇ Figura 아바타 ZIP 받기`
7. 마크 → Figura 옷장(Wardrobe) → 📁 폴더 열기 → ZIP을 `figura/avatars` 폴더에 넣기 → 목록에서 클릭
   - 기본 런처: `%appdata%\.minecraft\figura\avatars`
   - CurseForge / Modrinth / Prism: 인스턴스 폴더 안 `figura\avatars`
   - ZIP 그대로 인식(Figura 0.1.4+). 혹시 안 보이면 압축을 풀어 폴더째 넣기

## Figura 제한 (기본값)
| 신뢰도 | 복잡도(면 수) | 텍스처 |
|---|---|---|
| 낮음 Low | 512 | 128 |
| 기본 Default | 2048 | 512 |
| 높음 High | 4096 | 2048 |

다른 사람에게 다 보이려면 **기본(2048면, 텍스처 512) 이하**가 좋아요. 앱이 수치를 보여 주고 `자동 맞추기`로 맞춰 줘요.

## 알려진 한계
- 사람형(머리·몸·팔2·다리2) 기준 자동 나누기. 꼬리·날개·치마·긴 머리·네발 동물은 수동 조정이 필요하거나 맞지 않아요.
- 팔을 옆으로 쭉 편 T-포즈면 마크에서 팔이 옆으로 뻗은 채 흔들려요 → Tripo에서 **A-포즈(팔 살짝 내림)** 로 뽑는 걸 추천.
- 색은 복셀(칸) 1개 = 1픽셀. 얼굴 같은 작은 디테일은 해상도 32에서 뭉개질 수 있어요(48/64로 올리면 나아지지만 큐브가 늘어요).
- 구멍 난(닫히지 않은) 메시는 속 채우기가 안 돼 큐브가 늘어날 수 있어요.
- Tripo API로 앱 안에서 바로 생성하는 기능은 없어요 (Tripo API는 구독과 별도 유료 크레딧 + 브라우저에서 파일 다운로드가 막힘). tripo3d.ai에서 GLB로 받아 주세요.
- Figura/Blockbench 형식 검사는 자동 테스트로 했지만, 실제 마크 게임 안 확인은 직접 해 봐야 해요.

## 개발
```bash
npm install
npm run dev     # 로컬
npm test        # 단위 테스트 (복셀화/부위 나누기/bbmodel/zip)
npm run build
```
- `e2e/flow.py` — 브라우저 E2E (샘플 → 변환 → ZIP 다운로드)
- `e2e/blockbench_check.py` — 실제 Blockbench(web)에서 .bbmodel 열기 확인
- `e2e/uv_check.py` — Blockbench가 만든 큐브 메시 UV와 우리 UV 규칙 숫자 비교
- `e2e/figura_validate.py` — Figura 파서 조건 검사

샘플 `public/samples/RobotExpressive.glb`: Tomás Laulhé (Quaternius), CC0 1.0.
