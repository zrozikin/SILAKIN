/**
 * app.js
 * Pengendali utama SiLakin dengan alur RHK-First & Cicilan Foto Harian:
 *   1. Atur RHK terlebih dahulu (banyak folder RHK per triwulan)
 *   2. Identitas & Kop instansi terarah sesuai judul RHK aktif
 *   3. Cicil foto harian per RHK dengan auto-save IndexedDB + backup .json
 *   4. Finalisasi & upload menjadi 1 file utuh per RHK di Google Drive
 */

import {
  QUARTER_META,
  RAW_TEMPLATE_MARKDOWN,
  createDefaultState,
  createSampleActivities,
  formatTimeWib,
  getRhkFolderName,
  getRhkSuggestedFilename,
  getRhkSuggestedNomor,
  normalizeRhk,
} from './default-data.js';
import {
  ACTIVITY_CATEGORIES,
  analyzeUploadedPhoto,
  redescribeActivity,
} from './photo-analyzer.js';
import {
  ensureDataUrl,
  escapeHtml,
  renderDocumentHtml,
  renderGoogleDocHtml,
  renderMarkdownReport,
} from './document-renderer.js';
import { generateDocxBlob } from './docx-generator.js';
import { driveClient } from './gdrive.js';
import {
  createDraftBackupBlob,
  getStorageEstimateMb,
  loadWorkspaceState,
  parseDraftBackupFile,
  saveWorkspaceState,
} from './storage-db.js';

let state = createDefaultState();
let zoomLevel = 0.85;
let lastGeneratedDocxBlob = null;
let showAllPhotosInTab3 = false;
let saveTimer = null;

// ============================================================
// INIT & PERSISTENT DRAFT STORAGE (IndexedDB)
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
  const loaded = await loadWorkspaceState();
  state = hydrateState(loaded);

  initUI();
  bindEvents();
  refreshAllViews();
  applyInitialZoom();
  updateStorageChip();

  // Eagerly inline relative sample image URLs into data URLs on initial load
  // so switching RHK folders, offline viewing, and .docx embedding never trigger late fetches.
  preloadRelativeActivityImages();
});

async function preloadRelativeActivityImages() {
  let changed = false;
  await Promise.all(
    state.activities.map(async (act) => {
      if (act.imageDataUrl && !act.imageDataUrl.startsWith('data:')) {
        const dataUrl = await ensureDataUrl(act.imageDataUrl);
        if (dataUrl && dataUrl.startsWith('data:')) {
          act.imageDataUrl = dataUrl;
          changed = true;
        }
      }
    })
  );
  if (changed) {
    await scheduleSave(true);
    renderActivities();
    renderPreview();
  }
}

function hydrateState(parsed) {
  const base = createDefaultState();
  if (!parsed) {
    base.activities = createSampleActivities(base.quarter, base.year);
    return base;
  }

  const quarter = parsed.quarter || base.quarter;
  const year = Number(parsed.year) || base.year;
  const rhkList = (Array.isArray(parsed.rhkList) && parsed.rhkList.length ? parsed.rhkList : base.rhkList)
    .map((r, i) => normalizeRhk(r, i, quarter, year));
  const activeRhkId = rhkList.some((r) => r.id === parsed.activeRhkId) ? parsed.activeRhkId : rhkList[0].id;

  return {
    ...base,
    ...parsed,
    quarter,
    year,
    activeRhkId,
    previewScope: parsed.previewScope === 'all' ? 'all' : 'rhk',
    kop: { ...base.kop, ...(parsed.kop || {}) },
    pegawai: { ...base.pegawai, ...(parsed.pegawai || {}) },
    atasan: { ...base.atasan, ...(parsed.atasan || {}) },
    meta: { ...base.meta, ...(parsed.meta || {}) },
    narrative: { ...base.narrative, ...(parsed.narrative || {}) },
    exportCfg: { ...base.exportCfg, ...(parsed.exportCfg || {}) },
    aiSettings: { ...base.aiSettings, ...(parsed.aiSettings || {}) },
    gdrive: { ...base.gdrive, ...(parsed.gdrive || {}) },
    rhkList,
    activities: Array.isArray(parsed.activities) ? parsed.activities : [],
  };
}

function getActiveRhk() {
  return state.rhkList.find((r) => r.id === state.activeRhkId) || state.rhkList[0];
}

function scheduleSave(immediate = false) {
  setSaveStatus('Menyimpan…');
  if (saveTimer) clearTimeout(saveTimer);
  const run = async () => {
    state.lastSavedAt = new Date().toISOString();
    const res = await saveWorkspaceState(state);
    if (res.ok) {
      setSaveStatus(`Tersimpan ${formatTimeWib(res.savedAt)}`);
      updateStorageChip();
    } else {
      setSaveStatus('Gagal menyimpan');
    }
  };
  if (immediate) {
    return run();
  }
  saveTimer = setTimeout(run, 250);
  return Promise.resolve();
}

function setSaveStatus(text) {
  const el = document.getElementById('save-indicator-text');
  if (el) el.textContent = text;
}

async function updateStorageChip() {
  const chip = document.getElementById('storage-usage-chip');
  if (!chip) return;
  const mb = await getStorageEstimateMb();
  chip.textContent = mb ? `IndexedDB · ${mb} MB` : 'IndexedDB Aktif';
}

function refreshAllViews() {
  syncPeriodUI();
  renderActiveRhkBar();
  renderRhkList();
  syncFormsFromState();
  renderActivities();
  renderFinalizeList();
  renderDriveTreePreview();
  renderPreview();
  updateAiIndicators();
  updateDriveIndicators();
}

function initUI() {
  const originEl = document.getElementById('current-origin-code');
  if (originEl) originEl.textContent = window.location.origin;

  const tplView = document.getElementById('template-code-view');
  if (tplView) tplView.textContent = RAW_TEMPLATE_MARKDOWN;

  const layout = document.getElementById('studio-layout');
  if (layout) layout.setAttribute('data-mobile-view', 'editor');

  if (state.lastSavedAt) {
    setSaveStatus(`Tersimpan ${formatTimeWib(state.lastSavedAt)}`);
  }
}

function applyInitialZoom() {
  const scroller = document.getElementById('preview-scroll');
  if (!scroller) return;
  const avail = scroller.clientWidth - 64;
  if (avail > 0) {
    zoomLevel = Math.max(0.45, Math.min(1, Number((avail / 824).toFixed(2))));
  }
  updateZoom();
}

function updateZoom() {
  const wrapper = document.getElementById('paper-zoom-wrapper');
  const paper = document.getElementById('live-document');
  const label = document.getElementById('zoom-label');
  if (paper) {
    paper.style.transformOrigin = 'top left';
    paper.style.transform = `scale(${zoomLevel})`;
  }
  if (wrapper && paper) {
    wrapper.style.width = `${Math.round(794 * zoomLevel)}px`;
    wrapper.style.height = `${Math.round(paper.offsetHeight * zoomLevel)}px`;
  }
  if (label) label.textContent = `${Math.round(zoomLevel * 100)}%`;
}

function syncQuarterTextInNarrative(oldQ, newQ, oldY, newY) {
  const nextLabel = (q) => (q === 'I' ? 'II' : q === 'II' ? 'III' : q === 'III' ? 'IV' : 'I tahun berikutnya');
  const replacePeriod = (txt) =>
    (txt || '')
      .replace(new RegExp(`\\bTriwulan\\s+${oldQ}\\b`, 'g'), `Triwulan ${newQ}`)
      .replace(new RegExp(`\\bTahun\\s+${oldY}\\b`, 'g'), `Tahun ${newY}`);

  state.narrative.dasar = replacePeriod(state.narrative.dasar);
  state.narrative.tujuan = replacePeriod(state.narrative.tujuan);
  state.narrative.ringkasan = replacePeriod(state.narrative.ringkasan);
  state.narrative.tindakLanjut = (state.narrative.tindakLanjut || '').replace(
    new RegExp(`\\bTriwulan\\s+${nextLabel(oldQ)}\\b`, 'g'),
    `Triwulan ${nextLabel(newQ)}`
  );

  // Sync per-RHK default nomor & ringkasan wording
  state.rhkList.forEach((r, idx) => {
    r.customNomor = getRhkSuggestedNomor(r, newQ, newY);
    r.ringkasan = replacePeriod(r.ringkasan);
    r.tindakLanjut = replacePeriod(r.tindakLanjut);
    if (!r.code) r.code = `RHK-${String(idx + 1).padStart(2, '0')}`;
  });
}

