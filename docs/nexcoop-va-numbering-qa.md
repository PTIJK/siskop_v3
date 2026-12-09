# Verifikasi penomoran rekening anggota di Cloud

Format internal V1 adalah string 10 digit. Tiga digit pertama adalah kode koperasi dan tujuh digit berikutnya adalah urutan anggota. Identitas relasional anggota tetap `Member.id`. Registrasi percobaan dan tenant baru tidak menerima kode secara otomatis. Aktivasi allocator memerlukan enrollment eksplisit.

## Jalur tulis dan pembaca

| Jalur | Titik masuk |
| --- | --- |
| Pembuatan manual dan persetujuan | `members/service.ts`, `members/registration.service.ts` |
| Excel dan impor standar | `migration/excel-apply-routes.ts`, `migration/importer.ts` |
| RAT dan aktivasi TMP | `migration/kopkar-publish.ts`, `migration/kopkar-activate-tmp.ts` |
| Data sintetis untuk pengembangan | `prisma/seed.ts`, `scripts/preview-tenant-domains.ts` |
| Pencarian dan detail | `members/service.ts`, `members/routes.ts`, `member-auth/service.ts` |
| Konsumen projection `accountNumber` | Daftar anggota, portal anggota, simpanan, pinjaman, laporan, dan ekspor |

Transaksi aplikasi mengambil lock kuota, tenant, lalu request pendaftaran jika ada. Trigger PostgreSQL mencadangkan identifier baru dalam transaksi yang sama dengan penulisan anggota. Identifier lama dan baru memakai ruang reservasi yang sama. Alias dicari secara exact dengan otorisasi tenant. Penghapusan dapat melepas relasi aktif dan mempertahankan pemilik historis serta reservasinya.

## Rehearsal

Jalankan `node --test scripts/cloud-qa.test.mjs` dan `pnpm cloud:test` di Cloud. Tambahkan `tests/account-numbering.test.ts` pada daftar file backend untuk memeriksa 100 pembuatan konkuren, replay, resolusi lintas tenant, backfill, rollback, dan tombstone.

CLI `apps/backend/scripts/account-numbering.ts` hanya menerima database loopback dengan nama berakhiran `_qa` atau `_test`. Gunakan `report`, `enroll`, `report` ulang, `start` dengan hash rencana dan identitas operator QA, lalu `batch` hingga habis. Uji `cutover` dan `rollback` dan bandingkan fingerprint. Rollback mengembalikan nilai kompatibilitas untuk anggota yang sudah punya alias. Nomor kanonis yang sudah dialokasikan tetap tercatat.

Rehearsal Cloud awal menggunakan migrasi dari revisi dasar, satu anggota legacy dengan nomor numerik yang bertabrakan, lalu migrasi baru, backfill, cutover, rollback, `pg_dump` dan `pg_restore`. Kedua database menunjukkan run selesai, ID anggota yang sama, alias lama yang sama, dan nomor kanonis yang sama. Dataset ini mencakup benturan identifier. Rehearsal tindak lanjut dengan fixture keuangan ada di bawah. Tolok ukur batch dengan volume representatif, validasi kontrak konsumen eksternal, dan persetujuan pilot tetap menjadi syarat rilis.

Profil bank hanya memvalidasi rancangan. Penerbitan VA dinonaktifkan.

## Login portal anggota

Dengan runner bawaan, buka `http://cloud-paid.localhost:3002/anggota/login` setelah membuat dan mengaktifkan akun anggota sintetis. `GET /api/workspace` mengembalikan `data: null`, sehingga UI memakai login lintas tenant. Runner menonaktifkan `TENANT_DOMAINS_ENABLED`, sehingga endpoint tersebut merespons “Masuk melalui alamat koperasi Anda.” Login dan refresh melalui endpoint anggota yang scoped ke host berhasil lewat HTTP. Browser staf berhasil login dan refresh di dashboard.

## Audit checkout untuk tindak lanjut

Lokasi di bawah mengikuti branch penomoran dan mencakup aplikasi serta skrip yang tersimpan di Git. Integrasi eksternal dan penulis pada database yang sudah dideploy memerlukan inventaris terpisah.

