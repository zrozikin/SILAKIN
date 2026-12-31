/**
 * docx-generator.js
 * Generator OpenXML (.docx) murni tanpa dependensi eksternal.
 * Mendukung kompilasi 1 file utuh per RHK maupun gabungan seluruh RHK dalam 1 Triwulan.
 */

import { formatIndonesianDate } from './default-data.js';
import { ensureDataUrl, resolveReportScope } from './document-renderer.js';

function xmlEsc(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function dataUrlToBytes(dataUrl) {
  const [header, b64] = dataUrl.split(',');
  const mime = (header.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const ext = mime.includes('png') ? 'png' : 'jpg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime, ext };
}

function getImageDimensions(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 800, h: img.naturalHeight || 600 });
    img.onerror = () => resolve({ w: 800, h: 600 });
    img.src = dataUrl;
  });
}

function runXml(text, opts = {}) {
  const { bold = false, italic = false, underline = false, size = 21, color = '111111', font = 'Times New Roman' } = opts;
  const rPr = [
    `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>`,
    bold ? '<w:b/>' : '',
    italic ? '<w:i/>' : '',
    underline ? '<w:u w:val="single"/>' : '',
    `<w:color w:val="${color}"/>`,
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
  ].join('');

  const lines = String(text ?? '').split('\n');
  const inner = lines
    .map((line, i) => `${i > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${xmlEsc(line)}</w:t>`)
    .join('');
  return `<w:r><w:rPr>${rPr}</w:rPr>${inner}</w:r>`;
}

function paraXml(content, opts = {}) {
  const {
    align = 'left',
    spaceBefore = 0,
    spaceAfter = 80,
    line = 260,
    borderBottom = '',
    keepNext = false,
  } = opts;

  const pBdr = borderBottom ? `<w:pBdr>${borderBottom}</w:pBdr>` : '';
  const kn = keepNext ? '<w:keepNext/>' : '';
  const runs = Array.isArray(content) ? content.join('') : content;
  return `<w:p><w:pPr><w:jc w:val="${align}"/><w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}" w:line="${line}" w:lineRule="auto"/>${pBdr}${kn}</w:pPr>${runs}</w:p>`;
}

function drawingXml(rId, imgIndex, cxEmu, cyEmu, name = 'Foto') {
  return `<w:r><w:drawing>
    <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
      <wp:extent cx="${cxEmu}" cy="${cyEmu}"/>
      <wp:docPr id="${imgIndex}" name="${xmlEsc(name)}"/>
      <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
          <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:nvPicPr>
              <pic:cNvPr id="${imgIndex}" name="${xmlEsc(name)}"/>
              <pic:cNvPicPr/>
            </pic:nvPicPr>
            <pic:blipFill>
              <a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
              <a:stretch><a:fillRect/></a:stretch>
            </pic:blipFill>
            <pic:spPr>
              <a:xfrm><a:off x="0" y="0"/><a:ext cx="${cxEmu}" cy="${cyEmu}"/></a:xfrm>
              <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
            </pic:spPr>
          </pic:pic>
        </a:graphicData>
      </a:graphic>
    </wp:inline>
  </w:drawing></w:r>`;
}

function tableCell(paragraphs, opts = {}) {
  const { widthDxa = 2000, shade = '', vAlign = 'top', pad = 80, borders = true, span = 1 } = opts;
  const gridSpan = span > 1 ? `<w:gridSpan w:val="${span}"/>` : '';
  const shd = shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : '';
  const bdr = borders
    ? `<w:tcBorders><w:top w:val="single" w:sz="4" w:color="333333"/><w:left w:val="single" w:sz="4" w:color="333333"/><w:bottom w:val="single" w:sz="4" w:color="333333"/><w:right w:val="single" w:sz="4" w:color="333333"/></w:tcBorders>`
    : `<w:tcBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/></w:tcBorders>`;
  return `<w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/>${gridSpan}${shd}${bdr}<w:vAlign w:val="${vAlign}"/><w:tcMar><w:top w:w="${pad}" w:type="dxa"/><w:bottom w:w="${pad}" w:type="dxa"/><w:left w:w="${pad + 20}" w:type="dxa"/><w:right w:w="${pad + 20}" w:type="dxa"/></w:tcMar></w:tcPr>${paragraphs}</w:tc>`;
}

