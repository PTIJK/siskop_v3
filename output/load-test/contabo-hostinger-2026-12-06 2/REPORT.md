# NexCoop — hasil kapasitas Hostinger dari Contabo

6 Desember 2026. Seluruh trafik uji diarahkan ke **Hostinger staging**; Contabo hanya menjadi generator.

## Hasil yang dapat dipakai

Baseline 30 menit selesai: **151,063 request, 0 gagal**. Semua tahap sampai **500 sesi anggota aktif + 36 staf aktif** lulus. Pada tahap tertinggi, beban selesai **151,56 request/detik**. Peak 500 ditahan lima menit; bukan 500 sesi selama keseluruhan 30 menit.

Dua percobaan peak dengan 120 staf dihentikan watchdog **di Contabo**. Tidak ada tahap peak lengkap yang dapat dipakai sebagai kapasitas lulus. **Kapasitas 120 staf / 1.000 anggota aktif dan batas maksimum absolut Hostinger belum ditetapkan.** Latency selama run yang terputus tetap disertakan, tetapi penyebabnya tidak dapat diatribusikan hanya ke Hostinger.

Kampanye login selesai dan terverifikasi: **30 login/detik** adalah tingkat tertinggi yang lulus dari pilihan yang diuji; **40/detik tidak lulus** latency dan dropped arrivals. Profil login diuji terpisah dari trafik baca/tulis baseline.

## Lokasi dan metode

- Generator: Contabo `vmi3303548`, 6 logical CPU, sekitar 11,68 GiB RAM yang terlihat oleh OS. Trace jaringan menunjukkan `colo=SIN`, `loc=SG`; ini mengonfirmasi jalur keluar Singapore, bukan audit lokasi fisik datacenter.
- Target: Hostinger `srv2242978`, `https://loadtest13-01.nextcoop.tech` sampai `loadtest13-12.nextcoop.tech`, melalui Cloudflare. API/PostgreSQL tetap di jaringan Docker staging Hostinger. Tailscale dipakai untuk kendali/observasi SSH.
- Tidak ada request beban ke aplikasi Contabo, query database produksi, migrasi/deploy aplikasi, perubahan DNS, atau perubahan konfigurasi service produksi.
- Cohort: 12 koperasi × 500 anggota = 6.000 anggota terdaftar, 120 akun staf. Database staging juga mempertahankan fixture lain; jumlah anggota yang tersimpan keseluruhan sekitar 14.500. Jumlah baris ini bukan jumlah pengguna aktif.
- Aktivitas anggota: dashboard, simpanan, riwayat transaksi/statement, pinjaman dan riwayat pembayaran pada detail pinjaman, profil. Aktivitas staf: baca/laporan, dashboard, serta setoran/pembayaran pinjaman sintetis Rp1.000.
- Think time 2–5 detik setelah setiap aksi API; satu VU adalah sesi pengguna dengan jeda, bukan satu request HTTP yang selalu sedang berjalan. Ini bukan uji render browser atau fanout seluruh halaman.
- Staf baseline: 36 aktif dari 120 akun terdaftar. Campuran aksi staf dikonfigurasi sekitar 70% baca/laporan, 20% dashboard, 10% tulis per siklus; proporsi per tahap pendek dapat bervariasi.
- Login memakai bcrypt cost normal aplikasi (10), 10/20/30/40 kedatangan per detik; masing-masing hold 60 detik. Login staf dengan password dan central login/handoff tidak termasuk.
- Latency: waktu klien sampai body dibaca dan JSON divalidasi, termasuk waktu koneksi/antrean. p95/p99 dihitung nearest-rank dari request individual, termasuk respons gagal. Warmup tidak masuk custom measured metrics.
- Kriteria: p95 baca/auth <1.000 ms; tulis/login <2.000 ms; dashboard/laporan <5.000 ms; unexpected errors <0,5%. p99 dilaporkan tanpa mengarang ambang baru. Per-koperasi dan per-menit juga diperiksa.

Mulai pengukuran baseline: **06 Dec 2026 22:10:25 WIB**. Release: `1b10613ac18364a5b3d1501df3bd41dfa582f935`. k6: `k6 v2.4.0 (commit/dd9395906d, go1.26.11, linux/amd64)`.

## Baseline: load test bertahap

Ini baseline kapasitas yang lulus, bukan bukti bahwa breaking point server telah tercapai.

| Anggota aktif | Staf aktif | Hold | Request/detik | Baca anggota p95 / p99 ms | Baca staf p95 / p99 ms | Tulis p95 / p99 ms | Hasil |
|---:|---:|---:|---:|---:|---:|---:|---|
| 50 | 36 | 300 s | 24.16 | 80 / 202 | 77 / 118 | 103 / 204 | Lulus |
| 150 | 36 | 300 s | 52.05 | 107 / 283 | 93 / 272 | 145 / 474 | Lulus |
| 300 | 36 | 300 s | 95.80 | 81 / 263 | 90 / 181 | 84 / 221 | Lulus |
| 400 | 36 | 300 s | 122.42 | 95 / 288 | 94 / 284 | 92 / 294 | Lulus |
| 500 | 36 | 300 s | 151.56 | 143 / 376 | 119 / 396 | 160 / 422 | Lulus |

