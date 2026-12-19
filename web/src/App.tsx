import { MotionConfig } from 'motion/react'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ControlRoom } from './app/ControlRoom'
const DriveScreen = lazy(() => import('./drive/DriveScreen').then(m => ({ default: m.DriveScreen })))
const StoryPage = lazy(() => import('./story/StoryPage').then(m => ({ default: m.StoryPage })))

export default function App() {
  return (
    // Every motion/react animation follows the visitor's reduced-motion setting.
    <MotionConfig reducedMotion="user">
    <BrowserRouter>
      <Suspense fallback={<div className="p-6 text-muted" role="status">Opening Fog Crash Shield…</div>}>
      <Routes>
        <Route path="/story" element={<StoryPage />} />
        <Route path="/drive" element={<DriveScreen />} />
        <Route path="*" element={<ControlRoom />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
    </MotionConfig>
  )
}
