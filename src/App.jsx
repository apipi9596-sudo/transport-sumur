import { useState, useEffect } from 'react'
import { supabase } from './lib/supabase'
import './App.css'

const services = [
  { id: 'ojek', name: 'Ojek', icon: '🏍️', desc: 'Antar penumpang', number: '01' },
  { id: 'kurir', name: 'Kurir', icon: '📦', desc: 'Kirim barang', number: '02' },
  { id: 'makanan', name: 'Makanan', icon: '🍱', desc: 'Pesan makanan', number: '03' },
]

const statusLabels = {
  waiting_driver: 'Menunggu driver',
  accepted: 'Driver menerima pesanan',
  picked_up: 'Dalam perjalanan',
  completed: 'Pesanan selesai',
  cancelled: 'Pesanan dibatalkan',
}

function createTrackingToken() {
  const bytes = new Uint8Array(32)
  window.crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function App() {
  const [view, setView] = useState('customer')
  const [service, setService] = useState('ojek')
  const [pickup, setPickup] = useState('')
  const [destination, setDestination] = useState('')
  const [order, setOrder] = useState(null)
  const [loading, setLoading] = useState(false)

  const [trackingInput, setTrackingInput] = useState('')
  const [trackingResult, setTrackingResult] = useState(null)
  const [trackingLoading, setTrackingLoading] = useState(false)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [driverUser, setDriverUser] = useState(null)
  const [driverOrders, setDriverOrders] = useState([])
  const [driverLoading, setDriverLoading] = useState(false)

  const [adminUser, setAdminUser] = useState(null)
  const [adminOrders, setAdminOrders] = useState([])
  const [adminDrivers, setAdminDrivers] = useState([])
  const [adminLoading, setAdminLoading] = useState(false)
  const [adminError, setAdminError] = useState('')

  const selectedService = services.find(item => item.id === service)

  async function loadAdminData(userOverride = null) {
    const activeUser = userOverride || adminUser
    if (!activeUser) return

    setAdminLoading(true)

    const [ordersResult, driversResult] = await Promise.all([
      supabase
        .from('orders')
        .select('id, order_code, service_type, pickup_address, destination_address, status, created_at, driver_id')
        .order('created_at', { ascending: false }),
      supabase
        .from('driver_profiles')
        .select('user_id, display_name, is_active')
        .order('display_name', { ascending: true }),
    ])

    setAdminLoading(false)

    if (ordersResult.error) {
      setAdminError('Gagal memuat data pesanan: ' + ordersResult.error.message)
      return
    }

    if (driversResult.error) {
      setAdminError('Gagal memuat data driver: ' + driversResult.error.message)
      return
    }

    setAdminError('')
    setAdminOrders(ordersResult.data || [])
    setAdminDrivers(driversResult.data || [])
  }

  async function adminLogin(e) {
    e.preventDefault()
    setAdminLoading(true)
    setAdminError('')

    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      setAdminLoading(false)
      setAdminError('Login gagal: ' + error.message)
      return
    }

    setPassword('')

    const { data: profile, error: profileError } = await supabase
      .from('admin_profiles')
      .select('user_id, display_name, is_active')
      .eq('user_id', data.user.id)
      .eq('is_active', true)
      .maybeSingle()

    if (profileError || !profile) {
      await supabase.auth.signOut()
      setDriverUser(null)
      setAdminLoading(false)
      setAdminError('Akun ini tidak memiliki akses Admin yang aktif.')
      return
    }

    setDriverUser(data.user)
    const verifiedAdmin = { ...data.user, display_name: profile.display_name }
    setAdminUser(verifiedAdmin)
    await loadAdminData(verifiedAdmin)
  }

  async function loadDriverOrders() {
    setDriverLoading(true)

    const { data, error } = await supabase
      .from('orders')
      .select('id, order_code, service_type, pickup_address, destination_address, status, created_at, driver_id')
      .order('created_at', { ascending: false })

    setDriverLoading(false)

    if (error) {
      alert('Gagal memuat pesanan: ' + error.message)
      return
    }

    setDriverOrders(data || [])
  }

  useEffect(() => {
    let active = true

    async function checkSession() {
      const { data, error } = await supabase.auth.getSession()

      if (error || !active || !data.session) return

      setDriverUser(data.session.user)

      const { data: adminProfile } = await supabase
        .from('admin_profiles')
        .select('user_id, display_name, is_active')
        .eq('user_id', data.session.user.id)
        .eq('is_active', true)
        .maybeSingle()

      if (active && adminProfile) {
        const verifiedAdmin = { ...data.session.user, display_name: adminProfile.display_name }
        setAdminUser(verifiedAdmin)
        await loadAdminData(verifiedAdmin)
      }

      const { data: orders, error: orderError } = await supabase
        .from('orders')
        .select('id, order_code, service_type, pickup_address, destination_address, status, created_at, driver_id')
        .order('created_at', { ascending: false })

      if (active && !orderError) {
        setDriverOrders(orders || [])
      }
    }

    checkSession()

    return () => {
      active = false
    }
  }, [])
  // Otomatis memeriksa pesanan baru setiap 5 detik
  useEffect(() => {
    if (!driverUser) return

    const interval = window.setInterval(() => {
      loadDriverOrders()
    }, 5000)

    return () => window.clearInterval(interval)
  }, [driverUser])

  // Memperbarui ringkasan dan daftar Admin otomatis setiap 10 detik.
  useEffect(() => {
    if (!adminUser) return

    const interval = window.setInterval(() => {
      loadAdminData()
    }, 10000)

    return () => window.clearInterval(interval)
  }, [adminUser])
  async function createOrder(e) {
    e.preventDefault()

    if (!pickup.trim() || !destination.trim()) {
      alert('Mohon isi lokasi penjemputan dan tujuan.')
      return
    }

    setLoading(true)

    const orderCode = 'TS-' + Date.now().toString().slice(-6)
    const trackingToken = createTrackingToken()

    const { error } = await supabase
      .from('orders')
      .insert({
        order_code: orderCode,
        service_type: service,
        pickup_address: pickup.trim(),
        destination_address: destination.trim(),
        tracking_token: trackingToken,
      })

    setLoading(false)

    if (error) {
      alert('Pesanan gagal disimpan: ' + error.message)
      return
    }

    setOrder({
      id: orderCode,
      token: trackingToken,
      service: selectedService.name,
      pickup: pickup.trim(),
      destination: destination.trim(),
      status: 'Menunggu driver',
    })
    setTrackingInput(trackingToken)

    const { data: trackingData } = await supabase.rpc('track_order', {
      p_tracking_token: trackingToken,
    })

    if (trackingData?.length > 0) {
      setTrackingResult(trackingData[0])
    }
    setPickup('')
    setDestination('')
  }
  // Memperbarui status pesanan pelanggan otomatis setiap 5 detik
  useEffect(() => {
    if (!trackingResult || !trackingInput.trim()) return

    const refreshTracking = async () => {
      const { data, error } = await supabase.rpc('track_order', {
        p_tracking_token: trackingInput.trim(),
      })

      if (!error && data?.length > 0) {
        setTrackingResult(data[0])

        setOrder(prev => {
          if (!prev || prev.id !== data[0].order_code) return prev

          return {
            ...prev,
            status: statusLabels[data[0].status] || data[0].status,
          }
        })
      }
    }

    const interval = window.setInterval(refreshTracking, 5000)

    return () => window.clearInterval(interval)
  }, [trackingResult?.order_code, trackingInput])
  async function trackOrder(e) {
    e.preventDefault()

    if (!trackingInput.trim()) {
      alert('Masukkan kode pelacakan.')
      return
    }

    setTrackingLoading(true)
    setTrackingResult(null)

    const { data, error } = await supabase.rpc('track_order', {
      p_tracking_token: trackingInput.trim(),
    })

    setTrackingLoading(false)

    if (error) {
      alert('Gagal memeriksa pesanan: ' + error.message)
      return
    }

    if (!data || data.length === 0) {
      alert('Pesanan tidak ditemukan. Periksa kembali kode pelacakan.')
      return
    }

    setTrackingResult(data[0])
  }

  async function driverLogin(e) {
    e.preventDefault()
    setDriverLoading(true)

    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    setDriverLoading(false)

    if (error) {
      alert('Login gagal: ' + error.message)
      return
    }

    setDriverUser(data.user)
    setPassword('')
    await loadDriverOrders()
  }

  async function acceptOrder(orderId) {
    setDriverLoading(true)

    const { data, error } = await supabase.rpc('accept_order', {
      p_order_id: orderId,
    })

    setDriverLoading(false)

    if (error) {
      alert('Gagal menerima pesanan: ' + error.message)
      return
    }

    alert(data ? 'Pesanan berhasil diterima.' : 'Pesanan sudah diterima driver lain.')
    await loadDriverOrders()
  }

  async function updateStatus(orderId, newStatus) {
    setDriverLoading(true)

    const { data, error } = await supabase.rpc('update_order_status', {
      p_order_id: orderId,
      p_new_status: newStatus,
    })

    setDriverLoading(false)

    if (error) {
      alert('Gagal mengubah status: ' + error.message)
      return
    }

    if (!data) {
      alert('Status tidak berubah. Periksa status pesanan.')
      return
    }

    alert('Status pesanan berhasil diperbarui.')
    await loadDriverOrders()
  }

  async function driverLogout() {
    const { error } = await supabase.auth.signOut()

    if (error) {
      alert('Gagal keluar: ' + error.message)
      return
    }

    setDriverUser(null)
    setDriverOrders([])
    setAdminUser(null)
    setAdminOrders([])
    setAdminDrivers([])
    setView('customer')
  }

  function scrollToBooking() {
    document.getElementById('booking')?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    })
  }

  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="brand-icon">
            <span>T</span>
            <i />
          </div>
          <div>
            <h2>TRANSPORT SUMUR</h2>
            <span>Layanan lokal, lebih dekat.</span>
          </div>
        </div>

        <div className="location">
          <span>⌖</span> Kecamatan Sumur
        </div>
      </header>

      <main className="main">
        <nav className="top-navigation">
          <button
            className={view === 'customer' ? 'nav-link active' : 'nav-link'}
            onClick={() => setView('customer')}
          >
            <span>⌂</span> Halaman Pelanggan
          </button>
          <button
            className={view === 'driver' ? 'nav-link active' : 'nav-link'}
            onClick={() => setView('driver')}
          >
            <span>♙</span> Dashboard Driver
          </button>
          <button
            className={view === 'admin' ? 'nav-link active' : 'nav-link'}
            onClick={() => { setAdminError(''); setView('admin') }}
          >
            <span>▣</span> Admin
          </button>
        </nav>

        {view === 'customer' && (
          <>
            <section className="hero">
              <div className="hero-orbit orbit-one" />
              <div className="hero-orbit orbit-two" />
              <div className="hero-content">
                <span className="hero-label">
                  <span className="live-dot" /> LAYANAN TRANSPORTASI LOKAL
                </span>
                <h1>
                  Perjalanan dan kebutuhanmu,
                  <br />
                  jadi <span>lebih mudah.</span>
                </h1>
                <p>
                  Pesan ojek, kirim barang, dan pesan makanan
                  dalam satu aplikasi.
                </p>
                <button className="hero-button" onClick={scrollToBooking}>
                  Pesan Sekarang <span>↗</span>
                </button>
                <div className="hero-caption">
                  <span className="caption-line" />
                  <span>MELAYANI MASYARAKAT SUMUR</span>
                </div>
              </div>

              <div className="hero-art">
                <div className="hero-platform platform-back" />
                <div className="hero-platform platform-front" />
                <div className="hero-glow" />
                <div className="hero-orb">
                  <span>🏍️</span>
                </div>
                <div className="floating-card floating-card-top">
                  <span className="float-icon">✦</span>
                  <span><strong>Mudah dipesan</strong><small>Layanan dalam satu aplikasi</small></span>
                </div>
                <div className="floating-card floating-card-bottom">
                  <span className="float-pin">⌖</span>
                  <span><strong>Area Sumur</strong><small>Layanan lokal terdekat</small></span>
                  <span className="float-check">✓</span>
                </div>
              </div>
              <div className="hero-decoration">TS</div>
            </section>

            <section className="booking" id="booking">
              <div className="section-heading">
                <div>
                  <span className="section-label">01 — MULAI PESAN</span>
                  <h2>Mau ke mana hari ini?</h2>
                  <p className="section-subtitle">Pilih layanan yang kamu butuhkan.</p>
                </div>
                <span className="step"><span>01</span> / 02</span>
              </div>

              <div className="services">
                {services.map(item => (
                  <button
                    key={item.id}
                    className={`service service-${item.id} ${service === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setService(item.id)
                      setOrder(null)
                    }}
                  >
                    <span className="service-number">{item.number}</span>
                    <span className={`service-art ${item.id}`}>
                      <span className="service-art-shadow" />
                      <span className="service-emoji">{item.icon}</span>
                      <span className="service-art-ring" />
                    </span>
                    <span className="service-info">
                      <strong>{item.name}</strong>
                      <small>{item.desc}</small>
                      <span className="service-choose">Pilih layanan <b>↗</b></span>
                    </span>
                    {service === item.id && <span className="selected-check">✓</span>}
                  </button>
                ))}
              </div>

              <div className="form-divider">
                <span className="section-label">02 — DETAIL PERJALANAN</span>
                <span className="form-secure">⌑ Data pesanan aman</span>
              </div>

              <form className="booking-form" onSubmit={createOrder}>
                <div className="form-group">
                  <label><span className="location-dot green" /> Lokasi penjemputan</label>
                  <input
                    value={pickup}
                    onChange={e => setPickup(e.target.value)}
                    placeholder="Masukkan lokasi penjemputan"
                    required
                  />
                </div>

                <div className="form-group">
                  <label>
                    <span className="location-dot red" />
                    {service === 'ojek'
                      ? 'Tujuan perjalanan'
                      : service === 'kurir'
                        ? 'Alamat penerima'
                        : 'Alamat pengantaran'}
                  </label>
                  <input
                    value={destination}
                    onChange={e => setDestination(e.target.value)}
                    placeholder="Masukkan alamat tujuan"
                    required
                  />
                </div>

                <button className="submit-button" type="submit" disabled={loading}>
                  {loading ? 'Menyimpan...' : <><span>➤</span> Buat Pesanan</>}
                </button>
              </form>

              {order && (
                <div className="order-result">
                  <div className="success-icon">✓</div>
                  <div className="result-content">
                    <h3>Pesanan berhasil disimpan!</h3>
                    <p>Nomor: <strong>{order.id}</strong></p>
                    <p>Layanan: {order.service}</p>
                    <p>Dari: {order.pickup}</p>
                    <p>Tujuan: {order.destination}</p>
                    <p>Status: <span className="status">{order.status}</span></p>
                    <p><strong>Kode pelacakan:</strong></p>
                    <p className="tracking-token">{order.token}</p>
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(order.token)
                        alert('Kode pelacakan disalin.')
                      }}
                    >
                      Salin Kode Pelacakan
                    </button>
                  </div>
                </div>
              )}
            </section>

            <div className="bottom-grid">
              <section className="tracking-panel">
                <div className="tracking-heading">
                  <span className="tracking-symbol">◎</span>
                  <div>
                    <span className="section-label">CEK PESANAN</span>
                    <h2>Lacak perjalananmu</h2>
                    <p className="section-subtitle">Pantau status pesanan secara langsung.</p>
                  </div>
                </div>

                <form onSubmit={trackOrder} className="tracking-form">
                  <input
                    value={trackingInput}
                    onChange={e => setTrackingInput(e.target.value)}
                    placeholder="Masukkan kode pelacakan"
                  />
                  <button type="submit" disabled={trackingLoading}>
                    {trackingLoading ? '...' : 'Lacak ↗'}
                  </button>
                </form>

                {trackingResult && (
                  <div className="tracking-result">
                    <strong>{trackingResult.order_code}</strong>
                    <p>{trackingResult.pickup_address} → {trackingResult.destination_address}</p>
                    <span className="status">
                      {statusLabels[trackingResult.status] || trackingResult.status}
                    </span>
                  </div>
                )}
              </section>

              <section className="features">
                <div className="feature">
                  <span>🛡️</span>
                  <strong>Praktis</strong>
                  <small>Pesan dari rumah</small>
                </div>
                <div className="feature">
                  <span>📍</span>
                  <strong>Lokal</strong>
                  <small>Melayani Sumur</small>
                </div>
                <div className="feature">
                  <span>🤝</span>
                  <strong>Mudah</strong>
                  <small>Untuk semua kebutuhan</small>
                </div>
              </section>
            </div>
          </>
        )}


        {view === 'admin' && (
          <section className="admin-dashboard">
            <div className="admin-heading">
              <div>
                <span className="section-label">PUSAT KENDALI OPERASIONAL</span>
                <h1>Dashboard Admin</h1>
                <p>Pantau pesanan dan mitra pengemudi Transport Sumur.</p>
              </div>
              <div className="admin-illustration">📊</div>
            </div>

            {!adminUser ? (
              <div className="admin-login">
                <div className="login-icon">🔐</div>
                <h2>Login Admin</h2>
                <p>Halaman khusus pengelola Transport Sumur. Akses diverifikasi oleh sistem.</p>
                <form onSubmit={adminLogin}>
                  <div className="form-group">
                    <label>Email Admin</label>
                    <input
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="Masukkan email admin"
                      autoComplete="username"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Password</label>
                    <input
                      type="password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Masukkan password"
                      autoComplete="current-password"
                      required
                    />
                  </div>
                  {adminError && <p className="admin-error" role="alert">{adminError}</p>}
                  <button className="submit-button" type="submit" disabled={adminLoading}>
                    {adminLoading ? 'Memverifikasi...' : 'Masuk Dashboard Admin →'}
                  </button>
                </form>
              </div>
            ) : (
              <>
                <div className="admin-toolbar">
                  <div>
                    <span className="online-dot" />
                    <strong>{adminUser.display_name || 'Admin aktif'}</strong>
                    <p>{adminUser.email}</p>
                  </div>
                  <div className="toolbar-actions">
                    <button className="secondary-button" onClick={() => loadAdminData()} disabled={adminLoading}>
                      {adminLoading ? 'Memuat...' : '↻ Muat Ulang Data'}
                    </button>
                    <button className="logout-button" onClick={driverLogout}>Keluar</button>
                  </div>
                </div>

                {adminError && <p className="admin-error" role="alert">{adminError}</p>}

                <div className="admin-stats">
                  <article className="admin-stat">
                    <span>Total Pesanan</span>
                    <strong>{adminOrders.length}</strong>
                  </article>
                  <article className="admin-stat">
                    <span>Menunggu Driver</span>
                    <strong>{adminOrders.filter(item => item.status === 'waiting_driver').length}</strong>
                  </article>
                  <article className="admin-stat">
                    <span>Dalam Proses</span>
                    <strong>{adminOrders.filter(item => ['accepted', 'picked_up'].includes(item.status)).length}</strong>
                  </article>
                  <article className="admin-stat">
                    <span>Selesai</span>
                    <strong>{adminOrders.filter(item => item.status === 'completed').length}</strong>
                  </article>
                </div>

                <section className="admin-section">
                  <div className="admin-section-title">
                    <div>
                      <span className="section-label">AKTIVITAS LAYANAN</span>
                      <h2>Semua Pesanan</h2>
                    </div>
                    <span>{adminOrders.length} data</span>
                  </div>
                  {adminOrders.length === 0 ? (
                    <div className="admin-empty">Belum ada data pesanan.</div>
                  ) : (
                    <div className="admin-table-wrap">
                      <table className="admin-table">
                        <thead>
                          <tr><th>Nomor</th><th>Layanan</th><th>Penjemputan</th><th>Tujuan</th><th>Status</th><th>Waktu</th></tr>
                        </thead>
                        <tbody>
                          {adminOrders.map(item => (
                            <tr key={item.id}>
                              <td><strong>{item.order_code}</strong></td>
                              <td>{services.find(s => s.id === item.service_type)?.name || item.service_type}</td>
                              <td>{item.pickup_address}</td>
                              <td>{item.destination_address}</td>
                              <td><span className={`status status-${item.status}`}>{statusLabels[item.status] || item.status}</span></td>
                              <td>{new Date(item.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="admin-section">
                  <div className="admin-section-title">
                    <div>
                      <span className="section-label">MITRA PENGEMUDI</span>
                      <h2>Daftar Driver</h2>
                    </div>
                    <span>{adminDrivers.length} akun</span>
                  </div>
                  {adminDrivers.length === 0 ? (
                    <div className="admin-empty">Belum ada data driver.</div>
                  ) : (
                    <div className="admin-driver-list">
                      {adminDrivers.map(driver => (
                        <article className="admin-driver-row" key={driver.user_id}>
                          <span className="admin-driver-icon">🛵</span>
                          <div><strong>{driver.display_name}</strong><small>ID: {driver.user_id}</small></div>
                          <span className={driver.is_active ? 'admin-active' : 'admin-inactive'}>{driver.is_active ? 'Aktif' : 'Nonaktif'}</span>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </section>
        )}

        {view === 'driver' && (
          <section className="driver-dashboard">
            <div className="driver-heading">
              <div>
                <span className="section-label">AREA MITRA PENGEMUDI</span>
                <h1>Dashboard Driver</h1>
                <p>Kelola dan selesaikan pesanan pelanggan.</p>
              </div>
              <div className="driver-illustration">🛵</div>
            </div>

            {!driverUser ? (
              <div className="driver-login">
                <div className="login-icon">♙</div>
                <h2>Selamat datang, Driver!</h2>
                <p>Silakan masuk menggunakan akun pengemudi.</p>

                <form onSubmit={driverLogin}>
                  <div className="form-group">
                    <label>Email Driver</label>
                    <input
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="Masukkan email akun driver"
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label>Password</label>
                    <input
                      type="password"
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      placeholder="Masukkan password"
                      required
                    />
                  </div>

                  <button className="submit-button" type="submit" disabled={driverLoading}>
                    {driverLoading ? 'Memeriksa...' : 'Login Driver →'}
                  </button>
                </form>
              </div>
            ) : (
              <>
                <div className="driver-toolbar">
                  <div>
                    <span className="online-dot" />
                    <strong>Driver aktif</strong>
                    <p>{driverUser.email}</p>
                  </div>
                  <div className="toolbar-actions">
                    <button className="secondary-button" onClick={loadDriverOrders} disabled={driverLoading}>
                      {driverLoading ? 'Memuat...' : '↻ Muat Ulang'}
                    </button>
                    <button className="logout-button" onClick={driverLogout}>
                      Keluar
                    </button>
                  </div>
                </div>

                <div className="orders-heading">
                  <h2>Daftar Pesanan</h2>
                  <span>{driverOrders.length} pesanan</span>
                </div>

                {driverOrders.length === 0 && (
                  <div className="empty-orders">
                    <span>📭</span>
                    <h3>Belum ada pesanan</h3>
                    <p>Pesanan pelanggan akan muncul di sini.</p>
                  </div>
                )}

                <div className="driver-orders">
                  {driverOrders.map(item => (
                    <article className="driver-order" key={item.id}>
                      <div className="driver-order-top">
                        <strong>{item.order_code}</strong>
                        <span className={`status status-${item.status}`}>
                          {statusLabels[item.status] || item.status}
                        </span>
                      </div>

                      <p className="order-service">
                        {services.find(s => s.id === item.service_type)?.icon || '📦'}
                        {' '}{item.service_type}
                      </p>

                      <div className="route-info">
                        <p><span className="location-dot green" />{item.pickup_address}</p>
                        <p><span className="location-dot red" />{item.destination_address}</p>
                      </div>

                      {item.status === 'waiting_driver' && (
                        <button className="submit-button" onClick={() => acceptOrder(item.id)} disabled={driverLoading}>
                          Terima Pesanan
                        </button>
                      )}

                      {item.status === 'accepted' && item.driver_id === driverUser.id && (
                        <button className="submit-button" onClick={() => updateStatus(item.id, 'picked_up')} disabled={driverLoading}>
                          Mulai Perjalanan
                        </button>
                      )}

                      {item.status === 'picked_up' && item.driver_id === driverUser.id && (
                        <button className="submit-button" onClick={() => updateStatus(item.id, 'completed')} disabled={driverLoading}>
                          Selesaikan Pesanan
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        )}
      </main>

      <footer className="footer">
        <div>© 2026 Transport Sumur. Demo pengembangan aplikasi.</div>
        <strong>Transport Sumur, Selalu Bersama Anda</strong>
        <button className="admin-entry" onClick={() => { setAdminError(''); setView('admin') }}>
          Akses Admin
        </button>
      </footer>
    </div>
  )
}

export default App
