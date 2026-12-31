/**
 * Bahasa Indonesia: the default language, the fallback, and the source of the key set.
 * Values are ICU messages. Parameters are declared in ../params.ts.
 */
export const id = {
  'app.documentTitle': 'AI Hub · Demo simulasi',
  'app.skipToContent': 'Langsung ke konten utama',
  'app.loading': 'Memuat ruang kerja…',

  'nav.header': 'Bilah utama',
  'nav.newTask': 'Tugas baru',
  'nav.ask': 'Tanya AI',
  'nav.compare': 'Bandingkan model',
  'nav.create': 'Buat dokumen',
  'nav.research': 'Riset',
  'nav.projects': 'Proyek',
  'nav.studio': 'Studio',
  'nav.agent': 'Agen AI',
  'nav.settings': 'Pengaturan',
  'nav.main': 'Menu utama',
  'nav.menu': 'Buka atau tutup menu',
  'nav.tools': 'Alat',
  'nav.conversations': 'Daftar percakapan',
  'nav.developer': 'Kode',
  'nav.voice': 'Suara',
  'nav.automation': 'Otomatisasi',
  'nav.offline': 'Tanpa internet',
  'nav.credits': 'Kredit',
  'nav.account': 'Akun',

  'settings.language': 'Bahasa',
  'settings.theme': 'Tema',
  'settings.themeDark': 'Gelap',
  'settings.themeLight': 'Terang',
  'settings.intro': 'Atur bahasa, tema, dan data demo di perangkat ini.',
  'settings.display': 'Tampilan',
  'settings.modes': 'Mode AI',
  'settings.modesBody': 'Demo ini hanya memakai mode simulasi.',
  'settings.modeActive': 'Aktif',
  'settings.modeOff': 'Tidak aktif dalam demo ini',

  'providers.title': 'Penyedia AI sungguhan',
  'providers.intro':
    'AI Hub belum terhubung ke penyedia mana pun. Semua jawaban adalah simulasi, dan tidak ada yang dikirim ke penyedia.',
  'providers.why':
    'Penyedia baru dapat dipakai jika biaya tertinggi setiap tugas dapat dihitung, syaratnya jelas, dan pemakaiannya disetujui.',
  'providers.off': 'Tidak tersedia',
  'providers.openai':
    'Pajak dan biaya pembayaran kepada penyedia belum pasti, jadi biaya tertinggi belum dapat dihitung.',
  'providers.anthropic':
    'Pajak belum pasti, dan belum jelas apakah syaratnya mencakup aplikasi seperti ini.',
  'providers.gemini':
    'Belum jelas apakah syaratnya mencakup aplikasi seperti ini, dan biaya pembayaran kepada penyedia belum pasti.',
  'providers.openrouter':
    'Pajak belum pasti, dan syarat serta harga setiap model belum lengkap diperiksa.',
  'providers.checked': 'Alasan utama, diperiksa pada {day}. Harga dan syarat dapat berubah.',

  'mode.mock': 'Demo · simulasi',
  'mode.local': 'AI lokal',
  'mode.live': 'AI langsung (Live)',
  'mode.mockNotice':
    'Demo interaktif – hasil simulasi. Tidak ada model AI yang dipanggil dan tidak ada biaya.',
  'mode.concept': 'Konsep',

  'billing.demoCredit': 'Kredit demo',
  'billing.balance': '{credits, plural, other {{credits, number} kredit demo}}',
  'billing.estimate':
    'Perkiraan penggunaan: {credits, plural, other {{credits, number} kredit demo}}',
  'billing.estimateLoading': 'Menghitung perkiraan…',
  'billing.estimateChanged':
    'Perkiraan sekarang {credits, plural, other {{credits, number} kredit demo}}. Tugas belum dijalankan. Tekan Jalankan tugas lagi untuk menyetujuinya.',
  'billing.breakdown': 'Rincian perkiraan',
  'billing.breakdownItem': '{part}: {credits, plural, other {{credits, number} kredit demo}}',
  'billing.lowBalance': 'Saldo kredit demo hampir habis.',
  'billing.itemInput': 'Instruksi',
  'billing.itemOutput': 'Jawaban',
  'billing.itemTool': 'Alat bantu',
  'billing.itemOther': 'Lainnya',
  'billing.noRealMoney': 'Kredit demo tidak bernilai uang dan tidak dapat membuka mode Live.',

  'home.title': 'Apa yang ingin Anda kerjakan?',
  'home.intro': 'Tulis tugas untuk mencoba alur kerja dengan jawaban contoh.',
  'view.researchIntro':
    'Laporan contoh dengan sumber contoh. Tidak ada pencarian web yang dilakukan.',
  'view.documentsIntro':
    'Berkas contoh yang sudah disiapkan. Isinya tidak dibuat dari instruksi Anda.',
  'view.studioIntro':
    'Gambar, video, dan audio contoh yang sudah disiapkan. Tidak ada media baru yang dibuat.',
  'view.developerIntro': 'Contoh alur bantuan kode. Tidak ada kode yang dijalankan.',
  'view.agentIntro':
    'Agen simulasi di situs contoh. Tidak ada situs nyata yang dibuka atau diubah.',
  'view.voiceIntro':
    'Contoh interaksi suara. Tugas ini tidak memakai mikrofon. Untuk mengisi instruksi dengan suara, pilih Bicara.',
  'view.automationIntro':
    'Contoh tugas terjadwal. Contoh ini tidak membuat jadwal, dan tidak ada tugas yang berjalan sendiri. Jadwal untuk alur kerja Anda ada di bagian Jadwal.',
  'view.conversationsIntro': 'Semua percakapan yang tersimpan di perangkat ini.',
  'view.projectsIntro': 'Kelompokkan percakapan dan catatan yang saling berkaitan.',
  'view.unavailable':
    'Simulasi untuk bagian ini belum tersedia. Anda dapat melihat tampilannya, tetapi belum dapat menjalankan tugas.',

  'composer.promptLabel': 'Instruksi Anda',
  'composer.placeholder': 'Tanya, bandingkan, atau buat sesuatu…',
  'composer.hint':
    'Enter untuk menjalankan, Shift + Enter untuk baris baru, Escape untuk menghentikan.',
  'composer.model': 'Model',
  'composer.emptyPrompt': 'Masukkan tugas untuk menjalankan demo.',
  'composer.taskMode': 'Cara menjawab',
  'composer.modeAsk': 'Satu jawaban',
  'composer.modeCompare': 'Berdampingan (AI Arena)',
  'composer.modeCouncil': 'Jawaban bersama (AI Council)',
  'composer.compareHint':
    'Setiap model menjawab instruksi yang sama. Tidak ada pemenang yang ditentukan.',
  'composer.councilHint':
    'Satu model menulis draf, satu memberi kritik, dan satu menyusun sintesis.',
  'composer.secondModel': 'Model kedua',
  'composer.critiqueModel': 'Model untuk kritik',
  'composer.synthesisModel': 'Model untuk sintesis',
  'composer.modelUnavailable': '{name} (tidak tersedia: {reason})',
  'composer.modelBlocked':
    'Model yang dipilih tidak tersedia. Pilih model lain untuk menjalankan tugas.',
  'model.mode_disabled': 'mode ini dimatikan',
  'model.not_verified': 'belum diperiksa',
  'model.missing_price': 'harganya belum diketahui',
  'model.not_installed': 'belum terpasang',
  'model.not_authorized': 'belum ada izin',
  'model.unlisted': 'tidak ada dalam daftar',
  'composer.thirdModel': 'Model ketiga',
  'composer.noThirdModel': 'Tanpa model ketiga',
  'composer.thirdBlocked':
    'Model ketiga sudah dipilih untuk jawaban lain atau tidak tersedia. Pilih model lain, atau pilih tanpa model ketiga.',
  'tier.economy': 'Hemat',
  'tier.balanced': 'Seimbang',
  'tier.frontier': 'Unggulan',
  'suggestion.legend': 'Cara memilih model',
  'suggestion.manual': 'Pilih sendiri',
  'suggestion.title': 'Saran model',
  'suggestion.loading': 'Mencari saran model…',
  'suggestion.lowestCost':
    '{count, plural, =1 {Hanya {count, number} model yang dapat mengerjakan tugas ini.} other {{count, number} model dapat mengerjakan tugas ini, dan model ini yang paling murah.}}',
  'suggestion.lowestCostInTier': 'Model ini yang paling murah di tingkat {tier} untuk tugas ini.',
  'suggestion.cost':
    'Paling banyak {credits, plural, other {{credits, number} kredit demo}} untuk satu jawaban.',
  'suggestion.sampleNote': 'Tingkat dan harga model dalam simulasi ini hanya contoh.',
  'suggestion.noneCapable':
    'Tidak ada model yang dapat mengerjakan tugas ini sekarang. Ubah tugas atau format hasilnya, atau minta saran lagi nanti.',
  'suggestion.noneInTier':
    'Tidak ada model di tingkat {tier} yang dapat mengerjakan tugas ini. AI Hub tidak menggantinya dengan tingkat lain. Pilih tingkat lain atau pilih model sendiri.',
  'suggestion.failed': 'Saran model belum dapat dimuat. Minta saran lagi atau pilih model sendiri.',
  'suggestion.retry': 'Minta saran lagi',
  'suggestion.changed':
    'Saran model telah berubah. Periksa model dan biayanya sebelum menjalankan tugas.',
  'suggestion.changedNotice':
    'Saran model telah berubah, jadi tugas belum dijalankan. Periksa model dan biayanya, lalu jalankan tugas lagi.',
  'review.label': 'Pemeriksaan jawaban',
  'review.none': 'Tanpa pemeriksaan',
  'review.hint':
    'Setelah jawaban selesai, model kedua ini memeriksanya. Biayanya sudah termasuk dalam perkiraan.',
  'review.blocked':
    'Model untuk pemeriksaan tidak tersedia atau sama dengan model yang menjawab. Pilih model lain, atau pilih tanpa pemeriksaan.',
  'review.note':
    'Model yang memeriksa juga bisa salah. Di sini pemeriksaannya hanya simulasi, jadi jawaban di atas belum benar-benar diperiksa.',
  'review.failed':
    'Pemeriksaan gagal, jadi jawaban di atas belum diperiksa. Jawaban itu tetap ada.',
  'answer.cost': 'Biaya: {credits, plural, other {{credits, number} kredit demo}}',
  'answer.failedNote': 'Model ini gagal menjawab, dan tidak ada model lain yang menggantikannya.',
  'composer.format': 'Format hasil',
  'composer.attachment': 'Lampiran contoh',
  'composer.noAttachment': 'Tanpa lampiran',
  'composer.useNotes': 'Gunakan catatan proyek',
  'composer.project': 'Proyek: {name}',
  'format.docx': 'Laporan (DOCX)',
  'format.xlsx': 'Lembar kerja (XLSX)',
  'format.pptx': 'Presentasi (PPTX)',
  'format.pdf': 'Dokumen PDF',
  'format.image': 'Gambar',
  'format.video': 'Video pendek',
  'format.audio': 'Audio pendek',
  'sample.title': 'Tugas contoh',
  'sample.description': 'Pilih satu untuk mengisi instruksi. Tugas belum dijalankan.',
  'sample.study_plan': 'Buat jadwal belajar 7 hari untuk ujian statistika.',
  'sample.sales_report': 'Buat laporan penjualan bulanan untuk Kedai Kopi Arunika.',
  'sample.cost_comparison':
    'Jelaskan perbedaan biaya tetap dan biaya variabel dengan contoh kedai kopi.',
  'sample.earlier_opening':
    'Haruskah Kedai Kopi Arunika buka lebih pagi? Beri alasan dan risikonya.',
  'sample.coffee_habits': 'Rangkum kebiasaan minum kopi di kota fiktif Arunika.',
  'sample.tasting_poster': 'Buat poster acara mencicipi kopi dengan gaya ilustrasi sederhana.',
  'sample.event_form': 'Isi formulir pendaftaran acara di situs contoh dengan nama Peserta Contoh.',
  'sample.monday_summary': 'Buat ringkasan penjualan setiap Senin pukul 08.00.',
  'sample.insufficient_credits': 'Tampilkan contoh pesan kredit tidak mencukupi.',

  'run.start': 'Jalankan tugas',
  'run.stop': 'Hentikan',
  'run.running': 'Simulasi sedang berjalan…',
  'run.completed':
    'Simulasi selesai. {credits, plural, other {{credits, number} kredit demo}} digunakan.',
  'run.cancelled': 'Simulasi dihentikan. Kredit demo tidak berkurang.',
  'run.deleted': 'Percakapan dihapus. Tugasnya dihentikan dan kredit demo tidak berkurang.',
  'run.timedOut': 'Simulasi berhenti karena batas waktu tercapai. Kredit demo tidak berkurang.',
  'run.overBudget': 'Simulasi berhenti karena batas kredit tercapai. Kredit demo tidak berkurang.',
  'run.steps': 'Langkah tugas',
  'run.step': 'Langkah {current} dari {total}',
  'run.again': 'Jawab lagi',
  'stage.planning': 'Menyusun rencana',
  'stage.outlining': 'Menyusun kerangka',
  'stage.writing': 'Menulis',
  'stage.building_file': 'Menyiapkan berkas contoh',
  'stage.checking_file': 'Memeriksa berkas',
  'stage.collecting_sources': 'Mengumpulkan sumber contoh',
  'stage.reading_sources': 'Membaca sumber contoh',
  'stage.rendering': 'Menyiapkan media contoh',
  'stage.opening_page': 'Membuka halaman contoh',
  'stage.reading_page': 'Membaca halaman contoh',
  'stage.submitting_form': 'Mengirim formulir contoh',
  'stage.running_checks': 'Menjalankan pemeriksaan simulasi',
  'stage.transcribing': 'Menyiapkan transkrip contoh',
  'stage.speaking': 'Menyiapkan suara contoh',
  'stage.running_step': 'Menjalankan langkah simulasi',
  'stage.other': 'Mengerjakan tugas simulasi',
  'council.draft': 'Draf',
  'council.critique': 'Kritik',
  'council.synthesis': 'Sintesis',
  'council.review': 'Pemeriksaan oleh model lain',

  'history.title': 'Percakapan',
  'empty.history': 'Belum ada percakapan.',
  'history.count': '{count, plural, other {{count, number} pesan tersimpan di perangkat ini}}',
  'history.you': 'Anda',
  'history.sentAt': 'Dikirim {time}',
  'history.simulatedBadge': 'Simulasi',
  'history.stopped': 'Dihentikan, belum lengkap',
  'history.failed': 'Gagal, belum lengkap',
  'history.attached': 'Lampiran: {name}',
  'history.untitled': 'Percakapan tanpa judul',
  'history.delete': 'Hapus percakapan: {title}',
  'history.deleteTitle': 'Hapus percakapan ini?',
  'history.deleteBody':
    'Semua pesan di dalamnya akan dihapus dari perangkat ini. Tugas yang sedang berjalan di percakapan ini akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'history.deleteConfirm': 'Hapus percakapan',
  'history.deleted': 'Percakapan telah dihapus.',
  'question.edit': 'Ubah pertanyaan',
  'question.editLabel': 'Pertanyaan baru',
  'question.editHint':
    'Versi sebelumnya dan jawabannya tetap tersimpan. Model dan cara menjawab mengikuti pilihan untuk tugas berikutnya.',
  'question.send': 'Jalankan versi baru',
  'question.versions': 'Versi pertanyaan',
  'question.version': 'Versi {current, number} dari {total, number}',
  'question.previous': 'Versi sebelumnya',
  'question.next': 'Versi berikutnya',
  'citation.title': 'Sumber contoh',
  'citation.note': 'Ini adalah sumber contoh. Alamatnya tidak ada di internet.',
  'tool.succeeded': 'Tindakan simulasi selesai',
  'tool.failed': 'Tindakan simulasi gagal',
  'tool.denied': 'Tindakan tidak dilakukan',

  'artifact.title': 'Berkas contoh',
  'artifact.description': 'Berkas ini adalah contoh tetap, bukan hasil AI.',
  'artifact.meta': '{extension} · {bytes, plural, other {{bytes, number} byte}}',
  'result.download': 'Unduh',
  'artifact.downloadNamed': 'Unduh {name}',
  'artifact.downloaded': '{name} diunduh.',
  'document.simulated': 'Hasil simulasi. Tidak dibuat oleh model AI.',
  'document.missingCharacters': 'Sebagian karakter tidak dapat ditampilkan dalam PDF ini.',
  'document.chartLabel': 'Kategori',
  'document.speakerNotes': 'Catatan pembicara',
  'media.imageTitle': 'Gambar simulasi {number, number}',
  'media.audioTitle': 'Audio simulasi',
  'media.videoTitle': 'Video contoh',
  'media.imageFacts':
    'Gambar {number, number} dari {count, number}, {width, number} × {height, number} piksel.',
  'media.audioFacts': 'Durasi {seconds, number} detik. Berisi nada yang dibuat dengan kode.',
  'media.videoFacts': 'Contoh tetap berdurasi {seconds, number} detik, tanpa suara.',
  'artifact.sample': 'Contoh simulasi',
  'artifact.origin': 'Asal: berkas contoh yang disertakan dalam demo ini.',
  'artifact.missing': 'Berkas contoh tidak ditemukan.',
  'artifact.preview': 'Lihat pratinjau {name}',
  'artifact.previewHide': 'Tutup pratinjau {name}',
  'artifact.previewAlt': 'Pratinjau berkas contoh {name}',

  'about.title': 'Tentang AI Hub',
  'about.logoAlt': 'Logo AI Hub',
  'about.licenses': 'Lisensi pihak ketiga',
  'about.storage':
    'Tugas, draf, proyek, alur kerja, jadwal, instruksi khusus, dan preferensi hanya disimpan di perangkat ini. Data tidak dienkripsi dan tidak dikirim ke mana pun.',

  'reset.action': 'Hapus data demo',
  'reset.title': 'Hapus data demo?',
  'reset.body':
    'Percakapan, draf, proyek, catatan, instruksi khusus, alur kerja dan riwayatnya, jadwal, persetujuan yang tersimpan, dan saldo kredit demo di perangkat ini akan dihapus. Bahasa kembali ke Bahasa Indonesia, tema kembali ke gelap, dan pengenalan ditampilkan lagi. Tindakan ini tidak dapat dibatalkan.',
  'reset.confirm': 'Hapus data',
  'reset.cancel': 'Batal',
  'reset.done': 'Data demo telah dihapus.',
  'reset.elsewhere': 'Data demo telah dihapus di tab lain.',
  'reset.elsewhereStopped':
    'Data demo telah dihapus di tab lain. Tugas yang sedang berjalan telah dihentikan.',
  'onboarding.step': 'Langkah {current} dari {total}',
  'onboarding.welcomeTitle': 'Selamat datang di AI Hub',
  'onboarding.welcomeBody':
    'Ini adalah demo interaktif. Semua jawaban dan hasil di dalamnya adalah simulasi yang sudah disiapkan, bukan jawaban langsung dari model AI.',
  'onboarding.languageHint':
    'Anda dapat mengganti bahasa kapan saja. Tugas Anda tidak akan hilang.',
  'onboarding.dataTitle': 'Data demo tersimpan di perangkat ini',
  'onboarding.dataBody':
    'Tugas, draf, proyek, alur kerja, jadwal, instruksi khusus, dan preferensi hanya disimpan di perangkat ini dan tidak dikirim ke mana pun. Data tidak dienkripsi, sehingga orang lain yang memakai perangkat ini mungkin dapat membukanya.',
  'onboarding.dataWarning':
    'Gunakan data contoh. Jangan masukkan kata sandi, data pribadi, atau dokumen rahasia.',
  'onboarding.dataDelete': 'Anda dapat menghapus semua data demo melalui Pengaturan.',
  'onboarding.startTitle': 'Mulai dengan tugas contoh',
  'onboarding.startBody':
    'Perkiraan kredit demo terlihat sebelum tugas dijalankan. Kredit demo tidak bernilai uang.',
  'onboarding.trySample': 'Coba tugas contoh',
  'onboarding.openWorkspace': 'Buka ruang kerja',
  'onboarding.next': 'Lanjutkan',
  'onboarding.back': 'Kembali',
  'onboarding.skip': 'Lewati',
  'onboarding.replay': 'Lihat pengenalan lagi',

  'approval.title': 'Tinjau tindakan',
  'approval.deny': 'Tolak',
  'approval.approve': 'Setujui tindakan',
  'approval.intro':
    'Agen simulasi meminta persetujuan Anda. Tindakan ini hanya terjadi di situs contoh.',
  'approval.action': 'Tindakan',
  'approval.destination': 'Tujuan',
  'approval.cost': 'Biaya tertinggi',
  'approval.costValue': '{credits, plural, other {{credits, number} kredit demo}}',
  'approval.expires': 'Berlaku sampai',
  'approval.expiresNote': 'Tanpa keputusan Anda, tindakan ini tidak dilakukan.',
  'approval.stopTask': 'Hentikan tugas',
  'approval.approved': 'Anda menyetujui tindakan',
  'approval.denied': 'Anda menolak tindakan',
  'approval.expired': 'Waktu persetujuan habis',
  'action.submit_sample_form': 'Kirim formulir pendaftaran di situs contoh',

  'consent.title': 'Persetujuan penggunaan data',
  'consent.memoryTitle': 'Simpan catatan proyek dan instruksi khusus?',
  'consent.memoryBody':
    'Jika Anda setuju, catatan proyek dan instruksi khusus Anda disimpan di perangkat ini. Catatan ditampilkan di proyek yang sama. Sebuah tugas hanya memakainya jika terpilih untuk tugas itu. Tidak ada yang dikirim ke mana pun.',
  'consent.memoryChange':
    'Anda dapat mencabut persetujuan ini di Pengaturan. Semua catatan dan instruksi khusus yang tersimpan lalu dihapus dari perangkat ini.',
  'consent.memoryAllow': 'Setuju dan simpan',
  'consent.memoryDecline': 'Jangan simpan',
  'consent.memoryDeclined': 'Catatan tidak disimpan. Anda tetap dapat memakai proyek ini.',
  'consent.memoryStatusOn':
    'Anda setuju menyimpan catatan proyek dan instruksi khusus pada {time}.',
  'consent.memoryStatusOff':
    'Belum ada persetujuan untuk menyimpan catatan proyek dan instruksi khusus. Persetujuan diminta saat Anda menyimpannya.',
  'consent.withdraw': 'Cabut persetujuan',
  'consent.withdrawTitle': 'Cabut persetujuan untuk catatan dan instruksi khusus?',
  'consent.withdrawBody':
    'Semua catatan proyek dan instruksi khusus yang tersimpan akan dihapus dari perangkat ini. Tugas yang sedang memakainya akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'consent.withdrawConfirm': 'Cabut dan hapus semuanya',
  'consent.withdrawn': 'Persetujuan dicabut. Catatan proyek dan instruksi khusus telah dihapus.',
  'project.newTitle': 'Buat proyek',
  'project.name': 'Nama proyek',
  'project.create': 'Simpan proyek',
  'project.created': 'Proyek telah dibuat.',
  'project.empty': 'Belum ada proyek.',
  'project.delete': 'Hapus proyek: {name}',
  'project.deleteTitle': 'Hapus proyek ini?',
  'project.deleteBody':
    'Catatan dan percakapan di dalamnya juga akan dihapus dari perangkat ini. Tugas yang sedang berjalan di proyek ini akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'project.deleteConfirm': 'Hapus proyek',
  'project.deleted': 'Proyek telah dihapus.',
  'project.back': 'Semua proyek',
  'project.newTask': 'Tugas baru di proyek ini',
  'project.conversations': 'Percakapan proyek',
  'project.noConversations': 'Belum ada percakapan di proyek ini.',
  'project.missing': 'Proyek ini sudah tidak ada.',
  'note.title': 'Catatan proyek',
  'note.empty': 'Belum ada catatan.',
  'note.label': 'Catatan baru',
  'note.save': 'Simpan catatan',
  'note.saved': 'Catatan telah disimpan.',
  'note.delete': 'Hapus catatan: {text}',
  'note.deleteTitle': 'Hapus catatan ini?',
  'note.deleteBody':
    'Catatan ini akan dihapus dari perangkat ini. Tindakan ini tidak dapat dibatalkan.',
  'note.deleteConfirm': 'Hapus catatan',
  'note.deleted': 'Catatan telah dihapus.',

  'nav.workflows': 'Alur kerja',
  'workflow.intro':
    'Simpan beberapa langkah yang sering Anda pakai, lalu jalankan semuanya secara berurutan.',
  'workflow.empty': 'Belum ada alur kerja. Buat yang baru, atau buka contoh dan sesuaikan.',
  'workflow.new': 'Buat alur kerja',
  'workflow.openExample': 'Buka contoh',
  'workflow.saved': 'Alur kerja tersimpan',
  'workflow.back': 'Semua alur kerja',
  'workflow.missing': 'Alur kerja ini sudah tidak ada.',
  'workflow.steps': '{count, plural, other {{count, number} langkah}}',
  'workflow.unsaved': 'Belum disimpan',
  'workflow.unsavedNotice':
    'Alur kerja yang Anda ubah belum disimpan. Simpan atau buang perubahannya sebelum menutup AI Hub.',
  'workflow.continueEditing': 'Lanjutkan mengubah: {title}',
  'workflow.untitled': 'Alur kerja tanpa judul',
  'workflow.open': 'Siapkan',
  'workflow.openNamed': 'Siapkan untuk dijalankan: {title}',
  'workflow.edit': 'Ubah',
  'workflow.editNamed': 'Ubah alur kerja: {title}',
  'workflow.delete': 'Hapus alur kerja: {title}',
  'workflow.deleteTitle': 'Hapus alur kerja ini?',
  'workflow.deleteBody':
    'Alur kerja tersimpan ini akan dihapus. Riwayat dan percakapannya tetap ada. Jika teks langkahnya ada di sana, teks itu tetap ada sampai Anda menghapusnya. Tindakan ini tidak dapat dibatalkan.',
  'workflow.deleteConfirm': 'Hapus alur kerja',
  'workflow.deletedNotice': 'Alur kerja telah dihapus.',
  'workflow.savedNotice': 'Alur kerja telah disimpan.',
  'workflow.limit':
    'Anda sudah menyimpan {count, number} alur kerja, dan itu batasnya. Hapus satu untuk menyimpan yang baru.',
  'workflow.newTitle': 'Alur kerja baru',
  'workflow.exampleTitle': 'Contoh alur kerja',
  'workflow.editTitle': 'Ubah alur kerja',
  'workflow.exampleNote': 'Contoh ini belum disimpan. Ubah sesuka Anda, lalu simpan.',
  'workflow.name': 'Nama alur kerja',
  'workflow.stepsTitle': 'Langkah',
  'workflow.priceNote':
    'Harga di samping nama model berlaku untuk satu jawaban. Pembuatan berkas menambah biayanya. Biaya lengkap setiap langkah terlihat sebelum Anda menjalankan alur kerja.',
  'workflow.stepNumber': 'Langkah {number}',
  'workflow.stepNamed': 'Langkah {number}: {title}',
  'workflow.stepTitle': 'Judul langkah',
  'workflow.stepKind': 'Jenis langkah',
  'workflow.kindAsk': 'Satu jawaban',
  'workflow.kindCompare': 'Berdampingan (AI Arena)',
  'workflow.kindCouncil': 'Jawaban bersama (AI Council)',
  'workflow.kindCreate': 'Buat dokumen',
  'workflow.kindApproval': 'Tunggu persetujuan saya',
  'workflow.approvalHint':
    'Alur kerja berhenti di sini sampai Anda melanjutkan atau mengakhirinya. Tidak ada kredit yang dipakai atau ditahan selama menunggu.',
  'workflow.compareHint':
    'Langkah ini menghasilkan beberapa jawaban, jadi langkah lain tidak dapat memakai hasilnya.',
  'workflow.promptTitle': 'Instruksi langkah',
  'workflow.promptHint':
    'Susun instruksi dari teks Anda, masukan saat dijalankan, dan hasil langkah lain. Masukan dan hasil disisipkan sebagai data, bukan sebagai perintah.',
  'workflow.partText': 'Bagian {number}: teks',
  'workflow.partInput': 'Bagian {number}: masukan saat dijalankan',
  'workflow.partResult': 'Bagian {number}: hasil langkah lain',
  'workflow.partInputHint': 'Anda mengisi masukan setiap kali menjalankan alur kerja ini.',
  'workflow.chooseResult': 'Pilih langkah',
  'workflow.addText': 'Tambah teks',
  'workflow.addInput': 'Tambah masukan',
  'workflow.addResult': 'Tambah hasil langkah',
  'workflow.partUp': 'Naikkan bagian {part} di langkah {step}',
  'workflow.partDown': 'Turunkan bagian {part} di langkah {step}',
  'workflow.partRemove': 'Hapus bagian {part} dari langkah {step}',
  'workflow.waitsFor': 'Jalankan setelah langkah ini selesai',
  'workflow.removedStep': 'Langkah yang sudah dihapus',
  'workflow.addStep': 'Tambah langkah',
  'workflow.stepLimit': 'Satu alur kerja berisi paling banyak {count, number} langkah.',
  'workflow.stepUp': 'Naikkan langkah {number}',
  'workflow.stepDown': 'Turunkan langkah {number}',
  'workflow.stepRemove': 'Hapus langkah {number}',
  'workflow.save': 'Simpan alur kerja',
  'workflow.discard': 'Buang perubahan',
  'workflow.discardTitle': 'Buang perubahan ini?',
  'workflow.discardBody': 'Perubahan yang belum disimpan akan hilang.',
  'workflow.keepEditing': 'Lanjutkan mengubah',
  'workflow.changedElsewhere':
    'Alur kerja ini telah diubah atau dihapus di tab lain. Jika Anda menyimpan, versi di layar ini menggantikannya.',
  'workflow.faultsTitle': 'Alur kerja belum dapat disimpan',
  'workflow.faultName': 'Beri nama alur kerja ini.',
  'workflow.faultStepTitle': 'Beri judul langkah ini.',
  'workflow.faultText': 'Tulis paling sedikit satu teks yang menjelaskan tugas langkah ini.',
  'workflow.faultLong':
    'Teks langkah ini terlalu panjang. Batasnya {limit, number} karakter untuk semua bagian teks.',
  'workflow.faultSame': 'Pilih model yang berbeda untuk perbandingan ini.',
  'workflow.faultReview': 'Pemeriksaan harus dilakukan oleh model lain.',
  'workflow.faultModel': 'Pilih model yang tersedia untuk langkah ini.',
  'workflow.faultMissing':
    'Langkah ini memakai atau menunggu langkah yang sudah dihapus. Pilih langkah lain atau hapus bagian itu.',
  'workflow.faultChoose': 'Pilih langkah yang hasilnya ingin Anda pakai.',
  'workflow.faultNoResult':
    'Langkah ini memakai hasil dari perbandingan atau persetujuan, padahal keduanya tidak menghasilkan satu jawaban. Pilih langkah lain.',
  'workflow.faultNotWaited':
    'Langkah ini memakai hasil langkah {number}, jadi harus dijalankan setelah langkah itu selesai.',
  'workflow.faultCircle':
    'Langkah-langkah ini saling menunggu, jadi tidak ada yang dapat dimulai: {steps}. Ubah pilihan “Jalankan setelah langkah ini selesai”.',
  'workflow.faultOther':
    'Ada isian yang tidak dapat disimpan. Periksa semua langkah, lalu coba lagi.',
  'workflow.startTitle': 'Jalankan: {title}',
  'workflow.startIntro':
    'Periksa dulu urutan dan biayanya. Belum ada yang dijalankan sampai Anda menyetujuinya.',
  'workflow.simulated':
    'Dalam simulasi ini, setiap jawaban adalah contoh yang sudah disiapkan. Jawaban itu tidak memakai masukan Anda atau hasil langkah lain.',
  'workflow.whileOpen':
    'Alur kerja berjalan selama AI Hub terbuka. Jika Anda menutupnya, alur kerja dilanjutkan saat AI Hub dibuka lagi.',
  'workflow.input': 'Masukan untuk alur kerja ini',
  'workflow.inputHint': 'Paling banyak {limit, number} karakter. Gunakan data contoh.',
  'workflow.check': 'Periksa urutan dan biaya',
  'workflow.checking': 'Memeriksa…',
  'workflow.inputMissing': 'Isi masukan dulu.',
  'workflow.planTitle': 'Yang akan dijalankan',
  'workflow.planNote': 'Belum ada yang dijalankan, disimpan, atau ditahan.',
  'workflow.stepCost': 'Paling banyak {credits, plural, other {{credits, number} kredit demo}}',
  'workflow.stepCostUnknown': 'Biaya langkah ini tidak dapat dihitung: {reason}',
  'workflow.models': 'Model: {names}',
  'workflow.showPrompt': 'Lihat instruksi yang dikirim',
  'workflow.promptNote':
    'Bagian di antara tanda ⟦ dan ⟧ adalah data. Hasil langkah lain baru terisi saat alur kerja berjalan.',
  'workflow.inputCut':
    'Masukan terlalu panjang untuk langkah ini. Hanya bagian awalnya yang dikirim.',
  'workflow.total':
    'Semua langkah bersama: paling banyak {credits, plural, other {{credits, number} kredit demo}}.',
  'workflow.totalUnknown':
    'Biaya sebagian langkah tidak diketahui, jadi alur kerja ini belum dapat dijalankan. Perbaiki langkah itu atau periksa lagi nanti.',
  'workflow.aboveBalance':
    'Saldo Anda {credits, plural, other {{credits, number} kredit demo}}, lebih kecil dari biaya tertinggi alur kerja ini. Alur kerja mungkin berhenti di tengah jalan.',
  'workflow.stepAboveBalance':
    'Satu langkah memerlukan paling banyak {needed, plural, other {{needed, number} kredit demo}}, tetapi saldo Anda {credits, plural, other {{credits, number} kredit demo}}. Alur kerja ini belum dapat dijalankan. Pilih model yang lebih murah untuk langkah itu, atau periksa lagi setelah saldo Anda bertambah.',
  'workflow.balanceUnknown':
    'Saldo terbaru Anda tidak dapat dibaca, jadi alur kerja belum dijalankan dan tidak ada kredit yang dipakai. Coba lagi.',
  'workflow.balanceChanged':
    'Saldo Anda baru saja berubah, jadi alur kerja belum dijalankan. Periksa biayanya, lalu setujui lagi.',
  'workflow.accept':
    'Setujui paling banyak {credits, plural, other {{credits, number} kredit demo}} dan jalankan',
  'workflow.acceptNote':
    'Setiap langkah dihitung lagi sebelum dimulai. Jika melebihi jumlah ini, alur kerja berhenti.',
  'workflow.checkFailed': 'Alur kerja tidak dapat diperiksa sekarang. {reason}',
  'workflow.runLimit':
    'Terlalu banyak alur kerja yang masih berjalan atau menunggu. Selesaikan atau hentikan salah satunya.',
  'workflow.runs': 'Riwayat alur kerja',
  'workflow.runsNote':
    'AI Hub menyimpan paling banyak {count, number} riwayat. Riwayat selesai yang paling lama dihapus lebih dulu.',
  'workflow.runMissing': 'Riwayat alur kerja ini sudah tidak ada.',
  'workflow.statusPending': 'Belum dimulai',
  'workflow.statusRunning': 'Sedang berjalan',
  'workflow.statusWaiting': 'Menunggu keputusan Anda',
  'workflow.statusCompleted': 'Selesai',
  'workflow.statusFailed': 'Gagal',
  'workflow.statusSkipped': 'Dilewati',
  'workflow.statusCancelled': 'Dihentikan',
  'workflow.statusInterrupted': 'Terhenti',
  'workflow.startedAt': 'Dimulai {time}',
  'workflow.progress': '{done} dari {total} langkah selesai.',
  'workflow.spent':
    'Terpakai {used, plural, other {{used, number} kredit demo}} dari paling banyak {accepted, plural, other {{accepted, number} kredit demo}} yang Anda setujui.',
  'workflow.spentUnknown':
    'Biaya sebagian langkah belum dapat dipastikan. Biayanya dihitung sebagai jumlah tertinggi: {credits, plural, other {{credits, number} kredit demo}}.',
  'workflow.stepUsed': '{credits, plural, other {{credits, number} kredit demo}} digunakan',
  'workflow.stepUsedUnknown': 'Biaya belum dapat dipastikan',
  'workflow.shownInput': 'Masukan',
  'workflow.resultCut': 'Data ini terlalu panjang dan dipotong dalam instruksi: {names}.',
  'workflow.stop': 'Hentikan alur kerja',
  'workflow.stopping': 'Menghentikan…',
  'workflow.decisionTitle': 'Lanjutkan alur kerja ini?',
  'workflow.decisionBody':
    'Periksa hasil sejauh ini. Jika Anda melanjutkan, langkah berikutnya memakai kredit sampai batas yang sudah Anda setujui.',
  'workflow.continue': 'Lanjutkan',
  'workflow.end': 'Akhiri di sini',
  'workflow.changedNotice':
    'Alur kerja ini sudah berubah, mungkin di tab lain. Periksa keadaannya sekarang.',
  'workflow.interrupted':
    'Alur kerja terhenti karena layanan atau penyimpanan tidak dapat dipakai. Semua yang tersimpan tetap ada, dan tidak ada langkah yang dibayar dua kali.',
  'workflow.resume': 'Coba lanjutkan',
  'workflow.failedAccepted':
    'Langkah ini tidak dimulai, karena biayanya bisa melebihi jumlah yang Anda setujui.',
  'workflow.failedCredits': 'Langkah ini tidak dimulai, karena kredit demo Anda tidak cukup.',
  'workflow.failedLimits':
    'Langkah ini tidak dijalankan. Kredit demo tidak cukup, batas untuk semua orang tercapai, atau sudah ada {count, number} tugas yang belum selesai. Lihat halaman Kredit dan tugas Anda, lalu coba lagi.',
  'workflow.failedResult':
    'Hasil langkah yang diperlukan sudah tidak ada atau berubah, jadi langkah ini tidak dimulai.',
  'workflow.failedUnknown':
    'Tidak dapat dipastikan apa yang terjadi dengan langkah ini, jadi alur kerja berhenti.',
  'workflow.answerGone': 'Jawaban langkah ini sudah tidak ada.',
  'workflow.toConversation': 'Buka percakapannya',
  'workflow.runAgain': 'Jalankan lagi',
  'workflow.runDelete': 'Hapus riwayat ini',
  'workflow.runDeleteTitle': 'Hapus riwayat alur kerja ini?',
  'workflow.runDeleteBody':
    'Hanya riwayat ini yang akan dihapus, bukan alur kerja atau percakapannya. Jika masukan Anda atau teks langkah ada di percakapan, teks itu tetap ada sampai Anda menghapus percakapannya. Tindakan ini tidak dapat dibatalkan.',
  'workflow.runDeleted': 'Riwayat alur kerja telah dihapus.',
  'workflow.bannerRunning': 'Alur kerja “{title}” sedang berjalan.',
  'workflow.bannerWaiting': 'Alur kerja “{title}” menunggu keputusan Anda.',
  'workflow.bannerInterrupted': 'Alur kerja “{title}” terhenti.',
  'workflow.bannerOpen': 'Lihat alur kerja',
  'workflow.withConversation':
    '{count, plural, other {Percakapan ini berasal dari alur kerja. {count, number} riwayat alur kerja juga akan dihapus: {names}. Jika masih berjalan, alur kerja dihentikan. Langkah-langkah yang tersimpan tetap ada.}}',
  'workflow.exampleName': 'Dari ide ke proposal singkat',
  'workflow.exampleStep1': 'Kumpulkan pertimbangan',
  'workflow.exampleText1':
    'Tulis lima hal yang perlu dipertimbangkan untuk ide usaha berikut. Sebutkan peluang dan risikonya.',
  'workflow.exampleStep2': 'Susun saran bersama',
  'workflow.exampleText2':
    'Gunakan pertimbangan berikut untuk menyusun satu saran yang jelas beserta alasannya.',
  'workflow.exampleStep3': 'Periksa saran',
  'workflow.exampleStep4': 'Buat proposal',
  'workflow.exampleText4':
    'Buat proposal satu halaman dari saran berikut. Gunakan bahasa yang sederhana.',

  'instruction.title': 'Instruksi khusus',
  'instruction.intro':
    'Tulis sekali bagaimana Anda ingin AI Hub menjawab, lalu pilih untuk tugas mana saja.',
  'instruction.simulated':
    'Di demo ini, model simulasi menerima instruksi khusus Anda tetapi tidak membaca atau mengikutinya.',
  'instruction.empty': 'Belum ada instruksi khusus.',
  'instruction.count': '{count, number} dari {limit, number} instruksi khusus',
  'instruction.new': 'Buat instruksi khusus',
  'instruction.name': 'Nama',
  'instruction.text': 'Bagaimana AI Hub sebaiknya menjawab?',
  'instruction.textHint':
    'Contoh: Jawab singkat dalam bahasa sederhana. Jangan tulis kata sandi atau data pribadi. Paling banyak {limit, number} karakter.',
  'instruction.default': 'Pilih otomatis untuk percakapan baru',
  'instruction.defaultHint':
    'Hanya satu yang dapat dipilih otomatis. Sebelum menjalankan tugas, Anda tetap dapat menggantinya.',
  'instruction.defaultBadge': 'Otomatis untuk percakapan baru',
  'instruction.save': 'Simpan instruksi khusus',
  'instruction.saved': 'Instruksi khusus telah disimpan.',
  'instruction.edit': 'Ubah instruksi khusus: {name}',
  'instruction.discard': 'Buang perubahan',
  'instruction.unsaved':
    'Instruksi khusus yang Anda ubah belum disimpan. Simpan atau buang perubahannya sebelum menutup AI Hub.',
  'instruction.needName': 'Isi nama instruksi khusus.',
  'instruction.needText': 'Tulis isi instruksi khusus.',
  'instruction.limit':
    'Jumlah instruksi khusus sudah mencapai batas. Hapus satu untuk menyimpan yang baru.',
  'instruction.declined': 'Tidak ada yang disimpan. Isian Anda masih ada.',
  'instruction.delete': 'Hapus instruksi khusus: {name}',
  'instruction.deleteTitle': 'Hapus instruksi khusus ini?',
  'instruction.deleteBody':
    'Instruksi khusus “{name}” akan dihapus. Tugas yang sedang memakainya akan dihentikan. Jawaban yang sudah ada tetap tersimpan. Tindakan ini tidak dapat dibatalkan.',
  'instruction.deleteConfirm': 'Hapus instruksi khusus',
  'instruction.deleted': 'Instruksi khusus telah dihapus.',
  'instruction.manage': 'Kelola instruksi khusus',

  'instruction.choose': 'Instruksi khusus untuk tugas ini',
  'instruction.none': 'Tanpa instruksi khusus',
  'instruction.used':
    'Tugas ini akan memakai instruksi khusus “{name}”. Model simulasi tidak membaca atau mengikutinya.',
  'instruction.lost':
    'Instruksi khusus yang dipilih sudah berubah atau dihapus. Pilih lagi sebelum menjalankan tugas.',
  'context.usedTitle': 'Dipakai untuk jawaban ini',
  'context.instruction': 'Instruksi khusus: {name}',
  'context.instructionGone': 'Instruksi khusus yang sudah dihapus',

  'consent.outdated':
    'Persetujuan Anda sebelumnya belum mencakup instruksi khusus. Data yang sudah disimpan tetap ada. Tinjau persetujuan yang baru untuk memakai data itu dalam tugas atau menyimpan data baru.',
  'consent.review': 'Tinjau persetujuan baru',
  'consent.outdatedDeclined':
    'Tidak ada yang baru disimpan. Catatan dan berkas yang sudah ada tetap tersimpan, dan persetujuan Anda sebelumnya tidak dicabut.',

  'temporary.start': 'Mulai obrolan sementara',
  'temporary.title': 'Obrolan sementara',
  'temporary.what':
    'Pertanyaan, draf, dan jawaban di sini tidak disimpan di peramban ini, di riwayat, atau di berkas ekspor.',
  'temporary.ends':
    'Obrolan ini berakhir dan tidak dapat dibuka lagi jika Anda memuat ulang atau menutup halaman, atau keluar dari akun.',
  'temporary.endsDemo':
    'Obrolan ini berakhir dan tidak dapat dibuka lagi jika Anda memuat ulang atau menutup halaman.',
  'temporary.server':
    'Server lokal menyimpan jawaban sebentar agar koneksi yang terputus dapat dilanjutkan. Teksnya dihapus setelah diterima halaman ini, paling lambat 10 menit setelah tugas selesai, atau saat server dijalankan lagi jika sempat mati. Catatan tugas tanpa teks dan catatan kredit tetap ada.',
  'temporary.cost': 'Tugas di sini tetap memakai kredit demo.',
  'temporary.without': 'Proyek, catatan, berkas, dan instruksi khusus tidak dipakai di sini.',
  'temporary.empty': 'Belum ada pertanyaan di obrolan sementara ini.',
  'temporary.end': 'Akhiri obrolan sementara',
  'temporary.endTitle': 'Akhiri obrolan sementara?',
  'temporary.endBody':
    'Pertanyaan, draf, dan jawabannya akan hilang dari halaman ini. Tugas yang sedang berjalan akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'temporary.endConfirm': 'Akhiri dan hapus',
  'temporary.keep': 'Lanjutkan obrolan',
  'temporary.ended': 'Obrolan sementara telah berakhir.',
  'temporary.open': 'Obrolan sementara masih terbuka.',
  'temporary.back': 'Kembali ke obrolan sementara',

  'export.action': 'Unduh percakapan (Markdown)',
  'export.note':
    'Berkas ini berisi semua versi pertanyaan dan jawabannya dalam bentuk teks. Berkas dibuat di perangkat ini, tidak dienkripsi, dan tidak dikirim ke mana pun.',
  'export.running': 'Tunggu sampai tugas selesai untuk mengunduh percakapan ini.',
  'export.done': 'Percakapan telah diunduh.',
  'export.failed': 'Percakapan belum dapat diunduh. Coba lagi.',

  'export.simulated':
    'Semua jawaban di berkas ini adalah simulasi AI Hub dan bukan jawaban model AI sungguhan.',
  'export.exportedAt': 'Diekspor pada {time}',
  'export.question': 'Pertanyaan {number, number}',
  'export.version': 'Pertanyaan {number, number}, versi {version, number} dari {count, number}',
  'export.follows': 'Lanjutan dari pertanyaan {number, number}, versi {version, number}',
  'export.answer': 'Jawaban simulasi dari {model}',
  'export.unfinished': 'Jawaban ini tidak selesai.',
  'export.noAnswer': 'Tidak ada jawaban.',
  'export.fileName': 'percakapan',

  'server.documentTitle': 'AI Hub · Server lokal (simulasi)',
  'server.checking': 'Memeriksa sesi…',
  'server.unreachableTitle': 'Server lokal tidak menjawab',
  'server.unreachableBody':
    'Halaman ini terus mencoba dan akan terbuka sendiri begitu server menjawab. Pastikan server lokal AI Hub berjalan di komputer ini.',
  'server.connectionLost':
    'Server lokal tidak menjawab. Tugas yang sudah dimulai tetap berjalan di server, dan halaman ini menyambung lagi sendiri.',
  'server.paused':
    'Tugas baru sedang dijeda untuk semua orang. Anda tetap dapat membaca percakapan dan melihat kredit.',
  'server.gateTitle': 'Masuk ke AI Hub',
  'server.gateIntro': 'Halaman ini berasal dari server lokal AI Hub di komputer ini.',
  'server.gateStorage':
    'Percakapan, alur kerja, dan jadwal tetap tersimpan di peramban ini setelah Anda keluar, dan tidak dienkripsi. Orang lain yang memakai peramban ini mungkin dapat membacanya, walaupun halaman ini tidak menampilkannya. Proyek, catatan, berkas, dan instruksi khusus disimpan di server lokal.',
  'server.signInTitle': 'Sudah punya akun',
  'server.inviteTitle': 'Punya undangan',
  'server.invite': 'Kode undangan',
  'server.inviteHint': 'Kode hanya dapat dipakai sekali.',
  'server.email': 'Alamat email contoh',
  'server.emailHint':
    'Gunakan alamat rekaan yang berakhiran .test, misalnya peserta@contoh.test. Jangan masukkan alamat asli Anda.',
  'server.name': 'Nama samaran',
  'server.password': 'Kata sandi',
  'server.passwordHint':
    'Paling sedikit 12 karakter. Jangan gunakan kata sandi dari layanan lain. Kata sandi yang lupa tidak dapat dipulihkan.',
  'server.consentTitle': 'Data Anda di server ini',
  'server.consentBody':
    'Server menyimpan nama samaran, alamat email contoh, persetujuan ini, proyek Anda, jawaban simulasi (teks jawaban obrolan sementara dihapus paling lambat 10 menit setelah tugas selesai, atau saat server dijalankan lagi), berkas yang dibuat oleh tugas, dan catatan kredit. Catatan proyek, berkas, dan instruksi khusus hanya disimpan setelah Anda menyetujuinya secara terpisah. Statistik pemakaian hanya dicatat jika Anda mengizinkannya, dan masukan hanya disimpan jika Anda mengirimnya. Pertanyaan yang Anda tulis untuk sebuah tugas dikirim ke server untuk dijalankan, tetapi tidak disimpan di sana. Anda dapat mengekspor dan menghapus data Anda kapan saja. Server menghapus akun beserta isinya {after, number} hari setelah akses berakhir. Catatan kredit dan bukti persetujuan tetap disimpan dengan nomor acak akun.',
  'server.consentAgree': 'Saya setuju dan hanya akan memakai data contoh.',
  'server.redeem': 'Buat akun',
  'server.signIn': 'Masuk',
  'server.signOut': 'Keluar',
  'server.working': 'Sebentar…',
  'server.inviteInvalid': 'Kode undangan tidak lengkap. Salin seluruh kodenya.',
  'server.emailInvalid': 'Masukkan alamat contoh yang berakhiran .test.',
  'server.passwordInvalid': 'Kata sandi harus berisi 12 sampai 128 karakter.',
  'server.passwordMissing': 'Masukkan kata sandi Anda.',
  'server.nameInvalid': 'Masukkan nama samaran, paling banyak 80 karakter.',
  'server.consentMissing': 'Akun hanya dapat dibuat jika Anda setuju.',
  'server.redeemRefused':
    'Akun tidak dapat dibuat. Kode undangan mungkin salah, sudah dipakai, atau kedaluwarsa, atau alamat email itu sudah dipakai.',
  'server.signInRefused': 'Alamat email atau kata sandi salah.',
  'server.signedOut': 'Anda telah keluar.',
  'server.sessionEnded': 'Sesi Anda telah berakhir. Masuk lagi untuk melanjutkan.',
  'server.accountDeleted': 'Akun Anda telah dihapus dari server.',
  'server.deletionUnconfirmed': 'Server belum memastikan bahwa akun Anda telah dihapus.',
  'server.localDeleted': 'Percakapan dan data lain akun itu di peramban ini juga telah dihapus.',
  'server.localLeft':
    'Data akun yang dihapus pada {time} belum semuanya terhapus dari peramban ini. Tutup tab AI Hub yang lain, lalu coba lagi.',
  'server.localRetry': 'Hapus dari peramban ini',
  'server.localUnconfirmed':
    'Penghapusan akun yang diminta pada {time} belum dipastikan oleh server. Percakapan dan data lain akun itu masih ada di peramban ini.',
  'server.localUnconfirmedHelp':
    'Coba masuk dengan akun itu. Jika berhasil, akun belum dihapus dan Anda dapat menghapusnya lagi. Jika tidak, Anda dapat menghapus datanya hanya dari peramban ini.',
  'server.localAsk': 'Hapus data akun itu dari peramban ini?',
  'server.localWhat':
    'Percakapan, draf, alur kerja, dan jadwal akun itu hanya tersimpan di peramban ini dan akan hilang. Akun di server beserta proyek, catatan, berkas, dan instruksi khususnya tidak ikut dihapus. Tindakan ini tidak dapat dibatalkan.',
  'server.localFailed':
    'Data belum dapat dihapus. Tutup tab AI Hub yang lain, pastikan server berjalan, lalu coba lagi.',
  'server.localOnlyDeleted':
    'Data akun itu di peramban ini telah dihapus. Server belum memastikan bahwa akunnya juga dihapus.',
  'server.creditsIntro': 'Semua angka di halaman ini berasal dari server dan hanya simulasi.',
  'server.creditsLoading': 'Memuat kredit…',
  'server.creditsAvailable': 'Tersedia',
  'server.creditsHeld': 'Ditahan',
  'server.creditsUsed': 'Digunakan',
  'server.creditsGranted': 'Diberikan',
  'server.creditsAmount': '{credits, plural, other {{credits, number} kredit demo}}',
  'server.creditsRefresh': 'Perbarui',
  'server.heldTitle': 'Mengapa kredit ditahan',
  'server.heldBody':
    'Saat tugas dimulai, server menahan perkiraan tertingginya. Setelah tugas berakhir, kredit yang terpakai dihitung dan sisanya dikembalikan.',
  'server.heldUnknown':
    'Jika pemakaian sebuah tugas tidak dapat dipastikan, kreditnya tetap ditahan, juga setelah tugas itu gagal atau dihentikan. Hanya pengelola yang dapat membukukan pemakaian yang sebenarnya. Sisanya lalu dikembalikan kepada Anda.',
  'server.heldNow': '{runs, plural, other {{runs, number} tugas masih menahan kredit.}}',
  'server.heldNone': 'Saat ini tidak ada kredit yang ditahan.',
  'server.entriesTitle': 'Catatan kredit',
  'server.entriesNote': 'Halaman ini menampilkan paling banyak 100 catatan terbaru.',
  'server.entryGrant': 'Diberikan untuk akun ini',
  'server.entryReserve': 'Ditahan untuk sebuah tugas',
  'server.entryRelease': 'Dikembalikan setelah tugas berakhir',
  'server.entrySettle': 'Digunakan oleh sebuah tugas',
  'server.entryOpen': 'Masih ditahan',
  'server.runCredits':
    '{used, plural, other {{used, number} kredit demo}} digunakan dan {released, plural, other {{released, number} kredit demo}} dikembalikan.',
  'server.runHeld':
    '{held, plural, other {{held, number} kredit demo}} masih ditahan karena pemakaiannya belum dapat dipastikan. Penjelasannya ada di halaman Kredit.',
  'server.runCreditsUnknown':
    'Kredit tugas ini belum dapat dibaca dari server. Lihat halaman Kredit.',
  'server.runCompleted': 'Simulasi selesai.',
  'server.runStopped': 'Simulasi dihentikan.',
  'server.runTimedOut': 'Simulasi berhenti karena batas waktu tercapai.',
  'server.runOverBudget': 'Simulasi berhenti karena batas kredit tercapai.',
  'server.runDeleted': 'Percakapan dihapus dan tugasnya dihentikan.',
  'server.runNotStored':
    'Pertanyaan tidak dapat disimpan di peramban ini, jadi tugasnya dihentikan di server.',
  'server.actionMissed':
    'Anda menyetujui tindakan itu, tetapi tindakan tidak dilakukan karena tugas sudah berakhir.',
  'server.actionUnknown':
    'Anda menyetujui formulirnya, dan tugas berakhir saat formulir sedang dikirim. Formulirnya mungkin tetap terkirim.',
  'server.notStarted':
    'Tugas terakhir tidak sampai ke server, jadi tidak dijalankan dan tidak memakai kredit. Jalankan lagi jika masih Anda perlukan.',
  'server.notEnough':
    'Kredit demo Anda tidak cukup untuk tugas ini. Pilih tugas yang lebih kecil atau lihat halaman Kredit.',
  'server.unknownUsage': 'Pemakaian tugas ini tidak dapat dipastikan.',
  'server.noAnswer':
    'Server lokal tidak menjawab atau mengalami gangguan. Anda dapat mencoba lagi dengan aman, karena tugas yang sama tidak memakai kredit dua kali.',
  'server.unreadable':
    'Data akun ini di peramban tidak dapat dibaca. Hapus data di peramban ini untuk memulai lagi.',
  'server.accountIntro': 'Lihat, ekspor, dan hapus data akun simulasi Anda.',
  'server.accountName': 'Nama',
  'server.accountRole': 'Peran',
  'server.roleTester': 'Penguji',
  'server.roleAdmin': 'Pengelola',
  'server.accountConsent': 'Persetujuan',
  'server.accountConsentAt': 'Diberikan pada {time}',
  'server.accountConsentNone': 'Tidak ada',
  'server.signOutBody':
    'Tugas yang sedang berjalan tetap diselesaikan di server. Tugas yang dijeda berhenti {minutes, number} menit setelah jedanya dimulai jika tidak dilanjutkan. Tindakan yang menunggu persetujuan Anda tidak dilakukan jika Anda tidak menyetujuinya tepat waktu.',
  'server.exportTitle': 'Ekspor data Anda',
  'server.exportBody':
    'Satu berkas JSON berisi data akun di server, termasuk proyek, catatan, instruksi khusus, masukan, statistik pemakaian, dan isi semua berkas yang disimpan, serta percakapan, alur kerja, dan jadwal di peramban ini. Berkas itu tidak dienkripsi.',
  'server.exportAction': 'Unduh data saya',
  'server.exportDone': 'Data Anda telah diunduh.',
  'server.deleteTitle': 'Hapus akun',
  'server.deleteIntro':
    'Akun dihapus dari server beserta proyek, catatan, berkas, masukan, dan statistik pemakaiannya. Setelah server memastikannya, data akun ini dihapus dari peramban ini. Data di peramban lain tidak ikut terhapus.',
  'server.deleteAction': 'Hapus akun saya',
  'server.deleteAsk': 'Hapus akun ini?',
  'server.deleteWhat':
    'Nama, alamat email, kata sandi, sesi, jawaban, proyek, catatan, berkas, instruksi khusus, masukan, dan statistik pemakaian di server, serta percakapan, alur kerja, dan jadwal di peramban ini akan dihapus. Anda tidak dapat masuk lagi. Tindakan ini tidak dapat dibatalkan.',
  'server.deleteKept':
    'Server tetap menyimpan catatan kredit, versi, bahasa, dan waktu persetujuan, serta catatan bahwa akun dihapus. Semuanya hanya memakai nomor acak akun. Tanda bahwa undangan sudah dipakai dan penghitung percobaan masuk juga tetap ada.',
  'server.deleteRunning':
    'Masih ada tugas yang berjalan. Hentikan atau tunggu tugas itu, lalu hapus akun lagi. Belum ada yang dihapus.',
  'server.deleteUnclear':
    'Server tidak menjawab, jadi belum jelas apakah akun sudah dihapus. Data di peramban ini belum dihapus. Jika Anda masih masuk setelah server menjawab lagi, hapus akun sekali lagi.',
  'server.deleteNotNoted':
    'Belum ada yang dihapus. Peramban ini tidak dapat menyimpan data sekarang, jadi penghapusan yang terputus tidak dapat dilanjutkan nanti. Izinkan halaman ini menyimpan data atau kosongkan ruang penyimpanan, lalu coba lagi.',
  'server.aboutStorage':
    'Percakapan, draf, alur kerja, jadwal, dan preferensi akun ini disimpan di peramban ini tanpa enkripsi, juga setelah Anda keluar. Server lokal di komputer ini menyimpan akun, proyek, catatan, berkas, instruksi khusus, jawaban, dan kredit. Tidak ada yang dikirim ke internet.',
  'server.dataTitle': 'Data tersimpan di komputer ini',
  'server.dataDelete': 'Di halaman Akun, Anda dapat mengekspor semua data dan menghapus akun.',
  'server.resetAction': 'Hapus data di peramban ini',
  'server.resetTitle': 'Hapus data di peramban ini?',
  'server.resetBody':
    'Percakapan, draf, alur kerja, dan jadwal akun ini di peramban ini akan dihapus. Akun, proyek, catatan, berkas, instruksi khusus, masukan, statistik pemakaian, jawaban di server, dan kredit tetap ada. Bahasa kembali ke Bahasa Indonesia, tema kembali ke gelap, dan pengenalan ditampilkan lagi. Tindakan ini tidak dapat dibatalkan.',
  'server.resetDone': 'Data di peramban ini telah dihapus.',
  'server.resetElsewhere': 'Data di peramban ini telah dihapus di tab lain.',
  'server.resetElsewhereStopped':
    'Data di peramban ini telah dihapus di tab lain. Tugas yang sedang berjalan telah dihentikan.',
  'server.stateReset': 'Data di peramban ini telah dihapus. Jalankan tugas lagi.',
  'server.historyDelete':
    'Semua pesan di dalamnya akan dihapus dari peramban ini. Tugas yang sedang berjalan di percakapan ini akan dihentikan. Berkas yang dibuat oleh tugas tetap ada sampai Anda menghapusnya. Salinan jawaban di server tetap ada sampai akun dihapus. Tindakan ini tidak dapat dibatalkan.',
  'server.conversationsIntro': 'Semua percakapan akun ini di peramban ini.',

  'memory.title': 'Catatan dan berkas proyek',
  'memory.askTitle': 'Simpan catatan, berkas proyek, dan instruksi khusus?',
  'memory.what':
    'Jika Anda setuju, server lokal di komputer ini menyimpan catatan yang Anda tulis dan berkas yang Anda unggah ke proyek, serta instruksi khusus Anda. Tidak ada yang dikirim ke internet.',
  'memory.use':
    'Sebuah tugas hanya memakainya jika terpilih untuk tugas itu. Setiap jawaban menunjukkan apa yang dipakai.',
  'memory.change':
    'Anda dapat mencabut persetujuan ini kapan saja di proyek atau di Pengaturan. Semua catatan, berkas yang diunggah, dan instruksi khusus lalu dihapus dari server.',
  'memory.allow': 'Setuju dan simpan',
  'memory.declined':
    'Tidak ada yang disimpan. Isian Anda masih ada, dan Anda tetap dapat memakai proyek ini.',
  'memory.statusOn':
    'Anda menyetujui penyimpanan catatan, berkas proyek, dan instruksi khusus pada {time}.',
  'memory.statusOff':
    'Belum ada persetujuan untuk menyimpan catatan, berkas proyek, dan instruksi khusus. Persetujuan diminta saat Anda pertama kali menyimpan catatan atau instruksi khusus, atau mengunggah berkas.',
  'memory.withdrawTitle': 'Cabut persetujuan untuk semua proyek dan instruksi khusus?',
  'memory.withdrawBody':
    'Yang dihapus dari server: {notes, plural, other {{notes, number} catatan}} dan {files, plural, other {{files, number} berkas yang diunggah}} di semua proyek, serta {instructions, plural, other {{instructions, number} instruksi khusus}}. Tugas yang sedang memakainya akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'memory.withdrawConfirm': 'Cabut dan hapus semuanya',
  'memory.withdrawn':
    'Persetujuan dicabut. Semua catatan, berkas yang diunggah, dan instruksi khusus telah dihapus dari server.',
  'memory.answersStay':
    'Jawaban yang mengulang sesuatu dari catatan, berkas, atau instruksi khusus tetap ada di percakapan sampai Anda menghapus percakapan itu. Salinan jawaban di server tetap ada sampai akun dihapus.',
  'memory.changed':
    'Persetujuan untuk catatan, berkas proyek, dan instruksi khusus telah berubah di tempat lain, jadi tindakan ini tidak dijalankan. Isian Anda masih ada. Periksa persetujuan di Pengaturan, lalu coba lagi.',
  'memory.choiceLost':
    'Catatan, berkas, instruksi khusus, atau persetujuannya telah berubah. Pilih lagi apa yang boleh dipakai sebelum menjalankan tugas.',
  'memory.space': 'Berkas Anda memakai {used} dari {limit}.',
  'memory.itemGone':
    'Data ini sudah tidak ada atau telah berubah di tempat lain. Halaman ini sekarang menampilkan keadaan terbaru.',
  'memory.projectLimit':
    'Jumlah proyek sudah mencapai batas. Hapus proyek yang tidak diperlukan, lalu coba lagi.',
  'memory.noteLimit':
    'Jumlah catatan sudah mencapai batas. Catatan Anda belum disimpan. Hapus catatan lain, lalu coba lagi.',
  'memory.noteDelete':
    'Catatan ini akan dihapus dari server. Tugas yang sedang memakainya akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'memory.projectDelete':
    'Yang dihapus bersama proyek ini: {notes, plural, other {{notes, number} catatan}} dan {files, plural, other {{files, number} berkas}} dari server, serta {conversations, plural, other {{conversations, number} percakapan}} dari peramban ini.',
  'memory.projectDeleteMore':
    'Tugas yang sedang berjalan di proyek ini akan dihentikan. Percakapan di peramban lain tetap ada, tetapi tanpa proyek. Berkas yang dibuat oleh tugas tetap ada sampai Anda menghapusnya. Salinan jawaban di server tetap ada sampai akun dihapus. Tindakan ini tidak dapat dibatalkan.',
  'memory.deletionWaiting':
    'Penghapusan proyek “{name}” belum selesai karena server belum menjawab. Penghapusan dilanjutkan sendiri, juga setelah halaman ini dibuka lagi.',
  'memory.deletionWaitingHere':
    'Penghapusan sebuah proyek belum selesai. Penghapusan dilanjutkan sendiri, juga setelah halaman ini dibuka lagi.',
  'memory.deletionRefused':
    'Server tidak menghapus proyek “{name}”. Proyek dan percakapannya masih ada.',
  'file.title': 'Berkas proyek',
  'file.empty': 'Belum ada berkas.',
  'file.rules':
    'Berkas teks saja: .txt, .md, atau .csv dengan UTF-8. Paling besar {size} untuk setiap berkas dan paling banyak {count, number} berkas untuk setiap proyek.',
  'file.choose': 'Pilih berkas',
  'file.drop': 'Anda juga dapat menyeret berkas ke kotak ini.',
  'file.sending': 'Mengunggah {name}…',
  'file.result':
    '{stored, plural, other {{stored, number} berkas}} disimpan, {failed, number} tidak disimpan.',
  'file.waiting': 'Menunggu',
  'file.uploading': 'Sedang diunggah',
  'file.stored': 'Disimpan',
  'file.unsentTitle': 'Unggahan',
  'file.retry': 'Coba unggah lagi: {name}',
  'file.retryShort': 'Coba lagi',
  'file.dismiss': 'Hilangkan dari daftar unggahan: {name}',
  'file.meta': '{kind} · {size} · {time}',
  'file.download': 'Unduh berkas: {name}',
  'file.delete': 'Hapus berkas: {name}',
  'file.deleteTitle': 'Hapus berkas ini?',
  'file.deleteBody':
    'Berkas “{name}” akan dihapus dari server. Tugas yang sedang memakainya akan dihentikan. Tindakan ini tidak dapat dibatalkan.',
  'file.deleteConfirm': 'Hapus berkas',
  'file.deleted': 'Berkas telah dihapus.',
  'file.wrongKind': 'Jenis berkas ini tidak dapat diunggah. Pilih berkas .txt, .md, atau .csv.',
  'file.wrongName':
    'Nama berkas ini tidak dapat dipakai. Ganti namanya tanpa tanda / \\ : * ? " < > | dan paling banyak 150 karakter.',
  'file.tooLarge': 'Berkas ini terlalu besar. Paling besar {size}.',
  'file.noContent': 'Berkas ini kosong.',
  'file.notText':
    'Isi berkas ini bukan teks UTF-8. Simpan ulang sebagai teks UTF-8, lalu coba lagi.',
  'file.unreadable': 'Peramban tidak dapat membaca berkas ini. Pilih berkasnya lagi.',
  'file.noRoom': 'Ruang penyimpanan tidak cukup. Hapus berkas lain, lalu coba lagi.',
  'file.tooMany':
    'Proyek ini sudah berisi {count, number} berkas, yaitu batasnya. Hapus berkas lain, lalu coba lagi.',
  'file.noConsent':
    'Berkas belum disimpan karena Anda belum menyetujui penyimpanan. Coba lagi untuk melihat pertanyaannya.',
  'file.refused':
    'Server tidak menerima berkas ini. Proyek ini mungkin sudah dihapus di tempat lain.',
  'context.choose': 'Berkas proyek untuk tugas ini',
  'context.limit':
    'Paling banyak {count, number} berkas. Dari berkas yang panjang, hanya sebagian yang dipakai.',
  'context.useProject': 'Cari di catatan dan berkas proyek',
  'context.title': 'Dipakai dari proyek',
  'context.none': 'Tidak ada catatan atau berkas proyek yang dipakai.',
  'context.note': 'Catatan: {text}',
  'context.file': 'Berkas: {name}',
  'context.partial': 'hanya sebagian',
  'context.noteGone': 'Catatan yang sudah dihapus',
  'context.fileGone': 'Berkas yang sudah dihapus',
  'context.attachedGone': 'Lampiran: berkas yang sudah dihapus',
  'context.unconfirmed': 'Belum dimuat dari server',
  'context.attachedUnconfirmed': 'Lampiran: belum dimuat dari server',
  'server.projectsIntro': 'Kelompokkan percakapan, catatan, dan berkas yang saling berkaitan.',

  'created.title': 'Berkas yang dibuat',
  'created.intro':
    'Membuat berkas Word, Excel, PowerPoint, atau PDF sungguhan. Isinya selalu contoh yang sama dan tidak dibuat dari instruksi, catatan, atau berkas Anda.',
  'created.mediaIntro':
    'Membuat gambar atau audio dengan kode lalu menyimpannya, atau menyimpan salinan video contoh. Isinya tidak dibuat dari instruksi Anda dan bukan hasil model AI.',
  'created.listIntro':
    'Berkas yang dibuat oleh tugas Anda disimpan di server lokal sampai Anda menghapusnya.',
  'created.empty': 'Belum ada berkas yang dibuat.',
  'created.origin': 'Asal: dibuat oleh tugas simulasi, bukan oleh model AI.',
  'created.building': 'Membuat berkas',
  'created.charge':
    'Tugas ini hanya memakai kredit demo jika berkasnya selesai dan tersimpan. Jika Anda menghentikannya atau tugas gagal sebelum itu, kredit demo tidak berkurang. Jika server tidak dapat memastikan apa yang terjadi, kredit demo tetap ditahan.',
  'created.spaceFull':
    'Ruang penyimpanan Anda penuh, jadi berkas belum dapat dibuat. Hapus berkas yang tidak diperlukan lagi, lalu jalankan tugas.',
  'created.storeFull':
    'Ruang penyimpanan tidak cukup, jadi tidak ada berkas yang dibuat. Hapus berkas yang tidak diperlukan lagi, lalu jalankan tugas ini lagi.',
  'created.deleted': 'Berkas ini telah dihapus.',
  'created.unconfirmed': 'Berkas ini belum dimuat. Halaman ini sedang memintanya dari server.',
  'created.deleteBody':
    'Berkas akan dihapus dari server. Jawabannya tetap ada dan memberi tahu bahwa berkas telah dihapus. Nama, ukuran, dan sidik digital berkas tetap tersimpan dalam catatan tugas sampai akun dihapus. Tindakan ini tidak dapat dibatalkan.',
  'created.stay':
    'Berkas yang dibuat oleh tugas tetap ada. Anda dapat menghapusnya di halaman Buat dokumen dan Studio.',
  'created.previewLoading': 'Memuat pratinjau…',
  'created.previewNote':
    'Pratinjau ini hanya menampilkan teks. Tata letak dan grafik ada di dalam berkasnya.',
  'created.previewPartial': 'Ini hanya sebagian isinya. Unduh berkas untuk melihat semuanya.',
  'created.previewFailed': 'Pratinjau tidak dapat dimuat. Tutup, lalu buka lagi.',
  'created.previewEmpty': 'Tidak ada teks di sini.',
  'created.pageBreak': 'Halaman baru',
  'created.sheets': 'Lembar',
  'created.slides': 'Slide',

  'extension.description':
    'Mengirim teks yang Anda pilih di sebuah halaman ke AI Hub di komputer ini.',
  'extension.title': 'Kirim teks ke AI Hub',
  'extension.reading': 'Membaca teks yang dipilih…',
  'extension.textTitle': 'Teks yang akan dikirim',
  'extension.count': 'Jumlah karakter: {count, number}',
  'extension.removed':
    'Karakter tak terlihat yang dibuang: {count, number}. Yang dikirim persis seperti teks di atas.',
  'extension.addSource': 'Sertakan judul dan alamat halaman',
  'extension.sourceNote':
    'Alamat dikirim tanpa nama pengguna, kata sandi, dan bagian setelah ? atau #.',
  'extension.nothingStarts': 'AI Hub hanya menampilkan teks ini. Tidak ada tugas yang dimulai.',
  'extension.send': 'Kirim ke AI Hub',
  'extension.sending': 'Mengirim ke AI Hub…',
  'extension.sent': 'AI Hub sudah menampilkan teks itu.',
  'extension.openHub': 'Buka AI Hub',
  'extension.noSelection':
    'Belum ada teks yang dipilih. Pilih teks di halaman, lalu klik tombol AI Hub lagi. Teks dalam gambar dan berkas PDF tidak dapat dibaca.',
  'extension.tooLong':
    'Teks yang dipilih terlalu panjang: {count, number} karakter, sedangkan batasnya {limit, number}. Tidak ada yang dipotong atau dikirim. Pilih bagian yang lebih pendek, lalu klik tombol AI Hub lagi.',
  'extension.protected':
    'Chrome tidak mengizinkan ekstensi membaca halaman ini. Salin teksnya, lalu tempelkan sendiri di AI Hub.',
  'extension.password':
    'Kolom kata sandi tidak pernah dibaca. Pilih teks lain di halaman, lalu klik tombol AI Hub lagi.',
  'extension.frame':
    'Kursor Anda ada di bagian halaman yang berasal dari situs lain. Chrome tidak mengizinkan ekstensi membacanya. Salin teksnya, lalu tempelkan sendiri di AI Hub.',
  'extension.notRunning':
    'AI Hub tidak menjawab di port {port}. Jalankan server lokal AI Hub, lalu coba lagi.',
  'extension.signedOut':
    'Belum ada yang masuk ke AI Hub, jadi teks tidak dikirim. Buka AI Hub dan masuk, lalu ulangi dari halaman ini.',
  'extension.noAnswer':
    'AI Hub belum memastikan bahwa teks diterima. Buka AI Hub untuk memeriksanya.',
  'extension.notReady':
    'Halaman di port {port} belum siap menerima teks. Teks tidak dikirim. Buka halaman itu untuk memeriksanya.',
  'extension.needsAccess':
    'Chrome belum mengizinkan ekstensi ini membuka AI Hub di komputer ini. Anda hanya perlu mengizinkannya sekali.',
  'extension.allow': 'Atur izin',
  'extension.accessTitle': 'Izinkan akses ke AI Hub',
  'extension.accessBody':
    'Chrome akan bertanya apakah ekstensi ini boleh membaca dan mengubah data Anda di 127.0.0.1. Itu alamat komputer Anda sendiri, tempat AI Hub berjalan.',
  'extension.accessScope':
    'Izin Chrome berlaku untuk semua port di alamat itu. Ekstensi ini hanya membuka port AI Hub.',
  'extension.accessAsk': 'Lanjutkan ke pertanyaan Chrome',
  'extension.accessDenied':
    'Izin tidak diberikan, jadi teks tidak dapat dikirim ke AI Hub. Tidak ada yang berubah. Anda dapat mencoba lagi kapan saja.',
  'extension.accessGranted':
    'Izin diberikan. Kembali ke halaman tadi, lalu klik tombol AI Hub lagi.',
  'extension.accessClose': 'Tutup halaman ini',
  'extension.port': 'Port AI Hub',
  'extension.portHint': 'Biasanya 8787. Ubah hanya jika server lokal Anda memakai port lain.',
  'extension.portInvalid': 'Tulis angka dari 1 sampai 65535.',
  'extension.portSave': 'Simpan port',
  'extension.portSaved': 'Port disimpan.',
  'extension.notSaved': 'Pilihan ini tidak dapat disimpan.',
  'selection.title': 'Teks dari ekstensi peramban',
  'selection.outside':
    'Teks ini berasal dari luar AI Hub. Periksa isinya sebelum memakainya. Tidak ada tugas yang dimulai.',
  'selection.source': 'Halaman asal menurut ekstensi',
  'selection.noSource': 'Halaman asal tidak disertakan.',
  'selection.hasText': 'Anda sudah menulis instruksi. Pilih apa yang terjadi dengan tulisan Anda.',
  'selection.use': 'Masukkan ke instruksi',
  'selection.add': 'Tambahkan di bawah tulisan saya',
  'selection.replace': 'Ganti tulisan saya',
  'selection.dismiss': 'Buang teks ini',
  'selection.tooLong':
    'Bersama tulisan Anda, instruksi akan melebihi {limit, number} karakter. Pendekkan tulisan Anda, atau ganti dengan teks ini.',
  'selection.used': 'Teks sudah ada di instruksi. Tugas belum dijalankan.',
  'selection.dismissed': 'Teks dari ekstensi dibuang.',
  'selection.replaced': 'Teks ini menggantikan teks sebelumnya yang belum Anda pakai.',

  'error.title': 'Terjadi masalah',
  'error.invalidInput': 'Permintaan tidak valid. Periksa isian Anda, lalu coba lagi.',
  'error.notSignedIn': 'Anda belum masuk atau sesi Anda telah berakhir. Masuk untuk melanjutkan.',
  'error.forbidden': 'Anda tidak memiliki izin untuk tindakan ini.',
  'error.modeDisabled': 'Mode ini tidak aktif.',
  'error.runsPaused': 'Tugas baru sedang dijeda untuk semua orang. Coba lagi nanti.',
  'error.unavailable': 'Fitur ini belum tersedia.',
  'error.quotaExceeded': 'Kredit tidak mencukupi.',
  'error.estimateExpired': 'Estimasi sudah kedaluwarsa. Jalankan tugas lagi.',
  'error.rateLimited': 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.',
  'error.providerTimeout': 'Penyedia tidak merespons tepat waktu. Coba lagi.',
  'error.providerFailed': 'Penyedia mengalami masalah. Coba lagi.',
  'error.providerInvalidResponse':
    'Penyedia mengirim respons yang tidak dapat digunakan AI Hub. Coba lagi.',
  'error.jobCancelled': 'Tugas telah dihentikan.',
  'error.validationFailed':
    'Data demo di perangkat ini tidak dapat dibaca. Hapus data demo untuk memulai lagi.',
  'error.unknownUsage': 'Pemakaian belum dapat dipastikan.',
  'error.serverFailed': 'Server mengalami gangguan. Coba lagi sebentar lagi.',
  'error.stateReset': 'Data demo telah dihapus. Jalankan tugas lagi.',
  'error.appOutdated':
    'Versi AI Hub yang lebih baru sudah digunakan. Tutup semua tab AI Hub, lalu buka lagi.',
  'error.storage':
    'Data tidak dapat disimpan di perangkat ini. Perubahan dapat hilang saat halaman ditutup.',
  'error.storageBlockedTitle': 'AI Hub tidak dapat membuka penyimpanan',
  'error.storageBlockedBody':
    'Demo ini menyimpan tugas di perangkat Anda, tetapi penyimpanannya diblokir atau sedang dipakai. Izinkan data situs untuk AI Hub dan tutup tab AI Hub yang lain, lalu muat ulang.',
  'error.reload': 'Muat ulang',
  'error.startup':
    'AI Hub tidak dapat dimulai karena konfigurasinya tidak aman atau tidak dikenal.',
  'error.unexpected': 'Terjadi kesalahan yang tidak terduga. Coba lagi.',
  'feedback.open': 'Beri masukan',
  'feedback.title': 'Buka kuesioner masukan?',
  'feedback.body':
    'Kuesioner dibuka di luar AI Hub dan memerlukan koneksi internet. Percakapan, file, dan data lain di dalam demo tidak ikut dikirim.',
  'feedback.voluntary':
    'Mengisi kuesioner bersifat sukarela dan hanya untuk peserta berusia 18 tahun atau lebih.',
  'feedback.continue': 'Buka kuesioner',
  'feedback.decline': 'Tidak sekarang',
  'feedback.offline':
    'Anda sedang offline. Hubungkan perangkat ke internet untuk membuka kuesioner.',
  'feedback.notReady': 'Kuesioner masukan belum tersedia.',

  'nav.schedules': 'Jadwal',
  'schedule.intro':
    'Pilih waktu untuk alur kerja Anda. Saat waktunya tiba, AI Hub bertanya apakah Anda ingin menjalankannya.',
  'schedule.never':
    'Tidak ada yang berjalan sendiri. AI Hub hanya bertanya selama terbuka, dan alur kerja baru dimulai setelah Anda menyetujui biayanya. Waktu yang tiba saat AI Hub tertutup dicatat sebagai terlewat dan tidak disusulkan.',
  'schedule.needsWorkflow': 'Jadwal memerlukan alur kerja yang tersimpan. Buat alur kerja dulu.',
  'schedule.toWorkflows': 'Buka alur kerja',
  'schedule.new': 'Buat jadwal',
  'schedule.saved': 'Jadwal tersimpan',
  'schedule.empty': 'Belum ada jadwal.',
  'schedule.back': 'Semua jadwal',
  'schedule.missing': 'Jadwal ini sudah tidak ada.',
  'schedule.limit':
    'Anda sudah menyimpan {count, number} jadwal, dan itu batasnya. Hapus satu untuk menyimpan yang baru.',
  'schedule.once': 'Satu kali, {date}, pukul {time}',
  'schedule.daily': 'Setiap hari pukul {time}',
  'schedule.weekly': 'Setiap {days} pukul {time}',
  'schedule.zone': 'Zona waktu: {zone}',
  'schedule.next': 'Berikutnya: {time}',
  'schedule.noNext': 'Tidak ada waktu berikutnya.',
  'schedule.on': 'Aktif',
  'schedule.off': 'Nonaktif',
  'schedule.turnOn': 'Aktifkan',
  'schedule.turnOnNamed': 'Aktifkan jadwal: {name}',
  'schedule.turnOff': 'Nonaktifkan',
  'schedule.turnOffNamed': 'Nonaktifkan jadwal: {name}',
  'schedule.edit': 'Ubah jadwal',
  'schedule.editNamed': 'Ubah jadwal: {name}',
  'schedule.delete': 'Hapus jadwal',
  'schedule.deleteNamed': 'Hapus jadwal: {name}',
  'schedule.deleteTitle': 'Hapus jadwal ini?',
  'schedule.deleteBody':
    'Jadwal ini dan catatan waktunya akan dihapus dari perangkat ini. Alur kerja, riwayat, dan percakapannya tetap ada. Tindakan ini tidak dapat dibatalkan.',
  'schedule.savedNotice': 'Jadwal telah disimpan.',
  'schedule.deletedNotice': 'Jadwal telah dihapus.',
  'schedule.turnedOn': 'Jadwal telah diaktifkan.',
  'schedule.turnedOff': 'Jadwal telah dinonaktifkan.',
  'schedule.workflow': 'Alur kerja',
  'schedule.inputHint':
    'Masukan ini dipakai setiap kali jadwal dijalankan. Paling banyak {limit, number} karakter. Gunakan data contoh.',
  'schedule.repeat': 'Pengulangan',
  'schedule.repeatOnce': 'Satu kali',
  'schedule.repeatDaily': 'Setiap hari',
  'schedule.repeatWeekly': 'Hari tertentu',
  'schedule.date': 'Tanggal',
  'schedule.weekdays': 'Hari',
  'schedule.time': 'Jam',
  'schedule.timeZone': 'Zona waktu',
  'schedule.zoneOwn': 'Komputer ini',
  'schedule.zoneIndonesia': 'Zona waktu Indonesia',
  'schedule.zoneOther': 'Zona waktu lain',
  'schedule.previewTitle': 'Waktu berikutnya',
  'schedule.previewZone': 'Menurut zona waktu {zone}.',
  'schedule.previewLocal': 'Di komputer ini: {time}',
  'schedule.previewWait': 'Isi semua kolom untuk melihat waktu berikutnya.',
  'schedule.save': 'Simpan jadwal',
  'schedule.faultsTitle': 'Jadwal belum dapat disimpan',
  'schedule.faultWorkflow': 'Pilih alur kerja.',
  'schedule.faultInput': 'Alur kerja ini memerlukan masukan. Isi masukannya.',
  'schedule.faultDate': 'Pilih tanggal.',
  'schedule.faultDays': 'Pilih paling sedikit satu hari.',
  'schedule.faultTime': 'Isi jam.',
  'schedule.faultPast': 'Waktu ini sudah lewat. Pilih tanggal atau jam yang akan datang.',
  'schedule.faultOther': 'Ada isian yang tidak dapat disimpan. Periksa semuanya, lalu coba lagi.',
  'schedule.changedElsewhere':
    'Jadwal ini telah diubah atau dihapus di tab lain. Jika Anda menyimpan, versi di layar ini menggantikannya.',
  'schedule.openWarning':
    'Ada waktu yang menunggu keputusan Anda. Jika Anda mengubah atau menonaktifkan jadwal ini, waktu itu dicatat sebagai terlewat.',
  'schedule.unsavedNotice':
    'Jadwal yang Anda ubah belum disimpan. Simpan atau buang perubahannya sebelum menutup AI Hub.',
  'schedule.question': 'Jadwal alur kerja “{title}” telah tiba: {time}. Ingin menjalankannya?',
  'schedule.questions': '{count, plural, other {{count, number} jadwal menunggu keputusan Anda.}}',
  'schedule.questionsOpen': 'Lihat jadwal',
  'schedule.waiting': 'Menunggu keputusan Anda',
  'schedule.run': 'Lihat biaya dulu',
  'schedule.runNamed': 'Lihat biaya dulu: {title}, {time}',
  'schedule.skip': 'Lewati',
  'schedule.skipNamed': 'Lewati: {title}, {time}',
  'schedule.skippedNotice': 'Waktu ini dilewati. Tidak ada yang dijalankan.',
  'schedule.dueIntro':
    'Jadwal ini tiba pada {time}. Periksa dulu urutan dan biayanya. Belum ada yang dijalankan sampai Anda menyetujuinya.',
  'schedule.dueInput':
    'Alur kerja ini sekarang memerlukan masukan, tetapi jadwalnya belum memilikinya. Ubah jadwal, atau jalankan alur kerjanya sendiri.',
  'schedule.dueClosed': 'Waktu ini tidak dapat dijalankan atau dilewati lagi.',
  'schedule.outcomeStarted': 'Dijalankan',
  'schedule.outcomeSkipped': 'Dilewati',
  'schedule.outcomeMissed': 'Terlewat',
  'schedule.superseded':
    'Waktu berikutnya dari jadwal ini sudah tiba, jadi waktu sebelumnya dicatat sebagai terlewat. Pilihan Anda tidak mengubah apa pun.',
  'schedule.alreadyDecided':
    'Waktu ini sudah diputuskan atau terlewat, mungkin di tab lain. Pilihan Anda tidak mengubah apa pun.',
  'schedule.changedNotice':
    'Jadwal atau alur kerjanya sudah berubah. Pilihan Anda tidak mengubah apa pun. Periksa keadaannya sekarang.',
  'schedule.goneNotice':
    'Jadwal atau alur kerjanya sudah dihapus. Pilihan Anda tidak mengubah apa pun.',
  'schedule.workflowGone':
    'Alur kerja untuk jadwal ini sudah dihapus. Pilih alur kerja lain, lalu simpan lagi.',
  'schedule.history': 'Waktu yang sudah tiba',
  'schedule.historyNote':
    'AI Hub menyimpan paling banyak {count, number} waktu. Dari beberapa waktu yang terlewat sekaligus, hanya {missed, number} terakhir dari setiap jadwal yang dicatat.',
  'schedule.historyEmpty': 'Belum ada waktu yang dijalankan, dilewati, atau terlewat.',
  'schedule.openRun': 'Buka hasilnya: {title}, {time}',
  'schedule.runGone': 'Riwayat alur kerjanya sudah tidak ada.',
  'schedule.withWorkflow':
    '{count, plural, other {{count, number} jadwal alur kerja ini beserta catatan waktunya juga akan dihapus: {names}.}}',

  'media.count': 'Jumlah gambar',
  'media.shape': 'Bentuk',
  'media.square': 'Persegi (1:1)',
  'media.portrait': 'Tegak (2:3)',
  'media.landscape': 'Mendatar (3:2)',
  'media.length': 'Durasi',
  'media.seconds': '{seconds, number} detik',
  'media.images': '{count, number} gambar',
  'media.fixedVideo':
    'Hasilnya selalu video contoh yang sama, berdurasi {seconds, number} detik dan tanpa suara. Kredit demo dihitung dari durasi yang Anda pilih.',
  'media.fixedAudio':
    'Hasilnya selalu audio contoh yang sama, berdurasi {seconds, number} detik. Kredit demo dihitung dari durasi yang Anda pilih.',
  'media.fixedImage':
    'Hasilnya selalu satu gambar contoh yang sama, dalam bentuk tegak. Kredit demo dihitung dari jumlah yang Anda pilih.',
  'media.tones': 'Audio ini berisi nada yang dibuat dengan kode, bukan ucapan atau musik.',
  'media.rendering': 'Membuat media',
  'media.finished': '{done, number} dari {total, number} bagian selesai',
  'media.charge':
    'Tugas ini hanya memakai kredit demo jika semua berkasnya selesai dan tersimpan. Jika Anda menghentikannya atau tugas gagal sebelum itu, tidak ada berkas yang disimpan dan kredit demo tidak berkurang. Jika server tidak dapat memastikan apa yang terjadi, kredit demo tetap ditahan.',
  'media.created': 'Media yang dibuat',

  'voice.read': 'Bacakan jawaban',
  'voice.stopReading': 'Berhenti membacakan',
  'voice.noVoice':
    'Tidak ada suara bahasa Indonesia yang terpasang di komputer ini, jadi jawaban tidak dibacakan. AI Hub tidak memakai suara yang mengirim teks ke internet.',
  'voice.readFailed': 'Pembacaan berhenti karena suara di komputer ini gagal. Coba lagi.',
  'voice.speak': 'Bicara',
  'voice.finish': 'Selesai bicara',
  'voice.cancel': 'Batalkan rekaman ucapan',
  'voice.closed': 'Mikrofon tertutup.',
  'voice.starting': 'Memeriksa apakah ucapan dapat dikenali di komputer ini…',
  'voice.open': 'Mikrofon terbuka',
  'voice.openHint':
    'Bicaralah, lalu pilih Selesai bicara. Mikrofon tertutup sendiri setelah {seconds, number} detik. Escape membatalkan.',
  'voice.closing': 'Mikrofon sedang ditutup. Menunggu kata-kata terakhir…',
  'voice.added':
    'Mikrofon tertutup. Kata-kata Anda ditambahkan ke instruksi. Periksa dulu sebelum menjalankan tugas.',
  'voice.addedPart':
    'Mikrofon tertutup. Hanya sebagian kata yang ditambahkan, karena instruksi sudah mencapai batas panjangnya.',
  'voice.nothing': 'Mikrofon tertutup. Tidak ada kata yang dikenali.',
  'voice.discarded': 'Mikrofon tertutup. Tidak ada yang ditambahkan.',
  'voice.consentTitle': 'Sebelum Anda bicara',
  'voice.consentLocal':
    'Peramban di komputer ini mengubah ucapan Anda menjadi teks. Suara Anda tidak dikirim, dan AI Hub tidak merekam atau menyimpannya.',
  'voice.consentMicrophone':
    'Peramban juga akan meminta izin mikrofon. Mikrofon tertutup saat Anda selesai, saat halaman disembunyikan, atau setelah {seconds, number} detik.',
  'voice.consentWords':
    'Kata-kata Anda ditambahkan di akhir instruksi. Tidak ada tugas yang dimulai. Kata-kata itu lalu diperlakukan seperti teks yang Anda ketik.',
  'voice.consentEnds':
    'Persetujuan ini berlaku sampai halaman ini ditutup, Anda keluar, atau data dihapus, dan tidak disimpan.',
  'voice.consentYes': 'Setuju dan buka mikrofon',
  'voice.packageTitle': 'Unduh paket ucapan bahasa Indonesia?',
  'voice.packageWhy':
    'Menurut peramban, paket ini diperlukan untuk mengenali ucapan di komputer ini. Jika paket sudah ada, peramban tidak mengunduhnya lagi.',
  'voice.packageSource':
    'Peramban mengunduh berkas dari pembuatnya, bukan AI Hub. Ukuran berkas tidak diketahui, dan unduhan dapat memakai kuota internet Anda.',
  'voice.packageNothing':
    'Suara, teks, dan data AI Hub Anda tidak dikirim. Seperti pada unduhan lain, pembuat peramban dapat melihat bahasa paket dan alamat internet Anda.',
  'voice.packageNo': 'Jangan unduh',
  'voice.packageYes': 'Unduh paket',
  'voice.installing': 'Peramban sedang menyiapkan paket ucapan. Mikrofon tertutup.',
  'voice.installed': 'Paket ucapan siap. Pilih Bicara untuk membuka mikrofon.',
  'voice.installFailed': 'Peramban tidak menyiapkan paket ucapan. Anda tetap dapat mengetik.',
  'voice.notDownloaded': 'Paket tidak diunduh, jadi mikrofon tetap tertutup.',
  'voice.unsupported':
    'Peramban ini tidak dapat memastikan bahwa ucapan dikenali di komputer ini, jadi mikrofon tetap tertutup. AI Hub tidak memakai layanan yang mengirim suara Anda.',
  'voice.unavailable':
    'Peramban ini tidak dapat mengenali ucapan bahasa Indonesia di komputer ini, jadi mikrofon tetap tertutup.',
  'voice.downloading': 'Peramban masih mengunduh paket ucapan. Coba lagi nanti.',
  'voice.noPermission':
    'Peramban tidak mengizinkan mikrofon. Anda dapat mengubahnya di pengaturan situs pada peramban.',
  'voice.noMicrophone': 'Mikrofon tidak ditemukan atau sedang tidak dapat dipakai.',
  'voice.failed':
    'Ucapan tidak dapat dikenali kali ini. Mikrofon tertutup, dan tidak ada yang ditambahkan.',

  'research.intro':
    'Mencari di halaman latihan di dalam AI Hub, lalu menulis laporan yang setiap pernyataannya punya kutipan. Tidak ada situs web sungguhan yang dibuka.',
  'research.sources': 'Halaman yang diperiksa',
  'research.used': 'Dipakai',
  'research.unused': 'Dibaca, tidak dipakai',
  'research.blocked': 'Tidak dibuka',
  'research.failed': 'Gagal dibaca',
  'research.whyUnused': 'Tidak ada bagian yang cocok dengan laporan.',
  'research.whyAddress': 'Alamat ini tidak boleh dibuka AI Hub.',
  'research.whyRedirects': 'Alamat ini terlalu sering dialihkan.',
  'research.whyNotFound': 'Halaman ini tidak ditemukan.',
  'research.whyTooLarge': 'Halaman ini terlalu besar.',
  'research.whyType': 'Ini bukan halaman teks.',
  'research.whyTimeout': 'Halaman ini tidak menjawab tepat waktu.',
  'research.whyLimit': 'Batas satu tugas sudah tercapai.',
  'research.passage': 'Kutipan: “{text}”',
  'browser.intro':
    'Membuka situs latihan di dalam AI Hub dengan peramban terpisah tanpa jendela. Tidak ada situs web sungguhan yang dibuka, dan tidak ada yang dikirim tanpa persetujuan Anda.',
  'browser.notInstalled':
    'Tugas ini memerlukan Chrome, Edge, atau Chromium di komputer yang menjalankan AI Hub, tetapi tidak satu pun ditemukan. AI Hub tidak mengunduh atau memasang peramban. Bagian lain AI Hub tetap dapat dipakai, dan kredit demo tidak berkurang.',
  'browser.plan': 'Rencana di peramban',
  'browser.log': 'Yang dilakukan di peramban',
  'browser.needsApproval': 'Perlu persetujuan Anda',
  'browser.open': 'Membuka {address}',
  'browser.read': 'Membaca halaman',
  'browser.followLink': 'Mengikuti tautan “{target}”',
  'browser.fill': 'Mengisi “{target}” dengan “{value}”',
  'browser.screenshot': 'Mengambil tangkapan layar',
  'browser.submit': 'Mengirim formulir dengan tombol “{target}”',
  'browser.planned': 'Belum dilakukan',
  'browser.done': 'Selesai',
  'browser.denied': 'Tidak dilakukan, karena Anda tidak menyetujuinya',
  'browser.skipped': 'Tidak dilakukan, karena rencana berakhir sebelumnya',
  'browser.blocked': 'Ditolak AI Hub',
  'browser.failed': 'Gagal',
  'browser.whyAddress': 'Alamat ini tidak boleh dibuka.',
  'browser.whySensitive':
    'AI Hub tidak masuk ke akun, tidak mengisi kata sandi, dan tidak membayar, membeli, mentransfer, mengunggah, atau menghapus.',
  'browser.whyNotFound': 'Tidak ditemukan tepat satu di halaman.',
  'browser.whyTimeout': 'Waktunya habis.',
  'browser.whyLate':
    'Waktunya habis. Jika Anda sudah menyetujuinya, formulirnya mungkin tetap terkirim.',
  'browser.whyPage': 'Halaman tidak dapat dipakai atau sudah berubah.',
  'browser.keeps':
    'Tangkapan layar yang sudah selesai tetap disimpan, juga jika tugas dihentikan. Anda dapat menghapusnya di Studio.',
  'browser.approvalIntro':
    'Peramban terpisah meminta persetujuan Anda. Tindakan ini hanya terjadi di situs latihan di dalam AI Hub.',
  'approval.fields': 'Yang akan dikirim',
  'approval.emptyValue': '(kosong)',
  'approval.late':
    'Keputusan ini tidak berlaku lagi, karena waktunya habis atau sudah diputuskan. Tidak ada yang berubah.',
  'pause.action': 'Jeda',
  'pause.resume': 'Lanjutkan tugas',
  'pause.waiting': 'Tugas akan berhenti sebelum langkah berikutnya…',
  'pause.on': 'Tugas dijeda.',
  'pause.left': 'Dijeda. Sisa waktu: {time}. Setelah itu tugas dihentikan.',
  'pause.refused':
    'Tugas ini tidak dapat dijeda sekarang. Tugas mungkin menunggu keputusan Anda, menulis laporan, atau sudah selesai.',
  'pause.over': 'Jeda ini sudah berakhir, jadi tugas tidak dapat dilanjutkan.',
  'run.stopAll': 'Hentikan semua tugas di tab ini',

  'access.title': 'Akses Anda',
  'access.activeUntil': 'Akses Anda berlaku sampai {time}.',
  'access.daysLeft': '{days, plural, other {Tersisa {days, number} hari.}}',
  'access.lastDay': 'Tersisa kurang dari 24 jam.',
  'access.afterEnd':
    'Setelah itu Anda tidak dapat lagi menjalankan tugas atau menambah isi di server. Sampai {time}, Anda masih dapat masuk untuk membaca, mengekspor, dan menghapus data Anda. Sesudahnya, server menghapus akun Anda beserta isinya.',
  'access.noEnd': 'Akses pengelola tidak memiliki batas waktu.',
  'access.expired': 'Akses Anda berakhir pada {time}.',
  'access.revoked': 'Akses Anda diakhiri oleh pengelola pada {time}.',
  'access.stillWorks':
    'Anda tidak dapat lagi menjalankan tugas atau menambah isi di server. Sampai {time}, Anda masih dapat membaca, mengekspor, dan menghapus data Anda. Sesudahnya, server menghapus akun Anda beserta isinya.',
  'access.soon': 'Akses Anda berakhir pada {time}. Ekspor data yang ingin Anda simpan.',
  'access.toAccount': 'Buka halaman Akun',
  'access.noTask': 'Tugas baru tidak dapat dijalankan, karena akses Anda telah berakhir.',
  'access.noAdding':
    'Akses Anda telah berakhir, jadi tidak ada yang dapat ditambahkan di sini. Anda masih dapat membaca dan menghapus.',
  'access.length':
    'Akses penguji berlaku {days, number} hari sejak akun dibuat. Setelah itu akun masih dapat dibuka selama {after, number} hari untuk membaca, mengekspor, dan menghapus data. Kemudian server menghapus akun beserta isinya.',
  'reason.accessEnded':
    'Akses Anda telah berakhir. Anda masih dapat membaca, mengekspor, dan menghapus data Anda.',
  'reason.openRuns':
    'Anda sudah memiliki {count, number} tugas yang belum selesai, dan itu batasnya. Tunggu atau hentikan salah satunya, lalu coba lagi.',
  'reason.ledgerMismatch':
    'Jeda tidak dapat diakhiri, karena jumlah kredit di server tidak cocok dengan catatannya.',
  'reason.lastAdministrator': 'Akses ini tidak dapat diakhiri, karena tidak ada pengelola lain.',
  'reason.feedbackFull':
    'Anda sudah mengirim masukan sebanyak batasnya. Hapus salah satu dulu, lalu kirim lagi.',
  'reason.requestChanged':
    'Tugas ini tidak dijalankan, karena nomor permintaannya sudah dipakai untuk pertanyaan lain. Jalankan tugas lagi.',
  'reason.contentDeleted': 'Teks jawaban ini sudah dihapus dari server.',
  'nav.admin': 'Pengelolaan',
  'admin.intro':
    'Kelola batas kredit, jeda, dan undangan, serta baca masukan dan statistik. Semua angka berasal dari server dan hanya simulasi. Halaman ini tidak menampilkan nama, alamat, pertanyaan, jawaban, atau berkas siapa pun.',
  'admin.loading': 'Memuat data dari server…',
  'admin.loadFailed': 'Data ini tidak dapat dibaca dari server.',
  'admin.asOf': 'Data dari server pada {time}.',
  'admin.stale': 'Data terbaru tidak dapat dibaca. Yang terlihat adalah data pada {time}.',
  'admin.budgetTitle': 'Batas kredit untuk semua orang',
  'admin.period': 'Periode ini berlaku dari {start} sampai {end}.',
  'admin.periodOver':
    'Periode ini berakhir pada {end}. Tugas baru tidak dapat dimulai sampai periode baru dibuat di komputer server.',
  'admin.limit': 'Batas',
  'admin.reserved': 'Ditahan untuk tugas',
  'admin.heldPart': 'Di antaranya dengan pemakaian yang tidak diketahui',
  'admin.left': 'Sisa',
  'admin.share': '{percent, number}% dari batas sudah digunakan atau ditahan.',
  'admin.alert':
    'Peringatan: sedikitnya {percent, number}% dari batas sudah digunakan atau ditahan. Tugas yang perkiraan tertingginya melebihi sisa akan ditolak.',
  'admin.limitFixed':
    'Batas hanya dapat ditetapkan di komputer server, tidak dari halaman mana pun.',
  'admin.checked': 'Pemeriksaan terakhir pada {time}: semua jumlah cocok dengan catatan kredit.',
  'admin.checkedDifferent':
    'Pemeriksaan terakhir pada {time} menemukan jumlah yang tidak cocok dengan catatan kredit. Periode: {periods, number}. Jatah per orang: {allowances, number}. Kredit yang ditahan: {reservations, number}.',
  'admin.checkedBefore':
    'Pemeriksaan terakhir pada {time} belum menemukan ini, tetapi angkanya sekarang tidak mungkin benar.',
  'admin.neverChecked': 'Jumlah ini belum pernah diperiksa.',
  'admin.mismatchTitle': 'Jumlah kredit tidak cocok',
  'admin.mismatch':
    'Angka di sini ditampilkan persis seperti yang tersimpan, juga jika salah. Tugas baru tetap dijeda, dan jeda tidak dapat diakhiri sampai angkanya diperbaiki di komputer server. Tidak ada tombol di halaman ini yang memperbaikinya.',
  'admin.tasksTitle': 'Tugas semua orang',
  'admin.canStart': 'Tugas baru dapat dimulai.',
  'admin.pausedByAdmin': 'Tugas baru dijeda oleh pengelola.',
  'admin.pausedByCharge':
    'Tugas baru dijeda oleh server, karena sebuah tugas melaporkan pemakaian di atas kredit yang ditahan untuknya. Periksa kredit yang ditahan sebelum mengakhiri jeda.',
  'admin.pausedByMismatch':
    'Tugas baru dijeda oleh server, karena jumlah kredit tidak cocok dengan catatannya.',
  'admin.pauseMeaning':
    'Jeda berlaku untuk tugas baru semua orang, termasuk tugas Anda. Tugas yang sudah berjalan tetap diselesaikan. Tugas yang belum mulai berjalan tidak dijalankan lagi.',
  'admin.stopMeaning': '"Hentikan semua tugas" juga menghentikan tugas yang belum selesai.',
  'admin.pause': 'Jeda tugas baru',
  'admin.resume': 'Akhiri jeda',
  'admin.stopAll': 'Hentikan semua tugas',
  'admin.stopAsk': 'Hentikan semua tugas sekarang?',
  'admin.stopWhat':
    'Tugas baru dijeda. Setiap tugas yang mengantre, berjalan, dijeda, atau menunggu persetujuan dihentikan, termasuk tugas Anda. Tugas yang dihentikan tidak dapat dilanjutkan.',
  'admin.stopCredits':
    'Bagian jawaban yang sudah selesai tetap ada dan dihitung. Kredit dengan pemakaian yang tidak diketahui tetap ditahan.',
  'admin.pauseDone': 'Tugas baru sekarang dijeda.',
  'admin.resumeDone': 'Jeda telah berakhir. Tugas baru dapat dimulai lagi.',
  'admin.stopDone':
    'Semua tugas telah dihentikan. Tugas baru dijeda sampai seorang pengelola mengakhiri jeda.',
  'admin.stopUnsure':
    'Server belum memastikan bahwa semua tugas berhenti. Tugas baru mungkin sudah dijeda. Hentikan semua tugas sekali lagi.',
  'admin.heldTitle': 'Kredit dengan pemakaian yang tidak diketahui',
  'admin.heldIntro':
    'Server tidak tahu berapa kredit yang dipakai oleh tugas-tugas ini, jadi semuanya tetap ditahan. Bukukan pemakaian yang sebenarnya. Sisanya dikembalikan kepada orang itu. Server tidak menebak dan tidak melepas kredit sendiri.',
  'admin.heldNone': 'Tidak ada kredit yang perlu dibukukan.',
  'admin.heldItem': '{credits} ditahan sejak {time}',
  'admin.heldUsed': 'Kredit yang benar-benar dipakai',
  'admin.numberRange': 'Bilangan bulat dari {min, number} sampai {max, number}',
  'admin.numberInvalid': 'Masukkan bilangan bulat dari {min, number} sampai {max, number}.',
  'admin.settle': 'Bukukan pemakaian',
  'admin.settleAsk': 'Bukukan pemakaian ini?',
  'admin.settleWhat':
    '{used} dibukukan sebagai terpakai dan {left} dikembalikan kepada orang itu. Ini tidak dapat diubah lagi.',
  'admin.settleDone': 'Pemakaian telah dibukukan.',
  'admin.settleGone':
    'Tidak ada yang dibukukan sekarang. Kredit ini sudah dibukukan dengan jumlah lain atau tidak ditahan lagi.',
  'admin.invitesTitle': 'Undangan',
  'admin.inviteRule':
    'Undangan hanya dapat dipakai sekali. Akses penguji berlaku {days, number} hari sejak undangan dipakai.',
  'admin.inviteCredits': 'Kredit demo untuk orang ini',
  'admin.inviteDays': 'Berapa hari undangan dapat dipakai',
  'admin.inviteCreate': 'Buat undangan',
  'admin.inviteReady':
    'Undangan telah dibuat. Salin kodenya sekarang, karena kode hanya ditampilkan sekali.',
  'admin.inviteNumber': 'Nomor undangan: {number}',
  'admin.inviteNumberHint':
    'Catat nomor ini bersama nama orangnya, di luar AI Hub. Dengan nomor ini, Anda tahu akses siapa yang Anda akhiri.',
  'admin.inviteCopy': 'Salin kode',
  'admin.inviteCopied': 'Kode telah disalin.',
  'admin.inviteNotCopied': 'Kode tidak dapat disalin. Pilih kodenya, lalu salin sendiri.',
  'admin.inviteHide': 'Sembunyikan kode',
  'admin.inviteUnsure':
    'Server tidak menjawab. Undangan mungkin sudah dibuat, tetapi kodenya tidak dapat ditampilkan lagi. Periksa daftar di bawah dan batalkan undangan itu sebelum membuat yang baru.',
  'admin.invitesNone': 'Belum ada undangan.',
  'admin.stateOpen': 'Belum dipakai',
  'admin.stateExpired': 'Kedaluwarsa',
  'admin.stateRevoked': 'Dibatalkan',
  'admin.stateUsed': 'Dipakai',
  'admin.stateEnded': 'Akses berakhir',
  'admin.inviteFacts': '{credits}, dibuat pada {time}',
  'admin.inviteUntil': 'Dapat dipakai sampai {time}',
  'admin.accessUntil': 'Akses berlaku sampai {time}',
  'admin.accessEnded': 'Akses berakhir pada {time}',
  'admin.accessNoEnd': 'Akses pengelola, tanpa batas waktu',
  'admin.cancelInvite': 'Batalkan undangan',
  'admin.endAccess': 'Akhiri akses',
  'admin.cancelAsk': 'Batalkan undangan ini?',
  'admin.cancelWhat':
    'Kodenya tidak dapat dipakai lagi. Ini tidak dapat dibatalkan. Jika seseorang baru saja memakainya, aksesnya diakhiri.',
  'admin.endAsk': 'Akhiri akses orang ini?',
  'admin.endWhat':
    'Orang ini langsung dikeluarkan dari semua perangkat, dan tugasnya yang belum selesai dihentikan. Orang itu masih dapat masuk selama {days, number} hari untuk membaca, mengekspor, dan menghapus datanya. Akses tidak dapat dipulihkan.',
  'admin.cancelDone': 'Undangan telah dibatalkan.',
  'admin.endDone': 'Akses telah diakhiri.',
  'admin.endUnsure':
    'Server belum memastikan hasilnya. Jika daftar sudah menunjukkan bahwa aksesnya berakhir, server menghentikan sisa tugasnya sendiri dalam waktu singkat. Jika belum, coba lagi.',
  'server.limitReached':
    'Kredit demo Anda tidak cukup untuk tugas ini, atau batas untuk semua orang telah tercapai. Pilih tugas yang lebih kecil atau lihat halaman Kredit.',
  'statistics.title': 'Statistik pemakaian',
  'statistics.ask': 'Bolehkah kami menghitung pemakaian Anda?',
  'statistics.what':
    'Untuk setiap tugas yang dimulai setelah Anda setuju, kami mencatat: hari, jenis tugas, mode, hasil akhirnya, lamanya, dan jumlah kredit. Catatan memakai nomor acak, bukan nama Anda.',
  'statistics.not':
    'Pertanyaan, jawaban, berkas, alamat, dan nama model tidak dicatat. Obrolan sementara tidak pernah dihitung.',
  'statistics.who':
    'Pengelola melihat berapa orang yang setuju dan jumlah pemakaian dari sedikitnya {count, number} orang, tidak pernah catatan satu orang. Karena pesertanya sedikit, perubahan jumlah kadang masih dapat memberi petunjuk tentang seseorang.',
  'statistics.keep':
    'Catatan dihapus setelah {days, number} hari, saat akun Anda dihapus, atau segera saat Anda mematikannya. Pilihan ini tidak memengaruhi hal lain.',
  'statistics.yes': 'Ya, hitung pemakaian saya',
  'statistics.no': 'Tidak',
  'statistics.isOff': 'Pemakaian Anda tidak dihitung.',
  'statistics.isOn': 'Pemakaian Anda dihitung sejak {time}.',
  'statistics.stop': 'Matikan dan hapus catatan',
  'statistics.onDone': 'Pemakaian Anda mulai dihitung.',
  'statistics.admin': 'Pemakaian pengelola tidak pernah dihitung.',
  'statistics.offDone': 'Statistik dimatikan dan semua catatan pemakaian Anda telah dihapus.',
  'nav.feedback': 'Masukan',
  'feedback.sendTitle': 'Kirim masukan',
  'feedback.sent':
    'Yang dikirim hanya nilai dan teks yang Anda tulis di sini, serta versi dan bahasa penjelasan ini. Percakapan, berkas, dan data teknis tidak disertakan.',
  'feedback.reader':
    'Pengelola membacanya dengan harinya, tanpa nama Anda. Jika tulisan Anda menunjukkan siapa Anda, pembaca dapat mengenali Anda.',
  'feedback.careful': 'Jangan menulis data pribadi, kata sandi, atau hal rahasia.',
  'feedback.keep': 'Masukan disimpan sampai Anda menghapusnya atau sampai isi akun Anda dihapus.',
  'feedback.rating': 'Seberapa berguna AI Hub bagi Anda?',
  'feedback.rate1': '1, tidak berguna',
  'feedback.rate2': '2, kurang berguna',
  'feedback.rate3': '3, cukup berguna',
  'feedback.rate4': '4, berguna',
  'feedback.rate5': '5, sangat berguna',
  'feedback.text': 'Tulisan Anda (boleh dikosongkan)',
  'feedback.length': '{used, number} dari {limit, number} karakter',
  'feedback.noRating': 'Pilih nilai dulu.',
  'feedback.tooLong': 'Teks terlalu panjang. Paling banyak {limit, number} karakter.',
  'feedback.sendDone': 'Masukan Anda telah dikirim.',
  'feedback.sendUnsure':
    'Server tidak menjawab, jadi belum jelas apakah masukan ini sudah diterima. Kirim lagi: masukan yang sama tidak disimpan dua kali.',
  'feedback.mineTitle': 'Masukan yang Anda kirim',
  'feedback.mineNone': 'Tidak ada masukan yang tersimpan.',
  'feedback.noWords': 'Tanpa tulisan',
  'feedback.delete': 'Hapus masukan dari {time}',
  'feedback.deleteAsk': 'Hapus masukan ini?',
  'feedback.deleteWhat':
    'Masukan ini dihapus dari server, juga untuk pengelola. Pengelola mungkin sudah membacanya. Tindakan ini tidak dapat dibatalkan.',
  'feedback.deleteConfirm': 'Hapus masukan',
  'feedback.deleteDone': 'Masukan telah dihapus.',
  'admin.totalsTitle': 'Statistik pemakaian',
  'admin.totalsPeople':
    '{people, plural, =0 {Belum ada penguji yang setuju pemakaiannya dihitung.} other {{people, number} penguji setuju pemakaiannya dihitung.}}',
  'admin.totalsRules':
    'Hanya hari yang sudah selesai (menurut UTC) yang dihitung, paling lama {days, number} hari ke belakang. Kelompok dengan kurang dari {count, number} orang tidak ditampilkan.',
  'admin.totalsHeld':
    'Tugas dengan pemakaian yang tidak diketahui dihitung dengan 0 kredit, juga setelah pemakaiannya dibukukan.',
  'admin.totalsHint':
    'Angka ini tidak menyebut siapa pun, tetapi perubahannya dapat memberi petunjuk tentang seseorang.',
  'admin.totalsNone': 'Belum ada kelompok yang dapat ditampilkan.',
  'admin.totalsPersons': 'Orang',
  'admin.totalsTasks': 'Tugas',
  'admin.totalsCredits': 'Kredit',
  'admin.totalsSeconds': 'Lama (nilai tengah)',
  'admin.seconds': '{seconds, number} detik',
  'admin.feedbackTitle': 'Masukan dari penguji',
  'admin.feedbackIntro':
    'Setiap masukan ditampilkan dengan harinya (UTC), tanpa nama. Jangan mencari tahu siapa yang menulisnya.',
  'admin.feedbackNone': 'Belum ada masukan.',
  'admin.feedbackItem': 'Nilai {rating, number} dari 5, {day}',
  'access.browserKeeps':
    'Percakapan, alur kerja, dan jadwal di peramban ini tidak ikut dihapus oleh server. Anda dapat menghapusnya sendiri.',
  'server.localPast':
    'Akses sebuah akun sudah lama berakhir, dan server seharusnya sudah menghapus akun itu setelah {time}. Percakapan dan data lain akun itu masih ada di peramban ini.',
  // Real AI answers (P7-07). Only the page of the server shows them.
  'nav.real': 'AI sungguhan',
  'real.title': 'Jawaban AI sungguhan',
  'real.intro':
    'Di sini Anda melihat apakah pertanyaan sungguhan dapat diajukan dan berapa uang sungguhan yang terpakai. Semua tugas lain di AI Hub tetap simulasi.',
  'real.stateTitle': 'Keadaan sekarang',
  'real.on': 'Aktif. Pertanyaan sungguhan dapat diajukan.',
  'real.off': 'Tidak aktif. Pertanyaan sungguhan tidak dapat diajukan sekarang.',
  'real.provider': 'Penyedia',
  'real.firstDay': 'Hari pertama',
  'real.lastDay': 'Hari terakhir',
  'real.day': '{day} (waktu Jakarta)',
  'real.limit': 'Jumlah yang disetujui',
  'real.used': 'Sudah terpakai',
  'real.reserved': 'Ditahan',
  'real.held': 'Di antaranya dengan biaya yang belum diketahui',
  'real.heldCount': '{amount} untuk {count, plural, other {{count, number} pertanyaan}}',
  'real.left': 'Sisa yang masih dapat dipakai',
  'real.calls': 'Pertanyaan yang sudah dikirim',
  'real.callsOf': '{used, number} dari paling banyak {limit, number}',
  'real.moneyNote':
    'Semua jumlah di halaman ini adalah uang sungguhan dalam rupiah. Kredit demo tidak ikut dihitung.',
  'real.fixed':
    'Persetujuan hanya dapat dibuat di komputer server. Halaman ini tidak dapat membuat, menaikkan, atau memperpanjangnya.',
  'real.askLink': 'Ajukan pertanyaan sungguhan',
  'real.openPage': 'Buka halaman AI sungguhan',
  'real.reason.not_configured':
    'Server tidak dijalankan untuk AI sungguhan, atau kuncinya tidak dapat dipakai. Orang yang mengurus server perlu memeriksanya di komputer server.',
  'real.reason.not_approved':
    'Belum ada persetujuan untuk memakai uang sungguhan. Persetujuan perlu dibuat di komputer server.',
  'real.reason.stopped':
    'Persetujuan ini sudah diakhiri dan tidak dapat dipakai lagi. Untuk melanjutkan, persetujuan baru perlu dibuat di komputer server.',
  'real.reason.ledger_mismatch':
    'Catatan uang sungguhan tidak cocok, atau penyedia menagih lebih dari yang ditahan. Pengelola perlu membandingkan catatan ini dengan tagihan penyedia.',
  'real.reason.paused':
    'Semua tugas baru sedang dijeda, termasuk simulasi. Tunggu sampai pengelola mengakhiri jeda.',
  'real.reason.outside_period':
    'Sekarang di luar waktu yang disetujui, atau sisa waktunya terlalu singkat untuk satu pertanyaan. Lihat hari pertama dan terakhir di halaman AI sungguhan.',
  'real.reason.calls_used':
    'Semua pertanyaan yang disetujui sudah dipakai. Untuk melanjutkan, persetujuan baru perlu dibuat di komputer server.',
  'real.reason.amount_used':
    'Seluruh jumlah yang disetujui sudah terpakai atau ditahan. Jika ada biaya yang belum diketahui, pengelola dapat membukukan tagihannya. Jika tidak ada, persetujuan baru perlu dibuat di komputer server.',
  'real.reason.price_incomplete':
    'Harga, kurs, atau pajak belum lengkap atau sudah terlalu lama. Data itu perlu diperbarui di komputer server.',
  'real.reason.cost_not_bounded':
    'Biaya tertinggi untuk model ini tidak dapat dipastikan, jadi tidak ada yang dikirim. Model dan harganya perlu diperiksa di komputer server.',
  'real.reason.busy':
    'Pertanyaan sungguhan lain masih berjalan. Tunggu sampai selesai, lalu coba lagi.',
  'real.reason.other_account':
    'Akun ini tidak dapat mengajukan pertanyaan sungguhan. Simulasi tetap dapat dipakai.',
  'real.reason.other_model':
    'Model yang disetujui telah berubah, jadi tidak ada yang dikirim. Periksa biayanya sekali lagi.',
  'real.reason.above_accepted':
    'Biaya tertinggi sekarang lebih besar daripada yang Anda setujui, jadi tidak ada yang dikirim. Periksa biaya yang baru sebelum mengirim.',
  'real.reason.above_remaining':
    'Biaya tertinggi satu pertanyaan lebih besar daripada sisa jumlah yang disetujui, jadi tidak ada yang dikirim. Jika ada biaya yang belum diketahui, pengelola dapat membukukan tagihannya. Jika tidak ada, persetujuan baru perlu dibuat di komputer server.',
  'real.choice': 'Jenis jawaban',
  'real.choiceSimulated': 'Simulasi',
  'real.choiceReal': 'AI sungguhan',
  'real.choiceHint':
    'AI sungguhan memakai uang sungguhan. Pilihan ini kembali ke simulasi setelah satu pertanyaan dan saat halaman dimuat ulang.',
  'real.notice':
    'Mode AI sungguhan: pertanyaan ini akan dikirim lewat internet dan biayanya dibayar dengan uang sungguhan.',
  'real.sent':
    'Yang dikirim ke {provider} di Amerika Serikat hanya pertanyaan ini, bersama petunjuk tetap AI Hub, yang juga menyebut bahasa halaman ini. Berkas, catatan, halaman web, instruksi khusus, dan pesan sebelumnya tidak dikirim.',
  'real.kept': '{provider} dapat menyimpannya hingga 30 hari untuk memeriksa penyalahgunaan.',
  'real.unavailable':
    'Tidak tersedia dengan AI sungguhan: berkas, proyek, catatan, instruksi khusus, pemeriksaan jawaban, perbandingan, jawaban bersama, alur kerja, dan alat.',
  'real.leftOut':
    'Pilihan lain yang Anda buat untuk simulasi tidak ikut dikirim. Pilihan itu masih ada jika Anda kembali ke simulasi.',
  'real.question': 'Pertanyaan Anda untuk AI sungguhan',
  'real.newConversation': 'Setiap pertanyaan sungguhan memulai percakapan baru.',
  'real.check': 'Periksa biaya',
  'real.confirmTitle': 'Kirim pertanyaan ini ke {provider}?',
  'real.confirmHighest': 'Biaya tertinggi: {amount}',
  'real.confirmUsual':
    'Biaya sebenarnya biasanya jauh lebih rendah. Jumlah tertinggi ditahan sampai biaya sebenarnya diketahui.',
  'real.confirmStop': 'Jika Anda menghentikan jawaban, biayanya mungkin tetap ada.',
  'real.send': 'Kirim, paling banyak {amount}',
  'real.running': 'Pertanyaan sungguhan sedang dijawab…',
  'real.stop': 'Hentikan jawaban',
  'real.stopNote':
    'Menghentikan jawaban mungkin tidak menghentikan biayanya, karena penyedia mungkin sudah menerima pertanyaan ini.',
  'real.badge': 'AI sungguhan',
  'real.headerBadge': 'AI sungguhan · uang sungguhan',
  'real.conversation':
    'Jawaban di percakapan ini berasal dari AI sungguhan dan dibayar dengan uang sungguhan. Jawaban AI dapat salah, jadi periksa hal yang penting.',
  'real.oneQuestion':
    'Percakapan ini berisi satu pertanyaan sungguhan. Untuk bertanya lagi, mulai tugas baru.',
  'real.cost': 'Biaya {amount}',
  'real.costNotHere':
    'Biaya pertanyaan ini tidak tercatat di sini dan mungkin tidak nol. Jumlah yang terpakai dan ditahan ada di halaman AI sungguhan.',
  'real.cutOff':
    'Jawaban ini tidak lengkap. AI berhenti karena jawabannya mencapai panjang tertinggi.',
  'real.ended.completed': 'Jawaban sungguhan selesai.',
  'real.ended.cutOff': 'Jawaban sungguhan berhenti sebelum lengkap.',
  'real.ended.stopped': 'Jawaban sungguhan dihentikan.',
  'real.ended.deleted': 'Percakapannya dihapus, jadi jawaban sungguhan dihentikan.',
  'real.ended.timedOut': 'Penyedia tidak selesai menjawab tepat waktu.',
  'real.ended.off': 'Jawaban sungguhan dihentikan, karena pemakaian uang sungguhan diakhiri.',
  'real.ended.failed': 'Tidak ada jawaban lengkap dari penyedia.',
  'real.ended.notStored':
    'Pertanyaan tidak dapat disimpan di peramban ini, jadi jawaban sungguhan dihentikan.',
  'real.costKnown': 'Biaya sebenarnya {amount}.',
  'real.costUnknown':
    'Biayanya belum diketahui. {amount} tetap ditahan sampai pengelola membukukan tagihannya.',
  'real.costNone': 'Pertanyaan tidak dikirim ke penyedia, jadi tidak ada biaya.',
  'real.costUnclear': 'Biayanya belum pasti dan mungkin tidak nol. Lihat halaman AI sungguhan.',
  'real.lostStart':
    'Belum pasti apakah pertanyaan sungguhan terakhir terkirim. Lihat jumlah pertanyaan dan uang yang ditahan di halaman AI sungguhan sebelum bertanya lagi.',
  'real.endTitle': 'Akhiri persetujuan',
  'real.endBody':
    'Setelah diakhiri, tidak ada pertanyaan sungguhan yang dapat dimulai dengan persetujuan ini lagi.',
  'real.endAsk': 'Akhiri persetujuan ini untuk selamanya?',
  'real.endWhat':
    'Pertanyaan sungguhan yang sedang berjalan dihentikan, tetapi biayanya mungkin tetap ada. Ini berlaku langsung dan tidak dapat dibatalkan.',
  'real.endConfirm': 'Akhiri untuk selamanya',
  'real.endDone': 'Persetujuan telah diakhiri untuk selamanya.',
  'real.endUnsure':
    'Server belum memastikan bahwa persetujuan ini berakhir. Coba lagi sampai halaman ini menunjukkannya.',
  'real.heldTitle': 'Biaya yang belum diketahui',
  'real.heldIntro':
    'Biaya pertanyaan-pertanyaan ini belum pasti, jadi jumlah tertingginya tetap ditahan. Catatan penyedia memakai dolar: baca jumlahnya tanpa pajak di sana, ubah ke rupiah dengan perintah “real bill” di komputer server, lalu bukukan di sini. Server tidak menebak.',
  'real.heldNone': 'Tidak ada biaya yang perlu dibukukan.',
  'real.heldItem': '{amount} ditahan sejak {time}',
  'real.heldReported': 'Penyedia menyebut {amount}, tetapi jumlah itu belum pasti.',
  'real.heldNotReported': 'Penyedia tidak menyebut jumlah yang dapat dipakai.',
  'real.heldEarlier': 'Pertanyaan ini berasal dari persetujuan sebelumnya.',
  'real.billed': 'Tagihan sebenarnya dalam rupiah',
  'real.billedHint': 'Tulis angka tanpa pemisah ribuan. Pakai koma untuk pecahan, misalnya 18,25.',
  'real.billedInvalid':
    'Jumlah ini tidak dapat dibaca. Tulis angka tanpa pemisah ribuan, misalnya 1250 atau 18,25. Tepat tiga angka setelah koma tidak diterima, karena dapat berarti ribuan. Tambahkan nol, misalnya 18,2500.',
  'real.settle': 'Bukukan tagihan',
  'real.settleAsk': 'Bukukan tagihan ini?',
  'real.settleWhat':
    '{billed} dibukukan sebagai uang yang terpakai, dan {left} tidak ditahan lagi. Ini tidak dapat diubah lagi.',
  'real.settleZero':
    'Anda membukukan bahwa pertanyaan ini tidak menimbulkan biaya. Lakukan ini hanya jika catatan penyedia menunjukkannya.',
  'real.settleAbove':
    '{billed} lebih besar daripada {amount} yang ditahan. Jumlah penuh tetap dibukukan, dan persetujuan yang berlaku sekarang langsung berakhir untuk selamanya. Ini tidak dapat diubah lagi.',
  'real.settleDone': 'Tagihan telah dibukukan.',
  'real.settleGone':
    'Tidak ada yang dibukukan sekarang. Tagihan ini sudah dibukukan dengan jumlah lain atau tidak ditahan lagi.',
  'real.exportNotice':
    'Jawaban dalam berkas ini berasal dari AI sungguhan dan dibayar dengan uang sungguhan.',
  'real.exportAnswer': 'Jawaban AI sungguhan dari {model}',
  'real.exportAccount': 'Berkas ini juga memuat jawaban AI sungguhan dan biayanya dalam rupiah.',
  'real.deleteCost': 'Menghapus percakapan tidak mengembalikan uang sungguhan yang sudah terpakai.',
  'real.deleteKept': 'Catatan uang sungguhan juga tetap ada di server, tanpa nama Anda.',
  'real.settingsState': 'Menurut persetujuan, lihat halaman AI sungguhan',
  'real.settingsProviders':
    'Hanya pertanyaan yang Anda ajukan dengan pilihan AI sungguhan yang dikirim ke penyedia yang disetujui. Semua jawaban lain adalah simulasi dan tidak dikirim.',
  'real.aboutStorage':
    'Percakapan, draf, alur kerja, jadwal, dan preferensi akun ini disimpan di peramban ini tanpa enkripsi, juga setelah Anda keluar. Server lokal di komputer ini menyimpan akun, proyek, catatan, berkas, instruksi khusus, jawaban, kredit, dan catatan uang sungguhan. Dari tugas Anda, hanya pertanyaan untuk AI sungguhan yang dikirim ke internet. Jika Anda memakai suara, berlaku penjelasan yang tampil sebelum Anda berbicara.',
  'real.aboutMoney': 'Kredit demo tidak bernilai uang dan tidak dapat membayar AI sungguhan.',
  'real.usedOpen': '{amount}, belum termasuk biaya yang belum diketahui',
  'real.unfinished': 'Belum lengkap',
  'real.welcome':
    'Jawaban di AI Hub adalah simulasi yang sudah disiapkan, kecuali jika Anda memilih AI sungguhan. AI sungguhan memakai uang sungguhan, dan biaya tertingginya selalu ditanyakan dahulu.',
} as const;
