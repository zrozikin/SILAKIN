/**
 * gdrive.js
 * Integrasi Google Drive API v3 resmi di sisi klien menggunakan
 * Google Identity Services (OAuth 2.0) dengan scope aman: drive.file
 */

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,mimeType';

class GoogleDriveClient {
  constructor() {
    this.accessToken = null;
    this.expiresAt = 0;
    this.user = null;
    this.tokenClient = null;
  }

  isConnected() {
    return Boolean(this.accessToken && Date.now() < this.expiresAt - 10000);
  }

  async connect(clientId) {
    const cleanId = (clientId || '').trim();
    if (!cleanId) {
      throw new Error('Masukkan Google OAuth 2.0 Client ID terlebih dahulu.');
    }
    if (!window.google?.accounts?.oauth2) {
      throw new Error('Library Google Identity Services belum selesai dimuat. Periksa koneksi internet Anda lalu coba lagi.');
    }

    const tokenResp = await new Promise((resolve, reject) => {
      this.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cleanId,
        scope: `${DRIVE_SCOPE} https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile`,
        callback: (resp) => {
          if (resp.error) {
            reject(new Error(resp.error_description || resp.error));
          } else {
            resolve(resp);
          }
        },
        error_callback: (err) => {
          reject(new Error(err?.message || 'Otorisasi Google dibatalkan atau gagal.'));
        },
      });
      this.tokenClient.requestAccessToken({ prompt: 'consent' });
    });

    this.accessToken = tokenResp.access_token;
    this.expiresAt = Date.now() + (Number(tokenResp.expires_in) || 3500) * 1000;

    // Fetch basic profile info for display
    try {
      const profileResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (profileResp.ok) {
        this.user = await profileResp.json();
      }
    } catch {
      this.user = { name: 'Akun Google Terhubung', email: '' };
    }

    return this.user;
  }

  disconnect() {
    if (this.accessToken && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken);
      } catch {
        // Ignore revoke errors
      }
    }
    this.accessToken = null;
    this.expiresAt = 0;
    this.user = null;
  }

  async ensureFolder(name, parentId = null) {
    const escapedName = name.replace(/'/g, "\\'");
    const parentQuery = parentId ? ` and '${parentId}' in parents` : " and 'root' in parents";
    const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapedName}' and trashed = false${parentQuery}`;
    const searchUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`;

    const res = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) throw new Error(`Gagal mencari folder Drive (HTTP ${res.status}).`);
    const data = await res.json();
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }

    const meta = {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    };
    const createRes = await fetch(DRIVE_FILES_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(meta),
    });
    if (!createRes.ok) throw new Error(`Gagal membuat folder "${name}" (HTTP ${createRes.status}).`);
    const created = await createRes.json();
    return created.id;
  }

  /**
   * Ensures nested folder: [rootFolder] / [year] / Triwulan [I/II/III/IV]
   */
  async ensureQuarterlyFolder(rootName, year, quarterRoman) {
    const rootId = await this.ensureFolder(rootName || 'Laporan e-Kinerja ASN');
    const yearId = await this.ensureFolder(String(year), rootId);
    const quarterId = await this.ensureFolder(`Triwulan ${quarterRoman}`, yearId);
    return quarterId;
  }

  /**
   * Ensures indexed per-RHK subfolder:
   * [rootFolder] / [year] / Triwulan [I/II/III/IV] / [RHK-01 - Judul Singkat]
   */
  async ensureRhkFolder(rootName, year, quarterRoman, rhkFolderName) {
    const quarterId = await this.ensureQuarterlyFolder(rootName, year, quarterRoman);
    if (!rhkFolderName) return quarterId;
    return await this.ensureFolder(rhkFolderName, quarterId);
  }

  /**
   * Multipart upload to Google Drive (supports .docx or conversion to Google Docs)
   */
  async uploadReport({ fileName, blob, parentId, convertToGoogleDoc = true }) {
    const metadata = {
      name: convertToGoogleDoc ? fileName.replace(/\.docx$/i, '') : `${fileName.replace(/\.docx$/i, '')}.docx`,
      parents: parentId ? [parentId] : undefined,
      ...(convertToGoogleDoc
        ? { mimeType: 'application/vnd.google-apps.document' }
        : { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    };

    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', blob);

    const resp = await fetch(DRIVE_UPLOAD_API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.accessToken}` },
      body: form,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Gagal mengunggah laporan ke Google Drive (HTTP ${resp.status}). ${errText.slice(0, 140)}`);
    }
    return await resp.json();
  }

  async shareAnyoneCanView(fileId) {
    const resp = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ role: 'reader', type: 'anyone' }),
    });
    if (!resp.ok) {
      console.warn('Tidak dapat mengubah izin berbagi otomatis:', resp.status);
      return false;
    }
    return true;
  }
}

export const driveClient = new GoogleDriveClient();
