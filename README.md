# SiLakin — Generator Laporan Kinerja Triwulan ASN (Per-RHK e-Kinerja BKN)

Aplikasi web statis (HTML, Vanilla CSS, JavaScript ES Modules — **tanpa build step & tanpa backend**) untuk menyusun dokumen **Laporan Kinerja Triwulan ASN** sesuai format **PermenPAN RB Nomor 6 Tahun 2022 / e-Kinerja BKN**.

## Alur Penggunaan (RHK-First)
1. **Atur RHK**: Buat beberapa folder RHK sesuai SKP triwulan (masing-masing berstatus `Draf` / `Final`).
2. **Identitas & Kop**: Isi profil pegawai & atasan (dipakai bersama). Sub-unit kop, nomor laporan, dan dasar khusus otomatis mengikuti RHK aktif.
3. **Cicil Foto**: Unggah foto dokumentasi harian kapan saja ke folder RHK aktif. Deskripsi formal dibuat otomatis (EXIF + analisis visual lokal, atau Gemini Vision API opsional). Semua data tersimpan otomatis di **IndexedDB** browser sehingga aman dilanjutkan di lain hari.
4. **Finalisasi**: Akhiri cicilan untuk menghasilkan **1 file utuh per RHK** (`.docx` Word, PDF cetak, Markdown, atau **Google Docs** di subfolder Google Drive terindeks). Tersedia juga **Cadangkan / Muat Draf (`.json`)** dan **Proses Semua RHK (Batch)**.

---

## Cara Menjalankan di VS Code (PC Lokal)
1. Ekstrak file ZIP ini ke satu folder (mis. `silakin-ekinerja`).
2. Buka folder tersebut di **VS Code**.
3. Pasang ekstensi **Live Server** (oleh *Ritwick Dey*).
4. Klik kanan `index.html` → pilih **Open with Live Server**.
   *(Penting: gunakan Live Server atau server HTTP lokal, bukan klik dua kali `file://`, agar ES Modules & IndexedDB berjalan normal.)*

Alternatif tanpa ekstensi (via terminal di folder proyek):
```bash
# Menggunakan Python 3
python3 -m http.server 5500

# Atau menggunakan Node.js
npx serve -l 5500
```
Lalu buka `http://localhost:5500` di browser.

---

## Cara Deploy ke GitHub Pages
1. Buat repository baru di GitHub (mis. `silakin-ekinerja`).
2. Unggah **seluruh isi folder** ini (`index.html`, `styles.css`, `.nojekyll`, `js/`, `samples/`, `README.md`, `TEMPLATE_LAPORAN_TRIWULAN_EKINERJA.md`) ke branch `main`.
3. Buka **Settings → Pages**:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `/ (root)`
   - Klik **Save**.
4. Tunggu ~1 menit, aplikasi aktif di `https://<username-anda>.github.io/<nama-repo>/`.

---

## Cara Menghubungkan Google Drive
1. Buka **console.cloud.google.com** dan buat/pilih proyek.
2. Aktifkan **Google Drive API** di menu *APIs & Services → Library*.
3. Atur **OAuth consent screen** (External → tambahkan email Google Anda di *Test users*).
4. Buat **Credentials → OAuth client ID → Web application**.
5. Pada **Authorized JavaScript origins**, tambahkan origin tempat aplikasi dijalankan:
   - VS Code Live Server: `http://127.0.0.1:5500` dan/atau `http://localhost:5500`
   - GitHub Pages: `https://<username-anda>.github.io` *(tanpa path nama repo!)*
6. Salin Client ID → klik **`Hubungkan Drive`** di pojok kanan atas SiLakin → tempel Client ID → selesai!

Struktur folder otomatis di Google Drive:
```text
Laporan e-Kinerja ASN/
└── 2026/
    └── Triwulan I/
        ├── RHK-01 - .../
        └── RHK-02 - .../
```

---

## Struktur File
```text
├── index.html
├── styles.css
├── .nojekyll
├── README.md
├── TEMPLATE_LAPORAN_TRIWULAN_EKINERJA.md
├── js/
│   ├── app.js                 # Controller utama alur RHK-First
│   ├── default-data.js        # Data awal, helper periode & penamaan folder RHK
│   ├── storage-db.js          # Penyimpanan draf persisten IndexedDB + backup .json
│   ├── photo-analyzer.js      # Pembaca EXIF + analisis visual lokal + Gemini Vision
│   ├── document-renderer.js   # Render pratinjau A4, HTML Google Docs & Markdown
│   ├── docx-generator.js      # Generator Word (.docx) murni tanpa library eksternal
│   └── gdrive.js              # OAuth 2.0 Google Drive API v3 + subfolder per RHK
└── samples/
    ├── rapat-koordinasi.jpg
    ├── pelayanan-publik.jpg
    └── monev-lapangan.jpg
```