| Lokasi | Hasil audit |
| --- | --- |
| `apps/backend/src/modules/members/service.ts:132`, `members/registration.service.ts:92` | Writer manual dan approval meneruskan alokasi ke trigger. Approval/replay memilih kolom profil secara eksplisit, tanpa hash kata sandi. |
| `apps/backend/src/modules/migration/excel-apply-routes.ts:116`, `importer.ts:145` | Writer Excel dan importer standar memakai allocator. Pencocokan memakai identitas yang sudah ada. Importer standar untuk target kosong membatalkan transaksi jika workbook diduplikasi. |
| `apps/backend/src/modules/migration/kopkar-publish.ts:292`, `kopkar-activate-tmp.ts:36` | Cabang create melewati trigger. Cabang link mempertahankan Member PK. Aktivasi TMP menulis batch dan membuat unit membership dalam transaksi yang sama. |
| `apps/backend/src/modules/members/provisional-corrections.ts:38`, `migration/kopkar-verified-members.ts:32` | Koreksi hanya mengubah draft RAT. Validasi identitas/link bekerja dengan CUID, ID anggota, dan NIK. |
| `apps/backend/scripts/import-kopkar-umsurabaya.ts:396` | Memanggil layanan manual untuk anggota baru dan memakai Member PK untuk transaksi keuangan. Ditinjau sebagai kode saja. |
| `apps/backend/src/modules/identity-provisioning/service.ts:33`, `service.ts:59`, `reconcile.ts:4` | Provisioning/reconcile mengurus identitas Firebase dan relasi pengguna. Tidak ditemukan pembuatan `Member` melalui jalur ini. |
| `apps/backend/prisma/seed.ts:387`, `seed.ts:579`, `scripts/preview-tenant-domains.ts:32` | Fixture/dev upsert memakai trigger saat create. |
| `scripts/check-numbering-writers.mjs`, `.github/workflows/ci.yml` | Guard CI memakai AST untuk mendeteksi panggilan Prisma langsung dan bentuk nested umum. Regex memeriksa SQL insert/copy literal. Guard ini dapat melewatkan akses dinamis. Trigger database tetap memeriksa penulisan melalui jalur lain. |
| `apps/backend/src/modules/members/routes.ts:103`, `members/service.ts:46`, `member-auth/service.ts:28` | Lookup exact dibatasi tenant dan rate limit, sukses diaudit dengan CUID, serta respons no-store. Profil dan pencarian membawa string. |
| `apps/backend/src/modules/loans/service.ts:118`, `savings/service.ts:117`, `konsumen/credit.service.ts:91` | Subobjek pinjaman, simpanan, POS/kredit membaca nomor kompatibilitas sebagai string dan tetap mengaitkan baris dengan CUID. |
| `apps/backend/src/modules/reports/regulatory-service.ts:546`, `portfolio-service.ts:126`, `export-builders.ts:143`, `pdf.ts:416` | Laporan, ekspor, dan kartu simpanan tetap memakai ID anggota operasional pada kolom identitas yang sudah ada. Tidak ada konversi nomor rekening menjadi angka pada jalur tersebut. |
| `apps/frontend/src/pages/members/MembersPage.tsx:78`, `apps/frontend/src/pages/savings/SavingsPage.tsx:56`, `apps/mobile/src/pages/member/ProfilePage.tsx:49` | Daftar, detail, formulir, dan profil menampilkan string. Picker memegang CUID. |
| `apps/frontend/src/main.tsx:19`, `apps/mobile/src/main.tsx:8`, `apps/mobile/public/sw.js:3` | Query cache sesi berdurasi 30 detik. Service worker menyimpan halaman fallback statis dan tidak menyimpan respons profil/API. |
| `apps/backend/src/modules/platform/routes.ts:50`, `apps/frontend/src/pages/platform/PlatformTenantsPage.tsx:391` | Hanya admin platform. Menampilkan kode, kapasitas kode dan urutan, progres backfill, status tampilan kanonis, dan status VA. |

## Matriks penerimaan tindak lanjut

