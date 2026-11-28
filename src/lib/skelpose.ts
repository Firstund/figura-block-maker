// 스켈레톤(뼈대)이 있는 모델: 윗팔 뼈를 돌려 팔 내리기 → 스키닝된 꼭짓점으로 다시 뽑기
import * as THREE from 'three'
import type { UpAxis } from './mesh'
import { detached } from './loader'

const ARM = /arm/i
const NOT_ARM = /(fore|lower|hand|twist|elbow|roll|armature|wrist|finger|thumb|_end|end$)/i

/** 각 팔의 가장 위쪽 팔 뼈 (UpperArm, mixamorig:LeftArm, arm_joint_R …) */
export function findArmBones(root: THREE.Object3D): THREE.Bone[] {
  const cands: THREE.Bone[] = []
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone && ARM.test(o.name) && !NOT_ARM.test(o.name)) cands.push(o as THREE.Bone)
  })
  const set = new Set(cands)
  return cands.filter((b) => {
    for (let p = b.parent; p; p = p.parent) if (set.has(p as THREE.Bone)) return false
    return true
  })
}

export function hasSkeleton(root: THREE.Object3D): boolean {
  let skinned = false
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true
  })
  return skinned && findArmBones(root).length >= 2
}

export function upVector(up: UpAxis): THREE.Vector3 {
  return up === 'z' ? new THREE.Vector3(0, 0, 1) : up === '-z' ? new THREE.Vector3(0, 0, -1) : up === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)
}

/** 원래 자세로 */
export function resetArmBones(root: THREE.Object3D) {
  for (const b of findArmBones(root)) {
    if (b.userData.origQuat) b.quaternion.copy(b.userData.origQuat as THREE.Quaternion)
    if (b.userData.origPos) b.position.copy(b.userData.origPos as THREE.Vector3)
  }
  root.updateMatrixWorld(true)
}

/**
 * 윗팔 뼈를 수평 아래 target 도 방향으로. 돌린 뼈 수 반환.
 * 이미 60° 이상 내려가 있는 팔은 그대로.
 * outward: 어깨를 바깥으로 밀기 (모델 좌표 단위) — 내린 팔이 몸통에 파묻히지 않게
 */
export function poseArmsDown(root: THREE.Object3D, up: UpAxis, target: number, outward = 0): number {
  return detached(root, () => poseInner(root, up, target, outward))
}

function poseInner(root: THREE.Object3D, up: UpAxis, target: number, outward: number): number {
  const bones = findArmBones(root)
  for (const b of bones) {
    if (!b.userData.origQuat) {
      b.userData.origQuat = b.quaternion.clone()
      b.userData.origPos = b.position.clone()
    } else {
      b.quaternion.copy(b.userData.origQuat as THREE.Quaternion)
      b.position.copy(b.userData.origPos as THREE.Vector3)
    }
  }
  root.updateMatrixWorld(true)
  const U = upVector(up)
  let n = 0
  const P = new THREE.Vector3(), C = new THREE.Vector3()
  for (const b of bones) {
    const child = b.children.find((c) => (c as THREE.Bone).isBone) ?? b.children[0]
    if (!child) continue
    b.getWorldPosition(P)
    child.getWorldPosition(C)
    const dir = C.sub(P)
    if (dir.lengthSq() < 1e-12) continue
    dir.normalize()
    const h = dir.clone().addScaledVector(U, -dir.dot(U))
    if (h.length() < 0.3) continue
    const angle = (Math.asin(Math.max(-1, Math.min(1, -dir.dot(U)))) * 180) / Math.PI
    if (angle > 60) continue
    h.normalize()
    if (outward > 0 && b.parent) {
      // 어깨 관절을 바깥으로
      const wp = new THREE.Vector3()
      b.getWorldPosition(wp)
      wp.addScaledVector(h, outward)
      b.position.copy(b.parent.worldToLocal(wp))
      b.updateMatrixWorld(true)
      b.getWorldPosition(P)
    }
    const T = (target * Math.PI) / 180
    const want = h.multiplyScalar(Math.cos(T)).addScaledVector(U, -Math.sin(T)).normalize()
    const q = new THREE.Quaternion().setFromUnitVectors(dir, want)
    const wq = new THREE.Quaternion()
    b.getWorldQuaternion(wq)
    const pq = new THREE.Quaternion()
    if (b.parent) b.parent.getWorldQuaternion(pq)
    const local = pq.invert().multiply(q.multiply(wq))
    b.quaternion.copy(local)
    b.updateMatrixWorld(true)
    n++
  }
  root.updateMatrixWorld(true)
  return n
}
