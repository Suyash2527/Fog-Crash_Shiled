import { MotionConfig } from 'motion/react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ControlRoom } from './app/ControlRoom'
import { DriveScreen } from './drive/DriveScreen'
import { StoryPage } from './story/StoryPage'

export default function App() {
  return (
    // Every motion/react animation follows the visitor's reduced-motion setting.
    <MotionConfig reducedMotion="user">
    <BrowserRouter>
      <Routes>
        <Route path="/story" element={<StoryPage />} />
        <Route path="/drive" element={<DriveScreen />} />
        <Route path="*" element={<ControlRoom />} />
      </Routes>
    </BrowserRouter>
    </MotionConfig>
  )
}
