# Deploy SISKOP

Untuk rilis rutin, siapkan akses merge ke `PTIJK/siskop_v3` dan akses baca Cloud Build di project `siskop-d0f8c` (region `asia-southeast2`).

1. **Buka PR ke `main`.** Tunggu GitHub Actions `CI / verify` lulus. Jika skema berubah, sertakan migrasi Prisma yang kompatibel dengan API versi sebelumnya selama pergantian container.
2. **Merge ke `main`.** Trigger `siskop-main-deploy` otomatis memulai rilis. Catat commit dan Build ID di [Cloud Build History](https://console.cloud.google.com/cloud-build/builds?project=siskop-d0f8c).
3. **Tunggu build `SUCCESS`.** Pipeline menjeda scheduler, menjalankan migrasi PostgreSQL dan mengganti API di Contabo, lalu menerbitkan situs tenant dan anggota sebelum situs pusat. Setelah pengecekan akhir, pipeline mengaktifkan scheduler kembali.
4. **Cek hasilnya.** Cocokkan commit dan Build ID pada [situs pusat](https://siskop-d0f8c.web.app/release.json), [App Hosting](https://siskop-tenants--siskop-d0f8c.asia-southeast1.hosted.app/release.json), dan [tenant uji](https://siskop-ci-smoke.koperasi.inovasijayakarsa.id/release.json). Uji fitur yang berubah di browser dengan akun uji. Untuk pembayaran, gunakan Xendit Test Mode.

[Diagram alur deploy](../../docs/architecture/deployment-flow.html)

## Kalau rilis gagal

- Buka langkah pertama yang gagal di Cloud Build. Jika tahap Contabo sudah dimulai, cek ketiga marker karena API dan situs bisa berada di versi berbeda.
- Untuk kegagalan sementara, minta operator menjalankan ulang `siskop-main-deploy` pada `main` setelah build dan rollout sebelumnya selesai. Jika kode perlu diperbaiki atau di-revert, buat PR baru. Pertahankan migrasi yang sudah terpasang.
- Jika migrasi, scheduler, atau Contabo bermasalah, teruskan Build ID ke operator. [Panduan Contabo](../contabo/siskop/README.md#live-operation) · [Konfigurasi Firebase dan scheduler](README.md)
