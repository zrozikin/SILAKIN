/**
 * default-data.js
 * Standar periode triwulan e-Kinerja BKN (PermenPAN RB No. 6 Tahun 2022)
 * dengan struktur RHK-first (satu folder & satu dokumen utuh per RHK).
 */

export const QUARTER_META = {
  I: {
    roman: 'I',
    num: 1,
    label: 'Triwulan I',
    months: 'Januari – Maret',
    rangeText: (year) => `1 Januari s.d. 31 Maret ${year}`,
    defaultSignDate: (year) => `${year}-03-31`,
    sampleDates: (year) => [`${year}-01-16`, `${year}-02-11`, `${year}-03-19`],
  },
  II: {
    roman: 'II',
    num: 2,
    label: 'Triwulan II',
    months: 'April – Juni',
    rangeText: (year) => `1 April s.d. 30 Juni ${year}`,
    defaultSignDate: (year) => `${year}-06-30`,
    sampleDates: (year) => [`${year}-04-14`, `${year}-05-12`, `${year}-06-18`],
  },
  III: {
    roman: 'III',
    num: 3,
    label: 'Triwulan III',
    months: 'Juli – September',
    rangeText: (year) => `1 Juli s.d. 30 September ${year}`,
    defaultSignDate: (year) => `${year}-09-30`,
    sampleDates: (year) => [`${year}-07-15`, `${year}-08-18`, `${year}-09-22`],
  },
  IV: {
    roman: 'IV',
    num: 4,
    label: 'Triwulan IV',
    months: 'Oktober – Desember',
    rangeText: (year) => `1 Oktober s.d. 31 Desember ${year}`,
    defaultSignDate: (year) => `${year}-12-23`,
    sampleDates: (year) => [`${year}-10-14`, `${year}-11-11`, `${year}-12-16`],
  },
};

export const INDONESIAN_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

export const INDONESIAN_DAYS = [
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu',
];

export function formatIndonesianDate(isoDate, includeDay = false) {
  if (!isoDate) return '-';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10) - 1;
  const day = parseInt(parts[2], 10);
  const d = new Date(year, month, day);
  if (Number.isNaN(d.getTime())) return isoDate;
  const base = `${day} ${INDONESIAN_MONTHS[month]} ${year}`;
  return includeDay ? `${INDONESIAN_DAYS[d.getDay()]}, ${base}` : base;
}

export function formatTimeWib(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function slugifyRhk(text = '', maxLen = 42) {
  return String(text)
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join('_')
    .slice(0, maxLen)
    .replace(/_+$/, '') || 'RHK';
}

export function getRhkFolderName(rhk, idx = 0) {
  const code = (rhk?.code || `RHK-${String(idx + 1).padStart(2, '0')}`).trim();
  const words = (rhk?.rhkPegawai || 'Kegiatan Kinerja')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6);
  let shortTitle = '';
  for (const w of words) {
    const next = shortTitle ? `${shortTitle} ${w}` : w;
    if (next.length > 52) break;
    shortTitle = next;
  }
  return `${code} - ${shortTitle || 'Kinerja'}`;
}

export function getRhkSuggestedNomor(rhk, quarter, year, unitCode = 'EGOV') {
  const meta = QUARTER_META[quarter] || QUARTER_META.I;
  const code = (rhk?.code || 'RHK-01').replace(/\s+/g, '');
  return `090/${code}/TW${meta.num}/${unitCode}/${year}`;
}

export function getRhkSuggestedFilename(rhk, quarter, year, pegawaiNama = 'ASN') {
  const code = (rhk?.code || 'RHK-01').replace(/[^a-zA-Z0-9-]+/g, '');
  const slug = slugifyRhk(rhk?.rhkPegawai || 'Kinerja', 28);
  const namaSlug = (pegawaiNama || 'ASN').replace(/,.*/, '').trim().replace(/[^a-zA-Z0-9]+/g, '_');
  return `Laporan_TW_${quarter}_${year}_${code}_${slug}_${namaSlug}`;
}

