import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const BUYER_TYPES = ['Retailer / Kirana', 'Wholesaler', 'Distributor', 'HoReCa', 'Institution'];

export default function AuthPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [regForm, setRegForm] = useState({
    businessName: '',
    ownerName: '',
    email: '',
    phone: '',
    gstin: '',
    buyerType: 'Retailer / Kirana',
    password: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const user = await login(loginForm.email, loginForm.password);
      navigate(user.role === 'admin' ? '/admin' : '/');
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await register(regForm);
      navigate('/');
    } catch (err) {
      const details = err.response?.data?.details;
      setError(details ? details.map((d) => d.message).join(' | ') : err.response?.data?.error || 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container mt-3">
      {error && <div className="alert alert-err">{error}</div>}
      <div className="grid-2" style={{ alignItems: 'stretch' }}>
        {/* Login Card */}
        <div className="panel">
          <div className="between mb-2">
            <h2 className="dk" style={{ fontSize: 18, fontWeight: 900 }}>
              Buyer / Admin Login
            </h2>
            <span className="chip">Existing account</span>
          </div>
          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label className="label">Business Email</label>
              <input
                type="email"
                className="input"
                required
                placeholder="orders@guptatraders.in"
                value={loginForm.email}
                onChange={(e) => setLoginForm({ ...loginForm, email: e.target.value })}
              />
            </div>
            <div>
              <label className="label">Password</label>
              <input
                type="password"
                className="input"
                required
                placeholder="••••••••"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
              />
            </div>
            <button type="submit" className="btn btn-navy btn-block" disabled={busy}>
              {busy ? 'Signing in...' : 'Login'}
            </button>
          </form>

          <div className="alert alert-info mt-3" style={{ fontSize: 12 }}>
            <b>Seeded Demo Credentials (after running npm run seed):</b>
            <br />
            Admin: <code>admin@bulksetu.in</code> / <code>Admin@BulkSetu2026!</code>
            <br />
            Buyer: <code>orders@guptatraders.in</code> / <code>Buyer@BulkSetu2026!</code>
          </div>
        </div>

        {/* Register Card */}
        <div className="panel">
          <div className="between mb-2">
            <h2 className="dk" style={{ fontSize: 18, fontWeight: 900 }}>
              New to BulkSetu? Register as Buyer
            </h2>
            <span className="chip chip-navy">Free · 2 min</span>
          </div>
          <form onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
            <div className="grid-2" style={{ gap: 10 }}>
              <div>
                <label className="label">Business Name</label>
                <input
                  className="input"
                  required
                  placeholder="Gupta Traders & Co."
                  value={regForm.businessName}
                  onChange={(e) => setRegForm({ ...regForm, businessName: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Owner / Contact Name</label>
                <input
                  className="input"
                  required
                  placeholder="Ramesh Gupta"
                  value={regForm.ownerName}
                  onChange={(e) => setRegForm({ ...regForm, ownerName: e.target.value })}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 10 }}>
              <div>
                <label className="label">Business Email</label>
                <input
                  type="email"
                  className="input"
                  required
                  placeholder="buyer@company.in"
                  value={regForm.email}
                  onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Mobile (for SMS alerts)</label>
                <input
                  className="input"
                  required
                  placeholder="+91 98111 22334"
                  value={regForm.phone}
                  onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                />
              </div>
            </div>

            <div>
              <label className="label">GSTIN (optional — for B2B input tax credit)</label>
              <input
                className="input"
                maxLength={15}
                placeholder="27AAACG4321K1Z8"
                value={regForm.gstin}
                onChange={(e) => setRegForm({ ...regForm, gstin: e.target.value.toUpperCase() })}
              />
            </div>

            <div>
              <label className="label">I buy as</label>
              <div className="flex" style={{ flexWrap: 'wrap' }}>
                {BUYER_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`btn btn-sm ${regForm.buyerType === t ? 'btn-navy' : ''}`}
                    onClick={() => setRegForm({ ...regForm, buyerType: t })}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label">Password (min 8 chars, 1 uppercase, 1 number)</label>
              <input
                type="password"
                className="input"
                required
                minLength={8}
                placeholder="Create strong password"
                value={regForm.password}
                onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
              />
            </div>

            <button type="submit" className="btn btn-org btn-block" disabled={busy}>
              Create Buyer Account → Start Buying
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
