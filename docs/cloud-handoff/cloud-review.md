# Review lanjutan NexCoop di Cloud

Snapshot WIP `e2fe3a79b90bcdf53eda83b2d5b320551c5eb462` diverifikasi terhadap 199 entri manifest. Prisma dan shared types dibangun ulang. Database loopback disposable menerima 64 migrasi. Login HTTP lewat Auth emulator memulihkan sesi paid dan approved trial serta mempertahankan status setup. Akun pending tetap pada jalur menunggu. Browser login interaktif dan PWA terinstal masih memerlukan QA.

## Temuan COA

| ID | Hasil dan batasan |
| --- | --- |
| F1 | Direproduksi. Bunga Rp10 menambah saldo tetapi jurnalnya kosong. COA standar kini memberi mapping debit beban bunga dan kredit akun saldo simpanan. Mapping bunga yang sudah dipilih tenant dipertahankan. |
| F2 | Jurnal unposted menahan tutup buku. Repost kini mencakup simpanan, pencairan dan pembayaran pinjaman. Regresi memeriksa tanggal awal, periode tertutup, tidak ada duplikasi, dan tutup buku setelah pemulihan. Pembayaran dengan alokasi yang tidak bisa direkonsiliasi ditinggalkan untuk review. Jurnal yang sudah berstatus POSTED tidak ditulis ulang, termasuk kemungkinan pembayaran lama yang sempat terposting sebagian. |
| F3 | HARIAN menerima basis hari tersendiri. MARGIN harian/mingguan masih dihitung dari tenor bulan yang dibulatkan ke atas. Pada pokok Rp1 juta dan tarif tahunan 12%, 100 angsuran harian MARGIN memakai 4 bulan dan menghasilkan Rp40.000. HARIAN dengan tenor 100 hari menghasilkan Rp33.333,33. Basis hari kalender/operasional dan pembagi tahunan perlu disepakati. |
| F4 | Dashboard KOL kini memakai saldo pokok jadwal. Pinjaman tanpa jadwal memakai estimasi bagian pokok, sama seperti laporan portofolio. Dashboard tetap mengelompokkan menurut KOL, sedangkan laporan PAR memiliki bucket hari. |
| F5 | Batas setengah sen pada pinjaman dan simpanan direproduksi. Kalkulasi dipindah ke Decimal, dan pembagian SHU memakai Decimal dengan basis dan pembagian kolam yang sama. Basis SHU dan pengalokasian sisa pembulatan antaranggota tetap keputusan produk tersendiri. |
| F6 | Template lama hanya memiliki header Aset Tetap. Template kini menyertakan akun detail `1-2900 Aset Tetap Lainnya`. Tenant lama dapat membuatnya lewat Buat COA Standar, yang mempertahankan kode yang sudah dipakai. |
| F7 | Akun penyisihan tersedia. Otomasi penyisihan memerlukan persetujuan formula, basis, waktu pengakuan, dan pembalikan. |
| F8 | Jadwal membagi pokok dengan rasio total pinjaman. Untuk BUNGA anuitas Rp3 juta, 12% per tahun dan 12 bulan, bunga tiga angsuran yang diperiksa adalah Rp16.546,37, Rp16.546,37 dan Rp16.546,32 (awal, kedua, akhir). Pemisahan saldo menurun dan perlakuan jadwal lama yang sudah dibayar memerlukan keputusan sebelum perubahan. |
| F9 | Efisiensi penagihan membaca jumlah dibayar kumulatif atas angsuran yang jatuh tempo dalam periode. Reproduksi API pada fixture Oktober menunjukkan Rp0 sebelum pembayaran November dan Rp100 sesudahnya. Kas Oktober tetap Rp0. Arti historis efisiensi menunggu pilihan posisi akhir periode atau kohort dibayar hingga kini. |

## Audit per alur

| Alur | Yang tersedia | Gap atau bukti yang diperlukan |
| --- | --- | --- |
| Registrasi, trial, setup | Trial berpersetujuan, pemulihan workspace saat pembayaran dikonfirmasi, placeholder email billing, referral, panduan setup, Excel dengan konfirmasi, dataset Jatim lalu ODS | Replay browser login dan setup seluruh paket. Jalur migrasi berbantuan dan konfirmasi gateway riil masih di luar QA ini. |
| Anggota dan rekening | Registrasi anggota, identitas NIK, rekening `ACC-` dengan 10 digit acak, onboarding anggota, daftar/detail | Rancangan 3 digit koperasi + 7 digit anggota, migrasi nomor, pemetaan VA, kebutuhan foto KTP/foto anggota/WA lintas jalur, dan aturan dormant termasuk larangan tarik. |
| Setor, tarik, riwayat | Flow setor dan tarik, struk cetak, waktu dan petugas di struk, riwayat dan ekspor simpanan | Audit ujung ke ujung referensi transaksi, channel, saldo awal/akhir, serta koreksi yang mengacu sumber. Pembalikan jurnal manual tersedia dan belum mencakup seluruh koreksi transaksi operasional. |
| Kas teller dan kolektor | Kolektor memiliki penugasan, transaksi, pengajuan setoran, dan verifikasi selisih | Kas teller buka/tutup harian, denominasi, transfer brankas, dan audit aktivitas petugas perlu alur khusus. |
| Pinjaman | Produk, simulasi, pinjaman, pencairan tercatat, jadwal, pembayaran dan denda | Tahapan pembukaan bersaldo nol dan pencairan terpisah, tujuan pencairan, aturan denda sebelum penutupan, dan LOS perlu spesifikasi. |
| Jurnal, laporan, SHU | Buku akuntansi, laporan portofolio, jurnal koreksi manual, mapping COA, tutup/buka buku, empat kolam SHU | Rekonsiliasi riil dengan bank, kebijakan bunga/provisi, fee admin simpanan, dan porsi modal koperasi pada SHU perlu keputusan serta pengujian per kebijakan. |
| Mobile anggota | WIP yang terbawa mencakup PWA, saldo, simpanan, pinjaman dan profil | QA instalasi perangkat, pengajuan pinjaman/inquiry, transaksi transfer, dan tarik tanpa kartu. |
| KSU/POS | Scope multi-unit, konsolidasi dan modul Toko/POS, persediaan, kredit | Audit fitur yang lebih rinci setelah flow koperasi inti. |

Lingkungan tetap privat dan memakai fixture sintetis. Review ini tidak mengesahkan akuntansi, integrasi bank, atau kesiapan rilis.
