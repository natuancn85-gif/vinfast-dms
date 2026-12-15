/**
 * W51 (tiêu chí 1.2): máy đã ghi nhớ (đăng nhập nhanh bằng PIN). Mỗi người một dòng trên máy này.
 * Khóa thiết bị chỉ dùng kèm PIN; sai PIN 5 lần máy chủ bỏ ghi nhớ, phải đăng nhập lại bằng mật khẩu.
 */
export interface RememberedDevice {
  deviceId: string;
  deviceSecret: string;
  username: string;
}

const KEY = 'vin.devices';

export function listDevices(): RememberedDevice[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as RememberedDevice[];
    return Array.isArray(v) ? v.filter((d) => d && d.deviceId && d.deviceSecret && d.username) : [];
  } catch {
    return [];
  }
}

export function saveDevice(d: RememberedDevice) {
  const rest = listDevices().filter((x) => x.username !== d.username);
  localStorage.setItem(KEY, JSON.stringify([...rest, d].slice(-10)));
}

export function dropDevice(deviceId: string) {
  localStorage.setItem(KEY, JSON.stringify(listDevices().filter((x) => x.deviceId !== deviceId)));
}