Pooled seluruh baseline: p95 **110 ms**, p99 **293 ms**, maksimum request **1488 ms**. Tidak ada p95 breach pada jendela menit penuh. Jendela baca terburuk memiliki p95 624 ms (staf pada menit pertama); nilai rata-rata keseluruhan tidak dipakai untuk menyembunyikannya.

![Latency dan beban baseline](baseline/01-latency-and-load.png)

![Throughput dan error](baseline/02-throughput-and-errors.png)

## Login: arrival-rate stress test

| Target login/detik | Hold lengkap | Login selesai | Respons gagal | Dropped iterations | p95 / p99 ms | Completed login/detik | SLO tahap |
|---:|---|---:|---:|---:|---:|---:|---|
| 10 | True | 600 | 0 | 0 | 247 / 432 | 10.00 | Lulus |
| 20 | True | 1200 | 0 | 0 | 229 / 437 | 19.98 | Lulus |
| 30 | True | 1800 | 0 | 0 | 1076 / 1415 | 29.96 | Lulus |
| 40 | True | 2241 | 0 | 159 | 5061 / 5190 | 34.37 | Tidak lulus |

Dropped iterations adalah kedatangan yang tidak dapat dijadwalkan oleh executor; jangan menyebutnya login berhasil. Periksa `login/analysis.json` untuk validitas kampanye. Recovery login adalah ramp 30 detik turun menuju 5/s, bukan hold tambahan pada 5/s.

**Login 10/20/30 per detik lulus. Pada 40/detik, p95 5.061 ms, p99 5.190 ms dan 159 kedatangan tidak terjadwal: tidak lulus walau respons yang selesai tidak memiliki error HTTP/business.** 30/detik adalah titik tertinggi yang lulus dari tingkat yang diuji; batas tepat di antara 30–40 belum dicari. Uji login terpisah dari 500 sesi baca/36 staf: jangan menjumlahkan dua hasil sebagai jaminan workload gabungan.

![Login latency dan dropped iterations](05-login-latency-and-drops.png)

![CPU target saat login](06-login-target-cpu.png)

CPU API saat login, berdasarkan sampel lima detik (persentase host dua-vCPU):

| Target login/detik | CPU API rata-rata | CPU API maksimum | CPU PostgreSQL maksimum |
|---:|---:|---:|---:|
| 10 | 28.20% | 33.11% | 1.70% |
| 20 | 54.33% | 59.60% | 0.92% |
| 30 | 75.74% | 95.94% | 1.25% |
| 40 | 95.87% | 97.02% | 1.98% |

Pada 40 login/detik API mencapai hampir seluruh kapasitas dua-vCPU, bersamaan dengan pertumbuhan latency dan dropped arrivals. Ini bottleneck CPU target yang terlihat dalam profil login. Password verification merupakan kandidat utama berdasarkan jalur login, tetapi proporsi waktunya belum dipisahkan dengan profiler. CPU generator per interval pengamatan dan RAM-nya masih di bawah batas yang diberikan; throttling singkat tetap tercatat pada startup/burst.

## Resource baseline dan bottleneck

Pada baseline, CPU API maksimum **35.98% dari host dua-vCPU**, PostgreSQL maksimum **29.14%** (puncak masing-masing tidak harus terjadi bersamaan). RAM Hostinger tersedia minimum **6.29 GiB**. Tidak ada lock wait PostgreSQL yang tertangkap pada sampel; ini tidak membuktikan semua query bebas antrean.

Contabo selama baseline: CPU host maksimum **36.53%**, RAM tersedia minimum **6.54 GiB**. Peak memory k6 anggota **957.1 MiB**, staf **81.9 MiB**. Puncak memori per-unit tidak harus bersamaan.

Baseline tidak menemukan bottleneck yang membuat SLO gagal. API CPU meningkat saat sesi aktif bertambah, tetapi CPU/RAM saja tidak menetapkan penyebab latency. Antrean Prisma, durasi query SQL >200 ms, dan lag event loop proses API belum diinstrumentasi langsung. Grafik DB menunjukkan snapshot activity/waits, bukan antrean Prisma.

![Resource target dan generator](baseline/03-server-and-generator.png)

## Peak yang terputus — dikecualikan dari kapasitas lulus

| Percobaan | Request selesai | p95 / p99 ms | Stop di sumber | Status |
|---|---:|---:|---|---|
| aborted-peak-1 | 4267 | 1436 / 2177 | production_kernel_pressure | Tidak lengkap, tidak lulus kapasitas |
| aborted-peak-2 | 1409 | 2361 / 3127 | production_load_pressure | Tidak lengkap, tidak lulus kapasitas |

