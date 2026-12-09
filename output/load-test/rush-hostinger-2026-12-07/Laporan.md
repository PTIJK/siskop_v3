# Jam sibuk dan tutup kas · Hostinger staging KVM 2

7 Desember 2026. Run k6-d2fa432b2314. Revisi 1b10613ac18364a5b3d1501df3bd41dfa582f935. Generator k6 di Contabo, mesin tujuan Hostinger srv2242978. Empat koperasi sintetis, masing-masing dengan 500 anggota terdaftar. Per koperasi satu teller, satu kolektor, satu manajer aktif.

## Profil pengujian

Setiap teller dan kolektor menjadwalkan satu pelayanan per detik selama 120 nasabah, secara berurutan per petugas. Teller mencari anggota dan rekening, mencatat transaksi tunai Rp1.000, kemudian memuat saldo atau detail pinjaman. Jenis transaksi bergantian antara setoran, penarikan dan angsuran. Kolektor memuat daftar binaan, menerima angsuran Rp1.000 lalu memuat ulang batch. Kedua peran melayani kembali anggota sintetis yang sama pada putaran berikutnya. P95 dan p99 adalah waktu dari awal hingga semua respons layanan selesai, termasuk jaringan dan parsing, pada flow berhasil. Durasi tidak mencakup interaksi manusia.

Manajer memuat ringkasan, keuangan, kualitas pinjaman, pasar, dan pendaftaran tertunda secara paralel setiap 30 detik. Menjelang tutup kas manajer memeriksa batch yang diserahkan dan memverifikasi uang diterima. Teller menghitung kas penutupan dari saldo awal dan respons berhasil. Jurnal diperiksa sesudah permintaan selesai.

## Latensi

| Flow | Selesai / dicoba | p95 (ms) | p99 (ms) |
|---|---:|---:|---:|
| Layanan teller keseluruhan | 480 / 480 | 395 | 507 |
| Layanan kolektor keseluruhan | 480 / 480 | 232 | 487 |
| Teller · setoran | 160 / 160 | 424 | 522 |
| Teller · penarikan | 160 / 160 | 272 | 343 |
| Teller · angsuran | 160 / 160 | 418 | 546 |
| Dashboard · selesai lima respons paralel | 24 / 24 | 502 | 606 |
| Tutup sesi kas | 4 / 4 | 41 | 41 |
| Serah batch kolektor | 4 / 4 | 100 | 100 |
| Verifikasi batch oleh manajer | 4 / 4 | 50 | 50 |

Untuk aksi tutup atau verifikasi dengan empat observasi, p95 dan p99 metode nearest rank sama dengan maksimum sampel.

## Rekonsiliasi kas dan batch

| Koperasi sintetis | Kas awal | Saldo teller / fisik | Selisih | Batch / diterima | Selisih batch | Status |
|---|---:|---:|---:|---:|---:|---|
| loadtest13-01 | 100.000 | 140.000 / 140.000 | 0 | 120.000 / 120.000 | 0 | VERIFIED |
| loadtest13-02 | 100.000 | 140.000 / 140.000 | 0 | 120.000 / 120.000 | 0 | VERIFIED |
| loadtest13-03 | 100.000 | 140.000 / 140.000 | 0 | 120.000 / 120.000 | 0 | VERIFIED |
| loadtest13-04 | 100.000 | 140.000 / 140.000 | 0 | 120.000 / 120.000 | 0 | VERIFIED |

Transaksi diakui 960, tercatat 960. Diakui tanpa commit 0, commit tanpa respons sukses 0, anomali jurnal transaksi 0. Pengujian mencocokkan penanda transaksi, sumber jurnal POSTED, debit/kredit, sesi teller atau batch yang tepat, dan jurnal serah-terima yang terpisah.

Kontrol keuangan lulus pada 4/4 koperasi. Status container produksi Contabo stabil di setiap sampel: True (34 sampel). Pengaman penghentian: tidak terpicu.

Batas interpretasi: ini uji API jam sibuk singkat. Waktu mengetik, antrean manusia, kehilangan koneksi perangkat, dan titik jenuh VPS tidak diukur. Email staging diblokir saat uji. Data transaksi sintetis tetap tersedia untuk audit.