function selectActiveRhk(rhkId, targetTab = null) {
  if (!state.rhkList.some((r) => r.id === rhkId)) return;
  state.activeRhkId = rhkId;
  const active = getActiveRhk();
  state.exportCfg.filename = getRhkSuggestedFilename(active, state.quarter, state.year, state.pegawai.nama);
  scheduleSave();
  renderActiveRhkBar();
  renderRhkList();
  syncFormsFromState();
  renderActivities();
  renderFinalizeList();
  renderDriveTreePreview();
  renderPreview();
  if (targetTab) switchTab(targetTab);
}

// ============================================================
// EVENT BINDINGS
// ============================================================
function bindEvents() {
  // Quarter switch
  document.querySelectorAll('.quarter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const oldQ = state.quarter;
      const q = btn.dataset.quarter;
      if (oldQ === q) return;
      state.quarter = q;
      const meta = QUARTER_META[q];
      state.meta.tanggal = meta.defaultSignDate(state.year);
      syncQuarterTextInNarrative(oldQ, q, state.year, state.year);
      const active = getActiveRhk();
      state.exportCfg.filename = getRhkSuggestedFilename(active, state.quarter, state.year, state.pegawai.nama);
      scheduleSave();
      refreshAllViews();
      showToast(`Periode diubah ke ${meta.label} ${state.year}`);
    });
  });

  // Year select
  document.getElementById('select-year').addEventListener('change', (e) => {
    const oldY = state.year;
    state.year = Number(e.target.value);
    const meta = QUARTER_META[state.quarter];
    state.meta.tanggal = meta.defaultSignDate(state.year);
    syncQuarterTextInNarrative(state.quarter, state.quarter, oldY, state.year);
    const active = getActiveRhk();
    state.exportCfg.filename = getRhkSuggestedFilename(active, state.quarter, state.year, state.pegawai.nama);
    scheduleSave();
    refreshAllViews();
  });

  // Step tabs
  document.querySelectorAll('.step-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  // Quick "go to tab" buttons
  document.querySelectorAll('[data-goto-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.gotoTab));
  });
  document.getElementById('btn-next-to-identity').addEventListener('click', () => switchTab('identity'));

  // Active RHK switcher dropdown
  document.getElementById('active-rhk-switcher').addEventListener('change', (e) => {
    selectActiveRhk(e.target.value);
    const active = getActiveRhk();
    showToast(`Beralih ke folder ${active.code}`);
  });

  // Preview scope switch (RHK Aktif vs Semua RHK)
  document.querySelectorAll('.scope-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.previewScope = btn.dataset.scope;
      scheduleSave();
      syncScopeButtons();
      renderPreview();
    });
  });

  // Mobile switcher
  document.querySelectorAll('.mobile-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mobile-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('studio-layout').setAttribute('data-mobile-view', btn.dataset.view);
      if (btn.dataset.view === 'preview') setTimeout(applyInitialZoom, 50);
    });
  });

  // Add RHK
  document.getElementById('btn-add-rhk').addEventListener('click', () => {
    const nextIdx = state.rhkList.length;
    const code = `RHK-${String(nextIdx + 1).padStart(2, '0')}`;
    const newRhk = normalizeRhk(
      {
        id: `rhk-${Date.now()}`,
        code,
        jenis: 'Utama',
        rhkPimpinan: 'Mendukung capaian sasaran unit kerja pada triwulan berjalan.',
        rhkPegawai: 'Terlaksananya kegiatan kedinasan sesuai rencana aksi pegawai.',
        aspek: 'Kuantitas',
        indikator: 'Jumlah dokumen / laporan kegiatan yang diselesaikan',
        target: '1 Laporan',
        realisasi: '0 Laporan',
        capaian: '0%',
        customUnit: state.pegawai.unit,
        ringkasan: `Draf dokumentasi kegiatan ${code} pada ${QUARTER_META[state.quarter].label} Tahun ${state.year} sedang dihimpun secara bertahap.`,
        kendala: 'Tidak terdapat kendala berarti.',
        tindakLanjut: 'Melanjutkan cicilan dokumentasi hingga akhir periode triwulan.',
        status: 'draft',
      },
      nextIdx,
      state.quarter,
      state.year
    );
    state.rhkList.push(newRhk);
    selectActiveRhk(newRhk.id);
    showToast(`Folder ${code} berhasil dibuat.`, 'success');
  });

  // Show all photos toggle
  document.getElementById('toggle-show-all-photos').addEventListener('change', (e) => {
    showAllPhotosInTab3 = e.target.checked;
    renderActivities();
  });

  // Manual Save Draft button
  document.getElementById('btn-save-draft-now').addEventListener('click', async () => {
    await scheduleSave(true);
    const active = getActiveRhk();
    const count = state.activities.filter((a) => a.rhkId === active.id).length;
    showToast(`Draf ${active.code} (${count} foto) tersimpan aman di perangkat. Anda dapat lanjut di lain hari.`, 'success');
  });

  // Photo Dropzone
  const dropzone = document.getElementById('photo-dropzone');
  const fileInput = document.getElementById('photo-file-input');
  fileInput.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      handlePhotoFiles(Array.from(e.target.files));
      e.target.value = '';
    }
  });
  ['dragenter', 'dragover'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    });
  });
  dropzone.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length) handlePhotoFiles(files);
  });

  // Load samples / Redescribe visible
  document.getElementById('btn-load-samples').addEventListener('click', () => {
    const samples = createSampleActivities(state.quarter, state.year);
    // Attach samples to matching existing RHKs or active RHK
    samples.forEach((s, i) => {
      const target = state.rhkList[i] || getActiveRhk();
      if (target) s.rhkId = target.id;
    });
    state.activities = samples;
    scheduleSave();
    refreshAllViews();
    preloadRelativeActivityImages();
    showToast('3 contoh foto dokumentasi ASN dimuat ke masing-masing RHK.', 'success');
  });

  document.getElementById('btn-redescribe-all').addEventListener('click', async () => {
    const visible = getVisibleActivities();
    if (!visible.length) return;
    showToast(`Menyusun ulang deskripsi ${visible.length} foto...`);
    for (const act of visible) {
      const idx = state.activities.findIndex((a) => a.id === act.id);
      if (idx === -1) continue;
      state.activities[idx] = await redescribeActivity(act, {
        rhkList: state.rhkList,
        tone: state.aiSettings.defaultTone || act.tone || 'lengkap',
        aiSettings: state.aiSettings,
        pegawaiJabatan: state.pegawai.jabatan,
      });
    }
    scheduleSave();
    renderActivities();
    renderPreview();
    showToast('Deskripsi berhasil diperbarui.', 'success');
  });

  // Logo upload
  document.getElementById('logo-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      state.kop.logoDataUrl = reader.result;
      scheduleSave();
      syncLogoPreview();
      renderPreview();
      showToast('Logo instansi berhasil ditambahkan.', 'success');
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('btn-remove-logo').addEventListener('click', () => {
    state.kop.logoDataUrl = '';
    scheduleSave();
    syncLogoPreview();
    renderPreview();
  });

  // Reset demo profile
  document.getElementById('btn-reset-demo-profile').addEventListener('click', () => {
    const d = createDefaultState();
    state.kop = d.kop;
    state.pegawai = d.pegawai;
    state.atasan = d.atasan;
    state.meta.kota = d.meta.kota;
    state.meta.tanggal = QUARTER_META[state.quarter].defaultSignDate(state.year);
    scheduleSave();
    refreshAllViews();
    showToast('Contoh identitas ASN dimuat.', 'success');
  });

  // Per-RHK directed Kop fields (Step 2)
  bindInput('rhk-custom-unit', (v) => {
    const r = getActiveRhk();
    if (r) r.customUnit = v;
  });
  bindInput('rhk-custom-nomor', (v) => {
    const r = getActiveRhk();
    if (r) r.customNomor = v;
  });
  bindInput('rhk-custom-dasar', (v) => {
    const r = getActiveRhk();
    if (r) r.customDasar = v;
  });

  // Shared Kop & Identity fields
  bindInput('kop-instansi', (v) => (state.kop.instansi = v));
  bindInput('kop-unit', (v) => (state.kop.unit = v));
  bindInput('kop-alamat', (v) => (state.kop.alamat = v));
  bindInput('kop-telepon', (v) => (state.kop.telepon = v));
  bindInput('kop-website', (v) => (state.kop.website = v));

  bindInput('peg-nama', (v) => {
    state.pegawai.nama = v;
    const r = getActiveRhk();
    if (r) state.exportCfg.filename = getRhkSuggestedFilename(r, state.quarter, state.year, v);
  });
  bindInput('peg-nip', (v) => (state.pegawai.nip = v));
  bindInput('peg-pangkat', (v) => (state.pegawai.pangkat = v));
  bindInput('peg-jabatan', (v) => (state.pegawai.jabatan = v));
  bindInput('peg-unit', (v) => (state.pegawai.unit = v));

  bindInput('atasan-nama', (v) => (state.atasan.nama = v));
  bindInput('atasan-nip', (v) => (state.atasan.nip = v));
  bindInput('atasan-pangkat', (v) => (state.atasan.pangkat = v));
  bindInput('atasan-jabatan', (v) => (state.atasan.jabatan = v));

  bindInput('meta-kota', (v) => (state.meta.kota = v));
  bindInput('meta-tanggal', (v) => (state.meta.tanggal = v));

  // Per-RHK Evaluation fields (Step 4)
  bindInput('text-ringkasan', (v) => {
    const r = getActiveRhk();
    if (r) r.ringkasan = v;
  });
  bindInput('text-kendala', (v) => {
    const r = getActiveRhk();
    if (r) r.kendala = v;
  });
  bindInput('text-tindak-lanjut', (v) => {
    const r = getActiveRhk();
    if (r) r.tindakLanjut = v;
  });
  bindInput('select-predikat', (v) => (state.narrative.predikat = v));

  bindInput('select-layout-mode', (v) => (state.exportCfg.layoutMode = v));
  bindInput('export-photo-layout', (v) => (state.exportCfg.photoLayout = v));
  bindInput('export-drive-format', (v) => (state.exportCfg.driveFormat = v));
  bindInput('export-filename', (v) => (state.exportCfg.filename = v));
  bindInput('select-doc-font', (v) => {
    state.exportCfg.docFont = v;
    applyDocFont();
  });

  // Auto compose evaluation for active RHK
  document.getElementById('btn-auto-summary').addEventListener('click', () => {
    const r = getActiveRhk();
    if (!r) return;
    const qMeta = QUARTER_META[state.quarter];
    const photos = state.activities.filter((a) => a.rhkId === r.id);
    const cats = [...new Set(photos.map((a) => a.category))];
    const nextQuarter = state.quarter === 'I' ? 'II' : state.quarter === 'II' ? 'III' : state.quarter === 'III' ? 'IV' : 'I tahun berikutnya';

    r.ringkasan = `Seluruh rangkaian bukti dukung untuk ${r.code} ("${r.rhkPegawai}") pada periode ${qMeta.label} Tahun ${state.year} terdiri atas ${photos.length} foto dokumentasi (${cats.join(', ') || 'pelaksanaan tugas'}) yang telah dihimpun secara bertahap dan siap dinilai pada aplikasi e-Kinerja BKN.`;
    r.tindakLanjut = `Menindaklanjuti hasil evaluasi ${r.code} untuk meningkatkan kualitas pelaksanaan rencana aksi pada Triwulan ${nextQuarter}.`;
    scheduleSave();
    syncFormsFromState();
    renderPreview();
    showToast(`Evaluasi ${r.code} disusun otomatis.`, 'success');
  });

  // Backup & Restore Draft (.json)
  document.getElementById('btn-backup-draft').addEventListener('click', () => {
    const blob = createDraftBackupBlob(state);
    const fname = `Cadangan_Draf_SiLakin_TW_${state.quarter}_${state.year}.json`;
    downloadBlob(blob, fname);
    showToast(`Cadangan draf diunduh (${fname}).`, 'success');
  });

  document.getElementById('restore-draft-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const restored = await parseDraftBackupFile(file);
      state = hydrateState(restored);
      await scheduleSave(true);
      refreshAllViews();
      showToast('Cadangan draf berhasil dimuat kembali!', 'success');
    } catch (err) {
      showToast(err.message || 'Gagal memuat file cadangan.', 'error');
    }
    e.target.value = '';
  });

  // Zoom controls
  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    zoomLevel = Math.max(0.45, Number((zoomLevel - 0.1).toFixed(2)));
    updateZoom();
  });
  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    zoomLevel = Math.min(1.25, Number((zoomLevel + 0.1).toFixed(2)));
    updateZoom();
  });

  // Exports
  document.getElementById('btn-download-docx').addEventListener('click', () => downloadDocxForRhk());
  document.getElementById('btn-preview-docx').addEventListener('click', () => downloadDocxForRhk());
  document.getElementById('btn-result-download-docx').addEventListener('click', () => {
    if (lastGeneratedDocxBlob) {
      downloadBlob(lastGeneratedDocxBlob, `${cleanFilenameForExport()}.docx`);
    } else {
      downloadDocxForRhk();
    }
  });

  const printHandler = () => window.print();
  document.getElementById('btn-print-pdf').addEventListener('click', printHandler);
  document.getElementById('btn-preview-print').addEventListener('click', printHandler);

  document.getElementById('btn-download-md').addEventListener('click', () => {
    const md = renderMarkdownReport(state);
    downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${cleanFilenameForExport()}.md`);
    showToast('Dokumen Markdown (.md) berhasil diunduh.', 'success');
  });

  // Finalize & Upload Active RHK
  document.getElementById('btn-generate-upload').addEventListener('click', () => finalizeAndUploadSingleRhk(getActiveRhk()?.id));
  document.getElementById('btn-generate-upload-bottom').addEventListener('click', () => finalizeAndUploadSingleRhk(getActiveRhk()?.id));

  // Batch Finalize ALL RHKs
  document.getElementById('btn-batch-finalize-all').addEventListener('click', finalizeAndUploadAllRhks);

  // Modals
  document.getElementById('btn-open-drive').addEventListener('click', () => openModal('modal-drive'));
  document.getElementById('btn-open-ai').addEventListener('click', () => openModal('modal-ai'));
  document.getElementById('analysis-engine-badge').addEventListener('click', () => openModal('modal-ai'));
  document.getElementById('btn-open-template').addEventListener('click', () => openModal('modal-template'));

  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.hidden = true;
    });
  });

  // Google Drive Connect
  document.getElementById('btn-drive-connect-action').addEventListener('click', async () => {
    const clientId = document.getElementById('gdrive-client-id').value.trim();
    const folderName = document.getElementById('gdrive-folder-name').value.trim() || 'Laporan e-Kinerja ASN';
    const shareAnyone = document.getElementById('gdrive-share-anyone').checked;
    state.gdrive = { clientId, folderName, shareAnyone };
    scheduleSave();
    renderDriveTreePreview();

    const msgEl = document.getElementById('drive-connect-msg');
    msgEl.hidden = false;
    msgEl.classList.remove('error');
    msgEl.textContent = 'Membuka otorisasi akun Google...';

    try {
      await driveClient.connect(clientId);
      msgEl.textContent = 'Berhasil terhubung! Folder per RHK akan dibuat otomatis saat finalisasi.';
      updateDriveIndicators();
      showToast('Google Drive berhasil terhubung.', 'success');
    } catch (err) {
      msgEl.classList.add('error');
      msgEl.textContent = err.message || 'Gagal menghubungkan ke Google Drive.';
    }
  });

  document.getElementById('btn-drive-disconnect').addEventListener('click', () => {
    driveClient.disconnect();
    updateDriveIndicators();
    showToast('Koneksi Google Drive diputus.');
  });

  document.getElementById('btn-upload-connect-now').addEventListener('click', () => {
    closeModal('modal-upload');
    openModal('modal-drive');
  });

  document.getElementById('btn-copy-drive-link').addEventListener('click', async () => {
    const urlInput = document.getElementById('upload-result-url');
    try {
      await navigator.clipboard.writeText(urlInput.value);
      showToast('Tautan Google Drive disalin! Siap ditempel ke e-Kinerja BKN.', 'success');
    } catch {
      urlInput.select();
      document.execCommand('copy');
      showToast('Tautan disalin.', 'success');
    }
  });

  // AI Settings
  document.getElementById('btn-save-ai').addEventListener('click', () => {
    state.aiSettings.geminiApiKey = document.getElementById('ai-gemini-key').value.trim();
    state.aiSettings.model = document.getElementById('ai-gemini-model').value;
    state.aiSettings.defaultTone = document.getElementById('ai-default-tone').value;
    scheduleSave();
    updateAiIndicators();
    closeModal('modal-ai');
    showToast('Pengaturan deskripsi otomatis disimpan.', 'success');
  });

  document.getElementById('btn-clear-ai-key').addEventListener('click', () => {
    state.aiSettings.geminiApiKey = '';
    document.getElementById('ai-gemini-key').value = '';
    scheduleSave();
    updateAiIndicators();
    showToast('API key dihapus. Kembali ke mode Analisis Lokal.');
  });

  // Template modal
  document.getElementById('btn-copy-template').addEventListener('click', async () => {
    await navigator.clipboard.writeText(RAW_TEMPLATE_MARKDOWN);
    showToast('Template disalin ke clipboard.', 'success');
  });
  document.getElementById('btn-download-template-modal').addEventListener('click', () => {
    downloadBlob(
      new Blob([RAW_TEMPLATE_MARKDOWN], { type: 'text/markdown;charset=utf-8' }),
      'TEMPLATE_LAPORAN_TRIWULAN_EKINERJA_PER_RHK.md'
    );
  });
}

function bindInput(id, setter) {
  const el = document.getElementById(id);
  if (!el) return;
  const evt = el.tagName === 'SELECT' || el.type === 'date' ? 'change' : 'input';
  el.addEventListener(evt, () => {
    setter(el.value);
    scheduleSave();
    renderDriveTreePreview();
    renderPreview();
  });
}

function switchTab(tabName) {
  document.querySelectorAll('.step-tab').forEach((t) => {
    const active = t.dataset.tab === tabName;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-pane').forEach((p) => {
    p.classList.toggle('active', p.id === `pane-${tabName}`);
  });
}

// ============================================================
// SYNC FORMS & CONTEXT BARS
// ============================================================
function syncPeriodUI() {
  document.querySelectorAll('.quarter-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.quarter === state.quarter);
  });
  document.getElementById('select-year').value = String(state.year);
  syncScopeButtons();
}

function syncScopeButtons() {
  document.querySelectorAll('.scope-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scope === (state.previewScope || 'rhk'));
  });
}

function renderActiveRhkBar() {
  const sel = document.getElementById('active-rhk-switcher');
  const chip = document.getElementById('active-rhk-status-chip');
  const active = getActiveRhk();
  if (!sel || !active) return;

  sel.innerHTML = state.rhkList
    .map((r, i) => {
      const cnt = state.activities.filter((a) => a.rhkId === r.id).length;
      const label = `${r.code || `RHK-${i + 1}`} — ${r.rhkPegawai.slice(0, 38)}${r.rhkPegawai.length > 38 ? '…' : ''} (${cnt} foto)`;
      return `<option value="${escapeHtml(r.id)}" ${r.id === active.id ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    })
    .join('');

  if (chip) {
    const isFinal = active.status === 'finalized';
    chip.className = `rhk-status-chip ${isFinal ? 'final' : 'draft'}`;
    chip.textContent = isFinal ? 'Final' : 'Draf';
  }

  // Update contextual labels
  const dzLbl = document.getElementById('dropzone-target-label');
  if (dzLbl) dzLbl.textContent = `Tambah foto ke folder ${active.code}`;

  const evalCode = document.getElementById('eval-active-rhk-code');
  if (evalCode) evalCode.textContent = active.code;

  const btnLbl = document.getElementById('btn-finalize-single-label');
  if (btnLbl) btnLbl.textContent = `Finalisasi & Upload ${active.code} ke Drive`;
}

