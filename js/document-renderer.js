/**
 * document-renderer.js
 * Merender dokumen resmi Laporan Kinerja Triwulan ASN (format e-Kinerja BKN)
 * dalam dua mode:
 *   1. 'rhk' (utama): 1 file utuh per RHK (Kop + Judul RHK + Seluruh cicilan foto harian kronologis)
 *   2. 'all'        : Gabungan seluruh RHK dalam satu Triwulan
 */

import { QUARTER_META, formatIndonesianDate, getRhkSuggestedNomor } from './default-data.js';

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function nl2br(str = '') {
  return escapeHtml(str).replace(/\n/g, '<br>');
}

/**
 * Helper to resolve scoped view data for a single RHK or all RHKs
 */
export function resolveReportScope(state, overrideScope = null, overrideRhkId = null) {
  const scope = overrideScope || state.previewScope || 'rhk';
  const rhkId = overrideRhkId || state.activeRhkId || state.rhkList[0]?.id;
  const activeRhk = state.rhkList.find((r) => r.id === rhkId) || state.rhkList[0] || null;
  const isSingle = scope === 'rhk' && Boolean(activeRhk);

  const targetRhks = isSingle ? [activeRhk] : state.rhkList;
  const filteredActivities = (isSingle
    ? state.activities.filter((a) => a.rhkId === activeRhk.id)
    : state.activities
  )
    .slice()
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const qMeta = QUARTER_META[state.quarter] || QUARTER_META.I;
  const nomor = isSingle
    ? activeRhk.customNomor || getRhkSuggestedNomor(activeRhk, state.quarter, state.year)
    : `090/REKAP-ALL/TW${qMeta.num}/EGOV/${state.year}`;

  const unitSub = isSingle && activeRhk.customUnit ? activeRhk.customUnit : '';

  const baseDasar = (state.narrative.dasar || '')
    .split('\n')
    .map((l) => l.trim().replace(/^\d+\.\s*/, ''))
    .filter(Boolean);
  if (isSingle && activeRhk.customDasar?.trim()) {
    baseDasar.push(activeRhk.customDasar.trim());
  }

  const ringkasan = isSingle && activeRhk.ringkasan ? activeRhk.ringkasan : state.narrative.ringkasan;
  const kendala = isSingle && activeRhk.kendala ? activeRhk.kendala : state.narrative.kendala;
  const tindakLanjut = isSingle && activeRhk.tindakLanjut ? activeRhk.tindakLanjut : state.narrative.tindakLanjut;

  return {
    scope: isSingle ? 'rhk' : 'all',
    isSingle,
    activeRhk,
    targetRhks,
    activities: filteredActivities,
    qMeta,
    nomor,
    unitSub,
    dasarLines: baseDasar,
    ringkasan,
    kendala,
    tindakLanjut,
  };
}

function getRhkLabel(rhkList, rhkId) {
  const idx = rhkList.findIndex((r) => r.id === rhkId);
  if (idx === -1) return '-';
  const r = rhkList[idx];
  return `[${r.code || `RHK-${String(idx + 1).padStart(2, '0')}`}] ${r.rhkPegawai}`;
}

function countPhotosForRhk(activities, rhkId) {
  return activities
    .map((a, idx) => (a.rhkId === rhkId ? idx + 1 : null))
    .filter(Boolean);
}

/**
 * Renders the live A4 document HTML used in preview panel & print/PDF
 */
