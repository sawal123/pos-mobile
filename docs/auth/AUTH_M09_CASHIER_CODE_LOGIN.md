# AUTH-M09 — Laporan Implementasi Login Kasir dengan Kode (Owner vs Kasir)

**Tanggal:** 23 Desember 2026  
**Status:** Selesai & Terverifikasi (Backend PHPUnit + Mobile Vitest + Vite Build)  
**Cakupan:** `pos_dashboard` (Laravel Backend & Web Dashboard) + `pos-mobile` (Vue/Capacitor Mobile App)

---

## 1. Ringkasan Perubahan

Sebelumnya, kasir harus memiliki akun email & password, login terlebih dahulu dengan email/password, lalu memasukkan kode pairing 4 digit untuk menghubungkan perangkat.

Dengan perubahan ini:
1. **Dashboard / Owner** dapat menambahkan kasir baru cukup dengan **Nama Kasir + Cabang/Outlet** (tanpa email/password), atau membuat kode login untuk kasir yang sudah terdaftar.
2. Dashboard menerbitkan **kode login kasir 6 karakter** (alfanumerik tanpa karakter ambigu, berlaku **30 menit**, **sekali pakai**).
3. **POS Mobile** menyediakan pilihan peran login:
   - **Owner**: login menggunakan Email & Password atau Google Sign-In.
   - **Kasir (Kode)**: cukup memasukkan **kode 6 karakter** dari owner.
4. Saat kasir login menggunakan kode, server **sekaligus otomatis menghubungkan (auto-pairing) perangkat** ke bisnis & cabang terkait, sehingga kasir tidak perlu memasukkan kode dua kali.

---

## 2. Alur End-to-End

1. **Owner di Dashboard (`pos_dashboard`)**:
   - Buka menu **Pengguna & Kasir** (`/users`).
   - **Tambah kasir baru**: klik **Tambah Pengguna** → pilih tab **Kasir (Kode)** → isi **Nama Kasir** dan pilih **Cabang/Outlet** → klik **Buat Kasir & Kode Login**. Modal kode 6 karakter langsung terbuka.
   - **Kasir lama**: klik tombol **Kode Login** pada baris kasir di tabel/kartu. Kode 6 karakter baru langsung dibuat dan kode lama yang belum terpakai otomatis dibatalkan.
2. **Kasir di POS Mobile (`pos-mobile`)**:
   - Dari halaman awal (`WelcomeView`), pilih **Masuk sebagai Kasir** (atau dari layar Cloud Login pilih tab peran **Kasir (Kode)**).
   - Masukkan **kode 6 karakter** dari owner (input otomatis huruf besar & membersihkan spasi/strip) dan opsional ubah **Nama Perangkat**.
   - Klik **Masuk sebagai Kasir**.
3. **Autentikasi & Auto-Pairing**:
   - Aplikasi mengirim `POST /api/v2/auth/cashier-code` beserta `device_identifier`, `device_name`, `platform`, `app_version`, dan `device_model`.
   - Backend memvalidasi kode, mendaftarkan/mengikat perangkat ke outlet yang ditetapkan owner, menandai kode sudah dipakai (`used_at`), dan mengembalikan Bearer token Sanctum (`mobile`).
   - `cloudSessionStore` menyimpan token, memanggil `GET /api/mobile/context` (yang sudah berisi `device_context` terpasang), dan langsung masuk ke tahap konfirmasi bisnis/outlet tanpa perlu modal pairing tambahan.

---

## 3. Kontrak API (`POST /api/v2/auth/cashier-code`)

- **Auth:** Publik (tanpa Bearer token), rate-limited (`throttle:10,1` + service rate limit 10 percobaan salah / 15 menit per IP).

### Request Body
```json
{
  "code": "K7M9P2",
  "device_identifier": "dev-uuid-stable-identifier",
  "device_name": "HP Kasir Depan",
  "platform": "android",
  "app_version": "1.0.1",
  "device_model": "Android"
}
```

### Response Sukses (`200 OK`)
```json
{
  "data": {
    "token_type": "Bearer",
    "token": "<sanctum-mobile-token>",
    "expires_at": "2027-01-22T12:00:00+00:00",
    "user": {
      "id": 42,
      "name": "Kasir Pagi",
      "email": "kasir.01j...@kasir.local"
    },
    "business_id": 1,
    "outlet_id": 3,
    "device": {
      "id": 15,
      "identifier": "dev-uuid-stable-identifier",
      "business_id": 1,
      "outlet_id": 3,
      "status": "active",
      "name": "HP Kasir Depan",
      "platform": "android",
      "paired_at": "2026-12-23T12:00:00.000000Z",
      "outlet": {
        "id": 3,
        "name": "Cabang Utama"
      }
    }
  }
}
```

