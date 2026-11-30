import { Navigate, Route, Routes } from "react-router-dom";
import HomePage from "./pages/HomePage.jsx";
import AdminLogin from "./pages/AdminLogin.jsx";
import AdminDashboard from "./pages/AdminDashboard.jsx";
import CustomerAuth from "./pages/CustomerAuth.jsx";
import TrackBooking from "./pages/TrackBooking.jsx";
import DriverAuth from "./pages/DriverAuth.jsx";
import DriverHome from "./pages/DriverHome.jsx";
export default function App() {
  return <Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/admin/login" element={<AdminLogin />} />
    <Route path="/track" element={<TrackBooking />} />
    <Route path="/login" element={<CustomerAuth />} />
    <Route path="/register" element={<CustomerAuth />} />
    <Route path="/driver/login" element={<DriverAuth />} />
    <Route path="/driver/register" element={<DriverAuth />} />
    <Route path="/driver" element={<DriverHome />} />
    <Route path="/driver/*" element={<Navigate to="/driver" replace />} />
    <Route path="/admin/*" element={<AdminDashboard />} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>;
}