export function normalizeRhk(raw, idx = 0, quarter = 'I', year = 2026) {
  const code = raw.code || `RHK-${String(idx + 1).padStart(2, '0')}`;
  return {
    id: raw.id || `rhk-${Date.now()}-${idx}`,
    code,
    jenis: raw.jenis || 'Utama',
    rhkPimpinan: raw.rhkPimpinan || '',
    rhkPegawai: raw.rhkPegawai || '',
    aspek: raw.aspek || 'Kuantitas',
    indikator: raw.indikator || '',
    target: raw.target || '1 Laporan',
    realisasi: raw.realisasi || '1 Laporan',
    capaian: raw.capaian || '100%',
    // Per-RHK metadata & Kop context
    customUnit: raw.customUnit || '',
    customNomor: raw.customNomor || getRhkSuggestedNomor({ code }, quarter, year),
    customDasar: raw.customDasar || '',
    ringkasan: raw.ringkasan || '',
    kendala: raw.kendala || '',
    tindakLanjut: raw.tindakLanjut || '',
    // Draft / Finalization lifecycle
    status: raw.status === 'finalized' ? 'finalized' : 'draft',
    finalizedAt: raw.finalizedAt || null,
    driveUrl: raw.driveUrl || '',
    driveFileId: raw.driveFileId || '',
    driveFolderName: raw.driveFolderName || '',
  };
}

