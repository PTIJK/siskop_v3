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

Restore Cloud menggunakan migrasi dari revisi dasar, satu anggota legacy dengan nomor numerik yang bertabrakan, lalu migrasi baru, backfill, cutover, rollback, `pg_dump` dan `pg_restore`. Kedua database menunjukkan run selesai, ID anggota yang sama, alias lama yang sama, dan nomor kanonis yang sama. Dataset ini mencakup benturan identifier. Verifikasi fingerprint dengan dataset keuangan representatif, tolok ukur batch, validasi kontrak konsumen eksternal, dan persetujuan pilot masih menjadi syarat rilis.

Profil bank hanya memvalidasi rancangan. Penerbitan VA dinonaktifkan.

## Login portal anggota

Dengan runner bawaan, buka `http://cloud-paid.localhost:3002/anggota/login` setelah membuat dan mengaktifkan akun anggota sintetis. `GET /api/workspace` mengembalikan `data: null`, sehingga UI memakai login lintas tenant. Runner menonaktifkan `TENANT_DOMAINS_ENABLED`, sehingga endpoint tersebut merespons “Masuk melalui alamat koperasi Anda.” Login dan refresh melalui endpoint anggota yang scoped ke host berhasil lewat HTTP. Browser staf berhasil login dan refresh di dashboard.
