/**
 * photo-analyzer.js
 * Mesin analisis foto otomatis untuk laporan e-Kinerja ASN:
 * 1. Pembaca EXIF JPEG (tanggal pengambilan & koordinat GPS jika tersedia)
 * 2. Analisis visual Canvas (orientasi, kecerahan, proporsi warna alam/langit,
 *    seragam khaki ASN, dominan kertas/layar putih, ruang pertemuan hangat)
 * 3. Klasifikasi kata kunci nama file (Bahasa Indonesia & Inggris)
 * 4. Pemetaan cerdas ke RHK aktif pengguna
 * 5. Integrasi opsional Gemini Vision API untuk membaca isi foto secara akurat
 */

export const ACTIVITY_CATEGORIES = [
  'Rapat & Koordinasi',
  'Pelayanan Publik',
  'Monitoring Lapangan',
  'Bimtek & Sosialisasi',
  'Administrasi & Dokumen',
  'Apel & Upacara',
  'Daring / Video Conference',
  'Kegiatan Kedinasan',
];

const KEYWORD_RULES = [
  {
    category: 'Rapat & Koordinasi',
    words: ['rapat', 'rakor', 'koordinasi', 'meeting', 'diskusi', 'musyawarah', 'evaluasi', 'briefing', 'audiensi', 'konsolidasi', 'sidang', 'pleno'],
    title: 'Rapat Koordinasi dan Evaluasi Pelaksanaan Tugas',
    output: '1 Dokumen Notulen Rapat & Daftar Hadir',
  },
  {
    category: 'Pelayanan Publik',
    words: ['pelayanan', 'layanan', 'loket', 'warga', 'masyarakat', 'cs', 'service', 'pendaftaran', 'verifikasi', 'berkas', 'konsultasi', 'pendampingan', 'antrian'],
    title: 'Pelayanan Teknis dan Pendampingan Administrasi Publik',
    output: 'Berkas Layanan Terverifikasi Sesuai SOP',
  },
  {
    category: 'Monitoring Lapangan',
    words: ['monev', 'monitoring', 'lapangan', 'kunjungan', 'inspeksi', 'survey', 'survei', 'tinjau', 'peninjauan', 'cek', 'observasi', 'patroli', 'pengawasan', 'field', 'outdoor'],
    title: 'Monitoring dan Evaluasi Pelaksanaan Kegiatan di Lapangan',
    output: '1 Laporan Hasil Monitoring & Ceklis Lapangan',
  },
  {
    category: 'Bimtek & Sosialisasi',
    words: ['bimtek', 'sosialisasi', 'workshop', 'seminar', 'pelatihan', 'diklat', 'webinar', 'training', 'edukasi', 'materi', 'penyuluhan', 'narasumber', 'peserta', 'mengajar', 'kelas'],
    title: 'Bimbingan Teknis dan Sosialisasi Peningkatan Kapasitas',
    output: 'Materi Paparan, Daftar Hadir & Dokumentasi',
  },
  {
    category: 'Administrasi & Dokumen',
    words: ['dokumen', 'arsip', 'surat', 'laporan', 'input', 'data', 'skp', 'ekinerja', 'e-kinerja', 'excel', 'word', 'pdf', 'spreadsheet', 'screenshot', 'tangkapan', 'rekap', 'verval', 'adm'],
    title: 'Penyusunan dan Verifikasi Dokumen Administrasi Kinerja',
    output: '1 Bundel Dokumen / Rekapitulasi Data',
  },
  {
    category: 'Apel & Upacara',
    words: ['apel', 'upacara', 'senam', 'bendera', 'hut', 'peringatan', 'korpri', 'pagi', 'baris', 'sumpah'],
    title: 'Pelaksanaan Apel dan Upacara Kedinasan',
    output: 'Terlaksananya Apel / Upacara dengan Tertib',
  },
  {
    category: 'Daring / Video Conference',
    words: ['zoom', 'meet', 'gmeet', 'teams', 'daring', 'online', 'virtual', 'vicon', 'vidcon', 'teleconference'],
    title: 'Pelaksanaan Koordinasi / Rapat Secara Daring',
    output: 'Tangkapan Layar & Ringkasan Hasil Rapat Daring',
  },
];

/**
 * Resize image to reasonable data URL so localStorage & .docx stay fast and light
 */
