# Timeout setor dan tarik simpanan · Hostinger staging KVM 2

7 Desember 2026. Generator k6 di Contabo. Tujuan hanya API Hostinger staging. Empat koperasi sintetis dengan 500 anggota terdaftar per koperasi. Teller, kolektor, dan back office aktif bersamaan dalam jumlah yang sama pada setiap tingkat.

## Penyebab dan perubahan

Hostinger staging memakai pool Prisma enam koneksi. Setoran dan penarikan tunai memanggil pengecekan akses unit dari dalam transaksi, tetapi pengecekan itu memakai client Prisma global dan meminta koneksi tambahan. Ketika transaksi memenuhi pool, pengecekan menunggu koneksi yang masih dipegang transaksi lain. Pada uji sebelumnya, stack dari 32 dari 36 kegagalan mengarah ke pengecekan akses teller. Log menunjukkan kedaluwarsa pada batas transaksi 5.000 ms.

Perbaikan meneruskan client transaksi yang sama ke pengecekan akses unit. Validasi penugasan dan unit aktif, pembaruan saldo kas, transaksi, audit, dan jurnal tetap mengikuti aturan semula. Dua modul API dipasang sebagai mount read-only pada container staging yang memakai image dasar yang sama. Patch sumber diarsipkan terhadap revisi staging, sehingga deployment biasa yang membuat ulang container perlu menyertakannya agar perbaikan bertahan.

Saat penerapan pertama, API dibuat ulang tanpa gateway yang berbagi namespace jaringan sehingga staging sempat gagal readiness. Gateway dan API dipulihkan sebagai pasangan sebelum uji yang dilaporkan.

[Patch terhadap revisi staging](staging-source.patch) · [Grafik latensi](latensi.png)

**6 per peran lulus selama 5 menit pada 12 transaksi/detik. 8 per peran lulus selama 2 menit pada 16 transaksi/detik.** Ketiga uji ulang mencatat nol P2028 dan selisih Rp0 untuk setiap laci teller serta batch kolektor. Teller p99 pada 8 per peran tercatat 1.986 ms, 14 ms di bawah ambang 2.000 ms.

## Hasil per tingkat

| Teller + kolektor + back office | Durasi target | Teller p95 / p99 | Kolektor p95 / p99 | Dashboard p95 / p99 | Nasabah selesai dalam jendela / target | Kas dan batch cocok | Hasil |
|---|---:|---:|---:|---:|---:|---:|---|
| 6 + 6 + 6 | 120 dtk | 1192 / 1933 ms | 814 / 1778 ms | 1617 / 1671 ms | 1440/1440 | 6/6 | Melewati ambang |
| 6 + 6 + 6 | 300 dtk | 636 / 1006 ms | 578 / 909 ms | 920 / 1381 ms | 3600/3600 | 6/6 | Lulus |
| 8 + 8 + 8 | 120 dtk | 891 / 1986 ms | 828 / 1927 ms | 1670 / 1702 ms | 1920/1920 | 8/8 | Lulus |

Persentil teller dan kolektor dimulai dari waktu kedatangan yang dijadwalkan. Nilainya menyertakan antrean jika pelayanan sebelumnya masih berlangsung. Dashboard mengukur waktu sampai lima respons paralel selesai. Persentil dihitung dari pelayanan yang berhasil. Kolom jumlah selesai dan rekonsiliasi menunjukkan kegagalan yang tidak masuk persentil.

## Rekonsiliasi dan sumber data

- **6 per peran, 120 detik.** 1440 transaksi diakui, 1440 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 6, batch diverifikasi 6, jurnal serah terima cocok 6. Dashboard gagal 0/30. [Latensi per aksi](06-per-role-120s-k6-f38a8b3f96c7/latency.csv) · [Kas dan batch](06-per-role-120s-k6-f38a8b3f96c7/cash-batches.csv) · [Rekap dan telemetri](06-per-role-120s-k6-f38a8b3f96c7/verification.json).
- **6 per peran, 300 detik.** 3600 transaksi diakui, 3600 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 6, batch diverifikasi 6, jurnal serah terima cocok 6. Dashboard gagal 0/66. [Latensi per aksi](06-per-role-300s-k6-fb2c0bce3428/latency.csv) · [Kas dan batch](06-per-role-300s-k6-fb2c0bce3428/cash-batches.csv) · [Rekap dan telemetri](06-per-role-300s-k6-fb2c0bce3428/verification.json).
- **8 per peran, 120 detik.** 1920 transaksi diakui, 1920 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 8, batch diverifikasi 8, jurnal serah terima cocok 8. Dashboard gagal 0/40. [Latensi per aksi](08-per-role-120s-k6-3882ab62ad80/latency.csv) · [Kas dan batch](08-per-role-120s-k6-3882ab62ad80/cash-batches.csv) · [Rekap dan telemetri](08-per-role-120s-k6-3882ab62ad80/verification.json).

## Pengaman dan diagnosis

- 6 per peran, 120 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 15.02%, PostgreSQL 3.95% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.23 core, memori tersedia minimum 7.52 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.
- 6 per peran, 300 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 16.55%, PostgreSQL 11.59% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.18 core, memori tersedia minimum 7.53 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.
- 8 per peran, 120 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 22.78%, PostgreSQL 7.16% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.31 core, memori tersedia minimum 7.49 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.

Uji ulang membagi nasabah tanpa tumpang tindih antarpetugas. Pada uji yang belum selesai atau memiliki angsuran kolektor yang gagal, skrip menyerahkan batch hanya jika semua penerimaan yang direncanakan selesai. Batch terbuka dilaporkan terpisah dari selisih rupiah.

Email staging diblokir untuk setiap putaran. Generator dihentikan, akun sintetis dinonaktifkan dan konfigurasi staging dipulihkan.

## Cara membaca batas aman

Masing-masing teller dan kolektor menjadwalkan satu nasabah per detik. Teller mencari rekening, mencatat setoran, penarikan, atau angsuran, lalu memuat bukti. Kolektor mencatat angsuran lalu memeriksa batch. Setiap back office memuat lima panel serentak setiap 30 detik dan memverifikasi batch setelah kas diserahkan. Pengujian menggunakan sesi yang sudah login dan anggota sintetis yang dilayani berulang.

Ambang layanan nasabah p95 ≤1 detik dan p99 ≤2 detik, dengan ≥98% target per peran selesai dalam jendela. Lima panel dashboard harus selesai pada p95 dan p99 ≤5 detik. Seluruh transaksi yang direncanakan harus selesai termasuk saat antrean dikuras, dengan rekonsiliasi tepat per penanda transaksi, saldo laci, batch, dan jurnal. Tahap 120 detik mereplikasi beban uji sebelumnya. Konfirmasi lima menit menguji apakah antrean awal berulang selama beban bertahan.

Angka ini berlaku untuk profil tersebut. Perubahan jumlah koperasi, ukuran riwayat transaksi, waktu pelayanan, atau distribusi peran dapat mengubah hasil.