function syncLogoPreview() {
  const img = document.getElementById('logo-preview-img');
  const svg = document.getElementById('logo-placeholder-svg');
  const rmBtn = document.getElementById('btn-remove-logo');
  if (state.kop.logoDataUrl) {
    img.src = state.kop.logoDataUrl;
    img.hidden = false;
    svg.hidden = true;
    rmBtn.hidden = false;
  } else {
    img.hidden = true;
    svg.hidden = false;
    rmBtn.hidden = true;
  }
}

function syncFormsFromState() {
  syncLogoPreview();
  const active = getActiveRhk();
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val ?? '';
  };

  if (active) {
    document.getElementById('directed-rhk-code').textContent = active.code;
    document.getElementById('directed-rhk-title').textContent = active.rhkPegawai || '(Belum ada judul RHK)';
    setVal('rhk-custom-unit', active.customUnit);
    setVal('rhk-custom-nomor', active.customNomor || getRhkSuggestedNomor(active, state.quarter, state.year));
    setVal('rhk-custom-dasar', active.customDasar);
    setVal('text-ringkasan', active.ringkasan || state.narrative.ringkasan);
    setVal('text-kendala', active.kendala || state.narrative.kendala);
    setVal('text-tindak-lanjut', active.tindakLanjut || state.narrative.tindakLanjut);
  }

  setVal('kop-instansi', state.kop.instansi);
  setVal('kop-unit', state.kop.unit);
  setVal('kop-alamat', state.kop.alamat);
  setVal('kop-telepon', state.kop.telepon);
  setVal('kop-website', state.kop.website);

  setVal('peg-nama', state.pegawai.nama);
  setVal('peg-nip', state.pegawai.nip);
  setVal('peg-pangkat', state.pegawai.pangkat);
  setVal('peg-jabatan', state.pegawai.jabatan);
  setVal('peg-unit', state.pegawai.unit);

  setVal('atasan-nama', state.atasan.nama);
  setVal('atasan-nip', state.atasan.nip);
  setVal('atasan-pangkat', state.atasan.pangkat);
  setVal('atasan-jabatan', state.atasan.jabatan);

  setVal('meta-kota', state.meta.kota);
  setVal('meta-tanggal', state.meta.tanggal);
  setVal('select-predikat', state.narrative.predikat);

  setVal('select-layout-mode', state.exportCfg.layoutMode);
  setVal('export-photo-layout', state.exportCfg.photoLayout);
  setVal('export-drive-format', state.exportCfg.driveFormat);
  setVal('export-filename', state.exportCfg.filename);
  setVal('select-doc-font', state.exportCfg.docFont);

  setVal('ai-gemini-key', state.aiSettings.geminiApiKey);
  setVal('ai-gemini-model', state.aiSettings.model);
  setVal('ai-default-tone', state.aiSettings.defaultTone);

  setVal('gdrive-client-id', state.gdrive.clientId);
  setVal('gdrive-folder-name', state.gdrive.folderName);
  const shareCb = document.getElementById('gdrive-share-anyone');
  if (shareCb) shareCb.checked = !!state.gdrive.shareAnyone;

  applyDocFont();
}