export async function readAndResizeImage(file, maxDim = 1280, quality = 0.84) {
  const originalBuffer = await file.arrayBuffer();
  const exif = parseJpegExif(originalBuffer);

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const { naturalWidth: w, naturalHeight: h } = img;
    let tw = w;
    let th = h;
    if (Math.max(w, h) > maxDim) {
      const scale = maxDim / Math.max(w, h);
      tw = Math.round(w * scale);
      th = Math.round(h * scale);
    }

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(img, 0, 0, tw, th);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const visual = analyzeCanvasPixels(img);
    return { dataUrl, exif, visual, width: tw, height: th };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Lightweight JPEG EXIF reader (DateTimeOriginal + GPS Lat/Lng)
 */
export function parseJpegExif(buffer) {
  const result = { dateIso: null, gpsText: null, camera: null };
  try {
    const view = new DataView(buffer);
    if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
      return result;
    }

    let offset = 2;
    while (offset < view.byteLength - 4) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const length = view.getUint16(offset, false);
        const exifHeader = readAscii(view, offset + 2, 6);
        if (exifHeader === 'Exif\0\0') {
          parseTiff(view, offset + 8, result);
        }
        offset += length;
      } else if ((marker & 0xff00) === 0xff00) {
        const length = view.getUint16(offset, false);
        offset += length;
      } else {
        break;
      }
    }
  } catch {
    // Ignore malformed EXIF silently
  }
  return result;
}

function parseTiff(view, start, result) {
  const endian = view.getUint16(start, false);
  const le = endian === 0x4949;
  if (!le && endian !== 0x4d4d) return;

  const firstIfdOffset = view.getUint32(start + 4, le);
  const ifd0 = start + firstIfdOffset;
  if (ifd0 + 2 > view.byteLength) return;

  const entries = view.getUint16(ifd0, le);
  let exifIfdOffset = 0;
  let gpsIfdOffset = 0;
  let dateTimeStr = null;

  for (let i = 0; i < entries; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, le);
    if (tag === 0x0132) dateTimeStr = readExifString(view, start, entry, le);
    else if (tag === 0x0110) result.camera = readExifString(view, start, entry, le);
    else if (tag === 0x8769) exifIfdOffset = view.getUint32(entry + 8, le);
    else if (tag === 0x8825) gpsIfdOffset = view.getUint32(entry + 8, le);
  }

  if (exifIfdOffset) {
    const sub = start + exifIfdOffset;
    if (sub + 2 <= view.byteLength) {
      const subCount = view.getUint16(sub, le);
      for (let i = 0; i < subCount; i++) {
        const entry = sub + 2 + i * 12;
        if (entry + 12 > view.byteLength) break;
        const tag = view.getUint16(entry, le);
        if (tag === 0x9003 || tag === 0x9004) {
          const dt = readExifString(view, start, entry, le);
          if (dt) dateTimeStr = dt;
        }
      }
    }
  }

  if (dateTimeStr) {
    const m = dateTimeStr.match(/(\d{4}):(\d{2}):(\d{2})/);
    if (m) result.dateIso = `${m[1]}-${m[2]}-${m[3]}`;
  }

  if (gpsIfdOffset) {
    const gps = parseGpsIfd(view, start, start + gpsIfdOffset, le);
    if (gps) result.gpsText = gps;
  }
}