| ID | Bukti Cloud dan batas |
| --- | --- |
| A01 | Dua tenant terdaftar mengembalikan nomor 10 digit yang berbeda, termasuk leading zero. |
| A02 | 70 POST manual, 10 approval lewat API, dan satu bulk Prisma 20 baris dipicu bersamaan pada tenant yang sama. Diperiksa 100 nomor/ID unik, 100 unit membership, dan replay. Bulk menggunakan trigger asli. Importer produksi diuji terpisah. Tolok ukur peak/2x belum diukur. |
| A03 | Dua enrollment serentak untuk tenant yang sama menghasilkan satu kode. Dua tenant mendapat kode berbeda pada enrollment serentak. Belum ada tolok ukur contention lintas tenant. |
| A04 | Rollback setelah insert dan alokasi tidak memakan nomor. Import workbook duplikat membatalkan transaksi. Fault injection PostgreSQL setelah penulisan receipt Excel membatalkan anggota, reservasi, dan receipt. Token yang sama dapat dicoba lagi. |
| A05 | Replay approval konkuren dan Excel mengembalikan identitas/receipt yang sama. RAT mengembalikan status sudah dipublikasikan. |
| A06 | Key pembuatan manual dengan payload berubah menghasilkan 409. |
| A07 | Collision numerik lama dilewati. Legacy numerik sintetik dan ACC dipertahankan dalam rehearsal. |
| A08 | Batas 999 kode dan 9.999.999 urutan, error setelah penuh, larangan decrement, dan ambang kapasitas diuji PostgreSQL. |
| A09 | Anggota nonaktif dan tombstone tercakup. Reassignment, pelepasan pemilik aktif, dan pemakaian ulang nomor ditolak di registry. Perubahan slug dan unit mempertahankan ID serta nomor. |
| A10 | Lookup alias/canonical antar-tenant 404. Input read-only create/update 422, dan admin tenant tidak bisa membuka status platform. |
| A11 | Rehearsal memproses satu batch, berhenti, lanjut memakai run ID yang sama dari proses lain, lalu menyelesaikan sambil writer baru berjalan. |
| A12 | Excel, publish RAT, TMP, serta importer standar diuji pada tenant enrolled. Tes memeriksa replay atau penolakan duplikat dan kestabilan nomor existing. |
| A13 | Audit kode pembaca, uji API dengan leading zero, build web/mobile, dan regresi laporan/ekspor. Belum ada skenario E2E baru yang menguji tampilan penomoran lintas perangkat. |
| A14 | Validator draft mencakup panjang 14/15/16, template tanpa kontrak, dan mode provider-assigned. Komposisi dan validasi respons bank berada di P5. |
| A15 | Di luar P0–P4. Bank adapter, rotasi, callback, dan settlement tetap nonaktif. |
| A16 | Cutover dan rollback mengembalikan alias lama, mempertahankan nomor kanonis dan fingerprint. Rollback setelah penerbitan VA berada di P5. |
| A17 | Upgrade schema dasar dengan data keuangan sintetis, backup PostgreSQL, restore database terpisah, perbandingan exact ID dan fingerprint. Drill ini belum mencakup volume produksi, target RPO/RTO, atau tanda tangan pemilik/keuangan. |

### Bukti rehearsal PostgreSQL 17

Perintah `bash scripts/rehearse-account-numbering.sh` membuat cluster loopback sendiri dari Prisma schema dan migrasi `aaecb3af2bf00e978d6ac5822340f6817d4fb731`. Snapshot membandingkan JSON terurut dari Member aktif/nonaktif/provisional, UnitMembership, Saving, SavingTransaction, Loan, LoanPayment, JournalEntry, dan JournalLine. Angka dihitung sebagai PostgreSQL Decimal. Anggota konkuren baru diuji dalam manifest mapping dan dipisahkan dari snapshot historis agar perubahan yang sah tidak terbaca sebagai selisih.

| Tahap | Fingerprint fixture historis |
| --- | --- |
| Sebelum expansion | `fb4580cf8c2e2feaa9b391470385a38d` |
| Sesudah cutover | `fb4580cf8c2e2feaa9b391470385a38d` |
| Sesudah rollback | `fb4580cf8c2e2feaa9b391470385a38d` |
| Sesudah restore | `fb4580cf8c2e2feaa9b391470385a38d` |

Saldo dan transaksi simpanan sama-sama `100025.35`, sisa pinjaman `105000.27`, pembayaran `105000.28`, dan debit serta kredit masing-masing `100025.35` di keempat tahap. PostgreSQL melaporkan lock wait selama resume, mengembalikan SQLSTATE `40001` sekali, lalu retry menyelesaikan run yang sama. Empat mapping hasil rollback identik dengan restore. Contohnya `m1 / RESTORE-M1 / 0010000001 / 0010000002` dan anggota konkuren `m4 / RESTORE-M4 / 0010000003 / 0010000003`. Timestamp sintetis menyebabkan nilai fingerprint berbeda antar-invocation.