function applyDocFont() {
  const paper = document.getElementById('live-document');
  if (!paper) return;
  paper.classList.toggle('font-serif', state.exportCfg.docFont !== 'sans');
  paper.classList.toggle('font-sans', state.exportCfg.docFont === 'sans');
}

function cleanFilenameForExport(customName = null) {
  return (customName || state.exportCfg.filename || `Laporan_TW_${state.quarter}_${state.year}`)
    .trim()
    .replace(/[^a-zA-Z0-9_\-.]+/g, '_');
}

function updateAiIndicators() {
  const hasKey = Boolean(state.aiSettings.geminiApiKey && state.aiSettings.geminiApiKey.trim().length > 10);
  const badge = document.getElementById('analysis-engine-text');
  const modalMode = document.getElementById('ai-modal-current-mode');
  const btnLbl = document.getElementById('ai-mode-label');

  if (hasKey) {
    badge.textContent = 'Gemini Vision Aktif';
    modalMode.textContent = `Gemini Vision AI (${state.aiSettings.model})`;
    btnLbl.textContent = 'AI Vision Aktif';
  } else {
    badge.textContent = 'Analisis Lokal Aktif';
    modalMode.textContent = 'Analisis Visual Lokal + EXIF (Gratis & Offline)';
    btnLbl.textContent = 'AI Deskripsi';
  }
}

