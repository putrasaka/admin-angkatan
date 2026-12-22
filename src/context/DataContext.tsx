import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Student, Moment, GraduationData, VideoMoment } from '../types';
import { STUDENTS, MOMENTS_FEED, GRADUATION_DATA, VIDEO_MOMENTS } from '../data/dummyData';
import { mapStudentRow, mapMomentRow, mapVideoRow, mapGalleryRow, mapGraduationInfo, toStudentRow, toMomentRow, toVideoRow } from '../lib/mappers';
import { adminOp, authFetch, getToken, verifyPublicSite } from '../lib/api';

export interface ToastNotification { id: string; message: string; type: 'success' | 'error' | 'info'; }
export type SyncPhase = 'idle' | 'saving' | 'verifying' | 'synced' | 'error';
export interface SyncStatus { phase: SyncPhase; message: string; }

// Cek baris id di respons API publik + field non-media yang dikirim.
const hasRow = (rows: unknown, id: string, fields: Record<string, unknown> = {}) =>
  Array.isArray(rows) && rows.some((r: any) => r.id === id && Object.entries(fields).every(([k, v]) => v === undefined || r[k] === v));

interface DataContextType {
  students: Student[]; moments: Moment[]; graduationData: GraduationData; videoMoments: VideoMoment[];
  isLoading: boolean; isApiConfigured: boolean; syncStatus: SyncStatus;
  addMoment: (moment: Omit<Moment, 'id'>) => Promise<void>;
  updateMoment: (id: string, updated: Partial<Moment>) => Promise<void>;
  deleteMoment: (id: string) => Promise<void>;
  addVideoMoment: (video: Omit<VideoMoment, 'id'>) => Promise<void>;
  updateVideoMoment: (id: string, updated: Partial<VideoMoment>) => Promise<void>;
  deleteVideoMoment: (id: string) => Promise<void>;
  addStudent: (student: Omit<Student, 'id'>) => Promise<void>;
  updateStudent: (id: string, updated: Partial<Student>) => Promise<void>;
  deleteStudent: (id: string) => Promise<void>;
  updateGraduationInfo: (info: Partial<Omit<GraduationData, 'gallery' | 'graduates'>>) => Promise<void>;
  updateGraduatesList: (names: string[]) => Promise<void>;
  addGraduationGraduate: (name: string) => Promise<void>;
  removeGraduationGraduate: (index: number) => Promise<void>;
  addGraduationGallery: (photo: { image: string; caption: string }) => Promise<void>;
  updateGraduationGallery: (id: string, photo: Partial<{ image: string; caption: string }>) => Promise<void>;
  deleteGraduationGallery: (id: string) => Promise<void>;
  resetToDefaultData: () => Promise<void>;
  toasts: ToastNotification[]; dismissToast: (id: string) => void; showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  refresh: () => Promise<void>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export const DataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [students, setStudents] = useState<Student[]>(STUDENTS);
  const [moments, setMoments] = useState<Moment[]>(MOMENTS_FEED);
  const [graduationData, setGraduationData] = useState<GraduationData>(GRADUATION_DATA);
  const [videoMoments, setVideoMoments] = useState<VideoMoment[]>(VIDEO_MOMENTS);
  const [isLoading, setIsLoading] = useState(false);
  const [isApiConfigured, setIsApiConfigured] = useState(false);
  const [dataReady, setDataReady] = useState(false);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ phase: 'idle', message: '' });

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    const id = Date.now().toString() + Math.random().toString(36).slice(2, 5);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => dismissToast(id), 4000);
  };
  const dismissToast = (id: string) => setToasts((prev) => prev.filter((t) => t.id !== id));
  const reportError = (err: unknown) => showToast((err as Error).message || 'Terjadi kesalahan', 'error');

  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await authFetch('/api/data', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      setStudents((data.students ?? []).map(mapStudentRow));
      setMoments((data.moments ?? []).map(mapMomentRow));
      setVideoMoments((data.videos ?? []).map(mapVideoRow));

      const graduates = data.graduates ?? [];
      const gallery = (data.gallery ?? []).map(mapGalleryRow);
      setGraduationData(
        data.graduationInfo
          ? mapGraduationInfo(data.graduationInfo, graduates, gallery)
          : { ...GRADUATION_DATA, graduates, gallery }
      );

      setIsApiConfigured(true);
      setDataReady(true);
    } catch (err) {
      console.error(err);
      setIsApiConfigured(false);
      setDataReady(false);
      showToast('Gagal memuat data dari server', 'error');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const ensureApi = () => {
    if (!getToken()) {
      showToast('Sesi login habis. Silakan login ulang.', 'error');
      return false;
    }
    if (!dataReady) {
      showToast('Data belum termuat dari server.', 'error');
      return false;
    }
    return true;
  };

  // Alur simpan: state optimis -> adminOp -> verifikasi ke API publik -> "Tersinkron".
  // Kalau adminOp gagal: state dikembalikan (rollback). Kalau adminOp sukses tapi
  // verifikasi gagal: state tetap (DB sudah tersimpan), tampilkan peringatan.
  const runSave = async (
    op: Record<string, unknown>,
    apply: () => void,
    revert: () => void,
    verify: (data: any) => boolean,
    successMsg: string
  ) => {
    setSyncStatus({ phase: 'saving', message: 'Menyimpan…' });
    apply();
    try {
      await adminOp(op);
    } catch (err) {
      revert();
      setSyncStatus({ phase: 'error', message: 'Gagal disimpan — perubahan dibatalkan' });
      reportError(err);
      return;
    }
    setSyncStatus({ phase: 'verifying', message: 'Memverifikasi website…' });
    const confirmed = await verifyPublicSite(verify);
    if (!confirmed) {
      const msg = 'Tersimpan, tetapi website belum terkonfirmasi — kemungkinan website sedang membaca mirror.';
      setSyncStatus({ phase: 'error', message: msg });
      showToast(msg, 'error');
      return;
    }
    setSyncStatus({ phase: 'synced', message: 'Tersinkron ke website ✓' });
    showToast(successMsg);
    setTimeout(() => {
      setSyncStatus((p) => (p.phase === 'synced' ? { phase: 'idle', message: '' } : p));
    }, 2000);
  };

  // --- STUDENTS ---
  const addStudent = async (data: Omit<Student, 'id'>) => {
    if (!ensureApi()) return;
    const newStudent: Student = { ...data, id: `std-${Date.now()}` };
    const prev = students;
    await runSave(
      { table: 'students', op: 'insert', row: toStudentRow(newStudent) },
      () => setStudents((p) => [...p, newStudent]),
      () => setStudents(prev),
      (d) => hasRow(d.students, newStudent.id, { name: newStudent.name }),
      `Biodata "${newStudent.name}" berhasil ditambah!`
    );
  };
  const updateStudent = async (id: string, updated: Partial<Student>) => {
    if (!ensureApi()) return;
    const prev = students;
    const row: any = {};
    if (updated.name !== undefined) row.name = updated.name;
    if (updated.nickname !== undefined) row.nickname = updated.nickname;
    if (updated.role !== undefined) row.role = updated.role;
    if (updated.photo !== undefined) row.photo = updated.photo;
    if (updated.photoLarge !== undefined) row.photo_large = updated.photoLarge;
    if (updated.photoSD !== undefined) row.photo_sd = updated.photoSD;
    if (updated.photoSMP !== undefined) row.photo_smp = updated.photoSMP;
    if (updated.previousSchool !== undefined) row.previous_school = updated.previousSchool;
    if (updated.currentSchool !== undefined) row.current_school = updated.currentSchool;
    if (updated.birthPlaceDate !== undefined) row.birth_place_date = updated.birthPlaceDate;
    if (updated.address !== undefined) row.address = updated.address;
    if (updated.hobby !== undefined) row.hobby = updated.hobby;
    if (updated.dream !== undefined) row.dream = updated.dream;
    if (updated.message !== undefined) row.message = updated.message;
    if (updated.impression !== undefined) row.impression = updated.impression;
    if (updated.instagram !== undefined) row.instagram = updated.instagram;
    await runSave(
      { table: 'students', op: 'update', id, row },
      () => setStudents((p) => p.map((s) => s.id === id ? { ...s, ...updated } : s)),
      () => setStudents(prev),
      (d) => hasRow(d.students, id, {
        name: updated.name,
        nickname: updated.nickname,
        role: updated.role,
        previous_school: updated.previousSchool,
        current_school: updated.currentSchool,
        hobby: updated.hobby,
        dream: updated.dream,
        message: updated.message,
        impression: updated.impression,
        instagram: updated.instagram,
      }),
      'Biodata diperbarui!'
    );
  };
  const deleteStudent = async (id: string) => {
    if (!ensureApi()) return;
    const target = students.find((s) => s.id === id);
    const prev = students;
    await runSave(
      { table: 'students', op: 'delete', id },
      () => setStudents((p) => p.filter((s) => s.id !== id)),
      () => setStudents(prev),
      (d) => !(d.students ?? []).some((s: any) => s.id === id),
      `Profil "${target?.name}" dihapus.`
    );
  };

  // --- MOMENTS ---
  const addMoment = async (data: Omit<Moment, 'id'>) => {
    if (!ensureApi()) return;
    const nm: Moment = { ...data, id: `mom-${Date.now()}` };
    const prev = moments;
    await runSave(
      { table: 'moments', op: 'insert', row: toMomentRow(nm) },
      () => setMoments((p) => [nm, ...p]),
      () => setMoments(prev),
      (d) => hasRow(d.moments, nm.id, { title: nm.title }),
      `Momen "${nm.title}" ditambah!`
    );
  };
  const updateMoment = async (id: string, updated: Partial<Moment>) => {
    if (!ensureApi()) return;
    const prev = moments;
    const row: any = {};
    if (updated.title !== undefined) row.title = updated.title;
    if (updated.image !== undefined) row.image = updated.image;
    if (updated.date !== undefined) row.date = updated.date;
    if (updated.story !== undefined) row.story = updated.story;
    if (updated.tag !== undefined) row.tag = updated.tag;
    await runSave(
      { table: 'moments', op: 'update', id, row },
      () => setMoments((p) => p.map((m) => m.id === id ? { ...m, ...updated } : m)),
      () => setMoments(prev),
      (d) => hasRow(d.moments, id, { title: updated.title, date: updated.date, tag: updated.tag, story: updated.story }),
      'Momen diperbarui!'
    );
  };
  const deleteMoment = async (id: string) => {
    if (!ensureApi()) return;
    const t = moments.find((m) => m.id === id);
    const prev = moments;
    await runSave(
      { table: 'moments', op: 'delete', id },
      () => setMoments((p) => p.filter((m) => m.id !== id)),
      () => setMoments(prev),
      (d) => !(d.moments ?? []).some((m: any) => m.id === id),
      `Momen "${t?.title}" dihapus.`
    );
  };

  // --- VIDEOS ---
  const addVideoMoment = async (data: Omit<VideoMoment, 'id'>) => {
    if (!ensureApi()) return;
    const nv: VideoMoment = { ...data, id: `vid-${Date.now()}` };
    const prev = videoMoments;
    await runSave(
      { table: 'video_moments', op: 'insert', row: toVideoRow(nv) },
      () => setVideoMoments((p) => [nv, ...p]),
      () => setVideoMoments(prev),
      (d) => hasRow(d.videos, nv.id, { title: nv.title }),
      `Video "${nv.title}" ditambah!`
    );
  };
  const updateVideoMoment = async (id: string, updated: Partial<VideoMoment>) => {
    if (!ensureApi()) return;
    const prev = videoMoments;
    const row: any = {};
    if (updated.title !== undefined) row.title = updated.title;
    if (updated.videoUrl !== undefined) row.video_url = updated.videoUrl;
    if (updated.posterUrl !== undefined) row.poster_url = updated.posterUrl;
    if (updated.duration !== undefined) row.duration = updated.duration;
    if (updated.date !== undefined) row.date = updated.date;
    if (updated.description !== undefined) row.description = updated.description;
    await runSave(
      { table: 'video_moments', op: 'update', id, row },
      () => setVideoMoments((p) => p.map((v) => v.id === id ? { ...v, ...updated } : v)),
      () => setVideoMoments(prev),
      (d) => hasRow(d.videos, id, { title: updated.title, description: updated.description, duration: updated.duration, date: updated.date }),
      'Video diperbarui!'
    );
  };
  const deleteVideoMoment = async (id: string) => {
    if (!ensureApi()) return;
    const t = videoMoments.find((v) => v.id === id);
    const prev = videoMoments;
    await runSave(
      { table: 'video_moments', op: 'delete', id },
      () => setVideoMoments((p) => p.filter((v) => v.id !== id)),
      () => setVideoMoments(prev),
      (d) => !(d.videos ?? []).some((v: any) => v.id === id),
      `Video "${t?.title}" dihapus.`
    );
  };

  // --- GRADUATION ---
  const updateGraduationInfo = async (info: Partial<Omit<GraduationData, 'gallery' | 'graduates'>>) => {
    if (!ensureApi()) return;
    const prev = graduationData;
    const row: any = {};
    if (info.mainBanner !== undefined) row.main_banner = info.mainBanner;
    if (info.title !== undefined) row.title = info.title;
    if (info.cohortName !== undefined) row.cohort_name = info.cohortName;
    if (info.date !== undefined) row.date = info.date;
    if (info.location !== undefined) row.location = info.location;
    if (info.description !== undefined) row.description = info.description;
    await runSave(
      { table: 'graduation_info', op: 'update', id: '1', row },
      () => setGraduationData((p) => ({ ...p, ...info })),
      () => setGraduationData(prev),
      (d) => !!d.graduationInfo && (
        (info.title === undefined || d.graduationInfo.title === info.title) &&
        (info.cohortName === undefined || d.graduationInfo.cohort_name === info.cohortName) &&
        (info.date === undefined || d.graduationInfo.date === info.date) &&
        (info.location === undefined || d.graduationInfo.location === info.location) &&
        (info.description === undefined || d.graduationInfo.description === info.description)
      ),
      'Info wisuda diperbarui!'
    );
  };
  const updateGraduatesList = async (names: string[]) => {
    if (!ensureApi()) return;
    const prev = graduationData;
    await runSave(
      {
        table: 'graduates',
        op: 'replace',
        rows: names.map((name, idx) => ({ name, position: idx + 1 })),
      },
      () => setGraduationData((p) => ({ ...p, graduates: names })),
      () => setGraduationData(prev),
      (d) => Array.isArray(d.graduates) && d.graduates.length === names.length && d.graduates.every((n: string, i: number) => n === names[i]),
      'Daftar wisudawan diperbarui!'
    );
  };
  const addGraduationGraduate = async (name: string) => {
    if (!name.trim()) return;
    if (!ensureApi()) return;
    const trimmed = name.trim();
    const next = [...graduationData.graduates, trimmed];
    const prev = graduationData;
    await runSave(
      { table: 'graduates', op: 'insert', row: { name: trimmed, position: next.length } },
      () => setGraduationData((p) => ({ ...p, graduates: next })),
      () => setGraduationData(prev),
      (d) => Array.isArray(d.graduates) && d.graduates.includes(trimmed),
      'Wisudawan ditambah!'
    );
  };
  const removeGraduationGraduate = async (index: number) => {
    if (!ensureApi()) return;
    const name = graduationData.graduates[index];
    const next = graduationData.graduates.filter((_, i) => i !== index);
    const prev = graduationData;
    await runSave(
      {
        table: 'graduates',
        op: 'replace',
        rows: next.map((n, i) => ({ name: n, position: i + 1 })),
      },
      () => setGraduationData((p) => ({ ...p, graduates: next })),
      () => setGraduationData(prev),
      (d) => Array.isArray(d.graduates) && d.graduates.length === next.length && d.graduates.every((n: string, i: number) => n === next[i]),
      `"${name}" dihapus`
    );
  };
  const addGraduationGallery = async (photo: { image: string; caption: string }) => {
    if (!ensureApi()) return;
    const id = `grad-${Date.now()}`;
    const prev = graduationData;
    await runSave(
      {
        table: 'graduation_gallery',
        op: 'insert',
        row: { id, image: photo.image, caption: photo.caption },
      },
      () => setGraduationData((p) => ({ ...p, gallery: [...p.gallery, { id, ...photo }] })),
      () => setGraduationData(prev),
      (d) => hasRow(d.gallery, id, { caption: photo.caption }),
      'Foto galeri ditambah!'
    );
  };
  const updateGraduationGallery = async (id: string, photo: Partial<{ image: string; caption: string }>) => {
    if (!ensureApi()) return;
    const prev = graduationData;
    const row: any = {};
    if (photo.image !== undefined) row.image = photo.image;
    if (photo.caption !== undefined) row.caption = photo.caption;
    await runSave(
      { table: 'graduation_gallery', op: 'update', id, row },
      () => setGraduationData((p) => ({ ...p, gallery: p.gallery.map((g) => g.id === id ? { ...g, ...photo } : g) })),
      () => setGraduationData(prev),
      (d) => hasRow(d.gallery, id, { caption: photo.caption }),
      'Foto diperbarui!'
    );
  };
  const deleteGraduationGallery = async (id: string) => {
    if (!ensureApi()) return;
    const prev = graduationData;
    await runSave(
      { table: 'graduation_gallery', op: 'delete', id },
      () => setGraduationData((p) => ({ ...p, gallery: p.gallery.filter((g) => g.id !== id) })),
      () => setGraduationData(prev),
      (d) => !(d.gallery ?? []).some((g: any) => g.id === id),
      'Foto dihapus.'
    );
  };

  const resetToDefaultData = async () => {
    showToast('Untuk reset data, jalankan db/seed.sql di Neon (repo public).', 'info');
  };

  return (
    <DataContext.Provider value={{ students, moments, graduationData, videoMoments, isLoading, isApiConfigured, syncStatus, addMoment, updateMoment, deleteMoment, addVideoMoment, updateVideoMoment, deleteVideoMoment, addStudent, updateStudent, deleteStudent, updateGraduationInfo, updateGraduatesList, addGraduationGraduate, removeGraduationGraduate, addGraduationGallery, updateGraduationGallery, deleteGraduationGallery, resetToDefaultData, toasts, dismissToast, showToast, refresh: fetchAll }}>
      {children}
    </DataContext.Provider>
  );
};

export const useDataStore = () => {
  const c = useContext(DataContext);
  if (!c) throw new Error('useDataStore must be used within a DataProvider');
  return c;
};
