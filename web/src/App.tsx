import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ControlRoom } from './app/ControlRoom'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<ControlRoom />} />
        <Route path="*" element={<ControlRoom />} />
      </Routes>
    </BrowserRouter>
  )
}