function updateDriveIndicators() {
  const connected = driveClient.isConnected();
  const btn = document.getElementById('btn-open-drive');
  const lbl = document.getElementById('drive-btn-label');
  const accCard = document.getElementById('drive-account-card');

  btn.classList.toggle('connected', connected);
  if (connected) {
    lbl.textContent = 'Drive Terhubung';
    accCard.hidden = false;
    document.getElementById('drive-user-name').textContent = driveClient.user?.name || 'Akun Google Drive';
    document.getElementById('drive-user-email').textContent = driveClient.user?.email || 'Scope aman: drive.file';
    document.getElementById('drive-avatar').textContent = (driveClient.user?.name || 'G')[0].toUpperCase();
  } else {
    lbl.textContent = 'Hubungkan Drive';
    accCard.hidden = true;
  }
}

// ============================================================
// STEP 1: RHK LIST (FOLDER INDEX)
// ============================================================
function renderRhkList() {
  const listEl = document.getElementById('rhk-list');
  document.getElementById('count-rhk').textContent = String(state.rhkList.length);

  listEl.innerHTML = state.rhkList
    .map((r, i) => {
      const linkedCount = state.activities.filter((a) => a.rhkId === r.id).length;
      const isActive = r.id === state.activeRhkId;
      const isFinal = r.status === 'finalized';
      return `
      <div class="rhk-card ${isActive ? 'is-active' : ''}" data-rhk-id="${escapeHtml(r.id)}">
        <div class="rhk-card-head">
          <div class="rhk-badge-group">
            <input type="text" class="compact-input" style="width:78px;padding:3px 6px;font-weight:700;color:var(--primary);" data-rhk-field="code" data-ridx="${i}" value="${escapeHtml(r.code)}" aria-label="Kode folder RHK" />
            <span class="rhk-status-chip ${isFinal ? 'final' : 'draft'}">${isFinal ? 'Final' : 'Draf'}</span>
            <span class="linked-pill">${linkedCount} foto</span>
          </div>
          <div style="display:flex;gap:4px;align-items:center;">
            <select class="compact-input" style="width:auto;padding:3px 7px;font-size:11.5px;" data-rhk-field="jenis" data-ridx="${i}">
              <option value="Utama" ${r.jenis === 'Utama' ? 'selected' : ''}>Utama</option>
              <option value="Tambahan" ${r.jenis === 'Tambahan' ? 'selected' : ''}>Tambahan</option>
            </select>
            <button type="button" class="mini-btn danger" data-rhk-del="${i}" title="Hapus RHK">×</button>
          </div>
        </div>
        <div class="rhk-grid">
          <div class="rhk-full">
            <span class="micro-label">Judul / Rencana Hasil Kerja (RHK) Pegawai</span>
            <input type="text" class="compact-input title-input" data-rhk-field="rhkPegawai" data-ridx="${i}" value="${escapeHtml(r.rhkPegawai)}" />
          </div>
          <div class="rhk-full">
            <span class="micro-label">RHK Pimpinan yang Diintervensi</span>
            <input type="text" class="compact-input" data-rhk-field="rhkPimpinan" data-ridx="${i}" value="${escapeHtml(r.rhkPimpinan)}" />
          </div>
          <div>
            <span class="micro-label">Aspek</span>
            <select class="compact-input" data-rhk-field="aspek" data-ridx="${i}">
              <option value="Kuantitas" ${r.aspek === 'Kuantitas' ? 'selected' : ''}>Kuantitas</option>
              <option value="Kualitas" ${r.aspek === 'Kualitas' ? 'selected' : ''}>Kualitas</option>
              <option value="Waktu" ${r.aspek === 'Waktu' ? 'selected' : ''}>Waktu</option>
              <option value="Biaya" ${r.aspek === 'Biaya' ? 'selected' : ''}>Biaya</option>
            </select>
          </div>
          <div>
            <span class="micro-label">Capaian (%)</span>
            <input type="text" class="compact-input" data-rhk-field="capaian" data-ridx="${i}" value="${escapeHtml(r.capaian)}" />
          </div>
          <div class="rhk-full">
            <span class="micro-label">Indikator Kinerja Individu</span>
            <input type="text" class="compact-input" data-rhk-field="indikator" data-ridx="${i}" value="${escapeHtml(r.indikator)}" />
          </div>
          <div>
            <span class="micro-label">Target Triwulan</span>
            <input type="text" class="compact-input" data-rhk-field="target" data-ridx="${i}" value="${escapeHtml(r.target)}" />
          </div>
          <div>
            <span class="micro-label">Realisasi</span>
            <input type="text" class="compact-input" data-rhk-field="realisasi" data-ridx="${i}" value="${escapeHtml(r.realisasi)}" />
          </div>
        </div>
        <div class="rhk-card-footer">
          <span class="rhk-footer-meta">Folder Drive: <code>${escapeHtml(getRhkFolderName(r, i))}</code></span>
          <div class="rhk-footer-actions">
            ${isActive
              ? `<button type="button" class="btn-secondary-sm" data-rhk-open="${escapeHtml(r.id)}" data-goto="photos">+ Cicil Foto</button>`
              : `<button type="button" class="btn-secondary-sm" data-rhk-open="${escapeHtml(r.id)}">Pilih Folder</button>`}
          </div>
        </div>
      </div>`;
    })
    .join('');

  listEl.querySelectorAll('[data-rhk-field]').forEach((input) => {
    const evt = input.tagName === 'SELECT' ? 'change' : 'input';
    input.addEventListener(evt, () => {
      const idx = Number(input.dataset.ridx);
      const field = input.dataset.rhkField;
      state.rhkList[idx][field] = input.value;
      if (field === 'code' || field === 'rhkPegawai') {
        const r = state.rhkList[idx];
        if (r.id === state.activeRhkId) {
          state.exportCfg.filename = getRhkSuggestedFilename(r, state.quarter, state.year, state.pegawai.nama);
          document.getElementById('directed-rhk-code').textContent = r.code;
          document.getElementById('directed-rhk-title').textContent = r.rhkPegawai;
        }
        renderActiveRhkBar();
        renderFinalizeList();
        renderDriveTreePreview();
      }
      scheduleSave();
      renderPreview();
    });
  });

  listEl.querySelectorAll('[data-rhk-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectActiveRhk(btn.dataset.rhkOpen, btn.dataset.goto || null);
    });
  });

  listEl.querySelectorAll('[data-rhk-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.rhkList.length <= 1) {
        showToast('Minimal harus terdapat 1 RHK.', 'error');
        return;
      }
      const idx = Number(btn.dataset.rhkDel);
      const removed = state.rhkList[idx];
      state.rhkList.splice(idx, 1);
      // Re-assign orphaned photos safely to first remaining RHK
      state.activities.forEach((a) => {
        if (a.rhkId === removed.id) a.rhkId = state.rhkList[0].id;
      });
      if (state.activeRhkId === removed.id) {
        state.activeRhkId = state.rhkList[0].id;
      }
      scheduleSave();
      refreshAllViews();
      showToast(`Folder ${removed.code} dihapus.`);
    });
  });
}

// ============================================================
// STEP 3: DAILY PHOTO ACCUMULATION PER RHK
// ============================================================
function getVisibleActivities() {
  const active = getActiveRhk();
  const list = showAllPhotosInTab3 || !active
    ? state.activities
    : state.activities.filter((a) => a.rhkId === active.id);
  return list.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
}

