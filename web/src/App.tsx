import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ControlRoom } from './app/ControlRoom'
import { DriveScreen } from './drive/DriveScreen'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/drive" element={<DriveScreen />} />
        <Route path="*" element={<ControlRoom />} />
      </Routes>
    </BrowserRouter>
  )
}
