# Aturan Persetujuan Pendaftaran Koperasi

Epic NXCP-247, task NXCP-259. Berlaku untuk pendaftaran dari halaman `/register`.

Tanda pada tiap aturan:

- **[Diputuskan]** sudah disetujui pemilik produk.
- **[Usulan]** belum dikonfirmasi.

Koperasi yang dibuat langsung oleh admin platform tidak melewati alur ini.

## 1. Status

| Status | Arti | Bisa berubah ke |
|---|---|---|
| `PENDING` | Menunggu keputusan | `APPROVED`, `REJECTED` |
| `APPROVED` | Disetujui | tidak bisa |
| `REJECTED` | Ditolak | tidak bisa |

- [Diputuskan] Semua paket, gratis maupun berbayar, wajib disetujui.
- [Usulan] Keputusan kedua atas pendaftaran yang sama dibalas `409`.
- [Usulan] Status persetujuan terpisah dari status pembayaran (`TenantSubscription.status`).
- [Usulan] Selama `PENDING`, koperasi tidak aktif dan tidak bisa diaktifkan dari menu Koperasi.

## 2. Urutan paket dan pembayaran

[Diputuskan] Persetujuan dulu, pembayaran sesudahnya.

| Paket | Saat daftar | Saat disetujui |
|---|---|---|
| Free | Belum aktif, belum ada trial | Aktif, trial 3 hari (72 jam) mulai |
| Berbayar | Belum aktif, **belum ada faktur** | Faktur dibuat dan dikirim; aktif setelah ditandai lunas |
| Selain Free dengan tagihan Rp0 | Belum aktif | Langsung aktif |

- [Diputuskan] Harga faktur dihitung dari katalog yang berlaku **saat disetujui**. Langganan (`amountPerCycle`, `snapshot`, `pricingVersion`) diperbarui pada transaksi yang sama.
- Pendaftaran lama yang sudah punya faktur: faktur belum lunas dibatalkan (`VOID`) dan diterbitkan ulang dengan harga serta jatuh tempo saat disetujui; bila tidak ada tagihan, hanya dibatalkan. Bila faktur sudah lunas, harga langganan tidak diubah.
- Pendaftaran yang diterima API lama selama deploy (setelah backfill migrasi) dicatat otomatis saat daftar pendaftaran dibuka, dengan aturan status yang sama dengan backfill.
- [Usulan] Form pendaftaran dan halaman status menyebut bahwa harga final mengikuti faktur saat disetujui.
- [Usulan] Jika paket atau fitur yang dipilih sudah tidak tersedia di katalog, persetujuan gagal dengan pesan yang jelas dan pendaftaran tetap `PENDING`.
- [Usulan] Jatuh tempo faktur dihitung dari waktu persetujuan, memakai `unpaidRegistrationPurgeDays`.

## 3. Verifikasi manual

[Usulan] Admin platform memeriksa:

1. NIK koperasi, jika diisi, beserta hasil Cek NIK (ODS Kemenkop atau data Diskop Jatim).
2. Nomor badan hukum.
3. Data pengurus: nama, email, dan NIK pengurus jika diisi.

Hasil Cek NIK yang tidak cocok tidak otomatis menolak pendaftaran.

## 4. SLA

[Diputuskan] Keputusan paling lambat 1 hari kerja. SLA tidak menjalankan aksi otomatis.

## 5. Alasan penolakan

[Diputuskan] Alasan baku wajib dipilih dari daftar di bawah. Catatan bebas opsional, kecuali untuk "Lainnya" (wajib). Maksimal 500 karakter.

| Kode | Label |
|---|---|
| `NIK_TIDAK_SESUAI` | NIK koperasi tidak sesuai |
| `BADAN_HUKUM_TIDAK_VALID` | Nomor badan hukum tidak dapat diverifikasi |
| `PENGURUS_TIDAK_VALID` | Data pengurus tidak dapat diverifikasi |
| `PENDAFTARAN_GANDA` | Pendaftaran ganda |
| `LAINNYA` | Lainnya |

## 6. Daftar ulang

[Diputuskan] Pendaftar yang ditolak boleh mendaftar lagi dengan nomor badan hukum dan email yang sama. Pendaftaran baru menjadi baris baru; riwayat lama tidak diubah.

## 7. Data pendaftar yang ditolak (UU PDP)

[Diputuskan] Dalam transaksi penolakan:

- Tenant, user pengurus, dan identitas akunnya dihapus.
- Salinan pendaftaran disimpan tanpa kata sandi atau hash.

Akibatnya pendaftar yang ditolak tidak bisa masuk. Alasan penolakan disampaikan lewat email, bukan lewat halaman masuk.

- [Diputuskan] Setelah **30 hari**, data pribadi pada salinan dikosongkan (nama, email, NIK pengurus). Nama koperasi, nomor badan hukum, keputusan, alasan, admin, dan waktu tetap ada.
- [Usulan] Aturan 30 hari yang sama berlaku bila tenant yang sudah disetujui dihapus karena tidak membayar.
- Hanya akun lokal NexKop yang dihapus. Akun Firebase (mode lama, nonaktif di production) tidak disentuh; email tetap bisa dipakai mendaftar lagi.

## 8. NIK pengurus

- [Diputuskan] NIK pengurus disimpan dan dienkripsi di database. Tetap opsional.
- [Usulan] AES-256-GCM dengan kunci baru `REGISTRATION_PII_KEY`, terpisah dari kunci autentikator.
- [Diputuskan] NIK utuh tampil di halaman detail admin platform. Tidak tampil di daftar, log, audit log, atau email.
- [Usulan] Pencarian "NIK" pada daftar hanya untuk NIK koperasi.
- Teks di form "NIK tidak dikirim" harus diganti karena tidak lagi benar.

## 9. Dokumen

[Diputuskan] Tetap seperti sekarang: foto sertifikat dan KTP dibaca di perangkat pendaftar dan tidak diunggah.

[Usulan] Halaman detail tetap punya bagian "Dokumen" berisi keterangan bahwa dokumen tidak diunggah.

## 10. Notifikasi

[Usulan] Email lewat Resend, layanan yang sudah dipakai.

| Kejadian | Isi |
|---|---|
| Disetujui, paket Free | Tautan masuk dan waktu berakhir trial |
| Disetujui, berbayar | Faktur, cara bayar, tautan status |
| Ditolak | Alasan, catatan, dan ajakan daftar ulang |

Email dikirim setelah transaksi tersimpan. Gagal kirim tidak membatalkan keputusan dan dicatat di log.

## 11. Audit

[Usulan] Setiap keputusan mencatat admin, waktu, aksi, dan alasan, pada salinan pendaftaran dan di `AuditLog`.

## 12. Data lama

[Usulan]

| Kondisi saat migrasi | Status |
|---|---|
| Daftar sendiri, trial menunggu | `PENDING` |
| Daftar sendiri, lainnya (termasuk menunggu bayar) | `APPROVED` |
| Dibuat admin platform atau hasil migrasi | tanpa baris, tidak terpengaruh |

Tidak ada tenant lama yang terkunci. Kolom yang dulu tidak disimpan tampil "-".

## 13. Yang perlu disiapkan sebelum rilis

- `REGISTRATION_PII_KEY` (32 byte, base64url) di environment staging dan production. Kunci yang hilang membuat NIK tersimpan tidak bisa dibaca lagi.
- Konfigurasi Resend aktif.
- Teks kebijakan privasi mencakup penyimpanan NIK pengurus dan masa simpan data.
