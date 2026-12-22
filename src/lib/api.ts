const TOKEN_KEY = 'admin_token';

export const getToken = (): string | null => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (token: string) => sessionStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const res = await fetch(input, { ...init, headers });
  if (res.status === 401) {
    clearToken();
    sessionStorage.removeItem('admin_auth');
    window.location.reload();
    throw new Error('Sesi berakhir');
  }
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // body bukan JSON — pakai pesan default
    }
    throw new Error(message);
  }
  return res;
}

export async function adminOp(body: unknown): Promise<void> {
  await authFetch('/api/admin', { method: 'POST', body: JSON.stringify(body) });
}

// Cek langsung ke API website publik bahwa perubahan sudah terbaca dari DB utama.
// Gagal kalau website masih membaca mirror atau belum menampilkan perubahan.
export async function verifyPublicSite(check: (data: any) => boolean): Promise<boolean> {
  const base = (((import.meta as any).env?.VITE_PUBLIC_SITE_URL as string | undefined) || 'https://sixwalid.vercel.app').replace(/\/+$/, '');
  const url = `${base}/api/k7f2q9x4`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok && res.headers.get('X-Data-Source') === 'primary') {
        const data = await res.json();
        if (check(data)) return true;
      }
    } catch {
      // jaringan lambat/gagal — coba lagi
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
