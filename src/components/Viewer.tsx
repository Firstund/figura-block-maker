import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { View3D } from './view3d'

export const Viewer = forwardRef<View3D | null, { onReady?: (v: View3D) => void }>(function Viewer({ onReady }, ref) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<View3D | null>(null)
  useImperativeHandle(ref, () => view.current as View3D, [])
  useEffect(() => {
    const v = new View3D(host.current!)
    view.current = v
    ;(window as unknown as { __fbmView?: View3D }).__fbmView = v
    onReady?.(v)
    return () => {
      v.dispose()
      view.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <div className="viewer" ref={host} />
})
