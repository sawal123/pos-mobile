# Panduan & Standar Desain UI/UX (Design System & Anti-Slop)

Dokumen ini adalah aturan baku desain UI/UX untuk aplikasi **Net Kasir (POS Mobile)**. Seluruh komponen, halaman, dan modal yang dibuat atau diperbarui wajib mematuhi aturan ini untuk mencegah tampilan berantakan, tabrakan tata letak (*layout collision*), dan degradasi visual AI (*AI slop*).

---

## 1. Prinsip Utama: Anti-Slop Guidelines (Negative Constraints)

Mengadopsi prinsip dari [`miqdadbadjuber/anti-slop`](https://github.com/miqdadbadjuber/anti-slop), desain harus mengutamakan utilitas kasir nyata di lapangan daripada dekorasi visual yang berlebihan:

1. **Dilarang Dekorasi Berlebihan (*No Gratuitous Eye-Candy*)**:
   - Jangan gunakan gradient warna pelangi atau gradasi yang bertabrakan dengan kontras teks.
   - Hindari efek *glassmorphism* (`backdrop-blur`) di setiap elemen; gunakan secukupnya hanya pada header mengambang dan bottom navigation bar.
   - Hindari border berlapis-lapis (*nested card inside card inside card*) tanpa hierarki yang jelas.
2. **Dilarang Teks/Copywriting Generik (*No AI Fluff*)**:
   - Gunakan label tombol yang lugas, tegas, dan ringkas:
     - ✅ Gunakan: **"Simpan"**, **"Batal"**, **"Tutup"**, **"+ Tambah"**.
     - ❌ Hindari: *"Simpan Perubahan Ini Sekarang"*, *"Lakukan Penyesuaian"* yang memakan tempat.
3. **Delivery Gate Checklist**:
   Sebelum pekerjaan UI dianggap selesai, uji terhadap:
   - [ ] Apakah ada teks yang terpotong menjadi *"..."* secara canggung di layar 360px?
   - [ ] Apakah tombol aksi bertumpuk atau keluar (*overflow*) dari modal?
   - [ ] Apakah tombol navigasi (`< Kembali`) tertimpa oleh tombol lain?
   - [ ] Apakah teks/ikon menabrak status bar Android (jam, baterai)?

---

## 2. Layout Responsif Mobile-First (Viewport 320px – 390px)

Target utama aplikasi ini adalah perangkat kasir Android, mulai dari smartphone berlayar sempit (360×800) hingga tablet/POS terminal.

### A. Aturan Header Halaman & Navigasi `< Kembali`
* **Aturan Tombol Back (Wajib Rounded Square, Dilarang Circle):**
  - Setiap tombol **Back / Kembali** wajib berbentuk kotak dengan sudut membulat (`rounded-xl` atau `rounded-2xl`, ukuran `h-10 w-10`), dengan ikon `chevron-left` (`<`) terpusat. **Dilarang keras** menggunakan `rounded-full` untuk tombol back.
* **Larangan Keras:** Dilarang meletakkan tombol `< Kembali` + Judul Halaman sebaris (*same horizontal flex row*) dengan kumpulan tombol aksi (*multiple action pills*) menggunakan `shrink-0` tanpa pembungkus responsif!
* **Standar:**
  ```vue
  <!-- Header Minimalist & Responsif -->
  <header class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <!-- Baris 1 (Mobile): Tombol Kembali + Judul Lengkap -->
    <div class="flex items-center gap-3 min-w-0">
      <button class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ...">
        <AppIcon name="chevron-left" class="h-5 w-5" />
      </button>
      <div class="min-w-0 flex-1">
        <h1 class="truncate text-xl font-black text-ink-primary">Judul Halaman</h1>
      </div>
    </div>

    <!-- Baris 2 (Mobile) / Baris 1 Kanan (Tablet/Desktop): Action Toolbar -->
    <div class="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:overflow-visible sm:flex-wrap shrink-0">
      <!-- Action Pills / Buttons -->
    </div>
  </header>
  ```

---

## 3. Aturan Desain Modal & Segmented Tab Controls

Pada modal mobile dengan lebar terbatas (maksimal 320px–360px):

1. **Tab Switcher Wajib Segmented Control 2 Kolom Penuh**:
   - Jangan menaruh 2 tombol tab dan 1 tombol "+ Tambah" di baris yang sama. Di layar HP, tombol tambah akan terdorong keluar batas modal.
   - Gunakan `grid grid-cols-2` dengan `p-1 rounded-2xl bg-zinc-100`:
     ```vue
     <div class="grid grid-cols-2 gap-1 rounded-2xl bg-zinc-100 p-1 text-xs">
       <button :class="activeTab === 'A' ? 'bg-white text-primary shadow-xs' : 'text-ink-secondary'">Tab 1</button>
       <button :class="activeTab === 'B' ? 'bg-white text-primary shadow-xs' : 'text-ink-secondary'">Tab 2</button>
     </div>
     ```
2. **Tombol Aksi Utama di Bawah Tab**:
   - Berikan baris aksi terpisah di bawah tab:
     ```vue
     <div class="flex items-center justify-between gap-2 pt-1">
       <span class="text-xs font-bold text-ink-primary">Daftar Item</span>
       <BaseButton size="sm" class="shrink-0">+ Tambah Item</BaseButton>
     </div>
     ```
3. **Header Modal (`BaseModal.vue`)**:
   - Judul modal harus memiliki `min-w-0 line-clamp-2` dan tombol "Tutup" harus memiliki `shrink-0` dengan `gap-3`.

---

## 4. Standar Tombol (`BaseButton.vue`) & Tipografi

1. **Ketinggian Fleksibel (`min-h`)**:
   - Jangan gunakan kelas tinggi kaku `h-9` atau `h-11` pada tombol yang berpotensi memiliki teks lebih dari 1 baris di ponsel.
   - Gunakan `min-h-9 py-1.5 px-3` (ukuran `sm`) atau `min-h-11 py-2 px-4` (ukuran `md`).
2. **Varian Tombol Baku**:
   - **Primary (`variant="primary"`)**: Latar ungu/biru brand (`bg-primary text-white`), digunakan untuk aksi utama (Simpan, Bayar, Print).
   - **Secondary (`variant="secondary"`)**: Latar kartu dengan border tipis (`bg-card ring-1 ring-zinc-200`), untuk aksi pendukung atau Batal.
   - **Outline (`variant="outline"`)**: Transparan dengan border (`border border-zinc-300 dark:border-slate-700`), cocok untuk tombol utilitas/filter sekunder.
   - **Ghost (`variant="ghost"`)**: Tanpa border/latar, untuk aksi minimalis.
   - **Danger (`variant="danger"`)**: Aksi destruktif (Hapus, Void).

---

## 5. Safe Area Inset & Status Bar Android

1. **Edge-to-Edge Android 14/15**:
   - Variabel CSS `--app-safe-area-top`, `--app-safe-area-bottom`, `--app-safe-area-left`, `--app-safe-area-right` diinjeksi via Capacitor 8 `SystemBars` (`insetsHandling: 'css'`).
   - Elemen header utama (`AppHeader.vue`, `TabletNavRail.vue`) wajib menyertakan kelas `.safe-area-top` agar jam dan baterai tidak menimpa logo atau teks.
2. **Scroll Area & Bottom Navigation**:
   - Bagian bawah halaman (`<main>`) wajib memiliki padding bawah minimal `pb-28` pada mobile agar elemen formulir atau kartu terakhir tidak terpotong oleh dock `BottomNavigation`.
   - `BottomNavigation` wajib menyertakan padding bawah aman:
     `:style="{ paddingBottom: 'calc(var(--app-safe-area-bottom) + 0.5rem)' }"`.
