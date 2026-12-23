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

  'settings.language': 'Bahasa',
  'settings.theme': 'Tema',
  'settings.themeDark': 'Gelap',
  'settings.themeLight': 'Terang',

  'mode.mock': 'Demo · simulasi',
  'mode.local': 'AI lokal',
  'mode.live': 'AI langsung (Live)',
  'mode.mockNotice':
    'Demo interaktif – hasil simulasi. Tidak ada model AI yang dipanggil dan tidak ada biaya.',

  'billing.demoCredit': 'Kredit demo',
  'billing.balance': '{credits, plural, other {{credits, number} kredit demo}}',
  'billing.estimate':
    'Perkiraan penggunaan: {credits, plural, other {{credits, number} kredit demo}}',
  'billing.noRealMoney': 'Kredit demo tidak bernilai uang dan tidak dapat membuka mode Live.',

  'home.title': 'Apa yang ingin Anda kerjakan?',
  'home.intro': 'Tulis tugas untuk mencoba alur kerja dengan jawaban contoh.',

  'composer.promptLabel': 'Instruksi Anda',
  'composer.placeholder': 'Tanya, bandingkan, atau buat sesuatu…',
  'composer.hint':
    'Enter untuk menjalankan, Shift + Enter untuk baris baru, Escape untuk menghentikan.',
  'composer.model': 'Model',
  'composer.emptyPrompt': 'Masukkan tugas untuk menjalankan demo.',

  'run.start': 'Jalankan tugas',
  'run.stop': 'Hentikan',
  'run.running': 'Simulasi sedang berjalan…',
  'run.completed':
    'Simulasi selesai. {credits, plural, other {{credits, number} kredit demo}} digunakan.',
  'run.cancelled': 'Simulasi dihentikan. Kredit demo tidak berkurang.',

  'history.title': 'Percakapan',
  'empty.history': 'Belum ada percakapan.',
  'history.count': '{count, plural, other {{count, number} pesan tersimpan di perangkat ini}}',
  'history.you': 'Anda',
  'history.sentAt': 'Dikirim {time}',
  'history.simulatedBadge': 'Simulasi',

  'artifact.title': 'Berkas contoh',
  'artifact.description': 'Berkas ini adalah contoh tetap, bukan hasil AI.',
  'artifact.meta': '{extension} · {bytes, plural, other {{bytes, number} bita}}',
  'result.download': 'Unduh',
  'artifact.downloadNamed': 'Unduh {name}',
  'artifact.downloaded': '{name} diunduh.',

  'about.title': 'Tentang AI Hub',
  'about.logoAlt': 'Logo AI Hub',
  'about.licenses': 'Lisensi pihak ketiga',
  'about.storage':
    'Tugas, draf, dan preferensi disimpan di peramban ini saja. Data tidak dienkripsi dan tidak dikirim ke mana pun.',

  'reset.action': 'Hapus data demo',
  'reset.title': 'Hapus data demo?',
  'reset.body':
    'Percakapan, draf, dan saldo kredit demo di perangkat ini akan dihapus. Bahasa kembali ke Bahasa Indonesia dan tema kembali ke gelap. Tindakan ini tidak dapat dibatalkan.',
  'reset.confirm': 'Hapus data',
  'reset.cancel': 'Batal',
  'reset.done': 'Data demo telah dihapus.',
  'reset.elsewhere': 'Data demo telah dihapus di tab lain.',
  'reset.elsewhereStopped':
    'Data demo telah dihapus di tab lain. Tugas yang sedang berjalan telah dihentikan.',

  'approval.title': 'Tinjau tindakan',
  'approval.deny': 'Tolak',
  'approval.approve': 'Setujui tindakan',

  'consent.title': 'Persetujuan penggunaan data',

  'error.title': 'Terjadi masalah',
  'error.invalidInput': 'Permintaan tidak valid. Periksa isian Anda, lalu coba lagi.',
  'error.forbidden': 'Anda tidak memiliki izin untuk tindakan ini.',
  'error.modeDisabled': 'Mode ini tidak aktif.',
  'error.unavailable': 'Fitur ini belum tersedia.',
  'error.quotaExceeded': 'Kredit tidak mencukupi.',
  'error.estimateExpired': 'Estimasi sudah kedaluwarsa. Jalankan tugas lagi.',
  'error.rateLimited': 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.',
  'error.providerTimeout': 'Penyedia tidak merespons tepat waktu. Coba lagi.',
  'error.jobCancelled': 'Tugas telah dihentikan.',
  'error.validationFailed':
    'Data demo di perangkat ini tidak dapat dibaca. Hapus data demo untuk memulai lagi.',
  'error.unknownUsage': 'Pemakaian belum dapat dipastikan.',
  'error.stateReset': 'Data demo telah dihapus. Jalankan tugas lagi.',
  'error.appOutdated':
    'Versi AI Hub yang lebih baru sudah digunakan. Tutup semua tab AI Hub, lalu buka lagi.',
  'error.storage':
    'Data tidak dapat disimpan di perangkat ini. Perubahan dapat hilang saat halaman ditutup.',
  'error.startup':
    'AI Hub tidak dapat dimulai karena konfigurasinya tidak aman atau tidak dikenal.',
  'error.unexpected': 'Terjadi kesalahan yang tidak terduga. Coba lagi.',
} as const;