export function renderDocumentHtml(state, overrideScope = null, overrideRhkId = null) {
  const scoped = resolveReportScope(state, overrideScope, overrideRhkId);
  const { qMeta, isSingle, activeRhk, targetRhks, activities, nomor, unitSub, dasarLines, ringkasan, kendala, tindakLanjut } = scoped;
  const periodRange = qMeta.rangeText(state.year);
  const isRingkas = state.exportCfg.layoutMode === 'ringkas';
  const isGrid = state.exportCfg.photoLayout === 'grid';

  const logoHtml = state.kop.logoDataUrl
    ? `<img src="${state.kop.logoDataUrl}" alt="Logo Instansi" class="doc-kop-logo" />`
    : `<div class="doc-kop-emblem">LOGO<br>INSTANSI</div>`;

  const statusStamp = isSingle
    ? activeRhk.status === 'finalized'
      ? `<span class="doc-status-stamp final">DOKUMEN FINAL</span>`
      : `<span class="doc-status-stamp draft">DRAF BERJALAN</span>`
    : '';

  const rhkRows = targetRhks
    .map((r, i) => {
      const lampiranNums = countPhotosForRhk(activities, r.id);
      const lampiranNote = lampiranNums.length
        ? `<br><em>(Lampiran Foto ${lampiranNums.join(', ')})</em>`
        : `<br><em>(0 foto)</em>`;
      const code = r.code || `RHK-${String(i + 1).padStart(2, '0')}`;
      return `
        <tr>
          <td class="center">${escapeHtml(code)}</td>
          <td class="center">${escapeHtml(r.jenis)}</td>
          <td>${escapeHtml(r.rhkPimpinan)}</td>
          <td>${escapeHtml(r.rhkPegawai)}</td>
          <td class="center">${escapeHtml(r.aspek)}</td>
          <td>${escapeHtml(r.indikator)}</td>
          <td class="center">${escapeHtml(r.target)}</td>
          <td>${escapeHtml(r.realisasi)}${lampiranNote}</td>
          <td class="center"><strong>${escapeHtml(r.capaian)}</strong></td>
        </tr>`;
    })
    .join('');

  const photosHtml = activities.length === 0
    ? `<div class="doc-empty-hint">${isSingle ? `Belum ada foto dokumentasi untuk <strong>${escapeHtml(activeRhk.code)}</strong>. Buka tab <em>3. Cicil Foto</em> untuk mulai mencicil foto harian pada RHK ini.` : 'Belum ada foto dokumentasi kegiatan pada triwulan ini.'}</div>`
    : isGrid
    ? `<div class="doc-photo-grid">
        ${activities
          .map((act, i) => {
            const rhkLabel = getRhkLabel(state.rhkList, act.rhkId);
            return `
              <div class="doc-photo-grid-item">
                <img src="${act.imageDataUrl}" alt="${escapeHtml(act.title)}" />
                <p class="doc-photo-grid-title">Lampiran ${i + 1}. ${escapeHtml(act.title)}</p>
                <p class="doc-photo-grid-meta">${escapeHtml(formatIndonesianDate(act.date))} · ${escapeHtml(act.location || '-')} · ${escapeHtml(act.category)}</p>
                <p class="doc-photo-grid-meta"><strong>Output:</strong> ${escapeHtml(act.output || '-')} | <strong>${escapeHtml(rhkLabel.split(' ')[0])}</strong></p>
                <p class="doc-photo-grid-desc">${nl2br(act.description)}</p>
              </div>`;
          })
          .join('')}
      </div>`
    : activities
        .map((act, i) => {
          const rhkLabel = getRhkLabel(state.rhkList, act.rhkId);
          return `
            <div class="doc-photo-detail-card">
              <div class="doc-photo-head">
                <span>LAMPIRAN FOTO ${i + 1} — ${escapeHtml(act.title.toUpperCase())}</span>
                <span>${escapeHtml(act.category)}</span>
              </div>
              <div class="doc-photo-body">
                <div>
                  <div class="doc-photo-frame">
                    <img src="${act.imageDataUrl}" alt="${escapeHtml(act.title)}" />
                  </div>
                  <div class="doc-photo-caption">Gambar ${i + 1}. Dokumentasi ${escapeHtml(formatIndonesianDate(act.date))}</div>
                </div>
                <div>
                  <table class="doc-photo-meta">
                    <tr><td>Tanggal</td><td>: ${escapeHtml(formatIndonesianDate(act.date, true))}</td></tr>
                    <tr><td>Lokasi</td><td>: ${escapeHtml(act.location || '-')}</td></tr>
                    <tr><td>RHK Terkait</td><td>: ${escapeHtml(rhkLabel)}</td></tr>
                    <tr><td>Output / Hasil</td><td>: ${escapeHtml(act.output || '-')}</td></tr>
                  </table>
                  <p class="doc-photo-desc"><strong>Uraian Kegiatan:</strong> ${nl2br(act.description)}</p>
                </div>
              </div>
            </div>`;
        })
        .join('');

  const sectionDasar = isRingkas
    ? ''
    : `
      <h3 class="doc-sec-title">II. Dasar Hukum, Maksud, dan Tujuan</h3>
      <p class="doc-para"><strong>A. Dasar Pelaporan</strong></p>
      <ol class="doc-list">
        ${dasarLines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
      </ol>
      <p class="doc-para"><strong>B. Maksud dan Tujuan</strong><br>${nl2br(state.narrative.tujuan)}</p>
    `;

  const secNumRhk = isRingkas ? 'II' : 'III';
  const secNumPhoto = isRingkas ? 'III' : 'IV';
  const secNumEval = isRingkas ? 'IV' : 'V';
  const secNumSign = isRingkas ? 'V' : 'VI';

  const predikat = state.narrative.predikat || '';
  const check = (label) => (predikat === label ? '☑' : '☐');

  const docMainTitle = isSingle
    ? `LAPORAN BUKTI DUKUNG KINERJA ${qMeta.label.toUpperCase()} TAHUN ${escapeHtml(state.year)}`
    : `LAPORAN REKAPITULASI KINERJA ${qMeta.label.toUpperCase()} TAHUN ${escapeHtml(state.year)}`;

  const docSubtitle = isSingle
    ? `<strong>[${escapeHtml(activeRhk.code)}]</strong> ${escapeHtml(activeRhk.rhkPegawai)}`
    : `Gabungan Seluruh Rencana Hasil Kerja (RHK) — Aplikasi e-Kinerja BKN`;

  return `
    <div class="doc-kop">
      ${logoHtml}
      <div class="doc-kop-text">
        <p class="doc-kop-instansi">${escapeHtml(state.kop.instansi || 'NAMA INSTANSI')}</p>
        <p class="doc-kop-unit">${escapeHtml(state.kop.unit || 'NAMA UNIT KERJA')}</p>
        ${unitSub ? `<p class="doc-kop-subunit">${escapeHtml(unitSub)}</p>` : ''}
        <p class="doc-kop-addr">
          ${escapeHtml(state.kop.alamat || '')}<br>
          ${escapeHtml(state.kop.telepon || '')}${state.kop.website ? ` | Laman: ${escapeHtml(state.kop.website)}` : ''}
        </p>
      </div>
    </div>

    <div class="doc-title-block">
      ${statusStamp}
      <h2>${docMainTitle}</h2>
      <p class="doc-title-sub">${docSubtitle}</p>
      <p class="doc-nomor">Nomor: ${escapeHtml(nomor)}</p>
    </div>

    <h3 class="doc-sec-title">I. Identitas Pegawai dan Pejabat Penilai Kinerja</h3>
    <div class="doc-period-strip">
      <span><strong>Periode Penilaian:</strong> ${escapeHtml(qMeta.label)} (${escapeHtml(qMeta.months)} ${escapeHtml(state.year)})</span>
      <span><strong>Rentang:</strong> ${escapeHtml(periodRange)}</span>
    </div>
    <div class="doc-identity-grid">
      <div class="doc-id-box">
        <h4>A. Pegawai yang Dinilai</h4>
        <table class="doc-kv">
          <tr><td>Nama</td><td>:</td><td><strong>${escapeHtml(state.pegawai.nama)}</strong></td></tr>
          <tr><td>NIP</td><td>:</td><td>${escapeHtml(state.pegawai.nip)}</td></tr>
          <tr><td>Pangkat / Gol.</td><td>:</td><td>${escapeHtml(state.pegawai.pangkat)}</td></tr>
          <tr><td>Jabatan</td><td>:</td><td>${escapeHtml(state.pegawai.jabatan)}</td></tr>
          <tr><td>Unit Kerja</td><td>:</td><td>${escapeHtml(unitSub || state.pegawai.unit)}</td></tr>
        </table>
      </div>
      <div class="doc-id-box">
        <h4>B. Pejabat Penilai Kinerja</h4>
        <table class="doc-kv">
          <tr><td>Nama</td><td>:</td><td><strong>${escapeHtml(state.atasan.nama)}</strong></td></tr>
          <tr><td>NIP</td><td>:</td><td>${escapeHtml(state.atasan.nip)}</td></tr>
          <tr><td>Pangkat / Gol.</td><td>:</td><td>${escapeHtml(state.atasan.pangkat)}</td></tr>
          <tr><td>Jabatan</td><td>:</td><td>${escapeHtml(state.atasan.jabatan)}</td></tr>
          <tr><td>Unit Kerja</td><td>:</td><td>${escapeHtml(state.pegawai.unit)}</td></tr>
        </table>
      </div>
    </div>

    ${sectionDasar}

    <h3 class="doc-sec-title">${secNumRhk}. ${isSingle ? 'Rincian Capaian Rencana Hasil Kerja (RHK)' : 'Rekapitulasi Capaian Seluruh RHK'}</h3>
    <table class="doc-table">
      <thead>
        <tr>
          <th style="width:52px;">Kode</th>
          <th style="width:48px;">Jenis</th>
          <th>RHK Pimpinan yang Diintervensi</th>
          <th>RHK Pegawai</th>
          <th style="width:54px;">Aspek</th>
          <th>Indikator Kinerja Individu</th>
          <th style="width:54px;">Target</th>
          <th style="width:78px;">Realisasi</th>
          <th style="width:46px;">Capaian</th>
        </tr>
      </thead>
      <tbody>
        ${rhkRows || '<tr><td colspan="9" class="center"><em>Belum ada data RHK.</em></td></tr>'}
      </tbody>
    </table>

    <h3 class="doc-sec-title">${secNumPhoto}. Rincian Pelaksanaan Kegiatan dan Dokumentasi Foto (${activities.length} Lampiran)</h3>
    ${photosHtml}

    <h3 class="doc-sec-title">${secNumEval}. Evaluasi, Kendala, dan Rencana Tindak Lanjut</h3>
    <ol class="doc-list">
      <li><strong>Ringkasan Capaian Kinerja:</strong> ${nl2br(ringkasan)}</li>
      <li><strong>Kendala / Hambatan:</strong> ${nl2br(kendala)}</li>
      <li><strong>Rencana Tindak Lanjut:</strong> ${nl2br(tindakLanjut)}</li>
    </ol>

    <h3 class="doc-sec-title">${secNumSign}. Penutup dan Lembar Pengesahan</h3>
    <p class="doc-para">
      Demikian ${isSingle ? `Laporan Bukti Dukung Kinerja <strong>${escapeHtml(activeRhk.code)}</strong>` : 'Laporan Rekapitulasi Kinerja'} ${escapeHtml(qMeta.label)} Tahun ${escapeHtml(state.year)} ini disusun dengan sebenar-benarnya untuk dipergunakan sebagaimana mestinya sebagai bukti dukung capaian kinerja pada Aplikasi e-Kinerja BKN.
    </p>
    <div class="doc-feedback-box">
      <strong>Catatan / Umpan Balik Berkelanjutan Pejabat Penilai Kinerja:</strong><br>
      Predikat Hasil Kerja: ${check('Di Atas Ekspektasi')} Di Atas Ekspektasi &nbsp;&nbsp;
      ${check('Sesuai Ekspektasi')} Sesuai Ekspektasi &nbsp;&nbsp;
      ${check('Di Bawah Ekspektasi')} Di Bawah Ekspektasi<br>
      <span style="color:#555;">Catatan Pimpinan: .................................................................................................................................</span>
    </div>

    <div class="doc-sign-grid">
      <div>
        <div>Mengetahui,</div>
        <div><strong>Pejabat Penilai Kinerja</strong></div>
        <div class="doc-sign-space"></div>
        <div class="doc-sign-name">${escapeHtml(state.atasan.nama)}</div>
        <div>NIP. ${escapeHtml(state.atasan.nip)}</div>
      </div>
      <div>
        <div>${escapeHtml(state.meta.kota || '................')}, ${escapeHtml(formatIndonesianDate(state.meta.tanggal))}</div>
        <div><strong>Pegawai yang Dinilai</strong></div>
        <div class="doc-sign-space"></div>
        <div class="doc-sign-name">${escapeHtml(state.pegawai.nama)}</div>
        <div>NIP. ${escapeHtml(state.pegawai.nip)}</div>
      </div>
    </div>
  `;
}