async function handlePhotoFiles(files) {
  const active = getActiveRhk();
  const qMeta = QUARTER_META[state.quarter];
  const fallbackDate = new Date().toISOString().slice(0, 10);
  const effectiveDate = fallbackDate.startsWith(String(state.year))
    ? fallbackDate
    : qMeta.sampleDates(state.year)[1] || state.meta.tanggal;

  showToast(`Menganalisis ${files.length} foto untuk ${active.code}...`);
  for (const file of files) {
    try {
      const analyzed = await analyzeUploadedPhoto(file, {
        rhkList: [active], // Direct description context to active RHK!
        fallbackDate: effectiveDate,
        tone: state.aiSettings.defaultTone || 'lengkap',
        aiSettings: state.aiSettings,
        pegawaiJabatan: state.pegawai.jabatan,
      });
      analyzed.rhkId = active.id; // Strictly assign to active RHK folder
      state.activities.push(analyzed);
    } catch (err) {
      console.error('Gagal memproses foto:', file.name, err);
      showToast(`Gagal membaca foto ${file.name}.`, 'error');
    }
  }
  await scheduleSave(true);
  refreshAllViews();
  showToast(`${files.length} foto ditambahkan ke draf ${active.code} & tersimpan otomatis.`, 'success');
}

function renderActivities() {
  const listEl = document.getElementById('activity-list');
  const active = getActiveRhk();
  const visible = getVisibleActivities();
  const activeCount = active ? state.activities.filter((a) => a.rhkId === active.id).length : state.activities.length;
  const qMeta = QUARTER_META[state.quarter];

  document.getElementById('count-photos').textContent = String(state.activities.length);
  document.getElementById('photo-summary-text').textContent = showAllPhotosInTab3
    ? `${state.activities.length} Foto (Semua RHK)`
    : `${activeCount} Foto pada ${active?.code || 'RHK Aktif'}`;
  document.getElementById('photo-period-hint').textContent = `${qMeta.label} ${state.year} · Diurutkan kronologis`;

  if (!visible.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        <strong>Belum ada foto pada ${escapeHtml(active?.code || 'RHK ini')}</strong>
        <p>Tarik foto dokumentasi harian ke kotak di atas. Semua foto tersimpan otomatis di perangkat sehingga Anda bisa mencicil di lain hari.</p>
      </div>`;
    return;
  }

  const rhkOptions = (selectedId) =>
    state.rhkList
      .map(
        (r) =>
          `<option value="${escapeHtml(r.id)}" ${r.id === selectedId ? 'selected' : ''}>${escapeHtml(r.code)}: ${escapeHtml(
            r.rhkPegawai.slice(0, 42)
          )}${r.rhkPegawai.length > 42 ? '…' : ''}</option>`
      )
      .join('');

  const catOptions = (selectedCat) =>
    ACTIVITY_CATEGORIES.map(
      (c) => `<option value="${escapeHtml(c)}" ${c === selectedCat ? 'selected' : ''}>${escapeHtml(c)}</option>`
    ).join('');

  listEl.innerHTML = visible
    .map((act, i) => {
      const rhkOwner = state.rhkList.find((r) => r.id === act.rhkId);
      return `
      <article class="activity-card" data-id="${escapeHtml(act.id)}">
        <div class="activity-card-head">
          <div class="activity-code">
            <span>Lampiran ${i + 1}</span>
            <span class="category-tag">${escapeHtml(rhkOwner?.code || 'RHK')}</span>
            <span class="source-tag" title="${escapeHtml(act.exifMeta || '')}">${escapeHtml(act.source || 'Otomatis')}</span>
          </div>
          <div class="activity-card-actions">
            <button type="button" class="mini-btn" data-act="regen" data-aid="${escapeHtml(act.id)}" title="Deskripsikan ulang foto">↻</button>
            <button type="button" class="mini-btn danger" data-act="delete" data-aid="${escapeHtml(act.id)}" title="Hapus foto">×</button>
          </div>
        </div>
        <div class="activity-card-body">
          <div class="activity-top-row">
            <button type="button" class="photo-thumb-btn" data-act="zoom" data-aid="${escapeHtml(act.id)}" title="Perbesar foto">
              <img src="${act.imageDataUrl}" alt="${escapeHtml(act.title)}" />
            </button>
            <div class="activity-meta-fields">
              <input type="text" class="compact-input title-input" data-field="title" data-aid="${escapeHtml(act.id)}" value="${escapeHtml(act.title)}" placeholder="Judul kegiatan..." />
              <div class="meta-inline-pair">
                <input type="date" class="compact-input" data-field="date" data-aid="${escapeHtml(act.id)}" value="${escapeHtml(act.date)}" aria-label="Tanggal kegiatan" />
                <select class="compact-input" data-field="category" data-aid="${escapeHtml(act.id)}" aria-label="Kategori kegiatan">${catOptions(act.category)}</select>
              </div>
              <input type="text" class="compact-input" data-field="location" data-aid="${escapeHtml(act.id)}" value="${escapeHtml(act.location)}" placeholder="Lokasi / tempat kegiatan..." />
            </div>
          </div>

          <div>
            <div class="desc-label-row">
              <label>Deskripsi Otomatis (Bisa Diedit)</label>
              <div class="tone-chips">
                <button type="button" class="tone-chip ${act.tone === 'ringkas' ? 'active' : ''}" data-tone="ringkas" data-aid="${escapeHtml(act.id)}">Ringkas</button>
                <button type="button" class="tone-chip ${act.tone === 'lengkap' || !act.tone ? 'active' : ''}" data-tone="lengkap" data-aid="${escapeHtml(act.id)}">Lengkap</button>
                <button type="button" class="tone-chip ${act.tone === 'poin' ? 'active' : ''}" data-tone="poin" data-aid="${escapeHtml(act.id)}">Poin</button>
              </div>
            </div>
            <textarea class="desc-textarea" data-field="description" data-aid="${escapeHtml(act.id)}" rows="3">${escapeHtml(act.description)}</textarea>
          </div>

          <div class="activity-footer-grid">
            <div>
              <span class="micro-label">Folder RHK Tujuan</span>
              <select class="compact-input" data-field="rhkId" data-aid="${escapeHtml(act.id)}">${rhkOptions(act.rhkId)}</select>
            </div>
            <div>
              <span class="micro-label">Output / Hasil Kegiatan</span>
              <input type="text" class="compact-input" data-field="output" data-aid="${escapeHtml(act.id)}" value="${escapeHtml(act.output)}" placeholder="Contoh: 1 Dokumen Notulen" />
            </div>
          </div>
        </div>
      </article>`;
    })
    .join('');

  const findIdx = (aid) => state.activities.findIndex((a) => a.id === aid);

  listEl.querySelectorAll('[data-field]').forEach((input) => {
    const evt = input.tagName === 'SELECT' || input.type === 'date' ? 'change' : 'input';
    input.addEventListener(evt, () => {
      const idx = findIdx(input.dataset.aid);
      if (idx === -1) return;
      const field = input.dataset.field;
      state.activities[idx][field] = input.value;
      scheduleSave();
      if (field === 'rhkId' || field === 'date') {
        renderActiveRhkBar();
        renderRhkList();
        renderFinalizeList();
        renderActivities();
      }
      renderPreview();
    });
  });

  listEl.querySelectorAll('.tone-chip').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = findIdx(btn.dataset.aid);
      if (idx === -1) return;
      btn.textContent = '…';
      state.activities[idx] = await redescribeActivity(state.activities[idx], {
        rhkList: state.rhkList,
        tone: btn.dataset.tone,
        aiSettings: state.aiSettings,
        pegawaiJabatan: state.pegawai.jabatan,
      });
      scheduleSave();
      renderActivities();
      renderPreview();
    });
  });

  listEl.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const idx = findIdx(btn.dataset.aid);
      if (idx === -1) return;
      const act = state.activities[idx];
      if (btn.dataset.act === 'delete') {
        state.activities.splice(idx, 1);
        scheduleSave();
        refreshAllViews();
      } else if (btn.dataset.act === 'regen') {
        showToast('Membuat ulang deskripsi foto...');
        state.activities[idx] = await redescribeActivity(act, {
          rhkList: state.rhkList,
          tone: act.tone || state.aiSettings.defaultTone || 'lengkap',
          aiSettings: state.aiSettings,
          pegawaiJabatan: state.pegawai.jabatan,
        });
        scheduleSave();
        renderActivities();
        renderPreview();
      } else if (btn.dataset.act === 'zoom') {
        document.getElementById('lightbox-img').src = act.imageDataUrl;
        document.getElementById('lightbox-caption').textContent = `${act.title} — ${act.location || ''}`;
        openModal('modal-lightbox');
      }
    });
  });
}

// ============================================================
// STEP 4: FINALIZATION LIST & GOOGLE DRIVE TREE PREVIEW
// ============================================================
function renderFinalizeList() {
  const box = document.getElementById('rhk-finalize-list');
  if (!box) return;

  box.innerHTML = state.rhkList
    .map((r, idx) => {
      const count = state.activities.filter((a) => a.rhkId === r.id).length;
      const isFinal = r.status === 'finalized';
      const isActive = r.id === state.activeRhkId;
      return `
      <div class="rhk-fin-item ${isActive ? 'is-active' : ''}">
        <div class="rhk-fin-top">
          <div>
            <div class="rhk-fin-title">${escapeHtml(r.code)} — ${escapeHtml(r.rhkPegawai)}</div>
            <div class="rhk-fin-sub">${count} foto terkumpul · Folder: <code>${escapeHtml(getRhkFolderName(r, idx))}</code></div>
          </div>
          <span class="rhk-status-chip ${isFinal ? 'final' : 'draft'}">${isFinal ? 'Difinalisasi' : 'Draf Berjalan'}</span>
        </div>
        <div class="rhk-fin-actions">
          <button type="button" class="btn-secondary-sm" data-fin-select="${escapeHtml(r.id)}">Pratinjau</button>
          <button type="button" class="btn-secondary-sm" data-fin-docx="${escapeHtml(r.id)}">Unduh .docx</button>
          <button type="button" class="btn-primary btn-sm" data-fin-go="${escapeHtml(r.id)}">${isFinal ? 'Upload Ulang' : 'Akhiri & Finalisasi'}</button>
          ${isFinal ? `<button type="button" class="btn-text" data-fin-reopen="${escapeHtml(r.id)}">Buka Draf</button>` : ''}
          ${r.driveUrl ? `<a href="${escapeHtml(r.driveUrl)}" target="_blank" rel="noopener noreferrer" class="btn-text">Buka Link Drive ↗</a>` : ''}
        </div>
      </div>`;
    })
    .join('');

  box.querySelectorAll('[data-fin-select]').forEach((b) => {
    b.addEventListener('click', () => {
      state.previewScope = 'rhk';
      selectActiveRhk(b.dataset.finSelect);
    });
  });
  box.querySelectorAll('[data-fin-docx]').forEach((b) => {
    b.addEventListener('click', () => downloadDocxForRhk(b.dataset.finDocx));
  });
  box.querySelectorAll('[data-fin-go]').forEach((b) => {
    b.addEventListener('click', () => finalizeAndUploadSingleRhk(b.dataset.finGo));
  });
  box.querySelectorAll('[data-fin-reopen]').forEach((b) => {
    b.addEventListener('click', () => {
      const r = state.rhkList.find((x) => x.id === b.dataset.finReopen);
      if (!r) return;
      r.status = 'draft';
      scheduleSave(true);
      refreshAllViews();
      showToast(`${r.code} dibuka kembali sebagai Draf. Anda dapat menambah foto lagi.`);
    });
  });
}

function renderDriveTreePreview() {
  const el = document.getElementById('drive-tree-preview');
  if (!el) return;
  const root = state.gdrive.folderName || 'Laporan e-Kinerja ASN';
  const lines = [
    `${root}/`,
    `└── ${state.year}/`,
    `    └── Triwulan ${state.quarter}/`,
  ];
  state.rhkList.forEach((r, idx) => {
    const isLast = idx === state.rhkList.length - 1;
    const branch = isLast ? '└──' : '├──';
    const subIndent = isLast ? '    ' : '│   ';
    const fname = getRhkSuggestedFilename(r, state.quarter, state.year, state.pegawai.nama);
    const ext = state.exportCfg.driveFormat === 'gdoc' ? ' (Google Docs)' : '.docx';
    lines.push(`        ${branch} ${getRhkFolderName(r, idx)}/`);
    lines.push(`        ${subIndent}└── ${fname.slice(0, 40)}…${ext}`);
  });
  el.textContent = lines.join('\n');
}

// ============================================================
// LIVE A4 PREVIEW
// ============================================================
function renderPreview() {
  const el = document.getElementById('live-document');
  if (el) {
    el.innerHTML = renderDocumentHtml(state);
    requestAnimationFrame(updateZoom);
  }
}

// ============================================================
// FINALIZE & UPLOAD (SINGLE RHK & BATCH ALL RHK)
// ============================================================
async function downloadDocxForRhk(rhkId = null) {
  const targetScope = state.previewScope === 'all' && !rhkId ? 'all' : 'rhk';
  const targetRhk = rhkId ? state.rhkList.find((r) => r.id === rhkId) : getActiveRhk();
  const fname = targetScope === 'rhk' && targetRhk
    ? getRhkSuggestedFilename(targetRhk, state.quarter, state.year, state.pegawai.nama)
    : `Laporan_Gabungan_TW_${state.quarter}_${state.year}`;

  try {
    showToast(`Menyusun file .docx ${targetScope === 'rhk' && targetRhk ? targetRhk.code : 'Gabungan'}...`);
    const blob = await generateDocxBlob(state, targetScope, targetRhk?.id);
    lastGeneratedDocxBlob = blob;
    downloadBlob(blob, `${cleanFilenameForExport(fname)}.docx`);
    showToast(`Dokumen ${cleanFilenameForExport(fname)}.docx berhasil diunduh.`, 'success');
  } catch (err) {
    console.error(err);
    showToast('Gagal membuat dokumen .docx.', 'error');
  }
}

async function finalizeAndUploadSingleRhk(rhkId) {
  const rhk = state.rhkList.find((r) => r.id === rhkId) || getActiveRhk();
  if (!rhk) return;
  const rhkIdx = state.rhkList.findIndex((r) => r.id === rhk.id);
  state.activeRhkId = rhk.id;

  const modalTitle = document.getElementById('modal-upload-title');
  const modalSub = document.getElementById('modal-upload-subtitle');
  const resultBox = document.getElementById('upload-result-box');
  const batchBox = document.getElementById('batch-results-list');
  const fallbackNote = document.getElementById('upload-fallback-note');
  const connectNowBtn = document.getElementById('btn-upload-connect-now');
  const photoCount = state.activities.filter((a) => a.rhkId === rhk.id).length;

  modalTitle.textContent = `Finalisasi ${rhk.code}`;
  modalSub.textContent = `Mengompilasi 1 file utuh berisi ${photoCount} foto dokumentasi...`;
  resultBox.hidden = true;
  batchBox.hidden = true;
  fallbackNote.hidden = true;
  connectNowBtn.hidden = true;
  document.querySelectorAll('#upload-steps li').forEach((li) => (li.className = ''));
  setStepState('build', 'active');
  openModal('modal-upload');

  const fileName = cleanFilenameForExport(
    getRhkSuggestedFilename(rhk, state.quarter, state.year, state.pegawai.nama)
  );
  state.exportCfg.filename = fileName;

  let docxBlob = null;
  try {
    docxBlob = await generateDocxBlob(state, 'rhk', rhk.id);
    lastGeneratedDocxBlob = docxBlob;
    rhk.status = 'finalized';
    rhk.finalizedAt = new Date().toISOString();
    await scheduleSave(true);
    setStepState('build', 'done');
  } catch (err) {
    setStepState('build', 'error');
    modalSub.textContent = 'Gagal menyusun dokumen: ' + err.message;
    return;
  }

  if (!driveClient.isConnected()) {
    setStepState('folder', 'skipped');
    setStepState('upload', 'skipped');
    setStepState('share', 'skipped');

    downloadBlob(docxBlob, `${fileName}.docx`);
    modalTitle.textContent = `${rhk.code} Difinalisasi & Diunduh!`;
    modalSub.textContent = `1 file utuh (.docx) berisi ${photoCount} foto telah tersimpan ke perangkat Anda.`;
    fallbackNote.hidden = false;
    fallbackNote.innerHTML = `
      <strong>Ingin otomatis tersimpan ke folder Google Drive <code>${escapeHtml(getRhkFolderName(rhk, rhkIdx))}</code>?</strong><br>
      Klik <em>Hubungkan Google Drive</em> di bawah untuk memasukkan OAuth Client ID Anda, lalu klik <em>Upload Ulang</em> pada ${escapeHtml(rhk.code)}.
    `;
    connectNowBtn.hidden = false;
    refreshAllViews();
    showToast(`${rhk.code} difinalisasi & diunduh (${fileName}.docx)`, 'success');
    return;
  }

  // Upload straight into indexed per-RHK folder on Google Drive!
  try {
    const folderLabel = getRhkFolderName(rhk, rhkIdx);
    setStepState('folder', 'active');
    const folderId = await driveClient.ensureRhkFolder(
      state.gdrive.folderName || 'Laporan e-Kinerja ASN',
      state.year,
      state.quarter,
      folderLabel
    );
    setStepState('folder', 'done');

    setStepState('upload', 'active');
    const convertToGdoc = state.exportCfg.driveFormat === 'gdoc';
    const uploadBlob = convertToGdoc
      ? new Blob([await renderGoogleDocHtml(state, 'rhk', rhk.id)], { type: 'text/html;charset=utf-8' })
      : docxBlob;
    const uploaded = await driveClient.uploadReport({
      fileName,
      blob: uploadBlob,
      parentId: folderId,
      convertToGoogleDoc: convertToGdoc,
    });
    setStepState('upload', 'done');

    setStepState('share', 'active');
    if (state.gdrive.shareAnyone) {
      await driveClient.shareAnyoneCanView(uploaded.id);
    }
    setStepState('share', 'done');

    const viewUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
    rhk.driveUrl = viewUrl;
    rhk.driveFileId = uploaded.id;
    rhk.driveFolderName = folderLabel;
    await scheduleSave(true);

    modalTitle.textContent = `${rhk.code} Terupload ke Google Drive!`;
    modalSub.textContent = `Tersimpan di ${state.gdrive.folderName} / ${state.year} / Triwulan ${state.quarter} / ${folderLabel}`;
    resultBox.hidden = false;
    document.getElementById('upload-result-url').value = viewUrl;
    document.getElementById('upload-open-link').href = viewUrl;
    refreshAllViews();
    showToast(`${rhk.code} berhasil difinalisasi & diunggah ke Drive!`, 'success');
  } catch (err) {
    setStepState('upload', 'error');
    modalSub.textContent = 'Gagal mengunggah ke Drive: ' + err.message;
    downloadBlob(docxBlob, `${fileName}.docx`);
    fallbackNote.hidden = false;
    fallbackNote.innerHTML = `Salinan lokal <code>${escapeHtml(fileName)}.docx</code> tetap diunduh otomatis.`;
    refreshAllViews();
  }
}

async function finalizeAndUploadAllRhks() {
  const modalTitle = document.getElementById('modal-upload-title');
  const modalSub = document.getElementById('modal-upload-subtitle');
  const resultBox = document.getElementById('upload-result-box');
  const batchBox = document.getElementById('batch-results-list');
  const fallbackNote = document.getElementById('upload-fallback-note');
  const connectNowBtn = document.getElementById('btn-upload-connect-now');

  const connected = driveClient.isConnected();
  modalTitle.textContent = `Memproses Semua RHK (${state.rhkList.length} File Utuh)`;
  modalSub.textContent = connected
    ? 'Membuat & mengunggah 1 dokumen per RHK ke masing-masing subfolder Google Drive...'
    : 'Membuat & mengunduh 1 file .docx utuh untuk setiap RHK...';
  resultBox.hidden = true;
  batchBox.hidden = false;
  batchBox.innerHTML = '';
  fallbackNote.hidden = true;
  connectNowBtn.hidden = !connected ? false : true;
  document.querySelectorAll('#upload-steps li').forEach((li) => (li.className = ''));
  setStepState('build', 'active');
  openModal('modal-upload');

  const results = [];
  for (let i = 0; i < state.rhkList.length; i++) {
    const r = state.rhkList[i];
    const folderLabel = getRhkFolderName(r, i);
    const fileName = cleanFilenameForExport(
      getRhkSuggestedFilename(r, state.quarter, state.year, state.pegawai.nama)
    );
    const count = state.activities.filter((a) => a.rhkId === r.id).length;

    try {
      const docxBlob = await generateDocxBlob(state, 'rhk', r.id);
      r.status = 'finalized';
      r.finalizedAt = new Date().toISOString();

      if (connected) {
        setStepState('folder', 'active');
        const folderId = await driveClient.ensureRhkFolder(
          state.gdrive.folderName || 'Laporan e-Kinerja ASN',
          state.year,
          state.quarter,
          folderLabel
        );
        setStepState('upload', 'active');
        const convertToGdoc = state.exportCfg.driveFormat === 'gdoc';
        const uploadBlob = convertToGdoc
          ? new Blob([await renderGoogleDocHtml(state, 'rhk', r.id)], { type: 'text/html;charset=utf-8' })
          : docxBlob;
        const uploaded = await driveClient.uploadReport({
          fileName,
          blob: uploadBlob,
          parentId: folderId,
          convertToGoogleDoc: convertToGdoc,
        });
        if (state.gdrive.shareAnyone) {
          await driveClient.shareAnyoneCanView(uploaded.id);
        }
        r.driveUrl = uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`;
        r.driveFileId = uploaded.id;
        r.driveFolderName = folderLabel;
        results.push({ code: r.code, count, ok: true, url: r.driveUrl, fileName });
      } else {
        downloadBlob(docxBlob, `${fileName}.docx`);
        results.push({ code: r.code, count, ok: true, url: null, fileName });
      }
    } catch (err) {
      results.push({ code: r.code, count, ok: false, error: err.message });
    }

    batchBox.innerHTML = results
      .map(
        (res) => `
        <div class="batch-result-row">
          <span><strong>${escapeHtml(res.code)}</strong> · ${res.count} foto</span>
          ${res.ok
            ? res.url
              ? `<a href="${escapeHtml(res.url)}" target="_blank" rel="noopener noreferrer">Buka di Drive ↗</a>`
              : `<span style="color:var(--success);font-weight:600;">✓ Diunduh .docx</span>`
            : `<span style="color:var(--danger);">Gagal</span>`}
        </div>`
      )
      .join('');
  }

  setStepState('build', 'done');
  setStepState('folder', connected ? 'done' : 'skipped');
  setStepState('upload', connected ? 'done' : 'skipped');
  setStepState('share', connected ? 'done' : 'skipped');

  await scheduleSave(true);
  refreshAllViews();
  modalTitle.textContent = `Selesai! ${state.rhkList.length} RHK Difinalisasi`;
  modalSub.textContent = connected
    ? 'Setiap RHK tersimpan rapi sebagai 1 file utuh di foldernya masing-masing.'
    : 'Semua file .docx per RHK telah diunduh ke perangkat Anda.';
  if (!connected) {
    fallbackNote.hidden = false;
    fallbackNote.innerHTML = `Hubungkan Google Drive agar proses batch berikutnya otomatis masuk ke masing-masing subfolder <code>RHK-XX</code>.`;
  }
  showToast(`${state.rhkList.length} dokumen RHK selesai diproses.`, 'success');
}

function setStepState(stepName, status) {
  const li = document.querySelector(`#upload-steps li[data-step="${stepName}"]`);
  if (li) li.className = status;
}

// ============================================================
// HELPERS
// ============================================================
function openModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = false;
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.hidden = true;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 600);
}

function showToast(message, type = '') {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = message;
  stack.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity 0.2s ease';
    setTimeout(() => t.remove(), 220);
  }, 3400);
}
