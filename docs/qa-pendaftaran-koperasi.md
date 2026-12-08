# QA Pendaftaran Koperasi (NXCP-260)

Epic NXCP-247, branch `feature/enhanced-registration`. Dijalankan 8 Desember 2026 di mesin lokal. Aturan yang diuji: [approval-pendaftaran.md](approval-pendaftaran.md).

## Lingkungan

- Browser headless (Chrome lewat Puppeteer) terhadap build produksi frontend.
- Backend asli dengan database PostgreSQL 17 baru, mode akun lokal NexKop dan domain tenant aktif. Driver browser berperan sebagai gateway.
- Email Resend **dicegat dan direkam**, tidak terkirim. Lookup ODS Kemenkop diblokir; data Diskop Jatim bawaan dipakai.
- Katalog harga: `docs/package-modules/pricing.seed.json`.
- Staging **tidak** diuji.

## Skenario

| ID | Jenis | Prinsip | NIK koperasi | Kode mitra | NIK pengurus | Paket |
|---|---|---|---|---|---|---|
| S1 | KSP | Konvensional | Diisi, cocok | Diisi | Diisi | Free |
| S2 | KSU (unit Konsumen) | Syariah | Kosong | Kosong | Kosong | Custom |
| S3 | KSP | Syariah | Kosong | Diisi | Diisi | Free |
| S4 | KSU (unit Simpan pinjam) | Konvensional | Diisi, tidak cocok | Kosong | Kosong | Starter |

## Hasil

| Pemeriksaan | Hasil |
|---|---|
| S1-S4 daftar lewat form, status "Menunggu persetujuan", belum ada faktur | Lulus |
| Daftar admin: terbaru di atas, jumlah Menunggu, badge | Lulus |
| Cari nama dan NIK koperasi, filter status, state kosong | Lulus |
| Detail S1-S4: 13 field sama dengan input | Lulus (4 dari 4) |
| Hasil Cek NIK: cocok, berbeda, tidak diperiksa | Lulus |
| Setujui S1: trial tepat 72 jam, pengurus bisa masuk workspace | Lulus |
| Setujui S1: email berisi tautan masuk dan batas trial | Lulus |
| Setujui S2 (berbayar): satu faktur, satu email faktur | Lulus |
| S2 belum bayar: belum bisa masuk; tautan email membuka tagihan | Lulus |
| S2 setelah ditandai lunas: bisa masuk workspace | Lulus |
| Tolak S3: alasan wajib, catatan wajib untuk "Lainnya" | Lulus |
| Tolak S3: tenant dan akun terhapus, salinan tetap tampil | Lulus |
| Tolak S3: email berisi alasan dan catatan; login ditolak | Lulus |
| S3 daftar ulang dengan data yang sama; riwayat lama tetap | Lulus |
| Klik ganda Setujui hanya sekali | Lulus |
| Empat persetujuan serentak: satu `200`, tiga `409` | Lulus |
| Non-admin: API platform `403`, halaman tidak bisa dibuka | Lulus |
| Tenant lama (tanpa pendaftaran) tetap bisa masuk | Lulus |
| NIK pengurus tidak tersimpan asli di database dan audit log | Lulus |
| Layar 390px tanpa geser horizontal | Lulus |

Catatan untuk `403` non-admin: pemeriksaan browser dilakukan dari alamat koperasi, yang sudah ditolak oleh gateway. Penolakan berdasarkan peran di alamat pusat dibuktikan oleh test otomatis.

## Bug ditemukan dan diperbaiki

| Bug | Perbaikan |
|---|---|
| Pesan "Catatan wajib diisi" di dialog tolak tetap tampil setelah catatan diisi | Pesan dihitung dari isian terkini |
| Label menu terpotong menjadi "Pendaftaran Kop..." saat badge tampil | Label turun baris saat ada badge |

## Temuan yang tidak diubah

- Email faktur dan pembayaran masih bertanda "Tim SISKOP", sedangkan email lain memakai "NexKop". Sudah begitu sebelum fitur ini.
- Katalog saat ini tidak menyertakan unit Konsumen pada paket Pro; pemilih paket menonaktifkan pendaftaran dengan benar.
- Tanpa petunjuk pembayaran di katalog, email faktur hanya meminta pendaftar menghubungi tim.

## Belum teruji

- Pengiriman email sungguhan lewat Resend dan tampilannya di klien email.
- Alur akun Firebase di browser, termasuk penghapusan akun Firebase saat ditolak.
- Isi otomatis dari foto sertifikat dan KTP.
- Migrasi dan backfill pada salinan data staging atau produksi.
- Penghapusan data 30 hari lewat scheduler yang berjalan (hanya test otomatis).
- Staging, serta browser selain Chrome.

## Sebelum rilis

1. Set `REGISTRATION_PII_KEY` (32 byte, base64url). Simpan cadangannya: tanpa kunci ini NIK tersimpan tidak bisa dibaca.
2. Pastikan Resend aktif. Pendaftar yang ditolak hanya tahu alasannya lewat email.
3. Deploy API dan web bersamaan.
4. Perbarui kebijakan privasi (penyimpanan NIK pengurus, masa simpan 30 hari) dan `docs/package-modules/` yang masih menyebut faktur saat daftar.
5. Lingkungan lokal perlu PostgreSQL 17; `docker-compose.yml` masih memakai 15.

## Migrasi dan rollback

| Migrasi | Isi | Rollback |
|---|---|---|
| `20261208090000_registration_application` | Tabel pendaftaran dan backfill | `DROP TABLE "RegistrationApplication"; DROP TYPE "RegistrationApplicationStatus";` |
| `20261208120000_registration_application_detail` | Kolom detail dan keputusan | `ALTER TABLE "RegistrationApplication" DROP COLUMN` untuk tiap kolom yang ditambahkan |
| `20261208150000_registration_removal` | Kolom `tenantRemovedAt` | `ALTER TABLE "RegistrationApplication" DROP COLUMN "tenantRemovedAt";` |

Tabel yang sudah ada tidak diubah. Urutan rollback: kembalikan kode API dan web dulu, lalu migrasi dari yang terbaru. Pendaftaran yang masih menunggu belum punya faktur, jadi putuskan semuanya sebelum rollback. Tenant yang sudah dihapus karena ditolak tidak kembali.

## Ringkasan per task

| Task | Perubahan |
|---|---|
| NXCP-259 | Dokumen aturan persetujuan |
| NXCP-252 | Tabel pendaftaran, backfill, `GET /api/platform/registrations` |
| NXCP-253 | Menu dan daftar Pendaftaran Koperasi dengan badge; form mengirim jenis koperasi |
| NXCP-254 | `GET /api/platform/registrations/:id`; NIK pengurus terenkripsi |
| NXCP-255 | Halaman detail; form mengirim NIK pengurus |
| NXCP-256 | Setujui dan tolak; semua pendaftaran menunggu persetujuan; faktur dibuat saat disetujui; retensi 30 hari; `approve-trial` dihapus |
| NXCP-257 | Email keputusan |
| NXCP-258 | Tombol dan dialog keputusan; teks form, status, dan menu Koperasi; panel trial lama dihapus |
| NXCP-260 | QA ini dan dua perbaikan tampilan |