Walau CPU/RAM sumber masih memiliki headroom, indikator kernel/load melewati guard yang dipasang. Guard dipertahankan dan eskalasi dihentikan. Latency tinggi pada potongan run tersebut adalah observasi, bukan breaking point Hostinger yang telah tervalidasi.

![Safety stop pada sumber](04-interrupted-peak-safety.png)

## Integritas keuangan dan email

- Baseline: 1.800 attempt, 1.800 acknowledged, 1.800 committed. Tiap transaksi memiliki tepat satu journal entry, debit/kredit Rp1.000 yang seimbang, tanpa duplicate marker atau acknowledged commit yang hilang. Seluruh pemeriksaan saldo/jurnal 12 koperasi lulus.
- Smoke test terpisah: 424 request tanpa kegagalan, 19 transaksi acknowledged = 19 committed.
- Peak pertama terputus: 66 acknowledged = 66 committed. Peak kedua: 100 acknowledged, 101 committed. Satu request terinterupsi setelah commit sebelum client menerima hasil; tidak di-retry otomatis. Tidak ada acknowledged commit yang hilang atau anomali jurnal. Ini alasan respons dan commit direkonsiliasi terpisah.
- Endpoint email staging diblokir sebelum trafik dan dilindungi backstop jaringan sampai generator berhenti. Tidak ada test email yang dikirim. Konfigurasi mail dan job staging diverifikasi normal setelah test.

## Perlindungan Contabo dan pemulihan

- Headroom awal: 13 sampel selama sekitar 65 detik; CPU rata-rata 3,14%, maksimum 4,82%; RAM tersedia minimal 7,57 GiB; disk kosong 48,37 GiB.
- Sesuai persetujuan sesi, generator dibatasi total 4 GiB RAM dan 2 vCPU (anggota 3.584 MiB/150% CPU; staf 512 MiB/50% CPU). Ini batas proses sementara, bukan upgrade paket VPS atau alokasi RAM yang selalu terpakai.
- k6 berjalan sebagai nobody, Nice 19, CPU/IO weight rendah, filesystem produksi tersembunyi, tanpa akses Docker socket/database. Hanya domain staging yang diterima skrip; egress unit dibatasi Cloudflare dan DNS.
- Watchdog: minimal 3 GiB RAM tersedia, CPU host maksimal 60%, I/O wait 5%, load1 4,5, batas full memory/IO PSI 0,5%/1%; dua sampel pressure memicu stop. Perubahan identitas/restart/OOM/health container produksi memicu stop segera. Deadline dan hilangnya heartbeat operator juga menghentikan generator.
- Sembilan container produksi dibandingkan terhadap baseline; identitas/start/restart/OOM/health tetap sama pada verifikasi akhir. Ini bukan pengukuran latency pelanggan produksi: endpoint dan database produksi sengaja tidak disentuh.
- Semua generator berhenti, file kredensial sementara di generator dibuang, instalasi k6 privat/override sesi dibersihkan. Backup/daily/health staging diverifikasi dan timer serta mail normal. Bukti ringkas: `final-verification.json`.

## Batas interpretasi

- Angka anggota terdaftar, VU aktif dengan think time, request yang sedang in-flight, dan login/detik adalah satuan berbeda. Tidak ada rumus otomatis yang mengubah hasil ini menjadi maksimum anggota terdaftar.
- Bukti yang kuat saat ini adalah baseline 6.000 anggota terdaftar dengan 500 anggota + 36 staf aktif dalam profil API tersebut; peak 500 ditahan lima menit. Belum ada validasi stabil untuk 120 staf, 1.000 anggota aktif, seluruh staf login password bersamaan, atau trafik browser penuh.
- Backup/daily jobs dipause saat pengukuran; overlap backup, multi-hour soak, data transaksi bertahun-tahun, upload/foto/PDF/OCR, serta integrasi eksternal bukan bagian dari uji. Data sintetis dan pola ini tidak menggantikan telemetry penggunaan pelanggan.
- Profil berbeda dari Node/Azure pada laporan sebelumnya; perbedaan regional, campuran request, think time dan definisi latency membuatnya bukan perbandingan A/B langsung.

## Berkas analisis

- `baseline/` dan `login/`: analysis JSON, request individual CSV, endpoint/per-stage/per-minute CSV, server/generator metrics, dan native k6 HTML. Native k6 HTTP duration berbeda dari custom full client time; gunakan CSV/custom charts untuk SLO yang dilaporkan.
- `aborted-peak-1/` dan `aborted-peak-2/`: bukti yang dikecualikan dari kapasitas lulus.
- Tidak ada password, refresh token, SSH key, atau fixture autentikasi dalam paket laporan.
- Optimasi fixture memakai [SharedArray bawaan k6](https://grafana.com/docs/k6/latest/javascript-api/k6-data/sharedarray/), untuk menghindari salinan seluruh daftar akun di setiap VU. Tidak ada dependency aplikasi yang ditambah.
