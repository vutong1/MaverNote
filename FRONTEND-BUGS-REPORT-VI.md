# Báo Cáo Lỗi Frontend - Tiếng Việt
**Ngày tạo:** 2026-04-13  
**Phạm vi:** Kiểm tra sâu frontend về xử lý lỗi, quản lý state, và edge cases

---

## 🔴 LỖI NGHIÊM TRỌNG

### 1. **JSON.parse() Không Được Bảo Vệ - Có Thể Crash App**
**Mức độ:** CAO  
**Files:** `KanbanView.tsx`, `ProjectTaskTable.tsx`, `TaskDetailModal.tsx`, và nhiều file khác

**Vấn đề:**
```tsx
const saved = localStorage.getItem('mavernote_kanban_columns');
return saved ? JSON.parse(saved) : DEFAULT_COLUMNS; // ❌ Không có try-catch
```

**Rủi ro:** Nếu localStorage chứa JSON không hợp lệ, toàn bộ component sẽ crash.

**Sửa:**
```tsx
try {
  return saved ? JSON.parse(saved) : DEFAULT_COLUMNS;
} catch {
  localStorage.removeItem('mavernote_kanban_columns');
  return DEFAULT_COLUMNS;
}
```

---

### 2. **Race Condition Trong Auth Token Refresh**
**Mức độ:** CAO  
**File:** `frontend/src/lib/auth-context.tsx:40-55`

**Vấn đề:** 
- Nhiều lần refresh có thể chạy đồng thời
- Empty dependency array gây stale closure

**Sửa:** Thêm flag `refreshInProgress` để ngăn race condition.

---

### 3. **WebSocket Reconnect Vô Hạn**
**Mức độ:** TRUNG BÌNH  
**File:** `frontend/src/lib/ws-context.tsx:163-166`

**Vấn đề:** Nếu server down lâu, client sẽ reconnect mãi mãi mỗi 30 giây.

**Sửa:** Thêm giới hạn số lần reconnect (max 10 lần).

---

### 4. **Thiếu Null Checks Trên Array Operations**
**Mức độ:** TRUNG BÌNH

**Vấn đề:**
```tsx
const task = tasks.find((t) => t.id === id);
// Không check null trước khi dùng task.title ❌
```

**Sửa:** Luôn check null sau `.find()`:
```tsx
const task = tasks.find((t) => t.id === id);
if (!task) return;
// An toàn dùng task ở đây
```

---

## 🟠 LỖI ƯU TIÊN CAO

### 5. **localStorage Không Guard SSR**
**Mức độ:** TRUNG BÌNH

**Vấn đề:** Nhiều chỗ truy cập `localStorage` mà không check `typeof window !== 'undefined'`, gây crash khi SSR.

**Sửa:** Tạo utility function:
```tsx
const getLocalStorage = (key: string, fallback = '') => {
  if (typeof window === 'undefined') return fallback;
  return localStorage.getItem(key) ?? fallback;
};
```

---

### 6. **Promise Rejection Không Được Xử Lý**
**Mức độ:** TRUNG BÌNH

**Vấn đề:** Nhiều async function chỉ có `catch { /* ignore */ }`, user không biết lỗi.

**Sửa:** Hiển thị error message:
```tsx
const [error, setError] = useState<string | null>(null);

try {
  await api.comments.create(...);
} catch (err) {
  setError(err instanceof Error ? err.message : 'Failed');
}

// Trong JSX:
{error && <div className="text-red-500">{error}</div>}
```

---

### 7. **Memory Leak: Không Clear setTimeout**
**Mức độ:** TRUNG BÌNH

**Vấn đề:** Nhiều `setTimeout` không được clear khi component unmount.

**Sửa:**
```tsx
useEffect(() => {
  return () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
  };
}, []);
```

---

### 8. **Thiếu Input Validation Phía Client**
**Mức độ:** TRUNG BÌNH

**Vấn đề:** Form submit trực tiếp lên API mà không validate.

**Sửa:** Thêm validation:
```tsx
const trimmed = description.trim();
if (trimmed.length > 10000) {
  alert('Mô tả quá dài (tối đa 10,000 ký tự)');
  return;
}
```

---

### 9. **API Error Redirect Mất State**
**Mức độ:** TRUNG BÌNH  
**File:** `frontend/src/lib/api.ts:23-26`

**Vấn đề:** Khi 401, app hard redirect ngay lập tức, mất hết unsaved work.

**Sửa:** Dispatch event trước, cho app 2 giây để xử lý:
```tsx
window.dispatchEvent(new CustomEvent('mavernote:auth-expired'));
setTimeout(() => window.location.href = '/login', 2000);
```