/**
 * Standalone HTML suitable for Google Drive HTML -> Google Docs conversion
 */
export async function renderGoogleDocHtml(state, overrideScope = null, overrideRhkId = null) {
  const inlineActivities = await Promise.all(
    state.activities.map(async (a) => ({
      ...a,
      imageDataUrl: await ensureDataUrl(a.imageDataUrl),
    }))
  );
  const cloned = { ...state, activities: inlineActivities };
  const inner = renderDocumentHtml(cloned, overrideScope, overrideRhkId);
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(state.exportCfg.filename || 'Laporan Kinerja Triwulan')}</title>
<style>
  body { font-family: 'Times New Roman', serif; font-size: 11pt; color: #111; line-height: 1.45; max-width: 720px; margin: 0 auto; }
  .doc-kop { display: table; width: 100%; border-bottom: 3px double #111; padding-bottom: 8px; margin-bottom: 14px; }
  .doc-kop-logo { width: 64px; height: 64px; float: left; margin-right: 12px; }
  .doc-kop-emblem, .doc-status-stamp { display: none; }
  .doc-kop-text { text-align: center; }
  .doc-kop-instansi { font-size: 12pt; font-weight: bold; margin: 0; text-transform: uppercase; }
  .doc-kop-unit { font-size: 14pt; font-weight: bold; margin: 2px 0; text-transform: uppercase; }
  .doc-kop-subunit { font-size: 10.5pt; font-weight: bold; margin: 1px 0 3px; color: #222; }
  .doc-kop-addr { font-size: 9pt; margin: 0; color: #333; }
  .doc-title-block { text-align: center; margin: 16px 0; }
  .doc-title-block h2 { font-size: 13pt; text-decoration: underline; margin: 0; }
  .doc-title-sub { font-size: 10pt; font-style: italic; margin: 3px 0; }
  .doc-nomor { font-size: 10pt; margin: 0; }
  .doc-sec-title { font-size: 11pt; font-weight: bold; text-transform: uppercase; border-bottom: 1px solid #bbb; margin-top: 16px; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0 12px; font-size: 9.5pt; }
  .doc-table th, .doc-table td { border: 1px solid #222; padding: 4px 5px; vertical-align: top; }
  .doc-table th { background: #efefef; text-align: center; }
  .center { text-align: center; }
  .doc-photo-detail-card { border: 1px solid #333; margin-bottom: 12px; padding: 8px; }
  .doc-photo-head { background: #efefef; font-weight: bold; padding: 4px 6px; margin-bottom: 6px; border-bottom: 1px solid #333; }
  .doc-photo-frame img, .doc-photo-grid-item img { max-width: 280px; height: auto; border: 1px solid #888; }
  .doc-sign-grid { width: 100%; margin-top: 24px; text-align: center; }
  .doc-sign-space { height: 56px; }
  .doc-sign-name { font-weight: bold; text-decoration: underline; }
  .doc-feedback-box { border: 1px solid #333; padding: 8px; margin: 10px 0; }
</style>
</head>
<body>${inner}</body>
</html>`;
}

export function renderMarkdownReport(state, overrideScope = null, overrideRhkId = null) {
  const scoped = resolveReportScope(state, overrideScope, overrideRhkId);
  const { qMeta, isSingle, activeRhk, targetRhks, activities, nomor, unitSub, dasarLines, ringkasan, kendala, tindakLanjut } = scoped;

  const rhkRows = targetRhks
    .map(
      (r) =>
        `| ${r.code} | ${r.jenis} | ${r.rhkPimpinan} | ${r.rhkPegawai} | ${r.aspek} | ${r.indikator} | ${r.target} | ${r.realisasi} | ${r.capaian} |`
    )
    .join('\n');

  const photoBlocks = activities
    .map((a, i) => {
      const rhkLabel = getRhkLabel(state.rhkList, a.rhkId);
      return `### Lampiran Foto ${i + 1} — ${a.title}
- **Tanggal**: ${formatIndonesianDate(a.date, true)}
- **Lokasi**: ${a.location || '-'}
- **Kategori**: ${a.category}
- **RHK Terkait**: ${rhkLabel}
- **Output / Hasil Kerja**: ${a.output || '-'}
- **Uraian Kegiatan**: ${a.description}`;
    })
    .join('\n\n');

  return `# ${isSingle ? `LAPORAN BUKTI DUKUNG KINERJA ${qMeta.label.toUpperCase()} TAHUN ${state.year} (${activeRhk.code})` : `LAPORAN REKAPITULASI KINERJA ${qMeta.label.toUpperCase()} TAHUN ${state.year}`}
**${state.kop.instansi}** — **${state.kop.unit}**${unitSub ? `\n*${unitSub}*` : ''}
${state.kop.alamat}
Nomor: ${nomor}

## I. IDENTITAS PEGAWAI DAN PEJABAT PENILAI KINERJA
- **Periode Penilaian**: ${qMeta.label} (${qMeta.rangeText(state.year)})
- **Pegawai yang Dinilai**: ${state.pegawai.nama} (NIP. ${state.pegawai.nip}) — ${state.pegawai.pangkat} — ${state.pegawai.jabatan}
- **Pejabat Penilai Kinerja**: ${state.atasan.nama} (NIP. ${state.atasan.nip}) — ${state.atasan.pangkat} — ${state.atasan.jabatan}

## II. DASAR HUKUM, MAKSUD, DAN TUJUAN
${dasarLines.map((l, i) => `${i + 1}. ${l}`).join('\n')}

${state.narrative.tujuan}

## III. ${isSingle ? 'CAPAIAN RENCANA HASIL KERJA (RHK)' : 'REKAPITULASI CAPAIAN SELURUH RHK'}
| Kode | Jenis | RHK Pimpinan | RHK Pegawai | Aspek | Indikator | Target | Realisasi | Capaian |
| :---: | :---: | :--- | :--- | :---: | :--- | :---: | :---: | :---: |
${rhkRows}

## IV. RINCIAN PELAKSANAAN KEGIATAN DAN DOKUMENTASI FOTO (${activities.length} Lampiran)
${photoBlocks || '_Belum ada dokumentasi foto._'}

## V. EVALUASI, KENDALA, DAN TINDAK LANJUT
1. **Ringkasan Capaian**: ${ringkasan}
2. **Kendala / Hambatan**: ${kendala}
3. **Rencana Tindak Lanjut**: ${tindakLanjut}

## VI. LEMBAR PENGESAHAN
- Predikat Hasil Kerja: ${state.narrative.predikat || 'Belum dipilih'}
- Kota/Tanggal: ${state.meta.kota}, ${formatIndonesianDate(state.meta.tanggal)}
- Pejabat Penilai Kinerja: **${state.atasan.nama}** (NIP. ${state.atasan.nip})
- Pegawai yang Dinilai: **${state.pegawai.nama}** (NIP. ${state.pegawai.nip})
`;
}

/**
 * Converts a local relative image path (like samples/*.jpg) into a JPEG data URL.
 * Uses an offscreen <img> + <canvas> first so already-cached images embed reliably
 * into .docx files even in restricted fetch environments.
 */
export async function ensureDataUrl(src) {
  if (!src || src.startsWith('data:')) return src;
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = src;
    });
    const maxDim = 1000;
    let w = img.naturalWidth || 800;
    let h = img.naturalHeight || 600;
    if (Math.max(w, h) > maxDim) {
      const s = maxDim / Math.max(w, h);
      w = Math.round(w * s);
      h = Math.round(h * s);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    try {
      const resp = await fetch(src);
      if (!resp.ok) return src;
      const blob = await resp.blob();
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch {
      return src;
    }
  }
}