export function createDefaultState() {
  const year = 2026;
  const quarter = 'I';
  const rhkList = [
    normalizeRhk({
      id: 'rhk-1',
      code: 'RHK-01',
      jenis: 'Utama',
      rhkPimpinan: 'Terwujudnya koordinasi dan integrasi tata kelola layanan pemerintahan digital yang efektif.',
      rhkPegawai: 'Terselenggaranya rapat koordinasi dan penyusunan notulen evaluasi layanan aplikasi kedinasan.',
      aspek: 'Kuantitas',
      indikator: 'Jumlah laporan hasil rapat koordinasi dan evaluasi layanan',
      target: '3 Laporan',
      realisasi: '1 Laporan',
      capaian: '33%',
      customUnit: 'Bidang Layanan E-Government',
      customDasar: 'Surat Undangan & Agenda Rapat Koordinasi Bidang Layanan E-Government Tahun 2026.',
      ringkasan: 'Cicilan dokumentasi rapat koordinasi dan evaluasi layanan aplikasi kedinasan telah dihimpun secara bertahap pada Triwulan I Tahun 2026.',
      kendala: 'Tidak terdapat kendala berarti; koordinasi berjalan sesuai jadwal yang ditetapkan.',
      tindakLanjut: 'Melengkapi sisa dokumentasi kegiatan rapat hingga akhir periode Triwulan I.',
      status: 'draft',
    }, 0, quarter, year),
    normalizeRhk({
      id: 'rhk-2',
      code: 'RHK-02',
      jenis: 'Utama',
      rhkPimpinan: 'Meningkatnya kualitas pelayanan publik berbasis sistem informasi di lingkungan perangkat daerah.',
      rhkPegawai: 'Terlaksananya pelayanan teknis dan pendampingan administrasi bagi masyarakat serta unit kerja.',
      aspek: 'Kualitas',
      indikator: 'Persentase layanan pendampingan yang selesai tepat waktu sesuai SOP',
      target: '95%',
      realisasi: '100%',
      capaian: '100%',
      customUnit: 'Loket Layanan Terpadu E-Government',
      customDasar: 'Standar Operasional Prosedur (SOP) Pelayanan Teknis dan Pendampingan Administrasi.',
      ringkasan: 'Kegiatan pelayanan teknis dan pendampingan administrasi kepada masyarakat berjalan tertib sesuai SOP selama Triwulan I Tahun 2026.',
      kendala: 'Tidak terdapat kendala berarti pada operasional loket pelayanan.',
      tindakLanjut: 'Menjaga konsistensi waktu layanan dan memperbarui rekap harian hingga akhir triwulan.',
      status: 'draft',
    }, 1, quarter, year),
    normalizeRhk({
      id: 'rhk-3',
      code: 'RHK-03',
      jenis: 'Tambahan',
      rhkPimpinan: 'Terlaksananya pemantauan dan evaluasi kesiapan sarana prasarana pendukung pelayanan daerah.',
      rhkPegawai: 'Tersusunnya laporan hasil monitoring dan evaluasi (monev) lapangan pada unit layanan.',
      aspek: 'Waktu',
      indikator: 'Ketepatan waktu penyelesaian laporan hasil monev lapangan',
      target: '3 Bulan',
      realisasi: '1 Bulan',
      capaian: '33%',
      customUnit: 'Tim Monitoring & Evaluasi Lapangan',
      customDasar: 'Surat Tugas Monitoring dan Evaluasi Kesiapan Sarana Prasarana Unit Layanan Daerah.',
      ringkasan: 'Kegiatan pemantauan dan evaluasi lapangan telah mulai terdokumentasi dengan instrumen pemeriksaan digital pada Triwulan I Tahun 2026.',
      kendala: 'Penjadwalan kunjungan menyesuaikan kesiapan unit layanan di lapangan.',
      tindakLanjut: 'Melanjutkan jadwal monev unit layanan berikutnya dan memfinalisasi laporan di akhir triwulan.',
      status: 'draft',
    }, 2, quarter, year),
  ];

  return {
    quarter,
    year,
    activeRhkId: rhkList[0].id,
    previewScope: 'rhk', // 'rhk' (single RHK full report) | 'all' (combined quarter overview)
    lastSavedAt: new Date().toISOString(),
    kop: {
      instansi: 'PEMERINTAH KABUPATEN NUSANTARA',
      unit: 'DINAS KOMUNIKASI DAN INFORMATIKA',
      alamat: 'Jl. Diponegoro No. 45, Pusat Pemerintahan, Kode Pos 40115',
      telepon: '(022) 420-1234 | posel@diskominfo.go.id',
      website: 'https://diskominfo.nusantarakab.go.id',
      logoDataUrl: '',
    },
    pegawai: {
      nama: 'Nadia Kusuma Wardhani, S.Kom.',
      nip: '19930518 202012 2 008',
      pangkat: 'Penata Muda Tk. I / III/b',
      jabatan: 'Pranata Komputer Ahli Pertama',
      unit: 'Bidang Layanan E-Government',
    },
    atasan: {
      nama: 'Drs. Hendra Gunawan, M.Si.',
      nip: '19760812 200312 1 005',
      pangkat: 'Pembina / IV/a',
      jabatan: 'Kepala Bidang Layanan E-Government',
    },
    meta: {
      nomor: rhkList[0].customNomor,
      kota: 'Bandung',
      tanggal: QUARTER_META[quarter].defaultSignDate(year),
    },
    rhkList,
    activities: [],
    narrative: {
      dasar: [
        '1. Undang-Undang Nomor 20 Tahun 2023 tentang Aparatur Sipil Negara.',
        '2. Peraturan Menteri PANRB Nomor 6 Tahun 2022 tentang Pengelolaan Kinerja Pegawai Aparatur Sipil Negara.',
        '3. Sasaran Kinerja Pegawai (SKP) Tahun 2026 yang telah ditetapkan pada Aplikasi e-Kinerja BKN.',
        '4. Rencana Aksi Pegawai Periode Triwulan I Tahun 2026.',
      ].join('\n'),
      tujuan:
        'Laporan ini disusun sebagai bentuk pertanggungjawaban pelaksanaan tugas kedinasan dan bukti dukung resmi capaian Rencana Hasil Kerja (RHK) pada aplikasi e-Kinerja BKN periode Triwulan I Tahun 2026 guna mendukung proses pemantauan, umpan balik berkelanjutan, serta evaluasi kinerja oleh Pejabat Penilai Kinerja.',
      ringkasan:
        'Seluruh rencana aksi dan target Rencana Hasil Kerja (RHK) pada periode Triwulan I Tahun 2026 dihimpun secara bertahap dan didukung bukti dokumentasi kegiatan yang tertib.',
      kendala:
        'Tidak terdapat kendala berarti yang menghambat pencapaian target kinerja; koordinasi lintas bidang berjalan lancar sesuai jadwal.',
      tindakLanjut:
        'Melanjutkan pemantauan berkala, meningkatkan kecepatan respon pelayanan teknis, serta memperluas dokumentasi digital pada pelaksanaan rencana aksi Triwulan II.',
      predikat: 'Sesuai Ekspektasi',
    },
    exportCfg: {
      layoutMode: 'lengkap',
      photoLayout: 'detail',
      docFont: 'serif',
      driveFormat: 'gdoc',
      filename: getRhkSuggestedFilename(rhkList[0], quarter, year, 'Nadia Kusuma Wardhani, S.Kom.'),
    },
    aiSettings: {
      geminiApiKey: '',
      model: 'gemini-2.5-flash',
      defaultTone: 'lengkap',
    },
    gdrive: {
      clientId: '',
      folderName: 'Laporan e-Kinerja ASN',
      shareAnyone: true,
    },
  };
}