---

## 🟡 VẤN ĐỀ ƯU TIÊN TRUNG BÌNH

### 10. **Thiếu Error Boundaries**
**Mức độ:** TRUNG BÌNH

**Vấn đề:** Không có React Error Boundary, một component crash sẽ làm crash cả app.

**Sửa:** Tạo ErrorBoundary component và wrap các page.

---

### 11. **Drag & Drop Không Có Keyboard Support**
**Mức độ:** THẤP

**Vấn đề:** Chỉ có thể drag bằng chuột, không dùng được bàn phím.

**Sửa:** Thêm keyboard handlers (Alt+Arrow để di chuyển).

---

### 12. **Thiếu Debounce Cho Search Input**
**Mức độ:** THẤP

**Vấn đề:** Search gọi API mỗi keystroke, lãng phí.

**Sửa:** Dùng debounce 300ms.

---

## 📊 TỔNG KẾT

| Mức độ | Số lượng | Ví dụ |
|--------|----------|-------|
| 🔴 NGHIÊM TRỌNG | 4 | JSON.parse crash, race conditions, auth bugs |
| 🟠 CAO | 5 | Null checks, localStorage SSR, memory leaks |
| 🟡 TRUNG BÌNH | 5 | Input validation, error boundaries |
| 🟢 THẤP | 4 | Accessibility, debouncing |
| **TỔNG** | **18** | |

---

## 🔧 ƯU TIÊN SỬA (Theo Thứ Tự)

### Giai đoạn 1: Nghiêm trọng (Sửa ngay)
1. ✅ Wrap tất cả `JSON.parse()` trong try-catch
2. ✅ Thêm guard cho auth refresh race condition
3. ✅ Fix WebSocket reconnection limit
4. ✅ Thêm null checks sau array operations

### Giai đoạn 2: Ưu tiên cao
5. ✅ Tạo localStorage utility với SSR guards
6. ✅ Thêm error states cho tất cả async operations
7. ✅ Clean up timers trong useEffect returns
8. ✅ Thêm error boundaries

### Giai đoạn 3: Ưu tiên trung bình
9. ✅ Thêm client-side input validation
10. ✅ Cải thiện API error handling
11. ✅ Thêm loading/error states

### Giai đoạn 4: Ưu tiên thấp
12. ✅ Thêm keyboard accessibility
13. ✅ Debounce search inputs
14. ✅ Thêm user feedback cho connection states

---

## 🛠️ UTILITY FUNCTIONS CẦN TẠO

### 1. Safe localStorage wrapper
```tsx
// lib/storage.ts
export const storage = {
  get: (key: string, fallback = '') => {
    if (typeof window === 'undefined') return fallback;
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  },
  
  getJSON: <T>(key: string, fallback: T): T => {
    const raw = storage.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      storage.remove(key);
      return fallback;
    }
  },
  
  setJSON: <T>(key: string, value: T): boolean => {
    try {
      return storage.set(key, JSON.stringify(value));
    } catch {
      return false;
    }
  },
};
```

### 2. Safe async wrapper
```tsx
// lib/safe-async.ts
export async function safeAsync<T>(
  fn: () => Promise<T>,
  fallback: T,
  onError?: (err: unknown) => void
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    onError?.(err);
    return fallback;
  }
}
```

---

## 📝 CHECKLIST TESTING

- [ ] Test với localStorage bị corrupt
- [ ] Test với network offline/online
- [ ] Test với auth token hết hạn
- [ ] Test với WebSocket disconnect
- [ ] Test với empty arrays/null values
- [ ] Test SSR (tắt JavaScript)
- [ ] Test với mạng chậm (3G)
- [ ] Test keyboard-only navigation
- [ ] Test với screen reader
- [ ] Test concurrent operations (nhiều tabs)

---

## 💡 LƯU Ý QUAN TRỌNG

1. **Luôn wrap JSON.parse()** - Đây là nguyên nhân phổ biến nhất gây crash
2. **Check null sau .find()** - Không bao giờ giả định tìm được kết quả
3. **Guard localStorage trong SSR** - Next.js sẽ crash nếu không check
4. **Clean up timers** - Ngăn memory leaks
5. **Hiển thị errors cho user** - Đừng silent fail
6. **Thêm loading states** - User cần biết app đang làm gì
7. **Test offline mode** - App phải hoạt động khi mất mạng
8. **Accessibility matters** - Keyboard và screen reader support

---

**Kết thúc báo cáo**

Chi tiết đầy đủ bằng tiếng Anh: `FRONTEND-BUGS-REPORT.md`