### Pemeriksaan browser admin

Di Chromium headless pada runtime Cloud, akun platform sintetis masuk melalui Firebase Auth emulator dan membuka **Koperasi → Kelola** untuk tenant disposable yang sudah enrolled. Dialog menampilkan kode `001`, penggunaan kode `1 / 999`, dan `VA bank: Nonaktif`. Bagian status tidak memiliki tombol. Tes API memeriksa bahwa admin tenant menerima 403 untuk endpoint status yang sama.

## Expansion hanya dalam jendela pemeliharaan

**Jangan jalankan expansion ini sebagai rollout online.** Migration `20261204020000_member_numbering` membutuhkan PostgreSQL 17. Checkout sebelumnya hanya menerapkan migration ini pada database Cloud disposable. Revision main yang diperiksa belum berisi migration tersebut. Sebelum rilis pertama, operator wajib memeriksa riwayat dan checksum di target yang sudah disetujui. Bila target sudah mencatat checksum versi lama, hentikan rilis dan rekonsiliasi dengan DBA.

1. Tahan pengambil rilis otomatis Contabo dengan mekanisme `deployment-hold.json` yang sudah ada. Ambil backup sesuai runbook, hentikan dan drain API serta job yang memakai `siskop_runtime`, lalu periksa bahwa tidak ada sesi login role tersebut pada database target.
2. Setelah persetujuan maintenance, DBA dapat mengaktifkan opt-in yang dibatasi role dan database. Contoh untuk target yang dipakai deployer Contabo:

   ```sql
   ALTER ROLE siskop_migration IN DATABASE siskop_staging
     SET siskop.numbering_maintenance TO 'on';
   ```

   Gunakan koneksi migration baru agar opt-in terbaca. Migration sendiri menolak login rilis `siskop_migration` bila opt-in belum aktif atau sesi `siskop_runtime` masih terhubung. Ini berlaku juga pada jalur otomatis sebelum DDL. Lepaskan hold mailbox hanya untuk menjalankan rilis yang sudah disetujui saat trafik masih ditutup.
3. Expansion mencoba `ACCESS EXCLUSIVE NOWAIT` pada `Member` terlebih dahulu dan baru pada `Tenant`. Jika salah satu sibuk, PostgreSQL membatalkan transaksi. Lock berikutnya dibatasi 2 detik dan keseluruhan transaksi dibatasi 15 detik. Uji waktu pada backup berukuran representatif dalam staging. Bila anggaran waktu tidak cukup, pisahkan fase ekspansi sebelum rilis.
4. Bila percobaan gagal, verifikasi rollback DDL dan data serta pastikan schema, alias, dan riwayat migration konsisten. Jika Prisma mencatat percobaan gagal, selesaikan pemulihan dengan `migrate resolve --rolled-back 20261204020000_member_numbering` setelah verifikasi tersebut.

   Setelah pemulihan Prisma selesai, pastikan database target sudah ditetapkan sebagai sumber otoritatif (`database-authoritative.json`), opt-in maintenance masih aktif, dan semua sesi `siskop_runtime` sudah terputus. Lepaskan hold mailbox deployer (`deployment-hold.json`) sambil tetap menutup trafik publik. Baru kemudian jalankan trigger `siskop-main-deploy` yang sudah disetujui pada `main` untuk menghasilkan rilis teratestasi dengan build ID baru. Deployer melewati build ID yang sudah memiliki hasil tercatat di `release-state/<buildId>.json`, termasuk hasil gagal. Cloud Build menunggu receipt Contabo paling lama 15 menit setelah permintaan dikirim ke mailbox.

   Setelah maintenance, reset opt-in role sebelum membuka trafik lagi:

   ```sql
   ALTER ROLE siskop_migration IN DATABASE siskop_staging
     RESET siskop.numbering_maintenance;
   ```

   Cocokkan nomor dan alias dan periksa readiness sebelum membuka trafik kembali. Guard ini tidak mengaktifkan penerbitan VA.