export function createSampleActivities(quarter = 'I', year = 2026) {
  const dates = QUARTER_META[quarter]?.sampleDates(year) || QUARTER_META.I.sampleDates(year);
  return [
    {
      id: 'sample-1',
      imageDataUrl: 'samples/rapat-koordinasi.jpg',
      fileName: 'rapat-koordinasi-ekinerja.jpg',
      title: 'Rapat Koordinasi dan Evaluasi Layanan E-Government',
      date: dates[0],
      location: 'Ruang Rapat Utama Lantai 2',
      category: 'Rapat & Koordinasi',
      rhkId: 'rhk-1',
      output: '1 Dokumen Notulen & Daftar Hadir',
      tone: 'lengkap',
      source: 'Contoh ASN',
      exifMeta: 'Lanskap 4:3 · Dalam Ruangan · Teridentifikasi',
      description:
        'Melaksanakan rapat koordinasi bersama pimpinan dan tim lintas seksi guna mengevaluasi capaian layanan pemerintahan digital serta menyelaraskan rencana aksi pada periode berjalan. Kegiatan berlangsung tertib dan menghasilkan kesepakatan tindak lanjut yang terdokumentasi dalam notulen rapat serta daftar hadir peserta.',
    },
    {
      id: 'sample-2',
      imageDataUrl: 'samples/pelayanan-publik.jpg',
      fileName: 'pelayanan-publik-loket.jpg',
      title: 'Pelayanan Teknis dan Pendampingan Administrasi Publik',
      date: dates[1],
      location: 'Loket Pelayanan Terpadu Instansi',
      category: 'Pelayanan Publik',
      rhkId: 'rhk-2',
      output: 'Berkas Layanan Terverifikasi Sesuai SOP',
      tone: 'lengkap',
      source: 'Contoh ASN',
      exifMeta: 'Lanskap 4:3 · Loket Dalam Ruangan · Teridentifikasi',
      description:
        'Memberikan layanan konsultasi, verifikasi berkas, serta pendampingan teknis administrasi kepada masyarakat secara langsung di loket pelayanan terpadu sesuai standar operasional prosedur (SOP). Seluruh permohonan berhasil ditindaklanjuti secara ramah, cermat, dan tepat waktu untuk menjaga kualitas pelayanan publik.',
    },
    {
      id: 'sample-3',
      imageDataUrl: 'samples/monev-lapangan.jpg',
      fileName: 'monev-lapangan-unit.jpg',
      title: 'Monitoring dan Evaluasi Sarana Prasarana di Lapangan',
      date: dates[2],
      location: 'Halaman Unit Layanan Daerah',
      category: 'Monitoring Lapangan',
      rhkId: 'rhk-3',
      output: '1 Laporan Hasil Monev & Ceklis Lapangan',
      tone: 'lengkap',
      source: 'Contoh ASN',
      exifMeta: 'Lanskap 4:3 · Luar Ruangan / Pagi · Teridentifikasi',
      description:
        'Melaksanakan kegiatan monitoring dan evaluasi (monev) secara langsung di lokasi unit layanan menggunakan lembar instrumen pemeriksaan serta perangkat pendataan digital. Pemeriksaan dilakukan untuk memastikan kesiapan sarana prasarana pendukung operasional dan menyusun rekomendasi perbaikan untuk triwulan berikutnya.',
    },
  ];
}

