# Handoff Backend (`pos_dashboard`): Manajemen Pengguna & Kasir + Cek Versi APK Mobile

Dokumen ini menjadi kontrak API antara **POS Mobile (`pos-mobile`)** dan **POS Dashboard (`pos_dashboard`)** untuk 2 fitur baru yang sudah siap di sisi mobile:

1. **Pengguna & Kasir + Kode Login Kasir dari APK (khusus Owner)**
2. **Cek Versi Aplikasi / Force Update (`GET /api/mobile/version`)**

---

## Bagian 1: Manajemen Pengguna & Kasir (Owner-Only, `auth:sanctum`)

> Semua endpoint di bawah ini wajib berada di dalam grup `Route::middleware('auth:sanctum')`, dan **hanya boleh diakses oleh Owner** dari `{business}` terkait (role `cashier` atau `member` wajib ditolak dengan HTTP `403`).
>
> Di `pos_dashboard`, seluruh business logic sudah ada pada `CashierLoginCodeService`, `UsersController`, `BusinessMembersController`, dan `BusinessInvitationsController` (saat ini hanya terpasang di `routes/web.php`). Cukup buat `App\Http\Controllers\Api\MobileBusinessMembersController` yang memanggil service yang sama.

### 1.1 Daftar Anggota, Undangan, & Cabang Aktif
- **Endpoint:** `GET /api/mobile/businesses/{business}/members`
- **Auth:** `Bearer <sanctum_token>` (Owner dari `{business}`)
- **Response `200 OK`:**
```json
{
  "data": {
    "members": [
      {
        "id": 12,
        "name": "Kasir Laksana",
        "email": "laksana@temuan.com",
        "role": "cashier",
        "outlet_id": 2,
        "outlet_name": "Temuan Space Laksana",
        "email_verified": true,
        "joined_at": "2026-11-19T18:16:00+07:00"
      },
      {
        "id": 1,
        "name": "Temuan Space Owner",
        "email": "temuanspace@gmail.com",
        "role": "owner",
        "outlet_id": null,
        "outlet_name": null,
        "email_verified": true,
        "joined_at": "2026-11-13T05:30:00+07:00"
      }
    ],
    "invitations": [
      {
        "id": 5,
        "email": "kasirbaru@gmail.com",
        "role": "cashier",
        "outlet_id": 2,
        "outlet_name": "Temuan Space Laksana",
        "status": "pending",
        "expires_at": "2027-01-09T15:00:00+07:00"
      }
    ],
    "outlets": [
      {
        "id": 2,
        "name": "Temuan Space Laksana",
        "is_primary": true
      },
      {
        "id": 3,
        "name": "USU",
        "is_primary": false
      }
    ]
  }
}
```

### 1.2 Buat Kode Login Kasir (6 Karakter, Passwordless)
- **Endpoint:** `POST /api/mobile/businesses/{business}/members/{user}/login-code`
- **Auth:** `Bearer <sanctum_token>` (Owner dari `{business}`)
- **Body (opsional):**
```json
{
  "outlet_id": 2
}
```
*(Jika `outlet_id` tidak dikirim, gunakan `pivot->outlet_id` kasir atau outlet aktif utama bisnis, sama persis seperti `UsersController::generateDeviceCode`.)*
- **Implementasi:** panggil `CashierLoginCodeService::issue($business, $member, (int) $outletId, $request->user())`.
- **Response `200 OK`:**
```json
{
  "success": true,
  "message": "Kode login kasir berhasil dibuat.",
  "code": "K7M9P2",
  "user_id": 12,
  "user_name": "Kasir Laksana",
  "outlet_id": 2,
  "outlet_name": "Temuan Space Laksana",
  "expires_at": "2027-01-02T15:30:00+07:00",
  "ttl_minutes": 30
}
```

### 1.3 Undang Anggota / Kasir Baru
- **Endpoint:** `POST /api/mobile/businesses/{business}/invitations`
- **Body:**
```json
{
  "email": "kasirbaru@gmail.com",
  "role": "cashier",
  "outlet_id": 2
}
```
- **Response `201 Created`:**
```json
{
  "success": true,
  "message": "Undangan berhasil dikirim.",
  "data": {
    "id": 6,
    "email": "kasirbaru@gmail.com",
    "role": "cashier",
    "outlet_id": 2,
    "status": "pending"
  }
}
```

### 1.4 Ubah Peran Anggota (`cashier` <-> `member`)
- **Endpoint:** `PATCH /api/mobile/businesses/{business}/members/{user}/role`
- **Body:**
```json
{
  "role": "cashier",
  "outlet_id": 2
}
```
- **Response `200 OK`:** `{ "success": true, "message": "Peran anggota diperbarui." }`

### 1.5 Hapus Anggota dari Bisnis
- **Endpoint:** `DELETE /api/mobile/businesses/{business}/members/{user}`
- **Aturan:** Owner tidak dapat menghapus dirinya sendiri (`422`).
- **Response `200 OK`:** `{ "success": true, "message": "Anggota berhasil dihapus." }`

---

## Bagian 2: Cek Versi Aplikasi / Force Update (Publik, Tanpa Auth)

- **Endpoint:** `GET /api/mobile/version?platform=android`
- **Auth:** Publik (tanpa Sanctum token, agar perangkat yang belum login pun tetap dicek).
- **Response `200 OK`:**
```json
{
  "latest_version": "0.0.17",
  "latest_version_code": 10019,
  "min_version_code": 10018,
  "force_update": false,
  "download_url": "https://play.google.com/store/apps/details?id=com.netkasir.app",
  "release_notes": "Penambahan fitur Tingkatan Harga (GrabFood, GoFood, dll.) dan manajemen kasir."
}
```
- **Catatan Kontrol:**
  - `currentVersionCode < min_version_code` → Mobile memunculkan modal **Wajib Update** (tidak bisa ditutup).
  - `currentVersionCode < latest_version_code` (dengan `force_update: false`) → Mobile memunculkan modal **Opsional Update** (ada tombol *Nanti*).
  - Jangan naikkan `min_version_code` melebihi versi yang masih dalam proses review Play Store.
