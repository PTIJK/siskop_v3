# Uji transaksi dan PDF pada Hostinger staging KVM 2

7 Desember 2026. Generator k6 berada di Contabo. Target HTTPS melalui Cloudflare adalah empat koperasi sintetis pada Hostinger staging. API dan PostgreSQL berbagi VPS dua vCPU.

## Metode

Setiap tingkat dijadwalkan selama 60 detik, dengan jeda 8 detik antartingkat. Setoran dan pembayaran pinjaman masing-masing bernilai Rp1.000 dan diajukan bergantian. Pada pengulangan, generator menambahkan satu upload multipart per detik ke endpoint KTP anggota. Setiap PDF berukuran 256 KiB. Pengujian memakai penyimpanan lokal staging, tanpa OCR atau overlap backup.

Latensi adalah waktu respons lengkap dari generator pada permintaan berhasil. p95 dan p99 menggunakan nearest rank. Pengukuran mencakup jaringan, Cloudflare, API, dan penyimpanan.

## Latensi pengguna

| Tahap | Operasi | Berhasil / dicoba | p95 (ms) | p99 (ms) |
|---|---|---:|---:|---:|
| control2 | transactions | 121 / 121 | 128 | 179 |
| control2 | deposit | 61 / 61 | 128 | 198 |
| control2 | repayment | 60 / 60 | 118 | 179 |
| control5 | transactions | 301 / 301 | 81 | 138 |
| control5 | deposit | 151 / 151 | 81 | 272 |
| control5 | repayment | 150 / 150 | 82 | 130 |
| control10 | transactions | 594 / 594 | 150 | 1092 |
| control10 | deposit | 297 / 297 | 144 | 1092 |
| control10 | repayment | 297 / 297 | 153 | 1193 |
| pdf2 | transactions | 121 / 121 | 78 | 164 |
| pdf2 | deposit | 61 / 61 | 62 | 164 |
| pdf2 | repayment | 60 / 60 | 78 | 282 |
| pdf2 | pdf | 61 / 61 | 218 | 446 |
| pdf5 | transactions | 301 / 301 | 82 | 164 |
| pdf5 | deposit | 151 / 151 | 104 | 174 |
| pdf5 | repayment | 150 / 150 | 80 | 122 |
| pdf5 | pdf | 61 / 61 | 143 | 676 |
| pdf10 | transactions | 601 / 601 | 71 | 114 |
| pdf10 | deposit | 301 / 301 | 63 | 113 |
| pdf10 | repayment | 300 / 300 | 74 | 114 |
| pdf10 | pdf | 61 / 61 | 110 | 248 |

control berarti transaksi saja. pdf berarti transaksi dengan upload. Angka pada nama tahap adalah target transaksi per detik. Baris transactions menggabungkan setoran dan pembayaran. Iterasi yang tidak sempat dikirim tercatat di kolom drops pada latency.csv.

## Aktivitas disk

| Tahap | Jendela (s) | Baca (IOPS) | Tulis (IOPS) | Tulis (MiB/s) | Waktu baca/tulis per operasi (ms) | Disk sibuk (%) | CPU iowait (%) |
|---|---:|---:|---:|---:|---:|---:|---:|
| control2 | 54.44 | 0.02 | 7.72 | 0.076 | 0.22 | 0.13 | 0.05 |
| control5 | 55.44 | 0.04 | 16.42 | 0.139 | 0.17 | 0.23 | 0.1 |
| control10 | 59.49 | 0.05 | 32.49 | 0.239 | 0.19 | 0.5 | 0.2 |
| pdf2 | 55.42 | 0.0 | 12.79 | 0.262 | 0.2 | 0.13 | 0.05 |
| pdf5 | 55.45 | 0.05 | 24.15 | 0.498 | 0.2 | 0.27 | 0.11 |
| pdf10 | 54.44 | 0.0 | 38.25 | 0.491 | 0.16 | 0.48 | 0.2 |

Rata-rata dihitung dari selisih penghitung kernel selama masing-masing tahap. Disk sda mencakup aktivitas seluruh VPS. Cache dan penulisan tertunda bisa memindahkan sebagian aktivitas ke tahap berikutnya. Urutan uji tetap dan tiap tingkat hanya diulang satu kali.

## Rekonsiliasi dan pemulihan

- Transaksi dicoba 2039, diakui HTTP 2039, dan tercatat 2039.
- Transaksi diakui tanpa commit 0, commit tanpa respons sukses 0, anomali jurnal 0. Setiap marker dibandingkan dengan transaksi dan jurnal POSTED dengan debit dan kredit masing-masing Rp1.000.
- Integritas seluruh fixture setelah uji: True untuk 4 koperasi.
- PDF diakui 183, file uji yang ditemukan dan dibersihkan 183, PDF diakui yang tidak ditemukan 0.
- Pengaman Contabo: tidak menghentikan runner. Hasil pemulihan email, timer, runner, dan file sintetis ada di verification.json.

Run k6-00193bd5bdc3. Revisi staging 1b10613ac18364a5b3d1501df3bd41dfa582f935.

## Interpretasi

Semua 2.039 transaksi yang dikirim masuk jurnal. Pada target 10 transaksi/detik tanpa PDF, k6 melewatkan 7 iterasi sebelum pengiriman. Dengan PDF, seluruh 601 transaksi dan 61 upload pada tahap tersebut berhasil. Penyebab selisih p99 antara kedua putaran belum terisolasi. Disk terukur sibuk rata-rata paling tinggi 0,50% per tahap. Hasil ini berlaku pada profil dan durasi uji ini.

Email staging diblokir selama pengujian lalu dipulihkan. Generator tidak mengirim trafik ke endpoint atau database produksi. Status container produksi Contabo stabil pada seluruh 83 sampel.
