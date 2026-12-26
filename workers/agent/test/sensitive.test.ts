import { describe, expect, it } from 'vitest';
import { isSensitiveName } from '../src/sensitive.ts';

describe('the name of a link, a field or a button', () => {
  it.each([
    'Bayarkan',
    'Terbayar',
    'Hapuskan',
    'Terhapus',
    'Belikan',
    'Dibeli',
    'Lunasi',
    'Mengunggah',
    'Deletes',
    'Deleting',
    'Uploads',
    'Uploaded file',
    'Orders',
    'Pays',
    'Paying',
    'Removing',
    'Donated',
    'Belanja',
    'Isi saldo',
    'Top up',
    'Setor dana',
    'Batalkan akun',
    'Log on',
    'Sign on',
    'Authenticate',
  ])('is refused if it says %s', (name) => expect(isSensitiveName(name)).toBe(true));

  it.each([
    'Daftar',
    'Kirim',
    'Lanjut',
    'Masukkan nama',
    'Masukan warga',
    'Termasuk makan siang',
    'Pesan untuk panitia',
    'Border',
    'Display',
    'Register',
    'Participant name',
    'Peta kota',
  ])('is harmless if it says %s', (name) => expect(isSensitiveName(name)).toBe(false));
});