function parseGpsIfd(view, tiffStart, gpsStart, le) {
  if (gpsStart + 2 > view.byteLength) return null;
  const count = view.getUint16(gpsStart, le);
  let latRef = 'N';
  let lonRef = 'E';
  let latVals = null;
  let lonVals = null;

  for (let i = 0; i < count; i++) {
    const entry = gpsStart + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, le);
    if (tag === 0x0001) latRef = String.fromCharCode(view.getUint8(entry + 8));
    else if (tag === 0x0003) lonRef = String.fromCharCode(view.getUint8(entry + 8));
    else if (tag === 0x0002) latVals = readRationals(view, tiffStart + view.getUint32(entry + 8, le), 3, le);
    else if (tag === 0x0004) lonVals = readRationals(view, tiffStart + view.getUint32(entry + 8, le), 3, le);
  }

  if (!latVals || !lonVals) return null;
  let lat = latVals[0] + latVals[1] / 60 + latVals[2] / 3600;
  let lon = lonVals[0] + lonVals[1] / 60 + lonVals[2] / 3600;
  if (latRef === 'S') lat = -lat;
  if (lonRef === 'W') lon = -lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return `Koordinat ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

function readRationals(view, offset, count, le) {
  if (offset + count * 8 > view.byteLength) return null;
  const arr = [];
  for (let i = 0; i < count; i++) {
    const num = view.getUint32(offset + i * 8, le);
    const den = view.getUint32(offset + i * 8 + 4, le);
    arr.push(den ? num / den : 0);
  }
  return arr;
}

function readExifString(view, tiffStart, entry, le) {
  const count = view.getUint32(entry + 4, le);
  const valOffset = count > 4 ? tiffStart + view.getUint32(entry + 8, le) : entry + 8;
  if (valOffset + count > view.byteLength) return null;
  return readAscii(view, valOffset, count).replace(/\0/g, '').trim();
}

function readAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Pixel-level scene analyzer (no network required)
 */
export function analyzeCanvasPixels(img) {
  const sw = 64;
  const sh = 48;
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, sw, sh);

  let data;
  try {
    data = ctx.getImageData(0, 0, sw, sh).data;
  } catch {
    return {
      orientation: img.naturalWidth >= img.naturalHeight ? 'Lanskap' : 'Potret',
      brightness: 'Cerah',
      sceneHint: 'Kegiatan Kedinasan',
      outdoorScore: 0,
      documentScore: 0,
      uniformScore: 0,
    };
  }

  let lumSum = 0;
  let greenSky = 0;
  let veryBrightWhite = 0;
  let khakiCount = 0;
  let warmWood = 0;
  let darkPixels = 0;
  const total = sw * sh;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lumSum += lum;

    // Sky/foliage detection (outdoor)
    if (g > r + 10 && g > b + 4 && lum > 45 && lum < 210) greenSky++;
    else if (b > r + 16 && b > g + 4 && lum > 110) greenSky++;

    // Document / bright screen detection
    if (lum > 224 && Math.abs(r - g) < 15 && Math.abs(g - b) < 15) veryBrightWhite++;

    // Indonesian ASN khaki-tan uniform heuristic
    if (r > 115 && r < 215 && g > 95 && g < 190 && b > 55 && b < 145 && r > g && g > b && (r - b) > 25 && (r - b) < 95) {
      khakiCount++;
    }

    // Warm indoor office/meeting table
    if (r > g + 14 && g > b + 12 && lum > 65 && lum < 175) warmWood++;
    if (lum < 55) darkPixels++;
  }

  const avgLum = lumSum / total;
  const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const orientation = ratio > 1.08 ? 'Lanskap' : ratio < 0.92 ? 'Potret' : 'Persegi';
  const brightness = avgLum > 160 ? 'Cerah' : avgLum > 105 ? 'Dalam Ruangan' : 'Redup / Malam';

  const outdoorScore = greenSky / total;
  const documentScore = veryBrightWhite / total;
  const uniformScore = khakiCount / total;
  const warmScore = warmWood / total;
  const darkScore = darkPixels / total;

  let sceneHint = 'Kegiatan Kedinasan';
  if (documentScore > 0.56) {
    sceneHint = 'Administrasi & Dokumen';
  } else if (outdoorScore > 0.22) {
    sceneHint = 'Monitoring Lapangan';
  } else if (warmScore > 0.14 && uniformScore > 0.08) {
    sceneHint = 'Rapat & Koordinasi';
  } else if (darkScore > 0.34 && uniformScore < 0.08) {
    sceneHint = 'Bimtek & Sosialisasi';
  } else if (uniformScore > 0.11 && avgLum > 118) {
    sceneHint = 'Pelayanan Publik';
  }

  return {
    orientation,
    brightness,
    sceneHint,
    outdoorScore,
    documentScore,
    uniformScore,
    warmScore,
    avgLum: Math.round(avgLum),
  };
}

/**
 * Match photo category & metadata against active RHK list
 */
export function matchBestRhk(category, title, fileName, rhkList) {
  if (!rhkList || rhkList.length === 0) return '';
  const query = `${category} ${title} ${fileName}`.toLowerCase();
  const tokens = query
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  let bestId = rhkList[0].id;
  let bestScore = -1;

  for (const rhk of rhkList) {
    const text = `${rhk.rhkPegawai} ${rhk.rhkPimpinan} ${rhk.indikator}`.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (text.includes(t)) score += 2;
    }
    if (category.toLowerCase().includes('rapat') && text.includes('rapat')) score += 3;
    if (category.toLowerCase().includes('pelayanan') && text.includes('layanan')) score += 3;
    if (category.toLowerCase().includes('monitoring') && (text.includes('monev') || text.includes('monitoring') || text.includes('lapangan'))) score += 3;
    if (category.toLowerCase().includes('dokumen') && text.includes('dokumen')) score += 2;
    if (score > bestScore) {
      bestScore = score;
      bestId = rhk.id;
    }
  }
  return bestId;
}

/**
 * Humanize raw filename into neat Indonesian activity cue
 */
export function cleanFilename(fileName = '') {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const stripped = stem
    .replace(/\b(img|dsc|pxl|wa|whatsapp|image|photo|foto|pic|screenshot|screen)\b/gi, '')
    .replace(/\b\d{6,}\b/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (stripped.length < 4) return '';
  return stripped.replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Generate formal Indonesian civil-service description based on category & tone
 */
export function composeFormalDescription({
  category,
  title,
  location,
  rhkText,
  tone = 'lengkap',
  pegawaiJabatan = 'pegawai',
}) {
  const locPhrase = location ? ` di ${location}` : '';
  const rhkClause = rhkText
    ? ` sebagai bukti dukung capaian Rencana Hasil Kerja "${rhkText.slice(0, 110).replace(/\.$/, '')}"`
    : ' sebagai bukti dukung capaian Sasaran Kinerja Pegawai (SKP)';

  const bank = {
    'Rapat & Koordinasi': {
      lengkap: `Melaksanakan rapat koordinasi dan pembahasan teknis terkait pelaksanaan tugas kedinasan${locPhrase}${rhkClause}. Kegiatan diikuti secara aktif oleh peserta lintas unit untuk menyelaraskan rencana aksi, mengevaluasi progres triwulan, serta merumuskan kesepakatan tindak lanjut yang dituangkan dalam notulen rapat.`,
      ringkas: `Melaksanakan rapat koordinasi dan evaluasi pelaksanaan tugas${locPhrase} guna menyelaraskan rencana aksi serta tindak lanjut kinerja.`,
      poin: `• Agenda: Koordinasi dan evaluasi pelaksanaan tugas${locPhrase}\n• Peran: Peserta aktif / penyusun bahan rapat (${pegawaiJabatan})\n• Hasil: Tersusunnya kesepakatan tindak lanjut dan notulen kegiatan.`,
    },
    'Pelayanan Publik': {
      lengkap: `Memberikan pelayanan teknis, konsultasi, serta verifikasi administrasi kepada penerima layanan${locPhrase}${rhkClause}. Pelaksanaan tugas dilakukan secara ramah, cermat, dan berpedoman pada standar operasional prosedur (SOP) sehingga berkas dapat ditindaklanjuti tepat waktu.`,
      ringkas: `Melaksanakan pelayanan teknis dan verifikasi berkas administrasi${locPhrase} secara cermat dan sesuai standar operasional prosedur (SOP).`,
      poin: `• Layanan: Konsultasi dan verifikasi administrasi${locPhrase}\n• Standar: Sesuai SOP dan nilai dasar ASN BerAKHLAK\n• Hasil: Seluruh berkas layanan tertangani tepat waktu.`,
    },
    'Monitoring Lapangan': {
      lengkap: `Melaksanakan kegiatan monitoring dan evaluasi (monev) secara langsung di lokasi kegiatan${locPhrase}${rhkClause}. Pemeriksaan mencakup kesesuaian pelaksanaan, kesiapan sarana prasarana pendukung, serta pencatatan temuan lapangan sebagai dasar penyusunan rekomendasi perbaikan.`,
      ringkas: `Melaksanakan monitoring dan evaluasi langsung${locPhrase} untuk memastikan kesiapan pelaksanaan dan mendokumentasikan temuan lapangan.`,
      poin: `• Lokasi: Pemantauan langsung${locPhrase}\n• Metode: Pemeriksaan ceklis lapangan dan dokumentasi visual\n• Hasil: Tersusunnya catatan evaluasi dan rekomendasi tindak lanjut.`,
    },
    'Bimtek & Sosialisasi': {
      lengkap: `Mengikuti/melaksanakan kegiatan bimbingan teknis dan sosialisasi dalam rangka penguatan kompetensi serta pemahaman kebijakan kedinasan${locPhrase}${rhkClause}. Materi yang diperoleh menjadi referensi peningkatan kualitas pelaksanaan tugas dan penerapan prosedur kerja pada unit terkait.`,
      ringkas: `Mengikuti bimbingan teknis dan sosialisasi${locPhrase} guna meningkatkan kompetensi dan penyelarasan prosedur kerja instansi.`,
      poin: `• Kegiatan: Bimbingan teknis / sosialisasi${locPhrase}\n• Tujuan: Penguatan kapasitas dan pemahaman regulasi\n• Hasil: Materi pembelajaran dan rencana implementasi unit kerja.`,
    },
    'Administrasi & Dokumen': {
      lengkap: `Melaksanakan penyusunan, pengolahan, dan verifikasi dokumen administrasi kinerja${locPhrase}${rhkClause}. Proses pendokumentasian dilakukan secara teliti dan sistematis guna memastikan akurasi data serta kelengkapan berkas bukti dukung pada aplikasi e-Kinerja BKN.`,
      ringkas: `Menyusun dan memverifikasi dokumen administrasi kinerja${locPhrase} secara sistematis sebagai bukti dukung SKP di e-Kinerja BKN.`,
      poin: `• Pekerjaan: Penyusunan dan verifikasi dokumen/data\n• Lingkup: Administrasi bukti dukung SKP triwulan\n• Hasil: Dokumen tersusun lengkap dan terarsip rapi.`,
    },
    'Apel & Upacara': {
      lengkap: `Mengikuti pelaksanaan apel dan/atau upacara kedinasan secara disiplin${locPhrase}${rhkClause}. Kegiatan ini memperkuat kedisiplinan aparatur, penyampaian arahan pimpinan, serta internalisasi nilai dasar ASN BerAKHLAK dalam lingkungan kerja.`,
      ringkas: `Mengikuti apel/upacara kedinasan secara tertib${locPhrase} untuk memperkuat kedisiplinan dan koordinasi arahan pimpinan.`,
      poin: `• Kegiatan: Apel / upacara kedinasan${locPhrase}\n• Kehadiran: Tepat waktu dengan atribut lengkap\n• Hasil: Terlaksananya penyampaian arahan pimpinan.`,
    },
    'Daring / Video Conference': {
      lengkap: `Mengikuti rapat koordinasi dan/atau pertemuan teknis secara daring (video conference)${rhkClause}. Seluruh paparan, instruksi, dan hasil diskusi dicatat dengan baik untuk ditindaklanjuti sesuai pembagian tugas pada unit kerja.`,
      ringkas: `Mengikuti rapat koordinasi secara daring serta mendokumentasikan arahan dan poin tindak lanjut kegiatan.`,
      poin: `• Media: Rapat daring / video conference\n• Peran: Peserta aktif\n• Hasil: Dokumentasi tangkapan layar dan ringkasan arahan rapat.`,
    },
    'Kegiatan Kedinasan': {
      lengkap: `Melaksanakan kegiatan kedinasan "${title}"${locPhrase}${rhkClause}. Seluruh rangkaian aktivitas telah dijalankan dengan penuh tanggung jawab dan terdokumentasi sebagai bukti dukung kinerja periode triwulan berjalan.`,
      ringkas: `Melaksanakan kegiatan kedinasan "${title}"${locPhrase} sebagai bukti dukung pelaksanaan tugas pada periode triwulan berjalan.`,
      poin: `• Kegiatan: ${title}\n• Lokasi: ${location || 'Unit Kerja'}\n• Hasil: Terlaksana sesuai target dan terdokumentasi.`,
    },
  };

  const entry = bank[category] || bank['Kegiatan Kedinasan'];
  return entry[tone] || entry.lengkap;
}

/**
 * Full photo analysis pipeline (uses Gemini Vision if API key is configured, else local smart analyzer)
 */
export async function analyzeUploadedPhoto(file, context) {
  const { rhkList = [], fallbackDate = '', tone = 'lengkap', aiSettings = {}, pegawaiJabatan = '' } = context;
  const { dataUrl, exif, visual } = await readAndResizeImage(file);
  const cleanedName = cleanFilename(file.name);
  const lowerName = file.name.toLowerCase();

  // Base local classification
  let matchedRule = null;
  for (const rule of KEYWORD_RULES) {
    if (rule.words.some((w) => lowerName.includes(w))) {
      matchedRule = rule;
      break;
    }
  }

  let category = matchedRule?.category || visual.sceneHint || 'Kegiatan Kedinasan';
  let title = matchedRule?.title || (cleanedName ? `Pelaksanaan ${cleanedName}` : defaultTitleForCategory(category));
  let output = matchedRule?.output || defaultOutputForCategory(category);
  const date = exif.dateIso || fallbackDate;
  let location = exif.gpsText || defaultLocationForCategory(category);
  let source = exif.dateIso ? 'EXIF + Visual Lokal' : 'Analisis Visual Lokal';
  let description = '';

  const rhkId = matchBestRhk(category, title, file.name, rhkList);
  const rhkObj = rhkList.find((r) => r.id === rhkId);

  // If user provided Gemini API key, upgrade with true multimodal AI Vision description
  if (aiSettings?.geminiApiKey && aiSettings.geminiApiKey.trim().length > 10) {
    try {
      const visionResult = await callGeminiVision({
        apiKey: aiSettings.geminiApiKey.trim(),
        model: aiSettings.model || 'gemini-2.5-flash',
        dataUrl,
        fileName: file.name,
        rhkList,
        tone,
      });
      if (visionResult) {
        category = ACTIVITY_CATEGORIES.includes(visionResult.category) ? visionResult.category : category;
        title = visionResult.title || title;
        description = visionResult.description || '';
        output = visionResult.output || output;
        location = visionResult.location || location;
        source = 'Gemini Vision AI';
      }
    } catch (err) {
      console.warn('Gemini Vision gagal, beralih ke analisis lokal:', err);
      source = 'Visual Lokal (AI Fallback)';
    }
  }

  if (!description) {
    description = composeFormalDescription({
      category,
      title,
      location,
      rhkText: rhkObj?.rhkPegawai || '',
      tone,
      pegawaiJabatan,
    });
  }

  const finalRhkId = matchBestRhk(category, title, file.name, rhkList) || rhkId;
  const metaSummary = [
    `${visual.orientation}`,
    visual.brightness,
    exif.dateIso ? `EXIF ${exif.dateIso}` : null,
    exif.camera ? exif.camera : null,
  ].filter(Boolean).join(' · ');

  return {
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    imageDataUrl: dataUrl,
    fileName: file.name,
    title,
    date,
    location,
    category,
    rhkId: finalRhkId,
    output,
    tone,
    source,
    exifMeta: metaSummary,
    description,
  };
}

/**
 * Re-describe an existing activity (either with Gemini Vision or local smart template)
 */
export async function redescribeActivity(activity, context) {
  const { rhkList = [], tone = activity.tone || 'lengkap', aiSettings = {}, pegawaiJabatan = '' } = context;
  const rhkObj = rhkList.find((r) => r.id === activity.rhkId);

  if (aiSettings?.geminiApiKey && aiSettings.geminiApiKey.trim().length > 10 && activity.imageDataUrl.startsWith('data:image')) {
    try {
      const vision = await callGeminiVision({
        apiKey: aiSettings.geminiApiKey.trim(),
        model: aiSettings.model || 'gemini-2.5-flash',
        dataUrl: activity.imageDataUrl,
        fileName: activity.fileName || '',
        rhkList,
        tone,
      });
      if (vision?.description) {
        return {
          ...activity,
          title: vision.title || activity.title,
          category: ACTIVITY_CATEGORIES.includes(vision.category) ? vision.category : activity.category,
          output: vision.output || activity.output,
          location: vision.location || activity.location,
          description: vision.description,
          tone,
          source: 'Gemini Vision AI',
        };
      }
    } catch (err) {
      console.warn('Gemini re-describe failed, using local composer:', err);
    }
  }

  return {
    ...activity,
    tone,
    source: activity.source === 'Contoh ASN' ? 'Diperbarui Otomatis' : activity.source,
    description: composeFormalDescription({
      category: activity.category,
      title: activity.title,
      location: activity.location,
      rhkText: rhkObj?.rhkPegawai || '',
      tone,
      pegawaiJabatan,
    }),
  };
}

/**
 * Optional Gemini Vision API call (client-side directly to Google endpoint)
 */
async function callGeminiVision({ apiKey, model, dataUrl, fileName, rhkList, tone }) {
  const base64 = dataUrl.split(',')[1];
  const mimeType = (dataUrl.match(/^data:([^;]+);/) || [])[1] || 'image/jpeg';
  const rhkSummary = rhkList.map((r, i) => `${i + 1}. ${r.rhkPegawai}`).join('\n');

  const toneInstruction =
    tone === 'ringkas'
      ? '1-2 kalimat formal ringkas.'
      : tone === 'poin'
      ? '3 poin singkat menggunakan bullet "• " (Agenda, Peran/Pelaksanaan, Hasil).'
      : '2-3 kalimat naratif formal bahasa dinas pemerintahan Indonesia (baku, objektif, siap masuk Laporan Kinerja e-Kinerja BKN).';

  const prompt = `Anda adalah asisten penyusun Laporan Kinerja Triwulan ASN (e-Kinerja BKN, PermenPAN RB No. 6 Tahun 2022).
