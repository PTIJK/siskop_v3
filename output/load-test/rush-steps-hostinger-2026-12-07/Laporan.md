# Batas jam sibuk Hostinger KVM 2

7 Desember 2026. Generator k6 di Contabo. Tujuan hanya API Hostinger staging. Empat koperasi sintetis dengan 500 anggota terdaftar per koperasi. Teller, kolektor, dan back office aktif bersamaan dalam jumlah yang sama pada setiap tingkat.

**Tingkat tertinggi yang lulus lima menit adalah 5 teller, 5 kolektor, dan 5 back office (15 petugas).** Seluruh 3.000 transaksi yang dijadwalkan tercatat, setara 10 transaksi nasabah/detik. Selisih laci kas dan batch Rp0 serta anomali jurnal 0 pada tingkat ini.

![Perbandingan latensi](latensi.png)

## Hasil per tingkat

| Teller + kolektor + back office | Durasi target | Teller p95 / p99 | Kolektor p95 / p99 | Dashboard p95 / p99 | Nasabah selesai dalam jendela / target | Kas dan batch cocok | Hasil |
|---|---:|---:|---:|---:|---:|---:|---|
| 4 + 4 + 4 | 300 dtk | 396 / 800 ms | 382 / 712 ms | 769 / 831 ms | 2400/2400 | 4/4 | Lulus |
| 5 + 5 + 5 | 120 dtk | 408 / 608 ms | 380 / 476 ms | 901 / 902 ms | 1200/1200 | 5/5 | Lulus |
| 5 + 5 + 5 | 300 dtk | 479 / 1313 ms | 469 / 822 ms | 761 / 838 ms | 3000/3000 | 5/5 | Lulus |
| 6 + 6 + 6 | 120 dtk | 1353 / 1405 ms | 1223 / 1236 ms | 1110 / 1110 ms | 264/1440 | 0/6 | Watchdog Contabo, sampel parsial |
| 6 + 6 + 6 | 120 dtk | 4269 / 4614 ms | 4773 / 5238 ms | 3528 / 3568 ms | 1404/1440 | 6/6 | Melewati ambang |
| 8 + 8 + 8 | 120 dtk | 10374 / 13324 ms | 9590 / 13311 ms | 3606 / 3612 ms | 1771/1920 | 5/8 | Melewati ambang |

Persentil teller dan kolektor dimulai dari waktu kedatangan yang dijadwalkan. Nilainya menyertakan antrean jika pelayanan sebelumnya masih berlangsung. Dashboard mengukur waktu sampai lima respons paralel selesai. Persentil dihitung dari pelayanan yang berhasil. Kolom jumlah selesai dan rekonsiliasi menunjukkan kegagalan yang tidak masuk persentil.

Pada 5 per peran selama 5 menit, total lima laci teller saat tutup Rp1.000.000 dan penerimaan lima batch Rp1.500.000. Keduanya sesuai jumlah yang dihitung klien. Semua 3.000 transaksi punya jurnal dengan debit sama dengan kredit. Pada 6 per peran, 18 setoran dan 18 penarikan teller gagal. Log API di jendela yang sama mencatat 36 error transaksi Prisma P2028. Pemeriksaan log ini belum mengidentifikasi query penyebab timeout.

## Rekonsiliasi dan sumber data