### Daftar Error Code
| HTTP | Code | Arti |
|---|---|---|
| `422` | `CASHIER_CODE_INVALID` | Format kode salah atau kode tidak ditemukan |
| `409` | `CASHIER_CODE_ALREADY_USED` | Kode sudah pernah dipakai (single-use) |
| `410` | `CASHIER_CODE_REVOKED` | Kode sudah dibatalkan oleh owner |
| `410` | `CASHIER_CODE_EXPIRED` | Kode sudah kedaluwarsa (> 30 menit) |
| `429` | `CASHIER_CODE_RATE_LIMITED` | Terlalu banyak percobaan salah dari IP yang sama |
| `403` | `CASHIER_ACCESS_REVOKED` | Akun kasir dihapus atau bukan lagi berperan kasir |
| `403` | `CLOUD_SUBSCRIPTION_REQUIRED` | Paket Cloud bisnis atau cabang tidak aktif |
| `403` | `DEVICE_INACTIVE` | Perangkat dinonaktifkan di Dashboard |
| `409` | `DEVICE_OUTLET_MISMATCH` | Perangkat sudah terdaftar di cabang lain |
| `403` | `CLOUD_DEVICE_LIMIT_REACHED` | Batas kuota perangkat Cloud tercapai |

---

## 4. Daftar Perubahan File

### POS Mobile (`pos-mobile`)
- **Baru:** `src/components/cloud/auth/CloudCashierCodeForm.vue` — form input kode 6 karakter & nama perangkat opsional.
- **Diubah:** `src/components/cloud/auth/CloudAuthCard.vue` — penambahan switcher peran **Owner** vs **Kasir (Kode)** di tab login.
- **Diubah:** `src/views/settings/CloudLoginView.vue` — integrasi query `?role=cashier`, event `@cashier-code-submit`, dan handler `handleCashierCodeLogin`.
- **Diubah:** `src/views/onboarding/WelcomeView.vue` — tombol langsung **Masuk sebagai Owner** dan **Masuk sebagai Kasir**.
- **Diubah:** `src/services/cloud/authService.js` — penambahan fungsi `cloudCashierCodeLogin()`.
- **Diubah:** `src/services/cloud/cloudLoginErrors.js` — penambahan mapper pesan error `describeCashierCodeLoginError()`.
- **Diubah:** `src/stores/cloudSessionStore.js` — penambahan action `loginWithCashierCode()`.
- **Baru (Test):** `src/__tests__/cashier-code-login.spec.js`.

### Backend & Dashboard (`pos_dashboard`)
- **Baru:** `database/migrations/2026_12_23_000001_create_cashier_login_codes_table.php`
- **Baru:** `app/Models/CashierLoginCode.php`
- **Baru:** `app/Exceptions/CashierLoginCodeException.php`
- **Baru:** `app/Services/Devices/CashierLoginCodeService.php`
- **Baru:** `app/Http/Controllers/Api/MobileCashierCodeAuthController.php`
- **Diubah:** `routes/api.php` — route `POST /api/v2/auth/cashier-code`.
- **Diubah:** `app/Services/Membership/BusinessInvitationService.php` — `createCashierWithoutEmail()`.
- **Diubah:** `app/Http/Requests/Dashboard/StoreBusinessInvitationRequest.php` — validasi `mode=cashier_code`.
- **Diubah:** `app/Http/Controllers/Dashboard/BusinessInvitationsController.php` — buat kasir tanpa email + langsung flash kode 6 karakter.
- **Diubah:** `app/Http/Controllers/Dashboard/UsersController.php` — `generateDeviceCode()` menerbitkan kode login kasir 6 karakter.
- **Diubah:** Blade views di `resources/views/users/index.blade.php`, `resources/views/components/users/invite-member-modal.blade.php`, `device-code-modal.blade.php`, `table.blade.php`, `mobile-cards.blade.php`.
- **Baru (Test):** `tests/Feature/CashierCodeLoginTest.php` & update `tests/Feature/UsersPageTest.php`.

---

## 5. Keamanan
- **Alphabet tanpa karakter ambigu:** `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (31 karakter, $31^6 \approx 887$ juta kombinasi).
- **Hash keyed HMAC-SHA256:** kode plaintext tidak pernah disimpan di database.
- **Single-use & TTL 30 menit:** kode langsung hangus setelah dipakai atau setelah 30 menit.
- **Auto-revoke:** pembuatan kode baru untuk kasir yang sama otomatis membatalkan kode aktif sebelumnya.
- **Akun kasir tanpa email/password:** menggunakan email internal `@kasir.local` dengan `password_login_enabled = false` sehingga tidak bisa login lewat form email/password.

---

## 6. Hasil Verifikasi & Checklist Deployment

### Hasil Pengujian
- **PHPUnit (`pos_dashboard`):**
  - `tests/Feature/CashierCodeLoginTest.php` — **4/4 passed** (36 assertions)
  - `tests/Feature/DevicePairingTest.php` & `tests/Feature/UsersPageTest.php` — **45/45 passed**
- **Vitest (`pos-mobile`):**
  - `src/__tests__/cashier-code-login.spec.js` & `src/__tests__/startup-routing.spec.js` — **13/13 passed**
- **Build Produksi (`pos-mobile`):**
  - `npm run build` (`vite build`) — **sukses** tanpa error.

### Checklist Deployment
1. Jalankan migrasi di `pos_dashboard`:
   ```bash
   php artisan migrate
   ```
2. Build & sinkronisasi Capacitor untuk rilis Android di `pos-mobile`:
   ```bash
   npm run build
   npx cap sync android
   ```