function makeTable(rowsXml, totalWidth = 9638, borders = true) {
  const tblBorders = borders
    ? `<w:tblBorders><w:top w:val="single" w:sz="4" w:color="333333"/><w:left w:val="single" w:sz="4" w:color="333333"/><w:bottom w:val="single" w:sz="4" w:color="333333"/><w:right w:val="single" w:sz="4" w:color="333333"/><w:insideH w:val="single" w:sz="4" w:color="333333"/><w:insideV w:val="single" w:sz="4" w:color="333333"/></w:tblBorders>`
    : `<w:tblBorders><w:top w:val="none"/><w:left w:val="none"/><w:bottom w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/></w:tblBorders>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/>${tblBorders}<w:tblLayout w:type="fixed"/></w:tblPr>${rowsXml}</w:tbl>`;
}

function sectionHeading(text, font) {
  return paraXml(runXml(text.toUpperCase(), { bold: true, size: 22, font }), {
    spaceBefore: 220,
    spaceAfter: 90,
    keepNext: true,
    borderBottom: '<w:bottom w:val="single" w:sz="6" w:space="2" w:color="888888"/>',
  });
}

/**
 * Generates .docx Blob scoped either to a single RHK ('rhk') or all RHKs ('all')
 */
export async function generateDocxBlob(state, overrideScope = null, overrideRhkId = null) {
  const scoped = resolveReportScope(state, overrideScope, overrideRhkId);
  const { qMeta, isSingle, activeRhk, targetRhks, activities, nomor, unitSub, dasarLines, ringkasan, kendala, tindakLanjut } = scoped;
  const font = state.exportCfg.docFont === 'sans' ? 'Arial' : 'Times New Roman';
  const isRingkas = state.exportCfg.layoutMode === 'ringkas';
  const mediaFiles = [];
  const rels = [];
  let relCounter = 2;

  const registerImage = async (src, label) => {
    const dataUrl = await ensureDataUrl(src);
    if (!dataUrl || !dataUrl.startsWith('data:image')) return null;
    const { bytes, ext } = dataUrlToBytes(dataUrl);
    const dim = await getImageDimensions(dataUrl);
    const rId = `rId${relCounter++}`;
    const filename = `image${mediaFiles.length + 1}.${ext}`;
    mediaFiles.push({ path: `word/media/${filename}`, bytes, ext });
    rels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`);
    return { rId, id: mediaFiles.length, dim, name: label };
  };

  const parts = [];

  // 1. KOP SURAT
  const logoMedia = state.kop.logoDataUrl ? await registerImage(state.kop.logoDataUrl, 'Logo Instansi') : null;
  const kopTextParas = [
    paraXml(runXml((state.kop.instansi || '').toUpperCase(), { bold: true, size: 24, font }), { align: 'center', spaceAfter: 20, line: 230 }),
    paraXml(runXml((state.kop.unit || '').toUpperCase(), { bold: true, size: 28, font }), { align: 'center', spaceAfter: 20, line: 240 }),
    unitSub ? paraXml(runXml(unitSub, { bold: true, size: 21, color: '222222', font }), { align: 'center', spaceAfter: 25, line: 220 }) : '',
    paraXml(runXml(`${state.kop.alamat || ''}\n${state.kop.telepon || ''}${state.kop.website ? ' | Laman: ' + state.kop.website : ''}`, { size: 17, color: '333333', font }), { align: 'center', spaceAfter: 0, line: 210 }),
  ].join('');

  if (logoMedia) {
    const logoSizeEmu = Math.round(0.75 * 914400);
    const kopRow = `<w:tr>${tableCell(paraXml(drawingXml(logoMedia.rId, logoMedia.id, logoSizeEmu, logoSizeEmu, logoMedia.name), { align: 'center', spaceAfter: 0 }), { widthDxa: 1400, borders: false, vAlign: 'center', pad: 40 })}${tableCell(kopTextParas, { widthDxa: 8238, borders: false, vAlign: 'center', pad: 40 })}</w:tr>`;
    parts.push(makeTable(kopRow, 9638, false));
  } else {
    parts.push(kopTextParas);
  }
  parts.push(paraXml('', { spaceBefore: 0, spaceAfter: 160, line: 100, borderBottom: '<w:bottom w:val="double" w:sz="12" w:space="1" w:color="111111"/>' }));

  // 2. TITLE BLOCK
  const mainTitle = isSingle
    ? `LAPORAN BUKTI DUKUNG KINERJA ${qMeta.label.toUpperCase()} TAHUN ${state.year}`
    : `LAPORAN REKAPITULASI KINERJA ${qMeta.label.toUpperCase()} TAHUN ${state.year}`;
  const subTitle = isSingle
    ? `[${activeRhk.code}] ${activeRhk.rhkPegawai}`
    : 'Gabungan Seluruh Rencana Hasil Kerja (RHK) — Aplikasi e-Kinerja BKN';

  parts.push(paraXml(runXml(mainTitle, { bold: true, underline: true, size: 25, font }), { align: 'center', spaceBefore: 60, spaceAfter: 40 }));
  parts.push(paraXml(runXml(subTitle, { italic: true, bold: isSingle, size: 19, color: '222222', font }), { align: 'center', spaceAfter: 25 }));
  parts.push(paraXml(runXml(`Nomor: ${nomor}`, { bold: true, size: 19, font }), { align: 'center', spaceAfter: 140 }));

  // 3. IDENTITAS PEGAWAI & PEJABAT PENILAI
  parts.push(sectionHeading('I. Identitas Pegawai dan Pejabat Penilai Kinerja', font));
  parts.push(paraXml([
    runXml('Periode Penilaian: ', { bold: true, size: 19, font }),
    runXml(`${qMeta.label} (${qMeta.rangeText(state.year)})`, { size: 19, font }),
  ], { spaceAfter: 80 }));

  const idBoxContent = (heading, lines) =>
    [
      paraXml(runXml(heading, { bold: true, size: 18, font }), { spaceAfter: 50, borderBottom: '<w:bottom w:val="single" w:sz="4" w:space="2" w:color="CCCCCC"/>' }),
      ...lines.map(([k, v, isBold]) =>
        paraXml([
          runXml(`${k}: `, { size: 18, color: '333333', font }),
          runXml(v || '-', { size: 18, bold: !!isBold, font }),
        ], { spaceAfter: 22, line: 220 })
      ),
    ].join('');

  const idRow = `<w:tr>${tableCell(
    idBoxContent('A. PEGAWAI YANG DINILAI', [
      ['Nama', state.pegawai.nama, true],
      ['NIP', state.pegawai.nip],
      ['Pangkat / Gol.', state.pegawai.pangkat],
      ['Jabatan', state.pegawai.jabatan],
      ['Unit Kerja', unitSub || state.pegawai.unit],
    ]),
    { widthDxa: 4819, pad: 90 }
  )}${tableCell(
    idBoxContent('B. PEJABAT PENILAI KINERJA', [
      ['Nama', state.atasan.nama, true],
      ['NIP', state.atasan.nip],
      ['Pangkat / Gol.', state.atasan.pangkat],
      ['Jabatan', state.atasan.jabatan],
      ['Unit Kerja', state.pegawai.unit],
    ]),
    { widthDxa: 4819, pad: 90 }
  )}</w:tr>`;
  parts.push(makeTable(idRow, 9638, true));

  // 4. DASAR HUKUM & TUJUAN
  if (!isRingkas) {
    parts.push(sectionHeading('II. Dasar Hukum, Maksud, dan Tujuan', font));
    parts.push(paraXml(runXml('A. Dasar Pelaporan', { bold: true, size: 19, font }), { spaceAfter: 40 }));
    dasarLines.forEach((line, idx) => {
      parts.push(paraXml(runXml(`${idx + 1}. ${line}`, { size: 19, font }), { spaceAfter: 28, line: 240 }));
    });
    parts.push(paraXml(runXml('B. Maksud dan Tujuan', { bold: true, size: 19, font }), { spaceBefore: 60, spaceAfter: 30 }));
    parts.push(paraXml(runXml(state.narrative.tujuan || '', { size: 19, font }), { align: 'both', spaceAfter: 80, line: 245 }));
  }

  const secRhk = isRingkas ? 'II' : 'III';
  const secPhoto = isRingkas ? 'III' : 'IV';
  const secEval = isRingkas ? 'IV' : 'V';
  const secSign = isRingkas ? 'V' : 'VI';

  // 5. TABEL CAPAIAN RHK
  parts.push(sectionHeading(`${secRhk}. ${isSingle ? 'Rincian Capaian Rencana Hasil Kerja (RHK)' : 'Rekapitulasi Capaian Seluruh RHK'}`, font));
  const colWidths = [740, 680, 1680, 1680, 760, 1580, 780, 1080, 658]; // sum = 9638
  const headers = ['Kode', 'Jenis', 'RHK Pimpinan', 'RHK Pegawai', 'Aspek', 'Indikator', 'Target', 'Realisasi', 'Capaian'];
  const headerRow = `<w:tr>${headers
    .map((h, i) => tableCell(paraXml(runXml(h, { bold: true, size: 15, font }), { align: 'center', spaceAfter: 0, line: 200 }), { widthDxa: colWidths[i], shade: 'EFEFEF', vAlign: 'center', pad: 55 }))
    .join('')}</w:tr>`;

  const dataRows = targetRhks
    .map((r, idx) => {
      const linked = activities
        .map((a, ai) => (a.rhkId === r.id ? ai + 1 : null))
        .filter(Boolean);
      const realText = linked.length ? `${r.realisasi}\n(Foto ${linked.join(', ')})` : `${r.realisasi}\n(0 foto)`;
      const vals = [r.code || `RHK-${String(idx + 1).padStart(2, '0')}`, r.jenis, r.rhkPimpinan, r.rhkPegawai, r.aspek, r.indikator, r.target, realText, r.capaian];
      const aligns = ['center', 'center', 'left', 'left', 'center', 'left', 'center', 'left', 'center'];
      return `<w:tr>${vals
        .map((v, ci) =>
          tableCell(paraXml(runXml(v || '-', { size: 15, bold: ci === 0 || ci === 8, font }), { align: aligns[ci], spaceAfter: 0, line: 195 }), {
            widthDxa: colWidths[ci],
            pad: 50,
          })
        )
        .join('')}</w:tr>`;
    })
    .join('');

  parts.push(makeTable(headerRow + dataRows, 9638, true));

  // 6. LAMPIRAN FOTO DOKUMENTASI
  parts.push(sectionHeading(`${secPhoto}. Rincian Pelaksanaan Kegiatan dan Dokumentasi Foto (${activities.length} Lampiran)`, font));
  if (activities.length === 0) {
    parts.push(paraXml(runXml('Belum ada foto dokumentasi kegiatan yang dilampirkan pada dokumen ini.', { italic: true, size: 19, color: '555555', font }), { spaceAfter: 80 }));
  } else {
    for (let i = 0; i < activities.length; i++) {
      const act = activities[i];
      const media = await registerImage(act.imageDataUrl, `Lampiran Foto ${i + 1}`);
      const rhkObj = state.rhkList.find((r) => r.id === act.rhkId);
      const rhkText = rhkObj ? `[${rhkObj.code}] ${rhkObj.rhkPegawai}` : '-';

      const maxWidthInches = 2.65;
      let cxEmu = Math.round(maxWidthInches * 914400);
      let cyEmu = Math.round(maxWidthInches * 0.75 * 914400);
      if (media?.dim) {
        const ratio = media.dim.h / Math.max(1, media.dim.w);
        cyEmu = Math.round(cxEmu * Math.min(1.15, Math.max(0.56, ratio)));
      }

      const photoHeader = `<w:tr>${tableCell(
        paraXml([
          runXml(`LAMPIRAN FOTO ${i + 1} — ${(act.title || '').toUpperCase()}`, { bold: true, size: 17, font }),
          runXml(`   [${act.category || 'Kedinasan'}]`, { italic: true, size: 16, color: '444444', font }),
        ], { spaceAfter: 0, line: 200 }),
        { widthDxa: 9638, shade: 'EFEFEF', span: 2, pad: 65 }
      )}</w:tr>`;

      const imgCellParas = media
        ? [
            paraXml(drawingXml(media.rId, media.id, cxEmu, cyEmu, media.name), { align: 'center', spaceAfter: 35, line: 100 }),
            paraXml(runXml(`Gambar ${i + 1}. Dokumentasi ${formatIndonesianDate(act.date)}`, { italic: true, size: 15, color: '444444', font }), { align: 'center', spaceAfter: 0, line: 180 }),
          ].join('')
        : paraXml(runXml('[Foto tidak tersedia]', { italic: true, size: 16, font }), { align: 'center' });

      const detailParas = [
        paraXml([runXml('Tanggal: ', { bold: true, size: 17, font }), runXml(formatIndonesianDate(act.date, true), { size: 17, font })], { spaceAfter: 25, line: 210 }),
        paraXml([runXml('Lokasi: ', { bold: true, size: 17, font }), runXml(act.location || '-', { size: 17, font })], { spaceAfter: 25, line: 210 }),
        paraXml([runXml('RHK Terkait: ', { bold: true, size: 17, font }), runXml(rhkText, { size: 17, font })], { spaceAfter: 25, line: 210 }),
        paraXml([runXml('Output / Hasil: ', { bold: true, size: 17, font }), runXml(act.output || '-', { size: 17, font })], { spaceAfter: 50, line: 210, borderBottom: '<w:bottom w:val="dotted" w:sz="4" w:space="2" w:color="999999"/>' }),
        paraXml([runXml('Uraian Kegiatan: ', { bold: true, size: 17, font }), runXml(act.description || '-', { size: 17, font })], { align: 'both', spaceAfter: 0, line: 225 }),
      ].join('');

      const photoBody = `<w:tr>${tableCell(imgCellParas, { widthDxa: 4050, pad: 80, vAlign: 'top' })}${tableCell(detailParas, { widthDxa: 5588, pad: 85, vAlign: 'top' })}</w:tr>`;
      parts.push(makeTable(photoHeader + photoBody, 9638, true));
      parts.push(paraXml('', { spaceAfter: 90, line: 100 }));
    }
  }

  // 7. EVALUASI & TINDAK LANJUT
  parts.push(sectionHeading(`${secEval}. Evaluasi, Kendala, dan Rencana Tindak Lanjut`, font));
  parts.push(paraXml([runXml('1. Ringkasan Capaian Kinerja: ', { bold: true, size: 19, font }), runXml(ringkasan || '-', { size: 19, font })], { align: 'both', spaceAfter: 50, line: 240 }));
  parts.push(paraXml([runXml('2. Kendala / Hambatan: ', { bold: true, size: 19, font }), runXml(kendala || '-', { size: 19, font })], { align: 'both', spaceAfter: 50, line: 240 }));
  parts.push(paraXml([runXml('3. Rencana Tindak Lanjut: ', { bold: true, size: 19, font }), runXml(tindakLanjut || '-', { size: 19, font })], { align: 'both', spaceAfter: 100, line: 240 }));

  // 8. PENUTUP & PENGESAHAN
  parts.push(sectionHeading(`${secSign}. Penutup dan Lembar Pengesahan`, font));
  parts.push(
    paraXml(
      runXml(
        `Demikian ${isSingle ? `Laporan Bukti Dukung Kinerja ${activeRhk.code}` : 'Laporan Rekapitulasi Kinerja'} ${qMeta.label} Tahun ${state.year} ini disusun dengan sebenar-benarnya untuk dipergunakan sebagaimana mestinya sebagai bukti dukung capaian kinerja pada Aplikasi e-Kinerja BKN.`,
        { size: 19, font }
      ),
      { align: 'both', spaceAfter: 90, line: 240 }
    )
  );

  const pred = state.narrative.predikat || '';
  const chk = (lbl) => (pred === lbl ? '[X]' : '[ ]');
  parts.push(
    makeTable(
      `<w:tr>${tableCell(
        paraXml([
          runXml('Catatan / Umpan Balik Berkelanjutan Pejabat Penilai Kinerja:', { bold: true, size: 18, font }),
          runXml(`\nPredikat Hasil Kerja: ${chk('Di Atas Ekspektasi')} Di Atas Ekspektasi   ${chk('Sesuai Ekspektasi')} Sesuai Ekspektasi   ${chk('Di Bawah Ekspektasi')} Di Bawah Ekspektasi`, { size: 18, font }),
          runXml('\nCatatan Pimpinan: ........................................................................................................', { size: 17, color: '555555', font }),
        ], { spaceAfter: 0, line: 240 }),
        { widthDxa: 9638, pad: 90 }
      )}</w:tr>`,
      9638,
      true
    )
  );

  parts.push(paraXml('', { spaceAfter: 120, line: 100 }));

  const signRow = `<w:tr>${tableCell(
    [
      paraXml(runXml('Mengetahui,', { size: 19, font }), { align: 'center', spaceAfter: 15 }),
      paraXml(runXml('Pejabat Penilai Kinerja', { bold: true, size: 19, font }), { align: 'center', spaceAfter: 480 }),
      paraXml(runXml(state.atasan.nama || '____________________', { bold: true, underline: true, size: 19, font }), { align: 'center', spaceAfter: 15 }),
      paraXml(runXml(`NIP. ${state.atasan.nip || '-'}`, { size: 18, font }), { align: 'center', spaceAfter: 0 }),
    ].join(''),
    { widthDxa: 4819, borders: false, pad: 60 }
  )}${tableCell(
    [
      paraXml(runXml(`${state.meta.kota || '................'}, ${formatIndonesianDate(state.meta.tanggal)}`, { size: 19, font }), { align: 'center', spaceAfter: 15 }),
      paraXml(runXml('Pegawai yang Dinilai', { bold: true, size: 19, font }), { align: 'center', spaceAfter: 480 }),
      paraXml(runXml(state.pegawai.nama || '____________________', { bold: true, underline: true, size: 19, font }), { align: 'center', spaceAfter: 15 }),
      paraXml(runXml(`NIP. ${state.pegawai.nip || '-'}`, { size: 18, font }), { align: 'center', spaceAfter: 0 }),
    ].join(''),
    { widthDxa: 4819, borders: false, pad: 60 }
  )}</w:tr>`;
  parts.push(makeTable(signRow, 9638, false));

  const sectPr = `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1134" w:bottom="1000" w:left="1134" w:header="500" w:footer="500"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>${parts.join('')}${sectPr}</w:body>
</w:document>`;

  const hasPng = mediaFiles.some((m) => m.ext === 'png');
  const hasJpg = mediaFiles.some((m) => m.ext === 'jpg');
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${hasJpg ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : ''}
  ${hasPng ? '<Default Extension="png" ContentType="image/png"/>' : ''}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  ${rels.join('')}
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/><w:sz w:val="20"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
</w:styles>`;

  const enc = new TextEncoder();
  const entries = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    ...mediaFiles.map((m) => ({ name: m.path, data: m.bytes })),
  ];

  const zipBytes = buildZipStore(entries);
  return new Blob([zipBytes], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipStore(files) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + size;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}