- **4 per peran, 300 detik.** 2400 transaksi diakui, 2400 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 4, batch diverifikasi 4, jurnal serah terima cocok 4. Dashboard gagal 0/44. [Latensi per aksi](04-per-role-300s-k6-23cfd1baca81/latency.csv) · [Kas dan batch](04-per-role-300s-k6-23cfd1baca81/cash-batches.csv) · [Rekap dan telemetri](04-per-role-300s-k6-23cfd1baca81/verification.json).
- **5 per peran, 120 detik.** 1200 transaksi diakui, 1200 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 5, batch diverifikasi 5, jurnal serah terima cocok 5. Dashboard gagal 0/25. [Latensi per aksi](05-per-role-120s-k6-01c8d2029d22/latency.csv) · [Kas dan batch](05-per-role-120s-k6-01c8d2029d22/cash-batches.csv) · [Rekap dan telemetri](05-per-role-120s-k6-01c8d2029d22/verification.json).
- **5 per peran, 300 detik.** 3000 transaksi diakui, 3000 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 5, batch diverifikasi 5, jurnal serah terima cocok 5. Dashboard gagal 0/55. [Latensi per aksi](05-per-role-300s-k6-22adff5a3ed0/latency.csv) · [Kas dan batch](05-per-role-300s-k6-22adff5a3ed0/cash-batches.csv) · [Rekap dan telemetri](05-per-role-300s-k6-22adff5a3ed0/verification.json).
- **6 per peran, 120 detik.** 264 transaksi diakui, 264 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 0, batch diverifikasi 0, jurnal serah terima cocok 0. Dashboard gagal 0/6. [Latensi per aksi](06-per-role-120s-k6-e5dce7455697/latency.csv) · [Kas dan batch](06-per-role-120s-k6-e5dce7455697/cash-batches.csv) · [Rekap dan telemetri](06-per-role-120s-k6-e5dce7455697/verification.json).
- **6 per peran, 120 detik.** 1404 transaksi diakui, 1404 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 6, batch diverifikasi 6, jurnal serah terima cocok 6. Dashboard gagal 0/30. [Latensi per aksi](06-per-role-120s-k6-eb6d3e8f1409/latency.csv) · [Kas dan batch](06-per-role-120s-k6-eb6d3e8f1409/cash-batches.csv) · [Rekap dan telemetri](06-per-role-120s-k6-eb6d3e8f1409/verification.json).
- **8 per peran, 120 detik.** 1811 transaksi diakui, 1811 tercatat, 0 diakui tanpa commit, 0 commit tanpa respons sukses. Anomali jurnal transaksi 0. Kas teller ditutup 8, batch diverifikasi 5, jurnal serah terima cocok 5. Dashboard gagal 0/46. [Latensi per aksi](08-per-role-120s-k6-5174b6356b89/latency.csv) · [Kas dan batch](08-per-role-120s-k6-5174b6356b89/cash-batches.csv) · [Rekap dan telemetri](08-per-role-120s-k6-5174b6356b89/verification.json).

## Pengaman dan diagnosis

- 4 per peran, 300 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 11.41%, PostgreSQL 15.99% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.13 core, memori tersedia minimum 7.45 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.
- 5 per peran, 120 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 12.19%, PostgreSQL 3.08% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.13 core, memori tersedia minimum 7.52 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.
- 5 per peran, 300 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 12.57%, PostgreSQL 3.35% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.15 core, memori tersedia minimum 7.55 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 0.
- 6 per peran, 120 detik ditargetkan. Watchdog menghentikan generator saat status container Contabo berubah. CPU p95 API 15.57%, PostgreSQL 4.28% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.23 core, memori tersedia minimum 7.47 GiB.
- 6 per peran, 120 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 17.32%, PostgreSQL 8.04% dari dua vCPU, waiter lock PostgreSQL p95 0. Generator p95 0.2 core, memori tersedia minimum 7.5 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 36.
- 8 per peran, 120 detik ditargetkan. Status container Contabo stabil sepanjang sampel. CPU p95 API 57.57%, PostgreSQL 17.69% dari dua vCPU, waiter lock PostgreSQL p95 2. Generator p95 0.41 core, memori tersedia minimum 7.48 GiB. Sebutan kode P2028 di log API selama jendela uji sebanyak 109.

Uji awal 8 per peran mengizinkan teller dalam satu koperasi memakai daftar nasabah yang bertumpang tindih. Uji pembanding membagi nasabah per petugas. Pada uji yang belum selesai atau memiliki angsuran kolektor yang gagal, skrip menyerahkan batch hanya jika semua penerimaan yang direncanakan selesai. Batch terbuka dilaporkan terpisah dari selisih rupiah.

Email staging diblokir untuk setiap putaran. Generator dihentikan, akun sintetis dinonaktifkan dan konfigurasi staging dipulihkan. Pada putaran 4 per peran, pemulihan pengaman email memerlukan percobaan ulang dan telah diverifikasi.

## Cara membaca batas aman

Masing-masing teller dan kolektor menjadwalkan satu nasabah per detik. Teller mencari rekening, mencatat setoran, penarikan, atau angsuran, lalu memuat bukti. Kolektor mencatat angsuran lalu memeriksa batch. Setiap back office memuat lima panel serentak setiap 30 detik dan memverifikasi batch setelah kas diserahkan. Pengujian menggunakan sesi yang sudah login dan anggota sintetis yang dilayani berulang.

Ambang layanan nasabah p95 ≤1 detik dan p99 ≤2 detik, dengan ≥98% target per peran selesai dalam jendela. Lima panel dashboard harus selesai pada p95 dan p99 ≤5 detik. Seluruh transaksi yang direncanakan harus selesai termasuk saat antrean dikuras, dengan rekonsiliasi tepat per penanda transaksi, saldo laci, batch, dan jurnal. Tahap 120 detik menguji kenaikan beban. Tahap 300 detik menguji kestabilan lebih lama.

Angka ini berlaku untuk profil tersebut. Perubahan jumlah koperasi, ukuran riwayat transaksi, waktu pelayanan, atau distribusi peran dapat mengubah hasil.