Analisis foto dokumentasi kegiatan ini (nama file: "${fileName}") dan kembalikan HANYA JSON valid tanpa markdown dengan struktur:
{
  "title": "Judul kegiatan formal singkat maksimal 10 kata",
  "category": "Salah satu dari: ${ACTIVITY_CATEGORIES.join(' | ')}",
  "location": "Perkiraan tipe tempat singkat (mis. Ruang Rapat Kantor / Loket Pelayanan / Area Lapangan)",
  "output": "Contoh output/hasil kerja terukur singkat",
  "description": "Deskripsi sesuai gaya berikut: ${toneInstruction}"
}
Daftar RHK aktif pegawai sebagai konteks (kaitkan bila relevan):
${rhkSummary || 'Tidak ada daftar RHK'}`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  const json = await resp.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  return JSON.parse(cleaned);
}

function defaultTitleForCategory(category) {
  const map = {
    'Rapat & Koordinasi': 'Rapat Koordinasi dan Evaluasi Pelaksanaan Tugas',
    'Pelayanan Publik': 'Pelayanan Teknis dan Pendampingan Administrasi Publik',
    'Monitoring Lapangan': 'Monitoring dan Evaluasi Pelaksanaan Kegiatan di Lapangan',
    'Bimtek & Sosialisasi': 'Bimbingan Teknis dan Sosialisasi Kedinasan',
    'Administrasi & Dokumen': 'Penyusunan dan Verifikasi Dokumen Administrasi Kinerja',
    'Apel & Upacara': 'Pelaksanaan Apel dan Upacara Kedinasan',
    'Daring / Video Conference': 'Koordinasi dan Rapat Pelaksanaan Tugas Secara Daring',
  };
  return map[category] || 'Pelaksanaan Tugas Kedinasan Pegawai';
}

function defaultOutputForCategory(category) {
  const map = {
    'Rapat & Koordinasi': '1 Dokumen Notulen & Daftar Hadir',
    'Pelayanan Publik': 'Berkas Layanan Terverifikasi Sesuai SOP',
    'Monitoring Lapangan': '1 Laporan Hasil Monev & Ceklis Lapangan',
    'Bimtek & Sosialisasi': 'Materi Paparan & Sertifikat/Daftar Hadir',
    'Administrasi & Dokumen': '1 Bundel Dokumen / Rekapitulasi Data',
    'Apel & Upacara': 'Terlaksananya Apel/Upacara dengan Tertib',
    'Daring / Video Conference': 'Tangkapan Layar & Ringkasan Rapat Daring',
  };
  return map[category] || 'Terlaksananya Kegiatan & Dokumentasi';
}

function defaultLocationForCategory(category) {
  const map = {
    'Rapat & Koordinasi': 'Ruang Rapat Instansi',
    'Pelayanan Publik': 'Ruang / Loket Pelayanan Terpadu',
    'Monitoring Lapangan': 'Lokasi Unit Layanan / Lapangan',
    'Bimtek & Sosialisasi': 'Aula / Ruang Pertemuan',
    'Administrasi & Dokumen': 'Ruang Kerja Unit Terkait',
    'Apel & Upacara': 'Halaman Kantor Instansi',
    'Daring / Video Conference': 'Daring (Video Conference)',
  };
  return map[category] || 'Lingkungan Unit Kerja';
}