export const RAW_TEMPLATE_MARKDOWN = `# TEMPLATE DOKUMEN LAPORAN KINERJA TRIWULAN ASN (PER-RHK)
Bukti Dukung Sasaran Kinerja Pegawai (SKP) — Aplikasi e-Kinerja BKN
(Mengacu pada PermenPAN RB Nomor 6 Tahun 2022)

## KOP SURAT INSTANSI
[LOGO] | PEMERINTAH [PROVINSI/KABUPATEN/KOTA/KEMENTERIAN]
       | [NAMA DINAS/BADAN/UNIT KERJA]
       | [Sub-Unit / Tim Kerja sesuai RHK]
       | Alamat, Telepon, Pos-el, Laman Resmi
==============================================================

LAPORAN BUKTI DUKUNG KINERJA TRIWULAN [I/II/III/IV] TAHUN [YYYY]
[RHK-01] — [Judul Rencana Hasil Kerja (RHK) Pegawai]
Nomor: [090/RHK-01/TW.../UNIT/YYYY]

## I. IDENTITAS PEGAWAI & PEJABAT PENILAI KINERJA
A. Pegawai yang Dinilai : Nama / NIP / Pangkat-Gol / Jabatan / Unit Kerja
B. Pejabat Penilai      : Nama / NIP / Pangkat-Gol / Jabatan
C. Periode Penilaian    : Triwulan [I/II/III/IV] ([Rentang Tanggal])

## II. DASAR HUKUM, MAKSUD & TUJUAN
1. UU Nomor 20 Tahun 2023 tentang Aparatur Sipil Negara.
2. PermenPAN RB Nomor 6 Tahun 2022 tentang Pengelolaan Kinerja Pegawai ASN.
3. SKP Tahun Berjalan pada Aplikasi e-Kinerja BKN.
4. Rencana Aksi Pegawai Periode Triwulan [I/II/III/IV].
5. [Dasar khusus / Surat Tugas sesuai RHK]

## III. CAPAIAN RENCANA HASIL KERJA (RHK)
| No | Kode | Jenis | RHK Pimpinan | RHK Pegawai | Aspek | Indikator | Target | Realisasi | Capaian |
| 1  | RHK-01 | Utama | [...]      | [...]       | [...] | [...]     | [...]  | [...]     | 100%    |

## IV. RINCIAN PELAKSANAAN KEGIATAN & DOKUMENTASI FOTO HARIAN
(Dikumpulkan bertahap selama satu triwulan & difinalisasi menjadi 1 file utuh per RHK)
Lampiran Foto 1 — [Judul Kegiatan]
- Tanggal / Lokasi : [...]
- Kategori         : [...]
- RHK Terkait      : [RHK-01]
- Output           : [...]
- Uraian Kegiatan  : [2-3 kalimat formal bahasa kedinasan]
- Bukti Foto       : [LAMPIRKAN FOTO]

## V. EVALUASI, KENDALA & TINDAK LANJUT
1. Ringkasan Capaian : [...]
2. Kendala / Hambatan: [...]
3. Tindak Lanjut     : [...]

## VI. PENUTUP & LEMBAR PENGESAHAN
Umpan Balik Pimpinan : [Di Atas / Sesuai / Di Bawah Ekspektasi]
Tanda Tangan         : Pejabat Penilai Kinerja (kiri) | Pegawai yang Dinilai (kanan)`;
